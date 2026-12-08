import type {
  DeviceEngineConfig,
  EngineAdapterKind,
  EngineTestResult,
  EngineType,
  InstalledSkillInfo,
  LocalDiscoveryItem,
  StorageInfo,
  ToolchainStatus,
} from '../../shared/types';
import { requestJson } from './http';

export interface CreateEnginePayload {
  engine?: string;
  displayName: string;
  adapterKind: EngineAdapterKind;
  providerPreset?: string;
  baseUrl?: string;
  apiKey?: string;
  binaryOverride?: string;
  customArgs?: string;
  availableModels?: string[];
  defaultModel?: string;
  defaultTimeoutSec?: number;
  maxConcurrency?: number;
  notes?: string;
}

export const systemApi = {
  getToolchain: () => requestJson<ToolchainStatus>('/api/toolchain'),
  getStorageInfo: () => requestJson<StorageInfo>('/api/storage'),
  getSkills: () => requestJson<InstalledSkillInfo[]>('/api/skills'),
  getDeviceEngines: () => requestJson<DeviceEngineConfig[]>('/api/engines'),
  createDeviceEngine: (payload: CreateEnginePayload) =>
    requestJson<DeviceEngineConfig>('/api/engines', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateDeviceEngine: (engine: EngineType, patch: Partial<DeviceEngineConfig>) =>
    requestJson<DeviceEngineConfig>(`/api/engines/${encodeURIComponent(engine)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteDeviceEngine: (engine: EngineType) =>
    requestJson<{ ok: boolean; engine: string }>(`/api/engines/${encodeURIComponent(engine)}`, {
      method: 'DELETE',
    }),
  testDeviceEngine: (engine: EngineType) =>
    requestJson<EngineTestResult>(`/api/engines/${encodeURIComponent(engine)}/test`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  fetchOpenAiModels: (params: { baseUrl?: string; apiKey?: string; engine?: string }) =>
    requestJson<{ ok: boolean; models: string[]; error?: string }>('/api/engines/fetch-models', {
      method: 'POST',
      body: JSON.stringify(params),
    }),
  discoverLocalTools: () =>
    requestJson<{ items: LocalDiscoveryItem[]; scannedAt: string }>('/api/discovery/local'),
  onboardLocalTool: (item: LocalDiscoveryItem, defaultModel?: string) =>
    requestJson<DeviceEngineConfig>('/api/discovery/local/onboard', {
      method: 'POST',
      body: JSON.stringify({
        engineId: item.engineId,
        adapterKind: item.adapterKind,
        displayName: item.displayName,
        binary: item.category === 'cli' ? item.binary : undefined,
        baseUrl: item.baseUrl,
        detectedModels: item.detectedModels,
        defaultModel,
      }),
    }),
};
