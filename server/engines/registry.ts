import type {
  DeviceEngineConfig,
  EngineAdapterKind,
  EngineHealthInfo,
  EngineTestResult,
  EngineType,
  ToolchainStatus,
} from '../../shared/types.js';
import { AppError } from '../storage/repository.js';
import { AntigravityAdapter } from './antigravityAdapter.js';
import { CodexAdapter } from './codexAdapter.js';
import { ClaudeCodeAdapter, CustomCliAdapter, GeminiCliAdapter } from './localCliAdapters.js';
import { DeterministicAdapter, OcrAdapter } from './ocrAdapter.js';
import { OpenAiCompatibleAdapter } from './openAiCompatibleAdapter.js';
import { spawnManagedProcess, whichBin } from './processRunner.js';
import type {
  EngineExecutionRequest,
  EngineExecutionResult,
  EngineStreamCallbacks,
  IEngineAdapter,
} from './types.js';

export function sanitizeDeviceConfigForClient(cfg: DeviceEngineConfig): DeviceEngineConfig {
  const { apiKey: _secret, ...safe } = cfg;
  return safe;
}

export class EngineRegistry {
  private readonly adapters = new Map<string, IEngineAdapter>();

  constructor(initialAdapters?: IEngineAdapter[]) {
    const defaults: IEngineAdapter[] = initialAdapters || [
      new AntigravityAdapter(),
      new CodexAdapter(),
      new OcrAdapter(),
      new DeterministicAdapter(),
      new OpenAiCompatibleAdapter(),
      new ClaudeCodeAdapter(),
      new GeminiCliAdapter(),
      new CustomCliAdapter(),
    ];
    for (const adapter of defaults) {
      this.register(adapter);
    }
  }

  register(adapter: IEngineAdapter): void {
    this.adapters.set(adapter.engine, adapter);
  }

  resolveAdapter(engine: EngineType, deviceConfig?: DeviceEngineConfig): IEngineAdapter {
    const kind = deviceConfig?.adapterKind;
    if (kind && this.adapters.has(kind)) {
      return this.adapters.get(kind)!;
    }
    if (this.adapters.has(engine)) {
      return this.adapters.get(engine)!;
    }
    throw new AppError(
      'ENGINE_UNAVAILABLE',
      `未找到引擎「${engine}」对应的执行适配器（adapterKind=${kind || 'unknown'}），请前往「Agent 接入」检查配置`,
      400,
    );
  }

  get(engine: EngineType): IEngineAdapter {
    return this.resolveAdapter(engine);
  }

  listEngines(): EngineType[] {
    return [...this.adapters.keys()];
  }

  async execute(
    req: EngineExecutionRequest,
    callbacks?: EngineStreamCallbacks,
    deviceConfig?: DeviceEngineConfig,
  ): Promise<EngineExecutionResult> {
    const adapter = this.resolveAdapter(req.engine, deviceConfig);
    const mergedReq: EngineExecutionRequest = {
      ...req,
      adapterKind: req.adapterKind || deviceConfig?.adapterKind || (adapter.engine as EngineAdapterKind),
      binaryOverride: req.binaryOverride || deviceConfig?.binaryOverride,
      baseUrl: req.baseUrl || deviceConfig?.baseUrl,
      apiKey: req.apiKey || deviceConfig?.apiKey,
      customArgs: req.customArgs || deviceConfig?.customArgs,
      model: req.model && req.model !== 'default' ? req.model : deviceConfig?.defaultModel || 'default',
      timeoutMs: req.timeoutMs ?? (deviceConfig?.defaultTimeoutSec || 180) * 1000,
    };
    return adapter.execute(mergedReq, callbacks);
  }

  async testEngine(engine: EngineType, deviceConfig?: DeviceEngineConfig): Promise<EngineTestResult> {
    const started = Date.now();
    let firstTokenMs: number | undefined;
    let sawThinking = false;
    try {
      const res = await this.execute(
        {
          engine,
          model: deviceConfig?.defaultModel || 'default',
          effort: 'low',
          sandbox: 'read-only',
          prompt: 'Please reply with only "OK" to verify connectivity.',
          cwd: process.cwd(),
          timeoutMs: 25_000,
        },
        {
          onThinkingDelta: () => {
            sawThinking = true;
            if (firstTokenMs === undefined) firstTokenMs = Date.now() - started;
          },
          onResponseDelta: () => {
            if (firstTokenMs === undefined) firstTokenMs = Date.now() - started;
          },
        },
        deviceConfig,
      );
      const ok = res.exitCode === 0 && Boolean(res.stdout.trim() || res.thinking.trim());
      return {
        ok,
        engine,
        latencyMs: Date.now() - started,
        firstTokenMs,
        supportsThinking: sawThinking || Boolean(res.thinking),
        replyPreview: (res.stdout || res.thinking).slice(0, 140),
        error: ok ? undefined : res.stderr || `exitCode=${res.exitCode}`,
      };
    } catch (err) {
      return {
        ok: false,
        engine,
        latencyMs: Date.now() - started,
        error: (err as Error).message,
      };
    }
  }

  async probeToolchain(deviceConfigs: DeviceEngineConfig[]): Promise<ToolchainStatus> {
    const configByEngine = new Map(deviceConfigs.map((c) => [c.engine, c]));
    const [gitBin, nodeBin] = await Promise.all([whichBin('git'), whichBin('node')]);
    const [gitVer, nodeVer] = await Promise.all([
      gitBin ? spawnManagedProcess(gitBin, ['--version'], { timeoutMs: 5000 }) : Promise.resolve(null),
      nodeBin ? spawnManagedProcess(nodeBin, ['--version'], { timeoutMs: 5000 }) : Promise.resolve(null),
    ]);

    // Ensure builtin 4 + all user-configured API/discovered/custom engines are probed
    const orderedConfigs: DeviceEngineConfig[] = [...deviceConfigs];
    for (const builtinId of ['antigravity', 'codex', 'ocr', 'deterministic'] as const) {
      if (!configByEngine.has(builtinId)) {
        const adapter = this.adapters.get(builtinId)!;
        orderedConfigs.push({
          engine: builtinId,
          displayName: adapter.displayName,
          adapterKind: builtinId,
          defaultModel: builtinId === 'deterministic' ? 'builtin' : 'default',
          defaultTimeoutSec: 180,
          maxConcurrency: 2,
          supportsStreaming: adapter.supportsStreaming,
          enabled: true,
          source: 'builtin',
          updatedAt: new Date().toISOString(),
        });
      }
    }

    const engines: EngineHealthInfo[] = await Promise.all(
      orderedConfigs.map(async (cfg) => {
        const adapterKind: EngineAdapterKind =
          cfg.adapterKind ||
          (this.adapters.has(cfg.engine) ? (cfg.engine as EngineAdapterKind) : 'openai-compatible');
        const adapter = this.adapters.get(adapterKind) || this.adapters.get('openai-compatible')!;
        const probe = await adapter.probe(cfg);
        return {
          engine: cfg.engine,
          displayName: cfg.displayName || adapter.displayName,
          adapterKind,
          source: cfg.source || (['antigravity', 'codex', 'ocr', 'deterministic'].includes(cfg.engine) ? 'builtin' : 'api'),
          available: cfg.enabled !== false && probe.available,
          binary: probe.binary,
          version: probe.version,
          supportsStreaming: adapter.supportsStreaming,
          config: sanitizeDeviceConfigForClient({ ...cfg, adapterKind }),
        };
      }),
    );

    const findProbe = (id: string) => {
      const h = engines.find((e) => e.engine === id);
      return h ? { available: h.available, binary: h.binary, version: h.version } : { available: false, binary: null, version: null };
    };

    const availableAiCount = engines.filter((e) => e.engine !== 'deterministic' && e.available).length;
    const capabilityGaps: ToolchainStatus['capabilityGaps'] = [];
    if (availableAiCount === 0) {
      capabilityGaps.push({
        area: 'no_active_agent',
        impact: 'high',
        detail: '当前尚无可用的 AI 引擎（API 或本机 CLI）。',
        ask: '请前往左侧「Agent 接入」配置 API + Key（如 DeepSeek/OpenAI/Ollama），或扫描接入本机 CLI。',
      });
    }

    return {
      antigravity: findProbe('antigravity'),
      codex: findProbe('codex'),
      ocr: findProbe('ocr'),
      git: {
        available: Boolean(gitBin && gitVer?.exitCode === 0),
        version: gitVer?.exitCode === 0 ? gitVer.stdout.split(/\r?\n/)[0] || null : null,
      },
      node: {
        available: Boolean(nodeBin && nodeVer?.exitCode === 0),
        version: nodeVer?.exitCode === 0 ? nodeVer.stdout.split(/\r?\n/)[0] || null : null,
      },
      engines,
      capabilityGaps,
    };
  }
}
