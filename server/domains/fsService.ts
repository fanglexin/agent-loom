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

/**
 * macOS AppleScript (`osascript`) invokes the native Finder folder picker with zero
 * third-party dependencies, reading the initial path safely from an env var to avoid
 * any quoting/escaping issues.
 */
export function buildMacOsFolderPickerScript(): string {
  return [
    'set initPath to system attribute "WORTHYHALL_PICKER_INIT_DIR"',
    'try',
    '  tell application "System Events" to activate',
    'end try',
    'try',
    '  if initPath is not "" then',
    '    set chosenFolder to choose folder with prompt "选择目标代码仓库或工作区目录" default location (POSIX file initPath)',
    '  else',
    '    set chosenFolder to choose folder with prompt "选择目标代码仓库或工作区目录"',
    '  end if',
    '  return POSIX path of chosenFolder',
    'on error number -128',
    '  return ""',
    'end try',
  ].join('\n');
}

export function buildWindowsPowerShellFolderPickerScript(): string {
  return [
    'Add-Type -AssemblyName System.Windows.Forms',
    '$dlg = New-Object System.Windows.Forms.FolderBrowserDialog',
    '$dlg.Description = "选择目标代码仓库或工作区目录"',
    '$dlg.ShowNewFolderButton = $true',
    '$init = $env:WORTHYHALL_PICKER_INIT_DIR',
    'if ($init -and (Test-Path -LiteralPath $init)) { $dlg.SelectedPath = $init }',
    'if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {',
    '  [Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    '  Write-Output $dlg.SelectedPath',
    '}',
  ].join('\n');
}

function normalizePickedPath(raw: string): string {
  const normalized = path.normalize(raw);
  if (normalized.length > 1 && (normalized.endsWith('/') || normalized.endsWith('\\'))) {
    // Preserve Windows drive root like C:\
    if (/^[A-Za-z]:[\\/]$/.test(normalized)) return normalized;
    return normalized.slice(0, -1);
  }
  return normalized;
}

export async function pickDirectoryNative(initialPath?: string): Promise<NativePickerResult> {
  // Single-flight guard: close any previous pending picker before opening a new one
  cancelActiveDirectoryPicker();

  const resolvedInit =
    initialPath && fs.existsSync(initialPath) ? path.resolve(initialPath) : '';

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PYTHONIOENCODING: 'utf-8',
    PYTHONUTF8: '1',
    GUILD_PICKER_INIT_DIR: resolvedInit,
    WORTHYHALL_PICKER_INIT_DIR: resolvedInit,
  };

  if (process.platform === 'darwin') {
    const mac = await runPickerCommand('osascript', ['-e', buildMacOsFolderPickerScript()], env, false);
    if (mac.ok && !mac.result.cancelled && mac.result.path) {
      return { cancelled: false, path: normalizePickedPath(mac.result.path) };
    }
    if (mac.spawnNotFound) {
      return {
        cancelled: true,
        error: '未找到 macOS osascript 工具，无法唤起 Finder 目录选择弹窗；请直接粘贴目录路径。',
      };
    }
    return mac.result;
  }

  if (process.platform === 'linux') {
    const zenityArgs = [
      '--file-selection',
      '--directory',
      '--title=选择目标代码仓库或工作区目录',
    ];
    if (resolvedInit) {
      zenityArgs.push(`--filename=${resolvedInit.endsWith('/') ? resolvedInit : `${resolvedInit}/`}`);
    }
    const zenity = await runPickerCommand('zenity', zenityArgs, env, false);
    if (zenity.ok || !zenity.spawnNotFound) {
      if (!zenity.result.cancelled && zenity.result.path) {
        return { cancelled: false, path: normalizePickedPath(zenity.result.path) };
      }
      return zenity.result;
    }

    const kdialogArgs = ['--getexistingdirectory', resolvedInit || process.env.HOME || '/', '--title', '选择目标代码仓库或工作区目录'];
    const kdialog = await runPickerCommand('kdialog', kdialogArgs, env, false);
    if (kdialog.ok || !kdialog.spawnNotFound) {
      if (!kdialog.result.cancelled && kdialog.result.path) {
        return { cancelled: false, path: normalizePickedPath(kdialog.result.path) };
      }
      return kdialog.result;
    }

    return {
      cancelled: true,
      error: '当前 Linux 环境未安装 zenity 或 kdialog，无法唤起系统目录选择弹窗；请直接粘贴目录路径。',
    };
  }

  if (process.platform !== 'win32') {
    return { cancelled: true, error: `当前平台（${process.platform}）暂不支持系统原生目录选择弹窗，请直接粘贴目录路径。` };
  }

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

  // Final fallback on Windows without Python: PowerShell WinForms FolderBrowserDialog
  const ps = await runPickerCommand(
    'powershell.exe',
    ['-NoProfile', '-STA', '-Command', buildWindowsPowerShellFolderPickerScript()],
    env,
    true,
  );
  if (ps.ok || !ps.spawnNotFound) {
    return ps.result;
  }

  return {
    cancelled: true,
    error: '未找到可用的系统目录选择运行时，请直接粘贴目录路径。',
  };
}
