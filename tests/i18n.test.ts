import { afterEach, describe, expect, it, vi } from 'vitest';

const storageKey = 'worthyhall.locale.v1';

async function loadI18n(languages: string[], saved?: string) {
  const storage = new Map<string, string>();
  if (saved) storage.set(storageKey, saved);

  const browser = new EventTarget();
  Object.assign(browser, {
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    },
  });
  const navigator = { languages, language: languages[0] };
  const document = { documentElement: { lang: '' }, title: '' };
  vi.stubGlobal('window', browser);
  vi.stubGlobal('navigator', navigator);
  vi.resetModules();
  const i18n = await import('../src/i18n');
  vi.stubGlobal('document', document);
  i18n.initI18n();
  return { browser, navigator, document, storage, i18n };
}

afterEach(() => vi.unstubAllGlobals());

describe('display language settings', () => {
  it('follows the first supported system language and updates UI defaults', async () => {
    const { browser, navigator, document, i18n } = await loadI18n(['fr-FR', 'zh-TW', 'en-GB']);
    expect(i18n.languagePreference.value).toBe('system');
    expect(i18n.t('settings.title')).toBe('设置');
    expect(document.documentElement.lang).toBe('zh-CN');
    expect(document.title).toBe(i18n.t('app.title'));
    expect(i18n.antLocale.value.locale).toBe('zh-cn');

    navigator.languages = ['en-GB', 'zh-CN'];
    browser.dispatchEvent(new Event('languagechange'));
    expect(document.documentElement.lang).toBe('en-US');
    expect(i18n.t('settings.title')).toBe('Settings');
    expect(i18n.antLocale.value.locale).toBe('en');
  });

  it('saves an explicit choice even if it matches the current system language', async () => {
    const { browser, navigator, storage, i18n } = await loadI18n(['en-GB']);
    i18n.setLocale('en-US');
    expect(storage.get(storageKey)).toBe('en-US');

    navigator.languages = ['zh-Hans-CN'];
    browser.dispatchEvent(new Event('languagechange'));
    expect(i18n.locale.value).toBe('en-US');

    i18n.setLocale('system');
    expect(storage.get(storageKey)).toBe('system');
    expect(i18n.locale.value).toBe('zh-CN');
  });

  it('loads saved overrides and falls back to English for unsupported languages', async () => {
    const { i18n } = await loadI18n(['ja-JP'], 'zh-CN');
    expect(i18n.locale.value).toBe('zh-CN');
    i18n.setLocale('system');
    expect(i18n.locale.value).toBe('en-US');
  });
});
