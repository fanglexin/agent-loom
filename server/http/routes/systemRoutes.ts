import type { DeviceEngineConfig, EngineAdapterKind, EngineType, WorkbenchPreferences } from '../../../shared/types.js';
import { discoverInstalledSkills } from '../../domains/skillsCatalog.js';
import { ALLOWED_ENV_API_KEYS, discoverLocalTools } from '../../engines/localDiscovery.js';
import { discoverModelsForEngine } from '../../engines/modelDiscovery.js';
import { fetchAnthropicModels } from '../../engines/anthropicAdapter.js';
import { fetchOpenAiCompatibleModels } from '../../engines/openAiCompatibleAdapter.js';
import { sanitizeDeviceConfigForClient } from '../../engines/registry.js';
import { AppError } from '../../storage/repository.js';
import type { AppContext } from '../context.js';
import type { HttpRouter } from '../router.js';

const VALID_ADAPTER_KINDS: EngineAdapterKind[] = [
  'antigravity',
  'codex',
  'ocr',
  'deterministic',
  'openai-compatible',
  'anthropic',
  'claude-code',
  'gemini-cli',
  'pi-cli',
  'custom-cli',
];

function slugifyEngineId(raw: string, prefix: string): string {
  const clean = raw
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return clean || `${prefix}-${Date.now().toString(36)}`;
}

export function registerSystemRoutes(router: HttpRouter, ctx: AppContext): void {
  router.get('/api/events', ({ req, res }) => {
    ctx.sse.subscribe(req, res);
  });

  router.get('/api/toolchain', async ({ json }) => {
    const configs = ctx.repo.listDeviceEngines();
    const status = await ctx.engines.probeToolchain(configs, ctx.repo.getPrimaryEngineId());
    json(200, status);
  });

  router.put('/api/settings/primary-engine', async ({ readJson, json }) => {
    const body = await readJson();
    const engineId = String(body.engine || '').trim() as EngineType;
    if (!engineId || engineId === 'primary' || engineId === 'deterministic') {
      throw new AppError('VALIDATION_ERROR', '请选择一个有效的 AI 引擎作为主 Agent', 400);
    }
    const existing = ctx.repo.getDeviceEngine(engineId);
    if (!existing) {
      throw new AppError('NOT_FOUND', `未找到引擎：${engineId}`, 404);
    }
    if (existing.enabled === false) {
      throw new AppError('VALIDATION_ERROR', `引擎「${existing.displayName}」当前处于禁用状态，请先启用再设为主 Agent`, 400);
    }
    ctx.repo.setPrimaryEngineId(engineId);
    const status = await ctx.engines.probeToolchain(ctx.repo.listDeviceEngines(), engineId);
    json(200, { ok: true, primaryEngineId: engineId, toolchain: status });
  });

  const DEFAULT_PREFERENCES: WorkbenchPreferences = {
    defaultRepo: '',
    defaultSandbox: 'read-only',
    defaultEffort: 'high',
    defaultTimeoutSec: 300,
    defaultRequireReview: true,
    autoExpandThinking: false,
    enableToastNotifications: true,
  };

  function readWorkbenchPreferences(): WorkbenchPreferences {
    const raw = ctx.repo.getSetting('workbench_preferences');
    if (!raw) return { ...DEFAULT_PREFERENCES };
    try {
      const parsed = JSON.parse(raw) as Partial<WorkbenchPreferences>;
      return {
        defaultRepo: typeof parsed.defaultRepo === 'string' ? parsed.defaultRepo : DEFAULT_PREFERENCES.defaultRepo,
        defaultSandbox:
          parsed.defaultSandbox === 'workspace-write' || parsed.defaultSandbox === 'read-only'
            ? parsed.defaultSandbox
            : DEFAULT_PREFERENCES.defaultSandbox,
        defaultEffort:
          parsed.defaultEffort === 'low' || parsed.defaultEffort === 'medium' || parsed.defaultEffort === 'high'
            ? parsed.defaultEffort
            : DEFAULT_PREFERENCES.defaultEffort,
        defaultTimeoutSec:
          typeof parsed.defaultTimeoutSec === 'number' && parsed.defaultTimeoutSec >= 30 && parsed.defaultTimeoutSec <= 3600
            ? Math.round(parsed.defaultTimeoutSec)
            : DEFAULT_PREFERENCES.defaultTimeoutSec,
        defaultRequireReview:
          typeof parsed.defaultRequireReview === 'boolean'
            ? parsed.defaultRequireReview
            : DEFAULT_PREFERENCES.defaultRequireReview,
        autoExpandThinking:
          typeof parsed.autoExpandThinking === 'boolean'
            ? parsed.autoExpandThinking
            : DEFAULT_PREFERENCES.autoExpandThinking,
        enableToastNotifications:
          typeof parsed.enableToastNotifications === 'boolean'
            ? parsed.enableToastNotifications
            : DEFAULT_PREFERENCES.enableToastNotifications,
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : undefined,
      };
    } catch {
      return { ...DEFAULT_PREFERENCES };
    }
  }

  router.get('/api/settings/preferences', ({ json }) => {
    json(200, readWorkbenchPreferences());
  });

  router.put('/api/settings/preferences', async ({ readJson, json }) => {
    const body = (await readJson()) as Partial<WorkbenchPreferences>;
    const current = readWorkbenchPreferences();
    const next: WorkbenchPreferences = {
      defaultRepo: typeof body.defaultRepo === 'string' ? body.defaultRepo.trim() : current.defaultRepo,
      defaultSandbox:
        body.defaultSandbox === 'workspace-write' || body.defaultSandbox === 'read-only'
          ? body.defaultSandbox
          : current.defaultSandbox,
      defaultEffort:
        body.defaultEffort === 'low' || body.defaultEffort === 'medium' || body.defaultEffort === 'high'
          ? body.defaultEffort
          : current.defaultEffort,
      defaultTimeoutSec:
        typeof body.defaultTimeoutSec === 'number' && Number.isFinite(body.defaultTimeoutSec)
          ? Math.max(30, Math.min(3600, Math.round(body.defaultTimeoutSec)))
          : current.defaultTimeoutSec,
      defaultRequireReview:
        typeof body.defaultRequireReview === 'boolean' ? body.defaultRequireReview : current.defaultRequireReview,
      autoExpandThinking:
        typeof body.autoExpandThinking === 'boolean' ? body.autoExpandThinking : current.autoExpandThinking,
      enableToastNotifications:
        typeof body.enableToastNotifications === 'boolean'
          ? body.enableToastNotifications
          : current.enableToastNotifications,
      updatedAt: new Date().toISOString(),
    };
    ctx.repo.setSetting('workbench_preferences', JSON.stringify(next));
    json(200, next);
  });

  router.get('/api/storage', ({ json }) => {
    json(200, ctx.repo.getStorageInfo());
  });

  router.get('/api/skills', ({ json }) => {
    json(200, discoverInstalledSkills());
  });

  router.get('/api/engines', ({ json }) => {
    json(200, ctx.repo.listDeviceEngines().map(sanitizeDeviceConfigForClient));
  });

  // Create a new user-configured engine (API+Key or Custom CLI)
  router.post('/api/engines', async ({ readJson, json }) => {
    const body = await readJson();
    const adapterKind = (String(body.adapterKind || 'openai-compatible') as EngineAdapterKind);
    if (!VALID_ADAPTER_KINDS.includes(adapterKind)) {
      throw new AppError('VALIDATION_ERROR', `不支持的引擎适配器类型：${adapterKind}`, 400);
    }
    const displayName = String(body.displayName || '').trim();
    if (!displayName) {
      throw new AppError('VALIDATION_ERROR', '请填写引擎显示名称', 400);
    }
    let engineId = String(body.engine || '').trim();
    if (!engineId) {
      const baseSlug = slugifyEngineId(
        String(body.providerPreset || displayName),
        adapterKind === 'openai-compatible' ? 'api' : 'cli',
      );
      engineId = ctx.repo.getDeviceEngine(baseSlug) ? `${baseSlug}-${Date.now().toString(36).slice(-3)}` : baseSlug;
    } else {
      engineId = slugifyEngineId(engineId, 'agent');
    }

    if (ctx.repo.getDeviceEngine(engineId)) {
      throw new AppError('CONFLICT', `引擎 ID 已存在：${engineId}`, 409);
    }

    const baseUrl = body.baseUrl ? String(body.baseUrl).trim() : undefined;
    const apiKey = body.apiKey ? String(body.apiKey).trim() : undefined;
    const binaryOverride = body.binaryOverride ? String(body.binaryOverride).trim() : undefined;
    const customArgs = body.customArgs ? String(body.customArgs).trim() : undefined;

    if (adapterKind === 'openai-compatible' && !baseUrl) {
      throw new AppError('VALIDATION_ERROR', 'API 模式必须填写 Base URL', 400);
    }
    if (adapterKind === 'custom-cli' && !binaryOverride) {
      throw new AppError('VALIDATION_ERROR', '自定义 CLI 模式必须填写可执行文件路径或命令名', 400);
    }

    const created = ctx.repo.upsertDeviceEngine({
      engine: engineId,
      displayName,
      adapterKind,
      providerPreset: body.providerPreset ? String(body.providerPreset).trim() : undefined,
      baseUrl,
      apiKey,
      binaryOverride,
      customArgs,
      availableModels: Array.isArray(body.availableModels)
        ? body.availableModels.map(String).filter(Boolean)
        : [],
      enabledModels: Array.isArray(body.enabledModels)
        ? body.enabledModels.map(String).filter(Boolean)
        : [],
      defaultModel: String(body.defaultModel || 'default').trim() || 'default',
      defaultTimeoutSec: Math.max(15, Number(body.defaultTimeoutSec) || 180),
      maxConcurrency: Math.max(1, Math.min(8, Number(body.maxConcurrency) || 2)),
      supportsStreaming: adapterKind !== 'ocr' && adapterKind !== 'deterministic',
      enabled: body.enabled !== false,
      source:
        (body.source as DeviceEngineConfig['source']) ||
        (adapterKind === 'openai-compatible' || adapterKind === 'anthropic' ? 'api' : 'custom'),
      notes: body.notes ? String(body.notes) : undefined,
      updatedAt: new Date().toISOString(),
    });
    // Auto-promote to Primary Agent if requested or if no valid primary engine is configured yet
    const currentPrimary = ctx.repo.getPrimaryEngineId();
    const currentPrimaryCfg = currentPrimary ? ctx.repo.getDeviceEngine(currentPrimary) : undefined;
    if (
      created.enabled !== false &&
      created.engine !== 'deterministic' &&
      (Boolean(body.setAsPrimary) || !currentPrimaryCfg || currentPrimaryCfg.enabled === false)
    ) {
      ctx.repo.setPrimaryEngineId(created.engine);
    }
    json(201, sanitizeDeviceConfigForClient(created));
  });

  router.patch('/api/engines/:engine', async ({ params, readJson, json }) => {
    const eng = decodeURIComponent(params.engine) as EngineType;
    const existing = ctx.repo.getDeviceEngine(eng);
    if (!existing) {
      throw new AppError('NOT_FOUND', `未找到设备引擎配置：${eng}`, 404);
    }
    const body = await readJson();
    const updated = ctx.repo.upsertDeviceEngine({
      ...existing,
      displayName: body.displayName ? String(body.displayName).trim() : existing.displayName,
      adapterKind:
        body.adapterKind && VALID_ADAPTER_KINDS.includes(body.adapterKind as EngineAdapterKind)
          ? (body.adapterKind as EngineAdapterKind)
          : existing.adapterKind,
      providerPreset:
        body.providerPreset !== undefined ? String(body.providerPreset).trim() || undefined : existing.providerPreset,
      binaryOverride:
        body.binaryOverride !== undefined ? String(body.binaryOverride).trim() || undefined : existing.binaryOverride,
      baseUrl: body.baseUrl !== undefined ? String(body.baseUrl).trim() || undefined : existing.baseUrl,
      apiKey:
        body.apiKey !== undefined && String(body.apiKey).trim() !== ''
          ? String(body.apiKey).trim()
          : existing.apiKey,
      customArgs:
        body.customArgs !== undefined ? String(body.customArgs).trim() || undefined : existing.customArgs,
      availableModels: Array.isArray(body.availableModels)
        ? body.availableModels.map(String).filter(Boolean)
        : existing.availableModels,
      enabledModels: Array.isArray(body.enabledModels)
        ? body.enabledModels.map(String).filter(Boolean)
        : existing.enabledModels,
      defaultModel: body.defaultModel ? String(body.defaultModel).trim() : existing.defaultModel,
      defaultTimeoutSec:
        body.defaultTimeoutSec !== undefined
          ? Math.max(15, Number(body.defaultTimeoutSec) || existing.defaultTimeoutSec)
          : existing.defaultTimeoutSec,
      maxConcurrency:
        body.maxConcurrency !== undefined
          ? Math.max(1, Math.min(8, Number(body.maxConcurrency) || existing.maxConcurrency))
          : existing.maxConcurrency,
      enabled: body.enabled !== undefined ? Boolean(body.enabled) : existing.enabled,
      notes: body.notes !== undefined ? String(body.notes) : existing.notes,
    });
    json(200, sanitizeDeviceConfigForClient(updated));
  });

  router.delete('/api/engines/:engine', ({ params, json }) => {
    const eng = decodeURIComponent(params.engine) as EngineType;
    const deleted = ctx.repo.deleteDeviceEngine(eng);
    if (!deleted) {
      throw new AppError('NOT_FOUND', `未找到引擎：${eng}`, 404);
    }
    json(200, { ok: true, engine: eng });
  });

  // Real smoke test for an unsaved draft config (before saving)
  router.post('/api/engines/test-config', async ({ readJson, json }) => {
    const body = await readJson();
    const adapterKind = String(body.adapterKind || 'openai-compatible') as EngineAdapterKind;
    if (!VALID_ADAPTER_KINDS.includes(adapterKind)) {
      throw new AppError('VALIDATION_ERROR', `不支持的引擎适配器类型：${adapterKind}`, 400);
    }
    const existing = body.engine ? ctx.repo.getDeviceEngine(String(body.engine)) : undefined;
    const draftCfg: DeviceEngineConfig = {
      engine: String(body.engine || existing?.engine || 'draft-test'),
      displayName: String(body.displayName || existing?.displayName || '测试引擎'),
      adapterKind,
      providerPreset: body.providerPreset ? String(body.providerPreset) : existing?.providerPreset,
      baseUrl: body.baseUrl !== undefined ? String(body.baseUrl).trim() || undefined : existing?.baseUrl,
      apiKey:
        body.apiKey !== undefined && String(body.apiKey).trim() !== ''
          ? String(body.apiKey).trim()
          : existing?.apiKey,
      binaryOverride:
        body.binaryOverride !== undefined
          ? String(body.binaryOverride).trim() || undefined
          : existing?.binaryOverride,
      customArgs:
        body.customArgs !== undefined ? String(body.customArgs).trim() || undefined : existing?.customArgs,
      defaultModel: String(body.defaultModel || existing?.defaultModel || 'default').trim() || 'default',
      defaultTimeoutSec: Math.max(15, Number(body.defaultTimeoutSec) || 30),
      maxConcurrency: 1,
      supportsStreaming: adapterKind !== 'ocr' && adapterKind !== 'deterministic',
      enabled: true,
      source: existing?.source || (adapterKind === 'openai-compatible' ? 'api' : 'custom'),
      updatedAt: new Date().toISOString(),
    };
    const result = await ctx.engines.testEngineConfig(draftCfg);
    json(200, result);
  });

  // Real smoke test for any configured engine
  router.post('/api/engines/:engine/test', async ({ params, json }) => {
    const eng = decodeURIComponent(params.engine) as EngineType;
    const cfg = ctx.repo.getDeviceEngine(eng);
    if (!cfg) {
      throw new AppError('NOT_FOUND', `未找到引擎：${eng}`, 404);
    }
    const result = await ctx.engines.testEngine(eng, cfg);
    json(200, result);
  });

  // Fetch remote OpenAI-compatible model list (/v1/models)
  router.post('/api/engines/:engine/refresh-models', async ({ params, json }) => {
    const engineId = params.engine as EngineType;
    const existing = ctx.repo.getDeviceEngine(engineId);
    if (!existing) {
      throw new AppError('NOT_FOUND', `未找到引擎：${engineId}`, 404);
    }
    const adapterKind: EngineAdapterKind =
      existing.adapterKind ||
      (['antigravity', 'codex', 'ocr', 'deterministic', 'claude-code', 'gemini-cli', 'pi-cli', 'custom-cli'].includes(
        existing.engine,
      )
        ? (existing.engine as EngineAdapterKind)
        : 'openai-compatible');
    const models = await discoverModelsForEngine(adapterKind, existing, { forceRefresh: true });
    if (models.length > 0) {
      ctx.repo.upsertDeviceEngine({
        ...existing,
        availableModels: models,
        updatedAt: new Date().toISOString(),
      });
    }
    json(200, { ok: true, engine: engineId, models });
  });

  router.post('/api/engines/fetch-models', async ({ readJson, json }) => {
    const body = await readJson();
    const engineId = body.engine ? String(body.engine) : '';
    const existing = engineId ? ctx.repo.getDeviceEngine(engineId) : undefined;
    const baseUrl = String(body.baseUrl || existing?.baseUrl || '').trim();
    const apiKey = String(body.apiKey || existing?.apiKey || '').trim() || undefined;
    const adapterKind = String(body.adapterKind || existing?.adapterKind || 'openai-compatible') as EngineAdapterKind;
    if (!baseUrl) {
      throw new AppError('VALIDATION_ERROR', '请先填写 Base URL 再拉取模型列表', 400);
    }
    try {
      const models =
        adapterKind === 'anthropic'
          ? await fetchAnthropicModels(baseUrl, apiKey, 10_000)
          : await fetchOpenAiCompatibleModels(baseUrl, apiKey, 10_000);
      json(200, { ok: true, models });
    } catch (err) {
      json(200, { ok: false, models: [], error: (err as Error).message });
    }
  });

  // Local Discovery: scan installed Coding Agent CLIs and local LLM runtimes (Ollama / LM Studio)
  router.get('/api/discovery/local', async ({ json }) => {
    const configured = ctx.repo.listDeviceEngines();
    const items = await discoverLocalTools(configured);
    json(200, { items, scannedAt: new Date().toISOString() });
  });

  // One-click onboard a discovered local CLI or local HTTP service
  router.post('/api/discovery/local/onboard', async ({ readJson, json }) => {
    const body = await readJson();
    const engineId = String(body.engineId || '').trim();
    const adapterKind = String(body.adapterKind || '').trim() as EngineAdapterKind;
    const displayName = String(body.displayName || engineId).trim();
    if (!engineId || !VALID_ADAPTER_KINDS.includes(adapterKind)) {
      throw new AppError('VALIDATION_ERROR', '缺少有效的 engineId 或 adapterKind', 400);
    }
    const existing = ctx.repo.getDeviceEngine(engineId);
    const detectedModels = Array.isArray(body.detectedModels)
      ? body.detectedModels.map(String).filter(Boolean)
      : existing?.availableModels || [];
    const defaultModel =
      String(body.defaultModel || '').trim() ||
      (detectedModels.length > 0 ? detectedModels[0] : existing?.defaultModel || 'default');

    const envKeyName = body.envKeyName ? String(body.envKeyName).trim() : '';
    const resolvedEnvApiKey =
      envKeyName && ALLOWED_ENV_API_KEYS.has(envKeyName)
        ? process.env[envKeyName]?.trim() || undefined
        : undefined;

    const saved = ctx.repo.upsertDeviceEngine({
      engine: engineId,
      displayName,
      adapterKind,
      providerPreset: body.providerPreset ? String(body.providerPreset) : existing?.providerPreset,
      binaryOverride: body.binary ? String(body.binary) : existing?.binaryOverride,
      baseUrl: body.baseUrl ? String(body.baseUrl) : existing?.baseUrl,
      apiKey: resolvedEnvApiKey || existing?.apiKey,
      customArgs: body.customArgs ? String(body.customArgs) : existing?.customArgs,
      availableModels: detectedModels,
      defaultModel,
      defaultTimeoutSec: existing?.defaultTimeoutSec || 240,
      maxConcurrency: existing?.maxConcurrency || 2,
      supportsStreaming: adapterKind !== 'ocr' && adapterKind !== 'deterministic',
      enabled: true,
      source: 'discovered',
      notes: body.notes ? String(body.notes) : existing?.notes || '通过本机自动探索一键接入',
      updatedAt: new Date().toISOString(),
    });
    const currentPrimary = ctx.repo.getPrimaryEngineId();
    const currentPrimaryCfg = currentPrimary ? ctx.repo.getDeviceEngine(currentPrimary) : undefined;
    if (
      saved.enabled !== false &&
      saved.engine !== 'deterministic' &&
      (Boolean(body.setAsPrimary) || !currentPrimaryCfg || currentPrimaryCfg.enabled === false)
    ) {
      ctx.repo.setPrimaryEngineId(saved.engine);
    }
    json(200, sanitizeDeviceConfigForClient(saved));
  });
}
