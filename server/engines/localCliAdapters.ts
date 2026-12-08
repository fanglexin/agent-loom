import fs from 'node:fs';
import type { DeviceEngineConfig, TokenUsage, TraceEvent } from '../../shared/types.js';
import { spawnManagedProcess, whichBin } from './processRunner.js';
import { StreamingThinkSplitter } from './streamTagSplitter.js';
import { splitThinkingAndAnswer } from './thinkingParser.js';
import type {
  EngineExecutionRequest,
  EngineExecutionResult,
  EngineProbeResult,
  EngineStreamCallbacks,
  IEngineAdapter,
} from './types.js';

export class ClaudeCodeAdapter implements IEngineAdapter {
  readonly engine = 'claude-code' as const;
  readonly displayName = 'Claude Code CLI';
  readonly supportsStreaming = true;

  private async resolveBinary(override?: string): Promise<string | null> {
    if (override && fs.existsSync(override)) return override;
    return whichBin('claude');
  }

  async probe(config?: DeviceEngineConfig): Promise<EngineProbeResult> {
    const bin = await this.resolveBinary(config?.binaryOverride);
    if (!bin) return { available: false, binary: null, version: null };
    const ver = await spawnManagedProcess(bin, ['--version'], { timeoutMs: 6000 });
    return {
      available: ver.exitCode === 0,
      binary: bin,
      version: ver.exitCode === 0 ? ver.stdout.split(/\r?\n/)[0] || 'claude ready' : null,
    };
  }

  async execute(
    req: EngineExecutionRequest,
    callbacks: EngineStreamCallbacks = {},
  ): Promise<EngineExecutionResult> {
    const started = Date.now();
    const traceEvents: TraceEvent[] = [];
    const pushTrace = (kind: TraceEvent['kind'], summary: string, detail?: string) => {
      const evt: TraceEvent = { at: new Date().toISOString(), elapsedMs: Date.now() - started, kind, summary, detail };
      traceEvents.push(evt);
      callbacks.onTrace?.(evt);
    };

    const bin = await this.resolveBinary(req.binaryOverride);
    if (!bin) {
      pushTrace('error', '未检测到本地 claude CLI');
      return { exitCode: 127, stdout: '', stderr: 'claude CLI not found', durationMs: 0, thinking: '', traceEvents };
    }

    const args = ['-p', '--output-format', 'stream-json', '--verbose'];
    if (req.model && req.model !== 'default') args.push('--model', req.model);
    if (req.sandbox === 'read-only') args.push('--permission-mode', 'plan');

    pushTrace('init', `启动 Claude Code 流式推理（sandbox=${req.sandbox}）`);

    let nativeThinking = '';
    let responseAccum = '';
    let usage: TokenUsage | undefined;
    const splitter = new StreamingThinkSplitter();

    const proc = await spawnManagedProcess(bin, args, {
      cwd: req.cwd,
      stdinText: req.prompt,
      timeoutMs: req.timeoutMs ?? 240_000,
      signal: req.signal,
      onStdoutLine: (line) => {
        const trimmed = line.trim();
        if (!trimmed.startsWith('{')) return;
        try {
          const obj = JSON.parse(trimmed) as Record<string, any>;
          if (obj.type === 'system' && obj.subtype === 'init') {
            pushTrace('init', `Claude Code 会话就绪（model=${obj.model || 'default'}）`);
          } else if (obj.type === 'assistant' && Array.isArray(obj.message?.content)) {
            for (const block of obj.message.content) {
              if (block.type === 'thinking' && block.thinking) {
                const txt = String(block.thinking);
                nativeThinking += (nativeThinking ? '\n\n' : '') + txt;
                callbacks.onThinkingDelta?.(txt);
                pushTrace('thinking', 'Claude 思考推理块', txt.slice(0, 260));
              } else if (block.type === 'text' && block.text) {
                splitter.push(
                  String(block.text),
                  (t) => {
                    nativeThinking += t;
                    callbacks.onThinkingDelta?.(t);
                  },
                  (r) => {
                    responseAccum += r;
                    callbacks.onResponseDelta?.(r);
                  },
                );
              } else if (block.type === 'tool_use') {
                pushTrace('tool_call', `调用工具：${block.name || 'tool'}`, JSON.stringify(block.input || {}).slice(0, 220));
              }
            }
          } else if (obj.type === 'result') {
            if (!responseAccum && obj.result) {
              responseAccum = String(obj.result);
              callbacks.onResponseDelta?.(responseAccum);
            }
            if (obj.usage) {
              usage = {
                inputTokens: obj.usage.input_tokens,
                outputTokens: obj.usage.output_tokens,
                totalTokens: Number(obj.usage.input_tokens || 0) + Number(obj.usage.output_tokens || 0),
              };
            }
            pushTrace('result', `Claude Code 完成（耗时 ${((Date.now() - started) / 1000).toFixed(1)}s）`);
          }
        } catch {
          // ignore non-json lines
        }
      },
    });

    splitter.flush(
      (t) => {
        nativeThinking += t;
        callbacks.onThinkingDelta?.(t);
      },
      (r) => {
        responseAccum += r;
        callbacks.onResponseDelta?.(r);
      },
    );

    if (proc.timedOut) pushTrace('error', 'Claude Code 执行超时');
    if (proc.aborted) pushTrace('error', 'Claude Code 执行被中止');

    const { thinking, answer } = splitThinkingAndAnswer(responseAccum || proc.stdout, nativeThinking);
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

export class GeminiCliAdapter implements IEngineAdapter {
  readonly engine = 'gemini-cli' as const;
  readonly displayName = 'Gemini CLI';
  readonly supportsStreaming = true;

  private async resolveBinary(override?: string): Promise<string | null> {
    if (override && fs.existsSync(override)) return override;
    return whichBin('gemini');
  }

  async probe(config?: DeviceEngineConfig): Promise<EngineProbeResult> {
    const bin = await this.resolveBinary(config?.binaryOverride);
    if (!bin) return { available: false, binary: null, version: null };
    const ver = await spawnManagedProcess(bin, ['--version'], { timeoutMs: 6000 });
    return {
      available: ver.exitCode === 0,
      binary: bin,
      version: ver.exitCode === 0 ? ver.stdout.split(/\r?\n/)[0] || 'gemini ready' : null,
    };
  }

  async execute(
    req: EngineExecutionRequest,
    callbacks: EngineStreamCallbacks = {},
  ): Promise<EngineExecutionResult> {
    const started = Date.now();
    const traceEvents: TraceEvent[] = [];
    const pushTrace = (kind: TraceEvent['kind'], summary: string, detail?: string) => {
      const evt: TraceEvent = { at: new Date().toISOString(), elapsedMs: Date.now() - started, kind, summary, detail };
      traceEvents.push(evt);
      callbacks.onTrace?.(evt);
    };

    const bin = await this.resolveBinary(req.binaryOverride);
    if (!bin) {
      pushTrace('error', '未检测到本地 gemini CLI');
      return { exitCode: 127, stdout: '', stderr: 'gemini CLI not found', durationMs: 0, thinking: '', traceEvents };
    }

    const args = ['-p', req.prompt];
    if (req.model && req.model !== 'default') args.push('-m', req.model);

    pushTrace('init', `启动 Gemini CLI（model=${req.model || 'default'}）`);
    let nativeThinking = '';
    let responseAccum = '';
    const splitter = new StreamingThinkSplitter();

    const proc = await spawnManagedProcess(bin, args, {
      cwd: req.cwd,
      timeoutMs: req.timeoutMs ?? 240_000,
      signal: req.signal,
      onStdoutLine: (line) => {
        const chunk = `${line}\n`;
        splitter.push(
          chunk,
          (t) => {
            nativeThinking += t;
            callbacks.onThinkingDelta?.(t);
          },
          (r) => {
            responseAccum += r;
            callbacks.onResponseDelta?.(r);
          },
        );
      },
    });

    splitter.flush(
      (t) => {
        nativeThinking += t;
        callbacks.onThinkingDelta?.(t);
      },
      (r) => {
        responseAccum += r;
        callbacks.onResponseDelta?.(r);
      },
    );

    pushTrace('result', `Gemini CLI 完成（exit=${proc.exitCode}）`);
    const { thinking, answer } = splitThinkingAndAnswer(responseAccum || proc.stdout, nativeThinking);
    return {
      exitCode: proc.exitCode,
      stdout: answer,
      stderr: proc.stderr,
      durationMs: proc.durationMs,
      thinking,
      traceEvents,
      aborted: proc.aborted,
    };
  }
}

export class CustomCliAdapter implements IEngineAdapter {
  readonly engine = 'custom-cli' as const;
  readonly displayName = '自定义本机 CLI';
  readonly supportsStreaming = true;

  private async resolveBinary(override?: string): Promise<string | null> {
    if (!override?.trim()) return null;
    if (fs.existsSync(override.trim())) return override.trim();
    return whichBin(override.trim());
  }

  async probe(config?: DeviceEngineConfig): Promise<EngineProbeResult> {
    const bin = await this.resolveBinary(config?.binaryOverride);
    if (!bin) return { available: false, binary: config?.binaryOverride || null, version: '未找到可执行文件' };
    return { available: true, binary: bin, version: 'Custom CLI' };
  }

  async execute(
    req: EngineExecutionRequest,
    callbacks: EngineStreamCallbacks = {},
  ): Promise<EngineExecutionResult> {
    const started = Date.now();
    const traceEvents: TraceEvent[] = [];
    const pushTrace = (kind: TraceEvent['kind'], summary: string, detail?: string) => {
      const evt: TraceEvent = { at: new Date().toISOString(), elapsedMs: Date.now() - started, kind, summary, detail };
      traceEvents.push(evt);
      callbacks.onTrace?.(evt);
    };

    const bin = await this.resolveBinary(req.binaryOverride);
    if (!bin) {
      pushTrace('error', `未找到自定义 CLI：${req.binaryOverride || '(未配置)'}`);
      return { exitCode: 127, stdout: '', stderr: 'Custom CLI binary not found', durationMs: 0, thinking: '', traceEvents };
    }

    const rawTemplate = (req.customArgs || '').trim();
    const usesPromptArg = rawTemplate.includes('{{prompt}}');
    const tokens = rawTemplate
      ? rawTemplate
          .split(/\s+/)
          .filter(Boolean)
          .map((t) =>
            t
              .replaceAll('{{prompt}}', req.prompt)
              .replaceAll('{{cwd}}', req.cwd)
              .replaceAll('{{model}}', req.model || 'default'),
          )
      : [];

    pushTrace('init', `启动自定义 CLI：${bin}`);
    let nativeThinking = '';
    let responseAccum = '';
    const splitter = new StreamingThinkSplitter();

    const proc = await spawnManagedProcess(bin, tokens, {
      cwd: req.cwd,
      stdinText: usesPromptArg ? undefined : req.prompt,
      timeoutMs: req.timeoutMs ?? 240_000,
      signal: req.signal,
      onStdoutLine: (line) => {
        const chunk = `${line}\n`;
        splitter.push(
          chunk,
          (t) => {
            nativeThinking += t;
            callbacks.onThinkingDelta?.(t);
          },
          (r) => {
            responseAccum += r;
            callbacks.onResponseDelta?.(r);
          },
        );
      },
    });

    splitter.flush(
      (t) => {
        nativeThinking += t;
        callbacks.onThinkingDelta?.(t);
      },
      (r) => {
        responseAccum += r;
        callbacks.onResponseDelta?.(r);
      },
    );

    pushTrace('result', `自定义 CLI 完成（exit=${proc.exitCode}）`);
    const { thinking, answer } = splitThinkingAndAnswer(responseAccum || proc.stdout, nativeThinking);
    return {
      exitCode: proc.exitCode,
      stdout: answer,
      stderr: proc.stderr,
      durationMs: proc.durationMs,
      thinking,
      traceEvents,
      aborted: proc.aborted,
    };
  }
}
