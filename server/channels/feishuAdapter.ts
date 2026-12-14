import * as Lark from '@larksuiteoapi/node-sdk';
import type { BotChannelStatus } from '../../shared/types.js';

export interface IncomingBotMessage {
  channelId: string;
  platformMsgId: string;
  chatId: string;
  chatType: 'group' | 'p2p';
  rootId?: string;
  parentId?: string;
  senderId: string;
  senderType: string;
  messageType: string;
  text: string;
  mentions: Array<{ key?: string; name?: string; openId?: string }>;
}

export interface IncomingCardAction {
  channelId: string;
  chatId: string;
  messageId: string;
  operatorOpenId: string;
  actionValue: Record<string, string>;
}

export interface OutgoingCardOptions {
  chatId: string;
  replyToMsgId?: string;
  title: string;
  subtitle?: string;
  template?: 'blue' | 'wathet' | 'turquoise' | 'green' | 'yellow' | 'orange' | 'red' | 'grey';
  markdown: string;
  footer?: string;
  actions?: Array<{
    label: string;
    type?: 'default' | 'primary' | 'danger';
    value: Record<string, string>;
  }>;
}

export interface IChannelAdapter {
  readonly channelId: string;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  getStatus(): BotChannelStatus;
  getChatTitle(chatId: string): Promise<string | undefined>;
  addReaction(messageId: string, emojiType: string): Promise<string | undefined>;
  removeReaction(messageId: string, reactionId: string): Promise<void>;
  sendCard(opts: OutgoingCardOptions): Promise<string | undefined>;
  sendText(chatId: string, text: string, replyToMsgId?: string): Promise<string | undefined>;
  recallMessage(messageId: string): Promise<void>;
}

export interface FeishuAdapterCallbacks {
  onStatusChange: (status: BotChannelStatus, lastError?: string) => void;
  onMessage: (msg: IncomingBotMessage) => void;
  onCardAction: (action: IncomingCardAction) => void;
}

function parseFeishuMessageText(messageType: string, rawContent: string): string {
  try {
    const parsed = JSON.parse(rawContent) as Record<string, unknown>;
    if (messageType === 'text') {
      return String(parsed.text || '').trim();
    }
    if (messageType === 'post') {
      // Flatten rich text paragraphs
      const title = parsed.title ? `${String(parsed.title)}\n` : '';
      const content = Array.isArray(parsed.content) ? parsed.content : [];
      const lines = content.map((line) => {
        if (!Array.isArray(line)) return '';
        return line
          .map((seg) => {
            if (!seg || typeof seg !== 'object') return '';
            const s = seg as Record<string, unknown>;
            if (s.tag === 'text' || s.tag === 'a') return String(s.text || '');
            if (s.tag === 'at') return `@${String(s.user_name || s.user_id || '')}`;
            return '';
          })
          .join('');
      });
      return `${title}${lines.join('\n')}`.trim();
    }
    if (messageType === 'audio') {
      return '[语音消息]';
    }
    if (messageType === 'image') {
      return '[图片消息]';
    }
    if (messageType === 'file') {
      return `[文件: ${String(parsed.file_name || '未命名')}]`;
    }
    return '';
  } catch {
    return '';
  }
}

export class FeishuAdapter implements IChannelAdapter {
  private client: Lark.Client;
  private wsClient: Lark.WSClient | null = null;
  private status: BotChannelStatus = 'disconnected';

  constructor(
    public readonly channelId: string,
    private readonly appId: string,
    private readonly appSecret: string,
    private readonly callbacks: FeishuAdapterCallbacks,
  ) {
    this.client = new Lark.Client({
      appId: this.appId,
      appSecret: this.appSecret,
      loggerLevel: Lark.LoggerLevel.warn,
    });
  }

  getStatus(): BotChannelStatus {
    return this.status;
  }

  private setStatus(status: BotChannelStatus, lastError?: string): void {
    this.status = status;
    this.callbacks.onStatusChange(status, lastError);
  }

  async connect(): Promise<void> {
    if (this.wsClient) {
      await this.disconnect();
    }
    this.setStatus('connecting');
    try {
      const eventDispatcher = new Lark.EventDispatcher({}).register({
        'im.message.receive_v1': async (data: unknown) => {
          const payload = data as {
            sender?: {
              sender_id?: { open_id?: string; user_id?: string };
              sender_type?: string;
            };
            message?: {
              message_id?: string;
              root_id?: string;
              parent_id?: string;
              chat_id?: string;
              chat_type?: string;
              message_type?: string;
              content?: string;
              mentions?: Array<{ key?: string; name?: string; id?: { open_id?: string } }>;
            };
          };

          const msg = payload?.message;
          if (!msg?.message_id || !msg?.chat_id) return;
          // Ignore bot-sent messages to prevent echo loops
          if (payload?.sender?.sender_type === 'app') return;

          const messageType = msg.message_type || 'text';
          let text = parseFeishuMessageText(messageType, msg.content || '{}');
          const mentions = (msg.mentions || []).map((m) => ({
            key: m.key,
            name: m.name,
            openId: m.id?.open_id,
          }));

          // Replace Feishu placeholder keys like @_user_1 with readable @name
          for (const m of mentions) {
            if (m.key && m.name) {
              text = text.split(m.key).join(`@${m.name}`);
            }
          }
          text = text.replace(/<at[^>]*>(.*?)<\/at>/gi, '$1').trim();

          // Dispatch asynchronously so Feishu receives ack well within 3s
          queueMicrotask(() => {
            this.callbacks.onMessage({
              channelId: this.channelId,
              platformMsgId: msg.message_id!,
              chatId: msg.chat_id!,
              chatType: msg.chat_type === 'p2p' ? 'p2p' : 'group',
              rootId: msg.root_id || undefined,
              parentId: msg.parent_id || undefined,
              senderId: payload?.sender?.sender_id?.open_id || payload?.sender?.sender_id?.user_id || 'unknown',
              senderType: payload?.sender?.sender_type || 'user',
              messageType,
              text,
              mentions,
            });
          });
        },
        'card.action.trigger': async (data: unknown) => {
          const payload = data as {
            operator?: { open_id?: string };
            context?: { open_chat_id?: string; open_message_id?: string };
            action?: { value?: Record<string, string> };
          };
          const chatId = payload?.context?.open_chat_id;
          const messageId = payload?.context?.open_message_id;
          if (!chatId || !messageId) return;

          queueMicrotask(() => {
            this.callbacks.onCardAction({
              channelId: this.channelId,
              chatId,
              messageId,
              operatorOpenId: payload?.operator?.open_id || 'unknown',
              actionValue: payload?.action?.value || {},
            });
          });
        },
      });

      this.wsClient = new Lark.WSClient({
        appId: this.appId,
        appSecret: this.appSecret,
        loggerLevel: Lark.LoggerLevel.warn,
      });

      await this.wsClient.start({ eventDispatcher });
      this.setStatus('connected');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.wsClient = null;
      this.setStatus('error', msg);
      throw err;
    }
  }

  async disconnect(): Promise<void> {
    if (this.wsClient) {
      try {
        // WSClient exposes close() in @larksuiteoapi/node-sdk
        const maybeClose = (this.wsClient as unknown as { close?: (opts?: { force?: boolean }) => void }).close;
        if (typeof maybeClose === 'function') {
          maybeClose.call(this.wsClient, { force: true });
        }
      } catch {
        // ignore close errors
      }
      this.wsClient = null;
    }
    this.setStatus('disconnected');
  }

  async getChatTitle(chatId: string): Promise<string | undefined> {
    try {
      const res = await this.client.im.v1.chat.get({
        path: { chat_id: chatId },
      });
      return res?.data?.name || undefined;
    } catch {
      return undefined;
    }
  }

  async addReaction(messageId: string, emojiType: string): Promise<string | undefined> {
    try {
      const res = await this.client.im.v1.messageReaction.create({
        path: { message_id: messageId },
        data: {
          reaction_type: { emoji_type: emojiType },
        },
      });
      return res?.data?.reaction_id || undefined;
    } catch {
      return undefined;
    }
  }

  async removeReaction(messageId: string, reactionId: string): Promise<void> {
    if (!reactionId) return;
    try {
      await this.client.im.v1.messageReaction.delete({
        path: { message_id: messageId, reaction_id: reactionId },
      });
    } catch {
      // ignore reaction delete errors
    }
  }

  async sendCard(opts: OutgoingCardOptions): Promise<string | undefined> {
    const safeMarkdown =
      opts.markdown.length > 8000
        ? `${opts.markdown.slice(0, 7950)}\n\n…（内容过长已截断，完整结果可在 WorthyHall 调度日志查看）`
        : opts.markdown;
    const elements: Array<Record<string, unknown>> = [
      {
        tag: 'markdown',
        content: safeMarkdown,
      },
    ];

    if (opts.footer) {
      elements.push({
        tag: 'note',
        elements: [{ tag: 'plain_text', content: opts.footer }],
      });
    }

    if (opts.actions && opts.actions.length > 0) {
      elements.push({
        tag: 'action',
        actions: opts.actions.map((a) => ({
          tag: 'button',
          text: { tag: 'plain_text', content: a.label },
          type: a.type || 'default',
          value: a.value,
        })),
      });
    }

    const card = {
      config: { wide_screen_mode: true },
      header: {
        template: opts.template || 'blue',
        title: {
          tag: 'plain_text',
          content: opts.subtitle ? `${opts.title} · ${opts.subtitle}` : opts.title,
        },
      },
      elements,
    };

    if (opts.replyToMsgId) {
      try {
        const res = await this.client.im.v1.message.reply({
          path: { message_id: opts.replyToMsgId },
          data: {
            msg_type: 'interactive',
            content: JSON.stringify(card),
            reply_in_thread: false,
          },
        });
        return res?.data?.message_id || undefined;
      } catch {
        // Fallback to direct chat message if original message was recalled/deleted
      }
    }

    const res = await this.client.im.v1.message.create({
      params: { receive_id_type: 'chat_id' },
      data: {
        receive_id: opts.chatId,
        msg_type: 'interactive',
        content: JSON.stringify(card),
      },
    });
    return res?.data?.message_id || undefined;
  }

  async sendText(chatId: string, text: string, replyToMsgId?: string): Promise<string | undefined> {
    if (replyToMsgId) {
      const res = await this.client.im.v1.message.reply({
        path: { message_id: replyToMsgId },
        data: {
          msg_type: 'text',
          content: JSON.stringify({ text }),
        },
      });
      return res?.data?.message_id || undefined;
    }
    const res = await this.client.im.v1.message.create({
      params: { receive_id_type: 'chat_id' },
      data: {
        receive_id: chatId,
        msg_type: 'text',
        content: JSON.stringify({ text }),
      },
    });
    return res?.data?.message_id || undefined;
  }

  async recallMessage(messageId: string): Promise<void> {
    if (!messageId) return;
    try {
      await this.client.im.v1.message.delete({
        path: { message_id: messageId },
      });
    } catch {
      // ignore recall errors
    }
  }
}
