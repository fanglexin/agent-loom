import { defineComponent, reactive, ref, watch } from 'vue';
import type { EngineHealthInfo } from '../../../shared/types';
import { systemApi } from '../../api/systemApi';
import { useGuildStore } from '../../composables/useGuildStore';
import { t, tx } from '../../i18n';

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
        store.showToast(
          tx(
            `已保存设备引擎「${item.displayName}」配置`,
            `Saved configuration for local engine "${item.displayName}"`,
          ),
        );
      } catch (err) {
        store.showToast(
          tx(`保存失败：${(err as Error).message}`, `Save failed: ${(err as Error).message}`),
        );
      } finally {
        savingEngine.value = '';
      }
    }

    async function reprobe() {
      await store.refreshToolchain();
      await store.refreshStorage();
      store.showToast(
        tx('已重新探测本地设备引擎与存储状态', 'Re-probed local device engines and storage status'),
      );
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
                <div class="drawer-title">
                  {tx('本地设备引擎与永久存储中心', 'Local Device Engines & Storage Center')}
                </div>
                <div class="drawer-sub">
                  {tx(
                    '引擎与本机 CLI 环境绑定，独立维护、永不删除；如需增删角色请前往「专家角色库」',
                    'Engines are bound to local CLI environments and never deleted; manage roles in the Roles tab.',
                  )}
                </div>
              </div>
              <div style="display:flex;gap:6px;">
                <button class="btn btn-sm" onClick={reprobe}>
                  {tx('重新探测', 'Re-probe')}
                </button>
                <button class="btn btn-sm" onClick={() => (store.engineDrawerOpen.value = false)}>
                  {t('common.close')}
                </button>
              </div>
            </div>

            <div class="drawer-body">
              <div class="section-label">
                {tx('已接入执行引擎（可插拔 IEngineAdapter）', 'Connected Execution Engines (IEngineAdapter)')}
              </div>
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
                            {eng.available ? tx('本机就绪', 'Ready') : tx('未检测到', 'Not detected')}
                          </span>
                          <span class="pill pill-soft tabular">
                            {tx(`${boundRoles} 位专家挂载`, `${boundRoles} bound role(s)`)}
                          </span>
                        </div>
                      </div>
                      <div class="meta-line" style="margin-top:6px;">
                        <span>{tx('路径：', 'Path: ')}{eng.binary || tx('未解析', 'Unresolved')}</span>
                        <span>{tx('版本：', 'Version: ')}{eng.version || '-'}</span>
                      </div>

                      {d && eng.engine !== 'deterministic' && (
                        <div class="engine-form-grid">
                          <label class="field-mini">
                            <span>{tx('二进制覆盖路径（可选）', 'Binary Path Override (optional)')}</span>
                            <input
                              class="input"
                              value={d.binaryOverride}
                              placeholder={tx('留空则自动探测本机路径', 'Leave empty to auto-detect local path')}
                              onInput={(e) => (d.binaryOverride = (e.target as HTMLInputElement).value)}
                            />
                          </label>
                          <div style="display:grid;grid-template-columns:1fr 96px 84px;gap:8px;">
                            <label class="field-mini">
                              <span>{tx('默认模型', 'Default Model')}</span>
                              <input
                                class="input"
                                value={d.defaultModel}
                                onInput={(e) => (d.defaultModel = (e.target as HTMLInputElement).value)}
                              />
                            </label>
                            <label class="field-mini">
                              <span>{tx('超时(秒)', 'Timeout (s)')}</span>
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
                              <span>{tx('并发上限', 'Max Conc.')}</span>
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
                              {savingEngine.value === eng.engine
                                ? t('common.saving')
                                : tx('保存引擎参数', 'Save Engine Config')}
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
                    {tx(
                      '永久业务数据存储（SQLite WAL + FTS5 + 永久归档目录）',
                      'Persistent Data Storage (SQLite WAL + FTS5 + Archives)',
                    )}
                  </div>
                  <div class="storage-path-row">
                    <span>{tx('SQLite 数据库：', 'SQLite Database:')}</span>
                    <code>{storage.dbPath}</code>
                  </div>
                  <div class="storage-path-row">
                    <span>{tx('永久归档目录：', 'Archives Dir:')}</span>
                    <code>{storage.archivesDir}</code>
                  </div>
                  <div class="storage-path-row">
                    <span>{tx('每日热备快照：', 'Daily Backups:')}</span>
                    <code>{storage.backupsDir}</code>
                  </div>
                  <div class="storage-stats-grid tabular">
                    <div>
                      <strong>{storage.counts.specialists}</strong>
                      <span>{tx('专家角色', 'Roles')}</span>
                    </div>
                    <div>
                      <strong>{storage.counts.interviewAttempts}</strong>
                      <span>{tx('永久面试记录', 'Interviews')}</span>
                    </div>
                    <div>
                      <strong>{storage.counts.workflows}</strong>
                      <span>{tx('编排图', 'Workflows')}</span>
                    </div>
                    <div>
                      <strong>{storage.counts.lessons}</strong>
                      <span>{tx('经验总条目', 'Lessons')}</span>
                    </div>
                    <div>
                      <strong>{storage.counts.hardGates}</strong>
                      <span>{tx('L3 硬门禁', 'L3 Hard Gates')}</span>
                    </div>
                    <div>
                      <strong>{storage.counts.workflowRuns}</strong>
                      <span>{tx('运行归档', 'Archived Runs')}</span>
                    </div>
                    <div>
                      <strong>{storage.counts.artifacts}</strong>
                      <span>{tx('永久最终产物', 'Artifacts')}</span>
                    </div>
                    <div>
                      <strong>{storage.counts.consultSessions}</strong>
                      <span>{tx('单聊会话', 'Consult Chats')}</span>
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
