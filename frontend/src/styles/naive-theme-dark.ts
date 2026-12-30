/**
 * naive-ui dark 主题（按需组装）—— 本文件由 tools/build/gen_naive_theme.js 生成，请勿手改。
 *
 * 为什么要自己组装：naive-ui 官方的 `lightTheme` / `darkTheme` 是一个
 * **含全部 88 个组件**的单一对象，tree-shaking 拆不开（整体被引用）。
 * 实测入口 chunk 里 naive-ui 主题部分占 239 KB，其中绝大多数是
 * 本项目根本没用的组件（Calendar / Carousel / Tree / Mention / Upload …）。
 *
 * ⚠️ **漏一个组件的代价是静默的**：naive-ui 的 useTheme 在 theme 里找不到
 *   某个组件时，会回退到组件自带的**亮色**默认主题 —— 不报错、控制台无提示，
 *   表现为「深色模式下某个控件变亮」。
 *   所以清单由脚本从「项目真实用到的组件 + peers 闭包」推导，
 *   并由 `verify_naive_theme.js` 守着（清单漂移 / 漏组件 / 漏 peer 都要红）。
 */

import { commonDark } from 'naive-ui/es/_styles/common/index'
import badgeDark from 'naive-ui/es/badge/styles/dark'
import buttonDark from 'naive-ui/es/button/styles/dark'
import buttonGroupDark from 'naive-ui/es/button-group/styles/dark'
import cardDark from 'naive-ui/es/card/styles/dark'
import checkboxDark from 'naive-ui/es/checkbox/styles/dark'
import collapseDark from 'naive-ui/es/collapse/styles/dark'
import datePickerDark from 'naive-ui/es/date-picker/styles/dark'
import dialogDark from 'naive-ui/es/dialog/styles/dark'
import formDark from 'naive-ui/es/form/styles/dark'
import iconDark from 'naive-ui/es/icon/styles/dark'
import inputDark from 'naive-ui/es/input/styles/dark'
import inputNumberDark from 'naive-ui/es/input-number/styles/dark'
import modalDark from 'naive-ui/es/modal/styles/dark'
import popconfirmDark from 'naive-ui/es/popconfirm/styles/dark'
import popoverDark from 'naive-ui/es/popover/styles/dark'
import progressDark from 'naive-ui/es/progress/styles/dark'
import radioDark from 'naive-ui/es/radio/styles/dark'
import scrollbarDark from 'naive-ui/es/_internal/scrollbar/styles/dark'
import selectDark from 'naive-ui/es/select/styles/dark'
import spaceDark from 'naive-ui/es/space/styles/dark'
import spinDark from 'naive-ui/es/spin/styles/dark'
import switchDark from 'naive-ui/es/switch/styles/dark'
import tabsDark from 'naive-ui/es/tabs/styles/dark'
import tagDark from 'naive-ui/es/tag/styles/dark'
import timePickerDark from 'naive-ui/es/time-picker/styles/dark'

/** 仅包含项目实际使用组件的 naive-ui 主题（peers 已按闭包补齐） */
export const darkTheme = {
  name: 'dark',
  common: commonDark,
  Badge: badgeDark,
  Button: buttonDark,
  ButtonGroup: buttonGroupDark,
  Card: cardDark,
  Checkbox: checkboxDark,
  Collapse: collapseDark,
  DatePicker: datePickerDark,
  Dialog: dialogDark,
  Form: formDark,
  Icon: iconDark,
  Input: inputDark,
  InputNumber: inputNumberDark,
  Modal: modalDark,
  Popconfirm: popconfirmDark,
  Popover: popoverDark,
  Progress: progressDark,
  Radio: radioDark,
  Scrollbar: scrollbarDark,
  Select: selectDark,
  Space: spaceDark,
  Spin: spinDark,
  Switch: switchDark,
  Tabs: tabsDark,
  Tag: tagDark,
  TimePicker: timePickerDark,
}

export default darkTheme
