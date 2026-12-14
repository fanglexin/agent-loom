import fs from 'node:fs';
import type {
  BotChannelConfig,
  BotChannelStatus,
  BotMessageRecord,
  BotPlatform,
  BotRoomConfig,
  SandboxMode,
  SpecialistProfile,
} from '../../shared/types.js';
import {
  FeishuAdapter,
  type IChannelAdapter,
  type IncomingBotMessage,
  type IncomingCardAction,
} from '../channels/feishuAdapter.js';
import { WecomAdapter } from '../channels/wecomAdapter.js';
import { WeixinIlinkAdapter } from '../channels/weixinAdapter.js';
import { parseSpecialistOutput } from '../engines/protocolParser.js';
import type { EngineRegistry } from '../engines/registry.js';
import { AppError, type IGuildRepository } from '../storage/repository.js';
import { formatLessonsForPrompt, retrieveContextualLessons } from './learningService.js';
import { composeSpecialistPrompt } from './promptBuilder.js';

export type BotEventEmitter = (event: string, payload: unknown) => void;

export type ChannelAdapterFactory = (
  channel: BotChannelConfig,
  callbacks: {
    onStatusChange: (status: BotChannelStatus, lastError?: string) => void;
    onMessage: (msg: IncomingBotMessage) => void;
    onCardAction: (action: IncomingCardAction) => void;
  },
) => IChannelAdapter;

export interface BotServiceOptions {
  adapterFactory?: ChannelAdapterFactory;
  slowNoticeDelayMs?: number;
  /** Debounce window (ms) to merge consecutive messages from the same user in a room. Default 2000ms. */
  debounceMs?: number;
}

export function maskSecret(secret?: string): string {
  const s = (secret || '').trim();
  if (!s) return '';
  if (s.length <= 6) return '***';
  return `${s.slice(0, 3)}***${s.slice(-3)}`;
}

export function sanitizeChannelForClient(ch: BotChannelConfig): BotChannelConfig {
  const raw = ch.appSecret || '';
  return {
    ...ch,
    appSecret: undefined,
    hasAppSecret: Boolean(raw),
    appSecretMasked: maskSecret(raw),
  };
}

function stripLeadingCommands(text: string): string {
  return text.replace(/^@\S+\s*/, '').trim();
}

interface PendingDebounceEntry {
  room: BotRoomConfig;
  latestMsg: IncomingBotMessage;
  texts: string[];
  reactionIds: Array<{ msgId: string; reactionId?: string }>;
  timer: ReturnType<typeof setTimeout>;
}

export class BotService {
  private adapters = new Map<string, IChannelAdapter>();
  private roomAborts = new Map<string, AbortController>();
  private roomQueues = new Map<string, Promise<void>>();
  private roomQueueVersions = new Map<string, number>();
  private pendingDebounces = new Map<string, PendingDebounceEntry>();
  private adapterFactory: ChannelAdapterFactory;
  private slowNoticeDelayMs: number;
  private debounceMs: number;

  constructor(
    private readonly repo: IGuildRepository,
    private readonly engines: EngineRegistry,
    private readonly emit: BotEventEmitter,
    options: BotServiceOptions = {},
  ) {
    this.slowNoticeDelayMs = options.slowNoticeDelayMs ?? 15_000;
    this.debounceMs = options.debounceMs ?? 2_000;
    this.adapterFactory =
      options.adapterFactory ||
      ((channel, callbacks) => {
        if (channel.platform === 'wecom') {
          return new WecomAdapter(channel.id, channel.appId, channel.appSecret || '', callbacks);
        }
        if (channel.platform === 'weixin') {
          return new WeixinIlinkAdapter(channel.id, channel.appId, channel.appSecret || '', callbacks);
        }
        return new FeishuAdapter(channel.id, channel.appId, channel.appSecret || '', callbacks);
      });
  }

  async startAllEnabled(): Promise<void> {
    const channels = this.repo.listBotChannels().filter((c) => c.enabled && c.appId && c.appSecret);
    for (const ch of channels) {
      try {
        await this.connectChannel(ch.id);
      } catch (err) {
        console.warn(`[worthyhall] Failed to auto-connect bot channel ${ch.name}:`, err);
      }
    }
  }

  async stopAll(): Promise<void> {
    for (const entry of this.pendingDebounces.values()) {
      clearTimeout(entry.timer);
    }
    this.pendingDebounces.clear();
    for (const roomAbort of this.roomAborts.values()) {
      roomAbort.abort();
    }
    this.roomAborts.clear();
    this.roomQueues.clear();
    for (const adapter of this.adapters.values()) {
      await adapter.disconnect();
    }
    this.adapters.clear();
  }

  listChannels(): BotChannelConfig[] {
    return this.repo.listBotChannels().map((ch) => {
      const liveStatus = this.adapters.get(ch.id)?.getStatus();
      return sanitizeChannelForClient(liveStatus ? { ...ch, status: liveStatus } : ch);
    });
  }

  saveChannel(input: {
    id?: string;
    platform?: BotPlatform;
    name: string;
    appId: string;
    appSecret?: string;
    enabled?: boolean;
    defaultSpecialistId?: string;
    specialistIds?: string[];
  }): BotChannelConfig {
    const name = input.name.trim();
    const appId = input.appId.trim();
    if (!name) throw new AppError('VALIDATION_ERROR', '渠道名称不能为空', 400);
    if (!appId) throw new AppError('VALIDATION_ERROR', 'App ID / Bot ID 不能为空', 400);

    const platform: BotPlatform = input.platform || 'feishu';
    const existing =
      (input.id ? this.repo.getBotChannel(input.id) : undefined) ||
      this.repo.listBotChannels().find((c) => c.platform === platform && c.appId === appId);
    const appSecret = input.appSecret?.trim() || existing?.appSecret || '';
    if (!appSecret) throw new AppError('VALIDATION_ERROR', 'App Secret / Secret 不能为空', 400);

    const now = new Date().toISOString();
    const saved = this.repo.upsertBotChannel({
      id: existing?.id || input.id || `BOT-${Date.now().toString(36)}`,
      platform: existing?.platform || platform,
      name,
      appId,
      appSecret,
      enabled: input.enabled ?? existing?.enabled ?? true,
      status: existing?.status || 'disconnected',
      lastError: existing?.lastError,
      defaultSpecialistId:
        input.defaultSpecialistId !== undefined
          ? input.defaultSpecialistId || undefined
          : existing?.defaultSpecialistId,
      specialistIds:
        input.specialistIds !== undefined
          ? input.specialistIds
          : existing?.specialistIds || [],
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    });
    return sanitizeChannelForClient(saved);
  }

  updateChannelDefaults(
    id: string,
    patch: { defaultSpecialistId?: string; specialistIds?: string[]; name?: string; enabled?: boolean },
  ): BotChannelConfig {
    const ch = this.repo.getBotChannel(id);
    if (!ch) throw new AppError('NOT_FOUND', `未找到机器人渠道 ${id}`, 404);

    const nextDefault =
      patch.defaultSpecialistId !== undefined
        ? patch.defaultSpecialistId || undefined
        : ch.defaultSpecialistId;

    let nextPool = patch.specialistIds !== undefined ? patch.specialistIds : ch.specialistIds || [];
    if (nextDefault && !nextPool.includes(nextDefault)) {
      nextPool = [nextDefault, ...nextPool];
    }

    const updated = this.repo.upsertBotChannel({
      ...ch,
      name: patch.name !== undefined ? patch.name.trim() || ch.name : ch.name,
      enabled: patch.enabled !== undefined ? patch.enabled : ch.enabled,
      defaultSpecialistId: nextDefault,
      specialistIds: nextPool,
    });

    // Sync default role to existing rooms of this channel if defaultSpecialistId was explicitly updated
    if (patch.defaultSpecialistId !== undefined) {
      for (const room of this.repo.listBotRooms(id)) {
        const roomPool =
          nextDefault && !room.specialistIds.includes(nextDefault)
            ? [nextDefault, ...room.specialistIds]
            : room.specialistIds;
        this.updateRoom(room.id, {
          defaultSpecialistId: nextDefault || '',
          specialistIds: roomPool,
        });
      }
    }

    const sanitized = sanitizeChannelForClient(updated);
    this.emit('bot:channel_status', sanitized);
    return sanitized;
  }

  async deleteChannel(id: string): Promise<boolean> {
    await this.disconnectChannel(id);
    return this.repo.deleteBotChannel(id);
  }

  async connectChannel(id: string): Promise<BotChannelConfig> {
    const ch = this.repo.getBotChannel(id);
    if (!ch) throw new AppError('NOT_FOUND', `未找到机器人渠道 ${id}`, 404);
    if (!ch.appId || !ch.appSecret) {
      throw new AppError('VALIDATION_ERROR', '请先配置 App ID 和 App Secret', 400);
    }

    const prev = this.adapters.get(id);
    if (prev) {
      await prev.disconnect();
      this.adapters.delete(id);
    }

    const adapter = this.adapterFactory(ch, {
      onStatusChange: (status, lastError) => {
        const cur = this.repo.getBotChannel(id);
        if (cur) {
          const updated = this.repo.upsertBotChannel({
            ...cur,
            status,
            lastError,
          });
          this.emit('bot:channel_status', sanitizeChannelForClient(updated));
        }
      },
      onMessage: (msg) => {
        void this.handleIncomingMessage(msg);
      },
      onCardAction: (action) => {
        void this.handleCardAction(action);
      },
    });

    this.adapters.set(id, adapter);
    await adapter.connect();
    const updated = this.repo.upsertBotChannel({
      ...ch,
      enabled: true,
      status: adapter.getStatus(),
      lastError: undefined,
    });
    const sanitized = sanitizeChannelForClient(updated);
    this.emit('bot:channel_status', sanitized);
    return sanitized;
  }

  async disconnectChannel(id: string): Promise<BotChannelConfig> {
    const ch = this.repo.getBotChannel(id);
    if (!ch) throw new AppError('NOT_FOUND', `未找到机器人渠道 ${id}`, 404);
    const adapter = this.adapters.get(id);
    if (adapter) {
      await adapter.disconnect();
      this.adapters.delete(id);
    }
    const updated = this.repo.upsertBotChannel({
      ...ch,
      status: 'disconnected',
      lastError: undefined,
    });
    const sanitized = sanitizeChannelForClient(updated);
    this.emit('bot:channel_status', sanitized);
    return sanitized;
  }

  listRooms(channelId?: string): BotRoomConfig[] {
    return this.repo.listBotRooms(channelId);
  }

  updateRoom(
    id: string,
    patch: Partial<
      Pick<
        BotRoomConfig,
        | 'title'
        | 'mode'
        | 'specialistIds'
        | 'defaultSpecialistId'
        | 'maxDiscussRounds'
        | 'targetRepo'
        | 'sandbox'
        | 'adminOpenIds'
        | 'active'
      >
    >,
  ): BotRoomConfig {
    const room = this.repo.getBotRoom(id);
    if (!room) throw new AppError('NOT_FOUND', `未找到群聊配置 ${id}`, 404);
    const cleanPatch = Object.fromEntries(
      Object.entries(patch).filter(([, v]) => v !== undefined),
    ) as Partial<BotRoomConfig>;
    const updated = this.repo.upsertBotRoom({
      ...room,
      ...cleanPatch,
      maxDiscussRounds: Math.max(1, Math.min(20, cleanPatch.maxDiscussRounds ?? room.maxDiscussRounds)),
    });
    this.emit('bot:room_updated', updated);
    return updated;
  }

  listMessages(roomId?: string, limit = 100): BotMessageRecord[] {
    return this.repo.listBotMessages(roomId, limit);
  }

  private async ensureRoom(msg: IncomingBotMessage): Promise<BotRoomConfig> {
    const existing = this.repo.getBotRoomByChat(msg.channelId, msg.chatId);
    if (existing) return existing;

    const adapter = this.adapters.get(msg.channelId);
    const channel = this.repo.getBotChannel(msg.channelId);
    const remoteTitle = msg.chatType === 'group' ? await adapter?.getChatTitle(msg.chatId) : undefined;
    const hired = this.repo.listSpecialists().filter((s) => s.hireStatus === 'hired');
    const channelPool = (channel?.specialistIds || []).filter((id) =>
      Boolean(this.repo.getSpecialist(id)),
    );
    const defaultIds =
      channelPool.length > 0 ? channelPool : hired.slice(0, 3).map((s) => s.id);
    const defaultSpecialistId =
      (channel?.defaultSpecialistId && this.repo.getSpecialist(channel.defaultSpecialistId)
        ? channel.defaultSpecialistId
        : undefined) || defaultIds[0];
    if (defaultSpecialistId && !defaultIds.includes(defaultSpecialistId)) {
      defaultIds.unshift(defaultSpecialistId);
    }
    const now = new Date().toISOString();

    const created = this.repo.upsertBotRoom({
      id: `BR-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      channelId: msg.channelId,
      chatId: msg.chatId,
      chatType: msg.chatType,
      title:
        remoteTitle ||
        (msg.chatType === 'p2p'
          ? `${channel?.platform === 'weixin' ? '微信私聊' : channel?.platform === 'wecom' ? '企微私聊' : '私聊'} (${msg.senderId.slice(-6)})`
          : `${channel?.platform === 'wecom' ? '企微群' : '飞书群'} (${msg.chatId.slice(-6)})`),
      mode: 'mention',
      specialistIds: defaultIds,
      defaultSpecialistId,
      maxDiscussRounds: 8,
      sandbox: 'read-only',
      adminOpenIds: [],
      active: true,
      createdAt: now,
      updatedAt: now,
    });
    this.emit('bot:room_updated', created);
    return created;
  }

  private isAdminAllowed(room: BotRoomConfig, openId: string): boolean {
    if (!room.adminOpenIds || room.adminOpenIds.length === 0) return true;
    return room.adminOpenIds.includes(openId);
  }

  private matchSpecialistsInText(text: string, pool: SpecialistProfile[]): SpecialistProfile[] {
    const matched: SpecialistProfile[] = [];
    const lower = text.toLowerCase();
    for (const sp of pool) {
      const candidates = [sp.personaName, sp.name, sp.roleTitle]
        .map((s) => s?.trim())
        .filter((s): s is string => Boolean(s));
      const hit = candidates.some((c) => {
        const cl = c.toLowerCase();
        return (
          lower.includes(`@${cl}`) ||
          lower.includes(`/${cl}`) ||
          lower.startsWith(`${cl}:`) ||
          lower.startsWith(`${cl}：`)
        );
      });
      if (hit) matched.push(sp);
    }
    return matched;
  }

  async handleIncomingMessage(msg: IncomingBotMessage): Promise<void> {
    // 1. Deduplicate retried Feishu events
    if (this.repo.getBotMessageByPlatformId(msg.platformMsgId)) {
      return;
    }

    const adapter = this.adapters.get(msg.channelId);
    const room = await this.ensureRoom(msg);
    if (!room.active) return;

    const cleanText = stripLeadingCommands(msg.text);
    const now = new Date().toISOString();

    const userRecord = this.repo.upsertBotMessage({
      id: `BM-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}-u`,
      roomId: room.id,
      platformMsgId: msg.platformMsgId,
      rootId: msg.rootId,
      parentId: msg.parentId,
      senderType: 'user',
      senderId: msg.senderId,
      content: msg.text,
      status: 'done',
      createdAt: now,
    });
    this.emit('bot:message', userRecord);

    if (!cleanText || cleanText === '[图片消息]' || cleanText === '[语音消息]' || cleanText.startsWith('[文件:')) {
      if (msg.chatType === 'p2p' || msg.mentions.length > 0) {
        await adapter?.sendText(
          room.chatId,
          '当前暂仅支持文本与已转写语音消息，请发送文字描述你的问题。',
          msg.platformMsgId,
        );
      }
      return;
    }

    // 2. Built-in slash commands
    const cmdLower = cleanText.toLowerCase();
    if (cmdLower === '/stop' || cmdLower === '暂停' || cmdLower === '先停一下') {
      if (!this.isAdminAllowed(room, msg.senderId)) {
        await adapter?.sendText(room.chatId, '⚠️ 仅管理员可执行暂停操作。', msg.platformMsgId);
        return;
      }
      this.abortRoomDiscussion(room.id);
      await adapter?.sendCard({
        chatId: room.chatId,
        replyToMsgId: msg.platformMsgId,
        title: '🛑 已暂停当前讨论',
        template: 'orange',
        markdown: '已中止本群尚未发出的自动讨论队列。随时发送新话题或输入 `/discuss` 可继续。',
      });
      return;
    }

    if (cmdLower === '/discuss' || cmdLower === '/mode discuss') {
      if (!this.isAdminAllowed(room, msg.senderId)) {
        await adapter?.sendText(room.chatId, '⚠️ 仅管理员可切换群聊模式。', msg.platformMsgId);
        return;
      }
      const updated = this.updateRoom(room.id, { mode: 'discuss' });
      await adapter?.sendCard({
        chatId: room.chatId,
        replyToMsgId: msg.platformMsgId,
        title: '🔥 已切换为【自由讨论模式】',
        template: 'green',
        markdown: `群内成员无需 \`@\` 即可发言，绑定角色将围绕话题自由接力补充（每轮上限 **${updated.maxDiscussRounds}** 次发言）。\n\n发送 \`/stop\` 或点击下方按钮可随时暂停。`,
        actions: [
          { label: '🛑 暂停讨论', type: 'danger', value: { action: 'pause_discuss', roomId: room.id } },
          { label: '切回点名模式', type: 'default', value: { action: 'switch_mode', roomId: room.id, mode: 'mention' } },
        ],
      });
      return;
    }

    if (cmdLower === '/mention' || cmdLower === '/mode mention') {
      if (!this.isAdminAllowed(room, msg.senderId)) {
        await adapter?.sendText(room.chatId, '⚠️ 仅管理员可切换群聊模式。', msg.platformMsgId);
        return;
      }
      this.abortRoomDiscussion(room.id);
      this.updateRoom(room.id, { mode: 'mention' });
      await adapter?.sendCard({
        chatId: room.chatId,
        replyToMsgId: msg.platformMsgId,
        title: '🎯 已切换为【精准点名模式】',
        template: 'blue',
        markdown: '仅在群内 `@角色名` 或引用角色回复时响应，普通群聊消息不会触发推理。',
      });
      return;
    }

    const pool = room.specialistIds
      .map((id) => this.repo.getSpecialist(id))
      .filter((s): s is SpecialistProfile => Boolean(s));

    if (cmdLower === '/roles') {
      const allHired = this.repo.listSpecialists().filter((s) => s.hireStatus === 'hired');
      const extraHired =
        room.chatType === 'p2p'
          ? allHired.filter((s) => !pool.some((p) => p.id === s.id))
          : [];
      const lines: string[] = [];
      if (pool.length > 0) {
        lines.push('**当前会话角色**：');
        lines.push(
          ...pool.map((s) => {
            const isDef = s.id === (room.defaultSpecialistId || pool[0]?.id);
            return `- ${isDef ? '★ ' : ''}**${s.personaName || s.name}**（${s.roleTitle}）`;
          }),
        );
      }
      if (extraHired.length > 0) {
        lines.push('\n**其他可切换的已雇佣角色**：');
        lines.push(...extraHired.map((s) => `- **${s.personaName || s.name}**（${s.roleTitle}）`));
      }
      if (lines.length === 0) {
        lines.push('当前尚未雇佣任何专家角色，请先在 WorthyHall「角色管理」中创建或雇佣角色。');
      } else if (room.chatType === 'p2p') {
        lines.push('\n💡 发送 `/use 角色名` 或 `/切换 角色名` 即可切换当前对话专家。');
      }
      await adapter?.sendCard({
        chatId: room.chatId,
        replyToMsgId: msg.platformMsgId,
        title: '🎭 可用专家阵容',
        template: 'wathet',
        markdown: lines.join('\n'),
        actions: pool.slice(0, 4).map((s) => ({
          label: `点名 ${s.personaName || s.name}`,
          type: 'default',
          value: { action: 'select_role', roomId: room.id, specialistId: s.id },
        })),
      });
      return;
    }

    if (cmdLower === '/status') {
      const readyEngines = this.repo.listDeviceEngines().filter((e) => e.enabled !== false).length;
      const defSp =
        (room.defaultSpecialistId && pool.find((s) => s.id === room.defaultSpecialistId)) || pool[0];
      await adapter?.sendCard({
        chatId: room.chatId,
        replyToMsgId: msg.platformMsgId,
        title: '📊 WorthyHall 工作台状态',
        template: 'turquoise',
        markdown: [
          `- **会话类型**：${room.chatType === 'p2p' ? '1v1 私聊' : '群聊'}`,
          `- **当前模式**：${room.mode === 'discuss' ? '自由讨论模式' : room.chatType === 'p2p' ? '1v1 粘性直连' : '精准点名模式'}`,
          `- **当前默认角色**：${defSp ? `${defSp.personaName || defSp.name}（${defSp.roleTitle}）` : '未指定'}`,
          `- **已绑定角色**：${pool.map((s) => s.personaName || s.name).join('、') || '无'}`,
          `- **已启用引擎数**：${readyEngines}`,
          `- **安全沙箱**：${room.sandbox === 'workspace-write' && room.targetRepo ? '允许写入工作区（`workspace-write`）' : '只读模式（`read-only`）'}`,
        ].join('\n'),
      });
      return;
    }

    // 1v1 sticky role switch command: /use <roleName> or /切换 <roleName>
    if (cmdLower === '/use' || cmdLower === '/切换') {
      await adapter?.sendText(
        room.chatId,
        '用法：`/use 角色名` 或 `/切换 角色名`（例如 `/切换 鲁班`）。发送 `/roles` 可查看所有可用角色。',
        msg.platformMsgId,
      );
      return;
    }

    if (cmdLower.startsWith('/use ') || cmdLower.startsWith('/切换 ')) {
      const targetName = cleanText.replace(/^\/(use|切换)\s+/i, '').trim();
      const channel = this.repo.getBotChannel(msg.channelId);
      const hasChannelWhitelist = Boolean(channel?.specialistIds && channel.specialistIds.length > 0);
      const allHired = this.repo.listSpecialists().filter((s) => s.hireStatus === 'hired');
      const searchPool = hasChannelWhitelist && pool.length > 0 ? pool : allHired;
      const matched = this.matchSpecialistsInText(`@${targetName}`, searchPool);
      const picked = matched[0];
      if (!picked) {
        await adapter?.sendText(
          room.chatId,
          `未找到名为「${targetName}」的专家角色。发送 \`/roles\` 可查看当前可用角色。`,
          msg.platformMsgId,
        );
        return;
      }
      const nextIds = room.specialistIds.includes(picked.id)
        ? room.specialistIds
        : [...room.specialistIds, picked.id];
      this.updateRoom(room.id, {
        specialistIds: nextIds,
        defaultSpecialistId: picked.id,
      });
      await adapter?.sendText(
        room.chatId,
        `✅ 已切换当前对话角色为 **${picked.personaName || picked.name}**（${picked.roleTitle}），接下来可直接提问。`,
        msg.platformMsgId,
      );
      return;
    }

    if (pool.length === 0) {
      if (msg.chatType === 'p2p' || msg.mentions.length > 0) {
        await adapter?.sendText(
          room.chatId,
          '当前会话尚未绑定任何专家角色，请先在 WorthyHall「机器人 → 会话与角色」中拉入角色。',
          msg.platformMsgId,
        );
      }
      return;
    }

    // 3. Route according to room mode (or 1v1 /discuss <topic> expert consultation)
    const isP2pConsult = msg.chatType === 'p2p' && cmdLower.startsWith('/discuss ');
    if ((room.mode === 'discuss' && msg.chatType === 'group') || isP2pConsult) {
      this.clearRoomDebounces(room.id);
      await this.enqueueRoomTask(room.id, async () => {
        await this.runDiscussionLoop(room, pool, msg, adapter);
      });
      return;
    }

    // Mention / P2P mode: debounce consecutive messages from the same user, then execute serially per room
    if (this.debounceMs > 0) {
      const debounceKey = `${room.id}:${msg.senderId}`;
      const existingDebounce = this.pendingDebounces.get(debounceKey);
      const reactionId = await adapter?.addReaction(msg.platformMsgId, 'THINKING');

      if (existingDebounce) {
        clearTimeout(existingDebounce.timer);
        existingDebounce.latestMsg = msg;
        existingDebounce.texts.push(cleanText);
        existingDebounce.reactionIds.push({ msgId: msg.platformMsgId, reactionId });
        existingDebounce.timer = setTimeout(() => {
          void this.flushDebouncedMessages(debounceKey);
        }, this.debounceMs);
      } else {
        const entry: PendingDebounceEntry = {
          room,
          latestMsg: msg,
          texts: [cleanText],
          reactionIds: [{ msgId: msg.platformMsgId, reactionId }],
          timer: setTimeout(() => {
            void this.flushDebouncedMessages(debounceKey);
          }, this.debounceMs),
        };
        this.pendingDebounces.set(debounceKey, entry);
      }
      return;
    }

    await this.enqueueRoomTask(room.id, async () => {
      await this.processMentionOrP2pTurn(room, msg, cleanText, [], adapter);
    });
  }

  private clearRoomDebounces(roomId: string): void {
    for (const [key, entry] of this.pendingDebounces.entries()) {
      if (entry.room.id === roomId) {
        clearTimeout(entry.timer);
        this.pendingDebounces.delete(key);
      }
    }
  }

  private async flushDebouncedMessages(debounceKey: string): Promise<void> {
    const entry = this.pendingDebounces.get(debounceKey);
    if (!entry) return;
    this.pendingDebounces.delete(debounceKey);

    const adapter = this.adapters.get(entry.latestMsg.channelId);
    const mergedText = entry.texts.join('\n');
    await this.enqueueRoomTask(entry.room.id, async () => {
      await this.processMentionOrP2pTurn(
        entry.room,
        entry.latestMsg,
        mergedText,
        entry.reactionIds,
        adapter,
      );
    });
  }

  private enqueueRoomTask(roomId: string, task: () => Promise<void>): Promise<void> {
    const expectedVersion = this.roomQueueVersions.get(roomId) || 0;
    const prev = this.roomQueues.get(roomId) || Promise.resolve();
    const next = prev
      .catch(() => {})
      .then(async () => {
        if ((this.roomQueueVersions.get(roomId) || 0) !== expectedVersion) {
          return;
        }
        await task();
      });
    this.roomQueues.set(roomId, next);
    return next;
  }

  private async processMentionOrP2pTurn(
    room: BotRoomConfig,
    msg: IncomingBotMessage,
    cleanText: string,
    preAddedReactions: Array<{ msgId: string; reactionId?: string }>,
    adapter?: IChannelAdapter,
  ): Promise<void> {
    const freshRoom = this.repo.getBotRoom(room.id) || room;
    const pool = freshRoom.specialistIds
      .map((id) => this.repo.getSpecialist(id))
      .filter((s): s is SpecialistProfile => Boolean(s));
    if (pool.length === 0) return;

    // Mention / P2P mode
    const channel = this.repo.getBotChannel(freshRoom.channelId);
    const hasChannelWhitelist = Boolean(channel?.specialistIds && channel.specialistIds.length > 0);
    const mentionText = msg.text !== cleanText ? `${msg.text}\n${cleanText}` : cleanText;
    let targets = this.matchSpecialistsInText(mentionText, pool);
    if (targets.length === 0 && !hasChannelWhitelist) {
      const allHired = this.repo.listSpecialists().filter((s) => s.hireStatus === 'hired');
      targets = this.matchSpecialistsInText(mentionText, allHired);
    }

    // Quote/reply routing via parentId
    if (targets.length === 0 && msg.parentId) {
      const parentMsg = this.repo.getBotMessageByPlatformId(msg.parentId);
      if (parentMsg?.specialistId) {
        const quoted =
          pool.find((s) => s.id === parentMsg.specialistId) ||
          (!hasChannelWhitelist ? this.repo.getSpecialist(parentMsg.specialistId) : undefined);
        if (quoted) targets = [quoted];
      }
    }

    // Fallback to default specialist if @bot or p2p
    if (targets.length === 0 && (msg.chatType === 'p2p' || msg.mentions.length > 0)) {
      const def =
        (freshRoom.defaultSpecialistId && pool.find((s) => s.id === freshRoom.defaultSpecialistId)) || pool[0];
      if (def) targets = [def];
    }

    if (targets.length === 0) {
      // Ordinary group chat message in mention mode -> clean up any pre-added reaction and ignore
      for (const rx of preAddedReactions) {
        if (rx.reactionId) await adapter?.removeReaction(rx.msgId, rx.reactionId);
      }
      return;
    }

    const reactions = [...preAddedReactions];
    if (reactions.length === 0) {
      const reactionId = await adapter?.addReaction(msg.platformMsgId, 'THINKING');
      reactions.push({ msgId: msg.platformMsgId, reactionId });
    } else if (channel?.platform === 'weixin') {
      // Refresh typing indicator right when queued turn actually starts executing
      void adapter?.addReaction(msg.platformMsgId, 'THINKING');
    }

    const typingRefreshTimer =
      channel?.platform === 'weixin'
        ? setInterval(() => {
            void adapter?.addReaction(msg.platformMsgId, 'THINKING');
          }, 10_000)
        : null;

    let slowNoticeMsgId: string | undefined;
    const slowTimer =
      this.slowNoticeDelayMs > 0 && channel?.platform === 'feishu'
        ? setTimeout(() => {
            void adapter
              ?.sendText(
                freshRoom.chatId,
                `🤔 ${targets.map((t) => t.personaName || t.name).join('、')} 正在深度分析中，请稍候…`,
                msg.platformMsgId,
              )
              .then((id) => {
                slowNoticeMsgId = id;
              });
          }, this.slowNoticeDelayMs)
        : null;

    try {
      for (const sp of targets) {
        await this.executeAndReplySpecialist(freshRoom, sp, msg, cleanText, adapter);
      }
      if (typingRefreshTimer) clearInterval(typingRefreshTimer);
      for (const rx of reactions) {
        if (rx.reactionId) await adapter?.removeReaction(rx.msgId, rx.reactionId);
        await adapter?.addReaction(rx.msgId, 'DONE');
      }
    } catch (err) {
      if (typingRefreshTimer) clearInterval(typingRefreshTimer);
      for (const rx of reactions) {
        if (rx.reactionId) await adapter?.removeReaction(rx.msgId, rx.reactionId);
        await adapter?.addReaction(rx.msgId, 'WARNING');
      }
      const errText = err instanceof Error ? err.message : String(err);
      const errRecord = this.repo.upsertBotMessage({
        id: `BM-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}-err`,
        roomId: freshRoom.id,
        platformMsgId: `err-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
        rootId: msg.rootId || msg.platformMsgId,
        parentId: msg.platformMsgId,
        senderType: 'system',
        senderId: 'system',
        senderName: '系统异常',
        content: `执行遇到异常：${errText}`,
        status: 'error',
        errorMessage: errText,
        createdAt: new Date().toISOString(),
      });
      this.emit('bot:message', errRecord);
      await adapter
        ?.sendCard({
          chatId: freshRoom.chatId,
          replyToMsgId: msg.platformMsgId,
          title: '⚠️ 执行遇到异常',
          template: 'red',
          markdown: `处理请求时发生错误：\`${errText.slice(0, 300)}\``,
        })
        .catch(() => {});
    } finally {
      if (typingRefreshTimer) clearInterval(typingRefreshTimer);
      if (slowTimer) clearTimeout(slowTimer);
      if (slowNoticeMsgId) await adapter?.recallMessage(slowNoticeMsgId);
    }
  }

  private abortRoomDiscussion(roomId: string): void {
    this.roomQueueVersions.set(roomId, (this.roomQueueVersions.get(roomId) || 0) + 1);
    this.clearRoomDebounces(roomId);
    const prev = this.roomAborts.get(roomId);
    if (prev) {
      prev.abort();
      this.roomAborts.delete(roomId);
    }
  }

  private async runDiscussionLoop(
    room: BotRoomConfig,
    pool: SpecialistProfile[],
    triggerMsg: IncomingBotMessage,
    adapter?: IChannelAdapter,
  ): Promise<void> {
    this.abortRoomDiscussion(room.id);
    const ac = new AbortController();
    this.roomAborts.set(room.id, ac);

    const reactionId = await adapter?.addReaction(triggerMsg.platformMsgId, 'THINKING');
    let spokeCount = 0;
    const maxTurns = Math.max(1, Math.min(20, room.maxDiscussRounds || 8));

    try {
      // Allow explicit @role to speak first if mentioned
      const explicit = this.matchSpecialistsInText(triggerMsg.text, pool);
      const orderedPool =
        explicit.length > 0
          ? [...explicit, ...pool.filter((s) => !explicit.some((e) => e.id === s.id))]
          : pool;

      let round = 0;
      while (spokeCount < maxTurns && !ac.signal.aborted) {
        let anySpokeThisPass = false;
        for (const sp of orderedPool) {
          if (ac.signal.aborted || spokeCount >= maxTurns) break;
          const spoke = await this.executeAndReplySpecialist(
            room,
            sp,
            triggerMsg,
            stripLeadingCommands(triggerMsg.text),
            adapter,
            { isDiscussMode: true, signal: ac.signal },
          );
          if (spoke) {
            spokeCount += 1;
            anySpokeThisPass = true;
          }
        }
        round += 1;
        if (!anySpokeThisPass || round >= 2) break;
      }

      if (!ac.signal.aborted && spokeCount >= maxTurns) {
        await adapter?.sendCard({
          chatId: room.chatId,
          title: `💬 本轮圆桌讨论已达上限（${maxTurns} 次发言）`,
          template: 'grey',
          markdown: '为避免刷屏已自动暂停。发送新消息可继续讨论，或输入 `/mention` 切回点名模式。',
          actions: [
            { label: '切回点名模式', type: 'default', value: { action: 'switch_mode', roomId: room.id, mode: 'mention' } },
          ],
        });
      }

      if (reactionId) await adapter?.removeReaction(triggerMsg.platformMsgId, reactionId);
      if (!ac.signal.aborted) {
        await adapter?.addReaction(triggerMsg.platformMsgId, 'DONE');
      }
    } catch (err) {
      if (reactionId) await adapter?.removeReaction(triggerMsg.platformMsgId, reactionId);
      if (!ac.signal.aborted) {
        await adapter?.addReaction(triggerMsg.platformMsgId, 'WARNING');
      }
    } finally {
      if (this.roomAborts.get(room.id) === ac) {
        this.roomAborts.delete(room.id);
      }
    }
  }

  private async executeAndReplySpecialist(
    room: BotRoomConfig,
    sp: SpecialistProfile,
    triggerMsg: IncomingBotMessage,
    userText: string,
    adapter?: IChannelAdapter,
    opts?: { isDiscussMode?: boolean; signal?: AbortSignal },
  ): Promise<boolean> {
    if (opts?.signal?.aborted) return false;

    const history = this.repo.listBotMessages(room.id, 16);
    const contextLines = history.map((m) => {
      const who =
        m.senderType === 'user'
          ? `群成员(${m.senderId.slice(-6)})`
          : m.senderName || m.specialistId || 'AI';
      return `【${who}】：${m.content.slice(0, 1200)}`;
    });

    const lessons = retrieveContextualLessons(this.repo, sp.id, undefined, 4);
    const discussInstruction = opts?.isDiscussMode
      ? '\n\n【自由讨论模式规则】你正在飞书群聊中与其他角色一起讨论。如果你有新的补充、专业建议或不同意见，请简明扼要地直接发表（适合手机端阅读）；如果前面角色已经说得很完整、你没有实质补充，请**只输出 `[PASS]`** 保持沉默。'
      : '';

    const effectiveSandbox: SandboxMode =
      room.sandbox === 'workspace-write' && Boolean(room.targetRepo?.trim())
        ? 'workspace-write'
        : 'read-only';

    const taskPrompt = [
      room.targetRepo
        ? `关联代码工作区（${effectiveSandbox === 'workspace-write' ? '允许写入修改' : '仅只读分析'}）：${room.targetRepo}`
        : '模式：专家协作对话（无本地写权限）',
      `最近对话上下文：\n${contextLines.join('\n\n')}`,
      `最新触发消息：${userText}${discussInstruction}`,
    ].join('\n\n');

    const fullPrompt = composeSpecialistPrompt(sp, taskPrompt, {
      injectedLessonsMarkdown: formatLessonsForPrompt(lessons),
      allowPeerReject: false,
      includeExecutionProtocol: false,
    });

    const effectiveRepo = room.targetRepo?.trim() || sp.defaultWorkingDir?.trim() || '';
    const cwd = effectiveRepo && fs.existsSync(effectiveRepo) ? effectiveRepo : this.repo.paths.projectRoot;

    const resolved = await this.engines.resolveExecutionEngine(sp.engine, this.repo);
    const res = await this.engines.execute(
      {
        engine: resolved.engine,
        model: sp.model,
        effort: sp.effort,
        sandbox: effectiveSandbox,
        prompt: fullPrompt,
        cwd,
      },
      {},
      resolved.config,
    );

    if (opts?.signal?.aborted) return false;

    const rawOutput = (res.stdout || res.stderr || '').trim();
    if (res.exitCode !== 0) {
      let errDetail = res.stderr?.trim() || rawOutput || `引擎退出码 ${res.exitCode}`;
      try {
        const parsedErr = JSON.parse(rawOutput) as { result?: { error?: string }; error?: string };
        errDetail = parsedErr?.result?.error || parsedErr?.error || errDetail;
      } catch {
        // not JSON
      }
      throw new Error(errDetail);
    }
    const parsed = parseSpecialistOutput(rawOutput, res.thinking || '');
    const answerText = (parsed.answer || rawOutput || '(无输出)').trim();

    if (opts?.isDiscussMode && /^\[PASS\]$/i.test(answerText)) {
      return false;
    }

    const displayName = sp.personaName || sp.name;
    const durationSec = (res.durationMs / 1000).toFixed(1);
    const sentMsgId = await adapter?.sendCard({
      chatId: room.chatId,
      replyToMsgId: triggerMsg.platformMsgId,
      title: `🎭 ${displayName}`,
      subtitle: sp.roleTitle,
      template: 'blue',
      markdown: answerText,
      footer: `${resolved.engine} · 耗时 ${durationSec}s · 引用此卡片可直接追问 ${displayName}`,
      actions:
        room.mode === 'discuss'
          ? [{ label: '🛑 暂停讨论', type: 'danger', value: { action: 'pause_discuss', roomId: room.id } }]
          : undefined,
    });

    const record = this.repo.upsertBotMessage({
      id: `BM-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      roomId: room.id,
      platformMsgId: sentMsgId || `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      rootId: triggerMsg.rootId || triggerMsg.platformMsgId,
      parentId: triggerMsg.platformMsgId,
      senderType: 'specialist',
      senderId: sp.id,
      senderName: displayName,
      specialistId: sp.id,
      content: answerText,
      engine: resolved.engine,
      durationMs: res.durationMs,
      status: 'done',
      createdAt: new Date().toISOString(),
    });
    this.emit('bot:message', record);
    return true;
  }

  async handleCardAction(action: IncomingCardAction): Promise<void> {
    const act = action.actionValue?.action;
    const roomId = action.actionValue?.roomId;
    if (!act || !roomId) return;
    const room = this.repo.getBotRoom(roomId);
    if (!room) return;
    const adapter = this.adapters.get(action.channelId);

    if (act === 'pause_discuss') {
      if (!this.isAdminAllowed(room, action.operatorOpenId)) return;
      this.abortRoomDiscussion(room.id);
      await adapter?.sendText(room.chatId, '🛑 已通过卡片按钮暂停当前讨论。', action.messageId);
    } else if (act === 'switch_mode') {
      if (!this.isAdminAllowed(room, action.operatorOpenId)) return;
      const nextMode = action.actionValue.mode === 'discuss' ? 'discuss' : 'mention';
      if (nextMode === 'mention') this.abortRoomDiscussion(room.id);
      this.updateRoom(room.id, { mode: nextMode });
      await adapter?.sendText(
        room.chatId,
        nextMode === 'discuss' ? '🔥 已切换为【自由讨论模式】。' : '🎯 已切换为【精准点名模式】。',
      );
    } else if (act === 'select_role') {
      const spId = action.actionValue.specialistId;
      const sp = spId ? this.repo.getSpecialist(spId) : undefined;
      if (sp) {
        this.updateRoom(room.id, { defaultSpecialistId: sp.id });
        await adapter?.sendText(
          room.chatId,
          `✅ 已将默认响应角色切换为 **${sp.personaName || sp.name}**（${sp.roleTitle}），现在可直接提问或 \`@\` 我。`,
        );
      }
    }
  }
}
