import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DeviceEngineConfig, TokenUsage, TraceEvent } from '../../shared/types.js';
import { compareVersionsDesc, spawnManagedProcess, whichBin } from './processRunner.js';
import { splitThinkingAndAnswer } from './thinkingParser.js';
import type {
  EngineExecutionRequest,
  EngineExecutionResult,
  EngineProbeResult,
  EngineStreamCallbacks,
  IEngineAdapter,
} from './types.js';

const MAC_APP_NAMES = ['ChatGPT.app', 'Codex.app'];
const VSCODE_EXTENSION_ROOTS = ['.vscode', '.vscode-insiders', '.cursor', '.windsurf'];

/**
 * Locates codex binaries shipped inside macOS app bundles and IDE extensions.
 * The official Codex desktop app does not add `codex` to PATH, so `which codex` alone misses it.
 */
export function collectCodexMacCandidates(
  home: string = os.homedir(),
  opts: { appRoots?: string[] } = {},
): string[] {
  const appRoots = opts.appRoots ?? ['/Applications', path.join(home, 'Applications')];
  const candidates: string[] = [];

  for (const root of appRoots) {
    for (const appName of MAC_APP_NAMES) {
      candidates.push(path.join(root, appName, 'Contents', 'Resources', 'codex-cli', 'bin', 'codex'));
    }
  }

  candidates.push(
    path.join(home, '.codex', 'plugins', '.plugin-appserver', 'codex-cli', 'bin', 'codex'),
  );

  for (const extRootName of VSCODE_EXTENSION_ROOTS) {
    const extensionsDir = path.join(home, extRootName, 'extensions');
    let extensions: string[] = [];
    try {
      extensions = fs.readdirSync(extensionsDir).filter((entry) => entry.startsWith('openai.chatgpt-'));
    } catch {
      continue;
    }
    extensions.sort(compareVersionsDesc);
    for (const extension of extensions) {
      const binRoot = path.join(extensionsDir, extension, 'bin');
      let platforms: string[] = [];
      try {
        platforms = fs.readdirSync(binRoot);
      } catch {
        continue;
      }
      for (const platform of platforms) {
        candidates.push(path.join(binRoot, platform, 'codex'));
      }
    }
  }

  return candidates.filter((candidate) => {
    try {
      return fs.existsSync(candidate);
    } catch {
      return false;
    }
  });
}

export class CodexAdapter implements IEngineAdapter {
  readonly engine = 'codex' as const;
  readonly displayName = 'OpenAI Codex';
  readonly supportsStreaming = true;
  private cachedBin: string | null | undefined = undefined;

  private async isRunnable(bin: string): Promise<boolean> {
    const check = await spawnManagedProcess(bin, ['--version'], { timeoutMs: 6000 });
    return check.exitCode === 0;
  }

  async resolveBinary(override?: string): Promise<string | null> {
    if (override && fs.existsSync(override)) return override;
    if (this.cachedBin !== undefined) return this.cachedBin;
    if (process.env.CODEX_BIN && fs.existsSync(process.env.CODEX_BIN)) {
      this.cachedBin = process.env.CODEX_BIN;
      return this.cachedBin;
    }

    // Resolve working WindowsApp OpenAI.Codex binary (global npm shim is broken on win32)
    if (process.platform === 'win32') {
      const res = await spawnManagedProcess(
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          "Get-AppxPackage OpenAI.Codex -ErrorAction SilentlyContinue | ForEach-Object { Join-Path $_.InstallLocation 'app\\resources\\codex.exe' } | Where-Object { Test-Path $_ }",
        ],
        { timeoutMs: 8000 },
      );
      const candidate = res.stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find(Boolean);
      if (candidate && fs.existsSync(candidate)) {
        this.cachedBin = candidate;
        return this.cachedBin;
      }
    }

    const pathBin = await whichBin('codex');
    if (pathBin && (await this.isRunnable(pathBin))) {
      this.cachedBin = pathBin;
      return this.cachedBin;
    }

    // macOS: codex may only exist inside ChatGPT.app / Codex.app bundles or IDE extensions
    if (process.platform === 'darwin') {
      for (const candidate of collectCodexMacCandidates()) {
        if (await this.isRunnable(candidate)) {
          this.cachedBin = candidate;
          return this.cachedBin;
        }
      }
    }

    this.cachedBin = null;
    return null;
  }

  async probe(config?: DeviceEngineConfig): Promise<EngineProbeResult> {
    const bin = await this.resolveBinary(config?.binaryOverride);
    if (!bin) return { available: false, binary: null, version: null };
    const ver = await spawnManagedProcess(bin, ['--version'], { timeoutMs: 6000 });
    return {
      available: ver.exitCode === 0,
      binary: bin,
      version: ver.exitCode === 0 ? ver.stdout.split(/\r?\n/)[0] || null : null,
    };
  }

  async execute(
    req: EngineExecutionRequest,
    callbacks: EngineStreamCallbacks = {},
  ): Promise<EngineExecutionResult> {
    const started = Date.now();
    const traceEvents: TraceEvent[] = [];
    const pushTrace = (kind: TraceEvent['kind'], summary: string, detail?: string) => {
      const evt: TraceEvent = {
        at: new Date().toISOString(),
        elapsedMs: Date.now() - started,
        kind,
        summary,
        detail,
      };
      traceEvents.push(evt);
      callbacks.onTrace?.(evt);
    };

    const codexBin = await this.resolveBinary(req.binaryOverride);
    if (!codexBin) {
      pushTrace('error', '未检测到可用 codex.exe');
      return {
        exitCode: 127,
        stdout: '',
        stderr: 'codex.exe not found',
        durationMs: 0,
        thinking: '',
        traceEvents,
      };
    }

    // Codex always runs in read-only sandbox for red-team / independent review safety
    const args = ['exec', '-s', 'read-only', '-C', req.cwd, '--ephemeral', '--skip-git-repo-check', '--json'];
    if (req.model && req.model !== 'default') args.push('-m', req.model);
    args.push('-');

    pushTrace('init', '启动 OpenAI Codex 只读流式推理（sandbox=read-only）');

    let nativeThinking = '';
    let responseAccum = '';
    let usage: TokenUsage | undefined;

    const proc = await spawnManagedProcess(codexBin, args, {
      cwd: req.cwd,
      stdinText: req.prompt,
      timeoutMs: req.timeoutMs,
      signal: req.signal,
      onStdoutLine: (line) => {
        const trimmed = line.trim();
        if (!trimmed.startsWith('{')) return;
        try {
          const obj = JSON.parse(trimmed) as Record<string, any>;
          if (obj.type === 'thread.started') {
            pushTrace('init', `Codex 线程已建立（id=${String(obj.thread_id || '').slice(0, 8)}）`);
          } else if (obj.type === 'item.completed' && obj.item) {
            const it = obj.item;
            if (it.type === 'reasoning') {
              const txt = String(it.text || '');
              if (txt) {
                nativeThinking += (nativeThinking ? '\n\n' : '') + txt;
                callbacks.onThinkingDelta?.(txt);
                pushTrace('thinking', 'Codex 原生推理块', txt.slice(0, 320));
              }
            } else if (it.type === 'agent_message') {
              const txt = String(it.text || '');
              if (txt) {
                responseAccum += (responseAccum ? '\n\n' : '') + txt;
                callbacks.onResponseDelta?.(txt);
                pushTrace('response', 'Codex 产出回答正文');
              }
            } else {
              pushTrace('tool_call', `Codex 执行项：${it.type}`, String(it.command || it.text || '').slice(0, 260));
            }
          } else if (obj.type === 'turn.completed' && obj.usage) {
            usage = {
              inputTokens: obj.usage.input_tokens,
              outputTokens: obj.usage.output_tokens,
              thinkingTokens: obj.usage.reasoning_output_tokens,
              totalTokens: Number(obj.usage.input_tokens || 0) + Number(obj.usage.output_tokens || 0),
            };
            pushTrace(
              'result',
              `Codex 完成：input=${usage.inputTokens}，output=${usage.outputTokens}，reasoning=${usage.thinkingTokens ?? 0}`,
            );
          }
        } catch {
          // ignore non-JSON stderr/progress lines
        }
      },
    });

    if (proc.timedOut) pushTrace('error', 'Codex 执行超时');
    if (proc.aborted) pushTrace('error', 'Codex 执行被用户中止');

    const { thinking, answer } = splitThinkingAndAnswer(responseAccum, nativeThinking);
    return {
      exitCode: proc.exitCode,
      stdout: answer,
      stderr: proc.stderr,
      durationMs: proc.durationMs,
      thinking,
      traceEvents,
      usage,
      aborted: proc.aborted,
    };
  }
}
