/**
 * Built-in quick-add presets for popular third-party local AI CLI agents
 * (Gemini CLI, OpenCode, Aider) built on top of `CustomAgentConfig`.
 */
import type { AgentVisualToken, CustomAgentConfig } from './protocol.js'

export type BuiltinPresetId = 'gemini' | 'opencode' | 'aider'

export interface CustomAgentPreset extends CustomAgentConfig {
  presetId: BuiltinPresetId
  descriptionZh: string
  descriptionEn: string
  brandToken: AgentVisualToken
}

export const BUILTIN_CUSTOM_AGENT_PRESETS: readonly CustomAgentPreset[] = [
  {
    presetId: 'gemini',
    id: 'gemini',
    displayName: 'Gemini CLI',
    command: 'gemini',
    args: ['--experimental-acp'],
    probeArgs: ['--version'],
    protocol: 'acp',
    defaultModel: 'gemini-2.5-pro',
    installHint: 'npm install -g @google/gemini-cli',
    loginHint: 'gemini (Google OAuth or export GEMINI_API_KEY)',
    envPrefixes: ['GEMINI_', 'GOOGLE_'],
    descriptionZh: 'Google 官方终端智能体，通过原生 --experimental-acp 双向协议接入',
    descriptionEn: 'Official Google Gemini CLI connected via native --experimental-acp stdio protocol',
    brandToken: { accent: '#1a73e8', soft: '#e8f0fe', line: '#aecbfa', mark: '✦' },
  },
  {
    presetId: 'opencode',
    id: 'opencode',
    displayName: 'OpenCode',
    command: 'opencode',
    args: ['acp'],
    probeArgs: ['--version'],
    protocol: 'acp',
    defaultModel: 'auto',
    installHint: 'npm install -g opencode-ai',
    loginHint: 'opencode auth login',
    envPrefixes: ['OPENCODE_', 'OPENAI_', 'ANTHROPIC_', 'GEMINI_'],
    descriptionZh: '开源多模型终端编码智能体，通过原生 opencode acp 协议接入',
    descriptionEn: 'Open-source multi-model terminal coding agent via native `opencode acp` protocol',
    brandToken: { accent: '#0b7285', soft: '#e3fafc', line: '#99e9f2', mark: '⌘' },
  },
  {
    presetId: 'aider',
    id: 'aider',
    displayName: 'Aider',
    command: 'aider',
    args: ['--message', '{{prompt}}', '--yes-always', '--no-auto-commits'],
    probeArgs: ['--version'],
    protocol: 'plain-text',
    defaultModel: 'auto',
    installHint: 'pip install aider-chat',
    loginHint: 'export OPENAI_API_KEY=... or ANTHROPIC_API_KEY=...',
    envPrefixes: ['AIDER_', 'OPENAI_', 'ANTHROPIC_', 'GEMINI_', 'OPENROUTER_'],
    descriptionZh: 'Git 友好的终端结对编程助手，非交互式 --message 模式输出流',
    descriptionEn: 'Git-native AI pair programming CLI running in non-interactive `--message` streaming mode',
    brandToken: { accent: '#2b8a3e', soft: '#ebfbee', line: '#b2f2bb', mark: '◈' },
  },
] as const

const PRESET_MAP = new Map<string, CustomAgentPreset>(
  BUILTIN_CUSTOM_AGENT_PRESETS.map(p => [p.id, p]),
)

export function getCustomAgentPreset(idOrAgentId: string): CustomAgentPreset | undefined {
  const normalized = idOrAgentId.startsWith('custom:') ? idOrAgentId.slice('custom:'.length) : idOrAgentId
  return PRESET_MAP.get(normalized.toLowerCase())
}

export function toCustomAgentConfig(preset: CustomAgentPreset): CustomAgentConfig {
  return {
    id: preset.id,
    displayName: preset.displayName,
    command: preset.command,
    args: preset.args ? [...preset.args] : undefined,
    probeArgs: preset.probeArgs ? [...preset.probeArgs] : undefined,
    resumeArgs: preset.resumeArgs ? [...preset.resumeArgs] : undefined,
    protocol: preset.protocol,
    fieldMap: preset.fieldMap ? { ...preset.fieldMap } : undefined,
    defaultModel: preset.defaultModel,
    installHint: preset.installHint,
    loginHint: preset.loginHint,
    envPrefixes: preset.envPrefixes ? [...preset.envPrefixes] : undefined,
  }
}
