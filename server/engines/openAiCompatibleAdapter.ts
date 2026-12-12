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

export function normalizeOpenAiBaseUrl(raw?: string): string {
  const cleaned = (raw || '').trim().replace(/\/+$/, '');
  if (!cleaned) return '';
  if (/\/v1$/i.test(cleaned) || /\/chat\/completions$/i.test(cleaned)) {
    return cleaned.replace(/\/chat\/completions$/i, '');
  }
  return cleaned;
}

const DEFAULT_AZURE_API_VERSION = '2024-10-21';

export function isAzureOpenAiUrl(baseUrl: string): boolean {
  const norm = (baseUrl || '').trim().toLowerCase();
  return (
    norm.includes('.openai.azure.com') ||
    norm.includes('.cognitiveservices.azure.com') ||
    norm.includes('/openai/deployments/')
  );
}

export function buildCompletionsUrl(baseUrl: string, model?: string): string {
  const norm = baseUrl.trim().replace(/\/+$/, '');
  if (/\/chat\/completions(\?.*)?$/i.test(norm)) return norm;

  if (isAzureOpenAiUrl(norm)) {
    const [urlPart, queryPart] = norm.split('?');
    const cleanUrl = urlPart.replace(/\/+$/, '');
    const apiVersionQuery =
      queryPart && /api-version=/i.test(queryPart)
        ? queryPart
        : queryPart
          ? `${queryPart}&api-version=${DEFAULT_AZURE_API_VERSION}`
          : `api-version=${DEFAULT_AZURE_API_VERSION}`;
    if (/\/openai\/deployments\/[^/]+$/i.test(cleanUrl)) {
      return `${cleanUrl}/chat/completions?${apiVersionQuery}`;
    }
    const deployment = encodeURIComponent((model && model !== 'default' ? model : 'gpt-4o').trim());
    const baseWithoutOpenai = cleanUrl.replace(/\/openai$/i, '');
    return `${baseWithoutOpenai}/openai/deployments/${deployment}/chat/completions?${apiVersionQuery}`;
  }

  if (/\/v\d+(?:alpha|beta)?$/i.test(norm)) return `${norm}/chat/completions`;
  return `${norm}/v1/chat/completions`;
}

function buildModelsUrl(baseUrl: string): string {
  const norm = baseUrl.trim().replace(/\/+$/, '').replace(/\/chat\/completions(\?.*)?$/i, '');
  if (isAzureOpenAiUrl(norm)) {
    const [urlPart, queryPart] = norm.split('?');
    const baseRoot = urlPart.replace(/\/openai(\/deployments\/.*)?$/i, '').replace(/\/+$/, '');
    const ver = queryPart && /api-version=/i.test(queryPart) ? queryPart : `api-version=${DEFAULT_AZURE_API_VERSION}`;
    return `${baseRoot}/openai/models?${ver}`;
  }
  if (/\/v\d+(?:alpha|beta)?$/i.test(norm)) return `${norm}/models`;
  return `${norm}/v1/models`;
}

export async function fetchOpenAiCompatibleModels(
  baseUrl: string,
  apiKey?: string,
  timeoutMs: number = 8000,
): Promise<string[]> {
  const norm = baseUrl.trim();
  if (!norm) return [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (apiKey?.trim()) {
      if (isAzureOpenAiUrl(norm)) {
        headers['api-key'] = apiKey.trim();
      } else {
        headers.Authorization = `Bearer ${apiKey.trim()}`;
      }
    }
    const res = await fetch(buildModelsUrl(norm), { method: 'GET', headers, signal: controller.signal });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText}`);
    }
    const json = (await res.json()) as { data?: Array<{ id?: string }>; models?: Array<{ name?: string; id?: string }> };
    if (Array.isArray(json.data)) {
      return json.data.map((m) => String(m.id || '')).filter(Boolean).sort();
    }
    if (Array.isArray(json.models)) {
      return json.models.map((m) => String(m.id || m.name || '')).filter(Boolean).sort();
    }
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export class OpenAiCompatibleAdapter implements IEngineAdapter {
  readonly engine = 'openai-compatible' as const;
  readonly displayName = 'OpenAI 兼容 API';
  readonly supportsStreaming = true;

  async probe(config?: DeviceEngineConfig): Promise<EngineProbeResult> {
    const baseUrl = config?.baseUrl?.trim();
    if (!baseUrl) {
      return { available: false, binary: null, version: '未配置 Base URL' };
    }
    const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost|0\.0\.0\.0)(:\d+)?/i.test(baseUrl);
    if (!isLocal && !config?.apiKey?.trim()) {
      return { available: false, binary: baseUrl, version: '缺少 API Key' };
    }
    return {
      available: config?.enabled !== false,
      binary: baseUrl,
      version: config?.defaultModel && config.defaultModel !== 'default' ? config.defaultModel : 'API Ready',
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

    const baseUrl = req.baseUrl?.trim();
    if (!baseUrl) {
      pushTrace('error', '未配置 API Base URL');
      return {
        exitCode: 1,
        stdout: '',
        stderr: 'API Base URL is not configured for this engine',
        durationMs: Date.now() - started,
        thinking: '',
        traceEvents,
      };
    }

    const model = req.model && req.model !== 'default' ? req.model : 'gpt-4o-mini';
    const endpoint = buildCompletionsUrl(baseUrl, model);
    pushTrace('init', `连接 API 接口（model=${model}）`, endpoint);

    const controller = new AbortController();
    const timeoutMs = typeof req.timeoutMs === 'number' && req.timeoutMs > 0 ? req.timeoutMs : 0;
    let timedOut = false;
    let aborted = false;

    const onExternalAbort = () => {
      aborted = true;
      controller.abort();
    };
    req.signal?.addEventListener('abort', onExternalAbort, { once: true });
    const timer =
      timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            controller.abort();
          }, timeoutMs)
        : null;

    let nativeThinking = '';
    let responseAccum = '';
    let usage: TokenUsage | undefined;
    const splitter = new StreamingThinkSplitter();
    let seenThinkingTrace = false;
    let seenResponseTrace = false;

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      };
      if (req.apiKey?.trim()) {
        if (isAzureOpenAiUrl(baseUrl)) {
          headers['api-key'] = req.apiKey.trim();
        } else {
          headers.Authorization = `Bearer ${req.apiKey.trim()}`;
        }
      }

      const body = {
        model,
        stream: true,
        messages: [{ role: 'user', content: req.prompt }],
      };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        const msg = `API 请求失败 (${res.status} ${res.statusText}): ${errText.slice(0, 400)}`;
        pushTrace('error', msg);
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
      if (!contentType.includes('text/event-stream') || !res.body) {
        // Fallback for non-streaming JSON response
        const data = (await res.json()) as Record<string, any>;
        const msgObj = data.choices?.[0]?.message || {};
        const reasoning = String(msgObj.reasoning_content || msgObj.reasoning || '');
        const content = String(msgObj.content || '');
        if (reasoning) {
          nativeThinking = reasoning;
          callbacks.onThinkingDelta?.(reasoning);
        }
        if (content) {
          responseAccum = content;
          callbacks.onResponseDelta?.(content);
        }
        if (data.usage) {
          usage = {
            inputTokens: data.usage.prompt_tokens,
            outputTokens: data.usage.completion_tokens,
            totalTokens: data.usage.total_tokens,
          };
        }
        pushTrace('result', `API 返回完成（总 Token=${usage?.totalTokens ?? '-'}）`);
        const { thinking, answer } = splitThinkingAndAnswer(responseAccum, nativeThinking);
        return {
          exitCode: 0,
          stdout: answer,
          stderr: '',
          durationMs: Date.now() - started,
          thinking,
          traceEvents,
          usage,
        };
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let sseBuf = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        sseBuf += decoder.decode(value, { stream: true });
        const lines = sseBuf.split(/\r?\n/);
        sseBuf = lines.pop() || '';

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (!payload || payload === '[DONE]') continue;
          try {
            const obj = JSON.parse(payload) as Record<string, any>;
            const delta = obj.choices?.[0]?.delta;
            if (delta) {
              const rDelta = String(delta.reasoning_content || delta.reasoning || '');
              if (rDelta) {
                if (!seenThinkingTrace) {
                  seenThinkingTrace = true;
                  pushTrace('thinking', '模型开始流式深度思考…');
                }
                nativeThinking += rDelta;
                callbacks.onThinkingDelta?.(rDelta);
              }
              const cDelta = String(delta.content || '');
              if (cDelta) {
                splitter.push(
                  cDelta,
                  (tChunk) => {
                    if (!seenThinkingTrace) {
                      seenThinkingTrace = true;
                      pushTrace('thinking', '模型开始流式思考推演…');
                    }
                    nativeThinking += tChunk;
                    callbacks.onThinkingDelta?.(tChunk);
                  },
                  (rChunk) => {
                    if (!seenResponseTrace) {
                      seenResponseTrace = true;
                      pushTrace('response', '开始流式生成交付正文…');
                    }
                    responseAccum += rChunk;
                    callbacks.onResponseDelta?.(rChunk);
                  },
                );
              }
            }
            if (obj.usage) {
              usage = {
                inputTokens: obj.usage.prompt_tokens,
                outputTokens: obj.usage.completion_tokens,
                thinkingTokens: obj.usage.completion_tokens_details?.reasoning_tokens,
                totalTokens: obj.usage.total_tokens,
              };
            }
          } catch {
            // ignore malformed SSE chunk
          }
        }
      }

      splitter.flush(
        (tChunk) => {
          nativeThinking += tChunk;
          callbacks.onThinkingDelta?.(tChunk);
        },
        (rChunk) => {
          responseAccum += rChunk;
          callbacks.onResponseDelta?.(rChunk);
        },
      );

      pushTrace('result', `流式生成完成（耗时 ${((Date.now() - started) / 1000).toFixed(1)}s，Token=${usage?.totalTokens ?? '-'}）`);
      const { thinking, answer } = splitThinkingAndAnswer(responseAccum, nativeThinking);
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
      if (aborted) {
        pushTrace('error', 'API 执行被用户中止');
        return {
          exitCode: 130,
          stdout: responseAccum,
          stderr: 'Aborted by user',
          durationMs: Date.now() - started,
          thinking: nativeThinking,
          traceEvents,
          aborted: true,
        };
      }
      if (timedOut) {
        pushTrace('error', `API 执行超时（${Math.round(timeoutMs / 1000)}s）`);
        return {
          exitCode: 124,
          stdout: responseAccum,
          stderr: `API request timed out after ${Math.round(timeoutMs / 1000)}s`,
          durationMs: Date.now() - started,
          thinking: nativeThinking,
          traceEvents,
        };
      }
      const msg = (err as Error).message || 'Unknown network error';
      pushTrace('error', `API 调用异常：${msg}`);
      return {
        exitCode: 1,
        stdout: responseAccum,
        stderr: msg,
        durationMs: Date.now() - started,
        thinking: nativeThinking,
        traceEvents,
      };
    } finally {
      if (timer) clearTimeout(timer);
      req.signal?.removeEventListener('abort', onExternalAbort);
    }
  }
}
