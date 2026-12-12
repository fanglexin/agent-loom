import { computed, defineComponent, ref, watch } from 'vue';
import type {
  EngineType,
  ProposedWorkflowRole,
  WorkflowConfirmedRoleRef,
  WorkflowDagPlan,
  WorkflowRolePlan,
} from '../../../shared/types';
import { workflowsApi } from '../../api/workflowsApi';
import { useGuildStore } from '../../composables/useGuildStore';
import { AgentLoadingBanner, useAgentTaskTimer } from '../common/AgentLoadingBanner';

const EXAMPLE_IDEAS = [
  '做一个带 RBAC 权限管理的用户后台，需要架构设计、代码实现和红队安全审计',
  '每周汇总竞品动态、提炼核心差异点并输出产品迭代建议与评审纪要',
  '排查线上接口慢查询与内存泄漏，给出定位报告、修复方案与回归验收清单',
];

export const QuickGenerateWorkflowModal = defineComponent({
  name: 'QuickGenerateWorkflowModal',
  props: {
    open: { type: Boolean, required: true },
  },
  emits: ['close', 'created'],
  setup(props, { emit }) {
    const store = useGuildStore();
    const step = ref<0 | 1 | 2>(0);
    const idea = ref('');
    const preferExisting = ref(true);
    const defaultRequireApproval = ref(true);
    const roleFeedback = ref('');
    const dagFeedback = ref('');
    const addExistingId = ref('');
    const expandedPromptTempId = ref('');

    const rolePlan = ref<WorkflowRolePlan | null>(null);
    const dagPlan = ref<WorkflowDagPlan | null>(null);
    const busy = ref('');
    const committing = ref(false);
    const taskTimer = useAgentTaskTimer();

    const spMap = computed(() => new Map(store.specialists.value.map((s) => [s.id, s])));
    const availableExistingSpecialists = computed(() =>
      store.specialists.value.filter((s) => !s.isMetaInterviewer && s.hireStatus !== 'rejected'),
    );

    watch(
      () => props.open,
      (isOpen) => {
        if (!isOpen) return;
        step.value = 0;
        rolePlan.value = null;
        dagPlan.value = null;
        roleFeedback.value = '';
        dagFeedback.value = '';
        addExistingId.value = '';
        expandedPromptTempId.value = '';
      },
    );

    async function runPlanRoles(dryRun = false, withFeedback = false) {
      const cleanIdea = idea.value.trim();
      if (cleanIdea.length < 3) {
        store.showToast('请至少用 3 个字描述你想编排的任务目标');
        return;
      }
      busy.value = 'roles';
      const primaryLabel = store.primaryEngine.value?.displayName || '主 Agent';
      try {
        const res = await taskTimer.run(
          dryRun ? '演练模式规划角色' : `${primaryLabel} 匹配现成角色并分析缺口`,
          (signal) =>
            workflowsApi.planRoles(
              {
                idea: cleanIdea,
                preferExisting: preferExisting.value,
                feedback: withFeedback ? roleFeedback.value.trim() : undefined,
                dryRun,
              },
              signal,
            ),
        );
        rolePlan.value = {
          ...res,
          matchedRoles: res.matchedRoles.map((m) => ({ ...m, selected: true })),
          proposedNewRoles: res.proposedNewRoles.map((p) => ({
            ...p,
            engine: p.engine || 'primary',
            hireMode: p.hireMode || 'hired',
            selected: true,
            replaceWithSpecialistId: '',
          })),
        };
        roleFeedback.value = '';
        step.value = 1;
      } catch (err) {
        if ((err as Error).name === 'AbortError') {
          store.showToast('已取消角色规划');
        } else {
          store.showToast(`规划角色失败：${(err as Error).message}`);
        }
      } finally {
        busy.value = '';
      }
    }

    function addExtraExistingRole() {
      if (!rolePlan.value || !addExistingId.value) return;
      const sp = spMap.value.get(addExistingId.value);
      if (!sp) return;
      if (rolePlan.value.matchedRoles.some((m) => m.specialistId === sp.id)) {
        store.showToast(`角色「${sp.personaName || sp.name}」已在参与列表中`);
        return;
      }
      rolePlan.value.matchedRoles.push({
        specialistId: sp.id,
        assignedDuty: `负责「${idea.value.trim().slice(0, 20)}」中的${sp.name}环节`,
        matchReason: '用户手动加入的现成角色',
        selected: true,
      });
      addExistingId.value = '';
    }

    function buildConfirmedRoleRefs(): WorkflowConfirmedRoleRef[] {
      if (!rolePlan.value) return [];
      const refs: WorkflowConfirmedRoleRef[] = [];
      const seenExisting = new Set<string>();

      for (const m of rolePlan.value.matchedRoles) {
        if (!m.selected) continue;
        const sp = spMap.value.get(m.specialistId);
        if (!sp || seenExisting.has(sp.id)) continue;
        seenExisting.add(sp.id);
        refs.push({
          refId: sp.id,
          isNew: false,
          name: sp.name,
          personaName: sp.personaName || sp.name,
          roleTitle: sp.roleTitle,
          assignedDuty: m.assignedDuty,
          engine: sp.engine || 'primary',
        });
      }

      for (const p of rolePlan.value.proposedNewRoles) {
        if (!p.selected) continue;
        if (p.replaceWithSpecialistId) {
          const sp = spMap.value.get(p.replaceWithSpecialistId);
          if (sp && !seenExisting.has(sp.id)) {
            seenExisting.add(sp.id);
            refs.push({
              refId: sp.id,
              isNew: false,
              name: sp.name,
              personaName: sp.personaName || sp.name,
              roleTitle: sp.roleTitle,
              assignedDuty: p.draft.tagline || p.reason,
              engine: sp.engine || 'primary',
            });
          }
          continue;
        }
        refs.push({
          refId: p.tempId,
          isNew: true,
          name: p.draft.name,
          personaName: p.draft.personaName || p.draft.name,
          roleTitle: p.draft.roleTitle,
          assignedDuty: p.draft.tagline || p.reason,
          engine: p.engine || 'primary',
          hireMode: p.hireMode,
        });
      }

      return refs;
    }

    async function runPlanDag(dryRun = false, withFeedback = false) {
      const confirmedRoles = buildConfirmedRoleRefs();
      if (confirmedRoles.length === 0) {
        store.showToast('请至少勾选 1 个复用或新建角色');
        return;
      }
      busy.value = 'dag';
      const primaryLabel = store.primaryEngine.value?.displayName || '主 Agent';
      try {
        const res = await taskTimer.run(
          dryRun ? '演练模式生成默认流程' : `${primaryLabel} 编排默认任务流程 DAG`,
          (signal) =>
            workflowsApi.planDag(
              {
                idea: idea.value.trim(),
                confirmedRoles,
                defaultRequireApproval: defaultRequireApproval.value,
                feedback: withFeedback ? dagFeedback.value.trim() : undefined,
                dryRun,
              },
              signal,
            ),
        );
        dagPlan.value = res;
        dagFeedback.value = '';
        step.value = 2;
      } catch (err) {
        if ((err as Error).name === 'AbortError') {
          store.showToast('已取消流程生成');
        } else {
          store.showToast(`生成流程失败：${(err as Error).message}`);
        }
      } finally {
        busy.value = '';
      }
    }

    async function handleCommit() {
      if (!dagPlan.value || !rolePlan.value) return;
      if (dagPlan.value.nodes.length === 0) {
        store.showToast('流程至少需要保留 1 个节点');
        return;
      }
      committing.value = true;
      try {
        const usedRoleRefIds = new Set(dagPlan.value.nodes.map((n) => n.roleRefId));
        const newRoles = rolePlan.value.proposedNewRoles
          .filter(
            (p) => p.selected && !p.replaceWithSpecialistId && usedRoleRefIds.has(p.tempId),
          )
          .map((p) => ({
            tempId: p.tempId,
            draft: p.draft,
            engine: p.engine || 'primary',
            hireMode: p.hireMode,
          }));

        const res = await workflowsApi.commitGenerated({
          name: dagPlan.value.name.trim() || '新建协作流程',
          description: dagPlan.value.description.trim(),
          entryMode: dagPlan.value.entryMode,
          newRoles,
          nodes: dagPlan.value.nodes,
          edges: dagPlan.value.edges,
        });

        await Promise.all([
          store.refreshSpecialists(),
          store.refreshWorkflows(),
          store.refreshStorage(),
        ]);
        store.openWorkflowDetail(res.workflow.id, '__START__');
        store.showToast(
          `✅ 已创建流程「${res.workflow.name}」${
            res.createdSpecialists.length > 0 ? `并新建 ${res.createdSpecialists.length} 个角色` : ''
          }`,
        );
        emit('created', res.workflow);
        emit('close');
      } catch (err) {
        store.showToast(`落库失败：${(err as Error).message}`);
      } finally {
        committing.value = false;
      }
    }

    function resolveNodeRoleBadge(roleRefId: string): { label: string; cls: string; roleName: string } {
      const existing = spMap.value.get(roleRefId);
      if (existing) {
        return {
          label: '复用现成',
          cls: 'pill-soft',
          roleName: existing.personaName || existing.name,
        };
      }
      const proposed = rolePlan.value?.proposedNewRoles.find((p) => p.tempId === roleRefId);
      if (proposed) {
        return {
          label: proposed.hireMode === 'hired' ? '新建 · 一键上岗' : '新建 · 待面试上岗',
          cls: proposed.hireMode === 'hired' ? 'pill-hired' : 'pill-candidate',
          roleName: proposed.draft.personaName || proposed.draft.name,
        };
      }
      return { label: '角色', cls: 'pill-soft', roleName: roleRefId };
    }

    function setAllProposedHireMode(mode: 'hired' | 'candidate') {
      if (!rolePlan.value) return;
      for (const p of rolePlan.value.proposedNewRoles) {
        p.hireMode = mode;
      }
    }

    function removeDagNode(nodeId: string) {
      if (!dagPlan.value) return;
      dagPlan.value.nodes = dagPlan.value.nodes.filter((n) => n.id !== nodeId);
      dagPlan.value.edges = dagPlan.value.edges.filter(
        (e) => e.source !== nodeId && e.target !== nodeId,
      );
    }

    function removeDagEdge(edgeId: string) {
      if (!dagPlan.value) return;
      dagPlan.value.edges = dagPlan.value.edges.filter((e) => e.id !== edgeId);
    }

    return () => {
      if (!props.open) return null;
      const primary = store.primaryEngine.value;
      const confirmedCount = buildConfirmedRoleRefs().length;

      return (
        <div
          class="modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget && !busy.value && !committing.value) emit('close');
          }}
        >
          <div class="modal-card modal-card-lg" style="max-width:860px;max-height:90vh;display:flex;flex-direction:column;">
            <div class="drawer-header">
              <div>
                <div class="drawer-title">✨ 一句话生成任务流程（两段式确认）</div>
                <div class="drawer-sub">
                  当前主 Agent：
                  <strong>{primary ? `${primary.displayName} (${primary.config.defaultModel || 'default'})` : '未配置'}</strong>
                  {' · '}先匹配现成角色，缺失再抽象新角色，最后生成默认流程，每步均由你确认
                </div>
              </div>
              <div style="display:flex;gap:6px;align-items:center;">
                {!primary && (
                  <button
                    class="btn btn-sm btn-warning"
                    onClick={() => {
                      emit('close');
                      store.activeTab.value = 'agents';
                    }}
                  >
                    去配置主 Agent
                  </button>
                )}
                <button class="btn btn-sm" disabled={Boolean(busy.value) || committing.value} onClick={() => emit('close')}>
                  关闭
                </button>
              </div>
            </div>

            {/* Step Indicator */}
            <div style="display:flex;gap:8px;padding:10px 18px;border-bottom:1px solid var(--border);background:var(--bg-subtle);font-size:12px;">
              <span class={`pill ${step.value === 0 ? 'pill-hired' : 'pill-soft'}`}>1. 描述任务目标</span>
              <span style="color:var(--text-muted);">→</span>
              <span class={`pill ${step.value === 1 ? 'pill-hired' : 'pill-soft'}`}>2. 确认角色阵容（复用 + 新建）</span>
              <span style="color:var(--text-muted);">→</span>
              <span class={`pill ${step.value === 2 ? 'pill-hired' : 'pill-soft'}`}>3. 确认默认任务流程</span>
            </div>

            <div class="modal-body" style="flex:1;overflow-y:auto;display:flex;flex-direction:column;gap:14px;">
              <AgentLoadingBanner
                active={taskTimer.active.value}
                label={taskTimer.activeLabel.value}
                elapsedMs={taskTimer.elapsedMs.value}
                lastRecord={taskTimer.lastRecord.value}
                history={taskTimer.history.value}
                variant="creation"
                skeleton={step.value === 0 ? 'workflow' : 'none'}
                onCancel={taskTimer.cancel}
              />

              {/* STEP 0: One-sentence Input */}
              {step.value === 0 && (
                <div style="display:flex;flex-direction:column;gap:12px;">
                  <label class="field-mini">
                    <span>用一句话描述你想完成的任务或长期工作流 *</span>
                    <textarea
                      class="textarea"
                      rows={3}
                      value={idea.value}
                      placeholder="例如：做一个带权限控制的用户管理后台，需要架构设计、前后端实现和红队安全审计"
                      onInput={(e) => (idea.value = (e.target as HTMLTextAreaElement).value)}
                    />
                  </label>

                  <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;">
                    <span style="font-size:11.5px;color:var(--text-muted);">示例：</span>
                    {EXAMPLE_IDEAS.map((ex) => (
                      <button
                        key={ex}
                        type="button"
                        class="preset-chip sm"
                        onClick={() => (idea.value = ex)}
                      >
                        {ex.slice(0, 22)}…
                      </button>
                    ))}
                  </div>

                  <div style="display:flex;gap:16px;flex-wrap:wrap;font-size:12.5px;">
                    <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
                      <input
                        type="checkbox"
                        checked={preferExisting.value}
                        onChange={(e) => (preferExisting.value = (e.target as HTMLInputElement).checked)}
                      />
                      <span>优先匹配并复用现有角色库（{availableExistingSpecialists.value.length} 位可用）</span>
                    </label>
                    <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
                      <input
                        type="checkbox"
                        checked={defaultRequireApproval.value}
                        onChange={(e) =>
                          (defaultRequireApproval.value = (e.target as HTMLInputElement).checked)
                        }
                      />
                      <span>关键节点默认开启人工审校把关</span>
                    </label>
                  </div>
                </div>
              )}

              {/* STEP 1: Confirm Matched & Proposed New Roles */}
              {step.value === 1 && rolePlan.value && (
                <div style="display:flex;flex-direction:column;gap:14px;">
                  <div class="module-inherit-banner">
                    <strong>主 Agent 拆解思路：</strong>
                    {rolePlan.value.taskSummary}
                    {rolePlan.value.usedFallback && (
                      <span style="margin-left:8px;color:var(--warning);">（演练/兜底模式，可继续微调）</span>
                    )}
                  </div>

                  {/* Matched Existing Roles */}
                  <div class="contract-preview-card">
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;flex-wrap:wrap;">
                      <div class="section-label" style="margin:0;">
                        ✅ 优先匹配的现成角色（{rolePlan.value.matchedRoles.filter((m) => m.selected).length} / {rolePlan.value.matchedRoles.length}）
                      </div>
                      <div style="display:flex;gap:6px;align-items:center;">
                        <select
                          class="select"
                          style="font-size:12px;padding:3px 6px;max-width:210px;"
                          value={addExistingId.value}
                          onChange={(e) => (addExistingId.value = (e.target as HTMLSelectElement).value)}
                        >
                          <option value="">+ 手动追加现成角色…</option>
                          {availableExistingSpecialists.value.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.personaName || s.name} ({s.name})
                            </option>
                          ))}
                        </select>
                        <button
                          class="btn btn-sm"
                          disabled={!addExistingId.value}
                          onClick={addExtraExistingRole}
                        >
                          加入
                        </button>
                      </div>
                    </div>

                    {rolePlan.value.matchedRoles.length === 0 ? (
                      <div style="font-size:12px;color:var(--text-muted);">
                        未自动匹配到现成角色，你可以从右上角下拉框手动加入，或确认下方新抽象的角色。
                      </div>
                    ) : (
                      <div style="display:flex;flex-direction:column;gap:8px;">
                        {rolePlan.value.matchedRoles.map((m) => {
                          const sp = spMap.value.get(m.specialistId);
                          return (
                            <div
                              key={m.specialistId}
                              style="border:1px solid var(--border);border-radius:8px;padding:10px;background:var(--bg-card);display:flex;flex-direction:column;gap:6px;"
                            >
                              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                                <input
                                  type="checkbox"
                                  checked={Boolean(m.selected)}
                                  onChange={(e) => (m.selected = (e.target as HTMLInputElement).checked)}
                                />
                                <strong>{sp?.personaName || sp?.name || m.specialistId}</strong>
                                <span class="engine-tag">{store.formatEngineLabel(sp?.engine || 'primary')}</span>
                                <span class={`pill ${sp?.hireStatus === 'hired' ? 'pill-hired' : 'pill-candidate'}`}>
                                  {sp?.hireStatus === 'hired' ? '已上岗' : '待面试'}
                                </span>
                                <span style="font-size:11.5px;color:var(--text-muted);">{m.matchReason}</span>
                              </div>
                              <input
                                class="input"
                                style="font-size:12px;"
                                value={m.assignedDuty}
                                placeholder="本任务中承担的具体职责"
                                onInput={(e) => (m.assignedDuty = (e.target as HTMLInputElement).value)}
                              />
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Proposed New Roles */}
                  <div class="contract-preview-card">
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;flex-wrap:wrap;">
                      <div class="section-label" style="margin:0;">
                        🧩 缺失环节新抽象的角色（{rolePlan.value.proposedNewRoles.filter((p) => p.selected && !p.replaceWithSpecialistId).length} 位待新建）
                      </div>
                      {rolePlan.value.proposedNewRoles.length > 0 && (
                        <div style="display:flex;gap:6px;">
                          <button class="btn btn-sm" onClick={() => setAllProposedHireMode('hired')}>
                            全部设为一键上岗
                          </button>
                          <button class="btn btn-sm" onClick={() => setAllProposedHireMode('candidate')}>
                            全部设为待面试上岗
                          </button>
                        </div>
                      )}
                    </div>

                    {rolePlan.value.proposedNewRoles.length === 0 ? (
                      <div style="font-size:12px;color:var(--text-muted);">
                        现有角色库已完全覆盖本次任务，无需抽象新角色。
                      </div>
                    ) : (
                      <div style="display:flex;flex-direction:column;gap:10px;">
                        {rolePlan.value.proposedNewRoles.map((p: ProposedWorkflowRole) => (
                          <div
                            key={p.tempId}
                            style="border:1px solid var(--border);border-radius:8px;padding:10px;background:var(--bg-card);display:flex;flex-direction:column;gap:8px;"
                          >
                            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                              <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
                                <input
                                  type="checkbox"
                                  checked={Boolean(p.selected)}
                                  onChange={(e) => (p.selected = (e.target as HTMLInputElement).checked)}
                                />
                                <strong>{p.draft.personaName || p.draft.name}</strong>
                                <span style="font-size:11.5px;color:var(--text-muted);">({p.draft.name})</span>
                              </label>
                              <div style="display:flex;gap:6px;align-items:center;">
                                <select
                                  class="select"
                                  style="font-size:11.5px;padding:2px 6px;max-width:190px;"
                                  value={p.replaceWithSpecialistId || ''}
                                  title="如果不想新建，可改用现有角色替代"
                                  onChange={(e) =>
                                    (p.replaceWithSpecialistId = (e.target as HTMLSelectElement).value)
                                  }
                                >
                                  <option value="">按新角色创建</option>
                                  {availableExistingSpecialists.value.map((s) => (
                                    <option key={s.id} value={s.id}>
                                      改用现成：{s.personaName || s.name}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            </div>

                            <div style="font-size:11.5px;color:var(--text-secondary);">
                              <strong>抽象理由：</strong>
                              {p.reason}
                            </div>

                            {!p.replaceWithSpecialistId && (
                              <>
                                <div class="form-grid-2">
                                  <label class="field-mini">
                                    <span>角色花名</span>
                                    <input
                                      class="input"
                                      value={p.draft.personaName}
                                      onInput={(e) =>
                                        (p.draft.personaName = (e.target as HTMLInputElement).value)
                                      }
                                    />
                                  </label>
                                  <label class="field-mini">
                                    <span>岗位名称</span>
                                    <input
                                      class="input"
                                      value={p.draft.name}
                                      onInput={(e) => (p.draft.name = (e.target as HTMLInputElement).value)}
                                    />
                                  </label>
                                </div>

                                <div class="form-grid-2">
                                  <label class="field-mini">
                                    <span>绑定引擎（默认跟随主 Agent）</span>
                                    <select
                                      class="select"
                                      value={p.engine || 'primary'}
                                      onChange={(e) =>
                                        (p.engine = (e.target as HTMLSelectElement).value as EngineType)
                                      }
                                    >
                                      <option value="primary">
                                        ★ 跟随主 Agent{primary ? `（${primary.displayName}）` : ''}
                                      </option>
                                      {(store.toolchain.value?.engines || [])
                                        .filter((e) => e.engine !== 'deterministic')
                                        .map((eng) => (
                                          <option key={eng.engine} value={eng.engine}>
                                            {eng.available ? '● ' : '○ '}
                                            {eng.displayName}
                                          </option>
                                        ))}
                                    </select>
                                  </label>
                                  <label class="field-mini">
                                    <span>上岗方式（流程中均可直接运行）</span>
                                    <select
                                      class="select"
                                      value={p.hireMode}
                                      onChange={(e) =>
                                        (p.hireMode = (e.target as HTMLSelectElement).value as
                                          | 'hired'
                                          | 'candidate')
                                      }
                                    >
                                      <option value="hired">⚡ 一键上岗（直接正式录用）</option>
                                      <option value="candidate">📝 待面试上岗（先试跑，后续面试转正）</option>
                                    </select>
                                  </label>
                                </div>

                                <div>
                                  <button
                                    class="btn btn-sm"
                                    onClick={() =>
                                      (expandedPromptTempId.value =
                                        expandedPromptTempId.value === p.tempId ? '' : p.tempId)
                                    }
                                  >
                                    {expandedPromptTempId.value === p.tempId
                                      ? '收起 System Prompt'
                                      : '查看 / 微调 System Prompt'}
                                  </button>
                                  {expandedPromptTempId.value === p.tempId && (
                                    <textarea
                                      class="textarea"
                                      rows={4}
                                      style="margin-top:6px;"
                                      value={p.draft.systemPrompt}
                                      onInput={(e) =>
                                        (p.draft.systemPrompt = (e.target as HTMLTextAreaElement).value)
                                      }
                                    />
                                  )}
                                </div>
                              </>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Optional replan feedback */}
                  <div style="display:flex;gap:8px;align-items:center;">
                    <input
                      class="input"
                      style="flex:1;"
                      value={roleFeedback.value}
                      placeholder="对角色拆分不满意？输入调整意见（如：不需要前端，再加一个性能压测角色）…"
                      onInput={(e) => (roleFeedback.value = (e.target as HTMLInputElement).value)}
                    />
                    <button
                      class="btn"
                      disabled={Boolean(busy.value) || !roleFeedback.value.trim()}
                      onClick={() => runPlanRoles(false, true)}
                    >
                      🔄 重新规划角色
                    </button>
                  </div>
                </div>
              )}

              {/* STEP 2: Confirm Default DAG */}
              {step.value === 2 && dagPlan.value && (
                <div style="display:flex;flex-direction:column;gap:14px;">
                  <div class="form-grid-2">
                    <label class="field-mini">
                      <span>流程名称 *</span>
                      <input
                        class="input"
                        value={dagPlan.value.name}
                        onInput={(e) => (dagPlan.value!.name = (e.target as HTMLInputElement).value)}
                      />
                    </label>
                    <label class="field-mini">
                      <span>流程说明</span>
                      <input
                        class="input"
                        value={dagPlan.value.description}
                        onInput={(e) => (dagPlan.value!.description = (e.target as HTMLInputElement).value)}
                      />
                    </label>
                  </div>

                  {/* Nodes Preview & Edit */}
                  <div class="contract-preview-card">
                    <div class="section-label">
                      🧭 默认流程节点（共 {dagPlan.value.nodes.length} 个阶段，可改名、改指令、开关审校或删除）
                    </div>
                    <div style="display:flex;flex-direction:column;gap:8px;margin-top:8px;">
                      {dagPlan.value.nodes.map((node, idx) => {
                        const badge = resolveNodeRoleBadge(node.roleRefId);
                        return (
                          <div
                            key={node.id}
                            style="border:1px solid var(--border);border-radius:8px;padding:10px;background:var(--bg-card);display:flex;flex-direction:column;gap:6px;"
                          >
                            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                                <span class="pill pill-soft tabular">#{idx + 1}</span>
                                <input
                                  class="input"
                                  style="width:200px;font-weight:600;padding:3px 8px;"
                                  value={node.label}
                                  onInput={(e) => (node.label = (e.target as HTMLInputElement).value)}
                                />
                                <span style="font-size:12px;color:var(--text-secondary);">
                                  角色：{badge.roleName}
                                </span>
                                <span class={`pill ${badge.cls}`}>{badge.label}</span>
                              </div>
                              <div style="display:flex;align-items:center;gap:10px;">
                                <label style="display:flex;align-items:center;gap:4px;font-size:12px;cursor:pointer;">
                                  <input
                                    type="checkbox"
                                    checked={Boolean(node.requireApproval)}
                                    onChange={(e) =>
                                      (node.requireApproval = (e.target as HTMLInputElement).checked)
                                    }
                                  />
                                  <span>⚑ 人工审校</span>
                                </label>
                                <button
                                  class="btn btn-sm btn-danger"
                                  disabled={dagPlan.value!.nodes.length <= 1}
                                  onClick={() => removeDagNode(node.id)}
                                >
                                  移除
                                </button>
                              </div>
                            </div>
                            <input
                              class="input"
                              style="font-size:12px;"
                              value={node.customInstruction || ''}
                              placeholder="该节点在本流程中的专属执行指令"
                              onInput={(e) =>
                                (node.customInstruction = (e.target as HTMLInputElement).value)
                              }
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Edges Preview */}
                  <div class="contract-preview-card">
                    <div class="section-label">
                      🔗 节点流转关系（{dagPlan.value.edges.length} 条连线）
                    </div>
                    {dagPlan.value.edges.length === 0 ? (
                      <div style="font-size:12px;color:var(--text-muted);margin-top:4px;">
                        单节点或全并行起点流程（进入画布后可随时自由连线）。
                      </div>
                    ) : (
                      <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px;">
                        {dagPlan.value.edges.map((edge) => {
                          const srcLabel =
                            dagPlan.value!.nodes.find((n) => n.id === edge.source)?.label || edge.source;
                          const tgtLabel =
                            dagPlan.value!.nodes.find((n) => n.id === edge.target)?.label || edge.target;
                          return (
                            <span
                              key={edge.id}
                              class={`pill ${edge.kind === 'loop_on_fail' ? 'pill-probation' : 'pill-soft'}`}
                              style="display:inline-flex;align-items:center;gap:6px;"
                            >
                              <span>
                                {edge.kind === 'loop_on_fail' ? '↩ 打回：' : '→ '}
                                {srcLabel} → {tgtLabel}
                                {edge.label ? ` (${edge.label})` : ''}
                              </span>
                              <button
                                type="button"
                                style="border:none;background:transparent;cursor:pointer;color:inherit;padding:0 2px;"
                                title="删除该连线"
                                onClick={() => removeDagEdge(edge.id)}
                              >
                                ×
                              </button>
                            </span>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Optional DAG replan feedback */}
                  <div style="display:flex;gap:8px;align-items:center;">
                    <input
                      class="input"
                      style="flex:1;"
                      value={dagFeedback.value}
                      placeholder="想调整流程结构？输入微调意见（如：把前后端开发改成并行，审查不通过打回开发）…"
                      onInput={(e) => (dagFeedback.value = (e.target as HTMLInputElement).value)}
                    />
                    <button
                      class="btn"
                      disabled={Boolean(busy.value) || !dagFeedback.value.trim()}
                      onClick={() => runPlanDag(false, true)}
                    >
                      🔄 重新编排流程
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Footer */}
            <div class="modal-footer" style="display:flex;justify-content:space-between;align-items:center;">
              <div>
                {step.value === 1 && (
                  <button class="btn" disabled={Boolean(busy.value)} onClick={() => (step.value = 0)}>
                    ← 修改任务描述
                  </button>
                )}
                {step.value === 2 && (
                  <button class="btn" disabled={Boolean(busy.value) || committing.value} onClick={() => (step.value = 1)}>
                    ← 返回调整角色
                  </button>
                )}
              </div>

              <div style="display:flex;gap:8px;">
                <button class="btn" disabled={Boolean(busy.value) || committing.value} onClick={() => emit('close')}>
                  取消
                </button>
                {step.value === 0 && (
                  <>
                    <button class="btn" disabled={Boolean(busy.value)} onClick={() => runPlanRoles(true)}>
                      ⚡ 演练快速预览
                    </button>
                    <button
                      class="btn btn-primary"
                      disabled={Boolean(busy.value) || idea.value.trim().length < 3}
                      onClick={() => runPlanRoles(false)}
                    >
                      {busy.value === 'roles' ? '规划角色中…' : '✨ 第 1 步：匹配与规划角色 →'}
                    </button>
                  </>
                )}
                {step.value === 1 && (
                  <>
                    <button
                      class="btn"
                      disabled={Boolean(busy.value) || confirmedCount === 0}
                      onClick={() => runPlanDag(true)}
                    >
                      ⚡ 快速生成默认串行
                    </button>
                    <button
                      class="btn btn-primary"
                      disabled={Boolean(busy.value) || confirmedCount === 0}
                      onClick={() => runPlanDag(false)}
                    >
                      {busy.value === 'dag'
                        ? '生成默认流程中…'
                        : `确认 ${confirmedCount} 位角色，生成默认流程 →`}
                    </button>
                  </>
                )}
                {step.value === 2 && (
                  <button
                    class="btn btn-success"
                    disabled={committing.value || !dagPlan.value || dagPlan.value.nodes.length === 0}
                    onClick={handleCommit}
                  >
                    {committing.value ? '正在创建角色与流程…' : '✅ 确认创建角色与任务流程'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      );
    };
  },
});
