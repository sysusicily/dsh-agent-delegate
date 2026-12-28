import { en, zh } from './locales.js';
function interpolate(template, vars) {
    if (!vars)
        return template;
    return template.replace(/\{(\w+)\}/g, (_match, name) => vars[name] !== undefined ? String(vars[name]) : `{${name}}`);
}
/**
 * Create a bilingual translator backed by `locale/zh.json` or `locale/en.json`,
 * or wrap a DSH host `ctx.locale.bind(NS)` function with `{var}` interpolation.
 */
export function createTranslator(source = 'zh') {
    if (typeof source === 'function') {
        return (key, vars) => interpolate(source(key), vars);
    }
    const dict = source === 'en' ? en : zh;
    return (key, vars) => interpolate(dict[key] ?? zh[key] ?? key, vars);
}
export const defaultTranslator = createTranslator('zh');
//# sourceMappingURL=i18n.js.map