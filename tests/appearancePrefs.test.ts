import { afterEach, describe, expect, it, vi } from 'vitest';

const STORAGE_KEY = 'agentloom.appearance.v2';

async function loadAppearance(initialDark: boolean, saved?: Record<string, unknown>) {
  const storage = new Map<string, string>();
  if (saved) storage.set(STORAGE_KEY, JSON.stringify(saved));

  let isDark = initialDark;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();

  const mediaQueryList = {
    media: '(prefers-color-scheme: dark)',
    get matches() {
      return isDark;
    },
    addEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
      listeners.add(listener);
    },
    removeEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
      listeners.delete(listener);
    },
  };

  const browser = {
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    },
    matchMedia: vi.fn(() => mediaQueryList),
  };

  const document = {
    documentElement: {
      dataset: {} as Record<string, string>,
      style: {
        properties: new Map<string, string>(),
        setProperty(name: string, value: string) {
          this.properties.set(name, value);
        },
      },
    },
  };

  vi.stubGlobal('window', browser);
  vi.resetModules();

  const mod = await import('../src/composables/useAppearancePrefs');
  vi.stubGlobal('document', document);
  mod.initAppearancePrefs();

  const setSystemDark = (nextDark: boolean) => {
    isDark = nextDark;
    const event = { matches: nextDark, media: mediaQueryList.media } as MediaQueryListEvent;
    for (const listener of listeners) {
      listener(event);
    }
  };

  return { mod, document, storage, setSystemDark };
}

afterEach(() => vi.unstubAllGlobals());

describe('appearance color scheme preferences', () => {
  it('defaults to following system color scheme and reacts to system changes', async () => {
    const { mod, document, setSystemDark } = await loadAppearance(true);

    expect(mod.useAppearancePrefs().prefs.theme).toBe('system');
    expect(mod.useAppearancePrefs().prefs.presetId).toBe('system');
    expect(mod.resolvedTheme.value).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');

    setSystemDark(false);
    expect(mod.resolvedTheme.value).toBe('light');
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('respects explicit theme overrides and resumes following system when switched back', async () => {
    const { mod, document, storage, setSystemDark } = await loadAppearance(false);

    mod.updateAppearancePrefs({ theme: 'warm' });
    expect(mod.useAppearancePrefs().prefs.presetId).toBe('custom');
    expect(mod.resolvedTheme.value).toBe('warm');
    expect(document.documentElement.dataset.theme).toBe('warm');

    setSystemDark(true);
    expect(mod.resolvedTheme.value).toBe('warm');
    expect(document.documentElement.dataset.theme).toBe('warm');

    mod.updateAppearancePrefs({ theme: 'system' });
    expect(mod.useAppearancePrefs().prefs.presetId).toBe('system');
    expect(mod.resolvedTheme.value).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(JSON.parse(storage.get(STORAGE_KEY)!).theme).toBe('system');
  });

  it('loads saved preferences and resets back to system default', async () => {
    const { mod, document } = await loadAppearance(true, {
      presetId: 'minimal-light',
      theme: 'light',
      navLayout: 'sidebar',
      density: 'comfortable',
      radiusStyle: 'default',
      fontScale: 'default',
      sidebarWidth: 212,
    });

    expect(mod.resolvedTheme.value).toBe('light');
    expect(document.documentElement.dataset.theme).toBe('light');

    mod.resetAppearancePrefs();
    expect(mod.useAppearancePrefs().prefs.theme).toBe('system');
    expect(mod.useAppearancePrefs().prefs.presetId).toBe('system');
    expect(mod.resolvedTheme.value).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
  });
});
