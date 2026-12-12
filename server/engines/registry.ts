import type {
  DeviceEngineConfig,
  EngineAdapterKind,
  EngineHealthInfo,
  EngineTestResult,
  EngineType,
  ToolchainStatus,
} from '../../shared/types.js';
import { AppError, type IGuildRepository } from '../storage/repository.js';
import { AntigravityAdapter } from './antigravityAdapter.js';
import { AnthropicAdapter } from './anthropicAdapter.js';
import { CodexAdapter } from './codexAdapter.js';
import { discoverModelsForEngine } from './modelDiscovery.js';
import { ClaudeCodeAdapter, CustomCliAdapter, GeminiCliAdapter } from './localCliAdapters.js';
import { DeterministicAdapter, OcrAdapter } from './ocrAdapter.js';
import { OpenAiCompatibleAdapter } from './openAiCompatibleAdapter.js';
import { PiAdapter } from './piAdapter.js';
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

export function adapterSupportsWorkspaceWrite(kind?: EngineAdapterKind): boolean {
  return (
    kind === 'antigravity' ||
    kind === 'codex' ||
    kind === 'claude-code' ||
    kind === 'gemini-cli' ||
    kind === 'pi-cli' ||
    kind === 'custom-cli'
  );
}

function diagnoseTestError(raw: string): string {
  const text = (raw || '').trim();
  if (!text) return '引擎未返回有效输出';
  if (/401|unauthorized|invalid.*api.?key|authentication/i.test(text)) {
    return `鉴权失败（API Key 无效或已过期）：${text}`;
  }
  if (/403|forbidden|insufficient_quota|quota/i.test(text)) {
    return `权限不足或账户余额耗尽：${text}`;
  }
  if (/404|model.*not.*found|does not exist/i.test(text)) {
    return `接口地址或模型名称不存在，请检查 Base URL 与默认模型：${text}`;
  }
  if (/ENOENT|not found on PATH|未检测到/i.test(text)) {
    return `未找到本地 CLI 可执行文件，请检查安装状态或自定义路径：${text}`;
  }
  if (/timeout|ETIMEDOUT|aborted/i.test(text)) {
    return `连接超时，请检查网络、代理或 Base URL 可达性：${text}`;
  }
  return text;
}

export interface ResolvedEngineChoice {
  engine: EngineType;
  config: DeviceEngineConfig;
  isFallback: boolean;
  resolvedFromPrimary: boolean;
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
      new AnthropicAdapter(),
      new ClaudeCodeAdapter(),
      new GeminiCliAdapter(),
      new PiAdapter(),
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
      timeoutMs: req.timeoutMs,
    };
    return adapter.execute(mergedReq, callbacks);
  }

  async resolvePrimaryEngine(
    repo: IGuildRepository,
  ): Promise<{ engine: EngineType; config: DeviceEngineConfig; isFallback: boolean }> {
    const configs = repo.listDeviceEngines();
    const configuredPrimaryId = repo.getPrimaryEngineId();

    const probeConfig = async (cfg: DeviceEngineConfig): Promise<boolean> => {
      if (cfg.enabled === false || cfg.engine === 'deterministic') return false;
      const adapterKind: EngineAdapterKind =
        cfg.adapterKind ||
        (this.adapters.has(cfg.engine) ? (cfg.engine as EngineAdapterKind) : 'openai-compatible');
      const adapter = this.adapters.get(adapterKind) || this.adapters.get('openai-compatible');
      if (!adapter) return false;
      try {
        const res = await adapter.probe(cfg);
        return res.available;
      } catch {
        return false;
      }
    };

    if (configuredPrimaryId) {
      const explicit = configs.find((c) => c.engine === configuredPrimaryId);
      if (explicit && (await probeConfig(explicit))) {
        return { engine: explicit.engine, config: explicit, isFallback: false };
      }
    }

    // Fallback: pick first enabled & available AI engine (prefer user-configured API / discovered / custom over builtin)
    for (const cfg of configs) {
      if (cfg.engine === 'deterministic' || cfg.engine === 'ocr') continue;
      if (await probeConfig(cfg)) {
        return { engine: cfg.engine, config: cfg, isFallback: true };
      }
    }

    // Last resort: include ocr if nothing else
    for (const cfg of configs) {
      if (cfg.engine === 'deterministic') continue;
      if (await probeConfig(cfg)) {
        return { engine: cfg.engine, config: cfg, isFallback: true };
      }
    }

    throw new AppError(
      'ENGINE_UNAVAILABLE',
      '当前尚未配置可用的主 Agent（或主 Agent 不可用）。请前往左侧「Agent 接入」配置任意引擎（DeepSeek / OpenAI / Codex / AGY / Ollama 等）并设为主 Agent。',
      400,
    );
  }

  async resolveExecutionEngine(
    requestedEngine: EngineType | undefined | null,
    repo: IGuildRepository,
  ): Promise<ResolvedEngineChoice> {
    if (!requestedEngine || requestedEngine === 'primary') {
      const primary = await this.resolvePrimaryEngine(repo);
      return { ...primary, resolvedFromPrimary: true };
    }
    const cfg = repo.getDeviceEngine(requestedEngine);
    if (!cfg) {
      throw new AppError(
        'ENGINE_UNAVAILABLE',
        `角色绑定的独立引擎「${requestedEngine}」不存在或已删除，请前往「Agent 接入」检查或改回「跟随主 Agent」。`,
        400,
      );
    }
    if (cfg.enabled === false) {
      throw new AppError(
        'ENGINE_UNAVAILABLE',
        `角色绑定的独立引擎「${cfg.displayName || requestedEngine}」已被禁用，请先启用或改回「跟随主 Agent」。`,
        400,
      );
    }
    return {
      engine: cfg.engine,
      config: cfg,
      isFallback: false,
      resolvedFromPrimary: false,
    };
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
        error: ok ? undefined : diagnoseTestError(res.stderr || `exitCode=${res.exitCode}`),
      };
    } catch (err) {
      return {
        ok: false,
        engine,
        latencyMs: Date.now() - started,
        error: diagnoseTestError((err as Error).message),
      };
    }
  }

  async testEngineConfig(draftConfig: DeviceEngineConfig): Promise<EngineTestResult> {
    return this.testEngine(draftConfig.engine || 'draft-test', draftConfig);
  }

  async probeToolchain(
    deviceConfigs: DeviceEngineConfig[],
    configuredPrimaryId?: EngineType | null,
  ): Promise<ToolchainStatus> {
    const configByEngine = new Map(deviceConfigs.map((c) => [c.engine, c]));
    const [gitBin, nodeBin] = await Promise.all([whichBin('git'), whichBin('node')]);
    const [gitVer, nodeVer] = await Promise.all([
      gitBin ? spawnManagedProcess(gitBin, ['--version'], { timeoutMs: 5000 }) : Promise.resolve(null),
      nodeBin ? spawnManagedProcess(nodeBin, ['--version'], { timeoutMs: 5000 }) : Promise.resolve(null),
    ]);

    // Only ensure the system deterministic hard-gate engine is present; all AI engines are onboarded via Local Discovery or API
    const orderedConfigs: DeviceEngineConfig[] = [...deviceConfigs];
    if (!configByEngine.has('deterministic')) {
      const detAdapter = this.adapters.get('deterministic');
      if (detAdapter) {
        orderedConfigs.push({
          engine: 'deterministic',
          displayName: detAdapter.displayName,
          adapterKind: 'deterministic',
          defaultModel: 'builtin',
          defaultTimeoutSec: 30,
          maxConcurrency: 4,
          supportsStreaming: detAdapter.supportsStreaming,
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
        const discoveredModels =
          cfg.enabled !== false && probe.available
            ? await discoverModelsForEngine(adapterKind, cfg, { binary: probe.binary })
            : cfg.availableModels || [];
        return {
          engine: cfg.engine,
          displayName: cfg.displayName || adapter.displayName,
          adapterKind,
          source: cfg.source || (cfg.engine === 'deterministic' ? 'builtin' : 'api'),
          available: cfg.enabled !== false && probe.available,
          isPrimary: false,
          capabilities: {
            workspaceWrite: adapterSupportsWorkspaceWrite(adapterKind),
          },
          binary: probe.binary,
          version: probe.version,
          supportsStreaming: adapter.supportsStreaming,
          config: sanitizeDeviceConfigForClient({
            ...cfg,
            adapterKind,
            availableModels: discoveredModels,
          }),
        };
      }),
    );

    // Resolve effective primary engine
    let effectivePrimaryId: EngineType | null = null;
    let primaryFallback = false;
    if (configuredPrimaryId) {
      const explicit = engines.find(
        (e) => e.engine === configuredPrimaryId && e.engine !== 'deterministic' && e.available,
      );
      if (explicit) {
        effectivePrimaryId = explicit.engine;
      }
    }
    if (!effectivePrimaryId) {
      const autoPick =
        engines.find((e) => e.engine !== 'deterministic' && e.engine !== 'ocr' && e.available) ||
        engines.find((e) => e.engine !== 'deterministic' && e.available);
      if (autoPick) {
        effectivePrimaryId = autoPick.engine;
        primaryFallback = true;
      }
    }
    for (const item of engines) {
      item.isPrimary = Boolean(effectivePrimaryId && item.engine === effectivePrimaryId);
    }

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
        detail: '当前尚无可用的主 Agent（API 或本机 CLI）。',
        ask: '请前往左侧「Agent 接入」配置任意引擎（DeepSeek / OpenAI / Codex / AGY / Ollama 等）并设为主 Agent。',
      });
    }

    return {
      primaryEngineId: effectivePrimaryId,
      primaryEngineFallback: primaryFallback,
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
