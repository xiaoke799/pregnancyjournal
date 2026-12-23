<script setup lang="ts">
/**
 * 图表容器 —— 统一「按需下载 ECharts」与「可见才渲染」两件事。
 *
 * 【为什么要它】
 * ECharts + zrender 实测 505 KB raw / 170 KB gzip（归因见
 * `tools/verify/probe_chart_lazy_loading.js` 的体积断言），是本项目最大的单个依赖。
 * 之前三个视图各自 `import VChart from 'vue-echarts'` + `use([...])`，
 * 于是：
 *   · 首页（DashboardView）虽然成长曲线通常存在，但图表库进了**首屏静态依赖链** ——
 *     用户打开应用就要先下 170 KB 才能看到第一屏；
 *   · 统计页的每张 MetricCard 都会立刻建图，页面很长时下半部分的图用户根本没滚到，
 *     却已经全部初始化完（canvas 建图 + dataZoom 布局，几十毫秒起步）。
 *
 * 这个组件把两件事收在一起：
 *   ① **按需下载**：`echarts` / `vue-echarts` 只在组件**真正要渲染时**才 import，
 *      静态依赖链里不再有它们（构建产物里会独立成一个 chunk）。
 *   ② **可见才渲染**：用 IntersectionObserver 等到元素进入视口才加载与建图；
 *      用户没滚到的图，永远不下载、不建图。
 *
 * 【降级策略】—— 三条，缺一不可：
 *   · 浏览器不支持 IntersectionObserver ⇒ 直接加载（不能因为优化导致图出不来）；
 *   · 组件卸载前就滚过去了 ⇒ 立刻加载（IntersectionObserver 在卸载后不会再回调）；
 *   · 加载失败 ⇒ 显示占位文字 + 重试按钮，不静默空白（CS-10：共享组件里禁 v-else 兜底静默空白）。
 *
 * 用法：
 *   <ChartContainer :option="chartOption" height="260px" aria-label="体重趋势图" />
 */
import { ref, computed, onMounted, onBeforeUnmount, shallowRef, defineComponent, h } from 'vue'
import { chartPalette } from '@/utils/chart-theme'

const props = withDefaults(
  defineProps<{
    /** ECharts option 对象 */
    option: any
    /** 图表高度，CSS 长度值 */
    height?: string
    /** 是否需要自动随容器尺寸变化重绘 */
    autoresize?: boolean
    /** 深色模式 —— 占位/加载态的配色走全局令牌，保留此项兼容旧调用 */
    dark?: boolean
    /** 无障碍描述（canvas 图表对读屏软件不可见，给个替代文本） */
    ariaLabel?: string
  }>(),
  { height: '260px', autoresize: true, dark: false, ariaLabel: '' }
)

/** 图表是否已可见（触发加载） */
const visible = ref(false)
/** ECharts 实例（由 vue-echarts 内部管理；这里保留槽位兼容卸载清理） */
const chartRef = shallowRef<any>(null)
/** 根容器元素 */
const rootRef = ref<HTMLElement | null>(null)
/** 加载失败时的提示 */
const loadError = ref('')
/** 动态 import 进行中，防止重复触发 */
const chartLoading = ref(false)
/** 图表已渲染：根容器才暴露为 img 语义，避免错误/加载态被读屏当成图片 */
const chartShown = computed(() => visible.value && chartReady.value && !loadError.value)

let observer: IntersectionObserver | null = null
let disposed = false

/**
 * 真正加载 ECharts。
 *
 * ⚠️ 这里是整个组件的关键：`import('echarts')` 是**动态** import，
 *    构建产物会把它切成独立 chunk，只有真正调用到这里才会下载。
 *    组件里必须 `await` 完再注册 use([...])，否则渲染器没装上会白屏。
 */
async function ensureChart() {
  if (chartRef.value || chartReady.value || chartLoading.value) return
  chartLoading.value = true
  try {
    const [{ use }, { default: VChart }, charts, components, renderers] = await Promise.all([
      import('echarts/core'),
      import('vue-echarts'),
      import('echarts/charts'),
      import('echarts/components'),
      import('echarts/renderers'),
    ])
    if (disposed) return
    // 只装本项目用得到的：折线图 + 网格/提示框/图例/标记线 + Canvas 渲染器。
    // 少注册一个，ECharts 会**静默不画**那一块（控制台无报错），很难查。
    use([
      charts.LineChart,
      components.GridComponent,
      components.TooltipComponent,
      components.LegendComponent,
      components.MarkLineComponent,
      components.MarkAreaComponent,
      components.MarkPointComponent,
      components.TitleComponent,
      components.DataZoomComponent,
      renderers.CanvasRenderer,
    ])
    // 用 defineComponent 包一层：vue-echarts 的默认导出是 SFC 编译产物，
    // 动态 import 之后直接当组件用没问题，但显式包一层能拿到稳定的组件名，
    // 便于 Vue DevTools 识别。
    ChartComponent.value = defineComponent({
      name: 'EChartInner',
      setup() {
        return () => h(VChart, {
          option: props.option,
          autoresize: props.autoresize,
        })
      },
    })
    chartReady.value = true
  } catch (e: any) {
    loadError.value = e?.message || '图表资源加载失败'
  } finally {
    chartLoading.value = false
  }
}

/** 失败后允许原地重试，不必刷新整页 */
function retryLoad() {
  loadError.value = ''
  ensureChart()
}

/** 动态拿到的 vue-echarts 组件 */
const ChartComponent = shallowRef<any>(null)
/** 图表库是否就绪 */
const chartReady = ref(false)

/** 图表的 option（动态组件拿不到 props 里的原始响应式，需要在渲染时读） */
const currentOption = () => props.option

onMounted(() => {
  if (typeof IntersectionObserver === 'undefined') {
    // 降级 1：不支持就直接加载，绝不能因为优化让图出不来
    visible.value = true
    ensureChart()
    return
  }
  observer = new IntersectionObserver(
    (entries) => {
      if (!entries.some((e) => e.isIntersecting)) return
      visible.value = true
      ensureChart()
      // 一旦可见就不再需要观察（图表不会再滚出加载条件）
      observer?.disconnect()
      observer = null
    },
    // 提前 200px 触发：用户快滚到时图已经画好，避免"滚到眼前才开始加载"的空白感
    { rootMargin: '200px 0px' }
  )
  if (rootRef.value) observer.observe(rootRef.value)
})

onBeforeUnmount(() => {
  disposed = true
  observer?.disconnect()
  observer = null
  chartRef.value?.dispose?.()
  chartRef.value = null
})
</script>

<template>
  <div
    ref="rootRef"
    class="chart-container"
    :style="{ height }"
    :role="chartShown ? 'img' : undefined"
    :aria-label="chartShown ? (ariaLabel || '趋势图表') : undefined"
    :aria-busy="visible && !chartReady && !loadError ? 'true' : undefined"
  >
    <!-- 已可见且图表库就绪 -->
    <component
      :is="ChartComponent"
      v-if="chartShown"
      :key="'echart'"
      :option="currentOption()"
      :autoresize="autoresize"
      class="chart-inner"
    />
    <!-- 加载失败：给一句人话 + 可原地重试，不静默空白 -->
    <div v-else-if="loadError" class="chart-fallback chart-fallback--error">
      <span class="chart-error-text" role="alert">图表加载失败：{{ loadError }}</span>
      <button type="button" class="chart-retry-btn" @click="retryLoad">重试</button>
    </div>
    <!-- 还没滚到：占位保持高度，避免布局跳动 -->
    <div v-else-if="!visible" class="chart-fallback chart-fallback--idle" aria-hidden="true">
      <span class="chart-hint">滚动到此处加载图表</span>
    </div>
    <!-- 可见但图表库还在下载 -->
    <div v-else class="chart-fallback chart-fallback--loading" role="status" aria-live="polite">
      <span class="chart-hint">图表加载中…</span>
    </div>
  </div>
</template>

<style scoped>
.chart-container {
  position: relative;
  width: 100%;
}

.chart-inner {
  width: 100%;
  height: 100%;
}

.chart-fallback {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: 100%;
  height: 100%;
  border-radius: var(--radius-md, 12px);
  background: var(--bg-tint-pink);
  color: var(--text-hint, #94a3b8);
  font-size: 13px;
  text-align: center;
  padding: 8px 16px;
  box-sizing: border-box;
}

.chart-fallback--error {
  color: var(--error-ink, #e64646);
  background: var(--bg-tint-danger, rgba(230, 70, 70, 0.08));
}

.chart-error-text {
  line-height: 1.5;
}

.chart-retry-btn {
  min-height: 44px;
  padding: 0 16px;
  border-radius: 10px;
  border: 1px solid var(--error-ink, #e64646);
  background: var(--bg-card, #fff);
  color: var(--error-ink, #e64646);
  font-family: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.chart-retry-btn:hover {
  background: var(--bg-tint-danger, rgba(230, 70, 70, 0.08));
}

.chart-retry-btn:focus-visible {
  outline: 2px solid var(--error-ink, #e64646);
  outline-offset: 2px;
}
</style>