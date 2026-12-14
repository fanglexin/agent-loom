import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let cachedEnhancedPath: string | null = null;

/** Descending semantic-ish version sort; tolerates "v22.22.1" and "26.1209.21055-darwin-arm64". */
export function compareVersionsDesc(a: string, b: string): number {
  const parse = (v: string) => v.replace(/^v/, '').split(/[.-]/).map((part) => Number(part) || 0);
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pb[i] || 0) - (pa[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/**
 * Resolves the nvm bin directory for the default alias, falling back to the newest installed version.
 * Packaged apps launched from Finder do not inherit the shell's nvm PATH entry.
 */
export function resolveNvmDefaultBinDir(home: string): string | null {
  const versionsDir = path.join(home, '.nvm', 'versions', 'node');
  const candidates: string[] = [];
  try {
    const alias = fs.readFileSync(path.join(home, '.nvm', 'alias', 'default'), 'utf-8').trim();
    if (alias) {
      candidates.push(path.join(versionsDir, alias.startsWith('v') ? alias : `v${alias}`, 'bin'));
    }
  } catch {
    // no default alias
  }
  let installed: string[] = [];
  try {
    installed = fs.readdirSync(versionsDir).filter((dir) => /^v\d+\.\d+\.\d+/.test(dir));
  } catch {
    // nvm not installed
  }
  installed.sort(compareVersionsDesc);
  for (const version of installed) {
    candidates.push(path.join(versionsDir, version, 'bin'));
  }
  return candidates.find((dir) => fs.existsSync(dir)) ?? null;
}

/** Extra PATH directories that GUI-launched packaged apps need in order to find installed CLIs. */
export function buildExtraPathDirs(home: string, platform: NodeJS.Platform = process.platform): string[] {
  if (platform === 'win32') {
    return [
      path.join(home, 'AppData', 'Roaming', 'npm'),
      path.join(home, 'AppData', 'Local', 'pnpm'),
      path.join(home, 'AppData', 'Local', 'Programs'),
      path.join(home, '.local', 'bin'),
      path.join(home, '.bun', 'bin'),
      path.join(home, '.opencode', 'bin'),
      path.join(home, '.cargo', 'bin'),
    ];
  }
  const dirs = [
    '/opt/homebrew/bin',
    '/opt/homebrew/sbin',
    '/usr/local/bin',
    path.join(home, '.local', 'bin'),
    path.join(home, '.npm-global', 'bin'),
    path.join(home, '.pnpm-global', 'bin'),
    path.join(home, 'Library', 'pnpm'),
    path.join(home, '.bun', 'bin'),
    path.join(home, '.opencode', 'bin'),
    path.join(home, '.volta', 'bin'),
    path.join(home, '.cargo', 'bin'),
    path.join(home, '.local', 'share', 'mise', 'shims'),
  ];
  const nvmBin = resolveNvmDefaultBinDir(home);
  if (nvmBin) dirs.push(nvmBin);
  return dirs;
}

/**
 * Ensures GUI-launched packaged apps (especially macOS .app from Finder/Dock)
 * can discover CLIs installed via Homebrew, nvm, mise, volta, npm global, ~/.local/bin, etc.
 */
export function getEnhancedEnv(): NodeJS.ProcessEnv {
  if (!cachedEnhancedPath) {
    const sep = process.platform === 'win32' ? ';' : ':';
    const current = (process.env.PATH || process.env.Path || '').split(sep).filter(Boolean);
    const merged = [...current];
    for (const dir of buildExtraPathDirs(os.homedir())) {
      if (dir && !merged.includes(dir) && fs.existsSync(dir)) {
        merged.push(dir);
      }
    }
    cachedEnhancedPath = merged.join(sep);
  }
  return {
    ...process.env,
    PATH: cachedEnhancedPath,
    ...(process.platform === 'win32' ? { Path: cachedEnhancedPath } : {}),
  };
}

export interface ProcessRunOptions {
  cwd?: string;
  stdinText?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  shell?: boolean;
  onStdoutLine?: (line: string) => void;
}

export interface ProcessRunResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
  timedOut: boolean;
  aborted: boolean;
}

/**
 * Cleanly terminate a process tree on Windows (via taskkill /T /F) or POSIX (SIGTERM).
 */
export function killProcessTree(child: ChildProcess): void {
  const pid = child.pid;
  if (!pid) return;
  if (process.platform === 'win32') {
    try {
      const killer = spawn('taskkill', ['/pid', String(pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      });
      killer.unref();
    } catch {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
    }
    return;
  }
  try {
    child.kill('SIGTERM');
  } catch {
    // ignore
  }
}

export function spawnManagedProcess(
  command: string,
  args: string[],
  opts: ProcessRunOptions = {},
): Promise<ProcessRunResult> {
  const started = Date.now();
  const timeoutMs = typeof opts.timeoutMs === 'number' && opts.timeoutMs > 0 ? opts.timeoutMs : 0;

  return new Promise((resolve) => {
    if (opts.signal?.aborted) {
      resolve({
        exitCode: 130,
        stdout: '',
        stderr: 'Execution aborted before start',
        durationMs: 0,
        timedOut: false,
        aborted: true,
      });
      return;
    }

    let realCmd = command;
    let realArgs = args;
    if (!opts.shell && process.platform === 'win32' && /\.(cmd|bat)$/i.test(command)) {
      realCmd = 'cmd.exe';
      realArgs = ['/c', command, ...args];
    } else if (!opts.shell && process.platform === 'win32' && /\.ps1$/i.test(command)) {
      realCmd = 'powershell.exe';
      realArgs = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', command, ...args];
    }

    let child: ChildProcess;
    try {
      child = spawn(realCmd, realArgs, {
        cwd: opts.cwd || process.cwd(),
        env: getEnhancedEnv(),
        stdio: ['pipe', 'pipe', 'pipe'],
        shell: Boolean(opts.shell),
        windowsHide: true,
      });
    } catch (err) {
      resolve({
        exitCode: 127,
        stdout: '',
        stderr: err instanceof Error ? err.message : String(err),
        durationMs: Date.now() - started,
        timedOut: false,
        aborted: false,
      });
      return;
    }

    let stdout = '';
    let stderr = '';
    let lineBuf = '';
    let settled = false;
    let timedOut = false;
    let aborted = false;

    const finalize = (exitCode: number) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      if (opts.onStdoutLine && lineBuf.trim()) {
        opts.onStdoutLine(lineBuf);
        lineBuf = '';
      }
      resolve({
        exitCode,
        stdout: stdout.trim(),
        stderr: stderr.trim(),
        durationMs: Date.now() - started,
        timedOut,
        aborted,
      });
    };

    const onAbort = () => {
      aborted = true;
      stderr += '\nProcess aborted by user signal';
      killProcessTree(child);
      finalize(130);
    };
    opts.signal?.addEventListener('abort', onAbort, { once: true });

    const timer =
      timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            stderr += `\nProcess timed out after ${Math.round(timeoutMs / 1000)}s`;
            killProcessTree(child);
            finalize(124);
          }, timeoutMs)
        : null;

    child.stdout?.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf-8');
      stdout += text;
      if (opts.onStdoutLine) {
        lineBuf += text;
        const lines = lineBuf.split(/\r?\n/);
        lineBuf = lines.pop() || '';
        for (const ln of lines) {
          opts.onStdoutLine(ln);
        }
      }
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf-8');
    });

    child.on('error', (err) => {
      stderr += `\n${err.message}`;
      finalize(127);
    });

    child.on('close', (code) => {
      finalize(code ?? 1);
    });

    if (opts.stdinText !== undefined) {
      child.stdin?.write(opts.stdinText, 'utf-8');
    }
    child.stdin?.end();
  });
}

export async function whichBin(name: string): Promise<string | null> {
  const cmd = process.platform === 'win32' ? 'where.exe' : 'which';
  const res = await spawnManagedProcess(cmd, [name], { timeoutMs: 5000 });
  if (res.exitCode !== 0 || !res.stdout) return null;
  const lines = res.stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const exe = lines.find((l) => l.toLowerCase().endsWith('.exe'));
  const cmdFile = lines.find((l) => l.toLowerCase().endsWith('.cmd'));
  return exe || cmdFile || lines[0] || null;
}
