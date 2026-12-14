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

export class AntigravityAdapter implements IEngineAdapter {
  readonly engine = 'antigravity' as const;
  readonly displayName = 'Antigravity (AGY)';
  readonly supportsStreaming = true;

  private async resolveBinary(override?: string): Promise<string | null> {
    if (override && fs.existsSync(override)) return override;
    return whichBin('agy');
  }

  async probe(config?: DeviceEngineConfig): Promise<EngineProbeResult> {
    const bin = await this.resolveBinary(config?.binaryOverride);
    return {
      available: Boolean(bin),
      binary: bin,
      version: bin ? 'agy CLI ready' : null,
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

    const agyBin = await this.resolveBinary(req.binaryOverride);
    if (!agyBin) {
      pushTrace('error', '未检测到本地 agy CLI');
      return {
        exitCode: 127,
        stdout: '',
        stderr: 'agy CLI not found on PATH',
        durationMs: 0,
        thinking: '',
        traceEvents,
      };
    }

    const trimmedModel = req.model?.trim() || '';
    const modelHasEffortSuffix =
      Boolean(trimmedModel && trimmedModel !== 'default') &&
      /-(low|medium|high|xhigh|minimal|max)$/i.test(trimmedModel);

    const args = ['--output-format', 'stream-json'];
    if (req.effort && !modelHasEffortSuffix) {
      args.push('--effort', req.effort);
    }
    if (req.sandbox === 'read-only') args.push('--mode', 'plan');
    if (trimmedModel && trimmedModel !== 'default') args.push('--model', trimmedModel);
    args.push('--print', req.prompt);

    pushTrace(
      'init',
      `启动 Antigravity 流式推理（effort=${modelHasEffortSuffix ? 'auto(from model)' : req.effort}, sandbox=${req.sandbox}）`,
    );

    let nativeThinking = '';
    let responseAccum = '';
    let usage: TokenUsage | undefined;

    const proc = await spawnManagedProcess(agyBin, args, {
      cwd: req.cwd,
      timeoutMs: req.timeoutMs,
      signal: req.signal,
      onStdoutLine: (line) => {
        const trimmed = line.trim();
        if (!trimmed.startsWith('{')) return;
        try {
          const obj = JSON.parse(trimmed) as Record<string, any>;
          if (obj.event === 'init') {
            pushTrace('init', `会话初始化完成（id=${String(obj.conversation_id || '').slice(0, 8)}）`);
          } else if (obj.event === 'step_update' && obj.step_update) {
            const su = obj.step_update;
            const stype = String(su.step_type || '');
            if (su.thinking_delta || stype.includes('think') || stype.includes('reason')) {
              const td = String(su.thinking_delta || su.text_delta || su.text || '');
              if (td) {
                nativeThinking += td;
                callbacks.onThinkingDelta?.(td);
                pushTrace('thinking', `模型推理步骤 #${su.step_index}`, td.slice(0, 300));
              }
            } else if (stype === 'agent_response') {
              const delta = String(su.text_delta || '');
              if (delta) {
                responseAccum += delta;
                callbacks.onResponseDelta?.(delta);
              }
              if (su.state === 'DONE') {
                if (su.usage) {
                  usage = {
                    inputTokens: su.usage.input_tokens,
                    outputTokens: su.usage.output_tokens,
                    thinkingTokens: su.usage.thinking_tokens,
                    totalTokens: su.usage.total_tokens,
                  };
                }
                pushTrace(
                  'response',
                  `回答生成完成（耗时 ${Number(su.duration_seconds || 0).toFixed(1)}s，thinking_tokens=${su.usage?.thinking_tokens ?? 0}）`,
                );
              }
            } else if (stype && stype !== 'user_input') {
              pushTrace(
                'tool_call',
                `步骤 #${su.step_index}：${stype} (${su.state || ''})`,
                JSON.stringify(su).slice(0, 260),
              );
            }
          } else if (obj.event === 'result' && obj.result) {
            if (!responseAccum && obj.result.response) {
              responseAccum = String(obj.result.response);
            }
            if (obj.result.usage) {
              usage = {
                inputTokens: obj.result.usage.input_tokens,
                outputTokens: obj.result.usage.output_tokens,
                thinkingTokens: obj.result.usage.thinking_tokens,
                totalTokens: obj.result.usage.total_tokens,
              };
            }
            pushTrace('result', `引擎完成：status=${obj.result.status}，总 Token=${usage?.totalTokens ?? '-'}`);
          }
        } catch {
          // ignore non-JSON progress lines
        }
      },
    });

    if (proc.timedOut) pushTrace('error', 'Antigravity 执行超时');
    if (proc.aborted) pushTrace('error', 'Antigravity 执行被用户中止');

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
