import { reactive } from 'vue';

export interface AppearancePrefs {
  sidebarWidth: number;
}

const STORAGE_KEY = 'worthyhall.sidebar.v1';
const DEFAULT_SIDEBAR_WIDTH = 212;

function loadStoredPrefs(): AppearancePrefs {
  if (typeof window === 'undefined') return { sidebarWidth: DEFAULT_SIDEBAR_WIDTH };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { sidebarWidth: DEFAULT_SIDEBAR_WIDTH };
    const parsed = JSON.parse(raw) as Partial<AppearancePrefs>;
    return {
      sidebarWidth:
        typeof parsed.sidebarWidth === 'number' && parsed.sidebarWidth >= 176 && parsed.sidebarWidth <= 296
          ? Math.round(parsed.sidebarWidth)
          : DEFAULT_SIDEBAR_WIDTH,
    };
  } catch {
    return { sidebarWidth: DEFAULT_SIDEBAR_WIDTH };
  }
}

const prefs = reactive<AppearancePrefs>(loadStoredPrefs());

export function applyAppearancePrefs(): void {
  if (typeof document === 'undefined') return;
  document.documentElement.style.setProperty('--wh-side-w', `${prefs.sidebarWidth}px`);
}

export function updateAppearancePrefs(patch: Partial<AppearancePrefs>): void {
  Object.assign(prefs, patch);
  applyAppearancePrefs();
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...prefs }));
    } catch {
      // ignore storage quota errors
    }
  }
}

export function initAppearancePrefs(): void {
  applyAppearancePrefs();
}

export function useAppearancePrefs() {
  return {
    prefs,
    updateAppearancePrefs,
  };
}
