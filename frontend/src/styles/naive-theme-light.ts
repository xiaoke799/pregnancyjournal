/**
 * naive-ui light 主题（按需组装）—— 本文件由 tools/build/gen_naive_theme.js 生成，请勿手改。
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

import { commonLight } from 'naive-ui/es/_styles/common/index'
import badgeLight from 'naive-ui/es/badge/styles/light'
import buttonLight from 'naive-ui/es/button/styles/light'
import buttonGroupLight from 'naive-ui/es/button-group/styles/light'
import cardLight from 'naive-ui/es/card/styles/light'
import checkboxLight from 'naive-ui/es/checkbox/styles/light'
import collapseLight from 'naive-ui/es/collapse/styles/light'
import datePickerLight from 'naive-ui/es/date-picker/styles/light'
import dialogLight from 'naive-ui/es/dialog/styles/light'
import formLight from 'naive-ui/es/form/styles/light'
import iconLight from 'naive-ui/es/icon/styles/light'
import inputLight from 'naive-ui/es/input/styles/light'
import inputNumberLight from 'naive-ui/es/input-number/styles/light'
import modalLight from 'naive-ui/es/modal/styles/light'
import popconfirmLight from 'naive-ui/es/popconfirm/styles/light'
import popoverLight from 'naive-ui/es/popover/styles/light'
import progressLight from 'naive-ui/es/progress/styles/light'
import radioLight from 'naive-ui/es/radio/styles/light'
import scrollbarLight from 'naive-ui/es/_internal/scrollbar/styles/light'
import selectLight from 'naive-ui/es/select/styles/light'
import spaceLight from 'naive-ui/es/space/styles/light'
import spinLight from 'naive-ui/es/spin/styles/light'
import switchLight from 'naive-ui/es/switch/styles/light'
import tabsLight from 'naive-ui/es/tabs/styles/light'
import tagLight from 'naive-ui/es/tag/styles/light'
import timePickerLight from 'naive-ui/es/time-picker/styles/light'

/** 仅包含项目实际使用组件的 naive-ui 主题（peers 已按闭包补齐） */
export const lightTheme = {
  name: 'light',
  common: commonLight,
  Badge: badgeLight,
  Button: buttonLight,
  ButtonGroup: buttonGroupLight,
  Card: cardLight,
  Checkbox: checkboxLight,
  Collapse: collapseLight,
  DatePicker: datePickerLight,
  Dialog: dialogLight,
  Form: formLight,
  Icon: iconLight,
  Input: inputLight,
  InputNumber: inputNumberLight,
  Modal: modalLight,
  Popconfirm: popconfirmLight,
  Popover: popoverLight,
  Progress: progressLight,
  Radio: radioLight,
  Scrollbar: scrollbarLight,
  Select: selectLight,
  Space: spaceLight,
  Spin: spinLight,
  Switch: switchLight,
  Tabs: tabsLight,
  Tag: tagLight,
  TimePicker: timePickerLight,
}

export default lightTheme
