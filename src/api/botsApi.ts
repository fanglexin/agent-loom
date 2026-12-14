import type { BotChannelConfig, BotMessageRecord, BotPlatform, BotRoomConfig, BotRoomMode, SandboxMode } from '../../shared/types';
import { requestJson } from './http';

export function listBotChannels(): Promise<BotChannelConfig[]> {
  return requestJson('/api/bots/channels');
}

export function saveBotChannel(payload: {
  id?: string;
  platform?: BotPlatform;
  name: string;
  appId: string;
  appSecret?: string;
  enabled?: boolean;
  defaultSpecialistId?: string;
  specialistIds?: string[];
}): Promise<BotChannelConfig> {
  return requestJson('/api/bots/channels', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateBotChannel(
  id: string,
  patch: Partial<{
    name: string;
    enabled: boolean;
    defaultSpecialistId: string;
    specialistIds: string[];
  }>,
): Promise<BotChannelConfig> {
  return requestJson(`/api/bots/channels/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export function deleteBotChannel(id: string): Promise<{ ok: boolean }> {
  return requestJson(`/api/bots/channels/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function connectBotChannel(id: string): Promise<BotChannelConfig> {
  return requestJson(`/api/bots/channels/${encodeURIComponent(id)}/connect`, { method: 'POST' });
}

export function disconnectBotChannel(id: string): Promise<BotChannelConfig> {
  return requestJson(`/api/bots/channels/${encodeURIComponent(id)}/disconnect`, { method: 'POST' });
}

export function listBotRooms(channelId?: string): Promise<BotRoomConfig[]> {
  const q = channelId ? `?channelId=${encodeURIComponent(channelId)}` : '';
  return requestJson(`/api/bots/rooms${q}`);
}

export function updateBotRoom(
  id: string,
  patch: Partial<{
    title: string;
    mode: BotRoomMode;
    specialistIds: string[];
    defaultSpecialistId: string;
    maxDiscussRounds: number;
    targetRepo: string;
    sandbox: SandboxMode;
    adminOpenIds: string[];
    active: boolean;
  }>,
): Promise<BotRoomConfig> {
  return requestJson(`/api/bots/rooms/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export function listBotMessages(roomId?: string, limit = 100): Promise<BotMessageRecord[]> {
  const params = new URLSearchParams();
  if (roomId) params.set('roomId', roomId);
  params.set('limit', String(limit));
  return requestJson(`/api/bots/messages?${params.toString()}`);
}

export function fetchWeixinQrCode(): Promise<{ qrcode: string; qrcodeImgContent: string }> {
  return requestJson('/api/bots/weixin/qrcode', { method: 'POST' });
}

export function pollWeixinQrStatus(
  qrcode: string,
  name?: string,
): Promise<{ status: string; channel?: BotChannelConfig }> {
  const params = new URLSearchParams({ qrcode });
  if (name) params.set('name', name);
  return requestJson(`/api/bots/weixin/qrcode-status?${params.toString()}`);
}
