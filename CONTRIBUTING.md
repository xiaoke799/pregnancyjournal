# 参与贡献 / Contributing

欢迎提交 issue、PR 与文档改进。本项目是飞牛 OS 上的孕期记录应用，**数据零上云、家庭共用**，
所以「不破坏用户已有数据」优先于「加新功能」。

Contributions are welcome — issues, pull requests, and docs. This is a local-first app for FnOS:
**protecting existing user data outranks shipping new features.**

---

## 先读什么 / Start here

| 你想做什么 | 去哪看 |
|---|---|
| 判断改动红线 | `AGENTS.md`（入口路由，只指路） |
| 改前确认必跑哪几套 | `docs/review-protocol.md` + `tools/verify/README.md` |
| 看这个坑踩过没 | `LESSONS.md` |
| 提交前自查 | `node tools/verify/gate.js`（按改动选套件，红则非零退出） |
| 发版 / 版本号 | `DEPLOY_NOTES.md`、`docs/ROLLBACK.md`；闸门 `node tools/verify/gate.js release --tag=vX.Y.Z` |

中文说明为准；英文仅作导读。Rules are written in Chinese; English is orientation only.

---

## 环境 / Setup

- 后端：Node.js v22 + Express + sql.js（内存库，定时落盘）；前端：Vue 3 + TS + Vite + Naive UI。
- 后端依赖：`cd app/server/node && npm install`；前端：`cd frontend && npm install`。
- 打包用仓库根的 `fnpack_tool.exe`（`.gitignore` 忽略，需自行获取支持签名的版本）；
  一键脚本 `build.ps1` 默认签名，证书只存在本机证书库，**绝不提交**。
- 本机无法监听 Unix Socket 时，回归用 `tools/verify/tcp_shim.js` 走 TCP 代理，详见 `tools/verify/README.md`。

Backend: Node.js v22 + Express + sql.js; frontend: Vue 3 + TS + Vite + Naive UI. See the linked docs
for the local test shim and packaging tool — binaries and signing certificates are never committed.

---

## 提交 PR 的门槛 / PR bar

1. **一个 PR 一个目标**。两个不相关的修复拆成两个 PR —— 否则回滚时说不清哪个是哪个。
2. **证据写进 PR 描述**，模板里有 `verify:` 块（Red Check / Break Check / suites / not-run）。
   **没跑过的检查必须写 `Not run` 并说明补验条件**，不许用「应该没问题」代替。
3. **构建通过 / 接口 200 不算修复证据**。要证明改动生效，需读回真实数据或逐字节比对产物。
4. **新踩的坑写进 `LESSONS.md`**（`Seen: 1×`）；同一坑第 3 次会要求转正成 `docs/code-standards.md` 里的硬化规范。
5. **不要提交**：任何 `*.db` / 用户数据 / 推送配置 / 签名私钥（`*.key`、`*.p12` 等）/ `.env`。
   密钥门禁在 commit、push、CI 三处自动拦截；详见 `docs/review-protocol.md` §八。

Never commit user data, DB files, push credentials, or signing private keys. Secret scanning runs
at commit, push, and CI; details in `docs/review-protocol.md`.

---

## 自动化说明 / Automation

PR 会经过自动审查（硬检查 + 模型审查）、标签 `review:pass` / `review:changes` / `review:needs-human`；
自动合并**只对人打的 `automerge` 标签**生效，且要求检查全绿、不含高危路径。
详见 `docs/workflow-automation.md`。

Pull requests receive automated review. Auto-merge only triggers on a human-applied `automerge`
label with all checks green — see `docs/workflow-automation.md`.

---

## 行为与安全 / Conduct & security

参与即表示遵守 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)。
发现安全漏洞请**不要开公开 issue**，按 [SECURITY.md](SECURITY.md) 的私密渠道报告。

By participating you agree to the Code of Conduct. Please report security issues privately per
SECURITY.md — do not open a public issue.
