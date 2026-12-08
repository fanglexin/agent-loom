import type {
  DeviceEngineConfig,
  EngineAdapterKind,
  EngineType,
  SandboxMode,
  TokenUsage,
  TraceEvent,
} from '../../shared/types.js';

export interface EngineExecutionRequest {
  engine: EngineType;
  adapterKind?: EngineAdapterKind;
  model: string;
  effort: 'low' | 'medium' | 'high';
  sandbox: SandboxMode;
  prompt: string;
  cwd: string;
  timeoutMs?: number;
  binaryOverride?: string;
  baseUrl?: string;
  apiKey?: string;
  customArgs?: string;
  signal?: AbortSignal;
}

export interface EngineStreamCallbacks {
  onTrace?: (evt: TraceEvent) => void;
  onThinkingDelta?: (delta: string) => void;
  onResponseDelta?: (delta: string) => void;
}

export interface EngineExecutionResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
  thinking: string;
  traceEvents: TraceEvent[];
  usage?: TokenUsage;
  aborted?: boolean;
}

export interface EngineProbeResult {
  available: boolean;
  binary: string | null;
  version: string | null;
}

export interface IEngineAdapter {
  readonly engine: EngineType;
  readonly displayName: string;
  readonly supportsStreaming: boolean;
  probe(config?: DeviceEngineConfig): Promise<EngineProbeResult>;
  execute(
    req: EngineExecutionRequest,
    callbacks?: EngineStreamCallbacks,
  ): Promise<EngineExecutionResult>;
}
