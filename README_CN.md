<div align="center">
  <img src="./icon.svg" alt="智能体委托 Logo" width="72" height="72" />
  <h1>智能体委托 (<code>dsh-agent-delegate</code>)</h1>
  <p><strong>在 DeepSeek Harness 对话中直接把任务派发给本机已安装的 Claude Code、Codex、Cursor、WorkBuddy、Antigravity、千问、豆包或任意自定义 CLI —— 自带实时步骤卡片、内联审批与 Diff 抽屉。</strong></p>

  <p>
    <a href="#-快速开始"><strong>快速开始</strong></a> ·
    <a href="./README.md">English</a> ·
    <a href="https://github.com/sysusicily/dsh-agent-delegate/issues">反馈 Bug</a> ·
    <a href="https://github.com/sysusicily/dsh-agent-delegate/discussions">社区讨论</a>
  </p>

  <p>
    <a href="https://github.com/sysusicily/dsh-agent-delegate/stargazers"><img src="https://img.shields.io/github/stars/sysusicily/dsh-agent-delegate?style=flat-square" alt="Stars" /></a>
    <a href="./LICENSE"><img src="https://img.shields.io/badge/License-Apache_2.0-11654f?style=flat-square" alt="License: Apache-2.0" /></a>
    <a href="https://www.npmjs.com/package/@sysusicily/dsh-agent-delegate"><img src="https://img.shields.io/npm/v/@sysusicily/dsh-agent-delegate?style=flat-square&color=0f8a6c" alt="npm version" /></a>
    <img src="https://img.shields.io/badge/DSH-%3E%3D0.2.2--rc.5-3b5bdb?style=flat-square" alt="DSH >= 0.2.2-rc.5" />
    <img src="https://img.shields.io/badge/Node.js-%3E%3D20-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js >= 20" />
  </p>
</div>

<div align="center">
  <img src="./assets/screenshots/zh/01-agents-overview.png" alt="智能体委托 — 本地智能体管理页" width="100%" />
</div>

---

## ✨ 为什么选择智能体委托？

手里同时装着 **Claude Code、Codex、Cursor、WorkBuddy、千问、豆包** 等多个本机 AI 工具，反复切终端、复制粘贴上下文非常打断思路。**智能体委托 (`dsh-agent-delegate`)** 帮你把它们收进同一个对话窗口：

- ⚡ **原生 `$` 唤起与单轮并发委派**：在 DeepSeek Harness 对话输入框输入 `$` 即可唤起已配置就绪的本地智能体面板（如 `$claude`、`$workbuddy`、`$gemini`、`$opencode`，支持一条消息选多个并行委派，亦兼容 `@mention`）；未提及且未锁定时 `agent/pre-step` 零注入，绝不劫持 DSH 原生对话。
- 🔒 **零 API Key 托管与沙箱护栏**：直接复用本机已有登录态与额度，环境变量白名单清洗（剥离 `DSH_*`、`DEEPSEEK_*`、`*_INTERNAL_SECRET`）、敏感目录拦截，以及 `auto` 模式下仍强制升级审批的高危命令护栏。
- 🧩 **三层零配置桥接**：内置通用 ACP 客户端（`@agentclientprotocol/sdk`），免 `PATH` 自动发现 WorkBuddy 桌面端内置 CLI，按需在隔离目录安装 ACP 桥接，离线自动降级为原生结构化 CLI 流。
- 🎨 **实时步骤卡片与 Diff 抽屉**：统一归一化异构事件流（UAEP），实时展示思考/文件读写/Shell/检索/MCP 步骤、内联 **允许本次 / 本轮全许 / 拒绝并说明**、右侧 Unified Diff 与原始 `stdout` 日志，以及可选 Git Worktree 隔离合并。

```mermaid
flowchart LR
    U["DSH 输入框<br/>@claude @codex 重构鉴权模块"] --> R{"显式路由器<br/>未提及零注入、绝不越权"}
    R --> A1["Claude Code<br/>ACP / stream-json"]
    R --> A2["Codex CLI<br/>ACP / exec --json"]
    R --> A3["WorkBuddy / Cursor / 千问 / 自定义"]
    A1 & A2 & A3 --> N["UAEP 事件归一化<br/>环境变量清洗 + 目录与高危命令护栏"]
    N --> UI["实时步骤卡片 · 内联审批<br/>右侧 Diff 抽屉 · Worktree 一键合并"]
```

---

## 📸 界面预览

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="./assets/screenshots/zh/02-governance-policy.png" alt="全局安全与治理策略" width="100%" />
      <p align="center"><sub><strong>全局安全与治理策略</strong> —— 配置默认权限模式、总超时/静默超时、最大并行数、自动补齐 ACP 桥接与 Git Worktree 写隔离</sub></p>
    </td>
    <td width="50%" valign="top">
      <img src="./assets/screenshots/zh/03-custom-agent-modal.png" alt="添加自定义 ACP / CLI 智能体" width="100%" />
      <p align="center"><sub><strong>零代码接入自定义 ACP / CLI</strong> —— 通过参数模板直接接入 Gemini CLI、OpenCode、Aider 等任意本地工具</sub></p>
    </td>
  </tr>
</table>

---

## 📊 方案对比

| 能力维度 | 智能体委托 | 手动切终端/IDE 窗口 | 通用 MCP / Shell 包装脚本 |
| :--- | :---: | :---: | :---: |
| **显式 `@mention` 与单轮多目标并行** | ✅ `@claude @codex` | ❌ 逐窗口复制粘贴 | ⚠️ 缺少多智能体交互路由 |
| **复用本机订阅（零第三方 Key 持久化）** | ✅ 不读也不存 API Key | ✅ | ❌ 常需单独配 API Key |
| **实时结构化步骤卡片（读写/Shell/MCP）** | ✅ 统一 UAEP 事件流 | ⚠️ 原始终端刷屏 | ❌ 黑盒返回大段纯文本 |
| **写操作内联审批 + 高危命令强制拦截** | ✅ 允许本次 / 全许 / 拒绝 | ⚠️ 仅终端交互 | ❌ 要么全放行要么失败 |
| **右侧 Unified Diff 抽屉 + Worktree 隔离** | ✅ 按文件预览 + 一键合并 | ❌ 手动 `git diff` | ❌ 无 Diff 审计界面 |
| **零配置 ACP 桥接 + 原生 CLI 离线降级** | ✅ 三层自动降级 | — | ❌ 单一协议易断裂 |
| **严格显式触发（绝不劫持主对话）** | ✅ 未提及零注入 | ✅ | ⚠️ 常改写全局 Prompt |

---

## 🚀 快速开始

> **还没装 DeepSeek Harness？** 在 Node.js ≥ 20 下运行 `npx @deepseek-ai/dsh web` 即可免安装体验 Web 工作台。请务必通过 `dsh plugin add`（或 DSH 左侧栏 **插件 → 添加插件**）安装；修改 Desktop 插件前请先退出桌面端应用。

### 方式 1：npm 包名直装（推荐，支持在 DSH 插件页查看版本与更新）
```bash
# 1. 按包名安装到 DeepSeek Harness
dsh plugin --profile web add @sysusicily/dsh-agent-delegate

# 2. 启动 DSH Web（桌面端请重启 App）
dsh web

# 3. 在任意对话中直接输入：
#    @claude 帮我审查 ./src 下的鉴权中间件
```

### 方式 2：GitHub 直装（仓库已含预构建 `lib/`）
```bash
dsh plugin --profile web add github:sysusicily/dsh-agent-delegate
```

### 方式 3：DSH 图形界面零命令行安装
1. 在 DSH 左侧栏点击 **插件 → 添加插件**。
2. 输入 `@sysusicily/dsh-agent-delegate`（或粘贴 `https://github.com/sysusicily/dsh-agent-delegate`）并点击 **安装**。
3. 打开左侧栏 **智能体委托** 探测本机就绪智能体，或直接在输入框 `@claude` / `@codex` / `@workbuddy`。

### 方式 4：从源码本地联调
```bash
git clone https://github.com/sysusicily/dsh-agent-delegate.git
cd dsh-agent-delegate
pnpm install && pnpm run build
dsh plugin --profile web add '@sysusicily/dsh-agent-delegate@link:'"$(pwd)"
```

---

## 🤖 支持的本地智能体

| 智能体 | 委派触发（含别名） | 传输协议与能力 | 本机准备 |
| :--- | :--- | :--- | :--- |
| **WorkBuddy** | `@workbuddy` `/ @wb` `/ @codebuddy` `/ @cbc` | 自动发现桌面端内置运行时（`codebuddy-lite-wb.mjs`）或全局 CLI；原生 `--acp --acp-transport stdio`（零桥接）+ `stream-json` 降级，审批、续接、多模型 | 安装 WorkBuddy Desktop 或 `npm i -g @tencent-ai/codebuddy-code` |
| **Claude Code** | `@claude` | 托管 ACP 桥接（`@agentclientprotocol/claude-agent-acp`）+ 原生 `claude -p --output-format stream-json --verbose`，审批、续接、Token/费用统计 | `npm i -g @anthropic-ai/claude-code` & `claude login` |
| **Codex (ChatGPT)** | `@codex` | 托管 ACP 桥接（`@agentclientprotocol/codex-acp`）/ `codex app-server` / `codex exec --json`（`exec resume`），沙箱模式与线程续接 | `npm i -g @openai/codex` & `codex login` |
| **Cursor Agent** | `@cursor` | `cursor-agent` / `agent`（`-p --output-format stream-json --workspace`），工作区限定、`--force` 与会话续接 | `curl https://cursor.com/install -fsS \| bash` & `cursor-agent login` |
| **Antigravity** | `@antigravity` `/ @agy` | `agy chat --json` 或 Local Conversations HTTP+SSE（`AGY_CONVERSATIONS_URL`），权限策略、Artifact 与会话续接 | 安装 Antigravity Desktop / `agy` CLI & `agy login` |
| **千问 (Qwen Code)** | `@qwen` `/ @qianwen` `/ @qw` `/ @千问` `/ @通义千问` | 原生 `qwen --acp` + `qwen -p --output-format stream-json`，`--approval-mode`（`plan` / `default` / `auto-edit`）与 `--resume` | `npm i -g @qwen-code/qwen-code` & `qwen` |
| **豆包 (Doubao CLI)** | `@doubao` `/ @db` `/ @豆包` | `doubao -p`（设置 `DOUBAO_PLATFORM=headless` 启用 `--platform headless`），NDJSON + 纯文本流双兼容与 `--resume` | 管理页一键「安装」（`npm i -g @bytedance/doubao-cli`）与 `doubao login` |
| **Gemini CLI** | `@gemini` | 原生 `gemini --experimental-acp` 双向 ACP 协议 | 管理页一键「安装」（`npm i -g @google/gemini-cli`） |
| **OpenCode** | `@opencode` | 原生 `opencode acp` 双向 ACP 协议 | 管理页一键「安装」（`npm i -g opencode-ai`） |
| **Aider** | `@aider` | 非交互式 `aider --message` 实时文本流模式 | 管理页一键「安装」（自动检测 `uv`/`pipx`/`pip`） |
| **自定义 ACP / CLI** | `@<custom-id>` `/ @custom:<id>` | 零代码接入 Goose 等任意 `acp` / `ndjson` / `plain-text` CLI，支持参数模板与 JSON 字段映射 | 管理页点「自定义智能体」配置 |

---

## 🔒 安全治理与项目架构

- **零密钥持久化**：5 秒上限健康探测仅检查本机认证状态文件是否存在，绝不读取、打印或保存第三方 API Key。
- **环境变量白名单与目录护栏**：仅保留系统/代理变量与目标智能体前缀（`WORKBUDDY_*` / `ANTHROPIC_*` / `OPENAI_*` / `CURSOR_*` / `AGY_*` / `QWEN_*` / `DOUBAO_*`），拒绝 `/`、`/etc`、`/usr`、`/bin`、`/sbin`、`/System`、`/root`、`~/.ssh`、`~/.gnupg`、`~/.aws`、`~/.kube`。
- **高危命令强制审批**：即使处于 `auto` 模式，命中针对根/家目录的 `rm -rf`、`git push --force`、`curl | sh`、`mkfs`、`dd of=/dev/...`、`chmod -R 777 /` 等命令仍强制挂起确认。
- **本地数据路径**（位于 `<profileDir>`，默认 `~/.dsh/profiles/default`）：`agent-delegate/settings.json`、`agent-delegate/bridges/`、`local-agent-runs/<runId>.jsonl`。

<details>
<summary><strong>🏗️ 目录结构、本地开发、卸载与发布指南</strong></summary>

```text
dsh-agent-delegate/
├── src/
│   ├── shared/                      # UAEP 契约、内置 CLI 快捷预设 (presets.ts) 与多智能体对比综合引擎 (compare.ts)
│   ├── host/                        # Cordis 入口、RPC、工具、显式路由、队列/审批/Worktree、探测、桥接、沙箱、Diff 与 adapters/
│   └── shell/                       # DelegateBar、DelegationRunCard、DiffDrawer、LocalAgentsPage、MultiAgentCompareView、事件归约与双语文案
├── tests/ & e2e/                    # Vitest 单元测试与 Playwright 端到端测试
└── scripts/                         # build.mjs、dev-web.sh、check-boundary.mjs、publish-npm.sh 与 publish-dsh-market.sh
```

```bash
# 本地开发与校验（Node >= 20, pnpm >= 10）
pnpm run build            # 并行构建 lib/host 与 lib/client/index.js
pnpm run typecheck        # TypeScript 类型检查
pnpm run check:boundary   # Host / Shell 导入边界静态校验
pnpm test                 # Vitest 单元测试
pnpm run test:e2e         # Playwright 端到端测试
pnpm pack                 # 打本地 .tgz 包

# 一键调起本地 deepseek-harness 源码联调（首次复制 .env.example 为 .env 并填写 DSH_REPO_DIR）
cp .env.example .env && pnpm run dev:web    # 或 pnpm run start:web（支持 --force-install / --no-start）

# 卸载
dsh plugin --profile <profile> remove @sysusicily/dsh-agent-delegate

# 一键发布到 npm（自动递增 patch 版本、类型检查、边界校验、测试、构建并推送）
./scripts/publish-npm.sh

# 发布到 dsh-market（需提前 gh auth login 并推送源码）
pnpm run publish:dsh-market:dry
pnpm run publish:dsh-market
```

</details>

---

## 🗺️ 路线图

- [x] 内置 WorkBuddy、Claude Code、Codex、Cursor、Antigravity、千问与豆包 7 款适配器
- [x] 零代码接入自定义 `acp` / `ndjson` / `plain-text` CLI
- [x] 实时 UAEP 步骤卡片、三级权限内联审批、Diff 抽屉与 Git Worktree 隔离
- [x] 内置 Gemini CLI、OpenCode 与 Aider 快捷预设
- [x] 多智能体结果对比与自动综合视图

查看 [open issues](https://github.com/sysusicily/dsh-agent-delegate/issues) 了解完整需求列表与讨论。

---

## 🤝 参与贡献

欢迎提交 Issue 和 Pull Request！

1. Fork 本仓库
2. 创建特性分支 (`git checkout -b feat/amazing-feature`)
3. 确保检查通过 (`pnpm run typecheck && pnpm run check:boundary && pnpm test && pnpm run build`)
4. 提交改动 (`git commit -m 'feat: add amazing feature'`)
5. 推送分支 (`git push origin feat/amazing-feature`) 并提 PR

---

## 📄 开源协议

本项目基于 [Apache License 2.0](./LICENSE) 开源。

---

<div align="center">
  如果 <strong>智能体委托</strong> 帮你省下了来回切终端的时间，欢迎点一颗 ⭐️ Star 支持一下！
</div>
