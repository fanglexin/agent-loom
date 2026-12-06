import { spawn, type ChildProcess } from 'node:child_process';

export interface ProcessRunOptions {
  cwd?: string;
  stdinText?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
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
  const timeoutMs = opts.timeoutMs ?? 120_000;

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
    if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(command)) {
      realCmd = 'cmd.exe';
      realArgs = ['/c', command, ...args];
    } else if (process.platform === 'win32' && /\.ps1$/i.test(command)) {
      realCmd = 'powershell.exe';
      realArgs = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', command, ...args];
    }

    const child = spawn(realCmd, realArgs, {
      cwd: opts.cwd || process.cwd(),
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    let stdout = '';
    let stderr = '';
    let lineBuf = '';
    let settled = false;
    let timedOut = false;
    let aborted = false;

    const finalize = (exitCode: number) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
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

    const timer = setTimeout(() => {
      timedOut = true;
      stderr += `\nProcess timed out after ${Math.round(timeoutMs / 1000)}s`;
      killProcessTree(child);
      finalize(124);
    }, timeoutMs);

    child.stdout.on('data', (chunk: Buffer) => {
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

    child.stderr.on('data', (chunk: Buffer) => {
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
      child.stdin.write(opts.stdinText, 'utf-8');
    }
    child.stdin.end();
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
