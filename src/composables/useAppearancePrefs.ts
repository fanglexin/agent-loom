import { computed, reactive, ref } from 'vue';

export type StylePresetId = 'minimal-light' | 'obsidian-dark' | 'warm-paper' | 'compact-studio';
export type ThemeTone = 'light' | 'dark' | 'warm';
export type ThemePreference = 'system' | ThemeTone;
export type NavLayout = 'sidebar' | 'topbar';
export type UiDensity = 'comfortable' | 'compact';
export type RadiusStyle = 'sharp' | 'default' | 'soft';
export type FontScale = 'compact' | 'default' | 'large';

export interface AppearancePrefs {
  presetId: StylePresetId | 'system' | 'custom';
  theme: ThemePreference;
  navLayout: NavLayout;
  density: UiDensity;
  radiusStyle: RadiusStyle;
  fontScale: FontScale;
  sidebarWidth: number;
}

export interface StylePresetMeta {
  id: StylePresetId;
  previewBg: string;
  previewSurface: string;
  previewAccent: string;
  previewText: string;
  prefs: Omit<AppearancePrefs, 'presetId' | 'theme'> & { theme: ThemeTone };
}

export const STYLE_PRESETS: StylePresetMeta[] = [
  {
    id: 'minimal-light',
    previewBg: '#fafafa',
    previewSurface: '#ffffff',
    previewAccent: '#18181b',
    previewText: '#09090b',
    prefs: {
      theme: 'light',
      navLayout: 'sidebar',
      density: 'comfortable',
      radiusStyle: 'default',
      fontScale: 'default',
      sidebarWidth: 212,
    },
  },
  {
    id: 'obsidian-dark',
    previewBg: '#0b0d11',
    previewSurface: '#13161c',
    previewAccent: '#60a5fa',
    previewText: '#f4f4f5',
    prefs: {
      theme: 'dark',
      navLayout: 'sidebar',
      density: 'comfortable',
      radiusStyle: 'default',
      fontScale: 'default',
      sidebarWidth: 212,
    },
  },
  {
    id: 'warm-paper',
    previewBg: '#f5f1e8',
    previewSurface: '#fdfaf3',
    previewAccent: '#b45309',
    previewText: '#2c241b',
    prefs: {
      theme: 'warm',
      navLayout: 'sidebar',
      density: 'comfortable',
      radiusStyle: 'soft',
      fontScale: 'large',
      sidebarWidth: 220,
    },
  },
  {
    id: 'compact-studio',
    previewBg: '#f4f4f5',
    previewSurface: '#ffffff',
    previewAccent: '#2563eb',
    previewText: '#09090b',
    prefs: {
      theme: 'light',
      navLayout: 'topbar',
      density: 'compact',
      radiusStyle: 'sharp',
      fontScale: 'compact',
      sidebarWidth: 188,
    },
  },
];

const STORAGE_KEY = 'agentloom.appearance.v2';
const LEGACY_SIDEBAR_KEY = 'agentloom.sidebar.v1';

const DEFAULT_PREFS: AppearancePrefs = {
  presetId: 'system',
  theme: 'system',
  navLayout: 'sidebar',
  density: 'comfortable',
  radiusStyle: 'default',
  fontScale: 'default',
  sidebarWidth: 212,
};

function detectSystemTheme(): 'light' | 'dark' {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 'light';
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function clampSidebarWidth(val: unknown, fallback = DEFAULT_PREFS.sidebarWidth): number {
  return typeof val === 'number' && val >= 176 && val <= 296 ? Math.round(val) : fallback;
}

function loadStoredPrefs(): AppearancePrefs {
  if (typeof window === 'undefined') return { ...DEFAULT_PREFS };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AppearancePrefs>;
      return {
        presetId:
          parsed.presetId === 'minimal-light' ||
          parsed.presetId === 'obsidian-dark' ||
          parsed.presetId === 'warm-paper' ||
          parsed.presetId === 'compact-studio' ||
          parsed.presetId === 'system' ||
          parsed.presetId === 'custom'
            ? parsed.presetId
            : DEFAULT_PREFS.presetId,
        theme:
          parsed.theme === 'system' ||
          parsed.theme === 'light' ||
          parsed.theme === 'dark' ||
          parsed.theme === 'warm'
            ? parsed.theme
            : DEFAULT_PREFS.theme,
        navLayout:
          parsed.navLayout === 'sidebar' || parsed.navLayout === 'topbar'
            ? parsed.navLayout
            : DEFAULT_PREFS.navLayout,
        density:
          parsed.density === 'comfortable' || parsed.density === 'compact'
            ? parsed.density
            : DEFAULT_PREFS.density,
        radiusStyle:
          parsed.radiusStyle === 'sharp' || parsed.radiusStyle === 'default' || parsed.radiusStyle === 'soft'
            ? parsed.radiusStyle
            : DEFAULT_PREFS.radiusStyle,
        fontScale:
          parsed.fontScale === 'compact' || parsed.fontScale === 'default' || parsed.fontScale === 'large'
            ? parsed.fontScale
            : DEFAULT_PREFS.fontScale,
        sidebarWidth: clampSidebarWidth(parsed.sidebarWidth),
      };
    }

    const legacyRaw = window.localStorage.getItem(LEGACY_SIDEBAR_KEY);
    if (legacyRaw) {
      const legacyParsed = JSON.parse(legacyRaw) as { sidebarWidth?: number };
      return {
        ...DEFAULT_PREFS,
        sidebarWidth: clampSidebarWidth(legacyParsed.sidebarWidth),
      };
    }
  } catch {
    // ignore storage errors
  }
  return { ...DEFAULT_PREFS };
}

const prefs = reactive<AppearancePrefs>(loadStoredPrefs());
const systemTheme = ref<'light' | 'dark'>(detectSystemTheme());
export const resolvedTheme = computed<ThemeTone>(() =>
  prefs.theme === 'system' ? systemTheme.value : prefs.theme,
);
let mediaListenerBound = false;

function persistPrefs(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...prefs }));
  } catch {
    // ignore storage quota errors
  }
}

export function applyAppearancePrefs(): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.style.setProperty('--wh-side-w', `${prefs.sidebarWidth}px`);
  root.dataset.theme = resolvedTheme.value;
  root.dataset.density = prefs.density;
  root.dataset.radius = prefs.radiusStyle;
  root.dataset.fontScale = prefs.fontScale;
}

export function updateAppearancePrefs(patch: Partial<AppearancePrefs>): void {
  const isManualOverride =
    patch.presetId === undefined &&
    (patch.theme !== undefined ||
      patch.navLayout !== undefined ||
      patch.density !== undefined ||
      patch.radiusStyle !== undefined ||
      patch.fontScale !== undefined);

  Object.assign(prefs, patch);
  if (isManualOverride) {
    const matched = STYLE_PRESETS.find(
      (p) =>
        p.prefs.theme === prefs.theme &&
        p.prefs.navLayout === prefs.navLayout &&
        p.prefs.density === prefs.density &&
        p.prefs.radiusStyle === prefs.radiusStyle &&
        p.prefs.fontScale === prefs.fontScale,
    );
    const isSystemDefault =
      prefs.theme === DEFAULT_PREFS.theme &&
      prefs.navLayout === DEFAULT_PREFS.navLayout &&
      prefs.density === DEFAULT_PREFS.density &&
      prefs.radiusStyle === DEFAULT_PREFS.radiusStyle &&
      prefs.fontScale === DEFAULT_PREFS.fontScale;
    prefs.presetId = matched ? matched.id : isSystemDefault ? 'system' : 'custom';
  }
  applyAppearancePrefs();
  persistPrefs();
}

export function applyStylePreset(presetId: StylePresetId): StylePresetMeta {
  const found = STYLE_PRESETS.find((p) => p.id === presetId) || STYLE_PRESETS[0];
  Object.assign(prefs, {
    presetId: found.id,
    ...found.prefs,
  });
  applyAppearancePrefs();
  persistPrefs();
  return found;
}

export function cycleStylePreset(): StylePresetMeta {
  const idx = STYLE_PRESETS.findIndex((p) => p.id === prefs.presetId);
  const next = STYLE_PRESETS[(idx + 1) % STYLE_PRESETS.length];
  return applyStylePreset(next.id);
}

export function resetAppearancePrefs(): void {
  Object.assign(prefs, { ...DEFAULT_PREFS });
  applyAppearancePrefs();
  persistPrefs();
}

export function initAppearancePrefs(): void {
  systemTheme.value = detectSystemTheme();
  applyAppearancePrefs();
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function' && !mediaListenerBound) {
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (event: MediaQueryListEvent) => {
      systemTheme.value = event.matches ? 'dark' : 'light';
      applyAppearancePrefs();
    };
    mediaQuery.addEventListener?.('change', onChange);
    mediaListenerBound = true;
  }
}

export function useAppearancePrefs() {
  return {
    prefs,
    resolvedTheme,
    presets: STYLE_PRESETS,
    updateAppearancePrefs,
    applyStylePreset,
    cycleStylePreset,
    resetAppearancePrefs,
  };
}
