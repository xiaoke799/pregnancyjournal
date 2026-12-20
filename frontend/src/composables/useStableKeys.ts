/**
 * 可增删列表的稳定 key。
 *
 * 【为什么需要】
 * Vue 的 `v-for` 用数组下标当 `:key`，在**列表会增删且不是只在末尾追加**时是错的：
 * 删除第 2 项后，第 3 项的下标变成 2，而 Vue 看到「key 还是 2」就认为元素没变，
 * 于是**复用**第 3 项原来的 DOM 与组件内部状态。
 *
 * 本项目里受害的都是 naive-ui 组件（`n-input` / `n-select` / `n-textarea`）——
 * 它们内部有「下拉是否展开」「焦点在哪」「光标位置」等状态。复用错了，
 * 表现是：删掉中间一行后，光标跳到别的输入框 / 下拉框莫名展开 / 输入内容看着串行。
 *
 * ⚠️ 纯展示列表（items 恒定、或只在末尾追加）用下标当 key **没问题**，
 *    不要为了"规范"到处改 —— 那是无谓的改动。
 *
 * 【用法】
 *   const timeKeys = useStableKeys(form.reminder_times.length)
 *   // 模板：v-for="(t, i) in form.reminder_times" :key="timeKeys.keys[i]"
 *   // 增删时同步调用：
 *   addTime()   { form.reminder_times.push(x); timeKeys.push() }
 *   removeTime(i){ form.reminder_times.splice(i, 1); timeKeys.removeAt(i) }
 *
 * ⚠️ **增删必须成对调用**：数据数组动了但 key 没动（或反之），
 *    一样会错位 —— 这与用下标当 key 的后果是同一种。
 */
import { reactive } from 'vue'

export function useStableKeys(initialCount: number = 0) {
  let seq = 0
  /**
   * key 数组（`reactive` 而非 `ref`/`computed`）。
   *
   * ⚠️ 模板里必须能**直接索引**：`<div v-for="(t, i) in list" :key="timeKeys.keyList[i]">`。
   *    若返回 `ref` 或 `computed`，它们被挂在返回对象上属于**嵌套属性**，
   *    Vue 模板只对**顶层**属性自动解包 ⇒ `timeKeys.keyList` 仍是 Ref/ComputedRef 对象，
   *    TS 报 TS7053（number 不能索引 Ref），运行时会取到 undefined。
   *    `reactive` 数组没有这层问题：直接索引、直接被模板追踪更新。
   */
  const keyList = reactive<number[]>(Array.from({ length: initialCount }, () => seq++))

  /** 追加一个 key（配合数据数组的 push） */
  function push(): number {
    const k = seq++
    keyList.push(k)
    return k
  }

  /** 删除第 i 个 key（配合数据数组的 splice(i, 1)） */
  function removeAt(index: number): void {
    keyList.splice(index, 1)
  }

  /**
   * 把 key 数量对齐到数据数组长度。
   *
   * 用于「整体替换数据数组」的场景（如从接口加载、resetForm）：
   * 此时数据的增删是批量的，逐个调 push/removeAt 不现实。
   * ⚠️ 对齐策略是「末尾补齐 / 末尾截断」—— 对**整体替换**是对的，
   *    对**中间增删**是不够的（那必须用 push/removeAt）。
   */
  function sync(count: number): void {
    while (keyList.length < count) push()
    while (keyList.length > count) keyList.pop()
  }

  /** 全部重置（换了一批全新数据） */
  function reset(count: number = 0): void {
    keyList.splice(0, keyList.length, ...Array.from({ length: count }, () => seq++))
  }

  return { keyList, push, removeAt, sync, reset }
}
