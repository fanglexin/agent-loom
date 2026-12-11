import { AutoComplete, Button, Select, Tag } from 'ant-design-vue';
import { computed, defineComponent, onMounted, reactive, ref } from 'vue';
import { getEngineModelOptions } from '../../shared/modelPresets';
import type { EngineHealthInfo, EngineTestResult, LocalDiscoveryItem } from '../../shared/types';
import { systemApi } from '../api/systemApi';
import { useGuildStore } from '../composables/useGuildStore';
import { confirmAction } from '../utils/confirm';

interface ApiPreset {
  id: string;
  label: string;
  baseUrl: string;
  defaultModel: string;
  needsKey: boolean;
  hint: string;
}

const API_PRESETS: ApiPreset[] = [
  {
    id: 'deepseek',
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-reasoner',
    needsKey: true,
    hint: '支持 deepseek-reasoner（原生流式思考链）与 deepseek-chat',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o',
    needsKey: true,
    hint: '标准 OpenAI 官方接口，支持 gpt-4o / o3-mini 等',
  },
  {
    id: 'siliconflow',
    label: '硅基流动',
    baseUrl: 'https://api.siliconflow.cn/v1',
    defaultModel: 'deepseek-ai/DeepSeek-R1',
    needsKey: true,
    hint: '国内低延迟聚合平台，支持 DeepSeek-R1 / Qwen 等模型',
  },
  {
    id: 'qwen',
    label: '通义千问 (DashScope)',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen-plus',
    needsKey: true,
    hint: '阿里云百炼 OpenAI 兼容端点',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'anthropic/claude-3.7-sonnet',
    needsKey: true,
    hint: '一站式路由 Claude / Gemini / GPT / DeepSeek',
  },
  {
    id: 'ollama',
    label: 'Ollama 本地',
    baseUrl: 'http://127.0.0.1:11434/v1',
    defaultModel: 'qwen2.5-coder:7b',
    needsKey: false,
    hint: '本机 Ollama OpenAI 兼容接口，无需 API Key',
  },
  {
    id: 'custom',
    label: '自定义兼容接口',
    baseUrl: '',
    defaultModel: '',
    needsKey: true,
    hint: '任意兼容 OpenAI /v1/chat/completions 协议的企业网关或自建服务',
  },
];

function sourceLabel(src: EngineHealthInfo['source']): string {
  if (src === 'api') return 'API + Key';
  if (src === 'discovered') return '本地探索';
  if (src === 'custom') return '自定义 CLI';
  return '内置 CLI';
}

export const AgentHubView = defineComponent({
  name: 'AgentHubView',
  setup() {
    const store = useGuildStore();
    const scanning = ref(false);
    const testingMap = reactive<Record<string, boolean>>({});
    const testResults = reactive<Record<string, EngineTestResult>>({});
    const draftTesting = ref(false);
    const draftTestResult = ref<EngineTestResult | null>(null);
    const cliDraftTesting = ref(false);
    const cliDraftTestResult = ref<EngineTestResult | null>(null);
    const settingPrimaryId = ref('');
    const onboardingId = ref('');
    const selectedOllamaModel = reactive<Record<string, string>>({});

    // Add / Edit API Modal
    const apiModalOpen = ref(false);
    const editingEngineId = ref<string>('');
    const fetchingModels = ref(false);
    const savingApi = ref(false);
    const showKeyPlain = ref(false);
    const apiForm = reactive({
      preset: 'deepseek',
      displayName: 'DeepSeek API',
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: '',
      defaultModel: 'deepseek-reasoner',
      defaultTimeoutSec: 180,
      maxConcurrency: 3,
      availableModels: [] as string[],
      notes: '',
    });

    // Add Custom CLI Modal
    const cliModalOpen = ref(false);
    const savingCli = ref(false);
    const cliForm = reactive({
      displayName: '',
      binaryOverride: '',
      customArgs: '',
      defaultModel: 'default',
      defaultTimeoutSec: 240,
      notes: '',
    });

    // Inline model selector draft & saving state per engine card
    const savingModelId = ref<string>('');
    const refreshingModelsId = ref<string>('');
    const expandedModelsId = ref<Record<string, boolean>>({});

    async function commitCardModel(eng: EngineHealthInfo, nextModelRaw: string) {
      const nextModel = (nextModelRaw || '').trim() || 'default';
      if (nextModel === (eng.config.defaultModel || 'default')) return;
      savingModelId.value = eng.engine;
      try {
        await systemApi.updateDeviceEngine(eng.engine, {
          ...eng.config,
          defaultModel: nextModel,
        });
        await store.refreshToolchain();
        store.showToast(`已将「${eng.displayName}」默认模型切换为 ${nextModel}`);
      } catch (err) {
        store.showToast(`切换模型失败：${(err as Error).message}`);
      } finally {
        savingModelId.value = '';
      }
    }

    async function refreshEngineModelList(eng: EngineHealthInfo) {
      refreshingModelsId.value = eng.engine;
      try {
        const res = await systemApi.refreshEngineModels(eng.engine);
        await store.refreshToolchain();
        store.showToast(
          res.models.length > 0
            ? `已刷新「${eng.displayName}」模型列表（共 ${res.models.length} 个）`
            : `「${eng.displayName}」未探测到额外动态模型，已展示默认预设列表`,
        );
      } catch (err) {
        store.showToast(`刷新模型列表失败：${(err as Error).message}`);
      } finally {
        refreshingModelsId.value = '';
      }
    }

    // Inline binary override edit for local CLIs
    const editingLocalId = ref('');
    const localEditDraft = reactive({
      binaryOverride: '',
      defaultModel: 'default',
      defaultTimeoutSec: 240,
    });

    onMounted(() => {
      void runLocalScan(true);
    });

    async function runLocalScan(silent = false) {
      scanning.value = true;
      try {
        await Promise.all([store.refreshLocalDiscovery(), store.refreshToolchain()]);
        for (const item of store.localDiscovery.value) {
          if (item.detectedModels?.length && !selectedOllamaModel[item.id]) {
            selectedOllamaModel[item.id] = item.detectedModels[0];
          }
        }
        if (!silent) {
          const readyCount = store.localDiscovery.value.filter((i) => i.status === 'ready').length;
          store.showToast(`本机扫描完成：发现 ${readyCount} 个就绪工具`);
        }
      } catch (err) {
        if (!silent) store.showToast(`扫描失败：${(err as Error).message}`);
      } finally {
        scanning.value = false;
      }
    }

    function openAddApiModal(presetId = 'deepseek') {
      editingEngineId.value = '';
      showKeyPlain.value = false;
      draftTestResult.value = null;
      applyApiPreset(presetId);
      apiModalOpen.value = true;
    }

    function openEditApiModal(eng: EngineHealthInfo) {
      editingEngineId.value = eng.engine;
      showKeyPlain.value = false;
      draftTestResult.value = null;
      apiForm.preset = eng.config.providerPreset || 'custom';
      apiForm.displayName = eng.displayName;
      apiForm.baseUrl = eng.config.baseUrl || '';
      apiForm.apiKey = '';
      apiForm.defaultModel = eng.config.defaultModel || '';
      apiForm.defaultTimeoutSec = eng.config.defaultTimeoutSec || 180;
      apiForm.maxConcurrency = eng.config.maxConcurrency || 3;
      apiForm.availableModels = [...(eng.config.availableModels || [])];
      apiForm.notes = eng.config.notes || '';
      apiModalOpen.value = true;
    }

    function applyApiPreset(presetId: string) {
      const p = API_PRESETS.find((x) => x.id === presetId) || API_PRESETS[API_PRESETS.length - 1];
      apiForm.preset = p.id;
      if (!editingEngineId.value) {
        apiForm.displayName = p.id === 'custom' ? '自定义 OpenAI 兼容 API' : `${p.label} API`;
      }
      apiForm.baseUrl = p.baseUrl;
      apiForm.defaultModel = p.defaultModel;
      apiForm.availableModels = [];
    }

    async function handleFetchModels() {
      if (!apiForm.baseUrl.trim()) {
        store.showToast('请先填写 Base URL');
        return;
      }
      fetchingModels.value = true;
      try {
        const res = await systemApi.fetchOpenAiModels({
          baseUrl: apiForm.baseUrl.trim(),
          apiKey: apiForm.apiKey.trim() || undefined,
          engine: editingEngineId.value || undefined,
        });
        if (res.ok && res.models.length > 0) {
          apiForm.availableModels = res.models;
          if (!apiForm.defaultModel.trim()) apiForm.defaultModel = res.models[0];
          store.showToast(`成功拉取 ${res.models.length} 个可用模型`);
        } else {
          store.showToast(res.error ? `拉取失败：${res.error}` : '接口未返回模型列表，可手动输入模型名');
        }
      } catch (err) {
        store.showToast(`拉取模型异常：${(err as Error).message}`);
      } finally {
        fetchingModels.value = false;
      }
    }

    async function saveApiEngine() {
      if (!apiForm.displayName.trim() || !apiForm.baseUrl.trim()) {
        store.showToast('请填写名称与 Base URL');
        return;
      }
      savingApi.value = true;
      try {
        if (editingEngineId.value) {
          await systemApi.updateDeviceEngine(editingEngineId.value, {
            displayName: apiForm.displayName.trim(),
            adapterKind: 'openai-compatible',
            providerPreset: apiForm.preset,
            baseUrl: apiForm.baseUrl.trim(),
            apiKey: apiForm.apiKey.trim() || undefined,
            defaultModel: apiForm.defaultModel.trim() || 'gpt-4o-mini',
            defaultTimeoutSec: Number(apiForm.defaultTimeoutSec) || 180,
            maxConcurrency: Number(apiForm.maxConcurrency) || 3,
            availableModels: apiForm.availableModels,
            notes: apiForm.notes.trim() || undefined,
          });
          store.showToast(`已更新「${apiForm.displayName}」配置`);
        } else {
          await systemApi.createDeviceEngine({
            displayName: apiForm.displayName.trim(),
            adapterKind: 'openai-compatible',
            providerPreset: apiForm.preset,
            baseUrl: apiForm.baseUrl.trim(),
            apiKey: apiForm.apiKey.trim() || undefined,
            defaultModel: apiForm.defaultModel.trim() || 'gpt-4o-mini',
            defaultTimeoutSec: Number(apiForm.defaultTimeoutSec) || 180,
            maxConcurrency: Number(apiForm.maxConcurrency) || 3,
            availableModels: apiForm.availableModels,
            notes: apiForm.notes.trim() || undefined,
          });
          store.showToast(`已接入 API 引擎「${apiForm.displayName}」，现在可在任意角色中切换使用`);
        }
        apiModalOpen.value = false;
        await Promise.all([store.refreshToolchain(), store.refreshLocalDiscovery()]);
      } catch (err) {
        store.showToast(`保存失败：${(err as Error).message}`);
      } finally {
        savingApi.value = false;
      }
    }

    async function saveCustomCli() {
      if (!cliForm.displayName.trim() || !cliForm.binaryOverride.trim()) {
        store.showToast('请填写显示名称与可执行文件路径/命令名');
        return;
      }
      savingCli.value = true;
      try {
        await systemApi.createDeviceEngine({
          displayName: cliForm.displayName.trim(),
          adapterKind: 'custom-cli',
          binaryOverride: cliForm.binaryOverride.trim(),
          customArgs: cliForm.customArgs.trim() || undefined,
          defaultModel: cliForm.defaultModel.trim() || 'default',
          defaultTimeoutSec: Number(cliForm.defaultTimeoutSec) || 240,
          notes: cliForm.notes.trim() || undefined,
        });
        cliModalOpen.value = false;
        cliForm.displayName = '';
        cliForm.binaryOverride = '';
        cliForm.customArgs = '';
        cliForm.notes = '';
        await store.refreshToolchain();
        store.showToast('已添加自定义本机 CLI 引擎');
      } catch (err) {
        store.showToast(`添加失败：${(err as Error).message}`);
      } finally {
        savingCli.value = false;
      }
    }

    async function testConnectivity(eng: EngineHealthInfo) {
      testingMap[eng.engine] = true;
      try {
        const res = await systemApi.testDeviceEngine(eng.engine);
        testResults[eng.engine] = res;
        if (res.ok) {
          store.showToast(
            `✅ 「${eng.displayName}」连通成功（耗时 ${(res.latencyMs / 1000).toFixed(1)}s${res.firstTokenMs ? `，首字 ${res.firstTokenMs}ms` : ''}）`,
          );
        } else {
          store.showToast(`❌ 「${eng.displayName}」测试失败：${res.error || '未知错误'}`, 4800);
        }
      } catch (err) {
        testResults[eng.engine] = {
          ok: false,
          engine: eng.engine,
          latencyMs: 0,
          error: (err as Error).message,
        };
        store.showToast(`测试异常：${(err as Error).message}`);
      } finally {
        testingMap[eng.engine] = false;
      }
    }

    async function onboardDiscovered(item: LocalDiscoveryItem) {
      onboardingId.value = item.id;
      try {
        const chosenModel = selectedOllamaModel[item.id] || item.detectedModels?.[0];
        await systemApi.onboardLocalTool(item, chosenModel);
        await Promise.all([store.refreshToolchain(), store.refreshLocalDiscovery()]);
        store.showToast(`✅ 已一键接入「${item.displayName}」，现在可在任意专家角色中自由选用`);
      } catch (err) {
        store.showToast(`接入失败：${(err as Error).message}`);
      } finally {
        onboardingId.value = '';
      }
    }

    function openInlineLocalEdit(eng: EngineHealthInfo) {
      editingLocalId.value = eng.engine;
      localEditDraft.binaryOverride = eng.config.binaryOverride || '';
      localEditDraft.defaultModel = eng.config.defaultModel || 'default';
      localEditDraft.defaultTimeoutSec = eng.config.defaultTimeoutSec || 240;
    }

    async function saveInlineLocalEdit(eng: EngineHealthInfo) {
      try {
        await systemApi.updateDeviceEngine(eng.engine, {
          binaryOverride: localEditDraft.binaryOverride.trim() || undefined,
          defaultModel: localEditDraft.defaultModel.trim() || 'default',
          defaultTimeoutSec: Number(localEditDraft.defaultTimeoutSec) || 240,
        });
        editingLocalId.value = '';
        await store.refreshToolchain();
        store.showToast(`已更新「${eng.displayName}」参数`);
      } catch (err) {
        store.showToast(`保存失败：${(err as Error).message}`);
      }
    }

    async function removeEngine(eng: EngineHealthInfo) {
      const boundCount = store.specialists.value.filter((s) => s.engine === eng.engine).length;
      const msg =
        boundCount > 0
          ? `确定删除引擎「${eng.displayName}」？当前有 ${boundCount} 位专家挂载在此引擎上，删除后请在角色库中为它们切换其他引擎。`
          : `确定删除引擎「${eng.displayName}」？`;
      const ok = await confirmAction({
        title: `确认删除引擎「${eng.displayName}」吗？`,
        content: msg,
        okText: '确认删除',
      });
      if (!ok) return;
      try {
        await systemApi.deleteDeviceEngine(eng.engine);
        await Promise.all([store.refreshToolchain(), store.refreshLocalDiscovery()]);
        store.showToast(`已移除引擎「${eng.displayName}」`);
      } catch (err) {
        store.showToast(`删除失败：${(err as Error).message}`);
      }
    }

    async function copyCmd(cmd: string) {
      try {
        await navigator.clipboard.writeText(cmd);
        store.showToast(`已复制命令：${cmd}`);
      } catch {
        store.showToast(`请在终端执行：${cmd}`);
      }
    }

    async function handleSetPrimary(eng: EngineHealthInfo) {
      settingPrimaryId.value = eng.engine;
      try {
        await store.setPrimaryEngine(eng.engine);
      } catch (err) {
        store.showToast(`设置主 Agent 失败：${(err as Error).message}`);
      } finally {
        settingPrimaryId.value = '';
      }
    }

    async function testApiDraftConnectivity() {
      if (!apiForm.baseUrl.trim()) {
        store.showToast('请先填写 Base URL 再测试连通性');
        return;
      }
      draftTesting.value = true;
      draftTestResult.value = null;
      try {
        draftTestResult.value = await systemApi.testEngineConfig({
          engine: editingEngineId.value || undefined,
          displayName: apiForm.displayName.trim() || 'API 测试',
          adapterKind: 'openai-compatible',
          providerPreset: apiForm.preset,
          baseUrl: apiForm.baseUrl.trim(),
          apiKey: apiForm.apiKey.trim() || undefined,
          defaultModel: apiForm.defaultModel.trim() || 'default',
          defaultTimeoutSec: 25,
        });
      } catch (err) {
        draftTestResult.value = {
          ok: false,
          engine: editingEngineId.value || 'draft',
          latencyMs: 0,
          error: (err as Error).message,
        };
      } finally {
        draftTesting.value = false;
      }
    }

    async function testCliDraftConnectivity() {
      if (!cliForm.binaryOverride.trim()) {
        store.showToast('请先填写可执行文件路径或命令名再测试连通性');
        return;
      }
      cliDraftTesting.value = true;
      cliDraftTestResult.value = null;
      try {
        cliDraftTestResult.value = await systemApi.testEngineConfig({
          displayName: cliForm.displayName.trim() || '自定义 CLI 测试',
          adapterKind: 'custom-cli',
          binaryOverride: cliForm.binaryOverride.trim(),
          customArgs: cliForm.customArgs.trim() || undefined,
          defaultModel: cliForm.defaultModel.trim() || 'default',
          defaultTimeoutSec: 25,
        });
      } catch (err) {
        cliDraftTestResult.value = {
          ok: false,
          engine: 'custom-cli-draft',
          latencyMs: 0,
          error: (err as Error).message,
        };
      } finally {
        cliDraftTesting.value = false;
      }
    }

    const readyDiscovery = computed(() =>
      store.localDiscovery.value.filter((i) => i.status === 'ready'),
    );
    const needsAuthDiscovery = computed(() =>
      store.localDiscovery.value.filter((i) => i.status === 'needs_auth'),
    );
    const notInstalledDiscovery = computed(() =>
      store.localDiscovery.value.filter((i) => i.status === 'not_installed'),
    );

    return () => {
      const allEngines = store.toolchain.value?.engines || [];
      const aiEngines = allEngines.filter((e) => e.engine !== 'deterministic');
      const storage = store.storageInfo.value;
      const activePreset = API_PRESETS.find((p) => p.id === apiForm.preset);

      return (
        <div class="agent-hub-page">
          {/* Page Header */}
          <div class="agent-hub-header">
            <div>
              <h2 class="agent-hub-title">Agent 接入与本地探索</h2>
              <div class="agent-hub-sub">
                支持配置任意 API + Key（OpenAI 兼容 / DeepSeek / Ollama），或一键扫描接入本机已安装的 Coding Agent CLI；接入后可在任意专家角色中随时切换
              </div>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
              <button class="btn btn-primary" onClick={() => openAddApiModal('deepseek')}>
                + 添加 API + Key
              </button>
              <button
                class="btn"
                onClick={() => {
                  cliDraftTestResult.value = null;
                  cliModalOpen.value = true;
                }}
              >
                + 自定义 CLI
              </button>
              <button class="btn" disabled={scanning.value} onClick={() => runLocalScan(false)}>
                {scanning.value ? '扫描中…' : '🔍 扫描本机工具'}
              </button>
            </div>
          </div>

          {/* Primary Agent Banner */}
          <div
            class="agent-hub-section"
            style="padding:12px 16px;border:1px solid var(--border);border-radius:10px;background:var(--bg-card);display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;"
          >
            <div style="display:flex;align-items:center;gap:10px;min-width:0;">
              <span class="pill pill-hired">★ 全局主 Agent</span>
              {store.primaryEngine.value ? (
                <div style="font-size:13px;">
                  <strong>{store.primaryEngine.value.displayName}</strong>
                  <span style="color:var(--text-muted);margin-left:8px;">
                    模型：<code>{store.primaryEngine.value.config.defaultModel || 'default'}</code>
                    {' · '}
                    {store.primaryEngine.value.capabilities?.workspaceWrite ? '本地读写 CLI' : '纯推理 API'}
                    {store.toolchain.value?.primaryEngineFallback ? '（自动兜底选中，可随时下方切换）' : ''}
                  </span>
                </div>
              ) : (
                <div style="font-size:13px;color:var(--danger);">
                  尚未配置可用主 Agent，请点击右上角「+ 添加 API + Key」或扫描接入本机 CLI（DeepSeek / Codex / AGY / Ollama 等来源不限）
                </div>
              )}
            </div>
            <span style="font-size:11.5px;color:var(--text-muted);">
              主 Agent 负责一句话建流程/建角色与全局调度；所有「跟随主 Agent」的角色会随切换自动生效
            </span>
          </div>

          {/* Section 1: Connected Engines */}
          <section class="agent-hub-section">
            <div class="agent-hub-section-head">
              <div style="display:flex;align-items:center;gap:8px;">
                <span class="section-label" style="margin:0;">已接入的 Agent 引擎</span>
                <span class={`pill ${store.readyEngineCount.value > 0 ? 'pill-hired' : 'pill-probation'} tabular`}>
                  {store.readyEngineCount.value} / {aiEngines.length} 就绪
                </span>
              </div>
              <span style="font-size:11.5px;color:var(--text-muted);">
                所有已接入引擎均可在「专家角色库」和「面试台」中自由切换
              </span>
            </div>

            <div class="agent-card-grid">
              {aiEngines.map((eng) => {
                const explicitBoundCount = store.specialists.value.filter((s) => s.engine === eng.engine).length;
                const followPrimaryCount = eng.isPrimary
                  ? store.specialists.value.filter((s) => !s.engine || s.engine === 'primary').length
                  : 0;
                const tr = testResults[eng.engine];
                const isApi = eng.adapterKind === 'openai-compatible';
                const isEditingInline = editingLocalId.value === eng.engine;

                return (
                  <div
                    key={eng.engine}
                    class={`agent-engine-card ${eng.available ? 'is-ready' : 'is-unready'}`}
                    style={eng.isPrimary ? 'border-color:var(--accent);box-shadow:0 0 0 1px var(--accent-soft);' : undefined}
                  >
                    <div class="agent-card-top">
                      <div style="display:flex;align-items:center;gap:6px;min-width:0;flex-wrap:wrap;">
                        <span class={`tool-dot ${eng.available ? 'ok' : 'warn'}`} />
                        <strong class="agent-card-name">{eng.displayName}</strong>
                        {eng.isPrimary && <span class="pill pill-hired">★ 主 Agent</span>}
                        <span class="engine-tag">{sourceLabel(eng.source)}</span>
                        <span class="engine-tag">
                          {eng.capabilities?.workspaceWrite ? '本地读写' : '纯推理API'}
                        </span>
                      </div>
                      <span class={`pill ${eng.available ? 'pill-hired' : 'pill-probation'}`}>
                        {eng.available ? '就绪' : '未就绪'}
                      </span>
                    </div>

                    {(() => {
                      const modelOptions = getEngineModelOptions(eng);
                      const currentModel = eng.config.defaultModel || 'default';
                      const isExpanded = Boolean(expandedModelsId.value[eng.engine]);
                      return (
                        <div class="agent-card-meta">
                          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                            <div>
                              <span class="meta-k">ID：</span>
                              <code>{eng.engine}</code>
                            </div>
                            <div style="display:flex;align-items:center;gap:5px;flex:1;min-width:210px;">
                              <span class="meta-k" style="white-space:nowrap;">模型：</span>
                              <Select
                                size="small"
                                showSearch
                                dropdownMatchSelectWidth={false}
                                style="flex:1;min-width:160px;max-width:260px;"
                                value={currentModel}
                                options={modelOptions}
                                loading={savingModelId.value === eng.engine}
                                disabled={savingModelId.value === eng.engine}
                                onUpdate:value={(v: unknown) => {
                                  void commitCardModel(eng, String(v ?? 'default'));
                                }}
                              />
                              <Button
                                size="small"
                                loading={refreshingModelsId.value === eng.engine}
                                title="从本地 CLI / API 实时刷新该 Agent 的全部可用模型"
                                onClick={() => refreshEngineModelList(eng)}
                              >
                                ↻
                              </Button>
                            </div>
                          </div>

                          {/* Expandable All-Models Chip Strip for 1-click switching */}
                          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:4px;">
                            <Button
                              type="link"
                              size="small"
                              style="padding:0;height:18px;font-size:11.5px;"
                              onClick={() =>
                                (expandedModelsId.value[eng.engine] = !isExpanded)
                              }
                            >
                              {isExpanded
                                ? `收起全部模型 (${modelOptions.length}) ▴`
                                : `查看全部 ${modelOptions.length} 个模型（点击可切换）▾`}
                            </Button>
                          </div>
                          {isExpanded && (
                            <div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:4px;padding:6px 8px;border-radius:6px;background:var(--bg-canvas);border:1px solid var(--border-hairline);max-height:130px;overflow-y:auto;">
                              {modelOptions.map((opt) => {
                                const active = opt.value === currentModel;
                                return (
                                  <Tag
                                    key={opt.value}
                                    color={active ? 'processing' : 'default'}
                                    style="margin:0;cursor:pointer;font-size:11px;line-height:18px;"
                                    onClick={() => commitCardModel(eng, opt.value)}
                                  >
                                    {active ? '✓ ' : ''}
                                    {opt.value}
                                  </Tag>
                                );
                              })}
                            </div>
                          )}

                          <div class="agent-card-path" title={eng.binary || eng.config.baseUrl || ''}>
                            {isApi
                              ? `Endpoint：${eng.config.baseUrl || '未配置'}${eng.config.apiKeyMasked ? ` · Key: ${eng.config.apiKeyMasked}` : ''}`
                              : `路径：${eng.binary || eng.config.binaryOverride || '未检测到本机路径'}`}
                          </div>
                        </div>
                      );
                    })()}

                    {tr && (
                      <div class={`test-result-strip ${tr.ok ? 'ok' : 'err'}`}>
                        {tr.ok ? (
                          <span>
                            ✅ 实测连通 · 耗时 {(tr.latencyMs / 1000).toFixed(1)}s
                            {tr.firstTokenMs ? ` · 首字 ${tr.firstTokenMs}ms` : ''}
                            {tr.supportsThinking ? ' · 支持思考流' : ''}
                          </span>
                        ) : (
                          <span>❌ 测试失败：{tr.error}</span>
                        )}
                      </div>
                    )}

                    {isEditingInline && (
                      <div class="inline-edit-box">
                        <label class="field-mini">
                          <span>二进制覆盖路径（可选）</span>
                          <input
                            class="input"
                            value={localEditDraft.binaryOverride}
                            placeholder="留空自动从 PATH 探测"
                            onInput={(e) => (localEditDraft.binaryOverride = (e.target as HTMLInputElement).value)}
                          />
                        </label>
                        <div style="display:grid;grid-template-columns:1fr 90px;gap:8px;">
                          <div class="field-mini">
                            <span>默认模型（可选预设或自定义输入）</span>
                            <AutoComplete
                              size="small"
                              allowClear
                              style="width:100%;"
                              value={localEditDraft.defaultModel}
                              options={getEngineModelOptions(eng)}
                              placeholder="选择或输入模型名"
                              filterOption={(input: string, option: any) => {
                                const q = (input || '').trim().toLowerCase();
                                const currentVal = (eng.config.defaultModel || 'default').trim().toLowerCase();
                                if (!q || q === 'default' || q === currentVal) return true;
                                return (
                                  String(option?.value || '').toLowerCase().includes(q) ||
                                  String(option?.label || '').toLowerCase().includes(q)
                                );
                              }}
                              onUpdate:value={(v: unknown) => (localEditDraft.defaultModel = String(v ?? ''))}
                            />
                          </div>
                          <label class="field-mini">
                            <span>超时(秒)</span>
                            <input
                              class="input tabular"
                              type="number"
                              value={localEditDraft.defaultTimeoutSec}
                              onInput={(e) =>
                                (localEditDraft.defaultTimeoutSec = Number((e.target as HTMLInputElement).value) || 240)
                              }
                            />
                          </label>
                        </div>
                        <div style="display:flex;gap:6px;justify-content:flex-end;">
                          <button class="btn btn-sm" onClick={() => (editingLocalId.value = '')}>
                            取消
                          </button>
                          <button class="btn btn-sm btn-primary" onClick={() => saveInlineLocalEdit(eng)}>
                            保存
                          </button>
                        </div>
                      </div>
                    )}

                    <div class="agent-card-foot">
                      <span class="pill pill-soft tabular">
                        {eng.isPrimary
                          ? `${followPrimaryCount} 跟随主Agent${explicitBoundCount > 0 ? ` · ${explicitBoundCount} 独立绑定` : ''}`
                          : `${explicitBoundCount} 位角色独立绑定`}
                      </span>
                      <div style="display:flex;gap:6px;flex-wrap:wrap;">
                        {!eng.isPrimary && eng.available && (
                          <button
                            class="btn btn-sm btn-primary"
                            disabled={settingPrimaryId.value === eng.engine}
                            onClick={() => handleSetPrimary(eng)}
                          >
                            {settingPrimaryId.value === eng.engine ? '切换中…' : '★ 设为主 Agent'}
                          </button>
                        )}
                        <button
                          class="btn btn-sm"
                          disabled={Boolean(testingMap[eng.engine])}
                          onClick={() => testConnectivity(eng)}
                        >
                          {testingMap[eng.engine] ? '测试中…' : '⚡ 测试连通'}
                        </button>
                        {isApi ? (
                          <button class="btn btn-sm" onClick={() => openEditApiModal(eng)}>
                            配置
                          </button>
                        ) : (
                          <button
                            class="btn btn-sm"
                            onClick={() =>
                              isEditingInline ? (editingLocalId.value = '') : openInlineLocalEdit(eng)
                            }
                          >
                            {isEditingInline ? '收起' : '路径/参数'}
                          </button>
                        )}
                        {eng.source !== 'builtin' && (
                          <button class="btn btn-sm btn-danger" onClick={() => removeEngine(eng)}>
                            删除
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Section 2: Local Discovery */}
          <section class="agent-hub-section">
            <div class="agent-hub-section-head">
              <div style="display:flex;align-items:center;gap:8px;">
                <span class="section-label" style="margin:0;">🔍 本地探索（自动发现本机 Agent CLI 与本地模型服务）</span>
                <span class="pill pill-soft tabular">
                  已发现 {readyDiscovery.value.length + needsAuthDiscovery.value.length} 项
                </span>
              </div>
              <span style="font-size:11.5px;color:var(--text-muted);">
                支持自动扫描 AGY / Codex / Claude Code / Gemini CLI / Pi / OCR / Ollama / LM Studio
              </span>
            </div>

            {readyDiscovery.value.length > 0 && (
              <div class="discovery-grid">
                {readyDiscovery.value.map((item) => (
                  <div key={item.id} class="discovery-card is-ready">
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                      <div style="display:flex;align-items:center;gap:7px;">
                        <span class="tool-dot ok" />
                        <strong>{item.displayName}</strong>
                        <span class="engine-tag">{item.category === 'local-service' ? '本地服务' : '本机 CLI'}</span>
                      </div>
                      {item.onboarded ? (
                        <span class="pill pill-hired">已接入</span>
                      ) : (
                        <button
                          class="btn btn-sm btn-primary"
                          disabled={onboardingId.value === item.id}
                          onClick={() => onboardDiscovered(item)}
                        >
                          {onboardingId.value === item.id ? '接入中…' : '+ 一键接入'}
                        </button>
                      )}
                    </div>
                    <div class="discovery-meta">
                      <span>版本：{item.version || '-'}</span>
                      <span class="agent-card-path" title={item.binary || ''}>
                        {item.binary}
                      </span>
                    </div>
                    {item.detectedModels && item.detectedModels.length > 0 && (
                      <div style="display:flex;align-items:center;gap:6px;margin-top:6px;">
                        <span style="font-size:11px;color:var(--text-muted);flex-shrink:0;">选择模型：</span>
                        <select
                          class="select"
                          style="padding:3px 8px;font-size:11.5px;flex:1;"
                          value={selectedOllamaModel[item.id] || item.detectedModels[0]}
                          onChange={(e) =>
                            (selectedOllamaModel[item.id] = (e.target as HTMLSelectElement).value)
                          }
                        >
                          {item.detectedModels.map((m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ))}
                        </select>
                        {item.onboarded && (
                          <button class="btn btn-sm" onClick={() => onboardDiscovered(item)}>
                            更新模型
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {needsAuthDiscovery.value.length > 0 && (
              <div style="margin-top:10px;display:flex;flex-direction:column;gap:8px;">
                <div style="font-size:11.5px;font-weight:600;color:#92400e;">
                  🟡 已安装，但需先完成登录或拉取模型（{needsAuthDiscovery.value.length}）
                </div>
                <div class="discovery-grid">
                  {needsAuthDiscovery.value.map((item) => (
                    <div key={item.id} class="discovery-card is-warn">
                      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                        <div style="display:flex;align-items:center;gap:7px;">
                          <span class="tool-dot warn" />
                          <strong>{item.displayName}</strong>
                        </div>
                        <div style="display:flex;gap:6px;">
                          {item.setupCommand && (
                            <button class="btn btn-sm" onClick={() => copyCmd(item.setupCommand!)}>
                              复制：{item.setupCommand}
                            </button>
                          )}
                          {!item.onboarded && (
                            <button class="btn btn-sm" onClick={() => onboardDiscovered(item)}>
                              仍要接入
                            </button>
                          )}
                        </div>
                      </div>
                      <div class="discovery-meta">{item.authHint}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {notInstalledDiscovery.value.length > 0 && (
              <details class="discovery-uninstalled">
                <summary>
                  未在本机检测到的支持工具（{notInstalledDiscovery.value.length} 个，点击查看）
                </summary>
                <div class="discovery-uninstalled-list">
                  {notInstalledDiscovery.value.map((item) => (
                    <div key={item.id} class="discovery-uninstalled-row">
                      <strong>{item.displayName}</strong>
                      <span>{item.authHint}</span>
                    </div>
                  ))}
                </div>
              </details>
            )}
          </section>

          {/* Section 3: Permanent Storage Info */}
          {storage && (
            <section class="agent-hub-section">
              <div class="storage-info-card">
                <div class="section-label" style="margin-bottom:8px;">
                  永久本地数据存储（SQLite WAL + FTS5 + 永久归档目录）
                </div>
                <div class="storage-path-row">
                  <span>SQLite 数据库：</span>
                  <code>{storage.dbPath}</code>
                </div>
                <div class="storage-path-row">
                  <span>永久归档目录：</span>
                  <code>{storage.archivesDir}</code>
                </div>
                <div class="storage-path-row">
                  <span>每日热备快照：</span>
                  <code>{storage.backupsDir}</code>
                </div>
                <div class="storage-stats-grid tabular">
                  <div>
                    <strong>{storage.counts.specialists}</strong>
                    <span>专家角色</span>
                  </div>
                  <div>
                    <strong>{storage.counts.workflows}</strong>
                    <span>编排流程</span>
                  </div>
                  <div>
                    <strong>{storage.counts.workflowRuns}</strong>
                    <span>运行归档</span>
                  </div>
                  <div>
                    <strong>{storage.counts.artifacts}</strong>
                    <span>永久产物</span>
                  </div>
                  <div>
                    <strong>{storage.counts.lessons}</strong>
                    <span>进化经验</span>
                  </div>
                  <div>
                    <strong>{storage.counts.consultSessions}</strong>
                    <span>专家直聊</span>
                  </div>
                </div>
              </div>
            </section>
          )}

          {/* Modal: Add / Edit API + Key */}
          {apiModalOpen.value && (
            <div
              class="modal-backdrop"
              onClick={(e) => {
                if (e.target === e.currentTarget) apiModalOpen.value = false;
              }}
            >
              <div class="modal-card" style="max-width:600px;">
                <div class="drawer-header">
                  <div>
                    <div class="drawer-title">
                      {editingEngineId.value ? '编辑 API + Key 引擎' : '接入新的 API + Key 模型'}
                    </div>
                    <div class="drawer-sub">
                      兼容 OpenAI 协议，原生支持流式思考链（reasoning_content / &lt;think&gt;）与流式正文输出
                    </div>
                  </div>
                  <button class="btn btn-sm" onClick={() => (apiModalOpen.value = false)}>
                    关闭
                  </button>
                </div>

                <div class="drawer-body" style="display:flex;flex-direction:column;gap:12px;">
                  <div>
                    <div class="section-label" style="margin-bottom:6px;">快速选择常用厂商预设</div>
                    <div class="preset-chip-row">
                      {API_PRESETS.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          class={`preset-chip ${apiForm.preset === p.id ? 'active' : ''}`}
                          onClick={() => applyApiPreset(p.id)}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                    {activePreset && (
                      <div style="font-size:11.5px;color:var(--text-muted);margin-top:4px;">
                        {activePreset.hint}
                      </div>
                    )}
                  </div>

                  <label class="field-mini">
                    <span>显示名称 *</span>
                    <input
                      class="input"
                      value={apiForm.displayName}
                      placeholder="例如：DeepSeek 深度推理 / 公司内部网关"
                      onInput={(e) => (apiForm.displayName = (e.target as HTMLInputElement).value)}
                    />
                  </label>

                  <label class="field-mini">
                    <span>API Base URL *</span>
                    <input
                      class="input"
                      value={apiForm.baseUrl}
                      placeholder="https://api.deepseek.com/v1"
                      onInput={(e) => (apiForm.baseUrl = (e.target as HTMLInputElement).value)}
                    />
                  </label>

                  <label class="field-mini">
                    <span>API Key（本地 Ollama 可留空；编辑时留空则保留原 Key）</span>
                    <div style="display:flex;gap:6px;">
                      <input
                        class="input"
                        style="flex:1;"
                        type={showKeyPlain.value ? 'text' : 'password'}
                        value={apiForm.apiKey}
                        placeholder={editingEngineId.value ? '留空保持已保存的 API Key 不变' : 'sk-...'}
                        onInput={(e) => (apiForm.apiKey = (e.target as HTMLInputElement).value)}
                      />
                      <button
                        type="button"
                        class="btn btn-sm"
                        onClick={() => (showKeyPlain.value = !showKeyPlain.value)}
                      >
                        {showKeyPlain.value ? '隐藏' : '显示'}
                      </button>
                    </div>
                  </label>

                  <div class="field-mini">
                    <div style="display:flex;align-items:center;justify-content:space-between;">
                      <span>默认模型 *</span>
                      <button
                        type="button"
                        class="btn btn-sm"
                        disabled={fetchingModels.value}
                        onClick={handleFetchModels}
                      >
                        {fetchingModels.value ? '拉取中…' : '⬇ 自动拉取模型列表'}
                      </button>
                    </div>
                    <input
                      class="input"
                      value={apiForm.defaultModel}
                      placeholder="例如：deepseek-reasoner / gpt-4o / qwen-plus"
                      onInput={(e) => (apiForm.defaultModel = (e.target as HTMLInputElement).value)}
                    />
                    {apiForm.availableModels.length > 0 && (
                      <div class="fetched-model-pills">
                        {apiForm.availableModels.slice(0, 24).map((m) => (
                          <button
                            key={m}
                            type="button"
                            class={`preset-chip sm ${apiForm.defaultModel === m ? 'active' : ''}`}
                            onClick={() => (apiForm.defaultModel = m)}
                          >
                            {m}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
                    <label class="field-mini">
                      <span>超时时间（秒）</span>
                      <input
                        class="input tabular"
                        type="number"
                        min={15}
                        max={600}
                        value={apiForm.defaultTimeoutSec}
                        onInput={(e) =>
                          (apiForm.defaultTimeoutSec = Number((e.target as HTMLInputElement).value) || 180)
                        }
                      />
                    </label>
                    <label class="field-mini">
                      <span>最大并发数</span>
                      <input
                        class="input tabular"
                        type="number"
                        min={1}
                        max={8}
                        value={apiForm.maxConcurrency}
                        onInput={(e) =>
                          (apiForm.maxConcurrency = Number((e.target as HTMLInputElement).value) || 3)
                        }
                      />
                    </label>
                  </div>
                  {draftTestResult.value && (
                    <div class={`test-result-strip ${draftTestResult.value.ok ? 'ok' : 'err'}`}>
                      {draftTestResult.value.ok ? (
                        <span>
                          ✅ 连通成功 · 耗时 {(draftTestResult.value.latencyMs / 1000).toFixed(1)}s
                          {draftTestResult.value.firstTokenMs ? ` · 首字 ${draftTestResult.value.firstTokenMs}ms` : ''}
                          {draftTestResult.value.supportsThinking ? ' · 支持思考链' : ''}
                        </span>
                      ) : (
                        <span>❌ 连通失败：{draftTestResult.value.error}</span>
                      )}
                    </div>
                  )}
                </div>

                <div class="drawer-footer" style="display:flex;justify-content:space-between;gap:8px;align-items:center;">
                  <button
                    class="btn"
                    disabled={draftTesting.value}
                    onClick={testApiDraftConnectivity}
                  >
                    {draftTesting.value ? '测试连通中…' : '⚡ 保存前测试连通性'}
                  </button>
                  <div style="display:flex;gap:8px;">
                    <button class="btn" onClick={() => (apiModalOpen.value = false)}>
                      取消
                    </button>
                    <button class="btn btn-primary" disabled={savingApi.value} onClick={saveApiEngine}>
                      {savingApi.value ? '保存中…' : editingEngineId.value ? '保存修改' : '确认接入'}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Modal: Add Custom Local CLI */}
          {cliModalOpen.value && (
            <div
              class="modal-backdrop"
              onClick={(e) => {
                if (e.target === e.currentTarget) cliModalOpen.value = false;
              }}
            >
              <div class="modal-card" style="max-width:540px;">
                <div class="drawer-header">
                  <div>
                    <div class="drawer-title">接入自定义本机 CLI 工具</div>
                    <div class="drawer-sub">
                      适用于公司自研 Agent CLI、aider、opencode 或任意命令行脚本
                    </div>
                  </div>
                  <button class="btn btn-sm" onClick={() => (cliModalOpen.value = false)}>
                    关闭
                  </button>
                </div>
                <div class="drawer-body" style="display:flex;flex-direction:column;gap:12px;">
                  <label class="field-mini">
                    <span>显示名称 *</span>
                    <input
                      class="input"
                      value={cliForm.displayName}
                      placeholder="例如：公司自研 Coding Agent / Aider"
                      onInput={(e) => (cliForm.displayName = (e.target as HTMLInputElement).value)}
                    />
                  </label>
                  <label class="field-mini">
                    <span>可执行文件路径或命令名 *</span>
                    <input
                      class="input"
                      value={cliForm.binaryOverride}
                      placeholder="例如：my-agent 或 C:\tools\agent.exe"
                      onInput={(e) => (cliForm.binaryOverride = (e.target as HTMLInputElement).value)}
                    />
                  </label>
                  <label class="field-mini">
                    <span>参数模板（支持 {'{{prompt}}'} / {'{{cwd}}'} / {'{{model}}'}；留空则通过 stdin 传入 prompt）</span>
                    <input
                      class="input"
                      value={cliForm.customArgs}
                      placeholder="例如：run --cwd {{cwd}} --prompt {{prompt}}"
                      onInput={(e) => (cliForm.customArgs = (e.target as HTMLInputElement).value)}
                    />
                  </label>
                  <div style="display:grid;grid-template-columns:1fr 120px;gap:10px;">
                    <label class="field-mini">
                      <span>默认模型标识</span>
                      <input
                        class="input"
                        value={cliForm.defaultModel}
                        onInput={(e) => (cliForm.defaultModel = (e.target as HTMLInputElement).value)}
                      />
                    </label>
                    <label class="field-mini">
                      <span>超时(秒)</span>
                      <input
                        class="input tabular"
                        type="number"
                        value={cliForm.defaultTimeoutSec}
                        onInput={(e) =>
                          (cliForm.defaultTimeoutSec = Number((e.target as HTMLInputElement).value) || 240)
                        }
                      />
                    </label>
                  </div>
                  {cliDraftTestResult.value && (
                    <div class={`test-result-strip ${cliDraftTestResult.value.ok ? 'ok' : 'err'}`}>
                      {cliDraftTestResult.value.ok ? (
                        <span>
                          ✅ CLI 连通成功 · 耗时 {(cliDraftTestResult.value.latencyMs / 1000).toFixed(1)}s
                        </span>
                      ) : (
                        <span>❌ CLI 连通失败：{cliDraftTestResult.value.error}</span>
                      )}
                    </div>
                  )}
                </div>
                <div class="drawer-footer" style="display:flex;justify-content:space-between;gap:8px;align-items:center;">
                  <button
                    class="btn"
                    disabled={cliDraftTesting.value}
                    onClick={testCliDraftConnectivity}
                  >
                    {cliDraftTesting.value ? '测试连通中…' : '⚡ 保存前测试连通性'}
                  </button>
                  <div style="display:flex;gap:8px;">
                    <button class="btn" onClick={() => (cliModalOpen.value = false)}>
                      取消
                    </button>
                    <button class="btn btn-primary" disabled={savingCli.value} onClick={saveCustomCli}>
                      {savingCli.value ? '添加中…' : '确认添加'}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      );
    };
  },
});
