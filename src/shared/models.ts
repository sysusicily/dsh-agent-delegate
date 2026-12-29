/**
 * Curated candidate model suggestions and native CLI model configuration metadata
 * for all 10 built-in local AI agents.
 */
import type { LocalAgentId } from './protocol.js'

export interface NativeModelConfigInfo {
  /** Human-readable native config file path (e.g. `~/.claude/settings.json`). */
  configPath: string
  /** Interactive CLI command & slash command for switching models natively. */
  interactiveHint: string
  /** Optional CLI command to launch in terminal for interactive model setup. */
  terminalCommand?: string
  /** Optional macOS app bundle path for desktop-configured agents. */
  macosAppPath?: string
  /** Short Chinese summary of how this CLI natively configures its default model. */
  summaryZh: string
  /** Short English summary of how this CLI natively configures its default model. */
  summaryEn: string
}

export interface DiscoveredModelsResult {
  agentId: LocalAgentId
  /** Native default model currently detected from local CLI config/env (read-only, never reads secrets). */
  nativeDefaultModel?: string
  /** Live model IDs discovered from CLI (`opencode models`, `cursor-agent models`, `workbuddy --help`, etc.). */
  models: string[]
  source: 'cli-live' | 'config-file' | 'builtin'
  nativeConfig: NativeModelConfigInfo
}

export interface ModelConfigLaunchResult {
  agentId: LocalAgentId
  ok: boolean
  target: 'terminal' | 'app' | 'config-file' | 'agent-chat'
  message: string
  fallbackToAgent?: boolean
}

export interface AgentLoginLaunchResult {
  agentId: LocalAgentId
  ok: boolean
  target: 'terminal' | 'app' | 'agent-chat'
  command?: string
  message: string
  fallbackToAgent?: boolean
}

export interface NativeLoginConfigInfo {
  /** Primary CLI binary candidates to check on PATH. */
  binaryCandidates: readonly string[]
  /** Subcommand arguments for login (empty array = interactive CLI launches login directly). */
  loginArgs: readonly string[]
  /** Optional macOS Desktop app bundle path for app-based sign-in. */
  macosAppPath?: string
  /** Human-readable login command hint. */
  displayCommand: string
  /** Whether this agent relies on API key env vars rather than an interactive CLI login command. */
  envKeyOnly?: boolean
}

export const AGENT_NATIVE_LOGIN_CONFIGS: Readonly<Record<string, NativeLoginConfigInfo>> = {
  workbuddy: {
    binaryCandidates: ['workbuddy', 'codebuddy', 'cbc', 'codebuddy-code'],
    loginArgs: [],
    macosAppPath: '/Applications/WorkBuddy.app',
    displayCommand: 'WorkBuddy Desktop 或 codebuddy',
  },
  claude: {
    binaryCandidates: ['claude'],
    loginArgs: ['login'],
    displayCommand: 'claude login',
  },
  codex: {
    binaryCandidates: ['codex'],
    loginArgs: ['login'],
    displayCommand: 'codex login',
  },
  cursor: {
    binaryCandidates: ['cursor-agent', 'agent'],
    loginArgs: ['login'],
    displayCommand: 'cursor-agent login',
  },
  antigravity: {
    binaryCandidates: ['agy'],
    loginArgs: ['login'],
    macosAppPath: '/Applications/Antigravity.app',
    displayCommand: 'agy login',
  },
  qwen: {
    binaryCandidates: ['qwen', 'qwen-code'],
    loginArgs: [],
    displayCommand: 'qwen（交互内执行 /auth）',
  },
  doubao: {
    binaryCandidates: ['doubao', 'doubao-cli'],
    loginArgs: ['login'],
    displayCommand: 'doubao login',
  },
  gemini: {
    binaryCandidates: ['gemini'],
    loginArgs: [],
    displayCommand: 'gemini（浏览器 Google OAuth 登录）',
  },
  opencode: {
    binaryCandidates: ['opencode'],
    loginArgs: ['auth', 'login'],
    displayCommand: 'opencode auth login',
  },
  aider: {
    binaryCandidates: ['aider'],
    loginArgs: [],
    displayCommand: '配置 OPENAI_API_KEY / ANTHROPIC_API_KEY 环境变量',
    envKeyOnly: true,
  },
}

export function getNativeLoginConfigInfo(agentId: string): NativeLoginConfigInfo {
  const bare = agentId.startsWith('custom:') ? agentId.slice('custom:'.length) : agentId
  return AGENT_NATIVE_LOGIN_CONFIGS[bare] ?? {
    binaryCandidates: [bare],
    loginArgs: ['login'],
    displayCommand: `${bare} login`,
  }
}

export const BUILTIN_AGENT_MODEL_SUGGESTIONS: Readonly<Record<string, readonly string[]>> = {
  workbuddy: ['glm-5.1', 'glm-5v-turbo', 'kimi-k2.5', 'minimax-m2.7', 'deepseek-v3-2-volc', 'glm-4.7'],
  claude: ['claude-sonnet-4-6', 'claude-opus-4-6', 'claude-haiku-4-5'],
  codex: ['gpt-5-codex', 'gpt-5.1-codex', 'o3', 'o4-mini'],
  cursor: ['composer-1.5', 'claude-4-sonnet', 'gpt-5', 'gemini-2.5-pro'],
  antigravity: ['gemini-3-pro', 'gemini-2.5-pro', 'claude-sonnet-4-6'],
  qwen: ['qwen3-coder-plus', 'qwen3-coder-flash', 'qwen-max'],
  doubao: ['doubao-seed-code', 'doubao-1-5-pro-32k', 'doubao-seed-1-6'],
  gemini: ['gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-3-pro'],
  opencode: ['anthropic/claude-sonnet-4-6', 'openai/gpt-5', 'google/gemini-2.5-pro'],
  aider: ['sonnet', 'opus', 'gpt-5', 'o3-mini', 'deepseek'],
}

export const AGENT_NATIVE_MODEL_CONFIGS: Readonly<Record<string, NativeModelConfigInfo>> = {
  workbuddy: {
    configPath: '~/.workbuddy/settings.json',
    interactiveHint: 'WorkBuddy 桌面端设置 或 codebuddy → /model',
    terminalCommand: 'codebuddy',
    macosAppPath: '/Applications/WorkBuddy.app',
    summaryZh: '可在 WorkBuddy 桌面端设置默认模型，或通过 --model 指定本次会话模型',
    summaryEn: 'Configure default model in WorkBuddy Desktop or pass --model per session',
  },
  claude: {
    configPath: '~/.claude/settings.json',
    interactiveHint: 'claude → 输入 /model',
    terminalCommand: 'claude',
    summaryZh: '在终端运行 claude 后输入 /model 切换，或编辑 ~/.claude/settings.json 的 "model" 字段',
    summaryEn: 'Run `claude` and type `/model`, or set `"model"` in `~/.claude/settings.json`',
  },
  codex: {
    configPath: '~/.codex/config.toml',
    interactiveHint: 'codex → 输入 /model',
    terminalCommand: 'codex',
    summaryZh: '编辑 ~/.codex/config.toml 中的 model = "..."，或在 codex 交互界面输入 /model',
    summaryEn: 'Set `model = "..."` in `~/.codex/config.toml`, or type `/model` inside `codex`',
  },
  cursor: {
    configPath: '~/.cursor/cli-config.json',
    interactiveHint: 'cursor-agent models / /model',
    terminalCommand: 'cursor-agent',
    summaryZh: '运行 cursor-agent models 查看账号可用模型，或在交互界面输入 /model 切换',
    summaryEn: 'Run `cursor-agent models` to inspect account models or use `/model` interactively',
  },
  antigravity: {
    configPath: 'Antigravity Desktop 设置',
    interactiveHint: 'Antigravity 桌面端模型选择器 / agy --model',
    terminalCommand: 'agy',
    macosAppPath: '/Applications/Antigravity.app',
    summaryZh: '在 Antigravity 桌面端切换默认模型，或通过插件指定 --model 覆盖单次委派',
    summaryEn: 'Select default model in Antigravity Desktop or override per delegation with --model',
  },
  qwen: {
    configPath: '~/.qwen/settings.json',
    interactiveHint: 'qwen → 输入 /model',
    terminalCommand: 'qwen',
    summaryZh: '在 qwen 交互界面输入 /model，或在 ~/.qwen/settings.json 配置 model.name 与 modelProviders',
    summaryEn: 'Run `qwen` and type `/model`, or configure `model.name` / `modelProviders` in `~/.qwen/settings.json`',
  },
  doubao: {
    configPath: '~/.doubao/',
    interactiveHint: 'doubao config / doubao --model',
    terminalCommand: 'doubao',
    summaryZh: '在豆包 CLI 中通过 doubao 配置默认模型，或通过 --model 覆盖单次任务',
    summaryEn: 'Configure default model inside Doubao CLI or override via `--model`',
  },
  gemini: {
    configPath: '~/.gemini/settings.json',
    interactiveHint: 'gemini → 输入 /model（或设 GEMINI_MODEL）',
    terminalCommand: 'gemini',
    summaryZh: '运行 gemini 后输入 /model，或编辑 ~/.gemini/settings.json（也支持 GEMINI_MODEL 环境变量）',
    summaryEn: 'Run `gemini` and type `/model`, or set `"model"` in `~/.gemini/settings.json` / `GEMINI_MODEL`',
  },
  opencode: {
    configPath: '~/.config/opencode/opencode.json',
    interactiveHint: 'opencode models / opencode → /models',
    terminalCommand: 'opencode',
    summaryZh: '运行 opencode models 查看已配置模型，并在 ~/.config/opencode/opencode.json 设置 "model": "provider/model"',
    summaryEn: 'Run `opencode models` to list models and set `"model": "provider/model"` in `~/.config/opencode/opencode.json`',
  },
  aider: {
    configPath: '~/.aider.conf.yml',
    interactiveHint: '~/.aider.conf.yml（model: ...）或 AIDER_MODEL',
    terminalCommand: 'aider',
    summaryZh: '在 ~/.aider.conf.yml 中写入 model: <名称>，或设置环境变量 AIDER_MODEL',
    summaryEn: 'Set `model: <name>` in `~/.aider.conf.yml` or export `AIDER_MODEL`',
  },
}

export function getNativeModelConfigInfo(agentId: string): NativeModelConfigInfo {
  const bare = agentId.startsWith('custom:') ? agentId.slice('custom:'.length) : agentId
  return AGENT_NATIVE_MODEL_CONFIGS[bare] ?? {
    configPath: '自定义 CLI 配置文件',
    interactiveHint: `${bare} --model <model>`,
    terminalCommand: bare,
    summaryZh: `请查阅 ${bare} CLI 文档配置默认模型，或直接在上方选择/输入模型通过 --model 透传`,
    summaryEn: `Configure default model in ${bare} CLI settings, or specify a model above to pass via --model`,
  }
}

export function normalizeConfiguredModel(model?: string): string | undefined {
  if (typeof model !== 'string') return undefined
  const trimmed = model.trim()
  if (!trimmed || trimmed.toLowerCase() === 'auto') return undefined
  return trimmed
}

export function getAgentModelSuggestions(
  agentId: string,
  userPresets?: readonly string[],
  detectedDefault?: string,
  configuredModel?: string,
  discoveredModels?: readonly string[],
): string[] {
  const bare = agentId.startsWith('custom:') ? agentId.slice('custom:'.length) : agentId
  const seen = new Set<string>()
  const out: string[] = []

  const add = (val?: string) => {
    const clean = normalizeConfiguredModel(val)
    if (!clean || seen.has(clean)) return
    seen.add(clean)
    out.push(clean)
  }

  add(configuredModel)
  for (const m of userPresets ?? []) add(m)
  add(detectedDefault)
  for (const m of discoveredModels ?? []) add(m)
  for (const m of BUILTIN_AGENT_MODEL_SUGGESTIONS[bare] ?? []) add(m)

  return out
}
