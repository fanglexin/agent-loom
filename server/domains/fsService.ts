import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export interface NativePickerResult {
  cancelled: boolean;
  path?: string;
  error?: string;
}

let activePickerProcess: {
  child: ChildProcess;
  abort: (reason?: string) => void;
} | null = null;

/**
 * Kill any currently open native folder picker dialog so the UI can never get
 * stuck on "loading" and duplicate background dialogs never accumulate.
 */
export function cancelActiveDirectoryPicker(): boolean {
  if (!activePickerProcess) return false;
  const current = activePickerProcess;
  activePickerProcess = null;
  current.abort();
  return true;
}

/**
 * Python + tkinter.filedialog.askdirectory invokes the modern Windows 10/11
 * Explorer IFileOpenDialog (FOS_PICKFOLDERS) in ~80-150ms (vs. slow legacy
 * PowerShell WinForms SHBrowseForFolder) and pops cleanly above the browser
 * via a topmost withdrawn Tk root + HiDPI awareness.
 */
export function buildPythonFolderPickerScript(): string {
  return [
    'import ctypes, os, sys, tkinter as tk',
    'from tkinter import filedialog',
    'try:',
    '    ctypes.windll.shcore.SetProcessDpiAwareness(1)',
    'except Exception:',
    '    pass',
    'root = tk.Tk()',
    'root.withdraw()',
    "root.attributes('-topmost', True)",
    'root.update()',
    "init_dir = os.environ.get('GUILD_PICKER_INIT_DIR', '').strip()",
    "kwargs = {'parent': root, 'title': '选择目标代码仓库或工作区目录', 'mustexist': True}",
    'if init_dir and os.path.isdir(init_dir):',
    "    kwargs['initialdir'] = init_dir",
    'selected = filedialog.askdirectory(**kwargs)',
    'root.destroy()',
    'if selected:',
    '    sys.stdout.write(os.path.normpath(selected))',
    '    sys.stdout.flush()',
  ].join('\n');
}

function runPickerCommand(
  command: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  windowsHide: boolean,
): Promise<{ ok: boolean; spawnNotFound?: boolean; result: NativePickerResult }> {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide,
      env,
    });

    let stdout = '';
    let stderr = '';
    let settled = false;

    const killChild = () => {
      try {
        if (!child.killed) {
          child.kill('SIGTERM');
        }
      } catch {
        // ignore
      }
    };

    const finish = (payload: {
      ok: boolean;
      spawnNotFound?: boolean;
      result: NativePickerResult;
    }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (activePickerProcess?.child === child) {
        activePickerProcess = null;
      }
      resolve(payload);
    };

    activePickerProcess = {
      child,
      abort: (reason?: string) => {
        killChild();
        finish({
          ok: true,
          result: { cancelled: true, error: reason },
        });
      },
    };

    const timer = setTimeout(() => {
      killChild();
      finish({
        ok: true,
        result: { cancelled: true, error: '系统目录选择超时，请重试' },
      });
    }, 180_000);

    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf-8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf-8');
    });
    child.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') {
        finish({
          ok: false,
          spawnNotFound: true,
          result: { cancelled: true, error: err.message },
        });
        return;
      }
      finish({ ok: false, result: { cancelled: true, error: err.message } });
    });
    child.on('close', (code) => {
      const picked = stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find(Boolean);
      if (picked) {
        finish({
          ok: true,
          result: { cancelled: false, path: path.normalize(picked) },
        });
      } else if (code !== 0 && stderr.trim()) {
        finish({
          ok: false,
          result: { cancelled: true, error: stderr.trim().slice(0, 240) },
        });
      } else {
        finish({ ok: true, result: { cancelled: true } });
      }
    });
  });
}

export async function pickDirectoryNative(initialPath?: string): Promise<NativePickerResult> {
  if (process.platform !== 'win32') {
    return { cancelled: true, error: '当前仅在 Windows 环境支持系统原生文件夹选择弹窗' };
  }

  // Single-flight guard: close any previous pending picker before opening a new one
  cancelActiveDirectoryPicker();

  const resolvedInit =
    initialPath && fs.existsSync(initialPath) ? path.resolve(initialPath) : '';

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PYTHONIOENCODING: 'utf-8',
    PYTHONUTF8: '1',
    GUILD_PICKER_INIT_DIR: resolvedInit,
  };

  const script = buildPythonFolderPickerScript();

  // Prefer pythonw.exe (pure GUI subsystem: zero console flash, modern Windows Explorer dialog)
  const pyw = await runPickerCommand('pythonw.exe', ['-c', script], env, false);
  if (pyw.ok || !pyw.spawnNotFound) {
    return pyw.result;
  }

  // Fallback to python.exe with hidden console
  const py = await runPickerCommand('python.exe', ['-c', script], env, true);
  if (py.ok || !py.spawnNotFound) {
    return py.result;
  }

  return {
    cancelled: true,
    error: '未找到本机 Python 运行时，无法唤起系统目录选择弹窗；请直接粘贴目录路径。',
  };
}
