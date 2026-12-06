import { defineComponent, reactive, ref, watch } from 'vue';
import type { EngineHealthInfo } from '../../../shared/types';
import { systemApi } from '../../api/systemApi';
import { useGuildStore } from '../../composables/useGuildStore';

export const EngineDeviceDrawer = defineComponent({
  name: 'EngineDeviceDrawer',
  setup() {
    const store = useGuildStore();
    const savingEngine = ref<string>('');
    const drafts = reactive<
      Record<string, { binaryOverride: string; defaultModel: string; defaultTimeoutSec: number; maxConcurrency: number }>
    >({});

    watch(
      () => store.toolchain.value?.engines,
      (list) => {
        if (!list) return;
        for (const item of list) {
          drafts[item.engine] = {
            binaryOverride: item.config.binaryOverride || '',
            defaultModel: item.config.defaultModel || 'default',
            defaultTimeoutSec: item.config.defaultTimeoutSec || 150,
            maxConcurrency: item.config.maxConcurrency || 2,
          };
        }
      },
      { immediate: true },
    );

    async function saveEngineConfig(item: EngineHealthInfo) {
      const d = drafts[item.engine];
      if (!d) return;
      savingEngine.value = item.engine;
      try {
        await systemApi.updateDeviceEngine(item.engine, {
          binaryOverride: d.binaryOverride.trim() || undefined,
          defaultModel: d.defaultModel.trim() || 'default',
          defaultTimeoutSec: Number(d.defaultTimeoutSec) || 150,
          maxConcurrency: Number(d.maxConcurrency) || 2,
        });
        await store.refreshToolchain();
        store.showToast(`已保存设备引擎「${item.displayName}」配置`);
      } catch (err) {
        store.showToast(`保存失败：${(err as Error).message}`);
      } finally {
        savingEngine.value = '';
      }
    }

    async function reprobe() {
      await store.refreshToolchain();
      await store.refreshStorage();
      store.showToast('已重新探测本地设备引擎与存储状态');
    }

    return () => {
      if (!store.engineDrawerOpen.value) return null;
      const engines = store.toolchain.value?.engines || [];
      const storage = store.storageInfo.value;

      return (
        <div
          class="drawer-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) store.engineDrawerOpen.value = false;
          }}
        >
          <aside class="drawer-panel">
            <div class="drawer-header">
              <div>
                <div class="drawer-title">本地设备引擎与永久存储中心</div>
                <div class="drawer-sub">
                  引擎与本机 CLI 环境绑定，独立维护、永不删除；如需增删角色请前往「专家角色库」
                </div>
              </div>
              <div style="display:flex;gap:6px;">
                <button class="btn btn-sm" onClick={reprobe}>
                  重新探测
                </button>
                <button class="btn btn-sm" onClick={() => (store.engineDrawerOpen.value = false)}>
                  关闭
                </button>
              </div>
            </div>

            <div class="drawer-body">
              <div class="section-label">已接入执行引擎（可插拔 IEngineAdapter）</div>
              <div style="display:flex;flex-direction:column;gap:10px;">
                {engines.map((eng) => {
                  const d = drafts[eng.engine];
                  const boundRoles = store.specialists.value.filter((s) => s.engine === eng.engine).length;
                  return (
                    <div key={eng.engine} class="device-engine-card">
                      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                        <div style="display:flex;align-items:center;gap:8px;">
                          <span class={`tool-dot ${eng.available ? 'ok' : 'warn'}`} />
                          <strong>{eng.displayName}</strong>
                          <span class="engine-tag">{eng.engine}</span>
                        </div>
                        <div style="display:flex;gap:6px;align-items:center;">
                          <span class={`pill ${eng.available ? 'pill-hired' : 'pill-probation'}`}>
                            {eng.available ? '本机就绪' : '未检测到'}
                          </span>
                          <span class="pill pill-soft tabular">{boundRoles} 位专家挂载</span>
                        </div>
                      </div>
                      <div class="meta-line" style="margin-top:6px;">
                        <span>路径：{eng.binary || '未解析'}</span>
                        <span>版本：{eng.version || '-'}</span>
                      </div>

                      {d && eng.engine !== 'deterministic' && (
                        <div class="engine-form-grid">
                          <label class="field-mini">
                            <span>二进制覆盖路径（可选）</span>
                            <input
                              class="input"
                              value={d.binaryOverride}
                              placeholder="留空则自动探测本机路径"
                              onInput={(e) => (d.binaryOverride = (e.target as HTMLInputElement).value)}
                            />
                          </label>
                          <div style="display:grid;grid-template-columns:1fr 96px 84px;gap:8px;">
                            <label class="field-mini">
                              <span>默认模型</span>
                              <input
                                class="input"
                                value={d.defaultModel}
                                onInput={(e) => (d.defaultModel = (e.target as HTMLInputElement).value)}
                              />
                            </label>
                            <label class="field-mini">
                              <span>超时(秒)</span>
                              <input
                                class="input tabular"
                                type="number"
                                min={15}
                                max={600}
                                value={d.defaultTimeoutSec}
                                onInput={(e) =>
                                  (d.defaultTimeoutSec = Number((e.target as HTMLInputElement).value) || 150)
                                }
                              />
                            </label>
                            <label class="field-mini">
                              <span>并发上限</span>
                              <input
                                class="input tabular"
                                type="number"
                                min={1}
                                max={8}
                                value={d.maxConcurrency}
                                onInput={(e) =>
                                  (d.maxConcurrency = Number((e.target as HTMLInputElement).value) || 2)
                                }
                              />
                            </label>
                          </div>
                          <div style="display:flex;justify-content:flex-end;">
                            <button
                              class="btn btn-sm btn-primary"
                              disabled={savingEngine.value === eng.engine}
                              onClick={() => saveEngineConfig(eng)}
                            >
                              {savingEngine.value === eng.engine ? '保存中…' : '保存引擎参数'}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {storage && (
                <div class="storage-info-card">
                  <div class="section-label" style="margin-bottom:8px;">
                    永久业务数据存储（SQLite WAL + FTS5 + 永久归档目录）
                  </div>
                  <div class="storage-path-row">
                    <span>SQLite 数据库：</span>
                    <code>{storage.dbPath}</code>
                  </div>
                  <div class="storage-path-row">
                    <span>永久归档目录：</span>
                    <code>{storage.archivesDir}</code>
                  </div>
                  <div class="storage-path-row">
                    <span>每日热备快照：</span>
                    <code>{storage.backupsDir}</code>
                  </div>
                  <div class="storage-stats-grid tabular">
                    <div>
                      <strong>{storage.counts.specialists}</strong>
                      <span>专家角色</span>
                    </div>
                    <div>
                      <strong>{storage.counts.interviewAttempts}</strong>
                      <span>永久面试记录</span>
                    </div>
                    <div>
                      <strong>{storage.counts.workflows}</strong>
                      <span>编排图</span>
                    </div>
                    <div>
                      <strong>{storage.counts.lessons}</strong>
                      <span>经验总条目</span>
                    </div>
                    <div>
                      <strong>{storage.counts.hardGates}</strong>
                      <span>L3 硬门禁</span>
                    </div>
                    <div>
                      <strong>{storage.counts.workflowRuns}</strong>
                      <span>运行归档</span>
                    </div>
                    <div>
                      <strong>{storage.counts.artifacts}</strong>
                      <span>永久最终产物</span>
                    </div>
                    <div>
                      <strong>{storage.counts.consultSessions}</strong>
                      <span>单聊会话</span>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </aside>
        </div>
      );
    };
  },
});
