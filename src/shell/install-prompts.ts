/**
 * Prompt builders for handing off installation, authentication, or troubleshooting
 * of a local AI agent into a native DSH Agent conversation.
 */
import type { NativeModelConfigInfo } from '../shared/models.js'
import type { LocalAgentProbeStatus } from '../shared/protocol.js'

export function buildAgentInstallTaskPrompt(
  agent: Pick<LocalAgentProbeStatus, 'id' | 'displayName' | 'installHint' | 'loginHint' | 'diagnostic'>,
  directError?: string,
): string {
  const lines: string[] = [
    `请帮我在本机安装并配置 **${agent.displayName}**（标识：\`${agent.id}\`），完成后验证可执行文件与版本号是否就绪。`,
  ]
  if (agent.installHint) {
    lines.push(`- 官方参考安装方式：\`${agent.installHint}\``)
  }
  if (agent.loginHint) {
    lines.push(`- 安装完成后的登录方式：\`${agent.loginHint}\``)
  }
  if (directError) {
    lines.push(`- 插件刚才尝试一键直接安装时遇到错误：\`${directError.slice(0, 300)}\`，请先排查环境/权限问题再完成安装。`)
  }
  lines.push(
    '',
    '请按当前操作系统环境检查前置依赖，执行安装步骤，并在完成后运行 `--version` 确认安装结果。如需我手动在浏览器登录或确认权限，请直接提示我。',
  )
  return lines.join('\n')
}

export function buildAgentLoginTaskPrompt(
  agent: Pick<LocalAgentProbeStatus, 'id' | 'displayName' | 'loginHint' | 'executablePath'>,
): string {
  const lines: string[] = [
    `本地智能体 **${agent.displayName}**（\`${agent.id}\`）已安装，但尚未完成本机登录认证，请帮我引导完成登录。`,
  ]
  if (agent.executablePath) {
    lines.push(`- 已探测路径：\`${agent.executablePath}\``)
  }
  if (agent.loginHint) {
    lines.push(`- 参考登录方式：\`${agent.loginHint}\``)
  }
  lines.push('', '请检查当前认证状态并引导我完成登录（不要把任何 API Key 写入项目文件）。')
  return lines.join('\n')
}

export function buildAgentModelConfigPrompt(
  agent: Pick<LocalAgentProbeStatus, 'id' | 'displayName' | 'executablePath'>,
  nativeInfo: NativeModelConfigInfo,
  discoveredModels?: readonly string[],
): string {
  const lines: string[] = [
    `请帮我配置本地智能体 **${agent.displayName}**（标识：\`${agent.id}\`）的原生默认模型。`,
    `- 原生配置文件 / 位置：\`${nativeInfo.configPath}\``,
    `- 原生交互方式：\`${nativeInfo.interactiveHint}\``,
  ]
  if (agent.executablePath) {
    lines.push(`- 已探测可执行文件：\`${agent.executablePath}\``)
  }
  if (discoveredModels && discoveredModels.length > 0) {
    lines.push(`- 已探测到的可用模型示例：${discoveredModels.slice(0, 8).map(m => `\`${m}\``).join('、')}`)
  }
  lines.push(
    '',
    '请先检查当前默认模型配置和可用模型列表，询问我想切换成哪个模型，然后帮我安全地更新对应原生配置文件（不泄露或写入敏感密钥到仓库），并在完成后验证生效。',
  )
  return lines.join('\n')
}
