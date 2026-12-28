import { type LocaleKey } from './locales.js';
export type Translator = (key: LocaleKey, vars?: Record<string, string | number>) => string;
/**
 * Create a bilingual translator backed by `locale/zh.json` or `locale/en.json`,
 * or wrap a DSH host `ctx.locale.bind(NS)` function with `{var}` interpolation.
 */
export declare function createTranslator(source?: 'zh' | 'en' | ((key: LocaleKey) => string)): Translator;
export declare const defaultTranslator: Translator;
//# sourceMappingURL=i18n.d.ts.map