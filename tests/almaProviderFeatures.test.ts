import { describe, expect, it } from 'vitest';
import {
  buildAnthropicMessagesUrl,
  buildAnthropicModelsUrl,
} from '../server/engines/anthropicAdapter.js';
import {
  buildCompletionsUrl,
  isAzureOpenAiUrl,
} from '../server/engines/openAiCompatibleAdapter.js';
import { getEngineModelOptions } from '../shared/modelPresets.js';

describe('Alma-inspired provider features (Anthropic, Azure OpenAI, model visibility filtering)', () => {
  it('builds Anthropic native messages & models endpoints cleanly', () => {
    expect(buildAnthropicMessagesUrl('https://api.anthropic.com')).toBe('https://api.anthropic.com/v1/messages');
    expect(buildAnthropicMessagesUrl('https://api.anthropic.com/v1')).toBe('https://api.anthropic.com/v1/messages');
    expect(buildAnthropicMessagesUrl('https://proxy.example.com/v1/messages')).toBe(
      'https://proxy.example.com/v1/messages',
    );
    expect(buildAnthropicModelsUrl('https://api.anthropic.com')).toBe('https://api.anthropic.com/v1/models');
  });

  it('detects Azure OpenAI endpoints and constructs deployment completions URL with api-version', () => {
    expect(isAzureOpenAiUrl('https://my-corp.openai.azure.com')).toBe(true);
    expect(isAzureOpenAiUrl('https://my-corp.cognitiveservices.azure.com')).toBe(true);
    expect(isAzureOpenAiUrl('https://api.openai.com/v1')).toBe(false);

    expect(buildCompletionsUrl('https://my-corp.openai.azure.com', 'gpt-4o-prod')).toBe(
      'https://my-corp.openai.azure.com/openai/deployments/gpt-4o-prod/chat/completions?api-version=2024-10-21',
    );
    expect(
      buildCompletionsUrl('https://my-corp.openai.azure.com?api-version=2025-01-01-preview', 'o3-mini'),
    ).toBe(
      'https://my-corp.openai.azure.com/openai/deployments/o3-mini/chat/completions?api-version=2025-01-01-preview',
    );
  });

  it('filters selectable models by enabledModels while preserving active defaultModel', () => {
    const engine = {
      adapterKind: 'openai-compatible' as const,
      config: {
        engine: 'api-test',
        displayName: 'Test API',
        adapterKind: 'openai-compatible' as const,
        defaultModel: 'gpt-4o',
        availableModels: ['gpt-4o', 'gpt-4o-mini', 'o3-mini', 'text-embedding-3-large', 'whisper-1'],
        enabledModels: ['gpt-4o-mini', 'o3-mini'],
        defaultTimeoutSec: 180,
        maxConcurrency: 2,
        supportsStreaming: true,
        updatedAt: new Date().toISOString(),
      },
    };

    const filtered = getEngineModelOptions(engine, false, true).map((o) => o.value);
    expect(filtered).toEqual(['gpt-4o', 'gpt-4o-mini', 'o3-mini']);

    const unfiltered = getEngineModelOptions(engine, false, false).map((o) => o.value);
    expect(unfiltered).toContain('whisper-1');
    expect(unfiltered).toContain('text-embedding-3-large');
  });
});
