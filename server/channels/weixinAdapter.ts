import type { BotChannelStatus } from '../../shared/types.js';
import type {
  IChannelAdapter,
  IncomingBotMessage,
  IncomingCardAction,
  OutgoingCardOptions,
} from './feishuAdapter.js';

const ILINK_BASE_URL = 'https://ilinkai.weixin.qq.com';

export interface WeixinQrCodeResult {
  qrcode: string;
  qrcodeImgContent: string;
}

export interface WeixinQrStatusResult {
  status: 'wait' | 'scaned' | 'confirmed' | 'expired' | string;
  botToken?: string;
  ilinkBotId?: string;
  ilinkUserId?: string;
}

export interface WeixinAdapterCallbacks {
  onStatusChange: (status: BotChannelStatus, lastError?: string) => void;
  onMessage: (msg: IncomingBotMessage) => void;
  onCardAction: (action: IncomingCardAction) => void;
}

function buildRandomUinHeader(): string {
  const n = Math.floor(Math.random() * 0xffffffff);
  return Buffer.from(String(n), 'utf-8').toString('base64');
}

function buildIlinkHeaders(botToken?: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-WECHAT-UIN': buildRandomUinHeader(),
  };
  if (botToken) {
    headers.AuthorizationType = 'ilink_bot_token';
    headers.Authorization = `Bearer ${botToken}`;
  }
  return headers;
}

export async function fetchWeixinQrCode(): Promise<WeixinQrCodeResult> {
  const res = await fetch(`${ILINK_BASE_URL}/ilink/bot/get_bot_qrcode?bot_type=3`, {
    method: 'GET',
    headers: buildIlinkHeaders(),
  });
  if (!res.ok) {
    throw new Error(`获取微信登录二维码失败 (HTTP ${res.status})`);
  }
  const data = (await res.json()) as Record<string, unknown>;
  const qrcode = String(data.qrcode || '');
  const qrcodeImgContent = String(data.qrcode_img_content || '');
  if (!qrcode || !qrcodeImgContent) {
    throw new Error('微信接口未返回有效的二维码数据');
  }
  return { qrcode, qrcodeImgContent };
}

export async function pollWeixinQrStatus(qrcode: string): Promise<WeixinQrStatusResult> {
  const url = `${ILINK_BASE_URL}/ilink/bot/get_qrcode_status?qrcode=${encodeURIComponent(qrcode)}`;
  const res = await fetch(url, {
    method: 'GET',
    headers: buildIlinkHeaders(),
  });
  if (!res.ok) {
    throw new Error(`查询微信扫码状态失败 (HTTP ${res.status})`);
  }
  const data = (await res.json()) as Record<string, unknown>;
  return {
    status: String(data.status || 'wait'),
    botToken: data.bot_token ? String(data.bot_token) : undefined,
    ilinkBotId: data.ilink_bot_id ? String(data.ilink_bot_id) : undefined,
    ilinkUserId: data.ilink_user_id ? String(data.ilink_user_id) : undefined,
  };
}

export class WeixinIlinkAdapter implements IChannelAdapter {
  private status: BotChannelStatus = 'disconnected';
  private pollAbort: AbortController | null = null;
  private getUpdatesBuf = '';
  private contextTokenByUser = new Map<string, string>();
  private contextTokenByMsgId = new Map<string, string>();
  private typingTicketByUser = new Map<string, string>();
  private userByMsgId = new Map<string, string>();
  private seq = 1;

  constructor(
    public readonly channelId: string,
    private readonly botId: string,
    private readonly botToken: string,
    private readonly callbacks: WeixinAdapterCallbacks,
  ) {}

  getStatus(): BotChannelStatus {
    return this.status;
  }

  private setStatus(status: BotChannelStatus, lastError?: string): void {
    this.status = status;
    this.callbacks.onStatusChange(status, lastError);
  }

  async connect(): Promise<void> {
    if (this.pollAbort) {
      await this.disconnect();
    }
    if (!this.botToken) {
      this.setStatus('error', '缺少个人微信 bot_token，请重新扫码登录');
      throw new Error('缺少个人微信 bot_token，请重新扫码登录');
    }

    const ac = new AbortController();
    this.pollAbort = ac;
    this.setStatus('connected');

    // Start single-instance long-polling loop in background
    void this.runLongPollLoop(ac.signal);
  }

  private async runLongPollLoop(signal: AbortSignal): Promise<void> {
    let consecutiveErrors = 0;
    while (!signal.aborted) {
      try {
        const pollSignal = AbortSignal.any([signal, AbortSignal.timeout(45_000)]);
        const res = await fetch(`${ILINK_BASE_URL}/ilink/bot/getupdates`, {
          method: 'POST',
          headers: buildIlinkHeaders(this.botToken),
          body: JSON.stringify({
            get_updates_buf: this.getUpdatesBuf,
            base_info: { channel_version: '1.0.0' },
          }),
          signal: pollSignal,
        });

        if (!res.ok) {
          throw new Error(`iLink getupdates HTTP ${res.status}`);
        }

        const data = (await res.json()) as Record<string, any>;
        const apiErrCode = Number(data.errcode ?? data.ret ?? 0);
        if (apiErrCode !== 0) {
          const errMsg = String(data.errmsg || `iLink 接口返回错误 (${apiErrCode})`);
          // Session expired (-14) or auth invalid -> stop polling and surface error
          if (apiErrCode === -14 || apiErrCode === 401 || apiErrCode === 40001) {
            this.setStatus('error', `微信登录状态已失效 (${apiErrCode})，请重新扫码`);
            break;
          }
          throw new Error(errMsg);
        }
        consecutiveErrors = 0;

        if (typeof data.get_updates_buf === 'string' && data.get_updates_buf) {
          this.getUpdatesBuf = data.get_updates_buf;
        }

        const msgs = Array.isArray(data.msgs) ? data.msgs : [];
        for (const m of msgs) {
          if (!m || typeof m !== 'object') continue;
          const fromUserId = String(m.from_user_id || '');
          if (!fromUserId || fromUserId === this.botId) continue;

          const msgId = String(m.message_id || m.client_msg_id || `wx_${Date.now()}_${this.seq++}`);
          const contextToken = m.context_token ? String(m.context_token) : undefined;
          if (contextToken) {
            this.contextTokenByUser.set(fromUserId, contextToken);
            this.contextTokenByMsgId.set(msgId, contextToken);
            if (this.contextTokenByUser.size > 200) {
              const first = this.contextTokenByUser.keys().next().value;
              if (first) this.contextTokenByUser.delete(first);
            }
            if (this.contextTokenByMsgId.size > 500) {
              const first = this.contextTokenByMsgId.keys().next().value;
              if (first) this.contextTokenByMsgId.delete(first);
            }
          }
          this.userByMsgId.set(msgId, fromUserId);
          if (this.userByMsgId.size > 500) {
            const first = this.userByMsgId.keys().next().value;
            if (first) this.userByMsgId.delete(first);
          }

          let text = '';
          const itemList = Array.isArray(m.item_list) ? m.item_list : [];
          for (const item of itemList) {
            if (item?.type === 1 && item?.text_item?.text) {
              text += String(item.text_item.text);
            } else if (item?.type === 3 && item?.voice_item?.text) {
              text += String(item.voice_item.text);
            }
          }
          if (!text && m.text_payload?.text) {
            text = String(m.text_payload.text);
          }
          text = text.trim();
          if (!text) continue;

          queueMicrotask(() => {
            this.callbacks.onMessage({
              channelId: this.channelId,
              platformMsgId: msgId,
              chatId: fromUserId,
              chatType: 'p2p',
              senderId: fromUserId,
              senderType: 'user',
              messageType: 'text',
              text,
              mentions: [],
            });
          });
        }
      } catch (err) {
        if (signal.aborted) break;
        consecutiveErrors += 1;
        const msg = err instanceof Error ? err.message : String(err);
        if (consecutiveErrors >= 5) {
          this.setStatus('error', msg);
        }
        await new Promise((r) => setTimeout(r, Math.min(10_000, 1500 * consecutiveErrors)));
      }
    }
  }

  async disconnect(): Promise<void> {
    if (this.pollAbort) {
      this.pollAbort.abort();
      this.pollAbort = null;
    }
    this.setStatus('disconnected');
  }

  async getChatTitle(): Promise<string | undefined> {
    return undefined;
  }

  private async ensureTypingTicket(toUserId: string): Promise<string | undefined> {
    const cached = this.typingTicketByUser.get(toUserId);
    if (cached) return cached;
    try {
      const res = await fetch(`${ILINK_BASE_URL}/ilink/bot/getconfig`, {
        method: 'POST',
        headers: buildIlinkHeaders(this.botToken),
        body: JSON.stringify({
          ilink_user_id: toUserId,
          context_token: this.contextTokenByUser.get(toUserId),
        }),
      });
      if (!res.ok) return undefined;
      const data = (await res.json()) as Record<string, unknown>;
      const ticket = data.typing_ticket ? String(data.typing_ticket) : undefined;
      if (ticket) this.typingTicketByUser.set(toUserId, ticket);
      return ticket;
    } catch {
      return undefined;
    }
  }

  async addReaction(messageId: string, emojiType: string): Promise<string | undefined> {
    if (emojiType !== 'THINKING') return undefined;
    const toUserId = this.userByMsgId.get(messageId);
    if (!toUserId) return undefined;
    const ticket = await this.ensureTypingTicket(toUserId);
    if (!ticket) return undefined;
    try {
      await fetch(`${ILINK_BASE_URL}/ilink/bot/sendtyping`, {
        method: 'POST',
        headers: buildIlinkHeaders(this.botToken),
        body: JSON.stringify({
          ilink_user_id: toUserId,
          typing_ticket: ticket,
          status: 1,
        }),
      });
    } catch {
      // ignore typing status errors
    }
    return undefined;
  }

  async removeReaction(messageId: string): Promise<void> {
    const toUserId = this.userByMsgId.get(messageId);
    if (!toUserId) return;
    const ticket = this.typingTicketByUser.get(toUserId);
    if (!ticket) return;
    try {
      await fetch(`${ILINK_BASE_URL}/ilink/bot/sendtyping`, {
        method: 'POST',
        headers: buildIlinkHeaders(this.botToken),
        body: JSON.stringify({
          ilink_user_id: toUserId,
          typing_ticket: ticket,
          status: 2,
        }),
      });
    } catch {
      // ignore typing cancel errors
    }
  }

  async sendCard(opts: OutgoingCardOptions): Promise<string | undefined> {
    const header = opts.subtitle ? `【${opts.title} · ${opts.subtitle}】` : `【${opts.title}】`;
    const parts = [header, opts.markdown];
    if (opts.footer) {
      parts.push(`— ${opts.footer}`);
    }
    return this.sendText(opts.chatId, parts.join('\n\n'), opts.replyToMsgId);
  }

  private chunkText(text: string, maxLen = 3500): string[] {
    if (text.length <= maxLen) return [text];
    const chunks: string[] = [];
    let remaining = text;
    while (remaining.length > maxLen) {
      let splitIdx = remaining.lastIndexOf('\n', maxLen);
      if (splitIdx < maxLen * 0.4) splitIdx = maxLen;
      chunks.push(remaining.slice(0, splitIdx).trim());
      remaining = remaining.slice(splitIdx).trim();
    }
    if (remaining) chunks.push(remaining);
    return chunks;
  }

  async sendText(chatId: string, text: string, replyToMsgId?: string): Promise<string | undefined> {
    const chunks = this.chunkText(text, 3500);
    const contextToken =
      (replyToMsgId ? this.contextTokenByMsgId.get(replyToMsgId) : undefined) ||
      this.contextTokenByUser.get(chatId);
    let lastMsgId: string | undefined;

    for (const chunk of chunks) {
      const clientMsgId = `wh_wx_${Date.now().toString(36)}_${this.seq++}`;
      const res = await fetch(`${ILINK_BASE_URL}/ilink/bot/sendmessage`, {
        method: 'POST',
        headers: buildIlinkHeaders(this.botToken),
        body: JSON.stringify({
          msg: {
            from_user_id: '',
            to_user_id: chatId,
            client_id: clientMsgId,
            message_type: 2,
            message_state: 2,
            context_token: contextToken,
            item_list: [
              {
                type: 1,
                text_item: { text: chunk },
              },
            ],
          },
          base_info: { channel_version: '1.0.0' },
        }),
      });
      const rawBody = await res.text().catch(() => '');
      console.log(
        `[worthyhall:weixin] sendmessage status=${res.status} hasCtx=${Boolean(contextToken)} len=${chunk.length} resp=${rawBody.slice(0, 200)}`,
      );
      if (!res.ok) {
        console.error(`[worthyhall:weixin] sendmessage HTTP ${res.status}: ${rawBody}`);
        throw new Error(`发送个人微信消息失败 (HTTP ${res.status})`);
      }
      let sendData: Record<string, any> = {};
      try {
        sendData = rawBody ? (JSON.parse(rawBody) as Record<string, any>) : {};
      } catch {
        // ignore non-json
      }
      const sendErr = Number(sendData.errcode ?? sendData.ret ?? sendData.base_resp?.ret ?? 0);
      if (sendErr !== 0) {
        console.error(`[worthyhall:weixin] sendmessage API error ${sendErr}: ${rawBody}`);
        throw new Error(`发送个人微信消息失败 (${sendErr}: ${String(sendData.errmsg || sendData.base_resp?.err_msg || '')})`);
      }
      lastMsgId = clientMsgId;
    }
    return lastMsgId;
  }

  async recallMessage(): Promise<void> {
    // iLink Bot API does not support recalling messages
  }
}
