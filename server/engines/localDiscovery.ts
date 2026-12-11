import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DeviceEngineConfig, LocalDiscoveryItem } from '../../shared/types.js';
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
  const res = await spawnManagedProcess(bin, [versionArg], { timeoutMs: 5000 });
  if (res.exitCode !== 0) return null;
  return res.stdout.split(/\r?\n/).map((l) => l.trim()).find(Boolean) || null;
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

/**
 * Fast, cross-platform local AI tool & runtime discovery (< 1.5s, zero tokens consumed).
 * Discovers installed Coding Agent CLIs and running local OpenAI-compatible runtimes (Ollama / LM Studio).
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

  const [agyBin, codexBin, claudeBin, geminiBin, piBin, ocrBin, ollamaData, lmStudioData] = await Promise.all([
    whichBin('agy'),
    codexAdapter.resolveBinary(),
    whichBin('claude'),
    whichBin('gemini'),
    whichBin('pi'),
    whichBin('ocr'),
    fetchJsonWithTimeout('http://127.0.0.1:11434/api/tags', 900),
    fetchJsonWithTimeout('http://127.0.0.1:1234/v1/models', 900),
  ]);

  const [codexVer, claudeVer, geminiVer, piVer, ocrVer] = await Promise.all([
    codexBin ? probeCliVersion(codexBin, '--version') : Promise.resolve(null),
    claudeBin ? probeCliVersion(claudeBin, '--version') : Promise.resolve(null),
    geminiBin ? probeCliVersion(geminiBin, '--version') : Promise.resolve(null),
    piBin ? probeCliVersion(piBin, '--version') : Promise.resolve(null),
    ocrBin ? probeCliVersion(ocrBin, 'version') : Promise.resolve(null),
  ]);

  const items: LocalDiscoveryItem[] = [];

  // 1. Antigravity (AGY)
  items.push({
    id: 'discover-agy',
    engineId: 'antigravity',
    adapterKind: 'antigravity',
    displayName: 'Antigravity (AGY CLI)',
    category: 'cli',
    status: agyBin ? 'ready' : 'not_installed',
    binary: agyBin,
    version: agyBin ? 'agy CLI ready' : null,
    authHint: agyBin ? undefined : '未在系统 PATH 中检测到 agy CLI',
    onboarded: configuredIds.has('antigravity') && Boolean(agyBin),
  });

  // 2. OpenAI Codex
  const codexHasAuth =
    Boolean(process.env.OPENAI_API_KEY) ||
    hasAnyPath([path.join(home, '.codex', 'auth.json'), path.join(home, '.codex', 'config.toml')]);
  items.push({
    id: 'discover-codex',
    engineId: 'codex',
    adapterKind: 'codex',
    displayName: 'OpenAI Codex CLI',
    category: 'cli',
    status: !codexBin ? 'not_installed' : codexHasAuth ? 'ready' : 'needs_auth',
    binary: codexBin,
    version: codexVer,
    authHint: !codexBin
      ? '安装 OpenAI Codex 桌面端或 CLI 后可自动发现'
      : codexHasAuth
        ? undefined
        : '已找到 codex，但未检测到本地登录态（~/.codex/auth.json 或 OPENAI_API_KEY）',
    setupCommand: 'codex login',
    onboarded: configuredIds.has('codex') && Boolean(codexBin),
  });

  // 3. Claude Code CLI
  const claudeHasAuth =
    Boolean(process.env.ANTHROPIC_API_KEY) ||
    hasAnyPath([path.join(home, '.claude', '.credentials.json'), path.join(home, '.claude.json'), path.join(home, '.claude')]);
  items.push({
    id: 'discover-claude',
    engineId: 'claude-code',
    adapterKind: 'claude-code',
    displayName: 'Claude Code CLI',
    category: 'cli',
    status: !claudeBin ? 'not_installed' : claudeHasAuth ? 'ready' : 'needs_auth',
    binary: claudeBin,
    version: claudeVer,
    authHint: !claudeBin
      ? '支持通过 npm i -g @anthropic-ai/claude-code 安装'
      : claudeHasAuth
        ? undefined
        : '已安装 claude，但尚未登录或未配置 ANTHROPIC_API_KEY',
    setupCommand: 'claude login',
    onboarded: configuredIds.has('claude-code'),
  });

  // 4. Gemini CLI
  const geminiHasAuth =
    Boolean(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY) ||
    hasAnyPath([path.join(home, '.gemini', 'oauth_creds.json'), path.join(home, '.gemini', 'settings.json')]);
  items.push({
    id: 'discover-gemini',
    engineId: 'gemini-cli',
    adapterKind: 'gemini-cli',
    displayName: 'Gemini CLI',
    category: 'cli',
    status: !geminiBin ? 'not_installed' : geminiHasAuth ? 'ready' : 'needs_auth',
    binary: geminiBin,
    version: geminiVer,
    authHint: !geminiBin
      ? '支持通过 npm i -g @google/gemini-cli 安装'
      : geminiHasAuth
        ? undefined
        : '已安装 gemini，但尚未登录或未配置 GEMINI_API_KEY',
    setupCommand: 'gemini',
    onboarded: configuredIds.has('gemini-cli'),
  });

  // 5. Pi Coding Agent CLI
  const piHasAuth =
    Boolean(
      process.env.ANTHROPIC_API_KEY ||
        process.env.OPENAI_API_KEY ||
        process.env.GEMINI_API_KEY ||
        process.env.GOOGLE_API_KEY,
    ) || hasAnyPath([path.join(home, '.pi', 'agent', 'auth.json')]);
  items.push({
    id: 'discover-pi',
    engineId: 'pi-cli',
    adapterKind: 'pi-cli',
    displayName: 'Pi Coding Agent CLI',
    category: 'cli',
    status: !piBin ? 'not_installed' : piHasAuth ? 'ready' : 'needs_auth',
    binary: piBin,
    version: piVer,
    authHint: !piBin
      ? '支持通过 npm i -g @earendil-works/pi-coding-agent 安装'
      : piHasAuth
        ? undefined
        : '已找到 pi，但未检测到登录态（~/.pi/agent/auth.json）',
    setupCommand: 'pi auth login',
    onboarded: configuredIds.has('pi-cli') && Boolean(piBin),
  });

  // 6. Open Code Review (OCR)
  items.push({
    id: 'discover-ocr',
    engineId: 'ocr',
    adapterKind: 'ocr',
    displayName: 'Open Code Review (OCR)',
    category: 'cli',
    status: ocrBin ? 'ready' : 'not_installed',
    binary: ocrBin,
    version: ocrVer,
    authHint: ocrBin ? undefined : '可选安装 @alibaba-group/open-code-review 用于 Diff 审计',
    onboarded: configuredIds.has('ocr') && Boolean(ocrBin),
  });

  // 7. Ollama (local HTTP runtime on 11434)
  const ollamaModels: string[] = Array.isArray(ollamaData?.models)
    ? ollamaData.models.map((m: any) => String(m.name || m.model || '')).filter(Boolean)
    : [];
  const ollamaBase = 'http://127.0.0.1:11434/v1';
  items.push({
    id: 'discover-ollama',
    engineId: 'ollama-local',
    adapterKind: 'openai-compatible',
    displayName: 'Ollama 本地大模型',
    category: 'local-service',
    status: !ollamaData ? 'not_installed' : ollamaModels.length > 0 ? 'ready' : 'needs_auth',
    binary: ollamaData ? ollamaBase : null,
    version: ollamaData ? `${ollamaModels.length} 个本地模型` : null,
    baseUrl: ollamaBase,
    detectedModels: ollamaModels,
    authHint: !ollamaData
      ? '未检测到运行中的 Ollama（默认端口 11434）'
      : ollamaModels.length > 0
        ? undefined
        : 'Ollama 服务已启动，但尚未拉取任何模型',
    setupCommand: 'ollama pull qwen2.5-coder:7b',
    onboarded: configuredIds.has('ollama-local') || configuredByBaseUrl.has(ollamaBase),
  });

  // 8. LM Studio (local HTTP runtime on 1234)
  const lmModels: string[] = Array.isArray(lmStudioData?.data)
    ? lmStudioData.data.map((m: any) => String(m.id || '')).filter(Boolean)
    : [];
  const lmBase = 'http://127.0.0.1:1234/v1';
  items.push({
    id: 'discover-lmstudio',
    engineId: 'lmstudio-local',
    adapterKind: 'openai-compatible',
    displayName: 'LM Studio 本地服务',
    category: 'local-service',
    status: !lmStudioData ? 'not_installed' : lmModels.length > 0 ? 'ready' : 'needs_auth',
    binary: lmStudioData ? lmBase : null,
    version: lmStudioData ? `${lmModels.length} 个已加载模型` : null,
    baseUrl: lmBase,
    detectedModels: lmModels,
    authHint: !lmStudioData
      ? '未检测到运行中的 LM Studio Local Server（默认端口 1234）'
      : lmModels.length > 0
        ? undefined
        : 'LM Studio 已监听 1234 端口，但尚未加载模型',
    onboarded: configuredIds.has('lmstudio-local') || configuredByBaseUrl.has(lmBase),
  });

  return items;
}
