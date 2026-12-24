# 自定义推送渠道（多条出口 / 同类型可多份）

> 2026-12-22 新增。版本号未动（仍是 0.0.39）。
> 一句话：除了企业微信 / 飞书 / 钉钉 / Bark 四个内置机器人，用户还能自己加**任意多条**出口 ——
> 既能加「自己写的一门接口」（模板自填），也能加**同一种通道的多份**（爸爸手机一个 Bark、
> 妈妈手机一个 Bark）。它们和内置渠道同权：同样的每日调度、失败重试、推送记录、用药到点提醒。

## 为什么不是「再加一个内置渠道」

内置渠道是**已知协议的机器人**：地址一填就能发。自定义出口是**用户自己的一门接口**，
字段完全不同（方法 / 请求头 / 正文模板 / 成功判据 / 内容上限），而且常常不止一条：
家里一条（Home Assistant）、手机一条、自己脚本一条。硬塞进固定 JSON 体等于只支持一种服务，
所以做成「可增删的出口列表 + 模板」。

## 同一种通道也要能多条（多个 Bark）

内置渠道各自**只有一份配置**（一个 `bark.json`）：爸爸手机和妈妈手机都想收，第二个就没处填。
而让用户拿通用模板自己拼 Bark 的 `{title, body}` 是无谓门槛 —— 协议本来就在，只是被「单实例」卡住。

所以一条出口可以声明**类型（`preset`）**：

| 类型 | 用户要填 | 协议行为（复用内置实现） |
| --- | --- | --- |
| `bark` | 名称 + 地址（`https://api.day.app/KEY`） | POST `{title, body}`，判据 `code=200`，上限 3500 |
| `wecom` | 名称 + 地址（`…/cgi-bin/webhook/send?key=…`） | POST `{msgtype,text}`，判据 `errcode=0` |
| `feishu` | 名称 + 地址 + 可选加签密钥 | 同上，带密钥时按时间戳 + HmacSHA256 签名 |
| `dingtalk` | 名称 + 地址 + 可选加签密钥 | 同上，sign 拼在 URL 上（官方口径） |
| 空（自定义） | 全部手填 | 模板 + 成功判据由用户定 |

关键点：预设类型**复用内置通道的那一份实现**（`push-engine` 的 `CHANNELS` 通过 `attachPresets()`
注入 `push-custom`），不是复制一份 Bark 发送逻辑。复制的那份迟早和内置的不一致（内置改了字段，
多出口那条还在发老格式）。地址形状校验也复用内置的 `urlError()`（Bark 必须有 Key 段、
企业微信必须是 `qyapi` 的 `send?key=`），避免「多处各写一份正则」这个坑。

于是「多个 Bark」= 新建两条 `preset=bark` 的出口，各自独立开关、时间与内容勾选。

自建 Bark 跑在局域网时（`http://192.168.1.20:8080/KEY`），打开「允许内网地址」即可 ——
Bark 的地址校验改成接受 `allowPrivate` 参数；内置 Bark 不传该参数，行为不变。

## 数据落在哪

`DATA_DIR/push-custom.json`（真机 `/vol1/@appdata/pregnancyjournal/data/push-custom.json`，0600）：

```json
{
  "endpoints": [
    {
      "id": "cp_1a2b3c4d",
      "preset": "",
      "name": "家里 Home Assistant",
      "url": "http://192.168.1.20:8123/api/webhook/abc",
      "method": "POST",
      "headers": { "Authorization": "Bearer xxx" },
      "body_template": "{\"title\":{{title}},\"text\":{{text}}}",
      "secret": "",
      "text_limit_bytes": 4000,
      "success_rule": { "type": "json", "path": "code", "equals": 0 },
      "allow_private": true,
      "enabled": true,
      "push_checkup": true,
      "push_daily": true,
      "push_reminder": true,
      "push_dose": false,
      "push_time": "08:00",
      "created_at": "2026-12-22T08:00:00.000Z"
    },
    {
      "id": "cp_5e6f7a8b",
      "preset": "bark",
      "name": "妈妈的手机",
      "url": "https://api.day.app/xxxxxxxx",
      "method": "POST",
      "body_template": "",
      "text_limit_bytes": 3500,
      "success_rule": { "type": "protocol" }
    }
  ]
}
```

一条出口 = 一个独立渠道，虚拟 key 为 `custom:<id>`。`push_log.channel` 直接存这个 key，
因此推送记录、失败重试、`/push/channels` 汇总全都自动覆盖到它，引擎里没有第二套分支。

写文件用「临时文件 + rename」：NAS 上断电 / 容器重启不罕见，半截 JSON 会让读取直接失败
（见下面「配置坏了怎么办」）。

**备份 / 恢复（2026-12-22 第 119 轮影响面复核补的漏）**：`push-custom.json` 原先两处清单都没登记 ——
`routes/export.js` 的 `WRITABLE_CONFIG_FILES`（恢复落点分流）与 `configSources`（打包进备份）都没有它。
后果：备份不带这个文件，换机 / 恢复后自定义出口（含多个 Bark）的地址、请求头、密钥**全丢**；即便手工塞进
备份，恢复时也会被当内置资源写到安装目录、升级即丢。现在两处都已登记（恢复落 DATA_DIR），
并由 `e2e_push_config_backup.js` 做「写配置 → 备份 → 删源文件 → 恢复 → 读回」往返，
`verify_backup_schema_coverage.js` 的扫描清单也补上了 `push-custom.js` / `routes/push-custom.js`
（它原来的文件名正则 `[a-z_]+` 匹配不到带连字符的 `push-custom.json`，等于扫不到）。

## 模板占位符（仅「自定义」类型用）

| 占位符 | 内容 |
| --- | --- |
| `{{text}}` | 正文，**JSON 字符串字面量（自带引号）**，直接放进 JSON 模板 |
| `{{text_raw}}` | 正文原样（form-urlencoded / 纯文本） |
| `{{text_url}}` | 正文 URL 编码（GET 查询串） |
| `{{title}}` / `{{title_raw}}` / `{{title_url}}` | 标题的三种形态（正文首行即标题） |
| `{{date}}` | 今天日期 `YYYY-MM-DD` |

⚠️ `{{text}}` 自带引号，所以默认模板写成 `{"title":{{title}},"text":{{text}}}` 就是合法 JSON。
这条约定不是随手定的：只转义不带引号时，默认模板会产出 `{"title":标题行,...}` 这种**非法 JSON**，
对端解析失败、界面只显示「HTTP 400」，根本查不到原因（本轮自查抓到并修掉）。

未知占位符（如 `{{txt}}`）**保存时就报错**并列出可用清单 —— 不允许「以为填了变量、实际原样发出去」。

## 成功判据

- **预设类型**：由协议自己判（Bark `code=200`、企业微信/钉钉 `errcode=0`、飞书 `code=0`）。
  这条必须走协议判据 —— 用「HTTP 2xx 即成功」会把 Bark 的 `code:400 无效 Key` 当成功，用户以为发出去了。
- `{"type":"http"}`：HTTP 2xx 即成功。**不苛求返回 JSON**：自建 webhook 成功时常回 `ok` 或空 body。
- `{"type":"json","path":"code","equals":0}`：2xx 之外再核字段。`path` 支持 `a.b`；
  比较是**宽松**的（`"0"` / `0` / `200` 都按字符串比），否则「字符串 0」会让用户永远发不出去。

失败分级沿用内置渠道：HTTP 400/401/404 与「字段不符」= permanent（只打 1 次），
网络错误 = 按 `[1s, 3s, 8s]` 重试（共 4 次）。

**3xx 单独判 permanent**（2026-12-22 检查完善补）：地址被重定向（换了域名、http→https、少了尾斜杠）时，
旧逻辑当普通失败重试 4 次，约 12 秒空转打同一个会重定向的地址，永不成功；文案只有「HTTP 302」。
现在直接提示「接口返回重定向（HTTP 302），请把地址改成重定向后的最终地址」。
**不自动跟随**：跟过去等于绕过保存时的出站地址守卫（对端可以把请求引到内网）。

## 健壮性兜底（2026-12-22 全面完善）

- 请求体模板**不能是空白**：空 body 发出去对端只回 400，用户还以为是对方挂了。
- 手改 / 旧版本留下的未知 `preset` 在读取时回落为「自定义」，空模板兜回默认 JSON 模板（不会发空 body）。
- 预设类型也能填「请求头」（自建 Bark 挂在带鉴权的反向代理后面时要用）—— 以前请求头存进了文件，
  发送时却固定返回 `{}`，是「存了不发」的谎。
- 新建出口的 id 生成加了撞车重摇循环（8 位 hex 撞了会两条出口共用一个渠道 key、互相覆盖）。
- 重试一条已删除自定义出口的记录：明确说「这条记录所属的自定义推送已删除，无法重试」；
  已删除出口的 `/push/custom/:id/logs` 仍按该出口过滤（以前 `getChannel` 返回 null 导致跳过过滤、
  返回的是**全部渠道**的记录）。

## 地址脱敏与密钥

- 接口 / 列表只回脱敏地址：**只留「协议 + 主机名」**，路径、端口、查询串一律打码
  （如 `http://127.0.0.1/****`）。旧实现留「首 18 + 尾 8」—— Bark 的 Key、企业微信的 key、
  飞书 hook 的 uuid 全在路径里，留尾巴等于把密钥的后半截回递给前端。`/push/channels` 对自定义出口
  用同一个 `maskUrl()`。
- 飞书 / 钉钉的加签密钥明文不回传（只回 `secret_set: true/false`）：编辑时留空 = 不改；
  点「清除已设置的密钥」→ 保存时显式提交 `secret: ""` 才清空。
- 名称**必填且唯一**：多条出口的推送记录与筛选按钮全靠名字区分，重名等于又分不清了
  （新建不填名、改名撞到已有出口都会被拒）。

## 安全：出站地址守卫（SSRF）

判据统一在 `services/url-guard.js`，Bark 与自定义出口**共用一份**（原来 Bark 手写网段，
漏了 `100.64/10` CGNAT 与云元数据地址）。

- 默认拒绝：回环（127/0/`localhost`/`::1`）、私网（10/172.16-31/192.168/100.64-127）、
  链路本地（169.254/16）、IPv6 内网（fc00::/7、fe80::/10）。
- **IPv6 按字面量真解析（2026-12-22 第 119 轮修）**：旧实现只比字符串前缀（`f[cd]xx:` 与 `startsWith('fe80:')`），
  实测漏拦 `http://[::ffff:127.0.0.1]/`（WHATWG URL 归一成 `[::ffff:7f00:1]`，双栈 socket 上真连本机）、
  `[::ffff:10.x]`、`[::ffff:169.254.169.254]`、NAT64 `[64:ff9b::…]`、6to4 `[2002:…]`、链路本地
  `[fe90::1]`/`[febf::1]`（fe80::/10 不止 `fe80:` 一个前缀），还把 `fcm.googleapis.com`/`fd.example.com`
  这类 fc/fd 开头的**域名**误杀。现在带冒号的一律解析成 8 组：`::`/`::1` 判回环；内嵌 IPv4 的形态
  （mapped `::ffff:0:0/96`、translated `::ffff:0:0:0/96`、compatible `::/96`、NAT64 `64:ff9b::/96`、
  6to4 `2002::/16`）先取出 IPv4 走同一套判据（`[::ffff:169.254.169.254]` 仍判元数据、永不放行）；
  Teredo（`2001:0::/32`）与 `64:ff9b:1::/48` 直接拒；其余只放行全球单播 `2000::/3`，
  fc00::/7、fe80::/10、fec0::/10、ff00::/8 及未分配段全拒。非法 IPv6 字面量 fail-closed（`allow_private` 也不放）。
  域名不再参与 IPv6 判断。
- 目标就是自家 NAS / Home Assistant / 自建 Bark 时，显式打开 `allow_private`。
- `169.254.169.254`（云元数据）**任何情况下都不放行**，即使开了 `allow_private`。
- 请求头里不许自定义 `Content-Length` / `Connection` / `Transfer-Encoding` / `Host`（错帧 / 走私）。
- 地址里出现 `{{...}}` 直接拒绝：那是把模板和地址搞混了，存下来只会在心跳里反复打一个打不通的地址。
- **地址与「允许内网」必须一起判**（2026-12-22 检查完善补的漏）：旧代码只校验「本次提交的字段」，
  地址没传就跳过判定 ⇒ 先存内网地址（allow_private=true），再在编辑框关掉「允许内网地址」保存，
  库里就留下「内网地址 + 不允许内网」，每分钟心跳照打内网，而设置页显示「不允许内网」——
  守卫没守住它自己声明的不变量。现在每次保存都对**最终生效的 `(url, allow_private)`** 再判一次。

## 接口

全部挂在 `/api/v1` 下，写操作 `requireAdmin`（与内置渠道一致）：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/push/custom` | 出口列表（地址脱敏，拿不到明文） |
| GET | `/push/custom/placeholders` | 占位符说明 + 默认模板 + 上限 + **可选类型清单** |
| POST | `/push/custom` | 新建（requireAdmin） |
| PUT | `/push/custom/:id` | 修改；只传 `enabled`/`push_*` 就是改偏好（requireAdmin） |
| DELETE | `/push/custom/:id` | 删除（requireAdmin） |
| POST | `/push/custom/:id/test` | 测试发送（走完整链路：写 push_log + 重试） |
| POST | `/push/custom/:id/daily-push` | 手动推本出口 |
| GET | `/push/custom/:id/logs` | 本出口的推送记录 |

推送记录每行都带 `channel_name`（自定义出口 = 用户填的名字，出口已删除 = 「自定义推送（已删除）」）。
为什么不让前端拼：前端只拿得到 `custom:cp_1a2b3c4d`，多条出口的记录会**全叫「自定义推送」**，
失败也分不清是哪条 —— 这恰恰是多出口才暴露的问题。设置页的记录筛选也按出口名逐条列出来。

路径必须是字面量：`verify_api_contracts` 是静态解析 `router.x('...')` 的，用常量拼接它看不见。

## 上限与默认值

- 最多 20 条（含同类型多份）：每 60 秒的心跳要逐条判「到点没」，太多会拖慢 tick。
- 自定义类型的内容上限默认 4000 字节（200–20000 可调），超了按行截断并附「内容过长已截断」提示；
  预设类型跟随协议（Bark 3500、企业微信 2000、飞书 19000、钉钉 18000），不接用户填的值。
- `push_dose` **默认关闭**：自定义出口不一定想接「吃药」这种高频消息，与内置渠道的默认值不同是有意的。
- 飞书/钉钉的加签密钥明文不回传前端（只回 `secret_set: true/false`），编辑时留空 = 不改。

## 配置坏了怎么办

`push-custom.json` 读失败时：引擎降级为「没有任何自定义出口」并 warn 一行，**内置四个渠道照常跑**
（`customChannels()` 兜住异常）；设置页的自定义卡片直接把读取错误显示出来，不假装「一条都没有」——
那会诱使用户下一次保存把整份覆盖掉（等于删光）。

## 前端

`frontend/src/components/settings/CustomPushCard.vue`，在 `SettingsView.vue` 里一行 import + 一个 section 挂载。

- 新建时先选**类型**：选 Bark / 企业微信 / 飞书 / 钉钉后，模板 / 方法 / 判据 / 上限自动收起（由协议定），
  只剩名称、地址（飞书/钉钉再加密钥）、开关、时间、内容。**请求头**字段对两种类型都显示
  （预设类型也会真的带上，见「健壮性兜底」）。
- 编辑飞书/钉钉时，已设置密钥可点「清除已设置的密钥」→ 保存时提交空串清空（留空仍是不改）。
- 地址只回显脱敏值（协议 + 主机名）：编辑时地址留空 = 不改，要改就整条重填
  （明文不回传前端，也就不会被日志/截图带出去）。
- 卡片上用类型标签（如 `Bark`）区分多条出口。

新增 naive-ui 组件（Radio 等）后必须跑 `node tools/build/gen_naive_theme.js` 重新生成按需主题清单，
否则 `verify_naive_theme` 会红（「缺少主题条目」）。

## 护栏

`tools/verify/wecom/test_custom_push.js`（132 项）：地址守卫 / 模板三种形态 / GET 查询串 /
请求头透传 / 两种成功判据 / permanent 不空转 / 重定向只打一次且不跟随 / 截断 /
地址与 allow_private 的不变量（关掉允许内网必须被拒，且配置不被改坏）/
**同类型多条（两条 Bark 同时收、发的是 Bark 协议体、判据是 Bark 的 code=200）** /
地址形状复用内置校验（Bark 缺 Key、企业微信非 qyapi 地址被拒）/ 从类型切回自定义时模板复位 /
多出口并存与单独开关 / 配置损坏不连坐 / 20 条上限 / 删除 / 推送记录带出口名（含已删除文案）/
测试发送写记录 / 写操作挂 requireAdmin（查路由表结构，不靠 dev 模式放行）/
**全面完善项**：空白模板被拒 / 名称必填且唯一（新建与改名两条路径）/ 预设类型带请求头真的发出 /
只切类型不传地址时也按预设的地址形状复检（不能存下「Bark + 无 Key 地址」）/
脱敏精确值（列表与 `/push/channels` 均为 `http://127.0.0.1/****`，不含路径与端口）/
已删除出口记录重试文案 + `/logs` 仍按出口过滤 / 失效 `preset` 回落自定义 + 默认模板 /
飞书密钥「设 → 不传保留 → 传空清除 → 重设」且不回传明文 /
**第 18 节 · IPv6 地址矩阵（2026-12-22 第 119 轮，35 项）**：21 条应拦（`::1`/`::`/`fc00::1`/`fd…`/
`fe80::1`/`febf::1`/`fe90::1`/`fec0::1`/`::ffff:7f00:1`/`::ffff:127.0.0.1`/`::ffff:a00:1`/`::ffff:c0a8:101`/
`::ffff:169.254.169.254`/`64:ff9b::…`/`64:ff9b:1::1`/`2002:7f00:1::`/`2002:a9fe:a9fe::`/Teredo/`ff02::1`）+
6 条应放（`8.8.8.8`/`fcm.googleapis.com`/`fd.example.com`/`2606:4700::1111`/`[2606:4700::1111]`/`::ffff:808:808`）+
元数据内嵌形态 `allow_private` 也不放 / `allow_private` 可放内嵌私网 / 非法字面量 fail-closed /
URL 归一后的主机名同样拦 / HTTP 层保存 4 条（`[::ffff:127.0.0.1]`、`[febf::1]`、`[::ffff:169.254.169.254]` 带 allow_private、`fcm.googleapis.com` 可保存）。

`tools/verify/e2e_push_config_backup.js`（43 项，约 40 秒）：飞书 / 企微 / **自定义出口** 三份配置
「写 → 备份 → 删源文件 → 恢复 → 读回」，含「备份里打包了 `push-custom.json`」「恢复后回到 DATA_DIR、
没被错写到 ASSETS_DIR」「`GET /push/custom` 与 `/push/channels` 读回 custom 出口且地址脱敏」，
末尾静态核对 `WRITABLE_CONFIG_FILES` ↔ `configSources` 口径。已进 `rules.js` 的 `push` 与 `backup-restore` 两条规则。

注册在 `tools/verify/run_all_suites.js` 的 `SUITES`；规则在 `tools/verify/rules.js` 的 `push` 条。

## 验证结果（2026-12-22 第 119 轮 · 影响面复核后）

| 项 | 结果 | 证据 |
| --- | --- | --- |
| 自定义推送套件 | **132 通过 / 0 失败**（第 18 节 IPv6 矩阵 +35 条） | `node tools/verify/wecom/test_custom_push.js` |
| 反例自检（Break Check）· IPv6 守卫 | 临时关掉内嵌 IPv4 分支后 **118 通过 / 14 失败**（`[::ffff:…]` 类 kind 判错、`[2002:…]` 放行、元数据 `allow_private` 漏拒），恢复后 132/0 | 同上 |
| 反例自检 · 备份白名单 | 临时摘掉 `WRITABLE_CONFIG_FILES` 里的 `push-custom.json` → 备份表结构覆盖 **7 通过 / 1 失败**（`漏登记: push-custom.json`），恢复后 8/0 | `verify_backup_schema_coverage` |
| 推送配置备份往返 | **43 通过 / 0 失败**（飞书 / 企微 / **自定义出口** 写→备份→删源文件→恢复→读回） | `node tools/verify/e2e_push_config_backup.js` |
| 反例自检 · 备份往返 | 临时摘掉 `configSources` 里的 `push-custom.json` → **37 通过 / 4 失败**（备份里没有它、恢复后文件不在、列表为空、`/push/channels` 只剩内置 4 个），恢复后 43/0 | 同上 |
| 备份表结构覆盖 | **8 通过 / 0 失败**（已登记清单含 `push-custom.json`；扫描清单含 `push-custom.js`） | `verify_backup_schema_coverage` |
| 全量 gate | **91/92 套全绿**（1 盏红灯见下）；`e2e_push_config_backup` 已被 `push` / `backup-restore` 规则选中并通过 | `tools/verify/regress-out/gate-custom-impact.log` |
| 6 套推送护栏 | wecom 31 / scheduler 15 / feishu 49 / dingtalk 21 / bark 20 / custom 132，全部 0 失败 | gate 内 |
| 路径守卫（Bark urlError 段） | **42 通过 / 0 失败**（`url-guard` 重写后仍绿） | `verify_path_guard` |
| 前后端路由契约 | 4/4 通过 | `verify_api_contracts` |
| 规则覆盖率 | 8/8 | `verify_rule_coverage` |
| 包版本一致 | 14 通过 / 0 失败（版本号未动） | `verify_pkg_versions` |
| 护栏脚本纪律 | 71 通过 / 0 失败（1 项增量规则跳过） | `verify_harness_discipline` |
| 产物新鲜度 | 仍红：源码哈希 `66199844…` ≠ 戳 `864a8105…`（并行会话在 17:39 之后又改了前端文件；**他人半成品在途，本轮不重建**，本轮未改前端） | `check_artifact_freshness --require` |

gate 里的一盏红灯（非本轮引入、非本轮文件）：

- **主题令牌体检**：`components/record/QuickLogDialog.vue:364` 引用了从未定义的 `--bg-tint-amber`
  （该文件被另一条线改动，`git status` 为 `M`，`git show HEAD:` 版本 0 处引用）⇒ 未代改；
  上一轮 gate（`gate-custom-round3.log`）已是同一盏。

另有 5 套在 `tools/verify/inflight-baseline.json`（并行会话在途重构，gate 末尾单列、不计入 92）：
`e2e_session_rollup`、`probe_contraction_manual_time`、`probe_session_resume`、`probe_boundary_conditions`、
`verify_frontend_types`（gate 内 5 套仍红，原因见 `gate-custom-impact.log` 末尾：在途会话的宫缩/胎动重构与
`AuditCard.vue` 类型错误）。

历史记录：上一轮（全面完善后）自定义推送套件 97/0、gate 88/90 套 · 3866 项（`gate-custom-round3.log`）；
更早一轮 gate 91/92 套 · 3986 项（`gate-custom-preset2.log`）。本轮 132 项里包含之前全部断言。

**Not run（原因）**

- 打包 / 真机重装：工作区还有他人未提交的同步/媒体线与 APK 侧改动，`-AllowDirty` 会把半成品
  打到家里在用的 NAS 上；本功能改动本身已验证到「真 `server.js` 装配 + HTTP 可达」。
- 真机推送实测：同上（装机 0.0.39 的代码里没有本功能）。
- 界面目验：装机版本没有本功能，本地后端只挂 unix socket、没有可访问的 HTTP 入口 ⇒
  以 `verify_render`（设置页能挂载渲染）+ 后端接口套件为准，未截图目验。
- APK 侧（`pregnancyjournal-apk`）适配自定义出口名：未改。现状是 `/push/channels` 多出的出口
  按 `name` 渲染成额外卡片（不崩），但推送记录标签仍显示 `custom:cp_xxxxxxxx`（没用新给的
  `channel_name`），记录筛选 chips 也只有内置 4 个渠道。协议文档已写明新增字段（`docs/mobile-sync-protocol.md`）。

## 未做 / 待定

- `allow_private` 默认关闭、需要显式打开 —— 用户尚未表态是否接受这个默认。
- 没有「出口之间共用密钥/共用模板」的批量能力（有条数上限，暂不需要）。
- **APK 侧跟进（后续项）**：`SettingsPush.kt` 的推送记录标签用 `log.str("channel")` 拼名字，
  自定义出口会显示成 `custom:cp_xxxxxxxx`（后端已给 `channel_name` 可直接用）；记录筛选 chips 只有内置 4 个渠道。
  属显示缺口，不影响现有功能（多出的渠道卡片按 `name` 正常渲染）。
- **已知边界（本轮检查确认，未修，因为修法与收益不匹配）**：
  - 出站守卫在**保存时**判主机名，发送时不复查解析结果 ⇒ 域名先指向公网、后来改解析到内网
    （DNS rebinding）能绕过去。这个应用是家里自用、出口地址由用户自己填，不构成现实威胁；
    真要做就得在发送前 `dns.lookup` 并比对，代价是每次推送多一次解析、DNS 抖动会变成推送失败。
  - `push-custom.json` 是「读—改—写」无锁：两个浏览器同时保存两条不同出口，后写的会覆盖先写的。
    家庭共用、单点操作的实际频率下可以接受（内置渠道各自一个文件，本来也没有这问题）。
  - 时间选择器改时间会立刻提交（改小时、改分钟各一次 PUT），只多一两条请求，状态最终一致。