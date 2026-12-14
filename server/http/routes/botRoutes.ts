import type { BotPlatform, BotRoomMode, SandboxMode } from '../../../shared/types.js';
import { fetchWeixinQrCode, pollWeixinQrStatus } from '../../channels/weixinAdapter.js';
import { AppError } from '../../storage/repository.js';
import type { AppContext } from '../context.js';
import type { HttpRouter } from '../router.js';

const inFlightQrPolls = new Map<string, Promise<Record<string, unknown>>>();

export function registerBotRoutes(router: HttpRouter, ctx: AppContext): void {
  // ---- Bot Channels (Feishu Long-Connection) ----
  router.get('/api/bots/channels', ({ json }) => {
    json(200, ctx.bots.listChannels());
  });

  router.post('/api/bots/channels', async ({ readJson, json }) => {
    const body = await readJson();
    const platform: BotPlatform =
      body.platform === 'wecom' ? 'wecom' : body.platform === 'weixin' ? 'weixin' : 'feishu';
    const defaultName =
      platform === 'wecom' ? '企业微信机器人' : platform === 'weixin' ? '个人微信 (1v1)' : '飞书机器人';
    const saved = ctx.bots.saveChannel({
      id: body.id ? String(body.id) : undefined,
      platform,
      name: String(body.name || defaultName),
      appId: String(body.appId || ''),
      appSecret: body.appSecret !== undefined ? String(body.appSecret) : undefined,
      enabled: body.enabled !== undefined ? Boolean(body.enabled) : true,
      defaultSpecialistId:
        body.defaultSpecialistId !== undefined ? String(body.defaultSpecialistId) : undefined,
      specialistIds: Array.isArray(body.specialistIds)
        ? body.specialistIds.map((x) => String(x))
        : undefined,
    });
    json(200, saved);
  });

  router.patch('/api/bots/channels/:id', async ({ params, readJson, json }) => {
    const body = await readJson();
    const updated = ctx.bots.updateChannelDefaults(params.id, {
      name: body.name !== undefined ? String(body.name) : undefined,
      enabled: body.enabled !== undefined ? Boolean(body.enabled) : undefined,
      defaultSpecialistId:
        body.defaultSpecialistId !== undefined ? String(body.defaultSpecialistId) : undefined,
      specialistIds: Array.isArray(body.specialistIds)
        ? body.specialistIds.map((x) => String(x))
        : undefined,
    });
    json(200, updated);
  });

  // ---- Personal WeChat (iLink) QR Code Login ----
  router.post('/api/bots/weixin/qrcode', async ({ json }) => {
    const qr = await fetchWeixinQrCode();
    json(200, qr);
  });

  router.get('/api/bots/weixin/qrcode-status', async ({ url, json }) => {
    const qrcode = url.searchParams.get('qrcode') || '';
    if (!qrcode) {
      throw new AppError('VALIDATION_ERROR', '缺少 qrcode 参数', 400);
    }
    const name = url.searchParams.get('name') || '个人微信 (1v1)';

    const existingPromise = inFlightQrPolls.get(qrcode);
    if (existingPromise) {
      json(200, await existingPromise);
      return;
    }

    const work = (async () => {
      const statusRes = await pollWeixinQrStatus(qrcode);
      if (statusRes.status === 'confirmed' && statusRes.botToken) {
        const saved = ctx.bots.saveChannel({
          platform: 'weixin',
          name,
          appId: statusRes.ilinkBotId || `wx_${Date.now().toString(36)}`,
          appSecret: statusRes.botToken,
          enabled: true,
        });
        const connected = await ctx.bots.connectChannel(saved.id);
        return { status: 'confirmed', channel: connected };
      }
      return { status: statusRes.status };
    })();

    inFlightQrPolls.set(qrcode, work);
    try {
      json(200, await work);
    } finally {
      inFlightQrPolls.delete(qrcode);
    }
  });

  router.delete('/api/bots/channels/:id', async ({ params, json }) => {
    const deleted = await ctx.bots.deleteChannel(params.id);
    json(200, { ok: deleted });
  });

  router.post('/api/bots/channels/:id/connect', async ({ params, json }) => {
    const ch = await ctx.bots.connectChannel(params.id);
    json(200, ch);
  });

  router.post('/api/bots/channels/:id/disconnect', async ({ params, json }) => {
    const ch = await ctx.bots.disconnectChannel(params.id);
    json(200, ch);
  });

  // ---- Bot Rooms (Groups & P2P Chats) ----
  router.get('/api/bots/rooms', ({ url, json }) => {
    const channelId = url.searchParams.get('channelId') || undefined;
    json(200, ctx.bots.listRooms(channelId));
  });

  router.patch('/api/bots/rooms/:id', async ({ params, readJson, json }) => {
    const body = await readJson();
    const updated = ctx.bots.updateRoom(params.id, {
      title: body.title !== undefined ? String(body.title) : undefined,
      mode: body.mode === 'discuss' || body.mode === 'mention' ? (body.mode as BotRoomMode) : undefined,
      specialistIds: Array.isArray(body.specialistIds)
        ? body.specialistIds.map((x) => String(x))
        : undefined,
      defaultSpecialistId:
        body.defaultSpecialistId !== undefined ? String(body.defaultSpecialistId) : undefined,
      maxDiscussRounds:
        body.maxDiscussRounds !== undefined ? Number(body.maxDiscussRounds) : undefined,
      targetRepo: body.targetRepo !== undefined ? String(body.targetRepo) : undefined,
      sandbox:
        body.sandbox === 'workspace-write' || body.sandbox === 'read-only'
          ? (body.sandbox as SandboxMode)
          : undefined,
      adminOpenIds: Array.isArray(body.adminOpenIds)
        ? body.adminOpenIds.map((x) => String(x))
        : undefined,
      active: body.active !== undefined ? Boolean(body.active) : undefined,
    });
    json(200, updated);
  });

  // ---- Bot Activity Messages ----
  router.get('/api/bots/messages', ({ url, json }) => {
    const roomId = url.searchParams.get('roomId') || undefined;
    const limit = Number(url.searchParams.get('limit') || 100);
    json(200, ctx.bots.listMessages(roomId, Number.isFinite(limit) ? limit : 100));
  });
}
