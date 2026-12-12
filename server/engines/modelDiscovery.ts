import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DeviceEngineConfig, EngineAdapterKind } from '../../shared/types.js';
import { fetchAnthropicModels } from './anthropicAdapter.js';
import { fetchOpenAiCompatibleModels } from './openAiCompatibleAdapter.js';
import { parsePiModelList } from './piAdapter.js';
import { spawnManagedProcess, whichBin } from './processRunner.js';

interface CachedModels {
  models: string[];
  fetchedAt: number;
}

const CACHE_TTL_MS = 5 * 60 * 1000;
const modelCache = new Map<string, CachedModels>();
const inflightProbes = new Map<string, Promise<string[]>>();

function dedupeModels(list: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    const clean = (item || '').trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

async function discoverAntigravityModels(binary?: string | null): Promise<string[]> {
  const bin = binary || (await whichBin('agy'));
  if (!bin) return [];
  try {
    const res = await spawnManagedProcess(bin, ['models'], { timeoutMs: 8000 });
    const lines = (res.stdout || '').split(/\r?\n/);
    const models: string[] = [];
    for (const raw of lines) {
      const line = raw.trim();
      if (!line || line.startsWith('Fetching') || line.startsWith('Usage')) continue;
      // Format: "<model_id>\t<Display Name>" or whitespace-separated
      const tabIdx = line.indexOf('\t');
      const id = (tabIdx > 0 ? line.slice(0, tabIdx) : line.split(/\s+/)[0]).trim();
      if (id && /^[a-zA-Z0-9._:/-]+$/.test(id)) {
        models.push(id);
      }
    }
    return dedupeModels(models);
  } catch {
    return [];
  }
}

function discoverCodexModels(): string[] {
  const home = os.homedir();
  const found: string[] = [];

  // 1. Read ~/.codex/config.toml default model if present
  try {
    const configPath = path.join(home, '.codex', 'config.toml');
    if (fs.existsSync(configPath)) {
      const raw = fs.readFileSync(configPath, 'utf-8');
      const m = raw.match(/^\s*model\s*=\s*["']([^"']+)["']/m);
      if (m?.[1]) found.push(m[1].trim());
    }
  } catch {
    // ignore
  }

  // 2. Read ~/.codex/models_cache.json (populated by Codex CLI / Desktop)
  try {
    const cachePath = path.join(home, '.codex', 'models_cache.json');
    if (fs.existsSync(cachePath)) {
      const parsed = JSON.parse(fs.readFileSync(cachePath, 'utf-8')) as Record<string, unknown>;
      const arr = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed.models)
          ? parsed.models
          : Array.isArray(parsed.data)
            ? parsed.data
            : [];
      for (const item of arr as Array<Record<string, unknown>>) {
        if (item.visibility === 'hide') continue;
        const slug = String(item.slug || item.id || '').trim();
        if (slug) found.push(slug);
      }
    }
  } catch {
    // ignore
  }

  return dedupeModels(found);
}

async function discoverPiModels(binary?: string | null): Promise<string[]> {
  const bin = binary || (await whichBin('pi'));
  if (!bin) return [];
  try {
    const res = await spawnManagedProcess(bin, ['--list-models'], { timeoutMs: 12000 });
    if (res.exitCode !== 0) return [];
    return parsePiModelList(res.stdout);
  } catch {
    return [];
  }
}

/**
 * Discovers live available models for an engine (CLI or OpenAI-compatible API).
 * Results are cached in memory for 5 minutes unless `forceRefresh` is true.
 */
export async function discoverModelsForEngine(
  adapterKind: EngineAdapterKind,
  config: DeviceEngineConfig,
  opts?: { binary?: string | null; forceRefresh?: boolean; maxWaitMs?: number },
): Promise<string[]> {
  const cacheKey = `${config.engine}:${adapterKind}:${opts?.binary || config.baseUrl || ''}`;
  const cached = modelCache.get(cacheKey);
  if (!opts?.forceRefresh && cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return dedupeModels([...cached.models, ...(config.availableModels || [])]);
  }

  // Codex models_cache.json is a fast local file read (<2ms) — always safe synchronously
  if (adapterKind === 'codex') {
    const liveModels = discoverCodexModels();
    if (liveModels.length > 0) {
      modelCache.set(cacheKey, { models: liveModels, fetchedAt: Date.now() });
    }
    return dedupeModels([...liveModels, ...(config.availableModels || [])]);
  }

  // Never block unit tests on live network CLI/HTTP model fetches unless explicitly forced
  if (process.env.VITEST && !opts?.forceRefresh) {
    return dedupeModels([...(config.availableModels || [])]);
  }

  const runLiveFetch = (): Promise<string[]> => {
    const existing = inflightProbes.get(cacheKey);
    if (existing && !opts?.forceRefresh) return existing;

    const p = (async () => {
      let liveModels: string[] = [];
      if (adapterKind === 'antigravity') {
        liveModels = await discoverAntigravityModels(opts?.binary || config.binaryOverride);
      } else if (adapterKind === 'pi-cli') {
        liveModels = await discoverPiModels(opts?.binary || config.binaryOverride);
      } else if (adapterKind === 'openai-compatible' && config.baseUrl) {
        if (opts?.forceRefresh || !(config.availableModels && config.availableModels.length > 0)) {
          try {
            const fetched = await fetchOpenAiCompatibleModels(config.baseUrl, config.apiKey);
            if (fetched.length > 0) liveModels = fetched;
          } catch {
            // ignore network errors during background probe
          }
        }
      } else if (adapterKind === 'anthropic' && config.apiKey) {
        if (opts?.forceRefresh || !(config.availableModels && config.availableModels.length > 0)) {
          try {
            const fetched = await fetchAnthropicModels(
              config.baseUrl || 'https://api.anthropic.com',
              config.apiKey,
            );
            if (fetched.length > 0) liveModels = fetched;
          } catch {
            // ignore network errors during background probe
          }
        }
      }
      if (liveModels.length > 0) {
        modelCache.set(cacheKey, { models: liveModels, fetchedAt: Date.now() });
      }
      return liveModels;
    })().finally(() => {
      inflightProbes.delete(cacheKey);
    });

    inflightProbes.set(cacheKey, p);
    return p;
  };

  if (opts?.forceRefresh) {
    const liveModels = await runLiveFetch();
    return dedupeModels([...liveModels, ...(config.availableModels || [])]);
  }

  // Non-blocking race: wait up to maxWaitMs (default 1800ms) for live discovery; if slower, finish warming cache in background
  const maxWaitMs = opts?.maxWaitMs ?? 1800;
  const fetchPromise = runLiveFetch();
  const liveModels = await Promise.race([
    fetchPromise,
    new Promise<string[]>((resolve) => setTimeout(() => resolve([]), maxWaitMs)),
  ]);
  return dedupeModels([...liveModels, ...(config.availableModels || [])]);
}
