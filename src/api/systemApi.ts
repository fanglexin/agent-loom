import type {
  DeviceEngineConfig,
  EngineAdapterKind,
  EngineTestResult,
  EngineType,
  InstalledSkillInfo,
  LocalDiscoveryItem,
  StorageInfo,
  ToolchainStatus,
  WorkbenchPreferences,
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
  enabledModels?: string[];
  defaultModel?: string;
  defaultTimeoutSec?: number;
  maxConcurrency?: number;
  setAsPrimary?: boolean;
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
  testEngineConfig: (payload: Partial<CreateEnginePayload> & { adapterKind: EngineAdapterKind }) =>
    requestJson<EngineTestResult>('/api/engines/test-config', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  setPrimaryEngine: (engine: EngineType) =>
    requestJson<{ ok: boolean; primaryEngineId: EngineType; toolchain: ToolchainStatus }>(
      '/api/settings/primary-engine',
      {
        method: 'PUT',
        body: JSON.stringify({ engine }),
      },
    ),
  getWorkbenchPreferences: () => requestJson<WorkbenchPreferences>('/api/settings/preferences'),
  updateWorkbenchPreferences: (patch: Partial<WorkbenchPreferences>) =>
    requestJson<WorkbenchPreferences>('/api/settings/preferences', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),
  fetchOpenAiModels: (params: {
    baseUrl?: string;
    apiKey?: string;
    engine?: string;
    adapterKind?: EngineAdapterKind;
  }) =>
    requestJson<{ ok: boolean; models: string[]; error?: string }>('/api/engines/fetch-models', {
      method: 'POST',
      body: JSON.stringify(params),
    }),
  refreshEngineModels: (engine: EngineType) =>
    requestJson<{ ok: boolean; engine: string; models: string[] }>(
      `/api/engines/${encodeURIComponent(engine)}/refresh-models`,
      {
        method: 'POST',
        body: JSON.stringify({}),
      },
    ),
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
        customArgs: item.customArgs,
        providerPreset: item.providerPreset,
        envKeyName: item.envKeyName,
        notes: item.notes,
        detectedModels: item.detectedModels,
        defaultModel: defaultModel || item.defaultModel,
      }),
    }),
};
