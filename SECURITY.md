# 安全政策 / Security Policy

本项目处理孕期健康数据，**数据零上云、家庭共用**。我们重视安全问题，但更重视不让用户的隐私
因为一份公开 issue 而暴露。

This project handles sensitive health data locally. We take security reports seriously — and we
especially want to avoid exposure through a public issue.

---

## 报告漏洞 / Reporting a vulnerability

> 🔴 **请不要开公开 issue 报告安全漏洞。**
> Do **not** open a public issue for security vulnerabilities.

请使用 GitHub 的**私有漏洞报告**功能：在本仓库页面点击 **Security → Report a vulnerability**
（若未显示，请确认仓库已在 Settings 中开启「Private vulnerability reporting」）。

Please use GitHub's **private vulnerability reporting** on this repository:
**Security → Report a vulnerability**. Maintainers must enable "Private vulnerability reporting"
in repository Settings if the option is not visible.

报告时请尽量包含：

- 受影响版本 / Affected version
- 复现步骤 / Steps to reproduce
- 影响面（什么数据可能泄露或被篡改）/ Impact (what data could be exposed or modified)
- 你已经尝试过的缓解措施 / Any mitigation you have tried

请**不要**在报告中附带真实的健康数据或他人隐私信息；用脱敏或自造数据说明即可。

Do not include real health data or other people's private information in your report.

---

## 响应预期 / What to expect

- 维护者会在**收到后尽快**确认收到（目标：7 天内）。
- 确认后会评估影响、决定修复方式，并在私有渠道与你沟通进展。
- 修复发布后，会在私有渠道与你确认是否已解决，并在 CHANGELOG 中记录（不披露细节）。
- 目前**没有漏洞赏金计划**。感谢负责任的披露。

Maintainers aim to acknowledge within 7 days, investigate privately, coordinate a fix, and record
it in the changelog without exposing details. There is **no bug bounty program** at this time.

---

## 本应用的安全边界 / Security boundaries

了解这些边界能帮助你判断什么算漏洞：

| 边界 | 现状 |
|---|---|
| 数据上云 | 没有任何云端上传、分析或追踪；所有数据在 NAS 本地 |
| 账号与隔离 | **家庭共用，不做租户隔离**（既定设计，不是漏洞）。详见 `docs/security-model.md` |
| 授权目录 | 应用中心登录后由网关注入身份；不做二次鉴权。同一问题见上 |
| 签名 | 上架包必须用开发者证书签名；私钥只在本机证书库，不进仓库 |
| 推送配置 | 企业微信 / 飞书 / 钉钉 / Bark 的 webhook 密钥属于凭据，**不进仓库、不进包** |

**算漏洞的例子**：未授权可读取其它用户数据、路径穿越读到授权目录外文件、webhook 密钥被写进日志、
升级流程丢失用户数据、签名私钥以任何形式进入仓库或包。

**通常不算漏洞**：家庭内成员能互相看到记录（设计如此）、需要 NAS 登录态才能访问（网关负责）、
本机物理接触 NAS 能读到数据（本地优先应用的固有限制）。

## 已知依赖风险 / Known dependency risks

每次依赖变更都跑 `npm audit`。当前**未修复**项及评估（2026-12-06）：

| 依赖 | 级别 | 性质 | 为什么不修 |
|---|---|---|---|
| `archiver` → `minimatch` / `readdir-glob` | moderate | glob 模式的 DoS（globparts 放大） | archiver 只 append **具体文件路径**、从不传用户可控的 glob pattern，触发条件不成立。升级 archiver 8 是纯 ESM、无工厂函数，实测会让「原始文件包」导出产出空 ZIP（已回退 7.0.1） |
| `echarts` / `vue-echarts` | moderate | 图表 tooltip 的 XSS | 全项目图表**没有任何 HTML formatter / rich text / innerHTML**（已 grep 确认），渲染的是纯文本；升级 echarts 6 是 major 变更。等正式需要新特性时一并升 |

已修复（2026-12-06）：`proxy-addr` (critical, IP 欺骗)、`body-parser` / `ws` (high, DoS)、
`multer` (high, DoS)、`qs` (moderate)、以及前端 `@tiptap/*` 共 37 项 (high, XSS)。

补充：`requireAdmin` 中「直连内网 IP 即管理员」的兜底已删除 —— 管理员身份只认网关注入的
`X-Trim-Isadmin`，不再用 IP 作为凭据（即使将来开启 `trust proxy` 也无法靠伪造 Header 提权）。

Non-issues: family members sharing data (by design), gateway-handled authentication, and local
physical access to the NAS (inherent to a local-first app). See `docs/security-model.md`.
