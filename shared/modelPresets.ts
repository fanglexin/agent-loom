import type { EngineAdapterKind, EngineHealthInfo } from './types.js';

export interface ModelOption {
  value: string;
  label: string;
}

export const ADAPTER_MODEL_PRESETS: Record<EngineAdapterKind, ModelOption[]> = {
  antigravity: [
    { value: 'default', label: 'default（跟随 AGY 默认）' },
    { value: 'gemini-2.5-pro', label: 'gemini-2.5-pro' },
    { value: 'gemini-2.5-flash', label: 'gemini-2.5-flash' },
    { value: 'claude-sonnet-4-5', label: 'claude-sonnet-4-5' },
    { value: 'claude-opus-4-5', label: 'claude-opus-4-5' },
    { value: 'gpt-5', label: 'gpt-5' },
  ],
  codex: [
    { value: 'default', label: 'default（跟随 Codex 默认）' },
    { value: 'gpt-5.3-codex', label: 'gpt-5.3-codex' },
    { value: 'gpt-5.2-codex', label: 'gpt-5.2-codex' },
    { value: 'o3', label: 'o3' },
    { value: 'o4-mini', label: 'o4-mini' },
    { value: 'gpt-4.1', label: 'gpt-4.1' },
  ],
  'claude-code': [
    { value: 'default', label: 'default（跟随 Claude Code 默认）' },
    { value: 'claude-sonnet-4-5', label: 'claude-sonnet-4-5' },
    { value: 'claude-opus-4-5', label: 'claude-opus-4-5' },
    { value: 'claude-3-7-sonnet-latest', label: 'claude-3-7-sonnet-latest' },
    { value: 'claude-3-5-haiku-latest', label: 'claude-3-5-haiku-latest' },
  ],
  anthropic: [
    { value: 'claude-sonnet-4-20250514', label: 'claude-sonnet-4-20250514' },
    { value: 'claude-opus-4-20250514', label: 'claude-opus-4-20250514' },
    { value: 'claude-3-7-sonnet-latest', label: 'claude-3-7-sonnet-latest' },
    { value: 'claude-3-5-haiku-latest', label: 'claude-3-5-haiku-latest' },
  ],
  'gemini-cli': [
    { value: 'default', label: 'default（跟随 Gemini CLI 默认）' },
    { value: 'gemini-2.5-pro', label: 'gemini-2.5-pro' },
    { value: 'gemini-2.5-flash', label: 'gemini-2.5-flash' },
    { value: 'gemini-2.0-flash', label: 'gemini-2.0-flash' },
  ],
  'pi-cli': [
    { value: 'default', label: 'default（跟随 Pi 默认）' },
    { value: 'anthropic/claude-sonnet-5', label: 'anthropic/claude-sonnet-5' },
    { value: 'anthropic/claude-opus-5', label: 'anthropic/claude-opus-5' },
  ],
  ocr: [
    { value: 'default', label: 'default（跟随 OCR 默认）' },
    { value: 'deepseek-chat', label: 'deepseek-chat' },
    { value: 'deepseek-reasoner', label: 'deepseek-reasoner' },
  ],
  'openai-compatible': [
    { value: 'deepseek-reasoner', label: 'deepseek-reasoner' },
    { value: 'deepseek-chat', label: 'deepseek-chat' },
    { value: 'gpt-4o', label: 'gpt-4o' },
    { value: 'gpt-4o-mini', label: 'gpt-4o-mini' },
    { value: 'qwen-plus', label: 'qwen-plus' },
    { value: 'anthropic/claude-3.7-sonnet', label: 'anthropic/claude-3.7-sonnet' },
  ],
  'custom-cli': [{ value: 'default', label: 'default（跟随 CLI 默认）' }],
  deterministic: [{ value: 'builtin', label: 'builtin' }],
};

/**
 * Returns deduplicated selectable model options for a given engine,
 * merging fetched/detected availableModels, current configured model, and adapter presets.
 * When `respectEnabledFilter` is true (default) and `enabledModels` is non-empty,
 * only pinned/enabled models (plus the active defaultModel) are shown.
 */
export function getEngineModelOptions(
  eng?: Pick<EngineHealthInfo, 'adapterKind' | 'config'> | null,
  includeFollowDefault = false,
  respectEnabledFilter = true,
): ModelOption[] {
  const seen = new Set<string>();
  const out: ModelOption[] = [];

  const push = (value: string, label?: string) => {
    const clean = (value || '').trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    out.push({ value: clean, label: label || clean });
  };

  if (includeFollowDefault) {
    const engDefault = eng?.config?.defaultModel;
    push(
      'default',
      engDefault && engDefault !== 'default'
        ? `default（跟随引擎默认：${engDefault}）`
        : 'default（跟随引擎默认）',
    );
  }

  // 1. Dynamically fetched / detected models take top priority
  for (const m of eng?.config?.availableModels || []) {
    push(m);
  }

  // 2. Curated presets for this adapterKind (keeps friendly labels like "default（跟随 AGY 默认）")
  const presets = eng?.adapterKind ? ADAPTER_MODEL_PRESETS[eng.adapterKind] || [] : [];
  for (const p of presets) {
    push(p.value, p.label);
  }

  // 3. Current configured defaultModel (if custom and not already in presets)
  if (eng?.config?.defaultModel) {
    push(eng.config.defaultModel);
  }

  if (out.length === 0) {
    push('default', 'default（默认）');
  }

  const enabledList = (eng?.config?.enabledModels || []).map((m) => m.trim()).filter(Boolean);
  if (respectEnabledFilter && enabledList.length > 0) {
    const allow = new Set(enabledList);
    if (includeFollowDefault) allow.add('default');
    if (eng?.config?.defaultModel) allow.add(eng.config.defaultModel.trim());
    const filtered = out.filter((o) => allow.has(o.value));
    if (filtered.length > 0) return filtered;
  }

  return out;
}
