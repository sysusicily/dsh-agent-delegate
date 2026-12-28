import { en, zh, type LocaleKey } from './locales.js'

export type Translator = (key: LocaleKey, vars?: Record<string, string | number>) => string

function interpolate(template: string, vars?: Record<string, string | number>): string {
  if (!vars) return template
  return template.replace(/\{(\w+)\}/g, (_match, name: string) =>
    vars[name] !== undefined ? String(vars[name]) : `{${name}}`,
  )
}

/**
 * Create a bilingual translator backed by `locale/zh.json` or `locale/en.json`,
 * or wrap a DSH host `ctx.locale.bind(NS)` function with `{var}` interpolation.
 */
export function createTranslator(
  source: 'zh' | 'en' | ((key: LocaleKey) => string) = 'zh',
): Translator {
  if (typeof source === 'function') {
    return (key, vars) => interpolate(source(key), vars)
  }
  const dict = source === 'en' ? en : zh
  return (key, vars) => interpolate(dict[key] ?? zh[key] ?? key, vars)
}

export const defaultTranslator: Translator = createTranslator('zh')
