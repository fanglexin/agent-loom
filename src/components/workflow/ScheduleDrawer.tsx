import { defineComponent, reactive, ref, watch } from 'vue';
import type { ScheduleFrequency, WorkflowSchedule } from '../../../shared/types';
import { schedulesApi } from '../../api/scheduleApi';
import { useGuildStore } from '../../composables/useGuildStore';
import { confirmAction } from '../../utils/confirm';
import { DirectoryPicker } from '../common/DirectoryPicker';

const WEEKDAYS = [
  { day: 1, label: '周一' },
  { day: 2, label: '周二' },
  { day: 3, label: '周三' },
  { day: 4, label: '周四' },
  { day: 5, label: '周五' },
  { day: 6, label: '周六' },
  { day: 0, label: '周日' },
];

function formatRuleSummary(sch: WorkflowSchedule): string {
  if (sch.frequency === 'interval') {
    const mins = sch.intervalMinutes || 120;
    return mins % 60 === 0 ? `每隔 ${mins / 60} 小时` : `每隔 ${mins} 分钟`;
  }
  if (sch.frequency === 'daily') return `每天 ${sch.timeOfDay}`;
  const labels = WEEKDAYS.filter((w) => (sch.daysOfWeek || []).includes(w.day)).map((w) => w.label);
  return `每周 ${labels.join('、') || '工作日'} ${sch.timeOfDay}`;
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
          store.showToast(`已更新定时任务「${form.name}」`);
        } else {
          await schedulesApi.create({ ...form });
          store.showToast(`⏰ 已创建定时任务「${form.name}」`);
        }
        formOpen.value = false;
        await Promise.all([store.refreshSchedules(), store.refreshStorage()]);
      } catch (err) {
        store.showToast(`保存失败：${(err as Error).message}`);
      } finally {
        busy.value = '';
      }
    }

    async function toggleEnabled(sch: WorkflowSchedule) {
      await schedulesApi.update(sch.id, { enabled: !sch.enabled });
      await store.refreshSchedules();
      store.showToast(sch.enabled ? `已暂停「${sch.name}」` : `已启用「${sch.name}」`);
    }

    async function triggerNow(sch: WorkflowSchedule) {
      busy.value = sch.id;
      try {
        const res = await schedulesApi.triggerNow(sch.id, false);
        await Promise.all([store.refreshSchedules(), store.refreshRuns()]);
        store.scheduleDrawerOpen.value = false;
        store.openWorkflowDetail(sch.workflowId);
        store.showToast(`▶ 已立即触发定时任务「${sch.name}」（run=${res.run.id}）`);
      } catch (err) {
        store.showToast(`触发失败：${(err as Error).message}`);
      } finally {
        busy.value = '';
      }
    }

    async function removeSchedule(sch: WorkflowSchedule) {
      const ok = await confirmAction({
        title: `确认删除定时任务「${sch.name}」吗？`,
        content: '删除后将不再按计划自动触发该流程。',
        okText: '确认删除',
      });
      if (!ok) return;
      await schedulesApi.remove(sch.id);
      await Promise.all([store.refreshSchedules(), store.refreshStorage()]);
      store.showToast(`已删除定时任务「${sch.name}」`);
    }

    return () => {
      if (!store.scheduleDrawerOpen.value) return null;
      const wfMap = new Map(store.workflows.value.map((w) => [w.id, w.name]));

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
                <div class="drawer-title">⏰ 定时任务调度中心（每天 / 每周 / 固定间隔）</div>
                <div class="drawer-sub">
                  自带防重入互斥锁（上一次未结束绝不叠跑）；默认停在关键把关点等你审校，安全可控
                </div>
              </div>
              <div style="display:flex;gap:6px;">
                <button class="btn btn-sm btn-primary" onClick={openCreate}>
                  + 新建定时任务
                </button>
                <button class="btn btn-sm" onClick={() => (store.scheduleDrawerOpen.value = false)}>
                  关闭
                </button>
              </div>
            </div>

            <div class="drawer-body" style="display:flex;flex-direction:column;gap:12px;">
              {formOpen.value && (
                <div class="schedule-form-card">
                  <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
                    <strong>{editingId.value ? '编辑定时任务' : '新建周期定时任务'}</strong>
                    <button class="btn btn-sm" onClick={() => (formOpen.value = false)}>
                      收起
                    </button>
                  </div>

                  <div class="form-grid-2">
                    <label class="field-mini">
                      <span>任务名称 *</span>
                      <input
                        class="input"
                        value={form.name}
                        placeholder="如：每日早间红队巡检 / 每周一竞品标杆追踪"
                        onInput={(e) => (form.name = (e.target as HTMLInputElement).value)}
                      />
                    </label>
                    <label class="field-mini">
                      <span>触发的任务流程 *</span>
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
                      <span>执行周期</span>
                      <select
                        class="select"
                        value={form.frequency}
                        onChange={(e) =>
                          (form.frequency = (e.target as HTMLSelectElement).value as ScheduleFrequency)
                        }
                      >
                        <option value="daily">每天定时</option>
                        <option value="weekly">每周指定星期</option>
                        <option value="interval">每隔固定分钟/小时</option>
                      </select>
                    </label>

                    {form.frequency === 'interval' ? (
                      <label class="field-mini">
                        <span>间隔分钟数（至少 15 分钟）</span>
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
                        <span>触发时间（本地时间）</span>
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
                      <div class="section-label">选择每周触发日</div>
                      <div style="display:flex;gap:5px;flex-wrap:wrap;">
                        {WEEKDAYS.map((w) => (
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
                    <span>工作区</span>
                    <DirectoryPicker
                      modelValue={form.targetRepo}
                      onUpdate:modelValue={(v) => (form.targetRepo = v)}
                    />
                  </div>

                  <label class="field-mini" style="margin-top:8px;">
                    <span>定时触发时的任务需求说明 *</span>
                    <textarea
                      class="textarea"
                      rows={3}
                      value={form.requirement}
                      placeholder="例如：巡检最近 24 小时变更并输出风险清单与 L3 硬门禁扫描报告"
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
                      <span>关键节点自动暂停等我审校（推荐，无人值守更安全）</span>
                    </label>
                    <button
                      class="btn btn-sm btn-primary"
                      disabled={busy.value === 'save'}
                      onClick={saveSchedule}
                    >
                      {busy.value === 'save' ? '保存中…' : '保存定时任务'}
                    </button>
                  </div>
                </div>
              )}

              {store.schedules.value.length === 0 && !formOpen.value ? (
                <div class="empty-card">
                  <p style="margin:0 0 10px;">
                    暂无定时任务。可配置「每天 09:00 自动跑完调研与方案初稿并停在关键节点等你审校」，或「每周一例行代码巡检」。
                  </p>
                  <button class="btn btn-primary" onClick={openCreate}>
                    + 创建第一个定时任务
                  </button>
                </div>
              ) : (
                store.schedules.value.map((sch) => (
                  <article key={sch.id} class="lesson-card">
                    <div class="lesson-card-head">
                      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                        <span class={`pill ${sch.enabled ? 'pill-hired' : 'pill-soft'}`}>
                          {sch.enabled ? '已启用' : '已暂停'}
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
                          ▶ 立即执行
                        </button>
                        <button class="btn btn-sm" onClick={() => toggleEnabled(sch)}>
                          {sch.enabled ? '暂停' : '启用'}
                        </button>
                        <button class="btn btn-sm" onClick={() => openEdit(sch)}>
                          编辑
                        </button>
                        <button class="btn btn-sm btn-danger" onClick={() => removeSchedule(sch)}>
                          删除
                        </button>
                      </div>
                    </div>

                    <div class="lesson-fields">
                      <div>
                        <span>目标流程：</span>
                        {wfMap.get(sch.workflowId) || sch.workflowId} ·{' '}
                        {sch.bypassApprovals ? '自动全跑完' : '⚑ 到关键把关点暂停等你审校'}
                      </div>
                      <div>
                        <span>工作区：</span>
                        <code>{sch.targetRepo || '未指定'}</code>
                      </div>
                      <div>
                        <span>预设需求：</span>
                        {sch.requirement.slice(0, 120)}
                      </div>
                      <div class="tabular" style="font-size:11.5px;color:var(--text-muted);">
                        下次触发：{sch.nextRunAt ? new Date(sch.nextRunAt).toLocaleString('zh-CN') : '已暂停'}
                        {sch.lastRunAt ? ` · 上次触发：${new Date(sch.lastRunAt).toLocaleString('zh-CN')}` : ''}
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
