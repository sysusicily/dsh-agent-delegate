<div align="center">
  <img src="./icon.svg" alt="Agent Delegate Logo" width="72" height="72" />
  <h1>Agent Delegate</h1>
  <p><strong>Dispatch tasks from DeepSeek Harness straight to Claude Code, Codex, Cursor, WorkBuddy, Antigravity, Qwen, Doubao, or any local CLI — with live step cards, inline approvals, and diff previews.</strong></p>

  <p>
    <a href="#-quick-start"><strong>Quick Start</strong></a> ·
    <a href="./README_CN.md">简体中文</a> ·
    <a href="https://github.com/sysusicily/dsh-agent-delegate/issues">Report Bug</a> ·
    <a href="https://github.com/sysusicily/dsh-agent-delegate/discussions">Discussions</a>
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
  <img src="./assets/screenshots/en/01-agents-overview.png" alt="Agent Delegate — Local Agents Management" width="100%" />
</div>

---

## ✨ Why Agent Delegate?

If you pay for multiple local AI coding tools (**Claude Code, Codex, Cursor, WorkBuddy, Qwen, Doubao**), switching terminals and copy-pasting context kills momentum. **Agent Delegate (`dsh-agent-delegate`)** solves this by:

- ⚡ **Native `$` Agent Picker & Parallel Delegation**: Type `$` directly in the DeepSeek Harness composer to summon configured local agents (e.g. `$claude`, `$workbuddy`, `$gemini`, `$opencode`, or `$claude $codex` in parallel; `@mention` also supported). Unspecified turns inject zero bytes into `agent/pre-step` and never hijack native DSH chat.
- 🔒 **Zero Credential Storage & Sandbox Guards**: Reuses each CLI's existing local login with allowlisted env scrubbing (stripping `DSH_*`, `DEEPSEEK_*`, `*_INTERNAL_SECRET`), CWD root guards, and mandatory destructive-command approval even in `auto` mode.
- 🧩 **Zero-Config 3-Tier Bridging**: Ships a built-in ACP client (`@agentclientprotocol/sdk`), auto-discovers WorkBuddy Desktop's bundled CLI with zero `PATH` setup, installs optional ACP bridges into an isolated profile directory, and falls back offline to native structured CLI streams.
- 🎨 **Structured Step Cards & Diff Drawer**: Normalizes heterogeneous CLI/ACP outputs into live step cards (thinking, file reads/writes, shell, search, MCP), inline **Allow Once / Allow All / Deny with Reason** prompts, slide-out unified diffs, raw `stdout` logs, and optional Git Worktree write isolation.

```mermaid
flowchart LR
    U["DSH Chat<br/>@claude @codex refactor auth"] --> R{"Explicit Router<br/>Zero hijack unless @ or locked"}
    R --> A1["Claude Code<br/>ACP / stream-json"]
    R --> A2["Codex CLI<br/>ACP / exec --json"]
    R --> A3["WorkBuddy / Cursor / Qwen / Custom"]
    A1 & A2 & A3 --> N["UAEP Event Normalizer<br/>Env Scrub + CWD & Destructive Guards"]
    N --> UI["Live Step Card · Inline Approval<br/>Diff Drawer · Worktree 1-Click Merge"]
```

---

## 📸 Screenshots

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="./assets/screenshots/en/02-governance-policy.png" alt="Global Security & Governance Policy" width="100%" />
      <p align="center"><sub><strong>Global Security &amp; Governance Policy</strong> — permission defaults, timeouts, concurrency, auto ACP bridge &amp; Git Worktree isolation</sub></p>
    </td>
    <td width="50%" valign="top">
      <img src="./assets/screenshots/en/03-custom-agent-modal.png" alt="Add Custom ACP / CLI Agent" width="100%" />
      <p align="center"><sub><strong>Zero-Code Custom ACP / CLI</strong> — register Gemini CLI, OpenCode, Aider, or any local tool via arg templates</sub></p>
    </td>
  </tr>
</table>

---

## 📊 Comparison

| Capability | Agent Delegate | Switching Terminals Manually | Generic MCP / Shell Wrappers |
| :--- | :---: | :---: | :---: |
| **Parallel `@mention` Routing in One Turn** | ✅ `@claude @codex` | ❌ Copy-paste per window | ⚠️ No multi-agent UI |
| **Reuses Local Subscriptions (Zero Keys Stored)** | ✅ Never reads/stores keys | ✅ | ❌ Often needs separate API keys |
| **Live Structured Step Cards (File / Shell / MCP)** | ✅ Unified UAEP stream | ⚠️ Raw terminal scrollback | ❌ Single opaque text blob |
| **Inline Write Approval & Destructive Guard** | ✅ Allow Once / All / Deny | ⚠️ Terminal prompt only | ❌ All-or-nothing |
| **Unified Diff Drawer + Git Worktree Isolation** | ✅ Per-file diff & 1-click merge | ❌ Manual `git diff` | ❌ Not included |
| **Zero-Config ACP + Native CLI Fallback** | ✅ 3-tier bridge + offline fallback | — | ❌ Single fragile transport |
| **Strict Explicit-Only (Zero Hijacking)** | ✅ Zero injection unmentioned | ✅ | ⚠️ Frequently intercepts prompts |

---

## 🚀 Quick Start

> **New to DeepSeek Harness?** Launch a zero-install Web workbench first with `npx @deepseek-ai/dsh web` (Node.js ≥ 20). Always install DSH plugins via `dsh plugin add` (or DSH UI **Plugins → Add Plugin**); `pnpm add` does not activate plugins. Quit DSH Desktop before modifying `--profile desktop`.

### Option 1: Install from npm (Recommended — supports version list & updates in DSH UI)
```bash
# 1. Install by package name into DeepSeek Harness
dsh plugin --profile web add @sysusicily/dsh-agent-delegate

# 2. Launch DSH Web (or restart DSH Desktop)
dsh web

# 3. Try in any chat:
#    @claude review the auth middleware in ./src
```

### Option 2: Direct GitHub Install (prebuilt `lib/` included)
```bash
dsh plugin --profile web add github:sysusicily/dsh-agent-delegate
```

### Option 3: Zero-CLI Install via DSH UI
1. Open **Plugins → Add Plugin** in the DSH left sidebar.
2. Search/enter `@sysusicily/dsh-agent-delegate` (or paste `https://github.com/sysusicily/dsh-agent-delegate`) and click **Install**.
3. Open **Agent Delegate** in the left sidebar to probe ready local agents, or mention `@claude` / `@codex` / `@workbuddy` right in chat.

### Option 4: From Source (Local Development)
```bash
git clone https://github.com/sysusicily/dsh-agent-delegate.git
cd dsh-agent-delegate
pnpm install && pnpm run build
dsh plugin --profile web add '@sysusicily/dsh-agent-delegate@link:'"$(pwd)"
```

---

## 🤖 Supported Local Agents

| Agent | Trigger & Aliases | Transport & Capabilities | Local Setup |
| :--- | :--- | :--- | :--- |
| **WorkBuddy** | `@workbuddy` `/ @wb` `/ @codebuddy` `/ @cbc` | Auto-discovers Desktop bundled runtime (`codebuddy-lite-wb.mjs`) or global CLI; native `--acp --acp-transport stdio` (zero bridge) + `stream-json` fallback, approvals, resume, multi-model | Install WorkBuddy Desktop or `npm i -g @tencent-ai/codebuddy-code` |
| **Claude Code** | `@claude` | Managed ACP bridge (`@agentclientprotocol/claude-agent-acp`) + native `claude -p --output-format stream-json --verbose`, approvals, resume, token/cost metrics | `npm i -g @anthropic-ai/claude-code` & `claude login` |
| **Codex (ChatGPT)** | `@codex` | Managed ACP bridge (`@agentclientprotocol/codex-acp`) / `codex app-server` / `codex exec --json` (`exec resume`), sandbox modes & thread resume | `npm i -g @openai/codex` & `codex login` |
| **Cursor Agent** | `@cursor` | `cursor-agent` / `agent` (`-p --output-format stream-json --workspace`), workspace scoping, `--force`, session resume | `curl https://cursor.com/install -fsS \| bash` & `cursor-agent login` |
| **Antigravity** | `@antigravity` `/ @agy` | `agy chat --json` or Local Conversations HTTP+SSE (`AGY_CONVERSATIONS_URL`), permission policy, artifacts & conversation resume | Install Antigravity Desktop / `agy` CLI & `agy login` |
| **Qwen Code (千问)** | `@qwen` `/ @qianwen` `/ @qw` `/ @千问` `/ @通义千问` | Native `qwen --acp` + `qwen -p --output-format stream-json`, `--approval-mode` (`plan` / `default` / `auto-edit`) & `--resume` | `npm i -g @qwen-code/qwen-code` & `qwen` |
| **Doubao CLI (豆包)** | `@doubao` `/ @db` `/ @豆包` | `doubao -p` (`--platform headless` when `DOUBAO_PLATFORM=headless`), dual NDJSON + plain-text streaming & `--resume` | One-click **Install** (`npm i -g @bytedance/doubao-cli`) & `doubao login` |
| **Gemini CLI** | `@gemini` | Native `gemini --experimental-acp` bidirectional ACP protocol | One-click **Install** (`npm i -g @google/gemini-cli`) |
| **OpenCode** | `@opencode` | Native `opencode acp` bidirectional ACP protocol | One-click **Install** (`npm i -g opencode-ai`) |
| **Aider** | `@aider` | Non-interactive `aider --message` streaming mode | One-click **Install** (`uv`/`pipx`/`pip`) |
| **Custom ACP / CLI** | `@<custom-id>` `/ @custom:<id>` | Zero-code setup for Goose or any custom `acp` / `ndjson` / `plain-text` CLI with arg templates & JSON mapping | Click **Custom Agent** in the management page |

---

## 🔒 Security, Governance & Architecture

- **Zero Credential Persistence**: Bounded 5-second health probes only check local auth presence; third-party API keys are never read, logged, or stored.
- **Env Allowlist & CWD Guard**: Passes only safe OS/proxy vars plus the target agent's own prefixes (`WORKBUDDY_*`, `ANTHROPIC_*`, `OPENAI_*`, `CURSOR_*`, `AGY_*`, `QWEN_*`, `DOUBAO_*`); blocks `/`, `/etc`, `/usr`, `/bin`, `/sbin`, `/System`, `/root`, `~/.ssh`, `~/.gnupg`, `~/.aws`, `~/.kube`.
- **Mandatory Destructive Escalation**: High-risk commands (`rm -rf` on root/home, `git push --force`, `curl | sh`, `mkfs`, `dd of=/dev/...`, `chmod -R 777 /`) always pause for approval.
- **Local Data** (under `<profileDir>`, default `~/.dsh/profiles/default`): `agent-delegate/settings.json`, `agent-delegate/bridges/`, and `local-agent-runs/<runId>.jsonl`.

<details>
<summary><strong>🏗️ Project Structure, Development, Uninstall & Publishing</strong></summary>

```text
dsh-agent-delegate/
├── src/
│   ├── shared/                      # UAEP protocol, built-in CLI presets (presets.ts) & consensus engine (compare.ts)
│   ├── host/                        # Cordis entry, RPC, tool, explicit router, manager, probe, bridge-runtime, sandbox, diff-capture & adapters/
│   └── shell/                       # DelegateBar, DelegationRunCard, DiffDrawer, LocalAgentsPage, MultiAgentCompareView, mirror & zh/en locales
├── tests/ & e2e/                    # Vitest unit/adapter/UI tests & Playwright E2E flows
└── scripts/                         # build.mjs, dev-web.sh, check-boundary.mjs, publish-npm.sh & publish-dsh-market.sh
```

```bash
# Development & checks (Node >= 20, pnpm >= 10)
pnpm run build            # Parallel tsc (lib/host) + tsdown (lib/client/index.js)
pnpm run typecheck        # TypeScript check
pnpm run check:boundary   # Static Host / Shell import isolation check
pnpm test                 # Vitest suite
pnpm run test:e2e         # Playwright E2E suite
pnpm pack                 # Build local .tgz tarball

# One-command dev loop against local deepseek-harness source (copy .env.example to .env and set DSH_REPO_DIR first)
cp .env.example .env && pnpm run dev:web    # or pnpm run start:web (supports --force-install / --no-start)

# Uninstall
dsh plugin --profile <profile> remove @sysusicily/dsh-agent-delegate

# Publish to npm (auto-bumps patch version, typechecks, checks boundary, tests, builds, and publishes)
./scripts/publish-npm.sh

# Publish to dsh-market (requires gh auth login & committed source)
pnpm run publish:dsh-market:dry
pnpm run publish:dsh-market
```

</details>

---

## 🗺️ Roadmap

- [x] Built-in adapters for WorkBuddy, Claude Code, Codex, Cursor, Antigravity, Qwen Code & Doubao CLI
- [x] Zero-code custom `acp` / `ndjson` / `plain-text` CLI registration
- [x] Live UAEP step cards, inline 3-tier approvals, Diff Drawer & Git Worktree isolation
- [x] Built-in presets for Gemini CLI, OpenCode & Aider
- [x] Multi-agent compare & consensus synthesis view

See the [open issues](https://github.com/sysusicily/dsh-agent-delegate/issues) for a full list of proposed features and known issues.

---

## 🤝 Contributing

Contributions are welcome and greatly appreciated!

1. Fork the repository
2. Create your feature branch (`git checkout -b feat/amazing-feature`)
3. Run `pnpm run typecheck && pnpm run check:boundary && pnpm test && pnpm run build`
4. Commit your changes (`git commit -m 'feat: add amazing feature'`)
5. Push to the branch (`git push origin feat/amazing-feature`) and open a Pull Request

---

## 📄 License

Distributed under the [Apache License 2.0](./LICENSE).

---

<div align="center">
  If <strong>Agent Delegate</strong> saves you time, please consider giving it a ⭐️ on GitHub!
</div>
