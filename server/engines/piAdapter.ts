import fs from 'node:fs';
import type { DeviceEngineConfig, TokenUsage, TraceEvent } from '../../shared/types.js';
import { spawnManagedProcess, whichBin } from './processRunner.js';
import { splitThinkingAndAnswer } from './thinkingParser.js';
import type {
  EngineExecutionRequest,
  EngineExecutionResult,
  EngineProbeResult,
  EngineStreamCallbacks,
  IEngineAdapter,
} from './types.js';

export type PiParsedEvent =
  | { kind: 'session'; id?: string }
  | { kind: 'response'; text: string; usage?: TokenUsage }
  | { kind: 'thinking'; text: string; usage?: TokenUsage }
  | { kind: 'tool'; toolName: string; detail?: string }
  | { kind: 'usage'; usage: TokenUsage }
  | { kind: 'final'; thinking: string; answer: string }
  | { kind: 'error'; text: string }
  | { kind: 'ignore' };

function mapPiUsage(raw: unknown): TokenUsage | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const input = Number(obj.input ?? NaN);
  const output = Number(obj.output ?? NaN);
  const reasoning = Number(obj.reasoning ?? NaN);
  const total = Number(obj.totalTokens ?? NaN);
  if (![input, output, reasoning, total].some((value) => Number.isFinite(value))) return undefined;
  return {
    inputTokens: Number.isFinite(input) ? input : undefined,
    outputTokens: Number.isFinite(output) ? output : undefined,
    thinkingTokens: Number.isFinite(reasoning) ? reasoning : undefined,
    totalTokens: Number.isFinite(total)
      ? total
      : Number.isFinite(input) && Number.isFinite(output)
        ? input + output
        : undefined,
  };
}

function extractPiMessageContent(message: unknown): { thinking: string; answer: string } {
  const msg = (message || {}) as Record<string, unknown>;
  const content = msg.content;
  const blocks: Array<Record<string, unknown>> = Array.isArray(content)
    ? (content as Array<Record<string, unknown>>)
    : typeof content === 'string'
      ? [{ type: 'text', text: content }]
      : [];
  let thinking = '';
  let answer = '';
  for (const block of blocks) {
    if (!block || typeof block !== 'object') continue;
    if (block.type === 'thinking' && block.thinking) {
      thinking += (thinking ? '\n' : '') + String(block.thinking);
    } else if (block.type === 'text' && block.text) {
      answer += String(block.text);
    }
  }
  return { thinking, answer };
}

/**
 * Parses one JSONL record from `pi --mode json`.
 * See the pi docs: docs/json.md (session header, message_update deltas, message_end authoritative content).
 */
export function parsePiEventLine(line: string): PiParsedEvent | null {
  const trimmed = (line || '').trim();
  if (!trimmed.startsWith('{')) return null;
  let obj: Record<string, any>;
  try {
    obj = JSON.parse(trimmed) as Record<string, any>;
  } catch {
    return null;
  }

  if (obj.type === 'session') {
    return { kind: 'session', id: obj.id ? String(obj.id) : undefined };
  }

  if (obj.type === 'message_update') {
    const usage = mapPiUsage(obj.usage);
    const evt = (obj.assistantMessageEvent || {}) as Record<string, any>;
    if (evt.type === 'text_delta' && evt.delta) {
      return { kind: 'response', text: String(evt.delta), usage };
    }
    if (evt.type === 'thinking_delta' && evt.delta) {
      return { kind: 'thinking', text: String(evt.delta), usage };
    }
    if (evt.type === 'error') {
      return { kind: 'error', text: String(evt.error || evt.reason || 'Pi 推理出错') };
    }
    return usage ? { kind: 'usage', usage } : { kind: 'ignore' };
  }

  if (obj.type === 'tool_execution_start') {
    return {
      kind: 'tool',
      toolName: String(obj.toolName || 'tool'),
      detail: JSON.stringify(obj.args || {}).slice(0, 220),
    };
  }

  if (obj.type === 'message_end') {
    const message = obj.message as Record<string, any> | undefined;
    if (message?.role === 'assistant') {
      const { thinking, answer } = extractPiMessageContent(message);
      return { kind: 'final', thinking, answer };
    }
    return { kind: 'ignore' };
  }

  if (obj.type === 'turn_end') {
    const usage = mapPiUsage(obj.message?.usage);
    return usage ? { kind: 'usage', usage } : { kind: 'ignore' };
  }

  if (obj.type === 'auto_retry_end' && obj.success === false) {
    return { kind: 'error', text: String(obj.finalError || 'Pi 自动重试失败') };
  }
  if (obj.type === 'extension_error') {
    return { kind: 'error', text: String(obj.error || 'Pi 扩展出错') };
  }

  return { kind: 'ignore' };
}

/**
 * Builds a one-shot, non-interactive pi invocation.
 * read-only maps to the built-in `read` tool only because pi has no OS sandbox of its own.
 */
export function buildPiArgs(
  req: Pick<EngineExecutionRequest, 'model' | 'effort' | 'sandbox' | 'prompt'>,
): string[] {
  const args = ['--mode', 'json', '--no-session', '--thinking', req.effort || 'medium'];
  if (req.sandbox === 'read-only') args.push('--tools', 'read');
  if (req.model && req.model !== 'default') args.push('--model', req.model);
  args.push('--', req.prompt);
  return args;
}

/** Parses `pi --list-models` tabular output into `provider/model` identifiers. */
export function parsePiModelList(stdout: string): string[] {
  const models: string[] = [];
  const seen = new Set<string>();
  for (const raw of (stdout || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || /^provider\s+model\b/i.test(line)) continue;
    const columns = line
      .split(/\s{2,}/)
      .map((column) => column.trim())
      .filter(Boolean);
    if (columns.length < 2) continue;
    const [provider, model] = columns;
    if (!/^[a-zA-Z0-9._:/-]+$/.test(provider) || !/^[a-zA-Z0-9._:/-]+$/.test(model)) continue;
    const id = `${provider}/${model}`;
    if (seen.has(id)) continue;
    seen.add(id);
    models.push(id);
  }
  return models;
}

export class PiAdapter implements IEngineAdapter {
  readonly engine = 'pi-cli' as const;
  readonly displayName = 'Pi Coding Agent';
  readonly supportsStreaming = true;

  private cachedBin: string | null | undefined = undefined;

  async resolveBinary(override?: string): Promise<string | null> {
    if (override && fs.existsSync(override)) return override;
    if (this.cachedBin !== undefined) return this.cachedBin;
    if (process.env.PI_BIN && fs.existsSync(process.env.PI_BIN)) {
      this.cachedBin = process.env.PI_BIN;
      return this.cachedBin;
    }
    const pathBin = await whichBin('pi');
    if (pathBin) {
      const check = await spawnManagedProcess(pathBin, ['--version'], { timeoutMs: 6000 });
      if (check.exitCode === 0) {
        this.cachedBin = pathBin;
        return this.cachedBin;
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
      const evt: TraceEvent = { at: new Date().toISOString(), elapsedMs: Date.now() - started, kind, summary, detail };
      traceEvents.push(evt);
      callbacks.onTrace?.(evt);
    };

    const bin = await this.resolveBinary(req.binaryOverride);
    if (!bin) {
      pushTrace('error', '未检测到本地 pi CLI');
      return { exitCode: 127, stdout: '', stderr: 'pi CLI not found', durationMs: 0, thinking: '', traceEvents };
    }

    const args = buildPiArgs(req);
    pushTrace(
      'init',
      `启动 Pi Coding Agent（model=${req.model || 'default'}，sandbox=${req.sandbox}）`,
    );

    let nativeThinking = '';
    let responseAccum = '';
    let finalThinking = '';
    let finalAnswer = '';
    let usage: TokenUsage | undefined;
    const errors: string[] = [];

    const proc = await spawnManagedProcess(bin, args, {
      cwd: req.cwd,
      timeoutMs: req.timeoutMs,
      signal: req.signal,
      onStdoutLine: (line) => {
        const event = parsePiEventLine(line);
        if (!event) return;
        switch (event.kind) {
          case 'session':
            pushTrace('init', `Pi 会话已建立${event.id ? `（id=${event.id.slice(0, 8)}）` : ''}`);
            break;
          case 'response':
            responseAccum += event.text;
            if (event.usage) usage = event.usage;
            callbacks.onResponseDelta?.(event.text);
            break;
          case 'thinking':
            nativeThinking += event.text;
            if (event.usage) usage = event.usage;
            callbacks.onThinkingDelta?.(event.text);
            break;
          case 'tool':
            pushTrace('tool_call', `Pi 调用工具：${event.toolName}`, event.detail);
            break;
          case 'usage':
            usage = event.usage;
            break;
          case 'final':
            if (event.thinking || event.answer) {
              finalThinking = event.thinking;
              finalAnswer = event.answer;
            }
            break;
          case 'error':
            errors.push(event.text);
            pushTrace('error', `Pi 执行错误：${event.text}`);
            break;
          default:
            break;
        }
      },
    });

    if (proc.timedOut) pushTrace('error', 'Pi 执行超时');
    if (proc.aborted) pushTrace('error', 'Pi 执行被用户中止');

    const { thinking, answer } = splitThinkingAndAnswer(
      finalAnswer || responseAccum || proc.stdout,
      finalThinking || nativeThinking,
    );

    const failed = errors.length > 0 && !answer && !thinking;
    if (!failed) {
      pushTrace('result', `Pi 完成（exit=${proc.exitCode}，耗时 ${((Date.now() - started) / 1000).toFixed(1)}s）`);
    }

    return {
      exitCode: failed && proc.exitCode === 0 ? 1 : proc.exitCode,
      stdout: answer,
      stderr: [proc.stderr, ...errors].filter(Boolean).join('\n'),
      durationMs: proc.durationMs,
      thinking,
      traceEvents,
      usage,
      aborted: proc.aborted,
    };
  }
}
