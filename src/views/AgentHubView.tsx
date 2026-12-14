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
import { t, tx } from '../i18n';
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

function getApiPresets(): ApiPreset[] {
  return [
    {
      id: 'anthropic',
      label: tx('Anthropic (Claude 原生)', 'Anthropic (Native Claude)'),
      adapterKind: 'anthropic',
      baseUrl: 'https://api.anthropic.com',
      defaultModel: 'claude-sonnet-4-20250514',
      needsKey: true,
      hint: tx(
        '原生 Anthropic Messages 协议（x-api-key），支持 Claude 流式思考链',
        'Native Anthropic Messages API (x-api-key) with Claude streaming thinking support',
      ),
    },
    {
      id: 'deepseek',
      label: 'DeepSeek',
      adapterKind: 'openai-compatible',
      baseUrl: 'https://api.deepseek.com/v1',
      defaultModel: 'deepseek-reasoner',
      needsKey: true,
      hint: tx(
        '支持 deepseek-reasoner（原生流式思考链）与 deepseek-chat',
        'Supports deepseek-reasoner (native streaming reasoning) and deepseek-chat',
      ),
    },
    {
      id: 'openai',
      label: 'OpenAI',
      adapterKind: 'openai-compatible',
      baseUrl: 'https://api.openai.com/v1',
      defaultModel: 'gpt-4o',
      needsKey: true,
      hint: tx(
        '标准 OpenAI 官方接口，支持 gpt-4o / o3-mini / gpt-5 等',
        'Official OpenAI API supporting gpt-4o, o3-mini, gpt-5, etc.',
      ),
    },
    {
      id: 'azure-openai',
      label: 'Azure OpenAI',
      adapterKind: 'openai-compatible',
      baseUrl: 'https://<your-resource>.openai.azure.com',
      defaultModel: 'gpt-4o',
      needsKey: true,
      hint: tx(
        'Base URL 填资源根地址，默认模型填 Deployment Name，自动走 api-key 认证与 deployments 路径',
        'Use your resource root as Base URL and Deployment Name as default model (uses api-key header & deployments path)',
      ),
    },
    {
      id: 'gemini',
      label: 'Google Gemini',
      adapterKind: 'openai-compatible',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
      defaultModel: 'gemini-2.5-pro',
      needsKey: true,
      hint: tx('Google Gemini 官方 OpenAI 兼容端点', 'Official Google Gemini OpenAI-compatible endpoint'),
    },
    {
      id: 'qwen',
      label: tx('通义千问 (DashScope)', 'Qwen (DashScope)'),
      adapterKind: 'openai-compatible',
      baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
      defaultModel: 'qwen-plus',
      needsKey: true,
      hint: tx('阿里云百炼 OpenAI 兼容端点', 'Alibaba Cloud DashScope OpenAI-compatible endpoint'),
    },
    {
      id: 'moonshot',
      label: tx('月之暗面 (Kimi)', 'Moonshot (Kimi)'),
      adapterKind: 'openai-compatible',
      baseUrl: 'https://api.moonshot.cn/v1',
      defaultModel: 'kimi-k2-0711-preview',
      needsKey: true,
      hint: tx('Moonshot Kimi 官方 OpenAI 兼容接口', 'Official Moonshot Kimi OpenAI-compatible API'),
    },
    {
      id: 'zhipu',
      label: tx('智谱 GLM (BigModel)', 'Zhipu GLM (BigModel)'),
      adapterKind: 'openai-compatible',
      baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
      defaultModel: 'glm-4-plus',
      needsKey: true,
      hint: tx('智谱开放平台 GLM 系列模型接口', 'Zhipu BigModel GLM API endpoint'),
    },
    {
      id: 'volcengine',
      label: tx('火山方舟 (豆包 / Ark)', 'Volcengine Ark (Doubao)'),
      adapterKind: 'openai-compatible',
      baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
      defaultModel: 'doubao-1-5-pro-32k-250115',
      needsKey: true,
      hint: tx(
        '字节跳动火山方舟接口（模型填推理接入点 ID 或官方模型名）',
        'ByteDance Volcengine Ark API (enter endpoint ID or official model name)',
      ),
    },
    {
      id: 'minimax',
      label: 'MiniMax',
      adapterKind: 'openai-compatible',
      baseUrl: 'https://api.minimax.chat/v1',
      defaultModel: 'MiniMax-Text-01',
      needsKey: true,
      hint: tx('MiniMax 开放平台 OpenAI 兼容端点', 'MiniMax OpenAI-compatible endpoint'),
    },
    {
      id: 'siliconflow',
      label: tx('硅基流动 (SiliconFlow)', 'SiliconFlow'),
      adapterKind: 'openai-compatible',
      baseUrl: 'https://api.siliconflow.cn/v1',
      defaultModel: 'deepseek-ai/DeepSeek-R1',
      needsKey: true,
      hint: tx(
        '国内低延迟聚合平台，支持 DeepSeek-R1 / Qwen / GLM 等模型',
        'Low-latency aggregator supporting DeepSeek-R1, Qwen, GLM, etc.',
      ),
    },
    {
      id: 'openrouter',
      label: 'OpenRouter',
      adapterKind: 'openai-compatible',
      baseUrl: 'https://openrouter.ai/api/v1',
      defaultModel: 'anthropic/claude-3.7-sonnet',
      needsKey: true,
      hint: tx('一站式路由 Claude / Gemini / GPT / DeepSeek', 'Unified router for Claude, Gemini, GPT, DeepSeek'),
    },
    {
      id: 'xai',
      label: 'xAI (Grok)',
      adapterKind: 'openai-compatible',
      baseUrl: 'https://api.x.ai/v1',
      defaultModel: 'grok-3',
      needsKey: true,
      hint: tx('xAI Grok 官方 OpenAI 兼容接口', 'Official xAI Grok OpenAI-compatible API'),
    },
    {
      id: 'groq',
      label: 'Groq',
      adapterKind: 'openai-compatible',
      baseUrl: 'https://api.groq.com/openai/v1',
      defaultModel: 'llama-3.3-70b-versatile',
      needsKey: true,
      hint: tx('极速推理平台，适合高频轻量任务', 'Ultra-fast inference platform for high-frequency lightweight tasks'),
    },
    {
      id: 'together',
      label: 'Together AI',
      adapterKind: 'openai-compatible',
      baseUrl: 'https://api.together.xyz/v1',
      defaultModel: 'deepseek-ai/DeepSeek-R1',
      needsKey: true,
      hint: tx('开源大模型托管平台', 'Open-source LLM hosting platform'),
    },
    {
      id: 'ollama',
      label: tx('Ollama 本地', 'Ollama Local'),
      adapterKind: 'openai-compatible',
      baseUrl: 'http://127.0.0.1:11434/v1',
      defaultModel: 'qwen2.5-coder:7b',
      needsKey: false,
      hint: tx('本机 Ollama OpenAI 兼容接口，无需 API Key', 'Local Ollama OpenAI-compatible endpoint (no API Key required)'),
    },
    {
      id: 'custom',
      label: tx('自定义兼容接口', 'Custom Compatible API'),
      adapterKind: 'openai-compatible',
      baseUrl: '',
      defaultModel: '',
      needsKey: true,
      hint: tx(
        '任意兼容 OpenAI /v1/chat/completions 协议的企业网关、代理或自建服务',
        'Any OpenAI /v1/chat/completions compatible gateway, proxy, or self-hosted endpoint',
      ),
    },
  ];
}

function sourceLabel(src: EngineHealthInfo['source']): string {
  if (src === 'api') return 'API + Key';
  if (src === 'discovered') return tx('本地探索', 'Discovered');
  if (src === 'custom') return tx('自定义 CLI', 'Custom CLI');
  return tx('系统内置', 'Built-in');
}

function discoveryCategoryLabel(cat: LocalDiscoveryItem['category']): string {
  if (cat === 'local-service') return tx('本地服务', 'Local Service');
  if (cat === 'env-api') return tx('环境变量 Key', 'Env API Key');
  return tx('本机 CLI', 'Local CLI');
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
      displayName: '',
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
          store.showToast(
            tx(`本机扫描完成：发现 ${count} 个就绪工具`, `Local scan complete: ${count} ready tool(s) found`),
          );
        }
      } catch (err) {
        if (!silent) {
          store.showToast(tx(`扫描失败：${(err as Error).message}`, `Scan failed: ${(err as Error).message}`));
        }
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
        store.showToast(
          tx(
            `已保存「${inlineDraft.displayName || eng.displayName}」`,
            `Saved "${inlineDraft.displayName || eng.displayName}"`,
          ),
        );
      } catch (err) {
        store.showToast(tx(`保存失败：${(err as Error).message}`, `Save failed: ${(err as Error).message}`));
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
        store.showToast(tx(`已切换模型为 ${nextModel}`, `Switched model to ${nextModel}`));
      } catch (err) {
        store.showToast(tx(`切换模型失败：${(err as Error).message}`, `Failed to switch model: ${(err as Error).message}`));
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
            ? tx(`已刷新 ${res.models.length} 个可用模型`, `Refreshed ${res.models.length} available model(s)`)
            : tx('未探测到额外动态模型，已展示默认预设', 'No extra dynamic models detected; showing default presets'),
        );
      } catch (err) {
        store.showToast(
          tx(`刷新模型失败：${(err as Error).message}`, `Failed to refresh models: ${(err as Error).message}`),
        );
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
            tx(
              `「${eng.displayName}」连通正常（${(res.latencyMs / 1000).toFixed(1)}s${res.firstTokenMs ? ` · 首字 ${res.firstTokenMs}ms` : ''}）`,
              `"${eng.displayName}" connected (${(res.latencyMs / 1000).toFixed(1)}s${res.firstTokenMs ? ` · TTFT ${res.firstTokenMs}ms` : ''})`,
            ),
          );
        } else {
          store.showToast(
            tx(
              `「${eng.displayName}」测试失败：${res.error || '未知错误'}`,
              `"${eng.displayName}" test failed: ${res.error || 'Unknown error'}`,
            ),
            4500,
          );
        }
      } catch (err) {
        testResults[eng.engine] = {
          ok: false,
          engine: eng.engine,
          latencyMs: 0,
          error: (err as Error).message,
        };
        store.showToast(tx(`测试异常：${(err as Error).message}`, `Test error: ${(err as Error).message}`));
      } finally {
        testingMap[eng.engine] = false;
      }
    }

    async function handleSetPrimary(eng: EngineHealthInfo) {
      settingPrimaryId.value = eng.engine;
      try {
        await store.setPrimaryEngine(eng.engine);
      } catch (err) {
        store.showToast(
          tx(`设置主 Agent 失败：${(err as Error).message}`, `Failed to set primary agent: ${(err as Error).message}`),
        );
      } finally {
        settingPrimaryId.value = '';
      }
    }

    async function removeEngine(eng: EngineHealthInfo) {
      const boundCount = store.specialists.value.filter((s) => s.engine === eng.engine).length;
      const msg =
        boundCount > 0
          ? tx(
              `当前有 ${boundCount} 位角色绑定了「${eng.displayName}」，移除后请在角色管理中切换其他引擎。`,
              `${boundCount} role(s) are currently bound to "${eng.displayName}". Reassign them in Roles after removal.`,
            )
          : tx(
              `确认从已接入列表移除「${eng.displayName}」？后续可随时重新扫描或手动接入。`,
              `Remove "${eng.displayName}" from configured engines? You can re-scan or add it again anytime.`,
            );
      const ok = await confirmAction({
        title: tx(`移除引擎「${eng.displayName}」`, `Remove Engine "${eng.displayName}"`),
        content: msg,
        okText: tx('确认移除', 'Remove'),
      });
      if (!ok) return;
      try {
        await systemApi.deleteDeviceEngine(eng.engine);
        if (expandedEngineId.value === eng.engine) expandedEngineId.value = '';
        await Promise.all([store.refreshToolchain(), store.refreshLocalDiscovery()]);
        store.showToast(tx(`已移除「${eng.displayName}」`, `Removed "${eng.displayName}"`));
      } catch (err) {
        store.showToast(tx(`移除失败：${(err as Error).message}`, `Remove failed: ${(err as Error).message}`));
      }
    }

    async function onboardDiscovered(item: LocalDiscoveryItem) {
      onboardingId.value = item.id;
      try {
        const chosenModel = selectedServiceModel[item.id] || item.detectedModels?.[0] || item.defaultModel;
        await systemApi.onboardLocalTool(item, chosenModel);
        await Promise.all([store.refreshToolchain(), store.refreshLocalDiscovery()]);
        store.showToast(tx(`已接入「${item.displayName}」`, `Connected "${item.displayName}"`));
      } catch (err) {
        store.showToast(tx(`接入失败：${(err as Error).message}`, `Connect failed: ${(err as Error).message}`));
      } finally {
        onboardingId.value = '';
      }
    }

    async function copyCmd(cmd: string) {
      try {
        await navigator.clipboard.writeText(cmd);
        store.showToast(tx(`已复制：${cmd}`, `Copied: ${cmd}`));
      } catch {
        store.showToast(tx(`请在终端执行：${cmd}`, `Run in terminal: ${cmd}`));
      }
    }

    function applyApiPreset(presetId: string) {
      const presets = getApiPresets();
      const p = presets.find((x) => x.id === presetId) || presets[presets.length - 1];
      apiForm.preset = p.id;
      apiForm.adapterKind = p.adapterKind;
      apiForm.displayName =
        p.id === 'custom' ? tx('自定义 OpenAI 兼容 API', 'Custom OpenAI-Compatible API') : p.label;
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
        store.showToast(tx('请先填写 Base URL', 'Please enter Base URL first'));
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
          store.showToast(tx(`已拉取 ${res.models.length} 个模型`, `Fetched ${res.models.length} model(s)`));
        } else {
          store.showToast(
            res.error
              ? tx(`拉取失败：${res.error}`, `Fetch failed: ${res.error}`)
              : tx('接口未返回模型列表，可手动填写', 'No model list returned; enter model name manually'),
          );
        }
      } catch (err) {
        store.showToast(tx(`拉取异常：${(err as Error).message}`, `Fetch error: ${(err as Error).message}`));
      } finally {
        fetchingModels.value = false;
      }
    }

    async function testApiDraft() {
      if (!apiForm.baseUrl.trim()) {
        store.showToast(tx('请先填写 Base URL', 'Please enter Base URL first'));
        return;
      }
      draftTesting.value = true;
      draftTestResult.value = null;
      try {
        draftTestResult.value = await systemApi.testEngineConfig({
          displayName: apiForm.displayName.trim() || tx('API 测试', 'API Test'),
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
        store.showToast(tx('请填写名称与 Base URL', 'Please enter display name and Base URL'));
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
        store.showToast(tx(`已接入「${apiForm.displayName}」`, `Connected "${apiForm.displayName}"`));
      } catch (err) {
        store.showToast(tx(`保存失败：${(err as Error).message}`, `Save failed: ${(err as Error).message}`));
      } finally {
        savingApi.value = false;
      }
    }

    async function testCliDraft() {
      if (!cliForm.binaryOverride.trim()) {
        store.showToast(tx('请先填写 CLI 命令或路径', 'Please enter a CLI command or path first'));
        return;
      }
      cliDraftTesting.value = true;
      cliDraftTestResult.value = null;
      try {
        cliDraftTestResult.value = await systemApi.testEngineConfig({
          displayName: cliForm.displayName.trim() || tx('CLI 测试', 'CLI Test'),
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
        store.showToast(tx('请填写显示名称与 CLI 命令/路径', 'Please enter display name and CLI command/path'));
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
        store.showToast(tx('已添加自定义 CLI 引擎', 'Custom CLI engine added'));
      } catch (err) {
        store.showToast(tx(`添加失败：${(err as Error).message}`, `Add failed: ${(err as Error).message}`));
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
      const apiPresets = getApiPresets();

      return (
        <div style="flex:1;min-width:0;height:100%;overflow-y:auto;">
          <div class="wh-page" style="max-width:none;">
            {/* Magpie-style quiet sub-tabs + compact action bar */}
            <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
              <div class="wh-subtabs" style="border-bottom:none;">
                <button
                  type="button"
                  class={`wh-subtab ${activeSubtab.value === 'all' ? 'is-active' : ''}`}
                  onClick={() => (activeSubtab.value = 'all')}
                >
                  {tx('总览', 'Overview')}
                </button>
                <button
                  type="button"
                  class={`wh-subtab ${activeSubtab.value === 'configured' ? 'is-active' : ''}`}
                  onClick={() => (activeSubtab.value = 'configured')}
                >
                  {tx(`已接入 (${aiEngines.value.length})`, `Connected (${aiEngines.value.length})`)}
                </button>
                <button
                  type="button"
                  class={`wh-subtab ${activeSubtab.value === 'discover' ? 'is-active' : ''}`}
                  onClick={() => (activeSubtab.value = 'discover')}
                >
                  {tx(`本地探索 (${discoveredActiveCount})`, `Local Discovery (${discoveredActiveCount})`)}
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
                  <span>{scanning.value ? tx('扫描中…', 'Scanning…') : tx('扫描本机', 'Scan Local')}</span>
                </button>
                <button
                  type="button"
                  class="wh-pill-btn is-primary"
                  onClick={() => openAddApiModal('deepseek')}
                >
                  <Plus size={13} />
                  <span>{tx('接入 API', 'Add API')}</span>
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
                  <span>{tx('自定义 CLI', 'Custom CLI')}</span>
                </button>
              </div>
            </div>

            {/* Section 1: Configured AI Agents (Magpie Grouped List + Inline Editor) */}
            {showConfigured && (
              <GroupedList
                title={tx('已接入 Agent', 'Connected Agents')}
                count={aiEngines.value.length}
                hint={tx('所有角色默认跟随「主 Agent」，也可单独绑定', 'Roles follow the Primary Agent by default, or can bind individually')}
              >
                {aiEngines.value.length === 0 ? (
                  <QuietEmptyState
                    title={tx('尚未接入任何 AI Agent', 'No AI Agents Connected')}
                    description={tx(
                      '本机已不再预置固定引擎。请从下方「本地探索」一键接入已安装的 Coding Agent / 本地模型，或点击右上角「接入 API」。',
                      'No hardcoded engines are preloaded. Connect installed Coding Agent CLIs or local models from Local Discovery below, or click Add API.',
                    )}
                  >
                    <div style="display:flex;gap:8px;justify-content:center;">
                      <button type="button" class="wh-pill-btn" onClick={() => runLocalScan(false)}>
                        <RefreshCw size={13} />
                        <span>{tx('扫描本机工具', 'Scan Local Tools')}</span>
                      </button>
                      <button type="button" class="wh-pill-btn is-primary" onClick={() => openAddApiModal('deepseek')}>
                        <Plus size={13} />
                        <span>{tx('接入 API', 'Add API')}</span>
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
                      eng.config.baseUrl || eng.binary || eng.version || tx('未探测到路径', 'Path not detected'),
                      tx(`超时 ${eng.config.defaultTimeoutSec || 240}s`, `Timeout ${eng.config.defaultTimeoutSec || 240}s`),
                      tx(`并发 ${eng.config.maxConcurrency || 2}`, `Concurrency ${eng.config.maxConcurrency || 2}`),
                    ].filter(Boolean);

                    return (
                      <div key={eng.engine}>
                        <SettingRow title={eng.displayName} subtitle={subtitleParts.join(' · ')}>
                          {{
                            icon: () => renderEngineIcon(eng),
                            badges: () => (
                              <>
                                {eng.isPrimary && <span class="wh-tag is-brand">{tx('主 Agent', 'Primary')}</span>}
                                <span class="wh-tag">{sourceLabel(eng.source)}</span>
                                <StatusBadge
                                  tone={eng.available ? 'ok' : 'err'}
                                  label={eng.available ? tx('就绪', 'Ready') : tx('不可用', 'Unavailable')}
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
                                    ? tx(
                                        `连通成功 · ${(testRes.latencyMs / 1000).toFixed(1)}s${
                                          testRes.firstTokenMs ? ` · 首字 ${testRes.firstTokenMs}ms` : ''
                                        }`,
                                        `Connected · ${(testRes.latencyMs / 1000).toFixed(1)}s${
                                          testRes.firstTokenMs ? ` · TTFT ${testRes.firstTokenMs}ms` : ''
                                        }`,
                                      )
                                    : tx(
                                        `测试失败：${testRes.error || '未知错误'}`,
                                        `Test failed: ${testRes.error || 'Unknown error'}`,
                                      )}
                                </div>
                              ) : null,
                            controls: () => (
                              <>
                                <select
                                  class="wh-select"
                                  style="height:26px;max-width:168px;font-size:11.5px;"
                                  disabled={savingModelId.value === eng.engine}
                                  value={currentModel}
                                  title={tx('切换默认模型', 'Switch default model')}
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
                                  title={tx('刷新该引擎可用模型列表', 'Refresh available models for this engine')}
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
                                    title={tx('设为全局默认主 Agent', 'Set as global Primary Agent')}
                                    onClick={() => handleSetPrimary(eng)}
                                  >
                                    <Star size={12} />
                                    <span>{tx('设为主', 'Set Primary')}</span>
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
                                  <span>{testingMap[eng.engine] ? tx('测试中', 'Testing') : tx('测速', 'Test')}</span>
                                </button>
                                <button
                                  type="button"
                                  class={`wh-icon-btn ${isExpanded ? 'is-active' : ''}`}
                                  title={isExpanded ? tx('收起配置', 'Collapse settings') : tx('行内展开配置', 'Expand inline settings')}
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
                                <span class="wh-field-label">{tx('显示名称', 'Display Name')}</span>
                                <input
                                  class="wh-input"
                                  value={inlineDraft.displayName}
                                  onInput={(e) =>
                                    (inlineDraft.displayName = (e.target as HTMLInputElement).value)
                                  }
                                />
                              </label>
                              <label class="wh-field">
                                <span class="wh-field-label">{tx('默认模型', 'Default Model')}</span>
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
                                    <span class="wh-field-label">
                                      {tx('更新 API Key（留空保持不变）', 'Update API Key (leave blank to keep current)')}
                                    </span>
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
                                    <span class="wh-field-label">
                                      {tx('CLI 命令或可执行文件路径', 'CLI Command or Binary Path')}
                                    </span>
                                    <input
                                      class="wh-input mono"
                                      placeholder={tx('自动从 PATH 探测，或填写绝对路径', 'Auto-detected from PATH, or enter full path')}
                                      value={inlineDraft.binaryOverride}
                                      onInput={(e) =>
                                        (inlineDraft.binaryOverride = (e.target as HTMLInputElement).value)
                                      }
                                    />
                                  </label>
                                  <label class="wh-field">
                                    <span class="wh-field-label">
                                      {tx(
                                        '命令行参数模板（custom-cli 可用 {{prompt}}）',
                                        'CLI Args Template (supports {{prompt}} for custom-cli)',
                                      )}
                                    </span>
                                    <input
                                      class="wh-input mono"
                                      placeholder={tx('例如 run {{prompt}}', 'e.g. run {{prompt}}')}
                                      value={inlineDraft.customArgs}
                                      onInput={(e) =>
                                        (inlineDraft.customArgs = (e.target as HTMLInputElement).value)
                                      }
                                    />
                                  </label>
                                </>
                              )}

                              <label class="wh-field">
                                <span class="wh-field-label">{tx('默认超时（秒）', 'Default Timeout (sec)')}</span>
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
                                <span class="wh-field-label">{tx('最大并发数', 'Max Concurrency')}</span>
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
                                    {tx(
                                      `常用模型显隐（${inlineDraft.enabledModels.length > 0 ? `已选 ${inlineDraft.enabledModels.length} 个` : '未筛选，显示全部'}）`,
                                      `Pinned Models (${inlineDraft.enabledModels.length > 0 ? `${inlineDraft.enabledModels.length} selected` : 'showing all'})`,
                                    )}
                                  </span>
                                  {inlineDraft.enabledModels.length > 0 && (
                                    <button
                                      type="button"
                                      class="wh-pill-btn is-ghost"
                                      style="height:22px;padding:0 7px;font-size:11px;"
                                      onClick={() => (inlineDraft.enabledModels = [])}
                                    >
                                      {tx('显示全部', 'Show All')}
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
                                <span>{tx('移除引擎', 'Remove Engine')}</span>
                              </button>
                              <div style="display:flex;gap:6px;">
                                <button
                                  type="button"
                                  class="wh-pill-btn"
                                  onClick={() => (expandedEngineId.value = '')}
                                >
                                  {t('common.cancel')}
                                </button>
                                <button
                                  type="button"
                                  class="wh-pill-btn is-primary"
                                  disabled={savingInline.value}
                                  onClick={() => saveInlineEditor(eng)}
                                >
                                  <Check size={12} />
                                  <span>{savingInline.value ? t('common.saving') : tx('保存更改', 'Save Changes')}</span>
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
                  title={tx('本地探索 · 已就绪', 'Local Discovery · Ready')}
                  count={readyDiscovery.value.length}
                  hint={tx(
                    '自动发现本机 Agent CLI、本地推理服务与环境变量 Key',
                    'Auto-detects local Agent CLIs, local inference servers, and env API keys',
                  )}
                >
                  {readyDiscovery.value.length === 0 ? (
                    <QuietEmptyState
                      title={tx('本机暂未检测到可直接接入的工具', 'No Ready Local Tools Detected')}
                      description={tx(
                        '你可以安装任意主流 Coding Agent CLI（Claude Code / Codex / Gemini / OpenCode / Aider 等）、启动 Ollama/LM Studio，或点击「接入 API」手动配置。',
                        'Install any Coding Agent CLI (Claude Code, Codex, Gemini, OpenCode, Aider, etc.), start Ollama/LM Studio, or click Add API to configure manually.',
                      )}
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
                              <StatusBadge tone="ok" label={tx('可接入', 'Available')} />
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
                                  <span>{tx('已接入', 'Connected')}</span>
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
                                  <span>
                                    {onboardingId.value === item.id
                                      ? tx('接入中…', 'Connecting…')
                                      : tx('一键接入', 'Connect')}
                                  </span>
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
                    title={tx('已安装 · 需先登录或拉取模型', 'Installed · Sign In or Pull Model Required')}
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
                          badges: () => <StatusBadge tone="warn" label={tx('待登录', 'Auth Needed')} />,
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
                                  {tx('仍要接入', 'Connect Anyway')}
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
                        {tx(
                          `未在本机检测到的支持工具（${notInstalledDiscovery.value.length} 款，展开查看安装方式）`,
                          `Supported Tools Not Installed (${notInstalledDiscovery.value.length}, expand for setup)`,
                        )}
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
                                  <span>{tx('复制命令', 'Copy Command')}</span>
                                </button>
                              ) : (
                                <span class="wh-tag">{tx('未安装', 'Not Installed')}</span>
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
              <GroupedList
                title={tx('系统内部引擎', 'Built-in System Engine')}
                hint={tx('用于确定性规则扫描与自动验收，不消耗 Token', 'Used for deterministic rule scanning & verification; zero token cost')}
              >
                <SettingRow
                  title={deterministicEngine.value.displayName}
                  subtitle={
                    deterministicEngine.value.config.notes ||
                    tx('零幻觉确定性规则与命令门禁', 'Zero-hallucination deterministic rules & command gates')
                  }
                >
                  {{
                    icon: () => <ShieldCheck size={14} />,
                    badges: () => (
                      <>
                        <span class="wh-tag">{tx('系统内置', 'Built-in')}</span>
                        <StatusBadge tone="ok" label={tx('运行中', 'Active')} />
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
              <div class="wh-modal" role="dialog" aria-modal="true" aria-label={tx('接入 API 引擎', 'Add API Engine')}>
                <div class="wh-modal-head">
                  <div class="wh-modal-title">
                    {tx(
                      `接入云端 / 兼容 API（${apiForm.adapterKind === 'anthropic' ? 'Anthropic 原生协议' : 'OpenAI 兼容协议'}）`,
                      `Add Cloud / Compatible API (${apiForm.adapterKind === 'anthropic' ? 'Anthropic Native' : 'OpenAI-Compatible'})`,
                    )}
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
                    {apiPresets.map((p) => (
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
                    const curPreset = apiPresets.find((x) => x.id === apiForm.preset);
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
                          <span class="wh-field-label">{tx('显示名称', 'Display Name')}</span>
                          <input
                            class="wh-input"
                            value={apiForm.displayName}
                            onInput={(e) => (apiForm.displayName = (e.target as HTMLInputElement).value)}
                          />
                        </label>
                        <label class="wh-field">
                          <span class="wh-field-label">{tx('默认模型', 'Default Model')}</span>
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
                              {fetchingModels.value ? tx('拉取中', 'Fetching') : tx('拉取模型', 'Fetch Models')}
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
                        <span class="wh-field-label">
                          {tx('API Key（本地加密落库，不回显）', 'API Key (stored encrypted locally, never echoed)')}
                        </span>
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
                            {showKeyPlain.value ? tx('隐藏', 'Hide') : tx('显示', 'Show')}
                          </button>
                        </div>
                      </label>

                      <div class="wh-editor-grid">
                        <label class="wh-field">
                          <span class="wh-field-label">{tx('默认超时（秒）', 'Default Timeout (sec)')}</span>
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
                          <span class="wh-field-label">{tx('最大并发', 'Max Concurrency')}</span>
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
                            ? tx(
                                `连通成功（${(draftTestResult.value.latencyMs / 1000).toFixed(1)}s）`,
                                `Connected (${(draftTestResult.value.latencyMs / 1000).toFixed(1)}s)`,
                              )
                            : tx(
                                `测试失败：${draftTestResult.value.error}`,
                                `Test failed: ${draftTestResult.value.error}`,
                              )}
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
                          <span>{draftTesting.value ? tx('测试中…', 'Testing…') : tx('测试连通性', 'Test Connection')}</span>
                        </button>
                        <div style="display:flex;gap:6px;">
                          <button
                            type="button"
                            class="wh-pill-btn"
                            onClick={() => (apiModalOpen.value = false)}
                          >
                            {t('common.cancel')}
                          </button>
                          <button
                            type="button"
                            class="wh-pill-btn is-primary"
                            disabled={savingApi.value}
                            onClick={saveApiEngine}
                          >
                            {savingApi.value ? t('common.saving') : tx('确认接入', 'Connect')}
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
              <div class="wh-modal" role="dialog" aria-modal="true" aria-label={tx('添加自定义 CLI', 'Add Custom CLI')}>
                <div class="wh-modal-head">
                  <div class="wh-modal-title">{tx('添加自定义本机 CLI 引擎', 'Add Custom Local CLI Engine')}</div>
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
                          <span class="wh-field-label">{tx('显示名称', 'Display Name')}</span>
                          <input
                            class="wh-input"
                            placeholder={tx('例如：My Custom Agent', 'e.g. My Custom Agent')}
                            value={cliForm.displayName}
                            onInput={(e) => (cliForm.displayName = (e.target as HTMLInputElement).value)}
                          />
                        </label>
                        <label class="wh-field">
                          <span class="wh-field-label">{tx('可执行命令或路径', 'Executable Command or Path')}</span>
                          <input
                            class="wh-input mono"
                            placeholder={tx('例如：opencode 或 /usr/local/bin/my-agent', 'e.g. opencode or /usr/local/bin/my-agent')}
                            value={cliForm.binaryOverride}
                            onInput={(e) => (cliForm.binaryOverride = (e.target as HTMLInputElement).value)}
                          />
                        </label>
                      </div>

                      <label class="wh-field">
                        <span class="wh-field-label">
                          {tx(
                            '参数模板（支持 {{prompt}} / {{cwd}} / {{model}}，留空走 stdin）',
                            'Args Template (supports {{prompt}} / {{cwd}} / {{model}}; blank uses stdin)',
                          )}
                        </span>
                        <input
                          class="wh-input mono"
                          placeholder={tx('例如：run {{prompt}}', 'e.g. run {{prompt}}')}
                          value={cliForm.customArgs}
                          onInput={(e) => (cliForm.customArgs = (e.target as HTMLInputElement).value)}
                        />
                      </label>

                      <div class="wh-editor-grid">
                        <label class="wh-field">
                          <span class="wh-field-label">{tx('默认模型标识', 'Default Model ID')}</span>
                          <input
                            class="wh-input mono"
                            value={cliForm.defaultModel}
                            onInput={(e) => (cliForm.defaultModel = (e.target as HTMLInputElement).value)}
                          />
                        </label>
                        <label class="wh-field">
                          <span class="wh-field-label">{tx('默认超时（秒）', 'Default Timeout (sec)')}</span>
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
                            ? tx(
                                `连通成功（${(cliDraftTestResult.value.latencyMs / 1000).toFixed(1)}s）`,
                                `Connected (${(cliDraftTestResult.value.latencyMs / 1000).toFixed(1)}s)`,
                              )
                            : tx(
                                `测试失败：${cliDraftTestResult.value.error}`,
                                `Test failed: ${cliDraftTestResult.value.error}`,
                              )}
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
                          <span>{cliDraftTesting.value ? tx('测试中…', 'Testing…') : tx('测试连通性', 'Test Connection')}</span>
                        </button>
                        <div style="display:flex;gap:6px;">
                          <button
                            type="button"
                            class="wh-pill-btn"
                            onClick={() => (cliModalOpen.value = false)}
                          >
                            {t('common.cancel')}
                          </button>
                          <button
                            type="button"
                            class="wh-pill-btn is-primary"
                            disabled={savingCli.value}
                            onClick={saveCustomCli}
                          >
                            {savingCli.value ? t('common.saving') : tx('确认添加', 'Add Engine')}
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
