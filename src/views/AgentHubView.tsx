import { computed, defineComponent, onMounted, reactive, ref } from 'vue';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Cloud,
  Copy,
  Cpu,
  KeyRound,
  Plus,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Star,
  Terminal,
  Trash2,
  X,
  Zap,
} from 'lucide-vue-next';
import { getEngineModelOptions } from '../../shared/modelPresets';
import type {
  EngineAdapterKind,
  EngineHealthInfo,
  EngineTestResult,
  LocalDiscoveryItem,
} from '../../shared/types';
import { systemApi } from '../api/systemApi';
import {
  GroupedList,
  QuietEmptyState,
  SettingRow,
  StatusBadge,
} from '../components/ui/MagpiePrimitives';
import { useGuildStore } from '../composables/useGuildStore';
import { confirmAction } from '../utils/confirm';

interface ApiPreset {
  id: string;
  label: string;
  adapterKind: EngineAdapterKind;
  baseUrl: string;
  defaultModel: string;
  needsKey: boolean;
  hint: string;
}

const API_PRESETS: ApiPreset[] = [
  {
    id: 'anthropic',
    label: 'Anthropic (Claude 原生)',
    adapterKind: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    defaultModel: 'claude-sonnet-4-20250514',
    needsKey: true,
    hint: '原生 Anthropic Messages 协议（x-api-key），支持 Claude 流式思考链',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    adapterKind: 'openai-compatible',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-reasoner',
    needsKey: true,
    hint: '支持 deepseek-reasoner（原生流式思考链）与 deepseek-chat',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    adapterKind: 'openai-compatible',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o',
    needsKey: true,
    hint: '标准 OpenAI 官方接口，支持 gpt-4o / o3-mini / gpt-5 等',
  },
  {
    id: 'azure-openai',
    label: 'Azure OpenAI',
    adapterKind: 'openai-compatible',
    baseUrl: 'https://<your-resource>.openai.azure.com',
    defaultModel: 'gpt-4o',
    needsKey: true,
    hint: 'Base URL 填资源根地址，默认模型填 Deployment Name，自动走 api-key 认证与 deployments 路径',
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    adapterKind: 'openai-compatible',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-2.5-pro',
    needsKey: true,
    hint: 'Google Gemini 官方 OpenAI 兼容端点',
  },
  {
    id: 'qwen',
    label: '通义千问 (DashScope)',
    adapterKind: 'openai-compatible',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen-plus',
    needsKey: true,
    hint: '阿里云百炼 OpenAI 兼容端点',
  },
  {
    id: 'moonshot',
    label: '月之暗面 (Kimi)',
    adapterKind: 'openai-compatible',
    baseUrl: 'https://api.moonshot.cn/v1',
    defaultModel: 'kimi-k2-0711-preview',
    needsKey: true,
    hint: 'Moonshot Kimi 官方 OpenAI 兼容接口',
  },
  {
    id: 'zhipu',
    label: '智谱 GLM (BigModel)',
    adapterKind: 'openai-compatible',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModel: 'glm-4-plus',
    needsKey: true,
    hint: '智谱开放平台 GLM 系列模型接口',
  },
  {
    id: 'volcengine',
    label: '火山方舟 (豆包 / Ark)',
    adapterKind: 'openai-compatible',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    defaultModel: 'doubao-1-5-pro-32k-250115',
    needsKey: true,
    hint: '字节跳动火山方舟接口（模型填推理接入点 ID 或官方模型名）',
  },
  {
    id: 'minimax',
    label: 'MiniMax',
    adapterKind: 'openai-compatible',
    baseUrl: 'https://api.minimax.chat/v1',
    defaultModel: 'MiniMax-Text-01',
    needsKey: true,
    hint: 'MiniMax 开放平台 OpenAI 兼容端点',
  },
  {
    id: 'siliconflow',
    label: '硅基流动 (SiliconFlow)',
    adapterKind: 'openai-compatible',
    baseUrl: 'https://api.siliconflow.cn/v1',
    defaultModel: 'deepseek-ai/DeepSeek-R1',
    needsKey: true,
    hint: '国内低延迟聚合平台，支持 DeepSeek-R1 / Qwen / GLM 等模型',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    adapterKind: 'openai-compatible',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'anthropic/claude-3.7-sonnet',
    needsKey: true,
    hint: '一站式路由 Claude / Gemini / GPT / DeepSeek',
  },
  {
    id: 'xai',
    label: 'xAI (Grok)',
    adapterKind: 'openai-compatible',
    baseUrl: 'https://api.x.ai/v1',
    defaultModel: 'grok-3',
    needsKey: true,
    hint: 'xAI Grok 官方 OpenAI 兼容接口',
  },
  {
    id: 'groq',
    label: 'Groq',
    adapterKind: 'openai-compatible',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.3-70b-versatile',
    needsKey: true,
    hint: '极速推理平台，适合高频轻量任务',
  },
  {
    id: 'together',
    label: 'Together AI',
    adapterKind: 'openai-compatible',
    baseUrl: 'https://api.together.xyz/v1',
    defaultModel: 'deepseek-ai/DeepSeek-R1',
    needsKey: true,
    hint: '开源大模型托管平台',
  },
  {
    id: 'ollama',
    label: 'Ollama 本地',
    adapterKind: 'openai-compatible',
    baseUrl: 'http://127.0.0.1:11434/v1',
    defaultModel: 'qwen2.5-coder:7b',
    needsKey: false,
    hint: '本机 Ollama OpenAI 兼容接口，无需 API Key',
  },
  {
    id: 'custom',
    label: '自定义兼容接口',
    adapterKind: 'openai-compatible',
    baseUrl: '',
    defaultModel: '',
    needsKey: true,
    hint: '任意兼容 OpenAI /v1/chat/completions 协议的企业网关、代理或自建服务',
  },
];

function sourceLabel(src: EngineHealthInfo['source']): string {
  if (src === 'api') return 'API + Key';
  if (src === 'discovered') return '本地探索';
  if (src === 'custom') return '自定义 CLI';
  return '系统内置';
}

function discoveryCategoryLabel(cat: LocalDiscoveryItem['category']): string {
  if (cat === 'local-service') return '本地服务';
  if (cat === 'env-api') return '环境变量 Key';
  return '本机 CLI';
}

export const AgentHubView = defineComponent({
  name: 'AgentHubView',
  setup() {
    const store = useGuildStore();
    const activeSubtab = ref<'all' | 'configured' | 'discover'>('all');
    const scanning = ref(false);
    const testingMap = reactive<Record<string, boolean>>({});
    const testResults = reactive<Record<string, EngineTestResult>>({});
    const settingPrimaryId = ref('');
    const onboardingId = ref('');
    const savingModelId = ref('');
    const refreshingModelsId = ref('');
    const selectedServiceModel = reactive<Record<string, string>>({});

    // Inline row editor (Magpie .wh-editor pattern)
    const expandedEngineId = ref('');
    const savingInline = ref(false);
    const inlineDraft = reactive({
      displayName: '',
      baseUrl: '',
      apiKey: '',
      binaryOverride: '',
      customArgs: '',
      defaultModel: 'default',
      defaultTimeoutSec: 240,
      maxConcurrency: 2,
      enabledModels: [] as string[],
      notes: '',
    });

    // Add API Modal
    const apiModalOpen = ref(false);
    const fetchingModels = ref(false);
    const savingApi = ref(false);
    const draftTesting = ref(false);
    const draftTestResult = ref<EngineTestResult | null>(null);
    const showKeyPlain = ref(false);
    const apiForm = reactive({
      preset: 'anthropic',
      adapterKind: 'anthropic' as EngineAdapterKind,
      displayName: 'Anthropic (Claude 原生)',
      baseUrl: 'https://api.anthropic.com',
      apiKey: '',
      defaultModel: 'claude-sonnet-4-20250514',
      defaultTimeoutSec: 180,
      maxConcurrency: 3,
      availableModels: [] as string[],
      notes: '',
    });

    // Add Custom CLI Modal
    const cliModalOpen = ref(false);
    const savingCli = ref(false);
    const cliDraftTesting = ref(false);
    const cliDraftTestResult = ref<EngineTestResult | null>(null);
    const cliForm = reactive({
      displayName: '',
      binaryOverride: '',
      customArgs: '',
      defaultModel: 'default',
      defaultTimeoutSec: 240,
      notes: '',
    });

    onMounted(() => {
      void runLocalScan(true);
    });

    const aiEngines = computed(() =>
      (store.toolchain.value?.engines || []).filter((e) => e.engine !== 'deterministic'),
    );
    const deterministicEngine = computed(() =>
      (store.toolchain.value?.engines || []).find((e) => e.engine === 'deterministic'),
    );
    const readyDiscovery = computed(() =>
      store.localDiscovery.value.filter((i) => i.status === 'ready'),
    );
    const needsAuthDiscovery = computed(() =>
      store.localDiscovery.value.filter((i) => i.status === 'needs_auth'),
    );
    const notInstalledDiscovery = computed(() =>
      store.localDiscovery.value.filter((i) => i.status === 'not_installed'),
    );

    async function runLocalScan(silent = false) {
      scanning.value = true;
      try {
        await Promise.all([store.refreshLocalDiscovery(), store.refreshToolchain()]);
        for (const item of store.localDiscovery.value) {
          if (item.detectedModels?.length && !selectedServiceModel[item.id]) {
            selectedServiceModel[item.id] = item.detectedModels[0];
          }
        }
        if (!silent) {
          const count = store.localDiscovery.value.filter((i) => i.status === 'ready').length;
          store.showToast(`本机扫描完成：发现 ${count} 个就绪工具`);
        }
      } catch (err) {
        if (!silent) store.showToast(`扫描失败：${(err as Error).message}`);
      } finally {
        scanning.value = false;
      }
    }

    function toggleInlineEditor(eng: EngineHealthInfo) {
      if (expandedEngineId.value === eng.engine) {
        expandedEngineId.value = '';
        return;
      }
      expandedEngineId.value = eng.engine;
      inlineDraft.displayName = eng.displayName;
      inlineDraft.baseUrl = eng.config.baseUrl || '';
      inlineDraft.apiKey = '';
      inlineDraft.binaryOverride = eng.config.binaryOverride || '';
      inlineDraft.customArgs = eng.config.customArgs || '';
      inlineDraft.defaultModel = eng.config.defaultModel || 'default';
      inlineDraft.defaultTimeoutSec = eng.config.defaultTimeoutSec || 240;
      inlineDraft.maxConcurrency = eng.config.maxConcurrency || 2;
      inlineDraft.enabledModels = [...(eng.config.enabledModels || [])];
      inlineDraft.notes = eng.config.notes || '';
    }

    function toggleInlineModelPin(modelId: string) {
      const idx = inlineDraft.enabledModels.indexOf(modelId);
      if (idx >= 0) {
        inlineDraft.enabledModels.splice(idx, 1);
      } else {
        inlineDraft.enabledModels.push(modelId);
      }
    }

    async function saveInlineEditor(eng: EngineHealthInfo) {
      savingInline.value = true;
      try {
        const isApi = eng.adapterKind === 'openai-compatible' || eng.adapterKind === 'anthropic';
        await systemApi.updateDeviceEngine(eng.engine, {
          displayName: inlineDraft.displayName.trim() || eng.displayName,
          adapterKind: eng.adapterKind,
          baseUrl: isApi ? inlineDraft.baseUrl.trim() || undefined : eng.config.baseUrl,
          apiKey: isApi ? inlineDraft.apiKey.trim() || undefined : undefined,
          binaryOverride: !isApi ? inlineDraft.binaryOverride.trim() || undefined : undefined,
          customArgs: !isApi ? inlineDraft.customArgs.trim() || undefined : undefined,
          defaultModel: inlineDraft.defaultModel.trim() || 'default',
          defaultTimeoutSec: Number(inlineDraft.defaultTimeoutSec) || 240,
          maxConcurrency: Number(inlineDraft.maxConcurrency) || 2,
          enabledModels: [...inlineDraft.enabledModels],
          notes: inlineDraft.notes.trim() || undefined,
        });
        expandedEngineId.value = '';
        await Promise.all([store.refreshToolchain(), store.refreshLocalDiscovery()]);
        store.showToast(`已保存「${inlineDraft.displayName || eng.displayName}」`);
      } catch (err) {
        store.showToast(`保存失败：${(err as Error).message}`);
      } finally {
        savingInline.value = false;
      }
    }

    async function commitQuickModel(eng: EngineHealthInfo, nextModelRaw: string) {
      const nextModel = (nextModelRaw || '').trim() || 'default';
      if (nextModel === (eng.config.defaultModel || 'default')) return;
      savingModelId.value = eng.engine;
      try {
        await systemApi.updateDeviceEngine(eng.engine, {
          ...eng.config,
          defaultModel: nextModel,
        });
        await store.refreshToolchain();
        store.showToast(`已切换模型为 ${nextModel}`);
      } catch (err) {
        store.showToast(`切换模型失败：${(err as Error).message}`);
      } finally {
        savingModelId.value = '';
      }
    }

    async function refreshEngineModels(eng: EngineHealthInfo) {
      refreshingModelsId.value = eng.engine;
      try {
        const res = await systemApi.refreshEngineModels(eng.engine);
        await store.refreshToolchain();
        store.showToast(
          res.models.length > 0
            ? `已刷新 ${res.models.length} 个可用模型`
            : '未探测到额外动态模型，已展示默认预设',
        );
      } catch (err) {
        store.showToast(`刷新模型失败：${(err as Error).message}`);
      } finally {
        refreshingModelsId.value = '';
      }
    }

    async function testConnectivity(eng: EngineHealthInfo) {
      testingMap[eng.engine] = true;
      try {
        const res = await systemApi.testDeviceEngine(eng.engine);
        testResults[eng.engine] = res;
        if (res.ok) {
          store.showToast(
            `「${eng.displayName}」连通正常（${(res.latencyMs / 1000).toFixed(1)}s${res.firstTokenMs ? ` · 首字 ${res.firstTokenMs}ms` : ''}）`,
          );
        } else {
          store.showToast(`「${eng.displayName}」测试失败：${res.error || '未知错误'}`, 4500);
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

    async function removeEngine(eng: EngineHealthInfo) {
      const boundCount = store.specialists.value.filter((s) => s.engine === eng.engine).length;
      const msg =
        boundCount > 0
          ? `当前有 ${boundCount} 位角色绑定了「${eng.displayName}」，移除后请在百官名册中切换其他引擎。`
          : `确认从已接入列表移除「${eng.displayName}」？后续可随时重新扫描或手动接入。`;
      const ok = await confirmAction({
        title: `移除引擎「${eng.displayName}」`,
        content: msg,
        okText: '确认移除',
      });
      if (!ok) return;
      try {
        await systemApi.deleteDeviceEngine(eng.engine);
        if (expandedEngineId.value === eng.engine) expandedEngineId.value = '';
        await Promise.all([store.refreshToolchain(), store.refreshLocalDiscovery()]);
        store.showToast(`已移除「${eng.displayName}」`);
      } catch (err) {
        store.showToast(`移除失败：${(err as Error).message}`);
      }
    }

    async function onboardDiscovered(item: LocalDiscoveryItem) {
      onboardingId.value = item.id;
      try {
        const chosenModel = selectedServiceModel[item.id] || item.detectedModels?.[0] || item.defaultModel;
        await systemApi.onboardLocalTool(item, chosenModel);
        await Promise.all([store.refreshToolchain(), store.refreshLocalDiscovery()]);
        store.showToast(`已接入「${item.displayName}」`);
      } catch (err) {
        store.showToast(`接入失败：${(err as Error).message}`);
      } finally {
        onboardingId.value = '';
      }
    }

    async function copyCmd(cmd: string) {
      try {
        await navigator.clipboard.writeText(cmd);
        store.showToast(`已复制：${cmd}`);
      } catch {
        store.showToast(`请在终端执行：${cmd}`);
      }
    }

    function applyApiPreset(presetId: string) {
      const p = API_PRESETS.find((x) => x.id === presetId) || API_PRESETS[API_PRESETS.length - 1];
      apiForm.preset = p.id;
      apiForm.adapterKind = p.adapterKind;
      apiForm.displayName = p.id === 'custom' ? '自定义 OpenAI 兼容 API' : p.label;
      apiForm.baseUrl = p.baseUrl;
      apiForm.defaultModel = p.defaultModel;
      apiForm.availableModels = [];
    }

    function openAddApiModal(presetId = 'deepseek') {
      showKeyPlain.value = false;
      draftTestResult.value = null;
      apiForm.apiKey = '';
      apiForm.notes = '';
      applyApiPreset(presetId);
      apiModalOpen.value = true;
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
          adapterKind: apiForm.adapterKind,
        });
        if (res.ok && res.models.length > 0) {
          apiForm.availableModels = res.models;
          if (!apiForm.defaultModel.trim()) apiForm.defaultModel = res.models[0];
          store.showToast(`已拉取 ${res.models.length} 个模型`);
        } else {
          store.showToast(res.error ? `拉取失败：${res.error}` : '接口未返回模型列表，可手动填写');
        }
      } catch (err) {
        store.showToast(`拉取异常：${(err as Error).message}`);
      } finally {
        fetchingModels.value = false;
      }
    }

    async function testApiDraft() {
      if (!apiForm.baseUrl.trim()) {
        store.showToast('请先填写 Base URL');
        return;
      }
      draftTesting.value = true;
      draftTestResult.value = null;
      try {
        draftTestResult.value = await systemApi.testEngineConfig({
          displayName: apiForm.displayName.trim() || 'API 测试',
          adapterKind: apiForm.adapterKind,
          providerPreset: apiForm.preset,
          baseUrl: apiForm.baseUrl.trim(),
          apiKey: apiForm.apiKey.trim() || undefined,
          defaultModel: apiForm.defaultModel.trim() || 'default',
          defaultTimeoutSec: 25,
        });
      } catch (err) {
        draftTestResult.value = {
          ok: false,
          engine: 'draft',
          latencyMs: 0,
          error: (err as Error).message,
        };
      } finally {
        draftTesting.value = false;
      }
    }

    async function saveApiEngine() {
      if (!apiForm.displayName.trim() || !apiForm.baseUrl.trim()) {
        store.showToast('请填写名称与 Base URL');
        return;
      }
      savingApi.value = true;
      try {
        await systemApi.createDeviceEngine({
          displayName: apiForm.displayName.trim(),
          adapterKind: apiForm.adapterKind,
          providerPreset: apiForm.preset,
          baseUrl: apiForm.baseUrl.trim(),
          apiKey: apiForm.apiKey.trim() || undefined,
          defaultModel: apiForm.defaultModel.trim() || 'gpt-4o-mini',
          defaultTimeoutSec: Number(apiForm.defaultTimeoutSec) || 180,
          maxConcurrency: Number(apiForm.maxConcurrency) || 3,
          availableModels: apiForm.availableModels,
          notes: apiForm.notes.trim() || undefined,
        });
        apiModalOpen.value = false;
        await Promise.all([store.refreshToolchain(), store.refreshLocalDiscovery()]);
        store.showToast(`已接入「${apiForm.displayName}」`);
      } catch (err) {
        store.showToast(`保存失败：${(err as Error).message}`);
      } finally {
        savingApi.value = false;
      }
    }

    async function testCliDraft() {
      if (!cliForm.binaryOverride.trim()) {
        store.showToast('请先填写 CLI 命令或路径');
        return;
      }
      cliDraftTesting.value = true;
      cliDraftTestResult.value = null;
      try {
        cliDraftTestResult.value = await systemApi.testEngineConfig({
          displayName: cliForm.displayName.trim() || 'CLI 测试',
          adapterKind: 'custom-cli',
          binaryOverride: cliForm.binaryOverride.trim(),
          customArgs: cliForm.customArgs.trim() || undefined,
          defaultModel: cliForm.defaultModel.trim() || 'default',
          defaultTimeoutSec: 25,
        });
      } catch (err) {
        cliDraftTestResult.value = {
          ok: false,
          engine: 'draft-cli',
          latencyMs: 0,
          error: (err as Error).message,
        };
      } finally {
        cliDraftTesting.value = false;
      }
    }

    async function saveCustomCli() {
      if (!cliForm.displayName.trim() || !cliForm.binaryOverride.trim()) {
        store.showToast('请填写显示名称与 CLI 命令/路径');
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
        store.showToast('已添加自定义 CLI 引擎');
      } catch (err) {
        store.showToast(`添加失败：${(err as Error).message}`);
      } finally {
        savingCli.value = false;
      }
    }

    function renderEngineIcon(eng: EngineHealthInfo) {
      if (eng.adapterKind === 'openai-compatible' || eng.adapterKind === 'anthropic') return <Cloud size={14} />;
      if (eng.engine === 'deterministic') return <ShieldCheck size={14} />;
      return <Terminal size={14} />;
    }

    function renderDiscoveryIcon(item: LocalDiscoveryItem) {
      if (item.category === 'local-service') return <Cpu size={14} />;
      if (item.category === 'env-api') return <KeyRound size={14} />;
      return <Terminal size={14} />;
    }

    return () => {
      const showConfigured = activeSubtab.value === 'all' || activeSubtab.value === 'configured';
      const showDiscover = activeSubtab.value === 'all' || activeSubtab.value === 'discover';
      const discoveredActiveCount = readyDiscovery.value.length + needsAuthDiscovery.value.length;

      return (
        <div style="height:100%;overflow-y:auto;">
          <div class="wh-page">
            {/* Magpie-style quiet sub-tabs + compact action bar */}
            <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
              <div class="wh-subtabs" style="border-bottom:none;">
                <button
                  type="button"
                  class={`wh-subtab ${activeSubtab.value === 'all' ? 'is-active' : ''}`}
                  onClick={() => (activeSubtab.value = 'all')}
                >
                  总览
                </button>
                <button
                  type="button"
                  class={`wh-subtab ${activeSubtab.value === 'configured' ? 'is-active' : ''}`}
                  onClick={() => (activeSubtab.value = 'configured')}
                >
                  已接入 ({aiEngines.value.length})
                </button>
                <button
                  type="button"
                  class={`wh-subtab ${activeSubtab.value === 'discover' ? 'is-active' : ''}`}
                  onClick={() => (activeSubtab.value = 'discover')}
                >
                  本地探索 ({discoveredActiveCount})
                </button>
              </div>

              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <button
                  type="button"
                  class="wh-pill-btn"
                  disabled={scanning.value}
                  onClick={() => runLocalScan(false)}
                >
                  <RefreshCw size={13} style={scanning.value ? 'animation: spin 0.8s linear infinite;' : ''} />
                  <span>{scanning.value ? '扫描中…' : '扫描本机'}</span>
                </button>
                <button
                  type="button"
                  class="wh-pill-btn is-primary"
                  onClick={() => openAddApiModal('deepseek')}
                >
                  <Plus size={13} />
                  <span>接入 API</span>
                </button>
                <button
                  type="button"
                  class="wh-pill-btn"
                  onClick={() => {
                    cliDraftTestResult.value = null;
                    cliModalOpen.value = true;
                  }}
                >
                  <Terminal size={13} />
                  <span>自定义 CLI</span>
                </button>
              </div>
            </div>

            {/* Section 1: Configured AI Agents (Magpie Grouped List + Inline Editor) */}
            {showConfigured && (
              <GroupedList
                title="已接入 Agent"
                count={aiEngines.value.length}
                hint="所有角色默认跟随「主 Agent」，也可单独绑定"
              >
                {aiEngines.value.length === 0 ? (
                  <QuietEmptyState
                    title="尚未接入任何 AI Agent"
                    description="本机已不再预置固定引擎。请从下方「本地探索」一键接入已安装的 Coding Agent / 本地模型，或点击右上角「接入 API」。"
                  >
                    <div style="display:flex;gap:8px;justify-content:center;">
                      <button type="button" class="wh-pill-btn" onClick={() => runLocalScan(false)}>
                        <RefreshCw size={13} />
                        <span>扫描本机工具</span>
                      </button>
                      <button type="button" class="wh-pill-btn is-primary" onClick={() => openAddApiModal('deepseek')}>
                        <Plus size={13} />
                        <span>接入 API</span>
                      </button>
                    </div>
                  </QuietEmptyState>
                ) : (
                  aiEngines.value.map((eng) => {
                    const isExpanded = expandedEngineId.value === eng.engine;
                    const isApi = eng.adapterKind === 'openai-compatible' || eng.adapterKind === 'anthropic';
                    const testRes = testResults[eng.engine];
                    const modelOptions = getEngineModelOptions(eng);
                    const allCandidateModels = getEngineModelOptions(eng, false, false).filter(
                      (o) => o.value !== 'default',
                    );
                    const currentModel = eng.config.defaultModel || 'default';
                    const subtitleParts = [
                      eng.config.baseUrl || eng.binary || eng.version || '未探测到路径',
                      `超时 ${eng.config.defaultTimeoutSec || 240}s`,
                      `并发 ${eng.config.maxConcurrency || 2}`,
                    ].filter(Boolean);

                    return (
                      <div key={eng.engine}>
                        <SettingRow title={eng.displayName} subtitle={subtitleParts.join(' · ')}>
                          {{
                            icon: () => renderEngineIcon(eng),
                            badges: () => (
                              <>
                                {eng.isPrimary && <span class="wh-tag is-brand">主 Agent</span>}
                                <span class="wh-tag">{sourceLabel(eng.source)}</span>
                                <StatusBadge
                                  tone={eng.available ? 'ok' : 'err'}
                                  label={eng.available ? '就绪' : '不可用'}
                                />
                              </>
                            ),
                            below: () =>
                              testRes ? (
                                <div
                                  style={`margin-top:4px;font-size:11.5px;color:${
                                    testRes.ok ? 'var(--success)' : 'var(--danger)'
                                  };`}
                                >
                                  {testRes.ok
                                    ? `连通成功 · ${(testRes.latencyMs / 1000).toFixed(1)}s${
                                        testRes.firstTokenMs ? ` · 首字 ${testRes.firstTokenMs}ms` : ''
                                      }`
                                    : `测试失败：${testRes.error || '未知错误'}`}
                                </div>
                              ) : null,
                            controls: () => (
                              <>
                                <select
                                  class="wh-select"
                                  style="height:26px;max-width:168px;font-size:11.5px;"
                                  disabled={savingModelId.value === eng.engine}
                                  value={currentModel}
                                  title="切换默认模型"
                                  onChange={(e) => commitQuickModel(eng, (e.target as HTMLSelectElement).value)}
                                >
                                  {!modelOptions.some((o) => o.value === currentModel) && (
                                    <option value={currentModel}>{currentModel}</option>
                                  )}
                                  {modelOptions.map((opt) => (
                                    <option key={opt.value} value={opt.value}>
                                      {opt.label}
                                    </option>
                                  ))}
                                </select>
                                <button
                                  type="button"
                                  class="wh-icon-btn"
                                  title="刷新该引擎可用模型列表"
                                  disabled={refreshingModelsId.value === eng.engine}
                                  onClick={() => refreshEngineModels(eng)}
                                >
                                  <RefreshCw
                                    size={13}
                                    style={
                                      refreshingModelsId.value === eng.engine
                                        ? 'animation: spin 0.8s linear infinite;'
                                        : ''
                                    }
                                  />
                                </button>
                                {!eng.isPrimary && eng.available && (
                                  <button
                                    type="button"
                                    class="wh-pill-btn is-ghost"
                                    style="height:26px;padding:0 8px;"
                                    disabled={settingPrimaryId.value === eng.engine}
                                    title="设为全局默认主 Agent"
                                    onClick={() => handleSetPrimary(eng)}
                                  >
                                    <Star size={12} />
                                    <span>设为主</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  class="wh-pill-btn"
                                  style="height:26px;padding:0 8px;"
                                  disabled={testingMap[eng.engine]}
                                  onClick={() => testConnectivity(eng)}
                                >
                                  <Zap size={12} />
                                  <span>{testingMap[eng.engine] ? '测试中' : '测速'}</span>
                                </button>
                                <button
                                  type="button"
                                  class={`wh-icon-btn ${isExpanded ? 'is-active' : ''}`}
                                  title={isExpanded ? '收起配置' : '行内展开配置'}
                                  onClick={() => toggleInlineEditor(eng)}
                                >
                                  {isExpanded ? <ChevronUp size={14} /> : <SlidersHorizontal size={13} />}
                                </button>
                              </>
                            ),
                          }}
                        </SettingRow>

                        {isExpanded && (
                          <div class="wh-editor">
                            <div class="wh-editor-grid">
                              <label class="wh-field">
                                <span class="wh-field-label">显示名称</span>
                                <input
                                  class="wh-input"
                                  value={inlineDraft.displayName}
                                  onInput={(e) =>
                                    (inlineDraft.displayName = (e.target as HTMLInputElement).value)
                                  }
                                />
                              </label>
                              <label class="wh-field">
                                <span class="wh-field-label">默认模型</span>
                                <input
                                  class="wh-input mono"
                                  value={inlineDraft.defaultModel}
                                  onInput={(e) =>
                                    (inlineDraft.defaultModel = (e.target as HTMLInputElement).value)
                                  }
                                />
                              </label>

                              {isApi ? (
                                <>
                                  <label class="wh-field">
                                    <span class="wh-field-label">Base URL</span>
                                    <input
                                      class="wh-input mono"
                                      value={inlineDraft.baseUrl}
                                      onInput={(e) =>
                                        (inlineDraft.baseUrl = (e.target as HTMLInputElement).value)
                                      }
                                    />
                                  </label>
                                  <label class="wh-field">
                                    <span class="wh-field-label">更新 API Key（留空保持不变）</span>
                                    <input
                                      class="wh-input mono"
                                      type="password"
                                      placeholder="sk-..."
                                      value={inlineDraft.apiKey}
                                      onInput={(e) =>
                                        (inlineDraft.apiKey = (e.target as HTMLInputElement).value)
                                      }
                                    />
                                  </label>
                                </>
                              ) : (
                                <>
                                  <label class="wh-field">
                                    <span class="wh-field-label">CLI 命令或可执行文件路径</span>
                                    <input
                                      class="wh-input mono"
                                      placeholder="自动从 PATH 探测，或填写绝对路径"
                                      value={inlineDraft.binaryOverride}
                                      onInput={(e) =>
                                        (inlineDraft.binaryOverride = (e.target as HTMLInputElement).value)
                                      }
                                    />
                                  </label>
                                  <label class="wh-field">
                                    <span class="wh-field-label">命令行参数模板（custom-cli 可用 {"{{prompt}}"}）</span>
                                    <input
                                      class="wh-input mono"
                                      placeholder="例如 run {{prompt}}"
                                      value={inlineDraft.customArgs}
                                      onInput={(e) =>
                                        (inlineDraft.customArgs = (e.target as HTMLInputElement).value)
                                      }
                                    />
                                  </label>
                                </>
                              )}

                              <label class="wh-field">
                                <span class="wh-field-label">默认超时（秒）</span>
                                <input
                                  class="wh-input tabular"
                                  type="number"
                                  min={15}
                                  max={1800}
                                  value={inlineDraft.defaultTimeoutSec}
                                  onInput={(e) =>
                                    (inlineDraft.defaultTimeoutSec = Number((e.target as HTMLInputElement).value) || 240)
                                  }
                                />
                              </label>
                              <label class="wh-field">
                                <span class="wh-field-label">最大并发数</span>
                                <input
                                  class="wh-input tabular"
                                  type="number"
                                  min={1}
                                  max={16}
                                  value={inlineDraft.maxConcurrency}
                                  onInput={(e) =>
                                    (inlineDraft.maxConcurrency = Number((e.target as HTMLInputElement).value) || 2)
                                  }
                                />
                              </label>
                            </div>

                            {allCandidateModels.length > 0 && (
                              <div class="wh-field">
                                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                                  <span class="wh-field-label">
                                    常用模型显隐（{inlineDraft.enabledModels.length > 0 ? `已选 ${inlineDraft.enabledModels.length} 个` : '未筛选，显示全部'}）
                                  </span>
                                  {inlineDraft.enabledModels.length > 0 && (
                                    <button
                                      type="button"
                                      class="wh-pill-btn is-ghost"
                                      style="height:22px;padding:0 7px;font-size:11px;"
                                      onClick={() => (inlineDraft.enabledModels = [])}
                                    >
                                      显示全部
                                    </button>
                                  )}
                                </div>
                                <div style="display:flex;flex-wrap:wrap;gap:5px;max-height:112px;overflow-y:auto;padding-top:2px;">
                                  {allCandidateModels.map((m) => {
                                    const pinned = inlineDraft.enabledModels.includes(m.value);
                                    return (
                                      <button
                                        key={m.value}
                                        type="button"
                                        class={`wh-pill-btn ${pinned ? 'is-primary' : ''}`}
                                        style="height:24px;padding:0 8px;font-size:11.5px;"
                                        onClick={() => toggleInlineModelPin(m.value)}
                                      >
                                        {pinned && <Check size={11} />}
                                        <span class="mono">{m.value}</span>
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            )}

                            <div class="wh-editor-foot">
                              <button
                                type="button"
                                class="wh-pill-btn is-danger"
                                onClick={() => removeEngine(eng)}
                              >
                                <Trash2 size={12} />
                                <span>移除引擎</span>
                              </button>
                              <div style="display:flex;gap:6px;">
                                <button
                                  type="button"
                                  class="wh-pill-btn"
                                  onClick={() => (expandedEngineId.value = '')}
                                >
                                  取消
                                </button>
                                <button
                                  type="button"
                                  class="wh-pill-btn is-primary"
                                  disabled={savingInline.value}
                                  onClick={() => saveInlineEditor(eng)}
                                >
                                  <Check size={12} />
                                  <span>{savingInline.value ? '保存中…' : '保存更改'}</span>
                                </button>
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </GroupedList>
            )}

            {/* Section 2: Local Discovery — Ready */}
            {showDiscover && (
              <>
                <GroupedList
                  title="本地探索 · 已就绪"
                  count={readyDiscovery.value.length}
                  hint="自动发现本机 Agent CLI、本地推理服务与环境变量 Key"
                >
                  {readyDiscovery.value.length === 0 ? (
                    <QuietEmptyState
                      title="本机暂未检测到可直接接入的工具"
                      description="你可以安装任意主流 Coding Agent CLI（Claude Code / Codex / Gemini / OpenCode / Aider 等）、启动 Ollama/LM Studio，或点击「接入 API」手动配置。"
                    />
                  ) : (
                    readyDiscovery.value.map((item) => (
                      <SettingRow
                        key={item.id}
                        title={item.displayName}
                        subtitle={`${item.version || 'ready'}${item.binary ? ` · ${item.binary}` : ''}`}
                      >
                        {{
                          icon: () => renderDiscoveryIcon(item),
                          badges: () => (
                            <>
                              <span class="wh-tag">{discoveryCategoryLabel(item.category)}</span>
                              <StatusBadge tone="ok" label="可接入" />
                            </>
                          ),
                          controls: () => (
                            <>
                              {item.detectedModels && item.detectedModels.length > 0 && (
                                <select
                                  class="wh-select"
                                  style="height:26px;max-width:168px;font-size:11.5px;"
                                  value={selectedServiceModel[item.id] || item.detectedModels[0]}
                                  onChange={(e) =>
                                    (selectedServiceModel[item.id] = (e.target as HTMLSelectElement).value)
                                  }
                                >
                                  {item.detectedModels.map((m) => (
                                    <option key={m} value={m}>
                                      {m}
                                    </option>
                                  ))}
                                </select>
                              )}
                              {item.onboarded ? (
                                <span class="wh-status is-ok">
                                  <Check size={11} />
                                  <span>已接入</span>
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  class="wh-pill-btn is-primary"
                                  style="height:26px;"
                                  disabled={onboardingId.value === item.id}
                                  onClick={() => onboardDiscovered(item)}
                                >
                                  <Plus size={12} />
                                  <span>{onboardingId.value === item.id ? '接入中…' : '一键接入'}</span>
                                </button>
                              )}
                            </>
                          ),
                        }}
                      </SettingRow>
                    ))
                  )}
                </GroupedList>

                {/* Needs Auth / Needs Model */}
                {needsAuthDiscovery.value.length > 0 && (
                  <GroupedList
                    title="已安装 · 需先登录或拉取模型"
                    count={needsAuthDiscovery.value.length}
                  >
                    {needsAuthDiscovery.value.map((item) => (
                      <SettingRow
                        key={item.id}
                        title={item.displayName}
                        subtitle={item.authHint || item.binary || ''}
                      >
                        {{
                          icon: () => renderDiscoveryIcon(item),
                          badges: () => <StatusBadge tone="warn" label="待登录" />,
                          controls: () => (
                            <>
                              {item.setupCommand && (
                                <button
                                  type="button"
                                  class="wh-pill-btn"
                                  style="height:26px;"
                                  onClick={() => copyCmd(item.setupCommand!)}
                                >
                                  <Copy size={12} />
                                  <span class="mono">{item.setupCommand}</span>
                                </button>
                              )}
                              {!item.onboarded && (
                                <button
                                  type="button"
                                  class="wh-pill-btn is-ghost"
                                  style="height:26px;"
                                  disabled={onboardingId.value === item.id}
                                  onClick={() => onboardDiscovered(item)}
                                >
                                  仍要接入
                                </button>
                              )}
                            </>
                          ),
                        }}
                      </SettingRow>
                    ))}
                  </GroupedList>
                )}

                {/* Folded Uninstalled Ecosystem Tools */}
                {notInstalledDiscovery.value.length > 0 && (
                  <details class="wh-fold">
                    <summary>
                      <span>
                        未在本机检测到的支持工具（{notInstalledDiscovery.value.length} 款，展开查看安装方式）
                      </span>
                      <ChevronDown size={14} />
                    </summary>
                    <div>
                      {notInstalledDiscovery.value.map((item) => (
                        <SettingRow
                          key={item.id}
                          title={item.displayName}
                          subtitle={item.authHint || item.notes || ''}
                        >
                          {{
                            icon: () => renderDiscoveryIcon(item),
                            badges: () => <span class="wh-tag">{discoveryCategoryLabel(item.category)}</span>,
                            controls: () =>
                              item.setupCommand ? (
                                <button
                                  type="button"
                                  class="wh-pill-btn is-ghost"
                                  style="height:26px;"
                                  onClick={() => copyCmd(item.setupCommand!)}
                                >
                                  <Copy size={12} />
                                  <span>复制命令</span>
                                </button>
                              ) : (
                                <span class="wh-tag">未安装</span>
                              ),
                          }}
                        </SettingRow>
                      ))}
                    </div>
                  </details>
                )}
              </>
            )}

            {/* Quiet System Built-in Footer Row */}
            {showConfigured && deterministicEngine.value && (
              <GroupedList title="系统内部引擎" hint="用于确定性规则扫描与自动验收，不消耗 Token">
                <SettingRow
                  title={deterministicEngine.value.displayName}
                  subtitle={deterministicEngine.value.config.notes || '零幻觉确定性规则与命令门禁'}
                >
                  {{
                    icon: () => <ShieldCheck size={14} />,
                    badges: () => (
                      <>
                        <span class="wh-tag">系统内置</span>
                        <StatusBadge tone="ok" label="运行中" />
                      </>
                    ),
                  }}
                </SettingRow>
              </GroupedList>
            )}
          </div>

          {/* Add API + Key Modal (Magpie style) */}
          {apiModalOpen.value && (
            <div
              class="wh-modal-backdrop"
              onClick={(e) => {
                if (e.target === e.currentTarget) apiModalOpen.value = false;
              }}
            >
              <div class="wh-modal" role="dialog" aria-modal="true" aria-label="接入 API 引擎">
                <div class="wh-modal-head">
                  <div class="wh-modal-title">
                    接入云端 / 兼容 API（{apiForm.adapterKind === 'anthropic' ? 'Anthropic 原生协议' : 'OpenAI 兼容协议'}）
                  </div>
                  <button
                    type="button"
                    class="wh-icon-btn"
                    onClick={() => (apiModalOpen.value = false)}
                  >
                    <X size={15} />
                  </button>
                </div>

                <div class="wh-modal-body">
                  <div style="display:flex;flex-wrap:wrap;gap:6px;">
                    {API_PRESETS.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        class={`wh-pill-btn ${apiForm.preset === p.id ? 'is-primary' : ''}`}
                        style="height:26px;"
                        onClick={() => applyApiPreset(p.id)}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                  {(() => {
                    const curPreset = API_PRESETS.find((x) => x.id === apiForm.preset);
                    return curPreset?.hint ? (
                      <div style="font-size:11.5px;color:var(--text-muted);padding:0 2px;">
                        {curPreset.hint}
                      </div>
                    ) : null;
                  })()}

                  <div class="wh-list">
                    <div class="wh-editor" style="background:var(--bg-surface);">
                      <div class="wh-editor-grid">
                        <label class="wh-field">
                          <span class="wh-field-label">显示名称</span>
                          <input
                            class="wh-input"
                            value={apiForm.displayName}
                            onInput={(e) => (apiForm.displayName = (e.target as HTMLInputElement).value)}
                          />
                        </label>
                        <label class="wh-field">
                          <span class="wh-field-label">默认模型</span>
                          <div style="display:flex;gap:6px;">
                            <input
                              class="wh-input mono"
                              style="flex:1;"
                              list="wh-api-model-list"
                              value={apiForm.defaultModel}
                              onInput={(e) => (apiForm.defaultModel = (e.target as HTMLInputElement).value)}
                            />
                            <datalist id="wh-api-model-list">
                              {apiForm.availableModels.map((m) => (
                                <option key={m} value={m} />
                              ))}
                            </datalist>
                            <button
                              type="button"
                              class="wh-pill-btn"
                              disabled={fetchingModels.value}
                              onClick={handleFetchModels}
                            >
                              {fetchingModels.value ? '拉取中' : '拉取模型'}
                            </button>
                          </div>
                        </label>
                      </div>

                      <label class="wh-field">
                        <span class="wh-field-label">Base URL</span>
                        <input
                          class="wh-input mono"
                          placeholder="https://api.deepseek.com/v1"
                          value={apiForm.baseUrl}
                          onInput={(e) => (apiForm.baseUrl = (e.target as HTMLInputElement).value)}
                        />
                      </label>

                      <label class="wh-field">
                        <span class="wh-field-label">API Key（本地加密落库，不回显）</span>
                        <div style="display:flex;gap:6px;">
                          <input
                            class="wh-input mono"
                            style="flex:1;"
                            type={showKeyPlain.value ? 'text' : 'password'}
                            placeholder="sk-..."
                            value={apiForm.apiKey}
                            onInput={(e) => (apiForm.apiKey = (e.target as HTMLInputElement).value)}
                          />
                          <button
                            type="button"
                            class="wh-pill-btn"
                            onClick={() => (showKeyPlain.value = !showKeyPlain.value)}
                          >
                            {showKeyPlain.value ? '隐藏' : '显示'}
                          </button>
                        </div>
                      </label>

                      <div class="wh-editor-grid">
                        <label class="wh-field">
                          <span class="wh-field-label">默认超时（秒）</span>
                          <input
                            class="wh-input tabular"
                            type="number"
                            min={15}
                            max={1800}
                            value={apiForm.defaultTimeoutSec}
                            onInput={(e) =>
                              (apiForm.defaultTimeoutSec = Number((e.target as HTMLInputElement).value) || 180)
                            }
                          />
                        </label>
                        <label class="wh-field">
                          <span class="wh-field-label">最大并发</span>
                          <input
                            class="wh-input tabular"
                            type="number"
                            min={1}
                            max={16}
                            value={apiForm.maxConcurrency}
                            onInput={(e) =>
                              (apiForm.maxConcurrency = Number((e.target as HTMLInputElement).value) || 3)
                            }
                          />
                        </label>
                      </div>

                      {draftTestResult.value && (
                        <div
                          style={`font-size:12px;color:${
                            draftTestResult.value.ok ? 'var(--success)' : 'var(--danger)'
                          };`}
                        >
                          {draftTestResult.value.ok
                            ? `连通成功（${(draftTestResult.value.latencyMs / 1000).toFixed(1)}s）`
                            : `测试失败：${draftTestResult.value.error}`}
                        </div>
                      )}

                      <div class="wh-editor-foot">
                        <button
                          type="button"
                          class="wh-pill-btn"
                          disabled={draftTesting.value}
                          onClick={testApiDraft}
                        >
                          <Zap size={12} />
                          <span>{draftTesting.value ? '测试中…' : '测试连通性'}</span>
                        </button>
                        <div style="display:flex;gap:6px;">
                          <button
                            type="button"
                            class="wh-pill-btn"
                            onClick={() => (apiModalOpen.value = false)}
                          >
                            取消
                          </button>
                          <button
                            type="button"
                            class="wh-pill-btn is-primary"
                            disabled={savingApi.value}
                            onClick={saveApiEngine}
                          >
                            {savingApi.value ? '保存中…' : '确认接入'}
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Add Custom CLI Modal (Magpie style) */}
          {cliModalOpen.value && (
            <div
              class="wh-modal-backdrop"
              onClick={(e) => {
                if (e.target === e.currentTarget) cliModalOpen.value = false;
              }}
            >
              <div class="wh-modal" role="dialog" aria-modal="true" aria-label="添加自定义 CLI">
                <div class="wh-modal-head">
                  <div class="wh-modal-title">添加自定义本机 CLI 引擎</div>
                  <button
                    type="button"
                    class="wh-icon-btn"
                    onClick={() => (cliModalOpen.value = false)}
                  >
                    <X size={15} />
                  </button>
                </div>

                <div class="wh-modal-body">
                  <div class="wh-list">
                    <div class="wh-editor" style="background:var(--bg-surface);">
                      <div class="wh-editor-grid">
                        <label class="wh-field">
                          <span class="wh-field-label">显示名称</span>
                          <input
                            class="wh-input"
                            placeholder="例如：My Custom Agent"
                            value={cliForm.displayName}
                            onInput={(e) => (cliForm.displayName = (e.target as HTMLInputElement).value)}
                          />
                        </label>
                        <label class="wh-field">
                          <span class="wh-field-label">可执行命令或路径</span>
                          <input
                            class="wh-input mono"
                            placeholder="例如：opencode 或 /usr/local/bin/my-agent"
                            value={cliForm.binaryOverride}
                            onInput={(e) => (cliForm.binaryOverride = (e.target as HTMLInputElement).value)}
                          />
                        </label>
                      </div>

                      <label class="wh-field">
                        <span class="wh-field-label">参数模板（支持 {"{{prompt}}"} / {"{{cwd}}"} / {"{{model}}"}，留空走 stdin）</span>
                        <input
                          class="wh-input mono"
                          placeholder="例如：run {{prompt}}"
                          value={cliForm.customArgs}
                          onInput={(e) => (cliForm.customArgs = (e.target as HTMLInputElement).value)}
                        />
                      </label>

                      <div class="wh-editor-grid">
                        <label class="wh-field">
                          <span class="wh-field-label">默认模型标识</span>
                          <input
                            class="wh-input mono"
                            value={cliForm.defaultModel}
                            onInput={(e) => (cliForm.defaultModel = (e.target as HTMLInputElement).value)}
                          />
                        </label>
                        <label class="wh-field">
                          <span class="wh-field-label">默认超时（秒）</span>
                          <input
                            class="wh-input tabular"
                            type="number"
                            min={15}
                            max={1800}
                            value={cliForm.defaultTimeoutSec}
                            onInput={(e) =>
                              (cliForm.defaultTimeoutSec = Number((e.target as HTMLInputElement).value) || 240)
                            }
                          />
                        </label>
                      </div>

                      {cliDraftTestResult.value && (
                        <div
                          style={`font-size:12px;color:${
                            cliDraftTestResult.value.ok ? 'var(--success)' : 'var(--danger)'
                          };`}
                        >
                          {cliDraftTestResult.value.ok
                            ? `连通成功（${(cliDraftTestResult.value.latencyMs / 1000).toFixed(1)}s）`
                            : `测试失败：${cliDraftTestResult.value.error}`}
                        </div>
                      )}

                      <div class="wh-editor-foot">
                        <button
                          type="button"
                          class="wh-pill-btn"
                          disabled={cliDraftTesting.value}
                          onClick={testCliDraft}
                        >
                          <Zap size={12} />
                          <span>{cliDraftTesting.value ? '测试中…' : '测试连通性'}</span>
                        </button>
                        <div style="display:flex;gap:6px;">
                          <button
                            type="button"
                            class="wh-pill-btn"
                            onClick={() => (cliModalOpen.value = false)}
                          >
                            取消
                          </button>
                          <button
                            type="button"
                            class="wh-pill-btn is-primary"
                            disabled={savingCli.value}
                            onClick={saveCustomCli}
                          >
                            {savingCli.value ? '保存中…' : '确认添加'}
                          </button>
                        </div>
                      </div>
                    </div>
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
