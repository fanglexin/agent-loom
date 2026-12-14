import type { BotChannelStatus } from '../../shared/types.js';
import type {
  IChannelAdapter,
  IncomingBotMessage,
  IncomingCardAction,
  OutgoingCardOptions,
} from './feishuAdapter.js';

const WECOM_WS_URL = 'wss://openws.work.weixin.qq.com';

export interface WecomAdapterCallbacks {
  onStatusChange: (status: BotChannelStatus, lastError?: string) => void;
  onMessage: (msg: IncomingBotMessage) => void;
  onCardAction: (action: IncomingCardAction) => void;
}

export class WecomAdapter implements IChannelAdapter {
  private ws: WebSocket | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private status: BotChannelStatus = 'disconnected';
  private reqIdByMsgId = new Map<string, string>();
  private seq = 1;

  constructor(
    public readonly channelId: string,
    private readonly botId: string,
    private readonly secret: string,
    private readonly callbacks: WecomAdapterCallbacks,
  ) {}

  getStatus(): BotChannelStatus {
    return this.status;
  }

  private setStatus(status: BotChannelStatus, lastError?: string): void {
    this.status = status;
    this.callbacks.onStatusChange(status, lastError);
  }

  private nextReqId(prefix = 'wh'): string {
    return `${prefix}_${Date.now().toString(36)}_${this.seq++}`;
  }

  private sendFrame(payload: Record<string, unknown>): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error('企业微信长连接未就绪');
    }
    this.ws.send(JSON.stringify(payload));
  }

  async connect(): Promise<void> {
    if (this.ws) {
      await this.disconnect();
    }
    this.setStatus('connecting');

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const ws = new WebSocket(WECOM_WS_URL);
      this.ws = ws;

      const connectTimeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          this.setStatus('error', '连接企业微信长连接网关超时');
          reject(new Error('连接企业微信长连接网关超时'));
        }
      }, 15_000);

      ws.addEventListener('open', () => {
        try {
          ws.send(
            JSON.stringify({
              cmd: 'aibot_subscribe',
              headers: { req_id: this.nextReqId('sub') },
              body: {
                bot_id: this.botId,
                secret: this.secret,
              },
            }),
          );
        } catch (err) {
          if (!settled) {
            settled = true;
            clearTimeout(connectTimeout);
            const msg = err instanceof Error ? err.message : String(err);
            this.setStatus('error', msg);
            reject(err);
          }
        }
      });

      ws.addEventListener('message', (ev) => {
        let data: Record<string, any>;
        try {
          data = JSON.parse(String(ev.data)) as Record<string, any>;
        } catch {
          return;
        }

        const cmd = String(data.cmd || '');
        const reqId = String(data.headers?.req_id || '');

        // Subscribe ack
        if (cmd === 'aibot_subscribe' || (!cmd && reqId.startsWith('sub_'))) {
          const errcode = Number(data.errcode ?? 0);
          if (errcode === 0) {
            if (!settled) {
              settled = true;
              clearTimeout(connectTimeout);
              this.setStatus('connected');
              this.startHeartbeat();
              resolve();
            }
          } else {
            const errmsg = String(data.errmsg || `鉴权失败 (${errcode})`);
            if (!settled) {
              settled = true;
              clearTimeout(connectTimeout);
              this.setStatus('error', errmsg);
              reject(new Error(errmsg));
            }
          }
          return;
        }

        // Incoming message callback
        if (cmd === 'aibot_msg_callback') {
          const body = (data.body || {}) as Record<string, any>;
          const msgId = String(body.msgid || this.nextReqId('msg'));
          const chatType = body.chattype === 'group' ? 'group' : 'p2p';
          const senderId = String(body.from?.userid || 'unknown');
          const chatId = String(body.chatid || senderId);
          const msgType = String(body.msgtype || 'text');

          let text = '';
          if (msgType === 'text') {
            text = String(body.text?.content || '').trim();
          } else if (msgType === 'voice') {
            text = String(body.voice?.content || '[语音消息]').trim();
          } else if (msgType === 'image') {
            text = '[图片消息]';
          } else if (msgType === 'file') {
            text = '[文件消息]';
          }

          if (reqId) {
            this.reqIdByMsgId.set(msgId, reqId);
            if (this.reqIdByMsgId.size > 200) {
              const firstKey = this.reqIdByMsgId.keys().next().value;
              if (firstKey) this.reqIdByMsgId.delete(firstKey);
            }
          }

          queueMicrotask(() => {
            this.callbacks.onMessage({
              channelId: this.channelId,
              platformMsgId: msgId,
              chatId,
              chatType,
              parentId: body.quote?.msgid ? String(body.quote.msgid) : undefined,
              senderId,
              senderType: 'user',
              messageType: msgType,
              text,
              mentions: chatType === 'group' ? [{ name: 'bot' }] : [],
            });
          });
        }
      });

      ws.addEventListener('error', () => {
        if (!settled) {
          settled = true;
          clearTimeout(connectTimeout);
          this.setStatus('error', '企业微信 WebSocket 连接失败');
          reject(new Error('企业微信 WebSocket 连接失败'));
        }
      });

      ws.addEventListener('close', () => {
        this.stopHeartbeat();
        if (this.ws === ws) {
          this.ws = null;
          if (this.status === 'connected') {
            this.setStatus('disconnected');
          }
        }
      });
    });
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      try {
        this.sendFrame({
          cmd: 'ping',
          headers: { req_id: this.nextReqId('ping') },
        });
      } catch {
        // ignore heartbeat send errors
      }
    }, 30_000);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  async disconnect(): Promise<void> {
    this.stopHeartbeat();
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.setStatus('disconnected');
  }

  async getChatTitle(): Promise<string | undefined> {
    return undefined;
  }

  async addReaction(): Promise<string | undefined> {
    return undefined;
  }

  async removeReaction(): Promise<void> {
    // WeCom AI Bot WS does not support message reactions
  }

  async sendCard(opts: OutgoingCardOptions): Promise<string | undefined> {
    const header = opts.subtitle ? `**${opts.title} · ${opts.subtitle}**` : `**${opts.title}**`;
    const parts = [header, opts.markdown];
    if (opts.footer) {
      parts.push(`> ${opts.footer}`);
    }
    const content = parts.join('\n\n');

    const reqId = opts.replyToMsgId ? this.reqIdByMsgId.get(opts.replyToMsgId) : undefined;
    if (reqId) {
      this.reqIdByMsgId.delete(opts.replyToMsgId!);
      this.sendFrame({
        cmd: 'aibot_respond_msg',
        headers: { req_id: reqId },
        body: {
          msgtype: 'markdown',
          markdown: { content },
        },
      });
    } else {
      this.sendFrame({
        cmd: 'aibot_send_msg',
        headers: { req_id: this.nextReqId('send') },
        body: {
          chatid: opts.chatId,
          msgtype: 'markdown',
          markdown: { content },
        },
      });
    }
    return `wc_${Date.now().toString(36)}_${this.seq++}`;
  }

  async sendText(chatId: string, text: string, replyToMsgId?: string): Promise<string | undefined> {
    const reqId = replyToMsgId ? this.reqIdByMsgId.get(replyToMsgId) : undefined;
    if (reqId) {
      this.reqIdByMsgId.delete(replyToMsgId!);
      this.sendFrame({
        cmd: 'aibot_respond_msg',
        headers: { req_id: reqId },
        body: {
          msgtype: 'markdown',
          markdown: { content: text },
        },
      });
    } else {
      this.sendFrame({
        cmd: 'aibot_send_msg',
        headers: { req_id: this.nextReqId('send') },
        body: {
          chatid: chatId,
          msgtype: 'markdown',
          markdown: { content: text },
        },
      });
    }
    return `wc_${Date.now().toString(36)}_${this.seq++}`;
  }

  async recallMessage(): Promise<void> {
    // WeCom AI Bot WS does not support recalling sent messages
  }
}
