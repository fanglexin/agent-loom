import { tx } from '../i18n';
import { fsApi } from '../api/scheduleApi';

export const LOCAL_RUNNER_ORIGIN = 'http://127.0.0.1:4310';

/**
 * Detect whether the frontend is running inside the Tauri v2 desktop WebView.
 */
export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/**
 * Resolve `/api/...` paths cleanly across:
 * - Tauri packaged desktop WebView (`http://tauri.localhost` / `tauri://localhost`) -> `http://127.0.0.1:4310/api/...`
 * - Vite dev server (`http://127.0.0.1:4311`, proxied) & browser (`http://127.0.0.1:4310`) -> relative `/api/...`
 */
export function resolveApiUrl(url: string): string {
  if (!url.startsWith('/')) return url;
  if (typeof window === 'undefined') return url;
  const origin = window.location.origin || '';
  const isTauriProtocol =
    origin.startsWith('tauri://') ||
    origin.startsWith('http://tauri.localhost') ||
    origin.startsWith('https://tauri.localhost') ||
    origin === 'null';
  if (isTauriRuntime() && isTauriProtocol) {
    return `${LOCAL_RUNNER_ORIGIN}${url}`;
  }
  return url;
}

export interface DirectoryPickOutcome {
  cancelled: boolean;
  path?: string;
  error?: string;
}

/**
 * Pick a local folder using the OS native Explorer dialog:
 * - In Tauri v2 desktop app: directly invokes Rust `tauri-plugin-dialog` (`IFileOpenDialog`),
 *   instantaneous, zero server round-trip, and records the selection to recent directories.
 * - In plain browser mode: falls back to local Node runner `/api/fs/pick-directory`.
 */
export async function pickDirectoryNativeBridge(
  initialPath?: string,
): Promise<DirectoryPickOutcome> {
  if (isTauriRuntime()) {
    try {
      const { open } = await import('@tauri-apps/plugin-dialog');
      const selected = await open({
        directory: true,
        multiple: false,
        defaultPath: initialPath || undefined,
        title: tx('选择目标代码仓库或工作区目录', 'Choose a repository or workspace directory'),
      });
      if (!selected) {
        return { cancelled: true };
      }
      const pickedPath = Array.isArray(selected) ? selected[0] : selected;
      if (!pickedPath) {
        return { cancelled: true };
      }
      // Best-effort persist to recent directories for quick-pick chips
      void fsApi.recordRecentDir(pickedPath).catch(() => undefined);
      return { cancelled: false, path: pickedPath };
    } catch (err) {
      return {
        cancelled: true,
        error: tx(`Tauri 原生目录选择失败：${(err as Error).message}`, `Tauri folder picker failed: ${(err as Error).message}`),
      };
    }
  }

  return fsApi.pickDirectoryNative(initialPath);
}

export async function cancelDirectoryPickerBridge(): Promise<void> {
  if (isTauriRuntime()) return;
  try {
    await fsApi.cancelPickDirectory();
  } catch {
    // ignore
  }
}
