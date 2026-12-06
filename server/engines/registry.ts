import type {
  DeviceEngineConfig,
  EngineHealthInfo,
  EngineType,
  ToolchainStatus,
} from '../../shared/types.js';
import { AppError } from '../storage/repository.js';
import { AntigravityAdapter } from './antigravityAdapter.js';
import { CodexAdapter } from './codexAdapter.js';
import { DeterministicAdapter, OcrAdapter } from './ocrAdapter.js';
import { spawnManagedProcess, whichBin } from './processRunner.js';
import type {
  EngineExecutionRequest,
  EngineExecutionResult,
  EngineStreamCallbacks,
  IEngineAdapter,
} from './types.js';

export class EngineRegistry {
  private readonly adapters = new Map<EngineType, IEngineAdapter>();

  constructor(initialAdapters?: IEngineAdapter[]) {
    const defaults: IEngineAdapter[] = initialAdapters || [
      new AntigravityAdapter(),
      new CodexAdapter(),
      new OcrAdapter(),
      new DeterministicAdapter(),
    ];
    for (const adapter of defaults) {
      this.register(adapter);
    }
  }

  register(adapter: IEngineAdapter): void {
    this.adapters.set(adapter.engine, adapter);
  }

  get(engine: EngineType): IEngineAdapter {
    const adapter = this.adapters.get(engine);
    if (!adapter) {
      throw new AppError('ENGINE_UNAVAILABLE', `未注册的执行引擎适配器：${engine}`, 400);
    }
    return adapter;
  }

  listEngines(): EngineType[] {
    return [...this.adapters.keys()];
  }

  async execute(
    req: EngineExecutionRequest,
    callbacks?: EngineStreamCallbacks,
    deviceConfig?: DeviceEngineConfig,
  ): Promise<EngineExecutionResult> {
    const adapter = this.get(req.engine);
    const mergedReq: EngineExecutionRequest = {
      ...req,
      binaryOverride: req.binaryOverride || deviceConfig?.binaryOverride,
      model: req.model && req.model !== 'default' ? req.model : deviceConfig?.defaultModel || 'default',
      timeoutMs: req.timeoutMs ?? (deviceConfig?.defaultTimeoutSec || 150) * 1000,
    };
    return adapter.execute(mergedReq, callbacks);
  }

  async probeToolchain(deviceConfigs: DeviceEngineConfig[]): Promise<ToolchainStatus> {
    const configByEngine = new Map(deviceConfigs.map((c) => [c.engine, c]));
    const [agyProbe, codexProbe, ocrProbe, detProbe, gitBin, nodeBin] = await Promise.all([
      this.get('antigravity').probe(configByEngine.get('antigravity')),
      this.get('codex').probe(configByEngine.get('codex')),
      this.get('ocr').probe(configByEngine.get('ocr')),
      this.get('deterministic').probe(configByEngine.get('deterministic')),
      whichBin('git'),
      whichBin('node'),
    ]);

    const [gitVer, nodeVer] = await Promise.all([
      gitBin ? spawnManagedProcess(gitBin, ['--version'], { timeoutMs: 5000 }) : Promise.resolve(null),
      nodeBin ? spawnManagedProcess(nodeBin, ['--version'], { timeoutMs: 5000 }) : Promise.resolve(null),
    ]);

    const buildInfo = (engine: EngineType, probe: { available: boolean; binary: string | null; version: string | null }): EngineHealthInfo => {
      const adapter = this.get(engine);
      const cfg = configByEngine.get(engine) || {
        engine,
        displayName: adapter.displayName,
        defaultModel: 'default',
        defaultTimeoutSec: 150,
        maxConcurrency: 2,
        supportsStreaming: adapter.supportsStreaming,
        updatedAt: new Date().toISOString(),
      };
      return {
        engine,
        displayName: cfg.displayName || adapter.displayName,
        available: probe.available,
        binary: probe.binary,
        version: probe.version,
        supportsStreaming: adapter.supportsStreaming,
        config: cfg,
      };
    };

    const engines: EngineHealthInfo[] = [
      buildInfo('antigravity', agyProbe),
      buildInfo('codex', codexProbe),
      buildInfo('ocr', ocrProbe),
      buildInfo('deterministic', detProbe),
    ];

    const capabilityGaps: ToolchainStatus['capabilityGaps'] = [];
    if (!agyProbe.available) {
      capabilityGaps.push({
        area: 'antigravity',
        impact: 'high',
        detail: '未检测到本地 agy CLI，Antigravity 专家无法从工作台无头启动。',
        ask: '确认 agy.exe 已加入 PATH 或在引擎配置抽屉设置绝对路径。',
      });
    }
    if (!codexProbe.available) {
      capabilityGaps.push({
        area: 'codex',
        impact: 'high',
        detail: '未检测到可用 Codex 二进制，无法运行独立 OpenAI 红队与审查。',
        ask: '确认 OpenAI Codex 桌面端已安装或在引擎抽屉配置 binaryOverride。',
      });
    }
    if (!ocrProbe.available) {
      capabilityGaps.push({
        area: 'ocr',
        impact: 'medium',
        detail: '未检测到 ocr CLI，缺少第三异构模型回归视角。',
        ask: '安装 @alibaba-group/open-code-review 并配置低延迟 LLM。',
      });
    } else {
      capabilityGaps.push({
        area: 'ocr_upstream_stability',
        impact: 'low',
        detail: 'OCR 默认作为可选降级引擎（上游代理大 diff 偶发 504），不阻塞主交付链路。',
        ask: '如需全量稳定审查，可在 ocr config 更换低延迟高并发模型。',
      });
    }

    return {
      antigravity: agyProbe,
      codex: codexProbe,
      ocr: ocrProbe,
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
