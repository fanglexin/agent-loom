import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DeviceEngineConfig, EngineAdapterKind, LocalDiscoveryItem } from '../../shared/types.js';
import { CodexAdapter } from './codexAdapter.js';
import { spawnManagedProcess, whichBin } from './processRunner.js';

async function fetchJsonWithTimeout(url: string, timeoutMs: number = 900): Promise<Record<string, any> | null> {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(url, { method: 'GET', signal: ac.signal });
    if (!res.ok) return null;
    return (await res.json()) as Record<string, any>;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

async function probeCliVersion(bin: string, versionArg: string = '--version'): Promise<string | null> {
  try {
    const res = await spawnManagedProcess(bin, [versionArg], { timeoutMs: 4000 });
    if (res.exitCode !== 0) return null;
    return (
      res.stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find(Boolean) || null
    );
  } catch {
    return null;
  }
}

function hasAnyPath(paths: string[]): boolean {
  return paths.some((p) => {
    try {
      return fs.existsSync(p);
    } catch {
      return false;
    }
  });
}

function hasAnyEnv(keys: string[]): boolean {
  return keys.some((k) => Boolean(process.env[k]?.trim()));
}

interface CliDiscoverySpec {
  id: string;
  engineId: string;
  adapterKind: EngineAdapterKind;
  displayName: string;
  binaries: string[];
  versionArg?: string;
  customArgs?: string;
  authEnvKeys?: string[];
  authPaths?: (home: string) => string[];
  alwaysReadyWhenInstalled?: boolean;
  installHint: string;
  needsAuthHint?: string;
  setupCommand?: string;
  notes?: string;
}

const CLI_DISCOVERY_SPECS: CliDiscoverySpec[] = [
  {
    id: 'discover-claude',
    engineId: 'claude-code',
    adapterKind: 'claude-code',
    displayName: 'Claude Code CLI',
    binaries: ['claude'],
    authEnvKeys: ['ANTHROPIC_API_KEY'],
    authPaths: (home) => [
      path.join(home, '.claude', '.credentials.json'),
      path.join(home, '.claude.json'),
      path.join(home, '.claude'),
    ],
    installHint: '可通过 npm i -g @anthropic-ai/claude-code 安装',
    needsAuthHint: '已安装 claude，但尚未登录或未配置 ANTHROPIC_API_KEY',
    setupCommand: 'claude login',
    notes: 'Anthropic 官方终端 Coding Agent，原生支持流式思考与代码编辑。',
  },
  {
    id: 'discover-codex',
    engineId: 'codex',
    adapterKind: 'codex',
    displayName: 'OpenAI Codex CLI',
    binaries: ['codex'],
    authEnvKeys: ['OPENAI_API_KEY'],
    authPaths: (home) => [
      path.join(home, '.codex', 'auth.json'),
      path.join(home, '.codex', 'config.toml'),
    ],
    installHint: '可通过 npm i -g @openai/codex 或 Codex 桌面端安装',
    needsAuthHint: '已找到 codex，但未检测到登录态（~/.codex/auth.json 或 OPENAI_API_KEY）',
    setupCommand: 'codex login',
    notes: 'OpenAI 官方终端编码与代码审查 Agent。',
  },
  {
    id: 'discover-gemini',
    engineId: 'gemini-cli',
    adapterKind: 'gemini-cli',
    displayName: 'Gemini CLI',
    binaries: ['gemini'],
    authEnvKeys: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'],
    authPaths: (home) => [
      path.join(home, '.gemini', 'oauth_creds.json'),
      path.join(home, '.gemini', 'settings.json'),
    ],
    installHint: '可通过 npm i -g @google/gemini-cli 安装',
    needsAuthHint: '已安装 gemini，但尚未登录或未配置 GEMINI_API_KEY',
    setupCommand: 'gemini',
    notes: 'Google 官方开源 Gemini 终端 Agent CLI。',
  },
  {
    id: 'discover-agy',
    engineId: 'antigravity',
    adapterKind: 'antigravity',
    displayName: 'Antigravity (AGY CLI)',
    binaries: ['agy'],
    alwaysReadyWhenInstalled: true,
    installHint: '安装 Antigravity CLI 后可自动发现',
    notes: '本地全栈推理与工程编排 Agent，支持流式思维链与工作区写入。',
  },
  {
    id: 'discover-opencode',
    engineId: 'opencode-cli',
    adapterKind: 'custom-cli',
    displayName: 'OpenCode CLI',
    binaries: ['opencode'],
    customArgs: 'run {{prompt}}',
    authEnvKeys: ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY', 'OPENROUTER_API_KEY', 'DEEPSEEK_API_KEY'],
    authPaths: (home) => [
      path.join(home, '.local', 'share', 'opencode', 'auth.json'),
      path.join(home, '.config', 'opencode'),
      path.join(home, '.opencode'),
    ],
    installHint: '可通过 brew install anomalyco/tap/opencode 或 curl 安装',
    needsAuthHint: '已安装 opencode，请先运行 opencode auth login 配置模型凭证',
    setupCommand: 'opencode auth login',
    notes: '热门开源终端 Coding Agent（非交互 run 模式接入）。',
  },
  {
    id: 'discover-cursor-agent',
    engineId: 'cursor-agent',
    adapterKind: 'custom-cli',
    displayName: 'Cursor Agent CLI',
    binaries: ['cursor-agent'],
    customArgs: '-p {{prompt}}',
    authEnvKeys: ['CURSOR_API_KEY'],
    authPaths: (home) => [
      path.join(home, '.cursor'),
      path.join(home, '.config', 'cursor'),
    ],
    installHint: '安装 Cursor Agent CLI（cursor-agent）后可自动发现',
    needsAuthHint: '已安装 cursor-agent，请先运行 cursor-agent login 或配置 CURSOR_API_KEY',
    setupCommand: 'cursor-agent login',
    notes: 'Cursor 官方命令行 Agent，支持非交互 -p 模式。',
  },
  {
    id: 'discover-aider',
    engineId: 'aider-cli',
    adapterKind: 'custom-cli',
    displayName: 'Aider CLI',
    binaries: ['aider'],
    customArgs: '--message {{prompt}} --yes-always --no-auto-commits',
    authEnvKeys: ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'DEEPSEEK_API_KEY', 'OPENROUTER_API_KEY', 'GEMINI_API_KEY'],
    authPaths: (home) => [
      path.join(home, '.aider.conf.yml'),
      path.join(home, '.aider.model.settings.yml'),
    ],
    installHint: '可通过 pip install aider-chat 或 uv tool install aider-chat 安装',
    needsAuthHint: '已安装 aider，请配置任意模型 API Key 或 ~/.aider.conf.yml',
    setupCommand: 'aider --model sonnet',
    notes: '开源 AI 结对编程 CLI，适合代码改动与重构任务。',
  },
  {
    id: 'discover-qwen-code',
    engineId: 'qwen-code',
    adapterKind: 'custom-cli',
    displayName: 'Qwen Code CLI',
    binaries: ['qwen'],
    customArgs: '-p {{prompt}}',
    authEnvKeys: ['DASHSCOPE_API_KEY', 'OPENAI_API_KEY'],
    authPaths: (home) => [
      path.join(home, '.qwen', 'oauth_creds.json'),
      path.join(home, '.qwen', 'settings.json'),
      path.join(home, '.qwen'),
    ],
    installHint: '可通过 npm i -g @qwen-code/qwen-code 安装',
    needsAuthHint: '已安装 qwen，请运行 qwen 登录或配置 DASHSCOPE_API_KEY',
    setupCommand: 'qwen',
    notes: '阿里开源 Qwen Code 终端 Agent CLI。',
  },
  {
    id: 'discover-kimi-cli',
    engineId: 'kimi-cli',
    adapterKind: 'custom-cli',
    displayName: 'Kimi CLI',
    binaries: ['kimi'],
    customArgs: '-p {{prompt}}',
    authEnvKeys: ['MOONSHOT_API_KEY', 'KIMI_API_KEY'],
    authPaths: (home) => [path.join(home, '.kimi')],
    installHint: '可通过 uv tool install kimi-cli 安装',
    needsAuthHint: '已安装 kimi，请运行 kimi 完成登录或配置 MOONSHOT_API_KEY',
    setupCommand: 'kimi',
    notes: '月之暗面 Kimi 终端 Coding Agent CLI。',
  },
  {
    id: 'discover-copilot',
    engineId: 'copilot-cli',
    adapterKind: 'custom-cli',
    displayName: 'GitHub Copilot CLI',
    binaries: ['copilot'],
    customArgs: '-p {{prompt}}',
    authEnvKeys: ['GITHUB_TOKEN', 'GH_TOKEN'],
    authPaths: (home) => [
      path.join(home, '.copilot'),
      path.join(home, '.config', 'gh', 'hosts.yml'),
    ],
    installHint: '可通过 npm i -g @github/copilot 安装',
    needsAuthHint: '已安装 copilot，请先登录 GitHub Copilot 账号',
    setupCommand: 'copilot',
    notes: 'GitHub 官方 Copilot 命令行 Agent。',
  },
  {
    id: 'discover-goose',
    engineId: 'goose-cli',
    adapterKind: 'custom-cli',
    displayName: 'Goose CLI (Block)',
    binaries: ['goose'],
    customArgs: 'run -t {{prompt}}',
    authEnvKeys: ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GOOGLE_API_KEY', 'OPENROUTER_API_KEY'],
    authPaths: (home) => [
      path.join(home, '.config', 'goose', 'config.yaml'),
      path.join(home, '.config', 'goose'),
    ],
    installHint: '可通过 brew install block-goose-cli 安装',
    needsAuthHint: '已安装 goose，请先运行 goose configure 完成模型配置',
    setupCommand: 'goose configure',
    notes: 'Block 开源可扩展本地工程 Agent CLI。',
  },
  {
    id: 'discover-pi',
    engineId: 'pi-cli',
    adapterKind: 'pi-cli',
    displayName: 'Pi Coding Agent CLI',
    binaries: ['pi'],
    authEnvKeys: ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY'],
    authPaths: (home) => [path.join(home, '.pi', 'agent', 'auth.json')],
    installHint: '可通过 npm i -g @earendil-works/pi-coding-agent 安装',
    needsAuthHint: '已找到 pi，但未检测到登录态（~/.pi/agent/auth.json）',
    setupCommand: 'pi auth login',
    notes: '轻量级多模型 Coding Agent CLI。',
  },
  {
    id: 'discover-cline',
    engineId: 'cline-cli',
    adapterKind: 'custom-cli',
    displayName: 'Cline CLI',
    binaries: ['cline'],
    customArgs: '-y {{prompt}}',
    authEnvKeys: ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'OPENROUTER_API_KEY'],
    authPaths: (home) => [path.join(home, '.cline')],
    installHint: '可通过 npm i -g cline 安装',
    needsAuthHint: '已安装 cline，请先运行 cline auth 完成配置',
    setupCommand: 'cline auth',
    notes: 'Cline 终端 Agent CLI，支持自主编码与命令执行。',
  },
  {
    id: 'discover-amp',
    engineId: 'amp-cli',
    adapterKind: 'custom-cli',
    displayName: 'Amp CLI (Sourcegraph)',
    binaries: ['amp'],
    customArgs: '-x {{prompt}}',
    authEnvKeys: ['AMP_API_KEY'],
    authPaths: (home) => [
      path.join(home, '.config', 'amp'),
      path.join(home, '.local', 'share', 'amp'),
    ],
    installHint: '可通过 npm i -g @sourcegraph/amp 安装',
    needsAuthHint: '已安装 amp，请先运行 amp login 完成登录',
    setupCommand: 'amp login',
    notes: 'Sourcegraph Amp 终端编程 Agent，支持 -x 非交互执行。',
  },
  {
    id: 'discover-droid',
    engineId: 'droid-cli',
    adapterKind: 'custom-cli',
    displayName: 'Factory Droid CLI',
    binaries: ['droid'],
    customArgs: 'exec {{prompt}}',
    authEnvKeys: ['FACTORY_API_KEY'],
    authPaths: (home) => [path.join(home, '.factory')],
    installHint: '安装 Factory Droid CLI 后可自动发现',
    needsAuthHint: '已安装 droid，请先登录 Factory 账号或配置 FACTORY_API_KEY',
    setupCommand: 'droid',
    notes: 'Factory AI Droid 终端编程 Agent。',
  },
  {
    id: 'discover-ocr',
    engineId: 'ocr',
    adapterKind: 'ocr',
    displayName: 'Open Code Review (OCR)',
    binaries: ['ocr'],
    versionArg: 'version',
    alwaysReadyWhenInstalled: true,
    installHint: '可选安装 @alibaba-group/open-code-review 用于 Diff 审计',
    notes: '增量 Diff 回归与代码对齐审查工具。',
  },
  {
    id: 'discover-trae-cli',
    engineId: 'trae-cli',
    adapterKind: 'custom-cli',
    displayName: 'Trae / 豆包编程 CLI',
    binaries: ['trae', 'trae-cli'],
    customArgs: '-p {{prompt}}',
    authEnvKeys: ['ARK_API_KEY', 'DOUBAO_API_KEY', 'VOLCENGINE_API_KEY'],
    authPaths: (home) => [
      path.join(home, '.trae'),
      path.join(home, '.trae-cn'),
      path.join(home, '.trae-aicc'),
      path.join(home, '.marscode'),
    ],
    installHint: '安装 Trae / 豆包编程 CLI 后可自动发现',
    needsAuthHint: '已检测到 Trae / 豆包环境，请登录或配置 ARK_API_KEY',
    notes: '字节跳动 Trae / MarsCode 生态 CLI 接入。',
  },
  {
    id: 'discover-doubao-cli',
    engineId: 'doubao-cli',
    adapterKind: 'custom-cli',
    displayName: '豆包 (Doubao CLI)',
    binaries: ['doubao'],
    customArgs: '-p {{prompt}}',
    authEnvKeys: ['DOUBAO_API_KEY', 'ARK_API_KEY', 'VOLCENGINE_API_KEY'],
    authPaths: (home) => [
      path.join(home, '.doubao'),
      path.join(home, '.config', 'doubao'),
    ],
    installHint: '可通过 npm i -g @bytedance/doubao-cli --foreground-scripts 安装',
    needsAuthHint: '已安装 doubao，请运行 doubao login 扫码登录或配置 ARK_API_KEY',
    setupCommand: 'doubao login',
    notes: '字节跳动官方 Doubao CLI，支持 doubao login 扫码登录与 -p 非交互执行。',
  },
  {
    id: 'discover-deepseek-cli',
    engineId: 'deepseek-dsh',
    adapterKind: 'custom-cli',
    displayName: 'DeepSeek Harness (dsh CLI)',
    binaries: ['dsh', 'deepseek', 'deepseek-cli'],
    customArgs: '-p {{prompt}}',
    authEnvKeys: ['DEEPSEEK_API_KEY'],
    authPaths: (home) => [
      path.join(home, '.dsh'),
      path.join(home, '.deepseek'),
    ],
    installHint: '可通过 npm i -g @deepseek-ai/dsh 安装',
    needsAuthHint: '已安装 dsh，请配置 DEEPSEEK_API_KEY 或完成 ~/.dsh 认证配置',
    setupCommand: 'dsh --help',
    notes: 'DeepSeek 官方 Agent Harness（dsh）终端与插件化执行器。',
  },
  {
    id: 'discover-harness-cli',
    engineId: 'harness-cli',
    adapterKind: 'custom-cli',
    displayName: 'Harness CLI',
    binaries: ['harness'],
    customArgs: 'run {{prompt}}',
    authEnvKeys: ['DEEPSEEK_API_KEY', 'ARK_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY'],
    authPaths: (home) => [path.join(home, '.harness')],
    installHint: '安装 Harness CLI 后可自动发现',
    needsAuthHint: '已安装 harness，请配置模型 API Key 或 ~/.harness 凭证',
    notes: '通用 Agent Harness 终端执行器。',
  },
];

interface LocalServiceSpec {
  id: string;
  engineId: string;
  displayName: string;
  probeUrl: string;
  baseUrl: string;
  extractModels: (data: Record<string, any>) => string[];
  notRunningHint: string;
  noModelsHint: string;
  setupCommand?: string;
  notes: string;
}

function buildLocalServiceSpecs(): LocalServiceSpec[] {
  const ollamaOrigin = (process.env.OLLAMA_HOST || 'http://127.0.0.1:11434').replace(/\/+$/, '');
  const normalizedOllamaOrigin = /^https?:\/\//i.test(ollamaOrigin) ? ollamaOrigin : `http://${ollamaOrigin}`;
  return [
    {
      id: 'discover-ollama',
      engineId: 'ollama-local',
      displayName: 'Ollama 本地大模型',
      probeUrl: `${normalizedOllamaOrigin}/api/tags`,
      baseUrl: `${normalizedOllamaOrigin}/v1`,
      extractModels: (data) =>
        Array.isArray(data?.models)
          ? data.models.map((m: any) => String(m.name || m.model || '')).filter(Boolean)
          : [],
      notRunningHint: `未检测到运行中的 Ollama（${normalizedOllamaOrigin}）`,
      noModelsHint: 'Ollama 服务已启动，但尚未拉取任何模型',
      setupCommand: 'ollama pull qwen2.5-coder:7b',
      notes: '本机 Ollama OpenAI 兼容服务，无需 API Key。',
    },
    {
      id: 'discover-lmstudio',
      engineId: 'lmstudio-local',
      displayName: 'LM Studio 本地服务',
      probeUrl: 'http://127.0.0.1:1234/v1/models',
      baseUrl: 'http://127.0.0.1:1234/v1',
      extractModels: (data) =>
        Array.isArray(data?.data) ? data.data.map((m: any) => String(m.id || '')).filter(Boolean) : [],
      notRunningHint: '未检测到运行中的 LM Studio Local Server（默认端口 1234）',
      noModelsHint: 'LM Studio 已监听 1234 端口，但尚未加载模型',
      notes: '本机 LM Studio Local Server，支持 OpenAI 兼容接口。',
    },
    {
      id: 'discover-vllm',
      engineId: 'vllm-local',
      displayName: 'vLLM / SGLang 本地推理',
      probeUrl: 'http://127.0.0.1:8000/v1/models',
      baseUrl: 'http://127.0.0.1:8000/v1',
      extractModels: (data) =>
        Array.isArray(data?.data) ? data.data.map((m: any) => String(m.id || '')).filter(Boolean) : [],
      notRunningHint: '未检测到运行中的 vLLM / SGLang（默认端口 8000）',
      noModelsHint: '8000 端口已响应，但未返回可用模型列表',
      notes: '本机 vLLM / SGLang 高吞吐推理服务。',
    },
    {
      id: 'discover-llamacpp',
      engineId: 'llamacpp-local',
      displayName: 'llama.cpp Server',
      probeUrl: 'http://127.0.0.1:8080/v1/models',
      baseUrl: 'http://127.0.0.1:8080/v1',
      extractModels: (data) =>
        Array.isArray(data?.data) ? data.data.map((m: any) => String(m.id || '')).filter(Boolean) : [],
      notRunningHint: '未检测到运行中的 llama-server（默认端口 8080）',
      noModelsHint: 'llama-server 已监听 8080 端口，但未返回模型列表',
      notes: '本机 llama.cpp / MLX-LM 兼容推理服务。',
    },
    {
      id: 'discover-jan',
      engineId: 'jan-local',
      displayName: 'Jan 本地服务',
      probeUrl: 'http://127.0.0.1:1337/v1/models',
      baseUrl: 'http://127.0.0.1:1337/v1',
      extractModels: (data) =>
        Array.isArray(data?.data) ? data.data.map((m: any) => String(m.id || '')).filter(Boolean) : [],
      notRunningHint: '未检测到运行中的 Jan Local API Server（默认端口 1337）',
      noModelsHint: 'Jan 服务已启动，但尚未加载模型',
      notes: 'Jan 桌面端内置本地 OpenAI 兼容服务。',
    },
    {
      id: 'discover-localai',
      engineId: 'localai-local',
      displayName: 'LocalAI 本地服务',
      probeUrl: 'http://127.0.0.1:8081/v1/models',
      baseUrl: 'http://127.0.0.1:8081/v1',
      extractModels: (data) =>
        Array.isArray(data?.data) ? data.data.map((m: any) => String(m.id || '')).filter(Boolean) : [],
      notRunningHint: '未检测到运行中的 LocalAI（端口 8081）',
      noModelsHint: 'LocalAI 服务已启动，但尚未安装模型',
      notes: '自托管 LocalAI 推理服务。',
    },
  ];
}

export interface EnvApiDiscoverySpec {
  id: string;
  engineId: string;
  adapterKind?: EngineAdapterKind;
  providerPreset: string;
  displayName: string;
  envKeyName: string;
  baseUrl: string;
  defaultModel: string;
  notes: string;
}

export const ENV_API_DISCOVERY_SPECS: EnvApiDiscoverySpec[] = [
  {
    id: 'discover-env-anthropic',
    engineId: 'api-anthropic-env',
    adapterKind: 'anthropic',
    providerPreset: 'anthropic',
    displayName: 'Anthropic Claude 原生 (环境变量)',
    envKeyName: 'ANTHROPIC_API_KEY',
    baseUrl: 'https://api.anthropic.com',
    defaultModel: 'claude-sonnet-4-20250514',
    notes: '检测到本机 ANTHROPIC_API_KEY，走 Anthropic Messages 原生协议一键安全接入。',
  },
  {
    id: 'discover-env-deepseek',
    engineId: 'api-deepseek-env',
    providerPreset: 'deepseek',
    displayName: 'DeepSeek (环境变量)',
    envKeyName: 'DEEPSEEK_API_KEY',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-reasoner',
    notes: '检测到本机 DEEPSEEK_API_KEY，可一键安全接入（不明文回显）。',
  },
  {
    id: 'discover-env-ark',
    engineId: 'api-volcengine-env',
    providerPreset: 'volcengine',
    displayName: '豆包 / 火山方舟 (ARK_API_KEY)',
    envKeyName: 'ARK_API_KEY',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    defaultModel: 'doubao-1-5-pro-32k-250115',
    notes: '检测到本机 ARK_API_KEY，可一键安全接入豆包 / 火山方舟模型。',
  },
  {
    id: 'discover-env-volcengine',
    engineId: 'api-volcengine-key-env',
    providerPreset: 'volcengine',
    displayName: '豆包 / 火山方舟 (VOLCENGINE_API_KEY)',
    envKeyName: 'VOLCENGINE_API_KEY',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    defaultModel: 'doubao-1-5-pro-32k-250115',
    notes: '检测到本机 VOLCENGINE_API_KEY，可一键安全接入豆包 / 火山方舟模型。',
  },
  {
    id: 'discover-env-doubao',
    engineId: 'api-doubao-env',
    providerPreset: 'volcengine',
    displayName: '豆包 Doubao (DOUBAO_API_KEY)',
    envKeyName: 'DOUBAO_API_KEY',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    defaultModel: 'doubao-1-5-pro-32k-250115',
    notes: '检测到本机 DOUBAO_API_KEY，可一键安全接入豆包模型。',
  },
  {
    id: 'discover-env-openai',
    engineId: 'api-openai-env',
    providerPreset: 'openai',
    displayName: 'OpenAI (环境变量)',
    envKeyName: 'OPENAI_API_KEY',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o',
    notes: '检测到本机 OPENAI_API_KEY，可一键安全接入。',
  },
  {
    id: 'discover-env-openrouter',
    engineId: 'api-openrouter-env',
    providerPreset: 'openrouter',
    displayName: 'OpenRouter (环境变量)',
    envKeyName: 'OPENROUTER_API_KEY',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'anthropic/claude-3.7-sonnet',
    notes: '检测到本机 OPENROUTER_API_KEY，可一键安全接入。',
  },
  {
    id: 'discover-env-dashscope',
    engineId: 'api-qwen-env',
    providerPreset: 'qwen',
    displayName: '通义千问 DashScope (环境变量)',
    envKeyName: 'DASHSCOPE_API_KEY',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen-plus',
    notes: '检测到本机 DASHSCOPE_API_KEY，可一键安全接入。',
  },
  {
    id: 'discover-env-moonshot',
    engineId: 'api-moonshot-env',
    providerPreset: 'moonshot',
    displayName: '月之暗面 Kimi (环境变量)',
    envKeyName: 'MOONSHOT_API_KEY',
    baseUrl: 'https://api.moonshot.cn/v1',
    defaultModel: 'kimi-k2-0711-preview',
    notes: '检测到本机 MOONSHOT_API_KEY，可一键安全接入。',
  },
  {
    id: 'discover-env-siliconflow',
    engineId: 'api-siliconflow-env',
    providerPreset: 'siliconflow',
    displayName: '硅基流动 (环境变量)',
    envKeyName: 'SILICONFLOW_API_KEY',
    baseUrl: 'https://api.siliconflow.cn/v1',
    defaultModel: 'deepseek-ai/DeepSeek-R1',
    notes: '检测到本机 SILICONFLOW_API_KEY，可一键安全接入。',
  },
  {
    id: 'discover-env-gemini',
    engineId: 'api-gemini-env',
    providerPreset: 'gemini',
    displayName: 'Google Gemini API (环境变量)',
    envKeyName: 'GEMINI_API_KEY',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-2.5-pro',
    notes: '检测到本机 GEMINI_API_KEY，通过 OpenAI 兼容端点一键接入。',
  },
  {
    id: 'discover-env-zhipu',
    engineId: 'api-zhipu-env',
    providerPreset: 'zhipu',
    displayName: '智谱 GLM (环境变量)',
    envKeyName: 'ZHIPU_API_KEY',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModel: 'glm-4-plus',
    notes: '检测到本机 ZHIPU_API_KEY，可一键安全接入。',
  },
  {
    id: 'discover-env-groq',
    engineId: 'api-groq-env',
    providerPreset: 'groq',
    displayName: 'Groq (环境变量)',
    envKeyName: 'GROQ_API_KEY',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.3-70b-versatile',
    notes: '检测到本机 GROQ_API_KEY，可一键安全接入。',
  },
  {
    id: 'discover-env-xai',
    engineId: 'api-xai-env',
    providerPreset: 'xai',
    displayName: 'xAI Grok (环境变量)',
    envKeyName: 'XAI_API_KEY',
    baseUrl: 'https://api.x.ai/v1',
    defaultModel: 'grok-3',
    notes: '检测到本机 XAI_API_KEY，可一键安全接入。',
  },
];

export const ALLOWED_ENV_API_KEYS = new Set(ENV_API_DISCOVERY_SPECS.map((s) => s.envKeyName));

async function resolveFirstBinary(binaries: string[], codexAdapter: CodexAdapter): Promise<string | null> {
  for (const name of binaries) {
    const found = name === 'codex' ? await codexAdapter.resolveBinary() : await whichBin(name);
    if (found) return found;
  }
  return null;
}

/**
 * Fast, cross-platform local AI tool, runtime & env-API discovery (< 2s, zero tokens consumed).
 * Discovers installed Coding Agent CLIs, running local OpenAI-compatible runtimes, and configured API env vars.
 */
export async function discoverLocalTools(
  configuredEngines: DeviceEngineConfig[],
): Promise<LocalDiscoveryItem[]> {
  const home = os.homedir();
  const configuredIds = new Set(configuredEngines.map((c) => c.engine));
  const configuredByBaseUrl = new Set(
    configuredEngines.map((c) => (c.baseUrl || '').trim().replace(/\/+$/, '').toLowerCase()).filter(Boolean),
  );

  const codexAdapter = new CodexAdapter();
  const serviceSpecs = buildLocalServiceSpecs();

  // 1. Parallel probe all CLIs & local HTTP runtimes
  const [cliResolved, serviceDataList] = await Promise.all([
    Promise.all(
      CLI_DISCOVERY_SPECS.map(async (spec) => {
        const bin = await resolveFirstBinary(spec.binaries, codexAdapter);
        const version = bin
          ? spec.engineId === 'antigravity'
            ? 'agy CLI ready'
            : await probeCliVersion(bin, spec.versionArg || '--version')
          : null;
        return { spec, bin, version };
      }),
    ),
    Promise.all(serviceSpecs.map((spec) => fetchJsonWithTimeout(spec.probeUrl, 850))),
  ]);

  const items: LocalDiscoveryItem[] = [];

  for (const { spec, bin, version } of cliResolved) {
    const hasAuth =
      spec.alwaysReadyWhenInstalled ||
      (spec.authEnvKeys ? hasAnyEnv(spec.authEnvKeys) : false) ||
      (spec.authPaths ? hasAnyPath(spec.authPaths(home)) : false);

    items.push({
      id: spec.id,
      engineId: spec.engineId,
      adapterKind: spec.adapterKind,
      displayName: spec.displayName,
      category: 'cli',
      status: !bin ? 'not_installed' : hasAuth ? 'ready' : 'needs_auth',
      binary: bin,
      version,
      customArgs: spec.customArgs,
      notes: spec.notes,
      authHint: !bin ? spec.installHint : hasAuth ? undefined : spec.needsAuthHint,
      setupCommand: spec.setupCommand,
      onboarded: configuredIds.has(spec.engineId),
    });
  }

  for (let i = 0; i < serviceSpecs.length; i += 1) {
    const spec = serviceSpecs[i];
    const data = serviceDataList[i];
    const models = data ? spec.extractModels(data) : [];
    const normalizedBase = spec.baseUrl.replace(/\/+$/, '').toLowerCase();

    items.push({
      id: spec.id,
      engineId: spec.engineId,
      adapterKind: 'openai-compatible',
      displayName: spec.displayName,
      category: 'local-service',
      status: !data ? 'not_installed' : models.length > 0 ? 'ready' : 'needs_auth',
      binary: data ? spec.baseUrl : null,
      version: data ? `${models.length} 个可用模型` : null,
      baseUrl: spec.baseUrl,
      detectedModels: models,
      notes: spec.notes,
      authHint: !data ? spec.notRunningHint : models.length > 0 ? undefined : spec.noModelsHint,
      setupCommand: spec.setupCommand,
      onboarded: configuredIds.has(spec.engineId) || configuredByBaseUrl.has(normalizedBase),
    });
  }

  // 3. Env-var API key detection (only surface when present on this machine)
  for (const spec of ENV_API_DISCOVERY_SPECS) {
    if (!process.env[spec.envKeyName]?.trim()) continue;
    const normalizedBase = spec.baseUrl.replace(/\/+$/, '').toLowerCase();
    items.push({
      id: spec.id,
      engineId: spec.engineId,
      adapterKind: spec.adapterKind || 'openai-compatible',
      displayName: spec.displayName,
      category: 'env-api',
      status: 'ready',
      binary: spec.envKeyName,
      version: `已检测到 ${spec.envKeyName}`,
      baseUrl: spec.baseUrl,
      defaultModel: spec.defaultModel,
      providerPreset: spec.providerPreset,
      envKeyName: spec.envKeyName,
      notes: spec.notes,
      onboarded: configuredIds.has(spec.engineId) || configuredByBaseUrl.has(normalizedBase),
    });
  }

  // Sort: ready first -> needs_auth -> not_installed
  const rank = (s: LocalDiscoveryItem['status']) => (s === 'ready' ? 0 : s === 'needs_auth' ? 1 : 2);
  items.sort((a, b) => rank(a.status) - rank(b.status));

  return items;
}
