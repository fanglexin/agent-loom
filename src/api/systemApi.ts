import type {
  DeviceEngineConfig,
  EngineType,
  InstalledSkillInfo,
  StorageInfo,
  ToolchainStatus,
} from '../../shared/types';
import { requestJson } from './http';

export const systemApi = {
  getToolchain: () => requestJson<ToolchainStatus>('/api/toolchain'),
  getStorageInfo: () => requestJson<StorageInfo>('/api/storage'),
  getSkills: () => requestJson<InstalledSkillInfo[]>('/api/skills'),
  getDeviceEngines: () => requestJson<DeviceEngineConfig[]>('/api/engines'),
  updateDeviceEngine: (engine: EngineType, patch: Partial<DeviceEngineConfig>) =>
    requestJson<DeviceEngineConfig>(`/api/engines/${encodeURIComponent(engine)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
};
