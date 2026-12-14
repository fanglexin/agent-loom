import {
  Alert,
  Button,
  Card,
  Empty,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Switch,
  Tabs,
  Tag,
} from 'ant-design-vue';
import QRCode from 'qrcode';
import {
  Bot,
  Copy,
  FolderOpen,
  MessageSquare,
  Play,
  Plus,
  QrCode,
  RefreshCw,
  Settings2,
  Square,
  Trash2,
  Users,
} from 'lucide-vue-next';
import { computed, defineComponent, onMounted, onUnmounted, ref } from 'vue';
import type { BotChannelConfig, BotMessageRecord, BotPlatform, BotRoomConfig, SandboxMode } from '../../shared/types';
import {
  connectBotChannel,
  deleteBotChannel,
  disconnectBotChannel,
  fetchWeixinQrCode,
  listBotChannels,
  listBotMessages,
  listBotRooms,
  pollWeixinQrStatus,
  saveBotChannel,
  updateBotChannel,
  updateBotRoom,
} from '../api/botsApi';
import { fsApi } from '../api/scheduleApi';
import { useGuildStore } from '../composables/useGuildStore';
import { isEnglish } from '../i18n';
import { resolveApiUrl } from '../utils/nativeBridge';

const FEISHU_PERMISSIONS_JSON = JSON.stringify(
  {
    scopes: {
      tenant: [
        'im:message',
        'im:message.group_at_msg:readonly',
        'im:message.group_msg',
        'im:message.p2p_msg:readonly',
        'im:message:send_as_bot',
        'im:message.reactions:write_only',
        'im:message.reactions:read',
        'im:resource',
        'im:chat:readonly',
      ],
      user: [],
    },
  },
  null,
  2,
);

export const BotsView = defineComponent({
  name: 'BotsView',
  setup() {
    const store = useGuildStore();
    const activeTab = ref<'channels' | 'rooms' | 'activity'>('channels');
    const loading = ref(false);
    const channels = ref<BotChannelConfig[]>([]);
    const rooms = ref<BotRoomConfig[]>([]);
    const messages = ref<BotMessageRecord[]>([]);
    const selectedRoomFilter = ref<string>('all');

    // Channel modal state
    const channelModalOpen = ref(false);
    const editingChannelId = ref<string | undefined>(undefined);
    const formPlatform = ref<BotPlatform>('feishu');
    const formName = ref('AgentLoom 飞书机器人');
    const formAppId = ref('');
    const formAppSecret = ref('');
    const savingChannel = ref(false);
    const busyChannelId = ref<string | null>(null);

    // Personal WeChat QR login state
    const wxQrId = ref('');
    const wxQrDataUrl = ref('');
    const wxQrStatus = ref<'idle' | 'loading' | 'wait' | 'scaned' | 'confirmed' | 'expired' | 'error'>('idle');
    const wxQrError = ref('');
    let wxPollTimer: ReturnType<typeof setTimeout> | null = null;
    let wxPollStopped = false;

    // Room edit modal state
    const roomModalOpen = ref(false);
    const editingRoom = ref<BotRoomConfig | null>(null);
    const roomMode = ref<'mention' | 'discuss'>('mention');
    const roomSpecialists = ref<string[]>([]);
    const roomDefaultSpecialist = ref<string | undefined>(undefined);
    const roomMaxRounds = ref<number>(8);
    const roomTargetRepo = ref('');
    const roomSandbox = ref<SandboxMode>('read-only');
    const roomAdminIds = ref('');
    const roomActive = ref(true);
    const savingRoom = ref(false);
    const pickingDir = ref(false);
    const recentDirs = ref<string[]>([]);

    let es: EventSource | null = null;

    async function loadAll(): Promise<void> {
      loading.value = true;
      try {
        const [chs, rms, msgs] = await Promise.all([
          listBotChannels(),
          listBotRooms(),
          listBotMessages(selectedRoomFilter.value === 'all' ? undefined : selectedRoomFilter.value, 100),
        ]);
        channels.value = chs;
        rooms.value = rms;
        messages.value = msgs;
      } catch (err) {
        store.showToast(err instanceof Error ? err.message : String(err));
      } finally {
        loading.value = false;
      }
    }

    async function loadMessages(): Promise<void> {
      try {
        messages.value = await listBotMessages(
          selectedRoomFilter.value === 'all' ? undefined : selectedRoomFilter.value,
          100,
        );
      } catch {
        // ignore transient refresh error
      }
    }

    onMounted(() => {
      void loadAll();
      try {
        es = new EventSource(resolveApiUrl('/api/events'));
        es.addEventListener('bot:channel_status', () => {
          void listBotChannels().then((list) => {
            channels.value = list;
          });
        });
        es.addEventListener('bot:room_updated', () => {
          void listBotRooms().then((list) => {
            rooms.value = list;
          });
        });
        es.addEventListener('bot:message', () => {
          void loadMessages();
        });
      } catch {
        // ignore SSE setup errors
      }
    });

    onUnmounted(() => {
      stopWeixinQrPolling();
      if (es) {
        es.close();
        es = null;
      }
    });

    function stopWeixinQrPolling(): void {
      wxPollStopped = true;
      if (wxPollTimer) {
        clearTimeout(wxPollTimer);
        wxPollTimer = null;
      }
    }

    async function scheduleNextWeixinPoll(): Promise<void> {
      if (wxPollStopped || !wxQrId.value || !channelModalOpen.value || formPlatform.value !== 'weixin') {
        return;
      }
      try {
        const st = await pollWeixinQrStatus(wxQrId.value, formName.value || '个人微信 (1v1)');
        if (wxPollStopped) return;
        if (st.status === 'scaned') {
          wxQrStatus.value = 'scaned';
        } else if (st.status === 'expired') {
          wxQrStatus.value = 'expired';
          stopWeixinQrPolling();
          return;
        } else if (st.status === 'confirmed') {
          wxQrStatus.value = 'confirmed';
          stopWeixinQrPolling();
          channelModalOpen.value = false;
          store.showToast(isEnglish.value ? 'WeChat connected!' : '个人微信已扫码登录并上线');
          await loadAll();
          return;
        }
      } catch {
        // ignore transient poll error
      }
      if (!wxPollStopped) {
        wxPollTimer = setTimeout(() => {
          void scheduleNextWeixinPoll();
        }, 2000);
      }
    }

    async function startWeixinQrLogin(): Promise<void> {
      stopWeixinQrPolling();
      wxPollStopped = false;
      wxQrStatus.value = 'loading';
      wxQrError.value = '';
      wxQrDataUrl.value = '';
      try {
        const res = await fetchWeixinQrCode();
        wxQrId.value = res.qrcode;
        wxQrDataUrl.value = await QRCode.toDataURL(res.qrcodeImgContent, { width: 200, margin: 1 });
        wxQrStatus.value = 'wait';
        wxPollTimer = setTimeout(() => {
          void scheduleNextWeixinPoll();
        }, 2000);
      } catch (err) {
        wxQrStatus.value = 'error';
        wxQrError.value = err instanceof Error ? err.message : String(err);
      }
    }

    function openCreateChannel(): void {
      stopWeixinQrPolling();
      editingChannelId.value = undefined;
      formPlatform.value = 'feishu';
      formName.value = 'AgentLoom 飞书机器人';
      formAppId.value = '';
      formAppSecret.value = '';
      wxQrId.value = '';
      wxQrDataUrl.value = '';
      wxQrStatus.value = 'idle';
      wxQrError.value = '';
      channelModalOpen.value = true;
    }

    function openEditChannel(ch: BotChannelConfig): void {
      stopWeixinQrPolling();
      editingChannelId.value = ch.id;
      formPlatform.value = ch.platform || 'feishu';
      formName.value = ch.name;
      formAppId.value = ch.appId;
      formAppSecret.value = '';
      channelModalOpen.value = true;
    }

    async function handleSaveChannel(): Promise<void> {
      if (formPlatform.value === 'weixin' && !editingChannelId.value) {
        channelModalOpen.value = false;
        stopWeixinQrPolling();
        return;
      }
      savingChannel.value = true;
      try {
        await saveBotChannel({
          id: editingChannelId.value,
          platform: formPlatform.value,
          name: formName.value,
          appId: formAppId.value,
          appSecret: formAppSecret.value || undefined,
          enabled: true,
        });
        channelModalOpen.value = false;
        store.showToast(isEnglish.value ? 'Bot channel saved' : '机器人渠道配置已保存');
        await loadAll();
      } catch (err) {
        store.showToast(err instanceof Error ? err.message : String(err));
      } finally {
        savingChannel.value = false;
      }
    }

    async function handleConnect(ch: BotChannelConfig): Promise<void> {
      busyChannelId.value = ch.id;
      try {
        await connectBotChannel(ch.id);
        store.showToast(isEnglish.value ? 'Connected via Feishu WebSocket' : '飞书长连接已建立');
        await loadAll();
      } catch (err) {
        store.showToast(err instanceof Error ? err.message : String(err));
        await loadAll();
      } finally {
        busyChannelId.value = null;
      }
    }

    async function handleDisconnect(ch: BotChannelConfig): Promise<void> {
      busyChannelId.value = ch.id;
      try {
        await disconnectBotChannel(ch.id);
        store.showToast(isEnglish.value ? 'Disconnected' : '已断开长连接');
        await loadAll();
      } catch (err) {
        store.showToast(err instanceof Error ? err.message : String(err));
      } finally {
        busyChannelId.value = null;
      }
    }

    async function handleDeleteChannel(ch: BotChannelConfig): Promise<void> {
      try {
        await deleteBotChannel(ch.id);
        store.showToast(isEnglish.value ? 'Channel deleted' : '渠道已删除');
        await loadAll();
      } catch (err) {
        store.showToast(err instanceof Error ? err.message : String(err));
      }
    }

    function copyPermissionsJson(): void {
      void navigator.clipboard.writeText(FEISHU_PERMISSIONS_JSON);
      store.showToast(isEnglish.value ? 'Permissions JSON copied' : '已复制飞书权限 JSON');
    }

    function openEditRoom(room: BotRoomConfig): void {
      editingRoom.value = room;
      roomMode.value = room.mode;
      roomSpecialists.value = [...room.specialistIds];
      roomDefaultSpecialist.value = room.defaultSpecialistId;
      roomMaxRounds.value = room.maxDiscussRounds || 8;
      roomTargetRepo.value = room.targetRepo || '';
      roomSandbox.value = room.sandbox === 'workspace-write' ? 'workspace-write' : 'read-only';
      roomAdminIds.value = (room.adminOpenIds || []).join(', ');
      roomActive.value = room.active;
      roomModalOpen.value = true;
      void fsApi.recentDirs().then((dirs) => {
        recentDirs.value = dirs;
      }).catch(() => {});
    }

    async function handlePickRoomDirectory(): Promise<void> {
      if (pickingDir.value) return;
      pickingDir.value = true;
      try {
        const res = await fsApi.pickDirectoryNative(roomTargetRepo.value.trim() || undefined);
        if (!res.cancelled && res.path) {
          roomTargetRepo.value = res.path;
        }
      } catch (err) {
        store.showToast(err instanceof Error ? err.message : String(err));
      } finally {
        pickingDir.value = false;
      }
    }

    async function handleSaveRoom(): Promise<void> {
      if (!editingRoom.value) return;
      savingRoom.value = true;
      try {
        const cleanRepo = roomTargetRepo.value.trim();
        await updateBotRoom(editingRoom.value.id, {
          mode: roomMode.value,
          specialistIds: roomSpecialists.value,
          defaultSpecialistId: roomDefaultSpecialist.value || '',
          maxDiscussRounds: roomMaxRounds.value,
          targetRepo: cleanRepo,
          sandbox: roomSandbox.value,
          adminOpenIds: roomAdminIds.value
            .split(/[,，\s]+/)
            .map((s) => s.trim())
            .filter(Boolean),
          active: roomActive.value,
        });
        if (cleanRepo) {
          void fsApi.recordRecentDir(cleanRepo).catch(() => {});
        }
        roomModalOpen.value = false;
        store.showToast(isEnglish.value ? 'Room config updated' : '群聊配置已更新');
        await loadAll();
      } catch (err) {
        store.showToast(err instanceof Error ? err.message : String(err));
      } finally {
        savingRoom.value = false;
      }
    }

    async function handleQuickSwitchChannelRole(
      channelId: string,
      chRooms: BotRoomConfig[],
      nextSpecialistId: string,
    ): Promise<void> {
      try {
        await updateBotChannel(channelId, {
          defaultSpecialistId: nextSpecialistId,
        });
        if (chRooms.length > 0) {
          await Promise.all(
            chRooms.map((r) => {
              const nextPool = r.specialistIds.includes(nextSpecialistId)
                ? r.specialistIds
                : [nextSpecialistId, ...r.specialistIds];
              return updateBotRoom(r.id, {
                specialistIds: nextPool,
                defaultSpecialistId: nextSpecialistId,
              });
            }),
          );
        }
        store.showToast(isEnglish.value ? 'Role switched' : '已切换默认关联角色');
        await loadAll();
      } catch (err) {
        store.showToast(err instanceof Error ? err.message : String(err));
      }
    }

    const specialistOptions = computed(() =>
      store.specialists.value.map((s) => ({
        value: s.id,
        label: `${s.personaName || s.name}（${s.roleTitle}）`,
      })),
    );

    const statusTag = (status: BotChannelConfig['status']) => {
      switch (status) {
        case 'connected':
          return <Tag color="success">{isEnglish.value ? 'Online' : '长连接在线'}</Tag>;
        case 'connecting':
          return <Tag color="processing">{isEnglish.value ? 'Connecting' : '连接中'}</Tag>;
        case 'error':
          return <Tag color="error">{isEnglish.value ? 'Error' : '连接异常'}</Tag>;
        default:
          return <Tag color="default">{isEnglish.value ? 'Offline' : '未连接'}</Tag>;
      }
    };

    return () => (
      <div style="flex: 1; min-height: 0; width: 100%; overflow-y: auto; padding: 20px;">
        <div style="max-width: 1160px; margin: 0 auto;">
        <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 16px;">
          <div>
            <h2 style="margin: 0; font-size: 18px; font-weight: 600; display: flex; align-items: center; gap: 8px;">
              <Bot size={18} />
              <span>{isEnglish.value ? 'IM Bot Gateway' : '机器人网关（飞书 / 微信）'}</span>
            </h2>
            <p style="margin: 4px 0 0; font-size: 12px; color: #71717a;">
              {isEnglish.value
                ? 'Connect Feishu or WeCom (WeChat bridge) via WebSocket long-connection (no public IP needed) for group @mention and open discussion.'
                : '基于飞书 / 企业微信（支持与个人微信互通）WebSocket 长连接，免公网 IP，支持电脑与手机端群聊 @角色问答与自由圆桌讨论。'}
            </p>
          </div>
          <Space>
            <Button onClick={() => void loadAll()} loading={loading.value}>
              <RefreshCw size={13} style="margin-right: 4px;" />
              {isEnglish.value ? 'Refresh' : '刷新'}
            </Button>
            <Button type="primary" onClick={openCreateChannel}>
              <Plus size={13} style="margin-right: 4px;" />
              {isEnglish.value ? 'Connect Bot' : '接入机器人'}
            </Button>
          </Space>
        </div>

        <Tabs
          activeKey={activeTab.value}
          onChange={(k) => {
            activeTab.value = k as 'channels' | 'rooms' | 'activity';
          }}
        >
          <Tabs.TabPane key="channels" tab={isEnglish.value ? 'Channels' : '渠道接入'}>
            {channels.value.length === 0 ? (
              <Card>
                <Empty
                  description={
                    isEnglish.value
                      ? 'No Feishu bot configured yet. Click "Connect Feishu" to get started.'
                      : '尚未接入飞书机器人。点击右上角「接入飞书机器人」，填好 App ID 和 App Secret 即可 1 分钟上线。'
                  }
                />
              </Card>
            ) : (
              <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(340px, 1fr)); gap: 14px;">
                {channels.value.map((ch) => (
                  <Card
                    key={ch.id}
                    size="small"
                    title={
                      <div style="display: flex; align-items: center; justify-content: space-between;">
                        <Space size={6}>
                          <Tag color={ch.platform === 'wecom' ? 'green' : ch.platform === 'weixin' ? 'cyan' : 'blue'}>
                            {ch.platform === 'wecom' ? '企业微信' : ch.platform === 'weixin' ? '个人微信 1v1' : '飞书'}
                          </Tag>
                          <span>{ch.name}</span>
                        </Space>
                        {statusTag(ch.status)}
                      </div>
                    }
                  >
                    <div style="font-size: 12px; color: var(--text-secondary); display: flex; flex-direction: column; gap: 6px;">
                      <div>
                        {ch.platform === 'wecom' ? 'Bot ID' : ch.platform === 'weixin' ? 'iLink Bot ID' : 'App ID'}:{' '}
                        <code>{ch.appId}</code>
                      </div>
                      <div>
                        {ch.platform === 'wecom' ? 'Secret' : ch.platform === 'weixin' ? 'Bot Token' : 'App Secret'}:{' '}
                        <code>{ch.appSecretMasked || '***'}</code>
                      </div>
                      <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
                        <span>关联角色：</span>
                        {(() => {
                          const chRooms = rooms.value.filter((r) => r.channelId === ch.id);
                          const primaryRoom = chRooms[0];
                          const currentRoleId =
                            ch.defaultSpecialistId ||
                            primaryRoom?.defaultSpecialistId ||
                            primaryRoom?.specialistIds[0];
                          return (
                            <>
                              <Select
                                size="small"
                                style="min-width: 170px; flex: 1;"
                                value={currentRoleId}
                                placeholder="选择默认角色"
                                options={specialistOptions.value}
                                onChange={(val) => {
                                  if (val) void handleQuickSwitchChannelRole(ch.id, chRooms, String(val));
                                }}
                              />
                              {primaryRoom && (
                                <Button
                                  size="small"
                                  type="link"
                                  style="padding: 0 4px;"
                                  onClick={() => openEditRoom(primaryRoom)}
                                >
                                  更多配置
                                </Button>
                              )}
                            </>
                          );
                        })()}
                      </div>
                      {ch.lastError && <Alert type="error" showIcon message={ch.lastError} style="margin-top: 4px;" />}
                      <div style="display: flex; justify-content: space-between; margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--border-hairline);">
                        <Space>
                          {ch.status === 'connected' ? (
                            <Button
                              size="small"
                              danger
                              loading={busyChannelId.value === ch.id}
                              onClick={() => void handleDisconnect(ch)}
                            >
                              <Square size={12} style="margin-right: 4px;" />
                              {isEnglish.value ? 'Disconnect' : '断开'}
                            </Button>
                          ) : (
                            <Button
                              size="small"
                              type="primary"
                              loading={busyChannelId.value === ch.id}
                              onClick={() => void handleConnect(ch)}
                            >
                              <Play size={12} style="margin-right: 4px;" />
                              {isEnglish.value ? 'Connect' : '启动长连接'}
                            </Button>
                          )}
                          <Button size="small" onClick={() => openEditChannel(ch)}>
                            {isEnglish.value ? 'Edit' : '编辑'}
                          </Button>
                        </Space>
                        <Button size="small" type="text" danger onClick={() => void handleDeleteChannel(ch)}>
                          <Trash2 size={13} />
                        </Button>
                      </div>
                    </div>
                  </Card>
                ))}
              </div>
            )}
          </Tabs.TabPane>

          <Tabs.TabPane key="rooms" tab={isEnglish.value ? `Chats & Roles (${rooms.value.length})` : `会话与角色 (${rooms.value.length})`}>
            {rooms.value.length === 0 ? (
              <Card>
                <Empty
                  description={
                    isEnglish.value
                      ? 'Pull the bot into a group or send a 1v1 DM to auto-discover chats.'
                      : '将机器人拉入群聊，或直接在微信/飞书私聊它发一句话，此处将自动发现并列出对应会话。'
                  }
                />
              </Card>
            ) : (
              <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(360px, 1fr)); gap: 14px;">
                {rooms.value.map((room) => (
                  <Card
                    key={room.id}
                    size="small"
                    title={
                      <div style="display: flex; align-items: center; justify-content: space-between;">
                        <span style="display: flex; align-items: center; gap: 6px;">
                          <Users size={14} />
                          {room.title}
                        </span>
                        <Space size={4}>
                          <Tag color={room.chatType === 'p2p' ? 'cyan' : 'default'}>
                            {room.chatType === 'p2p' ? '1v1 私聊' : '群聊'}
                          </Tag>
                          {room.chatType === 'group' && (
                            <Tag color={room.mode === 'discuss' ? 'green' : 'blue'}>
                              {room.mode === 'discuss'
                                ? isEnglish.value
                                  ? 'Open Discussion'
                                  : '自由讨论'
                                : isEnglish.value
                                  ? '@Mention'
                                  : '精准点名'}
                            </Tag>
                          )}
                        </Space>
                      </div>
                    }
                  >
                    <div style="font-size: 12px; color: var(--text-secondary); display: flex; flex-direction: column; gap: 6px;">
                      <div style="display: flex; align-items: center; gap: 6px;">
                        <span>{room.chatType === 'p2p' ? '当前粘性角色' : '默认角色'}:</span>
                        <Select
                          size="small"
                          style="min-width: 170px; flex: 1;"
                          value={room.defaultSpecialistId || room.specialistIds[0]}
                          placeholder="选择默认角色"
                          options={specialistOptions.value}
                          onChange={(val) => {
                            if (val) void handleQuickSwitchChannelRole(room.channelId, [room], String(val));
                          }}
                        />
                        <Tag>{room.active ? '启用中' : '已停用'}</Tag>
                      </div>
                      <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 4px;">
                        <span>{isEnglish.value ? 'Bound Roles' : '可用角色池'}:</span>
                        {room.specialistIds.length > 0 ? (
                          room.specialistIds.map((id) => {
                            const sp = store.specialists.value.find((s) => s.id === id);
                            const isDefault = id === room.defaultSpecialistId;
                            return (
                              <Tag key={id} color={isDefault ? 'blue' : 'default'}>
                                {isDefault ? '★ ' : ''}
                                {sp ? `${sp.personaName || sp.name} (${sp.roleTitle})` : id}
                              </Tag>
                            );
                          })
                        ) : (
                          <Tag color="warning">未绑定角色，请点击配置</Tag>
                        )}
                      </div>
                      <div>
                        {isEnglish.value ? 'Sandbox' : '读写模式'}:{' '}
                        <Tag color={room.sandbox === 'workspace-write' ? 'orange' : 'default'}>
                          {room.sandbox === 'workspace-write' ? 'workspace-write (允许写入)' : 'read-only (只读)'}
                        </Tag>{' '}
                        {room.targetRepo ? <code>{room.targetRepo}</code> : '纯对话模式'}
                      </div>
                      <div style="display: flex; justify-content: flex-end; margin-top: 6px;">
                        <Button size="small" onClick={() => openEditRoom(room)}>
                          <Settings2 size={12} style="margin-right: 4px;" />
                          {isEnglish.value ? 'Configure' : '配置角色与模式'}
                        </Button>
                      </div>
                    </div>
                  </Card>
                ))}
              </div>
            )}
          </Tabs.TabPane>

          <Tabs.TabPane key="activity" tab={isEnglish.value ? 'Activity Log' : '调度日志'}>
            <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px;">
              <Select
                style="width: 240px;"
                value={selectedRoomFilter.value}
                onChange={(val) => {
                  selectedRoomFilter.value = String(val);
                  void loadMessages();
                }}
                options={[
                  { value: 'all', label: isEnglish.value ? 'All Rooms' : '全部群聊/私聊' },
                  ...rooms.value.map((r) => ({ value: r.id, label: r.title })),
                ]}
              />
              <Button size="small" onClick={() => void loadMessages()}>
                <RefreshCw size={12} style="margin-right: 4px;" />
                {isEnglish.value ? 'Reload' : '刷新日志'}
              </Button>
            </div>
            {messages.value.length === 0 ? (
              <Card>
                <Empty description={isEnglish.value ? 'No bot messages yet' : '暂无机器人消息调度记录'} />
              </Card>
            ) : (
              <div style="display: flex; flex-direction: column; gap: 8px;">
                {messages.value.map((m) => {
                  const room = rooms.value.find((r) => r.id === m.roomId);
                  const ch = room ? channels.value.find((c) => c.id === room.channelId) : undefined;
                  const userLabel =
                    ch?.platform === 'weixin'
                      ? '微信用户'
                      : ch?.platform === 'wecom'
                        ? '企微用户'
                        : '飞书用户';
                  return (
                  <Card key={m.id} size="small">
                    <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 4px; font-size: 12px;">
                      <Space>
                        <MessageSquare size={12} />
                        <strong>
                          {m.senderType === 'user'
                            ? `${userLabel} (${m.senderId.slice(-6)})`
                            : m.senderName || m.specialistId || 'AI'}
                        </strong>
                        {ch && (
                          <Tag color={ch.platform === 'wecom' ? 'green' : ch.platform === 'weixin' ? 'cyan' : 'blue'}>
                            {ch.platform === 'wecom' ? '企业微信' : ch.platform === 'weixin' ? '个人微信' : '飞书'}
                          </Tag>
                        )}
                        {m.engine && <Tag>{m.engine}</Tag>}
                        {m.durationMs !== undefined && <Tag>{(m.durationMs / 1000).toFixed(1)}s</Tag>}
                      </Space>
                      <span style="color: #a1a1aa;">{new Date(m.createdAt).toLocaleString()}</span>
                    </div>
                    <div style="font-size: 13px; white-space: pre-wrap; color: var(--text-primary);">{m.content}</div>
                  </Card>
                  );
                })}
              </div>
            )}
          </Tabs.TabPane>
        </Tabs>

        {/* Channel Create / Edit Modal */}
        <Modal
          open={channelModalOpen.value}
          title={editingChannelId.value ? '编辑机器人渠道' : '接入机器人（长连接免公网 IP）'}
          confirmLoading={savingChannel.value}
          width={580}
          footer={formPlatform.value === 'weixin' && !editingChannelId.value ? null : undefined}
          onOk={() => void handleSaveChannel()}
          onCancel={() => {
            stopWeixinQrPolling();
            channelModalOpen.value = false;
          }}
        >
          <div style="display: flex; flex-direction: column; gap: 12px;">
            <div>
              <div style="font-size: 12px; margin-bottom: 4px;">接入平台</div>
              <Select
                style="width: 100%;"
                disabled={Boolean(editingChannelId.value)}
                value={formPlatform.value}
                onChange={(v) => {
                  stopWeixinQrPolling();
                  formPlatform.value = v as BotPlatform;
                  if (!editingChannelId.value) {
                    formName.value =
                      v === 'wecom'
                        ? 'AgentLoom 企业微信机器人'
                        : v === 'weixin'
                          ? '个人微信 (1v1)'
                          : 'AgentLoom 飞书机器人';
                  }
                }}
                options={[
                  { value: 'feishu', label: '飞书（WebSocket 长连接 · 支持 🤔 即时表情反馈）' },
                  { value: 'wecom', label: '企业微信 / 微信互通群（智能机器人 WebSocket 长连接）' },
                  { value: 'weixin', label: '个人微信（1v1 私聊 · 官方 iLink 扫码登录）' },
                ]}
              />
            </div>

            {formPlatform.value === 'feishu' ? (
              <Alert
                type="info"
                showIcon
                message="3 步快速接入飞书"
                description={
                  <div style="font-size: 12px; line-height: 1.7;">
                    1. 在飞书开放平台创建企业自建应用并开启「机器人」能力；
                    <br />
                    2. 在「权限管理 → 批量导入」粘贴权限 JSON：{' '}
                    <Button size="small" type="link" onClick={copyPermissionsJson} style="padding: 0; height: auto;">
                      <Copy size={12} style="margin-right: 2px;" />
                      一键复制权限 JSON
                    </Button>
                    <br />
                    3. 填好下方凭证并点击「启动长连接」后，去飞书「事件配置」选择 <b>长连接接收事件</b> 并勾选{' '}
                    <code>im.message.receive_v1</code>，发布应用即可。
                  </div>
                }
              />
            ) : formPlatform.value === 'wecom' ? (
              <Alert
                type="success"
                showIcon
                message="3 步快速接入企业微信（支持微信互通）"
                description={
                  <div style="font-size: 12px; line-height: 1.7;">
                    1. 在企业微信管理后台或客户端创建「智能机器人」，接入方式选择 <b>API 模式 · 长连接（WebSocket）</b>；
                    <br />
                    2. 复制生成的 <b>Bot ID</b> 和 <b>Secret</b> 填入下方，点击保存并「启动长连接」；
                    <br />
                    3. 将机器人拉入企业微信内部群或微信互通群，即可在群内 <code>@机器人</code> 或开启自由讨论模式。
                  </div>
                }
              />
            ) : (
              <Alert
                type="success"
                showIcon
                message="个人微信 1v1 私聊（扫码即用，无需开发者后台）"
                description={
                  <div style="font-size: 12px; line-height: 1.7;">
                    基于腾讯 iLink 协议，支持直接与专家 1v1 连续对话，发送 <code>/use 角色名</code> 切换专家，发送{' '}
                    <code>/discuss 话题</code> 发起多专家会诊，并自动同步「对方正在输入…」等待反馈。
                  </div>
                }
              />
            )}

            <div>
              <div style="font-size: 12px; margin-bottom: 4px;">渠道名称</div>
              <Input
                value={formName.value}
                onUpdate:value={(v) => (formName.value = v)}
                placeholder={
                  formPlatform.value === 'wecom'
                    ? '例如：AgentLoom 企业微信机器人'
                    : formPlatform.value === 'weixin'
                      ? '例如：个人微信 (1v1)'
                      : '例如：AgentLoom 飞书机器人'
                }
              />
            </div>

            {formPlatform.value === 'weixin' && !editingChannelId.value ? (
              <div style="display: flex; flex-direction: column; align-items: center; gap: 10px; padding: 14px; border: 1px dashed var(--border-strong); border-radius: 8px;">
                {wxQrDataUrl.value ? (
                  <img src={wxQrDataUrl.value} alt="微信登录二维码" style="width: 196px; height: 196px; border-radius: 6px;" />
                ) : null}
                {wxQrStatus.value === 'wait' && (
                  <Tag color="processing">请使用手机微信扫一扫上方二维码…</Tag>
                )}
                {wxQrStatus.value === 'scaned' && (
                  <Tag color="warning">已扫码，请在手机微信点击「确认登录」…</Tag>
                )}
                {wxQrStatus.value === 'expired' && <Tag color="error">二维码已过期，请重新生成</Tag>}
                {wxQrError.value && <Alert type="error" showIcon message={wxQrError.value} />}
                <Button
                  type="primary"
                  loading={wxQrStatus.value === 'loading'}
                  onClick={() => void startWeixinQrLogin()}
                >
                  <QrCode size={14} style="margin-right: 4px;" />
                  {wxQrDataUrl.value ? '刷新微信二维码' : '生成微信登录二维码'}
                </Button>
              </div>
            ) : (
              <>
                <div>
                  <div style="font-size: 12px; margin-bottom: 4px;">
                    {formPlatform.value === 'wecom' ? 'Bot ID' : formPlatform.value === 'weixin' ? 'iLink Bot ID' : 'App ID'}
                  </div>
                  <Input
                    value={formAppId.value}
                    onUpdate:value={(v) => (formAppId.value = v)}
                    placeholder={formPlatform.value === 'wecom' ? '输入企微智能机器人 Bot ID' : 'cli_xxxxxxxxxxxxx'}
                  />
                </div>
                <div>
                  <div style="font-size: 12px; margin-bottom: 4px;">
                    {formPlatform.value === 'wecom' ? 'Secret' : formPlatform.value === 'weixin' ? 'Bot Token' : 'App Secret'}
                    {editingChannelId.value ? '（留空表示保持原密钥不变）' : ''}
                  </div>
                  <Input.Password
                    value={formAppSecret.value}
                    onUpdate:value={(v) => (formAppSecret.value = v)}
                    placeholder={formPlatform.value === 'wecom' ? '输入企微智能机器人 Secret' : '输入密钥'}
                  />
                </div>
              </>
            )}
          </div>
        </Modal>

        {/* Room Config Modal */}
        <Modal
          open={roomModalOpen.value}
          title={`配置${editingRoom.value?.chatType === 'p2p' ? '1v1 私聊' : '群聊'}：${editingRoom.value?.title || ''}`}
          confirmLoading={savingRoom.value}
          width={560}
          onOk={() => void handleSaveRoom()}
          onCancel={() => {
            roomModalOpen.value = false;
          }}
        >
          <div style="display: flex; flex-direction: column; gap: 12px;">
            <div style="display: flex; align-items: center; justify-content: space-between;">
              <span>启用该会话响应</span>
              <Switch checked={roomActive.value} onChange={(v) => (roomActive.value = Boolean(v))} />
            </div>

            {editingRoom.value?.chatType === 'p2p' ? (
              <Alert
                type="info"
                showIcon
                message="1v1 私聊支持粘性角色与快捷指令"
                description="发送 /roles 查看角色，发送 /use 角色名 切换当前专家，发送 /discuss 话题 发起多专家会诊。"
              />
            ) : (
              <div>
                <div style="font-size: 12px; margin-bottom: 4px;">对话模式</div>
                <Select
                  style="width: 100%;"
                  value={roomMode.value}
                  onChange={(v) => (roomMode.value = v as 'mention' | 'discuss')}
                  options={[
                    { value: 'mention', label: '精准点名模式（仅 @角色名 或引用回复时响应）' },
                    { value: 'discuss', label: '自由讨论模式（群内角色畅所欲言，支持 [PASS] 静默与 /stop 急停）' },
                  ]}
                />
              </div>
            )}

            <div>
              <div style="font-size: 12px; margin-bottom: 4px;">
                {editingRoom.value?.chatType === 'p2p' ? '可用专家角色池（用于 /use 切换与 /discuss 会诊）' : '绑定进群的专家角色'}
              </div>
              <Select
                mode="multiple"
                style="width: 100%;"
                value={roomSpecialists.value}
                onChange={(v) => (roomSpecialists.value = v as string[])}
                options={specialistOptions.value}
                placeholder="选择专家角色"
              />
            </div>

            <div style={editingRoom.value?.chatType === 'p2p' ? '' : 'display: grid; grid-template-columns: 1fr 1fr; gap: 12px;'}>
              <div>
                <div style="font-size: 12px; margin-bottom: 4px;">
                  {editingRoom.value?.chatType === 'p2p' ? '当前粘性默认角色' : '默认主角色（未指定名字时兜底）'}
                </div>
                <Select
                  allowClear
                  style="width: 100%;"
                  value={roomDefaultSpecialist.value}
                  onChange={(v) => (roomDefaultSpecialist.value = v ? String(v) : undefined)}
                  options={specialistOptions.value}
                />
              </div>
              {editingRoom.value?.chatType !== 'p2p' && (
                <div>
                  <div style="font-size: 12px; margin-bottom: 4px;">自由讨论单轮最大发言数</div>
                  <InputNumber
                    min={1}
                    max={20}
                    style="width: 100%;"
                    value={roomMaxRounds.value}
                    onChange={(v) => (roomMaxRounds.value = Number(v || 8))}
                  />
                </div>
              )}
            </div>

            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px;">
              <div>
                <div style="font-size: 12px; margin-bottom: 4px;">读写模式（安全沙箱）</div>
                <Select
                  style="width: 100%;"
                  value={roomSandbox.value}
                  onChange={(v) => (roomSandbox.value = v as SandboxMode)}
                  options={[
                    { value: 'read-only', label: '只读模式 (read-only · 安全默认)' },
                    { value: 'workspace-write', label: '允许写入 (workspace-write · 需关联仓库)' },
                  ]}
                />
              </div>
              <div>
                <div style="font-size: 12px; margin-bottom: 4px;">关联代码仓库路径（可选）</div>
                <div style="display: flex; gap: 6px;">
                  <Input
                    value={roomTargetRepo.value}
                    onUpdate:value={(v) => (roomTargetRepo.value = v)}
                    placeholder="输入或选择本地目录"
                    allowClear
                  />
                  <Button loading={pickingDir.value} onClick={() => void handlePickRoomDirectory()}>
                    <FolderOpen size={13} style="margin-right: 4px;" />
                    选择
                  </Button>
                </div>
              </div>
            </div>
            {recentDirs.value.length > 0 && (
              <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 4px; font-size: 12px;">
                <span style="color: #71717a;">最近目录：</span>
                {recentDirs.value.slice(0, 4).map((dir) => (
                  <Tag
                    key={dir}
                    style="cursor: pointer;"
                    onClick={() => {
                      roomTargetRepo.value = dir;
                    }}
                  >
                    {dir}
                  </Tag>
                ))}
              </div>
            )}
            {roomSandbox.value === 'workspace-write' && !roomTargetRepo.value.trim() && (
              <Alert
                type="warning"
                showIcon
                message="未填写关联代码仓库路径时，系统仍会安全降级为 read-only，请填写目标仓库路径以启用写入。"
              />
            )}

            {editingRoom.value?.chatType !== 'p2p' && (
              <div>
                <div style="font-size: 12px; margin-bottom: 4px;">管理员 Open ID 白名单（逗号分隔，留空则所有人可控制模式）</div>
                <Input
                  value={roomAdminIds.value}
                  onUpdate:value={(v) => (roomAdminIds.value = v)}
                  placeholder="ou_xxxx, ou_yyyy"
                />
              </div>
            )}
          </div>
        </Modal>
        </div>
      </div>
    );
  },
});
