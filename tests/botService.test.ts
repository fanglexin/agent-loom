import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { BotChannelStatus } from '../shared/types.js';
import { createGuildServer } from '../server/index.js';
import type { IChannelAdapter, OutgoingCardOptions } from '../server/channels/feishuAdapter.js';
import { BotService } from '../server/domains/botService.js';
import { recruitNewSpecialist } from '../server/domains/specialistService.js';
import { EngineRegistry } from '../server/engines/registry.js';
import type { EngineExecutionRequest, EngineExecutionResult, IEngineAdapter } from '../server/engines/types.js';
import { SqliteGuildRepository } from '../server/storage/sqliteRepository.js';

const tempDirs: string[] = [];

class MockFeishuAdapter implements IChannelAdapter {
  status: BotChannelStatus = 'disconnected';
  reactionsAdded: Array<{ messageId: string; emojiType: string }> = [];
  reactionsRemoved: Array<{ messageId: string; reactionId: string }> = [];
  sentCards: OutgoingCardOptions[] = [];
  sentTexts: Array<{ chatId: string; text: string; replyToMsgId?: string }> = [];
  recalledIds: string[] = [];
  private seq = 1;

  constructor(
    public readonly channelId: string,
    private readonly onStatus: (status: BotChannelStatus, err?: string) => void,
  ) {}

  async connect(): Promise<void> {
    this.status = 'connected';
    this.onStatus('connected');
  }

  async disconnect(): Promise<void> {
    this.status = 'disconnected';
    this.onStatus('disconnected');
  }

  getStatus(): BotChannelStatus {
    return this.status;
  }

  async getChatTitle(): Promise<string | undefined> {
    return '研发协作测试群';
  }

  async addReaction(messageId: string, emojiType: string): Promise<string | undefined> {
    this.reactionsAdded.push({ messageId, emojiType });
    return `rx-${this.seq++}`;
  }

  async removeReaction(messageId: string, reactionId: string): Promise<void> {
    this.reactionsRemoved.push({ messageId, reactionId });
  }

  async sendCard(opts: OutgoingCardOptions): Promise<string | undefined> {
    this.sentCards.push(opts);
    return `om_card_${this.seq++}`;
  }

  async sendText(chatId: string, text: string, replyToMsgId?: string): Promise<string | undefined> {
    this.sentTexts.push({ chatId, text, replyToMsgId });
    return `om_text_${this.seq++}`;
  }

  async recallMessage(messageId: string): Promise<void> {
    this.recalledIds.push(messageId);
  }
}

function createTestEnv(
  engineHandler: (req: EngineExecutionRequest) => Promise<EngineExecutionResult>,
  opts: { debounceMs?: number } = {},
) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wh-bot-'));
  tempDirs.push(dir);
  const repo = new SqliteGuildRepository(dir);

  repo.upsertDeviceEngine({
    engine: 'antigravity',
    displayName: 'Mock Engine',
    adapterKind: 'antigravity',
    defaultModel: 'default',
    defaultTimeoutSec: 60,
    maxConcurrency: 2,
    supportsStreaming: false,
    enabled: true,
    source: 'discovered',
    updatedAt: new Date().toISOString(),
  });

  const engines = new EngineRegistry();
  const mockAdapter: IEngineAdapter = {
    engine: 'antigravity',
    displayName: 'Mock Engine',
    supportsStreaming: false,
    async probe() {
      return { available: true, binary: 'mock', version: '1.0' };
    },
    async execute(req) {
      return engineHandler(req);
    },
  };
  engines.register(mockAdapter);

  const adapters = new Map<string, MockFeishuAdapter>();
  const events: Array<{ event: string; payload: unknown }> = [];
  const bots = new BotService(
    repo,
    engines,
    (event, payload) => events.push({ event, payload }),
    {
      slowNoticeDelayMs: 0,
      debounceMs: opts.debounceMs ?? 0,
      adapterFactory: (ch, cb) => {
        const a = new MockFeishuAdapter(ch.id, cb.onStatusChange);
        adapters.set(ch.id, a);
        return a;
      },
    },
  );

  return { dir, repo, engines, bots, adapters, events };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    try {
      fs.rmSync(d, { recursive: true, force: true });
    } catch {
      // ignore windows file lock delay
    }
  }
});

describe('BotService (Feishu Long-Connection & Group Routing)', () => {
  it('saves channels with masked secret and connects/disconnects', async () => {
    const { bots } = createTestEnv(async () => ({
      exitCode: 0,
      stdout: 'ok',
      stderr: '',
      durationMs: 10,
      thinking: '',
      traceEvents: [],
    }));

    const ch = bots.saveChannel({
      name: 'AgentLoom 测试机器人',
      appId: 'cli_test_123',
      appSecret: 'secret_abcdef_xyz',
    });

    expect(ch.appSecret).toBeUndefined();
    expect(ch.hasAppSecret).toBe(true);
    expect(ch.appSecretMasked).toBe('sec***xyz');

    const connected = await bots.connectChannel(ch.id);
    expect(connected.status).toBe('connected');

    const disconnected = await bots.disconnectChannel(ch.id);
    expect(disconnected.status).toBe('disconnected');
  });

  it('adds THINKING reaction immediately, replaces with DONE, and enforces read-only sandbox', async () => {
    const capturedRequests: EngineExecutionRequest[] = [];
    const { repo, bots, adapters } = createTestEnv(async (req) => {
      capturedRequests.push(req);
      return {
        exitCode: 0,
        stdout: '<answer>建议按模块拆分接口。</answer>',
        stderr: '',
        durationMs: 120,
        thinking: '',
        traceEvents: [],
      };
    });

    const recruited = recruitNewSpecialist(repo, {
      personaName: '鲁班',
      name: '系统架构师',
      roleTitle: '架构师',
      tagline: '高可用架构设计',
      engine: 'antigravity',
      hireStatus: 'hired',
    });
    const architect = recruited.specialist!;

    const ch = bots.saveChannel({ name: 'AgentLoom', appId: 'cli_1', appSecret: 'sec_123456' });
    await bots.connectChannel(ch.id);
    const adapter = adapters.get(ch.id)!;

    // 1. Mention @鲁班 in group chat
    await bots.handleIncomingMessage({
      channelId: ch.id,
      platformMsgId: 'om_user_1',
      chatId: 'oc_group_1',
      chatType: 'group',
      senderId: 'ou_alice',
      senderType: 'user',
      messageType: 'text',
      text: '@AgentLoom @鲁班 请评审订单接口',
      mentions: [{ name: 'AgentLoom' }],
    });

    expect(capturedRequests.length).toBe(1);
    expect(capturedRequests[0].sandbox).toBe('read-only');
    expect(adapter.reactionsAdded[0]).toEqual({ messageId: 'om_user_1', emojiType: 'THINKING' });
    expect(adapter.reactionsRemoved.length).toBe(1);
    expect(adapter.reactionsAdded[1]).toEqual({ messageId: 'om_user_1', emojiType: 'DONE' });
    expect(adapter.sentCards.length).toBe(1);
    expect(adapter.sentCards[0].title).toContain('鲁班');
    expect(adapter.sentCards[0].markdown).toContain('建议按模块拆分接口');

    // 2. Deduplicate retried platformMsgId
    await bots.handleIncomingMessage({
      channelId: ch.id,
      platformMsgId: 'om_user_1',
      chatId: 'oc_group_1',
      chatType: 'group',
      senderId: 'ou_alice',
      senderType: 'user',
      messageType: 'text',
      text: '@AgentLoom @鲁班 请评审订单接口',
      mentions: [{ name: 'AgentLoom' }],
    });
    expect(capturedRequests.length).toBe(1);

    // 3. Ordinary message in mention mode is ignored
    await bots.handleIncomingMessage({
      channelId: ch.id,
      platformMsgId: 'om_user_2',
      chatId: 'oc_group_1',
      chatType: 'group',
      senderId: 'ou_bob',
      senderType: 'user',
      messageType: 'text',
      text: '大家中午吃什么？',
      mentions: [],
    });
    expect(capturedRequests.length).toBe(1);

    // 4. Quote/reply routing via parentId without @mentioning role name
    const sentCardMsgId = bots.listMessages().find((m) => m.specialistId === architect.id)!.platformMsgId;
    await bots.handleIncomingMessage({
      channelId: ch.id,
      platformMsgId: 'om_user_3',
      chatId: 'oc_group_1',
      chatType: 'group',
      parentId: sentCardMsgId,
      senderId: 'ou_alice',
      senderType: 'user',
      messageType: 'text',
      text: '能再展开说说缓存一致性吗？',
      mentions: [],
    });
    expect(capturedRequests.length).toBe(2);
  });

  it('supports /discuss mode with [PASS] skipping and /stop command', async () => {
    let callCount = 0;
    const { repo, bots, adapters } = createTestEnv(async (req) => {
      callCount += 1;
      // Second specialist outputs [PASS] to skip redundant chatter
      if (req.prompt.includes('严衡') && callCount <= 2) {
        return {
          exitCode: 0,
          stdout: '[PASS]',
          stderr: '',
          durationMs: 20,
          thinking: '',
          traceEvents: [],
        };
      }
      return {
        exitCode: 0,
        stdout: `第 ${callCount} 次发言建议`,
        stderr: '',
        durationMs: 30,
        thinking: '',
        traceEvents: [],
      };
    });

    const luban = recruitNewSpecialist(repo, {
      personaName: '鲁班',
      name: '架构师',
      roleTitle: '架构师',
      tagline: '架构',
      engine: 'antigravity',
      hireStatus: 'hired',
    }).specialist!;

    const ch = bots.saveChannel({ name: 'AgentLoom', appId: 'cli_2', appSecret: 'sec_123456' });
    await bots.connectChannel(ch.id);
    const adapter = adapters.get(ch.id)!;

    // Switch to discuss mode via command
    await bots.handleIncomingMessage({
      channelId: ch.id,
      platformMsgId: 'om_cmd_1',
      chatId: 'oc_group_2',
      chatType: 'group',
      senderId: 'ou_admin',
      senderType: 'user',
      messageType: 'text',
      text: '/discuss',
      mentions: [],
    });

    const rooms = bots.listRooms(ch.id);
    expect(rooms[0].mode).toBe('discuss');
    bots.updateRoom(rooms[0].id, { maxDiscussRounds: 2 });

    // Send unmentioned topic in discuss mode -> triggers discussion
    await bots.handleIncomingMessage({
      channelId: ch.id,
      platformMsgId: 'om_topic_1',
      chatId: 'oc_group_2',
      chatType: 'group',
      senderId: 'ou_alice',
      senderType: 'user',
      messageType: 'text',
      text: '我们来讨论下微服务拆分粒度',
      mentions: [],
    });

    // At least one specialist spoke, and [PASS] from 严衡 was skipped
    expect(adapter.sentCards.some((c) => c.markdown.includes('第 1 次发言建议'))).toBe(true);
    expect(adapter.sentCards.some((c) => c.markdown.includes('[PASS]'))).toBe(false);

    // /stop command
    await bots.handleIncomingMessage({
      channelId: ch.id,
      platformMsgId: 'om_cmd_stop',
      chatId: 'oc_group_2',
      chatType: 'group',
      senderId: 'ou_admin',
      senderType: 'user',
      messageType: 'text',
      text: '/stop',
      mentions: [],
    });
    expect(adapter.sentCards.some((c) => c.title.includes('已暂停当前讨论'))).toBe(true);
  });

  it('marks WARNING reaction and sends error card when engine throws', async () => {
    const { repo, bots, adapters } = createTestEnv(async () => {
      throw new Error('Model quota exceeded');
    });

    const luban = recruitNewSpecialist(repo, {
      personaName: '鲁班',
      name: '架构师',
      roleTitle: '架构师',
      tagline: '架构',
      engine: 'antigravity',
      hireStatus: 'hired',
    }).specialist!;

    const ch = bots.saveChannel({ name: 'AgentLoom', appId: 'cli_3', appSecret: 'sec_123456' });
    await bots.connectChannel(ch.id);
    const adapter = adapters.get(ch.id)!;

    await bots.handleIncomingMessage({
      channelId: ch.id,
      platformMsgId: 'om_err_1',
      chatId: 'oc_group_3',
      chatType: 'p2p',
      senderId: 'ou_user',
      senderType: 'user',
      messageType: 'text',
      text: '帮我分析下',
      mentions: [],
    });

    expect(adapter.reactionsAdded.some((r) => r.emojiType === 'THINKING')).toBe(true);
    expect(adapter.reactionsAdded.some((r) => r.emojiType === 'WARNING')).toBe(true);
    expect(adapter.sentCards.some((c) => c.title.includes('执行遇到异常') && c.markdown.includes('Model quota exceeded'))).toBe(true);
  });

  it('supports wecom platform channel creation and group @role routing', async () => {
    const { repo, bots, adapters } = createTestEnv(async () => ({
      exitCode: 0,
      stdout: '<answer>企微通道回复成功。</answer>',
      stderr: '',
      durationMs: 45,
      thinking: '',
      traceEvents: [],
    }));

    const luban = recruitNewSpecialist(repo, {
      personaName: '鲁班',
      name: '架构师',
      roleTitle: '架构师',
      tagline: '架构',
      engine: 'antigravity',
      hireStatus: 'hired',
    }).specialist!;

    const ch = bots.saveChannel({
      platform: 'wecom',
      name: 'AgentLoom 企业微信机器人',
      appId: 'aibot_12345',
      appSecret: 'wecom_secret_987',
    });

    expect(ch.platform).toBe('wecom');
    expect(ch.appSecretMasked).toBe('wec***987');

    await bots.connectChannel(ch.id);
    const adapter = adapters.get(ch.id)!;

    await bots.handleIncomingMessage({
      channelId: ch.id,
      platformMsgId: 'wc_msg_1',
      chatId: 'wr_group_1',
      chatType: 'group',
      senderId: 'zhangsan',
      senderType: 'user',
      messageType: 'text',
      text: '@鲁班 请看下这个需求',
      mentions: [{ name: 'bot' }],
    });

    expect(adapter.sentCards.length).toBe(1);
    expect(adapter.sentCards[0].title).toContain('鲁班');
    expect(adapter.sentCards[0].markdown).toContain('企微通道回复成功');
  });

  it('supports weixin 1v1 sticky role switching (/use) and consultation (/discuss)', async () => {
    const { repo, bots, adapters } = createTestEnv(async (req) => {
      const who = req.prompt.includes('严衡') ? '严衡' : '鲁班';
      return {
        exitCode: 0,
        stdout: `<answer>${who} 的 1v1 专业建议。</answer>`,
        stderr: '',
        durationMs: 40,
        thinking: '',
        traceEvents: [],
      };
    });

    const luban = recruitNewSpecialist(repo, {
      personaName: '鲁班',
      name: '架构师',
      roleTitle: '架构师',
      tagline: '架构',
      engine: 'antigravity',
      hireStatus: 'hired',
    }).specialist!;
    const tester = recruitNewSpecialist(repo, {
      personaName: '严衡',
      name: '测试专家',
      roleTitle: '测试',
      tagline: '测试',
      engine: 'antigravity',
      hireStatus: 'hired',
    }).specialist!;

    const ch = bots.saveChannel({
      platform: 'weixin',
      name: '个人微信 (1v1)',
      appId: 'ilink_bot_001',
      appSecret: 'bot_token_secret_123',
    });
    // Saving same (platform, appId) again must update instead of duplicating
    const chDup = bots.saveChannel({
      platform: 'weixin',
      name: '个人微信 (1v1)',
      appId: 'ilink_bot_001',
      appSecret: 'bot_token_secret_123',
    });
    expect(chDup.id).toBe(ch.id);
    expect(bots.listChannels().length).toBe(1);
    expect(ch.platform).toBe('weixin');
    await bots.connectChannel(ch.id);
    const adapter = adapters.get(ch.id)!;

    // 1. Switch sticky role via /use 严衡
    await bots.handleIncomingMessage({
      channelId: ch.id,
      platformMsgId: 'wx_use_1',
      chatId: 'wx_user_1',
      chatType: 'p2p',
      senderId: 'wx_user_1',
      senderType: 'user',
      messageType: 'text',
      text: '/use 严衡',
      mentions: [],
    });

    expect(adapter.sentTexts.some((t) => t.text.includes('严衡'))).toBe(true);
    const rooms = bots.listRooms(ch.id);
    expect(rooms[0].defaultSpecialistId).toBe(tester.id);

    // 2. Direct 1v1 follow-up goes to sticky role (严衡)
    await bots.handleIncomingMessage({
      channelId: ch.id,
      platformMsgId: 'wx_ask_1',
      chatId: 'wx_user_1',
      chatType: 'p2p',
      senderId: 'wx_user_1',
      senderType: 'user',
      messageType: 'text',
      text: '这个登录流程有哪些边界测试点？',
      mentions: [],
    });

    expect(adapter.sentCards.some((c) => c.title.includes('严衡') && c.markdown.includes('严衡 的 1v1 专业建议'))).toBe(true);

    // 3. 1v1 consultation via /discuss <topic>
    bots.updateRoom(rooms[0].id, { specialistIds: [luban.id, tester.id], maxDiscussRounds: 2 });
    await bots.handleIncomingMessage({
      channelId: ch.id,
      platformMsgId: 'wx_consult_1',
      chatId: 'wx_user_1',
      chatType: 'p2p',
      senderId: 'wx_user_1',
      senderType: 'user',
      messageType: 'text',
      text: '/discuss 评审下高并发库存扣减方案',
      mentions: [],
    });

    expect(adapter.sentCards.some((c) => c.title.includes('鲁班'))).toBe(true);
  });

  it('supports configurable workspace-write sandbox when targetRepo is set', async () => {
    const capturedSandboxes: string[] = [];
    const { repo, bots } = createTestEnv(async (req) => {
      capturedSandboxes.push(req.sandbox);
      return {
        exitCode: 0,
        stdout: '<answer>已写入分析结果。</answer>',
        stderr: '',
        durationMs: 25,
        thinking: '',
        traceEvents: [],
      };
    });

    const luban = recruitNewSpecialist(repo, {
      personaName: '鲁班',
      name: '架构师',
      roleTitle: '架构师',
      tagline: '架构',
      engine: 'antigravity',
      hireStatus: 'hired',
    }).specialist!;

    const ch = bots.saveChannel({
      platform: 'weixin',
      name: '个人微信',
      appId: 'ilink_bot_sbx',
      appSecret: 'bot_token_sbx',
    });
    await bots.connectChannel(ch.id);

    await bots.handleIncomingMessage({
      channelId: ch.id,
      platformMsgId: 'wx_sbx_1',
      chatId: 'wx_user_sbx',
      chatType: 'p2p',
      senderId: 'wx_user_sbx',
      senderType: 'user',
      messageType: 'text',
      text: '只读分析',
      mentions: [],
    });
    expect(capturedSandboxes[0]).toBe('read-only');

    const room = bots.listRooms(ch.id)[0];
    // Verify undefined fields in patch do not overwrite existing columns or break SQLite binding
    const updated = bots.updateRoom(room.id, {
      title: undefined,
      mode: undefined,
      sandbox: 'workspace-write',
      targetRepo: process.cwd(),
    });
    expect(updated.title).toBeTruthy();
    expect(updated.mode).toBe('mention');

    await bots.handleIncomingMessage({
      channelId: ch.id,
      platformMsgId: 'wx_sbx_2',
      chatId: 'wx_user_sbx',
      chatType: 'p2p',
      senderId: 'wx_user_sbx',
      senderType: 'user',
      messageType: 'text',
      text: '写入修改',
      mentions: [],
    });
    expect(capturedSandboxes[1]).toBe('workspace-write');
  });

  it('serves all bot HTTP routes without SQLite binding errors and cascades channel delete', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wh-bot-http-'));
    tempDirs.push(dir);
    const { server, ctx } = createGuildServer(dir);

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      // 1. Create channel via HTTP
      const createRes = await fetch(`${baseUrl}/api/bots/channels`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          platform: 'weixin',
          name: '个人微信 (1v1)',
          appId: 'ilink_http_01',
          appSecret: 'tok_http_01',
        }),
      });
      expect(createRes.status).toBe(200);
      const ch = (await createRes.json()) as { id: string; platform: string };
      expect(ch.platform).toBe('weixin');

      // Seed a room as if auto-discovered
      const room = ctx.repo.upsertBotRoom({
        id: 'BR-HTTP-1',
        channelId: ch.id,
        chatId: 'wx_http_user',
        chatType: 'p2p',
        title: '私聊 (wechat)',
        mode: 'mention',
        specialistIds: ['chief-interviewer'],
        defaultSpecialistId: 'chief-interviewer',
        maxDiscussRounds: 8,
        sandbox: 'read-only',
        adminOpenIds: [],
        active: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });

      // 2. Patch room via HTTP with BotsView 1v1 payload (omits title/mode)
      const patchRes = await fetch(`${baseUrl}/api/bots/rooms/${room.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          specialistIds: ['chief-interviewer'],
          defaultSpecialistId: '',
          targetRepo: dir,
          sandbox: 'workspace-write',
          active: true,
        }),
      });
      expect(patchRes.status).toBe(200);
      const patched = (await patchRes.json()) as { title: string; sandbox: string; defaultSpecialistId?: string };
      expect(patched.title).toBe('私聊 (wechat)');
      expect(patched.sandbox).toBe('workspace-write');
      expect(patched.defaultSpecialistId).toBeUndefined();

      // 3. Delete channel via HTTP -> cascades rooms
      const delRes = await fetch(`${baseUrl}/api/bots/channels/${ch.id}`, { method: 'DELETE' });
      expect(delRes.status).toBe(200);
      expect(ctx.repo.listBotRooms(ch.id).length).toBe(0);
    } finally {
      await ctx.bots.stopAll();
      ctx.scheduler.stop();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      ctx.repo.close();
    }
  });

  it('merges consecutive rapid messages within debounce window and serializes room turns', async () => {
    const prompts: string[] = [];
    const { repo, bots, adapters } = createTestEnv(
      async (req) => {
        prompts.push(req.prompt);
        await new Promise((r) => setTimeout(r, 25));
        return {
          exitCode: 0,
          stdout: `<answer>已合并处理第 ${prompts.length} 轮。</answer>`,
          stderr: '',
          durationMs: 25,
          thinking: '',
          traceEvents: [],
        };
      },
      { debounceMs: 50 },
    );

    const luban = recruitNewSpecialist(repo, {
      personaName: '鲁班',
      name: '架构师',
      roleTitle: '架构师',
      tagline: '架构',
      engine: 'antigravity',
      hireStatus: 'hired',
    }).specialist!;

    const ch = bots.saveChannel({
      platform: 'weixin',
      name: '个人微信',
      appId: 'ilink_debounce_1',
      appSecret: 'tok_debounce_1',
    });
    await bots.connectChannel(ch.id);
    const adapter = adapters.get(ch.id)!;

    // Two consecutive rapid messages from the same user
    await bots.handleIncomingMessage({
      channelId: ch.id,
      platformMsgId: 'wx_deb_1',
      chatId: 'wx_u_deb',
      chatType: 'p2p',
      senderId: 'wx_u_deb',
      senderType: 'user',
      messageType: 'text',
      text: '在吗',
      mentions: [],
    });
    await bots.handleIncomingMessage({
      channelId: ch.id,
      platformMsgId: 'wx_deb_2',
      chatId: 'wx_u_deb',
      chatType: 'p2p',
      senderId: 'wx_u_deb',
      senderType: 'user',
      messageType: 'text',
      text: '帮我看下订单接口',
      mentions: [],
    });

    // Wait for debounce window (50ms) + execution (25ms)
    await new Promise((r) => setTimeout(r, 140));

    expect(prompts.length).toBe(1);
    expect(prompts[0]).toContain('在吗');
    expect(prompts[0]).toContain('帮我看下订单接口');
    expect(adapter.sentCards.length).toBe(1);
    expect(adapter.sentCards[0].replyToMsgId).toBe('wx_deb_2');
    expect(adapter.reactionsAdded.filter((r) => r.emojiType === 'DONE').length).toBe(2);
    await bots.stopAll();
  });

  it('inherits channel defaultSpecialistId on first message before any room exists', async () => {
    const { repo, bots, adapters } = createTestEnv(async (req) => ({
      exitCode: 0,
      stdout: `<answer>${req.prompt.includes('严衡') ? '严衡已应答' : '其他角色'}</answer>`,
      stderr: '',
      durationMs: 20,
      thinking: '',
      traceEvents: [],
    }));

    const tester = recruitNewSpecialist(repo, {
      personaName: '严衡',
      name: '测试专家',
      roleTitle: '测试',
      tagline: '测试',
      engine: 'antigravity',
      hireStatus: 'hired',
    }).specialist!;

    const ch = bots.saveChannel({
      platform: 'weixin',
      name: '个人微信',
      appId: 'ilink_preselect',
      appSecret: 'tok_preselect',
    });
    // Configure role on channel BEFORE any user message arrives
    const updatedCh = bots.updateChannelDefaults(ch.id, { defaultSpecialistId: tester.id });
    expect(updatedCh.defaultSpecialistId).toBe(tester.id);

    await bots.connectChannel(ch.id);
    const adapter = adapters.get(ch.id)!;

    await bots.handleIncomingMessage({
      channelId: ch.id,
      platformMsgId: 'wx_first_1',
      chatId: 'wx_u_pre',
      chatType: 'p2p',
      senderId: 'wx_u_pre',
      senderType: 'user',
      messageType: 'text',
      text: '你好',
      mentions: [],
    });

    expect(adapter.sentCards.length).toBe(1);
    expect(adapter.sentCards[0].title).toContain('严衡');
    expect(adapter.sentCards[0].markdown).toContain('严衡已应答');
  });
});
