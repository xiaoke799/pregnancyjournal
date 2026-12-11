<template>
  <div class="metric-card">
    <div class="card-head">
      <h3 class="card-title">{{ title }}</h3>
      <div class="head-right">
        <span v-if="metaText" class="card-meta">{{ metaText }}</span>
        <span class="card-unit">{{ unit }}</span>
      </div>
    </div>

    <!-- 口径说明：把「这一个点是按什么口径取的」写在卡上。
         胎动 / 宫缩一天可能记好几次，若不说清，用户会拿它去跟记录页的
         「今天一共记了多少次」比，然后怀疑数字不对。 -->
    <div v-if="hint" class="card-hint">{{ hint }}</div>

    <!-- 参考区间图例：图上那条浅色带 / 虚线是什么，得在这里说清。
         没有参考值的指标（体重/睡眠/饮水…）不渲染这一行。 -->
    <div v-if="refText" class="card-ref">
      <span class="ref-swatch"></span>
      <span class="ref-text">{{ refText }}</span>
      <span class="ref-tip">（超出区间的点标红）</span>
    </div>

    <!-- 汇总数字：一眼看清「现在多少 / 平均多少 / 涨了还是降了 / 越界几次」 -->
    <div v-if="summaryItems.length" class="summary-strip">
      <div v-for="(s, i) in summaryItems" :key="i" class="sum-item" :class="{ 'sum-item--warn': s.warn }">
        <span class="sum-label">{{ s.label }}</span>
        <span class="sum-value">{{ s.value }}</span>
      </div>
    </div>

    <!-- 只有 1 个点：图上就是一个孤零零的圆点，不说清楚会让人以为"曲线画坏了" -->
    <div v-if="validCount === 1" class="card-note">只有 1 次记录，画出的是单点，还看不出走势</div>

    <!-- 折线图 -->
    <div class="chart-wrap" ref="chartWrapRef" :class="{ 'has-zoom': showZoom }">
      <v-chart v-if="chartOption" :option="chartOption" autoresize class="echart" />
      <div v-else class="no-data">数据不足，无法绘制图表</div>
    </div>

    <!-- 数据表格 -->
    <div class="table-section">
      <div class="table-toggle" @click="showTable = !showTable">
        <span>{{ showTable ? '▾ 收起' : '▸ 数据列表 (' + tableData.length + '条)' }}</span>
      </div>
      <div v-show="showTable" class="table-body">
        <table class="data-table">
          <thead>
            <tr>
              <th>日期</th>
              <th>数值</th>
              <th v-if="hasExtra">补充</th>
              <th v-if="hasNote">备注</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(row, i) in tableData" :key="i">
              <td class="col-date">{{ row.date }}</td>
              <!-- 数值不再整列刷成曲线色：血压卡那列全是红色，正常值看着也像异常。
                 只有越界的行才标红（warn 由面板按参考区间算好传进来）。 -->
            <td class="col-value" :class="{ 'col-value--warn': row.warn }">{{ row.value }}</td>
              <td v-if="hasExtra" class="col-extra">{{ row.extra || '-' }}</td>
              <td v-if="hasNote" class="col-note">{{ row.note || '-' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import { useAppStore } from '@/stores/app'
import { chartPalette } from '@/utils/chart-theme'
import { judgeValue, type RefRange } from '@/utils/metric-ranges'
import VChart from 'vue-echarts'
import { use } from 'echarts/core'
import { CanvasRenderer } from 'echarts/renderers'
import { LineChart } from 'echarts/charts'
import {
  TitleComponent, TooltipComponent, GridComponent,
  LegendComponent, DataZoomComponent,
  // ⚠️ markLine / markArea / markPoint 是**独立组件**，不注册就静默不画
  //    （不报错、控制台也没提示，只会看着"代码写了但图上是空的"）。
  MarkLineComponent, MarkAreaComponent, MarkPointComponent,
} from 'echarts/components'

use([
  CanvasRenderer, LineChart, TitleComponent, TooltipComponent, GridComponent,
  LegendComponent, DataZoomComponent,
  MarkLineComponent, MarkAreaComponent, MarkPointComponent,
])

// 图表是 canvas 渲染，**不吃 CSS 变量**：轴/刻度/提示框的颜色必须显式按主题取，
// 否则深色模式下是「深字压深底」直接看不见。改成 computed，主题一变图表自动重算重绘。
const appStore = useAppStore()
const palette = computed(() => chartPalette(appStore.effectiveDark))

const props = defineProps({
  title: { type: String, required: true },
  unit: { type: String, required: true },
  color: { type: String, required: true },
  dates: { type: Array as () => string[], required: true },
  values: { type: Array as () => (number | null)[], required: true },
  values2: { type: Array as () => (number | null)[], default: () => [] },
  values3: { type: Array as () => (number | null)[], default: () => [] },
  legend: { type: Array as () => string[], default: () => [] },
  tableData: { type: Array as any, required: true },
  /** 额外想展示的汇总项（如体重的「较首次」增重），格式 { label, value } */
  extraStats: { type: Array as () => Array<{ label: string; value: string }>, default: () => [] },
  /** 这张卡「一个点取的是什么口径」的说明文字（可选） */
  hint: { type: String, default: '' },
  /**
   * 每条曲线的参考区间，顺序与 values / values2 / values3 一一对应。
   * 传 null / 不传 = 这条线没有公认参考值（体重、睡眠、饮水…），不画带、不判越界。
   */
  ranges: { type: Array as () => Array<RefRange | null>, default: () => [] },
  /**
   * 与 dates 等长的**完整日期**（YYYY-MM-DD）。
   * x 轴为了不挤成一团只显示 MM/DD，提示框里必须给完整日期 ——
   * 跨年记录时「01/05」到底哪一年，靠轴标签是看不出来的。
   */
  fullDates: { type: Array as () => string[], default: () => [] },
})

const showTable = ref(false)
const chartWrapRef = ref<HTMLDivElement>()

const hasExtra = computed(() => props.tableData.some((r: any) => r.extra))
const hasNote = computed(() => props.tableData.some((r: any) => r.note))

// ====== 汇总数字 ======
/** 只统计非空值；取不到有效数据时返回 null（该序列不参与汇总） */
function statsOf(arr: (number | null)[]) {
  const nums = (arr || [])
    .filter((v) => v != null && v !== ('' as any) && !isNaN(Number(v)))
    .map(Number)
  if (!nums.length) return null
  const first = nums[0]
  const last = nums[nums.length - 1]
  return {
    first,
    last,
    avg: nums.reduce((a, b) => a + b, 0) / nums.length,
    min: Math.min(...nums),
    max: Math.max(...nums),
    delta: last - first,
  }
}

/** 整数原样显示，小数保留 1 位（避免 62.300000000000004 这类浮点噪声） */
function fmt(n: number): string {
  if (n == null || isNaN(n)) return '--'
  return Number.isInteger(n) ? String(n) : (Math.round(n * 10) / 10).toFixed(1)
}

/**
 * 实际有几条曲线在画（第二条/第三条全空就不算）。
 * `fieldIdx` 记的是「原本是第几个字段」—— 参考区间是按字段位置给的，
 * 若第 2 条线整段没数据（例如只记了空腹和餐后 2h），画出来的第 2 条其实是第 3 个字段，
 * 这时拿画图顺序去取 ranges 会张冠李戴（把 1h 的阈值套到 2h 上）。
 */
const seriesList = computed(() => {
  const out: Array<{ name: string; v: (number | null)[]; fieldIdx: number }> = [
    { name: props.legend[0] || props.title, v: props.values, fieldIdx: 0 },
  ]
  if (props.values2?.some((v) => v != null)) out.push({ name: props.legend[1] || '第二项', v: props.values2, fieldIdx: 1 })
  if (props.values3?.some((v) => v != null)) out.push({ name: props.legend[2] || '第三项', v: props.values3, fieldIdx: 2 })
  return out
})

/** 第 idx 条曲线的参考区间（没传就没有） */
function rangeOf(idx: number): RefRange | null {
  const r = props.ranges?.[idx]
  return r || null
}

/** 卡片上的「参考 90–139 / 60–89」那一行；一张图多条线时并列展示 */
const refText = computed(() => {
  const labels = seriesList.value
    .map((s) => rangeOf(s.fieldIdx)?.label || '')
    .filter(Boolean)
  if (!labels.length) return ''
  // 「参考」只写一次：三曲线血糖写成「参考 3.3–5.3 / <7.8 / <6.7」，
  // 每条前面都重复一遍会长到挤掉单位标签
  return `参考 ${labels.join(' / ')}`
})

/**
 * 越界**天数**（画红点的那些）。
 * ⚠️ 只统计**真正有值**的点：空值不是 0，也不是"正常" —— 混进计数会让
 *    「超出参考 0 天」出现在根本没测过的指标上。
 * ⚠️ 必须按「日期」去重，不能数点：血压一天有两个值（收缩压+舒张压都高就是 2 个点），
 *    数点会打出「超出参考 4 天」而顶部提醒说「血压越界 2 天」—— 同一屏两个数打架。
 */
const outlierDays = computed(() => {
  const days = new Set<string>()
  seriesList.value.forEach((s) => {
    const r = rangeOf(s.fieldIdx)
    if (!r) return
    s.v.forEach((v, i) => {
      if (v == null) return
      const verdict = judgeValue(r, Number(v))
      if (verdict === 'high' || verdict === 'low') days.add(props.dates[i] || `#${i}`)
    })
  })
  return days.size
})

const summaryItems = computed(() => {
  const items: Array<{ label: string; value: string; warn?: boolean }> = []
  const multi = seriesList.value.length > 1
  const bad = (v: string) => v === 'high' || v === 'low'
  for (const s of seriesList.value) {
    const st = statsOf(s.v)
    if (!st) continue
    const range = rangeOf(s.fieldIdx)
    // 多曲线时（血压收缩/舒张、血糖三个时点）先标出是哪条线，避免数字张冠李戴
    const pre = multi ? s.name + ' ' : ''
    // 「最新」和「平均」也按同一套区间标红：图上点标红、数字不标，会让人以为只有那天有问题。
    // ⚠️ 判的是**显示出来的那个数**（先 fmt 再判）：5.25 显示成 5.3，若拿 5.25 去判就会
    //    出现"写着 5.3 却不红"的诡异组合 —— 用户只会以为阈值坏了。
    items.push({
      label: pre + '最新',
      value: fmt(st.last),
      warn: !!range && bad(judgeValue(range, Number(fmt(st.last)))),
    })
    items.push({
      label: pre + '平均',
      value: fmt(st.avg),
      warn: !!range && bad(judgeValue(range, Number(fmt(st.avg)))),
    })
    if (!multi) {
      items.push({ label: '范围', value: `${fmt(st.min)}~${fmt(st.max)}` })
      const d = st.delta
      items.push({ label: '变化', value: (d > 0 ? '+' : d < 0 ? '−' : '±') + fmt(Math.abs(d)) })
    }
  }
  // 参考区间 + 越界次数：把"这张图该看哪条线"直接写成数字，省得用户拿尺子量
  if (seriesList.value.some((s) => rangeOf(s.fieldIdx))) {
    const bad = outlierDays.value
    // 按日期去重后的天数，和页面顶部「血压越界 2 天」是同一口径
    items.push({ label: '超出参考', value: bad ? `${bad} 天` : '0 天', warn: bad > 0 })
  }
  for (const e of props.extraStats || []) items.push(e)
  return items
})

/** 有效点数：用来判断"这点数据够不够看出趋势" */
const validCount = computed(() =>
  seriesList.value.reduce((n, s) => n + s.v.filter((v) => v != null).length, 0),
)

/**
 * 卡片头的小字：「起止日期 · N 条」。
 * 取的是**该指标真正有值的首末两条**（不是坐标轴范围），所以一眼能看出这张图覆盖了哪一段、
 * 以及"看起来空"到底是没数据、还是数据在所选时段之外。
 */
const metaText = computed(() => {
  const td = (props.tableData || []) as Array<{ date: string }>
  if (!td.length) return ''
  if (td.length === 1) return `${td[0].date} · 1 条`
  return `${td[0].date}~${td[td.length - 1].date} · ${td.length} 条`
})

/**
 * 是否给「可见的缩放条」。
 * ⚠️ 只在点多（>40）时出现，且**默认显示全部（start:0 / end:100）**。
 *    老实现是 `type:'inside'` 且默认只显示末尾约 20 个点 —— 于是血糖这类每 45 天测一次的指标
 *    6 个点全被挪到视窗外，整张图空白，看起来像"数据丢了"（数据其实都在）。
 *    另外把 `zoomOnMouseWheel` 关掉：否则鼠标停在图上滚轮会变成缩放，长页面滚不下去。
 */
const showZoom = computed(() => props.dates.length > 40)

// ====== 参考区间 / 越界点 ======
/**
 * 参考带只画「上下界都有」的指标（血压、胎心、空腹血糖）。
 * 只有单边阈值的（餐后 1h / 2h 血糖）画一条虚线就够 ——
 * 从坐标轴底一直涂到阈值的色块会把整张图压暗，也看不出"离阈值还有多远"。
 */
function buildMarkArea(range: RefRange | null) {
  if (!range || range.min == null || range.max == null) return undefined
  const dark = appStore.effectiveDark
  return {
    silent: true,
    itemStyle: { color: dark ? 'rgba(16,185,129,.10)' : 'rgba(16,185,129,.06)' },
    data: [[{ yAxis: range.min }, { yAxis: range.max }]],
  }
}

/**
 * 参考线：单条曲线时叠一条均值虚线；凡有参考区间就画上下限虚线。
 * 多曲线（血压/血糖/三围）**不画均值线** —— 三条均值虚线加三条阈值线，
 * 图上就只剩线了。
 */
function buildMarkLine(range: RefRange | null, stats: ReturnType<typeof statsOf>, showAvg: boolean) {
  const p = palette.value
  const data: any[] = []
  if (showAvg && stats) {
    data.push({
      yAxis: Math.round(stats.avg * 10) / 10,
      lineStyle: { type: 'dashed', color: p.axisLabel, width: 1, opacity: 0.55 },
      label: {
        formatter: `均 ${fmt(stats.avg)}`,
        position: 'insideEndTop',
        color: p.axisLabel,
        fontSize: 10,
      },
      silent: true,
    })
  }
  if (range) {
    if (range.max != null) {
      data.push({
        yAxis: range.max,
        lineStyle: { type: 'dashed', color: '#ef4444', width: 1, opacity: 0.55 },
        label: {
          formatter: `上限 ${range.max}`,
          // 标签放在线段中央上方：放在末端会被绘图区右边界裁掉半截（"上限 5."）。
          position: 'insideMiddleTop',
          color: '#ef4444',
          fontSize: 10,
        },
        silent: true,
      })
    }
    if (range.min != null) {
      data.push({
        yAxis: range.min,
        lineStyle: { type: 'dashed', color: '#ef4444', width: 1, opacity: 0.45 },
        // 下限不写字：文字只留一条（上限），两条数字标签在血压/血糖这种窄轴上会叠在一起；
        // 区间本身已经由浅色带与卡片抬头的「参考 90–139」表达。
        label: { show: false },
        silent: true,
      })
    }
  }
  return data.length ? { silent: true, symbol: 'none', data } : undefined
}

/**
 * 越界点用 markPoint 单独标红。
 * ⚠️ 不能用「给 data 的个别点加 itemStyle」代替：点数 > 20 时 symbol 被设成 'none'，
 *    改颜色根本没东西可显示（和"没标"一样）。
 */
function buildMarkPoint(data: (number | null)[], range: RefRange | null) {
  if (!range) return undefined
  const pts: any[] = []
  data.forEach((v, i) => {
    if (v == null) return
    const verdict = judgeValue(range, Number(v))
    if (verdict !== 'high' && verdict !== 'low') return
    pts.push({ name: props.dates[i], coord: [props.dates[i], v], value: v })
  })
  if (!pts.length) return undefined
  return {
    symbol: 'circle',
    symbolSize: 9,
    itemStyle: { color: '#ef4444', borderColor: '#fff', borderWidth: 2 },
    // 手机上没法 hover，"红了的是多少"必须直接写出来。
    // 只在越界点很少时标（≤6 个）：一屏十几个数字会盖住曲线本身。
    label: {
      show: pts.length <= 6,
      formatter: (p: any) => fmt(Number(p.value)),
      position: 'top',
      color: '#ef4444',
      fontSize: 10,
      fontWeight: 600,
    },
    silent: true,
    data: pts,
  }
}

// 构建单条线
function buildSeries(data: (number | null)[], name: string, lineColor: string, idx: number) {
  const range = rangeOf(idx)
  const stats = statsOf(data)
  /**
   * 阈值虚线只画第一条曲线：血压两条、血糖三条各画一套会变成 5~6 条同色虚线，
   * 收缩压的下限(90)与舒张压的上限(90)还会叠成一坨看不清的标签。
   * 其余曲线的参考值写在卡片抬头（「参考 3.3–5.3 / <7.8 / <6.7」）与提示框里，
   * 越界点照样标红 —— 信息不丢，图面能看。
   */
  const isPrimary = idx === 0
  return {
    name,
    type: 'line',
    data,
    smooth: true,
    symbol: props.dates.length > 20 ? 'none' : 'circle',
    symbolSize: 6,
    lineStyle: { width: 2.5, color: lineColor },
    itemStyle: { color: lineColor },
    emphasis: { focus: 'series' },
    connectNulls: true,
    // 第二/第三条线用虚线
    ...(idx > 0 ? { lineStyle: { width: 2, color: lineColor, type: [5, 5] as any } } : {}),
    /**
     * 参考带：**每条有上下界的曲线都画**（目前只有血压两条、空腹血糖一条会命中）。
     * ⚠️ 曾经只画第一条，结果血压的舒张压曲线（70~83）落在绿色带**下面**的白底上，
     *    看着像"一直不正常"—— 带子画到哪儿，必须覆盖住所有属于正常范围的数据。
     *    两条带同色相邻（60~90 与 90~140）自然连成一片，不需要额外处理。
     */
    markArea: buildMarkArea(range),
    // 阈值线/均值线只给第一条：数字标签多了会在窄轴上叠成一坨
    markLine: isPrimary ? buildMarkLine(range, stats, seriesList.value.length === 1) : undefined,
    markPoint: buildMarkPoint(data, range),
  }
}

// 颜色方案
const colors = ['#c44680', '#f97316', '#10b981']

const chartOption = computed(() => {
  const p = palette.value
  const series = []
  series.push(buildSeries(props.values, props.legend[0] || props.title, props.color, 0))

  if (props.values2?.some(v => v != null)) {
    const c2 = colors[1] || adjustColor(props.color, 40)
    series.push(buildSeries(props.values2, props.legend[1] || '', c2, 1))
  }
  if (props.values3?.some(v => v != null)) {
    const c3 = colors[2] || adjustColor(props.color, -40)
    series.push(buildSeries(props.values3, props.legend[2] || '', c3, 2))
  }

  if (series.every(s => s.data.every(v => v == null))) return null

  /**
   * 只有一个值（或所有值几乎相同）时，`scale: true` 会退化成「0 到最大值附近」的宽轴：
   * 单点 36.6℃ 被画在 10~60 的轴上、HCG 8500 被画在 4000~14000 上 ——
   * 点贴在角落，看着像数据坏了。这种时候手动给一个窄窗口（≈ 2~3%）。
   * 窗口的上下界再按 1/2/2.5/5 的整数倍向外取整，否则会冒出一堆 274.4 / 285.6 这样的刻度。
   */
  const niceStep = (x: number): number => {
    const v = Math.abs(x) || 1
    const base = Math.pow(10, Math.floor(Math.log10(v)))
    const m = v / base
    const mult = m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10
    return mult * base
  }
  const nums = series.flatMap((s) => s.data).filter((v: any) => v != null).map(Number)
  let yMin: number | undefined
  let yMax: number | undefined
  if (nums.length) {
    const mn = Math.min(...nums)
    const mx = Math.max(...nums)
    // 差值极小时才需要手动定界（有真实走势的让 ECharts 自己按 scale:true 算）
    const flat = mx - mn === 0
    if (flat || mx - mn < Math.abs(mx) * 0.02) {
      const raw = flat ? Math.max(Math.abs(mx) * 0.02, 0.5) : (mx - mn) * 0.6
      const pad = niceStep(raw)
      const step = niceStep(pad / 2)
      yMin = Math.round((mn - pad) / step) * step
      yMax = Math.round((mx + pad) / step) * step
      yMin = Math.round(yMin * 1e6) / 1e6
      yMax = Math.round(yMax * 1e6) / 1e6
    }
  }

  return {
    tooltip: {
      trigger: 'axis',
      backgroundColor: p.tooltipBg,
      borderColor: p.tooltipBorder,
      borderWidth: 1,
      textStyle: { color: p.tooltipText, fontSize: 12 },
      formatter: (params: any) => {
        if (!Array.isArray(params)) params = [params]
        const first = params[0]
        if (!first) return ''
        // 轴标签只有 MM/DD（挤不下年），提示框里给完整日期
        const full = props.fullDates?.[first.dataIndex] || first.axisValue || ''
        let html = `<strong>${full}</strong>`
        for (const p of params) {
          if (p.value == null) continue
          // 画图顺序 ≠ 字段顺序（中间那条线可能整段没数据），先换算回字段再取区间
          const fieldIdx = seriesList.value[p.seriesIndex ?? 0]?.fieldIdx ?? 0
          const range = rangeOf(fieldIdx)
          const verdict = range ? judgeValue(range, Number(p.value)) : 'ok'
          const tail = verdict === 'high'
            ? ` <span style="color:#ef4444">${range?.highText || '偏高'}</span>`
            : verdict === 'low'
              ? ` <span style="color:#3b82f6">${range?.lowText || '偏低'}</span>`
              : ''
          html += `<br/>${p.marker} ${p.seriesName}: <b>${fmt(Number(p.value))}</b> ${props.unit}${tail}`
        }
        return html
      },
    },
    legend: {
      show: series.length > 1,
      bottom: showZoom.value ? 24 : 0,
      textStyle: { fontSize: 11, color: p.legendText },
      itemWidth: 16,
      itemHeight: 3,
    },
    grid: {
      top: 12,
      left: 8,
      right: 8,
      bottom: (series.length > 1 ? 28 : 8) + (showZoom.value ? 30 : 0),
      containLabel: true,
    },
    xAxis: {
      type: 'category',
      data: props.dates,
      axisLabel: {
        fontSize: 10,
        color: p.axisLabel,
        // 不再手算 interval：以前按「总点数」算，一缩放窗口里就只剩一个标签。
        // 交给 echarts 按**当前可见窗口**自动排布并隐藏重叠标签。
        hideOverlap: true,
        rotate: props.dates.length > 12 ? 45 : 0,
      },
      axisLine: { lineStyle: { color: p.axisLine } },
      axisTick: { show: false },
    },
    yAxis: {
      type: 'value',
      // scale: true = 轴上下界贴合数据范围。原来一律从 0 起，
      // 体温 36.1~36.7 被画在 0~40 的轴上、三围 87~104 画在 0~120 的轴上 —— 全被压成一条直线。
      // 单点/近似常数的序列另给窄窗口（见上面的 yMin/yMax），否则一样会被压到角落。
      scale: true,
      min: yMin,
      max: yMax,
      axisLabel: { fontSize: 10, color: p.axisLabel },
      splitLine: { lineStyle: { color: p.splitLine, type: 'dashed' as const } },
      axisLine: { show: false },
      axisTick: { show: false },
    },
    // 点数多时给一条「看得见、拖得动」的缩放条；默认显示全部，不偷偷裁掉数据
    dataZoom: showZoom.value ? [
      {
        type: 'inside',
        start: 0,
        end: 100,
        // 关掉滚轮缩放：否则鼠标停在图上滚页面会变成缩放，长页面滚不动
        zoomOnMouseWheel: false,
        moveOnMouseWheel: false,
        moveOnMouseMove: true,
      },
      {
        type: 'slider',
        start: 0,
        end: 100,
        height: 16,
        bottom: 4,
        borderColor: 'transparent',
        handleSize: 16,
        handleStyle: { color: p.zoomHandle, borderColor: p.zoomHandleBorder, borderWidth: 1.5 },
        moveHandleStyle: { color: p.zoomMoveHandle },
        // 关掉缩放条里的"数据小预览"：多条曲线/大量空值时它会被画成锯齿状的一团，很噪，
        // 而卡片本身已经把这些信息画清楚了。
        showDataShadow: false,
        backgroundColor: palette.value.splitLine,
        fillerColor: 'rgba(196, 70, 128, 0.14)',
        textStyle: { fontSize: 10, color: p.axisLabel },
        brushSelect: false,
      },
    ] : [],
    series,
  }
})

function adjustColor(hex: string, amount: number): string {
  // 简单的亮度调整
  let c = hex.replace('#', '')
  if (c.length === 3) c = c[0]+c[0]+c[1]+c[1]+c[2]+c[2]
  const num = parseInt(c, 16)
  let r = Math.min(255, Math.max(0, (num >> 16) + amount))
  let g = Math.min(255, Math.max(0, ((num >> 8) & 0xff) + amount))
  let b = Math.min(255, Math.max(0, (num & 0xff) + amount))
  return `#${((r<<16)|(g<<8)|b).toString(16).padStart(6,'0')}`
}
</script>

<style scoped>
.metric-card {
  background: var(--bg-card, #ffffff);
  border-radius: 14px;
  padding: 16px;
  box-shadow: 0 1px 4px rgba(0,0,0,.06);
}
.card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}
.card-title {
  font-size: 15px;
  font-weight: 700;
  margin: 0;
  color: var(--text-color, #1e293b);
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.head-right {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}
.card-meta {
  font-size: 11px;
  color: var(--text-hint, #94a3b8);
  white-space: nowrap;
}
.card-hint {
  font-size: 11px;
  line-height: 1.45;
  color: var(--text-hint, #94a3b8);
  margin: -6px 0 10px;
}
/* 参考区间图例：色块 + 文案，说明图上那条浅带/虚线是什么 */
.card-ref {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 11px;
  color: var(--text-hint, #94a3b8);
  margin: -4px 0 10px;
}
.ref-swatch {
  width: 14px;
  height: 8px;
  border-radius: 2px;
  background: rgba(16, 185, 129, 0.14);
  border: 1px dashed rgba(239, 68, 68, 0.55);
  flex: none;
}
.ref-text { color: var(--text-secondary, #64748b); }
.ref-tip { opacity: 0.8; }
/* 单点提示：和图表留同一点距离，别显得像错误 */
.card-note {
  font-size: 11px;
  color: var(--text-hint, #94a3b8);
  margin: -4px 0 8px;
}
.card-unit {
  font-size: 11px;
  color: var(--text-hint, #94a3b8);
  background: var(--bg-color-2, #f1f5f9);
  padding: 2px 8px;
  border-radius: 8px;
}

/* 汇总数字条：横向可换行，不挤压图表高度 */
.summary-strip {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 10px;
}
.sum-item {
  display: flex;
  align-items: baseline;
  gap: 5px;
  padding: 4px 10px;
  border-radius: 8px;
  background: var(--bg-color-2, #f6f1ee);
  border: 1px solid var(--divider-color, #f1ebf2);
}
.sum-label {
  font-size: 11px;
  color: var(--text-hint, #6b6480);
  white-space: nowrap;
}
.sum-value {
  font-size: 13px;
  font-weight: 500;
  color: var(--text-color, #1f1730);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
/* 有越界记录时的那一格：底色/文字转暖红，跟其它"客观读数"分开。
   颜色一律走语义令牌 —— 硬写 #b91c1c 这类深红在深色模式下等于看不见（probe_theme_tokens 会拦）。 */
.sum-item--warn {
  background: var(--bg-tint-danger, #fdf2f2);
  border-color: rgba(230, 70, 70, 0.25);
}
.sum-item--warn .sum-label { color: var(--error-ink, #b32d2d); }
.sum-item--warn .sum-value { color: var(--error-ink, #b32d2d); font-weight: 700; }

/* 图表 */
.chart-wrap {
  height: 220px;
  margin-bottom: 4px;
}
/* 带缩放条时给图表让出位置，否则绘图区被压缩 */
.chart-wrap.has-zoom {
  height: 264px;
}
.echart {
  width: 100%;
  height: 100%;
}
.no-data {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  color: var(--text-hint, #94a3b8);
  font-size: 13px;
}

/* 表格 */
.table-section { margin-top: 8px; border-top: 1px solid var(--bg-color-2, #f1f5f9); }
.table-toggle {
  text-align: center;
  padding: 8px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-hint, #94a3b8);
  cursor: pointer;
  user-select: none;
}
.table-toggle:hover { color: var(--primary-color, #c44680); }

.table-body { overflow-x: auto; padding-top: 4px; }
.data-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
}
.data-table th {
  position: sticky;
  top: 0;
  background: var(--bg-color-2, #f8fafc);
  padding: 7px 10px;
  text-align: left;
  font-weight: 600;
  color: var(--text-secondary, #64748b);
  border-bottom: 1px solid var(--border-color, #e2e8f0);
  white-space: nowrap;
}
.data-table td {
  padding: 6px 10px;
  border-bottom: 1px solid var(--border-color-soft, #f8fafc);
  white-space: nowrap;
  color: var(--text-color, #334155);
}
/* ⚠️ 这几个必须带上 `.data-table` 前缀：`.data-table td`（类+标签）比单个类选择器
   优先级高，只写 `.col-value--warn` 会被它压成普通字色 —— 结果就是"加了类但不红"。 */
.data-table .col-date { font-weight: 500; color: var(--text-secondary, #475569); }
.data-table .col-value { font-weight: 700; font-variant-numeric: tabular-nums; color: var(--text-color, #1f1730); }
.data-table .col-value--warn { color: var(--error-ink, #b32d2d); }
.data-table .col-extra { color: var(--text-secondary, #64748b); }
.data-table .col-note { max-width: 120px; overflow: hidden; text-overflow: ellipsis; color: var(--text-hint, #94a3b8); font-size: 11px; }
.data-table tr:hover td { background: var(--bg-color-2, #f8fafc); }

@media (max-width: 768px) {
  .metric-card { padding: 12px; border-radius: 12px; }
  .chart-wrap { height: 180px; }
  .chart-wrap.has-zoom { height: 226px; }
  .card-title { font-size: 14px; }
  .card-meta { font-size: 10px; }
  .card-hint { font-size: 10px; margin: -4px 0 8px; }
  .card-ref { font-size: 10px; }
}
</style>
