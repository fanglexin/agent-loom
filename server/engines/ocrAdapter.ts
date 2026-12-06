import fs from 'node:fs';
import type { DeviceEngineConfig, TraceEvent } from '../../shared/types.js';
import { spawnManagedProcess, whichBin } from './processRunner.js';
import { splitThinkingAndAnswer } from './thinkingParser.js';
import type {
  EngineExecutionRequest,
  EngineExecutionResult,
  EngineProbeResult,
  EngineStreamCallbacks,
  IEngineAdapter,
} from './types.js';

export class OcrAdapter implements IEngineAdapter {
  readonly engine = 'ocr' as const;
  readonly displayName = 'Open Code Review (OCR)';
  readonly supportsStreaming = false;

  private async resolveBinary(override?: string): Promise<string | null> {
    if (override && fs.existsSync(override)) return override;
    return whichBin('ocr');
  }

  async probe(config?: DeviceEngineConfig): Promise<EngineProbeResult> {
    const bin = await this.resolveBinary(config?.binaryOverride);
    if (!bin) return { available: false, binary: null, version: null };
    const ver = await spawnManagedProcess(bin, ['version'], { timeoutMs: 6000 });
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
    const pushTrace = (kind: TraceEvent['kind'], summary: string) => {
      const evt: TraceEvent = { at: new Date().toISOString(), elapsedMs: Date.now() - started, kind, summary };
      traceEvents.push(evt);
      callbacks.onTrace?.(evt);
    };

    const ocrBin = await this.resolveBinary(req.binaryOverride);
    if (!ocrBin) {
      pushTrace('error', '未检测到本地 ocr CLI');
      return {
        exitCode: 127,
        stdout: '',
        stderr: 'ocr CLI not found',
        durationMs: 0,
        thinking: '',
        traceEvents,
      };
    }

    pushTrace('init', '启动 OCR 连通性与增量 Diff 审计预览');
    const testRes = await spawnManagedProcess(ocrBin, ['llm', 'test'], {
      cwd: req.cwd,
      timeoutMs: Math.min(req.timeoutMs ?? 30_000, 30_000),
      signal: req.signal,
    });
    const prevRes = await spawnManagedProcess(ocrBin, ['delegate', 'preview'], {
      cwd: req.cwd,
      timeoutMs: 15_000,
      signal: req.signal,
    });

    const combined = [
      '### OCR LLM 连通性检测',
      testRes.stdout || testRes.stderr || '(无输出)',
      '',
      '### 工作区 Diff 范围预览',
      prevRes.stdout || prevRes.stderr || '(无待审查改动)',
    ].join('\n');

    pushTrace('result', `OCR 执行完成（exit=${testRes.exitCode}）`);
    const { thinking, answer } = splitThinkingAndAnswer(combined);
    return {
      exitCode: testRes.exitCode,
      stdout: answer,
      stderr: testRes.stderr,
      durationMs: testRes.durationMs + prevRes.durationMs,
      thinking,
      traceEvents,
      aborted: testRes.aborted || prevRes.aborted,
    };
  }
}

export class DeterministicAdapter implements IEngineAdapter {
  readonly engine = 'deterministic' as const;
  readonly displayName = '确定性硬门禁引擎';
  readonly supportsStreaming = false;

  async probe(): Promise<EngineProbeResult> {
    return { available: true, binary: 'builtin', version: 'v3-deterministic' };
  }

  async execute(_req: EngineExecutionRequest): Promise<EngineExecutionResult> {
    return {
      exitCode: 0,
      stdout: 'Deterministic gate runner ready.',
      stderr: '',
      durationMs: 1,
      thinking: '',
      traceEvents: [],
    };
  }
}
