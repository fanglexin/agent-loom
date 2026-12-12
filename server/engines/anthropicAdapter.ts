import type { DeviceEngineConfig, TokenUsage, TraceEvent } from '../../shared/types.js';
import { StreamingThinkSplitter } from './streamTagSplitter.js';
import { splitThinkingAndAnswer } from './thinkingParser.js';
import type {
  EngineExecutionRequest,
  EngineExecutionResult,
  EngineProbeResult,
  EngineStreamCallbacks,
  IEngineAdapter,
} from './types.js';

const ANTHROPIC_VERSION = '2023-06-01';

export function buildAnthropicMessagesUrl(baseUrl: string): string {
  const norm = baseUrl.trim().replace(/\/+$/, '');
  if (/\/v1\/messages$/i.test(norm)) return norm;
  if (/\/v1$/i.test(norm)) return `${norm}/messages`;
  return `${norm}/v1/messages`;
}

export function buildAnthropicModelsUrl(baseUrl: string): string {
  const norm = baseUrl.trim().replace(/\/+$/, '').replace(/\/v1\/messages$/i, '');
  if (/\/v1$/i.test(norm)) return `${norm}/models`;
  return `${norm}/v1/models`;
}

export async function fetchAnthropicModels(
  baseUrl: string,
  apiKey?: string,
  timeoutMs: number = 8000,
): Promise<string[]> {
  const norm = (baseUrl || 'https://api.anthropic.com').trim();
  if (!apiKey?.trim()) return [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(buildAnthropicModelsUrl(norm), {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'x-api-key': apiKey.trim(),
        'anthropic-version': ANTHROPIC_VERSION,
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText}`);
    }
    const json = (await res.json()) as { data?: Array<{ id?: string }> };
    if (Array.isArray(json.data)) {
      return json.data.map((m) => String(m.id || '')).filter(Boolean);
    }
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export class AnthropicAdapter implements IEngineAdapter {
  readonly engine = 'anthropic' as const;
  readonly displayName = 'Anthropic (Claude 原生)';
  readonly supportsStreaming = true;

  async probe(config?: DeviceEngineConfig): Promise<EngineProbeResult> {
    const baseUrl = (config?.baseUrl || 'https://api.anthropic.com').trim();
    if (!config?.apiKey?.trim()) {
      return { available: false, binary: baseUrl, version: '缺少 Anthropic API Key' };
    }
    return {
      available: config?.enabled !== false,
      binary: baseUrl,
      version: config?.defaultModel && config.defaultModel !== 'default' ? config.defaultModel : 'Claude API Ready',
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

    const baseUrl = (req.baseUrl || 'https://api.anthropic.com').trim();
    const apiKey = req.apiKey?.trim();
    if (!apiKey) {
      pushTrace('error', '未配置 Anthropic API Key');
      return {
        exitCode: 1,
        stdout: '',
        stderr: 'Anthropic API Key is not configured',
        durationMs: Date.now() - started,
        thinking: '',
        traceEvents,
      };
    }

    const endpoint = buildAnthropicMessagesUrl(baseUrl);
    const model = req.model && req.model !== 'default' ? req.model : 'claude-sonnet-4-20250514';
    pushTrace('init', `连接 Anthropic 原生接口（model=${model}）`, endpoint);

    const controller = new AbortController();
    const timeoutMs = typeof req.timeoutMs === 'number' && req.timeoutMs > 0 ? req.timeoutMs : 0;
    let timedOut = false;
    const timer =
      timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            controller.abort();
          }, timeoutMs)
        : null;

    const onExternalAbort = () => controller.abort();
    req.signal?.addEventListener('abort', onExternalAbort, { once: true });

    let nativeThinking = '';
    let responseAccum = '';
    let usage: TokenUsage | undefined;
    const splitter = new StreamingThinkSplitter();

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream, application/json',
          'x-api-key': apiKey,
          'anthropic-version': ANTHROPIC_VERSION,
        },
        body: JSON.stringify({
          model,
          max_tokens: 8192,
          stream: true,
          messages: [{ role: 'user', content: req.prompt }],
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        const msg = `HTTP ${res.status} ${res.statusText}${errBody ? `: ${errBody.slice(0, 400)}` : ''}`;
        pushTrace('error', 'Anthropic API 请求失败', msg);
        return {
          exitCode: 1,
          stdout: '',
          stderr: msg,
          durationMs: Date.now() - started,
          thinking: '',
          traceEvents,
        };
      }

      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('text/event-stream') && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let buffer = '';
        let inputTokens = 0;
        let outputTokens = 0;

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() || '';

          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line.startsWith('data:')) continue;
            const payload = line.slice(5).trim();
            if (!payload || payload === '[DONE]') continue;
            try {
              const obj = JSON.parse(payload) as Record<string, any>;
              if (obj.type === 'message_start' && obj.message?.usage) {
                inputTokens = Number(obj.message.usage.input_tokens || 0);
              } else if (obj.type === 'content_block_delta' && obj.delta) {
                if (obj.delta.type === 'thinking_delta' && obj.delta.thinking) {
                  const chunk = String(obj.delta.thinking);
                  nativeThinking += chunk;
                  callbacks.onThinkingDelta?.(chunk);
                } else if (obj.delta.type === 'text_delta' && obj.delta.text) {
                  splitter.push(
                    String(obj.delta.text),
                    (t) => {
                      nativeThinking += t;
                      callbacks.onThinkingDelta?.(t);
                    },
                    (r) => {
                      responseAccum += r;
                      callbacks.onResponseDelta?.(r);
                    },
                  );
                }
              } else if (obj.type === 'message_delta' && obj.usage) {
                outputTokens = Number(obj.usage.output_tokens || outputTokens);
              } else if (obj.type === 'error' && obj.error?.message) {
                throw new Error(String(obj.error.message));
              }
            } catch (parseErr) {
              if (parseErr instanceof SyntaxError) continue;
              throw parseErr;
            }
          }
        }

        if (inputTokens > 0 || outputTokens > 0) {
          usage = {
            inputTokens,
            outputTokens,
            totalTokens: inputTokens + outputTokens,
          };
        }
      } else {
        const json = (await res.json()) as Record<string, any>;
        if (Array.isArray(json.content)) {
          for (const block of json.content) {
            if (block.type === 'thinking' && block.thinking) {
              nativeThinking += String(block.thinking);
            } else if (block.type === 'text' && block.text) {
              responseAccum += String(block.text);
            }
          }
        }
        if (json.usage) {
          const inp = Number(json.usage.input_tokens || 0);
          const out = Number(json.usage.output_tokens || 0);
          usage = { inputTokens: inp, outputTokens: out, totalTokens: inp + out };
        }
        if (nativeThinking) callbacks.onThinkingDelta?.(nativeThinking);
        if (responseAccum) callbacks.onResponseDelta?.(responseAccum);
      }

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

      const { thinking, answer } = splitThinkingAndAnswer(responseAccum, nativeThinking);
      pushTrace('result', `Anthropic 完成（耗时 ${((Date.now() - started) / 1000).toFixed(1)}s）`);
      return {
        exitCode: 0,
        stdout: answer,
        stderr: '',
        durationMs: Date.now() - started,
        thinking,
        traceEvents,
        usage,
      };
    } catch (err) {
      const aborted = Boolean(req.signal?.aborted) || timedOut;
      const msg = timedOut
        ? `请求超时（>${Math.round(timeoutMs / 1000)}s）`
        : aborted
          ? '请求已取消'
          : (err as Error).message;
      pushTrace('error', 'Anthropic API 调用异常', msg);
      return {
        exitCode: timedOut ? 124 : aborted ? 130 : 1,
        stdout: responseAccum,
        stderr: msg,
        durationMs: Date.now() - started,
        thinking: nativeThinking,
        traceEvents,
        aborted,
      };
    } finally {
      if (timer) clearTimeout(timer);
      req.signal?.removeEventListener('abort', onExternalAbort);
    }
  }
}
