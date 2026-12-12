import enUS from 'ant-design-vue/es/locale/en_US';
import zhCN from 'ant-design-vue/es/locale/zh_CN';
import { computed, ref } from 'vue';
import { commonMessages } from './locales/common';
import type { Locale, MessageDict } from './types';

export type { Locale, MessageDict } from './types';

const STORAGE_KEY = 'worthyhall.locale.v1';
export type LanguagePreference = Locale | 'system';

const zhMessages = {
  ...commonMessages.zh,
} as const;

const enMessages: Record<keyof typeof zhMessages, string> = {
  ...commonMessages.en,
};

export type MessageKey = keyof typeof zhMessages;

const MESSAGES: Record<Locale, Record<MessageKey, string>> = {
  'zh-CN': zhMessages,
  'en-US': enMessages,
};

function loadLanguagePreference(): LanguagePreference {
  if (typeof window !== 'undefined') {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved === 'zh-CN' || saved === 'en-US') {
        return saved;
      }
    } catch {
      // ignore storage read errors
    }
  }
  return 'system';
}

function detectSystemLocale(): Locale {
  const browser = typeof navigator === 'undefined' ? undefined : navigator;
  for (const language of browser?.languages?.length ? browser.languages : [browser?.language || '']) {
    const base = language.toLowerCase().split('-')[0];
    if (base === 'zh') return 'zh-CN';
    if (base === 'en') return 'en-US';
  }
  return 'en-US';
}

const preference = ref(loadLanguagePreference());
export const languagePreference = computed(() => preference.value);
const systemLocale = ref(detectSystemLocale());
export const locale = computed(() => preference.value === 'system' ? systemLocale.value : preference.value);

export const isEnglish = computed(() => locale.value === 'en-US');

export const antLocale = computed(() => (locale.value === 'en-US' ? enUS : zhCN));

function applyDocumentLocale(loc: Locale): void {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = loc;
  document.title = MESSAGES[loc]['app.title'];
}

export function setLocale(next: LanguagePreference): void {
  preference.value = next;
  applyDocumentLocale(locale.value);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // ignore storage quota errors
    }
  }
}

function updateSystemLocale(): void {
  systemLocale.value = detectSystemLocale();
  applyDocumentLocale(locale.value);
}

export function initI18n(): void {
  updateSystemLocale();
  if (typeof window !== 'undefined') window.addEventListener('languagechange', updateSystemLocale);
}

/**
 * Translate a strongly typed message key with optional `{param}` interpolation.
 */
export function t(key: MessageKey, params?: Record<string, string | number>): string {
  const dict = MESSAGES[locale.value] || MESSAGES['zh-CN'];
  let text = dict[key] ?? MESSAGES['zh-CN'][key] ?? String(key);
  if (params) {
    text = text.replace(/\{(\w+)\}/g, (token, name: string) =>
      Object.hasOwn(params, name) ? String(params[name]) : token,
    );
  }
  return text;
}

/**
 * Reactive bilingual helper for inline strings or domain-local copy.
 * Automatically tracks `locale.value` inside Vue render/computed functions.
 */
export function tx(zh: string, en: string): string {
  return locale.value === 'en-US' ? en : zh;
}

export function useI18n() {
  return {
    locale,
    isEnglish,
    antLocale,
    t,
    tx,
    setLocale,
    languagePreference,
  };
}
