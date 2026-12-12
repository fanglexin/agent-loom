import { defineComponent, reactive, ref, watch } from 'vue';
import type { ScheduleFrequency, WorkflowSchedule } from '../../../shared/types';
import { schedulesApi } from '../../api/scheduleApi';
import { useGuildStore } from '../../composables/useGuildStore';
import { locale, t, tx } from '../../i18n';
import { confirmAction } from '../../utils/confirm';
import { DirectoryPicker } from '../common/DirectoryPicker';

function getWeekdays(): Array<{ day: number; label: string }> {
  return [
    { day: 1, label: tx('周一', 'Mon') },
    { day: 2, label: tx('周二', 'Tue') },
    { day: 3, label: tx('周三', 'Wed') },
    { day: 4, label: tx('周四', 'Thu') },
    { day: 5, label: tx('周五', 'Fri') },
    { day: 6, label: tx('周六', 'Sat') },
    { day: 0, label: tx('周日', 'Sun') },
  ];
}

function formatRuleSummary(sch: WorkflowSchedule): string {
  if (sch.frequency === 'interval') {
    const mins = sch.intervalMinutes || 120;
    return mins % 60 === 0
      ? tx(`每隔 ${mins / 60} 小时`, `Every ${mins / 60}h`)
      : tx(`每隔 ${mins} 分钟`, `Every ${mins}m`);
  }
  if (sch.frequency === 'daily') return tx(`每天 ${sch.timeOfDay}`, `Daily at ${sch.timeOfDay}`);
  const weekdays = getWeekdays();
  const labels = weekdays.filter((w) => (sch.daysOfWeek || []).includes(w.day)).map((w) => w.label);
  return tx(
    `每周 ${labels.join('、') || '工作日'} ${sch.timeOfDay}`,
    `Weekly ${labels.join(', ') || 'Weekdays'} ${sch.timeOfDay}`,
  );
}

export const ScheduleDrawer = defineComponent({
  name: 'ScheduleDrawer',
  setup() {
    const store = useGuildStore();
    const formOpen = ref(false);
    const editingId = ref<string | null>(null);
    const busy = ref('');

    const form = reactive({
      name: '',
      workflowId: '',
      requirement: '',
      targetRepo: '',
      frequency: 'daily' as ScheduleFrequency,
      timeOfDay: '09:00',
      daysOfWeek: [1, 2, 3, 4, 5] as number[],
      intervalMinutes: 120,
      bypassApprovals: false,
      enabled: true,
    });

    watch(
      () => store.scheduleDrawerOpen.value,
      (open) => {
        if (open) {
          void store.refreshSchedules();
          if (!form.workflowId && store.workflows.value.length > 0) {
            form.workflowId = store.workflows.value[0].id;
          }
        }
      },
    );

    function openCreate() {
      editingId.value = null;
      form.name = '';
      form.workflowId = store.workflows.value[0]?.id || '';
      form.requirement = '';
      form.targetRepo = '';
      form.frequency = 'daily';
      form.timeOfDay = '09:00';
      form.daysOfWeek = [1, 2, 3, 4, 5];
      form.intervalMinutes = 120;
      form.bypassApprovals = false;
      form.enabled = true;
      formOpen.value = true;
    }

    function openEdit(sch: WorkflowSchedule) {
      editingId.value = sch.id;
      form.name = sch.name;
      form.workflowId = sch.workflowId;
      form.requirement = sch.requirement;
      form.targetRepo = sch.targetRepo;
      form.frequency = sch.frequency;
      form.timeOfDay = sch.timeOfDay;
      form.daysOfWeek = [...(sch.daysOfWeek || [1, 2, 3, 4, 5])];
      form.intervalMinutes = sch.intervalMinutes || 120;
      form.bypassApprovals = sch.bypassApprovals;
      form.enabled = sch.enabled;
      formOpen.value = true;
    }

    function toggleDay(day: number) {
      const set = new Set(form.daysOfWeek);
      if (set.has(day)) {
        if (set.size > 1) set.delete(day);
      } else {
        set.add(day);
      }
      form.daysOfWeek = [...set];
    }

    async function saveSchedule() {
      busy.value = 'save';
      try {
        if (editingId.value) {
          await schedulesApi.update(editingId.value, { ...form });
          store.showToast(tx(`已更新定时任务「${form.name}」`, `Updated schedule "${form.name}"`));
        } else {
          await schedulesApi.create({ ...form });
          store.showToast(tx(`⏰ 已创建定时任务「${form.name}」`, `⏰ Created schedule "${form.name}"`));
        }
        formOpen.value = false;
        await Promise.all([store.refreshSchedules(), store.refreshStorage()]);
      } catch (err) {
        store.showToast(tx(`保存失败：${(err as Error).message}`, `Save failed: ${(err as Error).message}`));
      } finally {
        busy.value = '';
      }
    }

    async function toggleEnabled(sch: WorkflowSchedule) {
      await schedulesApi.update(sch.id, { enabled: !sch.enabled });
      await store.refreshSchedules();
      store.showToast(
        sch.enabled
          ? tx(`已暂停「${sch.name}」`, `Paused "${sch.name}"`)
          : tx(`已启用「${sch.name}」`, `Enabled "${sch.name}"`),
      );
    }

    async function triggerNow(sch: WorkflowSchedule) {
      busy.value = sch.id;
      try {
        const res = await schedulesApi.triggerNow(sch.id, false);
        await Promise.all([store.refreshSchedules(), store.refreshRuns()]);
        store.scheduleDrawerOpen.value = false;
        store.openWorkflowDetail(sch.workflowId);
        store.showToast(
          tx(
            `▶ 已立即触发定时任务「${sch.name}」（run=${res.run.id}）`,
            `▶ Triggered schedule "${sch.name}" now (run=${res.run.id})`,
          ),
        );
      } catch (err) {
        store.showToast(tx(`触发失败：${(err as Error).message}`, `Trigger failed: ${(err as Error).message}`));
      } finally {
        busy.value = '';
      }
    }

    async function removeSchedule(sch: WorkflowSchedule) {
      const ok = await confirmAction({
        title: tx(`确认删除定时任务「${sch.name}」吗？`, `Delete schedule "${sch.name}"?`),
        content: tx(
          '删除后将不再按计划自动触发该流程。',
          'This workflow will no longer run automatically on this schedule.',
        ),
        okText: t('common.dangerConfirm'),
      });
      if (!ok) return;
      await schedulesApi.remove(sch.id);
      await Promise.all([store.refreshSchedules(), store.refreshStorage()]);
      store.showToast(tx(`已删除定时任务「${sch.name}」`, `Deleted schedule "${sch.name}"`));
    }

    return () => {
      if (!store.scheduleDrawerOpen.value) return null;
      const wfMap = new Map(store.workflows.value.map((w) => [w.id, w.name]));
      const weekdays = getWeekdays();

      return (
        <div
          class="drawer-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) store.scheduleDrawerOpen.value = false;
          }}
        >
          <aside class="drawer-panel" style="width:min(640px, 94vw);">
            <div class="drawer-header">
              <div>
                <div class="drawer-title">
                  {tx('⏰ 定时任务调度中心（每天 / 每周 / 固定间隔）', '⏰ Schedule Center (Daily / Weekly / Interval)')}
                </div>
                <div class="drawer-sub">
                  {tx(
                    '自带防重入互斥锁（上一次未结束绝不叠跑）；默认停在关键把关点等你审校，安全可控',
                    'Built-in overlap lock prevents concurrent duplicates; pauses at approval gates by default for safety',
                  )}
                </div>
              </div>
              <div style="display:flex;gap:6px;">
                <button class="btn btn-sm btn-primary" onClick={openCreate}>
                  {tx('+ 新建定时任务', '+ New Schedule')}
                </button>
                <button class="btn btn-sm" onClick={() => (store.scheduleDrawerOpen.value = false)}>
                  {t('common.close')}
                </button>
              </div>
            </div>

            <div class="drawer-body" style="display:flex;flex-direction:column;gap:12px;">
              {formOpen.value && (
                <div class="schedule-form-card">
                  <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
                    <strong>
                      {editingId.value
                        ? tx('编辑定时任务', 'Edit Schedule')
                        : tx('新建周期定时任务', 'New Recurring Schedule')}
                    </strong>
                    <button class="btn btn-sm" onClick={() => (formOpen.value = false)}>
                      {t('common.collapse')}
                    </button>
                  </div>

                  <div class="form-grid-2">
                    <label class="field-mini">
                      <span>{tx('任务名称 *', 'Schedule Name *')}</span>
                      <input
                        class="input"
                        value={form.name}
                        placeholder={tx(
                          '如：每日早间红队巡检 / 每周一竞品标杆追踪',
                          'e.g. Daily morning red-team audit / Weekly competitor brief',
                        )}
                        onInput={(e) => (form.name = (e.target as HTMLInputElement).value)}
                      />
                    </label>
                    <label class="field-mini">
                      <span>{tx('触发的任务流程 *', 'Target Workflow *')}</span>
                      <select
                        class="select"
                        value={form.workflowId}
                        onChange={(e) => (form.workflowId = (e.target as HTMLSelectElement).value)}
                      >
                        {store.workflows.value.map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  <div class="form-grid-2" style="margin-top:8px;">
                    <label class="field-mini">
                      <span>{tx('执行周期', 'Frequency')}</span>
                      <select
                        class="select"
                        value={form.frequency}
                        onChange={(e) =>
                          (form.frequency = (e.target as HTMLSelectElement).value as ScheduleFrequency)
                        }
                      >
                        <option value="daily">{tx('每天定时', 'Daily')}</option>
                        <option value="weekly">{tx('每周指定星期', 'Weekly')}</option>
                        <option value="interval">{tx('每隔固定分钟/小时', 'Fixed Interval')}</option>
                      </select>
                    </label>

                    {form.frequency === 'interval' ? (
                      <label class="field-mini">
                        <span>{tx('间隔分钟数（至少 15 分钟）', 'Interval in minutes (min 15)')}</span>
                        <input
                          class="input tabular"
                          type="number"
                          min={15}
                          step={15}
                          value={form.intervalMinutes}
                          onInput={(e) =>
                            (form.intervalMinutes = Math.max(15, Number((e.target as HTMLInputElement).value) || 60))
                          }
                        />
                      </label>
                    ) : (
                      <label class="field-mini">
                        <span>{tx('触发时间（本地时间）', 'Trigger Time (Local)')}</span>
                        <input
                          class="input tabular"
                          type="time"
                          value={form.timeOfDay}
                          onInput={(e) => (form.timeOfDay = (e.target as HTMLInputElement).value)}
                        />
                      </label>
                    )}
                  </div>

                  {form.frequency === 'weekly' && (
                    <div style="margin-top:8px;">
                      <div class="section-label">{tx('选择每周触发日', 'Select Days of Week')}</div>
                      <div style="display:flex;gap:5px;flex-wrap:wrap;">
                        {weekdays.map((w) => (
                          <button
                            key={w.day}
                            type="button"
                            class={`skill-chip ${form.daysOfWeek.includes(w.day) ? 'active' : ''}`}
                            onClick={() => toggleDay(w.day)}
                          >
                            {w.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div class="field-mini" style="margin-top:8px;">
                    <span>{tx('工作区', 'Workspace')}</span>
                    <DirectoryPicker
                      modelValue={form.targetRepo}
                      onUpdate:modelValue={(v) => (form.targetRepo = v)}
                    />
                  </div>

                  <label class="field-mini" style="margin-top:8px;">
                    <span>{tx('定时触发时的任务需求说明 *', 'Scheduled Task Prompt *')}</span>
                    <textarea
                      class="textarea"
                      rows={3}
                      value={form.requirement}
                      placeholder={tx(
                        '例如：巡检最近 24 小时变更并输出风险清单与 L3 硬门禁扫描报告',
                        'e.g. Audit changes from the past 24h and output a risk checklist with L3 hard-gate scan report',
                      )}
                      onInput={(e) => (form.requirement = (e.target as HTMLTextAreaElement).value)}
                    />
                  </label>

                  <div style="margin-top:8px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
                    <label class="check-row">
                      <input
                        type="checkbox"
                        checked={!form.bypassApprovals}
                        onChange={(e) => (form.bypassApprovals = !(e.target as HTMLInputElement).checked)}
                      />
                      <span>
                        {tx(
                          '关键节点自动暂停等我审校（推荐，无人值守更安全）',
                          'Pause at approval checkpoints (recommended for unattended runs)',
                        )}
                      </span>
                    </label>
                    <button
                      class="btn btn-sm btn-primary"
                      disabled={busy.value === 'save'}
                      onClick={saveSchedule}
                    >
                      {busy.value === 'save' ? t('common.saving') : tx('保存定时任务', 'Save Schedule')}
                    </button>
                  </div>
                </div>
              )}

              {store.schedules.value.length === 0 && !formOpen.value ? (
                <div class="empty-card">
                  <p style="margin:0 0 10px;">
                    {tx(
                      '暂无定时任务。可配置「每天 09:00 自动跑完调研与方案初稿并停在关键节点等你审校」，或「每周一例行代码巡检」。',
                      'No schedules yet. Set up daily research drafts that pause for review, or weekly automated code audits.',
                    )}
                  </p>
                  <button class="btn btn-primary" onClick={openCreate}>
                    {tx('+ 创建第一个定时任务', '+ Create First Schedule')}
                  </button>
                </div>
              ) : (
                store.schedules.value.map((sch) => (
                  <article key={sch.id} class="lesson-card">
                    <div class="lesson-card-head">
                      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                        <span class={`pill ${sch.enabled ? 'pill-hired' : 'pill-soft'}`}>
                          {sch.enabled ? t('common.enabled') : tx('已暂停', 'Paused')}
                        </span>
                        <strong>{sch.name}</strong>
                        <span class="engine-tag">{formatRuleSummary(sch)}</span>
                      </div>
                      <div style="display:flex;gap:5px;">
                        <button
                          class="btn btn-sm btn-primary"
                          disabled={busy.value === sch.id}
                          onClick={() => triggerNow(sch)}
                        >
                          {tx('▶ 立即执行', '▶ Run Now')}
                        </button>
                        <button class="btn btn-sm" onClick={() => toggleEnabled(sch)}>
                          {sch.enabled ? tx('暂停', 'Pause') : tx('启用', 'Enable')}
                        </button>
                        <button class="btn btn-sm" onClick={() => openEdit(sch)}>
                          {t('common.edit')}
                        </button>
                        <button class="btn btn-sm btn-danger" onClick={() => removeSchedule(sch)}>
                          {t('common.delete')}
                        </button>
                      </div>
                    </div>

                    <div class="lesson-fields">
                      <div>
                        <span>{tx('目标流程：', 'Workflow: ')}</span>
                        {wfMap.get(sch.workflowId) || sch.workflowId} ·{' '}
                        {sch.bypassApprovals
                          ? tx('自动全跑完', 'Auto-run all steps')
                          : tx('⚑ 到关键把关点暂停等你审校', '⚑ Pause at approval checkpoints')}
                      </div>
                      <div>
                        <span>{tx('工作区：', 'Workspace: ')}</span>
                        <code>{sch.targetRepo || tx('未指定', 'Not set')}</code>
                      </div>
                      <div>
                        <span>{tx('预设需求：', 'Prompt: ')}</span>
                        {sch.requirement.slice(0, 120)}
                      </div>
                      <div class="tabular" style="font-size:11.5px;color:var(--text-muted);">
                        {tx('下次触发：', 'Next run: ')}
                        {sch.nextRunAt ? new Date(sch.nextRunAt).toLocaleString(locale.value) : tx('已暂停', 'Paused')}
                        {sch.lastRunAt
                          ? `${tx(' · 上次触发：', ' · Last run: ')}${new Date(sch.lastRunAt).toLocaleString(locale.value)}`
                          : ''}
                      </div>
                    </div>
                  </article>
                ))
              )}
            </div>
          </aside>
        </div>
      );
    };
  },
});
