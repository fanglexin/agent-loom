import { computed, defineComponent, ref, watch } from 'vue';
import type { EngineType, InterviewAttempt } from '../../shared/types';
import { specialistsApi } from '../api/specialistsApi';
import { AgentLoadingBanner, useAgentTaskTimer } from '../components/common/AgentLoadingBanner';
import { MarkdownView } from '../components/common/MarkdownView';
import { SynthesizeDrawer } from '../components/interview/SynthesizeDrawer';
import { useGuildStore } from '../composables/useGuildStore';

export const InterviewView = defineComponent({
  name: 'InterviewView',
  setup() {
    const store = useGuildStore();
    const selectedCaseId = ref('');
    const customPrompt = ref('');
    const overrideEngine = ref<EngineType>('primary');
    const pkEngineA = ref<EngineType>('primary');
    const pkEngineB = ref<EngineType>('codex');
    const chiefTopic = ref('');
    const chiefDifficulty = ref<'senior' | 'staff' | 'principal'>('staff');

    const activeAttemptId = ref('');
    const checkedAttemptIds = ref<string[]>([]);
    const crossRefAttemptId = ref('');
    const synthOpen = ref(false);

    const score = ref(86);
    const reviewerNotes = ref('');
    const switchEngineOnReject = ref<EngineType>('primary');
    const busyAction = ref('');
    const interviewTimer = useAgentTaskTimer();

    const sp = computed(() => store.selectedSpecialist.value);

    const otherSpecialistsAttempts = computed(() => {
      const curId = sp.value?.id;
      const out: Array<{ id: string; label: string }> = [];
      for (const s of store.specialists.value) {
        if (s.id === curId) continue;
        for (const a of s.interviewHistory.slice(0, 5)) {
          out.push({
            id: a.id,
            label: `${s.personaName || s.name} · v${a.candidateVersion} (${a.engine}, ${a.score ?? '未评'}分)`,
          });
        }
      }
      return out;
    });

    watch(
      () => sp.value?.id,
      () => {
        const cur = sp.value;
        if (!cur) return;
        selectedCaseId.value = cur.interviewCases[0]?.id || '';
        overrideEngine.value = cur.engine;
        switchEngineOnReject.value = cur.engine;
        activeAttemptId.value = cur.interviewHistory[0]?.id || '';
        checkedAttemptIds.value = cur.interviewHistory[0] ? [cur.interviewHistory[0].id] : [];
        crossRefAttemptId.value = '';
        reviewerNotes.value = '';
      },
      { immediate: true },
    );

    const activeAttempt = computed<InterviewAttempt | null>(() => {
      const cur = sp.value;
      if (!cur || cur.interviewHistory.length === 0) return null;
      return (
        cur.interviewHistory.find((a) => a.id === activeAttemptId.value) || cur.interviewHistory[0]
      );
    });

    const effectiveSynthIds = computed(() => {
      const set = new Set(checkedAttemptIds.value);
      if (crossRefAttemptId.value) set.add(crossRefAttemptId.value);
      if (set.size === 0 && activeAttempt.value) set.add(activeAttempt.value.id);
      return [...set];
    });

    const isStreamingForThisSp = computed(
      () => store.liveStream.active && store.liveStream.specialistId === sp.value?.id,
    );

    function toggleAttemptCheck(id: string, e: Event) {
      e.stopPropagation();
      const set = new Set(checkedAttemptIds.value);
      if (set.has(id)) set.delete(id);
      else set.add(id);
      checkedAttemptIds.value = [...set];
    }

    async function runInterview(dryRun: boolean) {
      if (!sp.value) return;
      busyAction.value = dryRun ? 'dry' : 'live';
      try {
        const res = await interviewTimer.run(
          dryRun ? '演练面试' : `实机面试 (${overrideEngine.value})`,
          () =>
            specialistsApi.runInterview(sp.value!.id, {
              caseId: customPrompt.value.trim() ? undefined : selectedCaseId.value || undefined,
              customPrompt: customPrompt.value.trim() || undefined,
              overrideEngine: overrideEngine.value,
              dryRun,
            }),
        );
        await store.refreshSpecialists();
        if (res.attempt) {
          activeAttemptId.value = res.attempt.id;
          checkedAttemptIds.value = [res.attempt.id];
        }
        store.showToast(
          dryRun
            ? '演练面试已完成'
            : `实机面试已完成（耗时 ${(interviewTimer.elapsedMs.value / 1000).toFixed(1)}s）并永久归档`,
        );
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          store.showToast(`面试失败：${(err as Error).message}`);
        }
      } finally {
        busyAction.value = '';
      }
    }

    async function runPK(dryRun: boolean) {
      if (!sp.value) return;
      busyAction.value = 'pk';
      try {
        const res = await interviewTimer.run(
          `双引擎 PK (${pkEngineA.value} vs ${pkEngineB.value})`,
          (signal) =>
            specialistsApi.runPK(
              sp.value!.id,
              {
                caseId: customPrompt.value.trim() ? undefined : selectedCaseId.value || undefined,
                customPrompt: customPrompt.value.trim() || undefined,
                engineA: pkEngineA.value,
                engineB: pkEngineB.value,
                dryRun,
              },
              signal,
            ),
        );
        await store.refreshSpecialists();
        if (res.attemptA && res.attemptB) {
          activeAttemptId.value = res.attemptA.id;
          checkedAttemptIds.value = [res.attemptA.id, res.attemptB.id];
        }
        store.showToast(
          `双引擎 PK 完成（耗时 ${(interviewTimer.elapsedMs.value / 1000).toFixed(1)}s）并已自动双选，可直接点「✨ 融合孵化下一代」`,
        );
      } catch (err) {
        if ((err as Error).name === 'AbortError') {
          store.showToast('已取消双引擎 PK');
        } else {
          store.showToast(`PK 失败：${(err as Error).message}`);
        }
      } finally {
        busyAction.value = '';
      }
    }

    async function chiefMakeCase(dryRun: boolean) {
      if (!sp.value) return;
      busyAction.value = 'chief-case';
      try {
        const res = await interviewTimer.run('首席面试官出题', (signal) =>
          specialistsApi.chiefGenerateCase(
            sp.value!.id,
            {
              focusTopic: chiefTopic.value.trim() || sp.value!.tagline,
              difficulty: chiefDifficulty.value,
              dryRun,
            },
            signal,
          ),
        );
        await store.refreshSpecialists();
        if (res.interviewCase) selectedCaseId.value = res.interviewCase.id;
        store.showToast(
          `首席面试官已生成大厂陷阱题（耗时 ${(interviewTimer.elapsedMs.value / 1000).toFixed(1)}s）：${res.interviewCase?.title}`,
        );
      } catch (err) {
        if ((err as Error).name === 'AbortError') {
          store.showToast('已取消出题');
        } else {
          store.showToast(`出题失败：${(err as Error).message}`);
        }
      } finally {
        busyAction.value = '';
      }
    }

    async function chiefEvaluate(dryRun: boolean) {
      if (!sp.value || !activeAttempt.value) return;
      busyAction.value = 'chief-eval';
      try {
        await interviewTimer.run('首席面试官毒舌初评', (signal) =>
          specialistsApi.chiefEvaluateAttempt(
            sp.value!.id,
            {
              attemptId: activeAttempt.value!.id,
              dryRun,
            },
            signal,
          ),
        );
        await store.refreshSpecialists();
        store.showToast(
          `首席面试官已完成初评（耗时 ${(interviewTimer.elapsedMs.value / 1000).toFixed(1)}s，最终拍板权归你）`,
        );
      } catch (err) {
        if ((err as Error).name === 'AbortError') {
          store.showToast('已取消初评');
        } else {
          store.showToast(`初评失败：${(err as Error).message}`);
        }
      } finally {
        busyAction.value = '';
      }
    }

    async function handleDirectHire() {
      if (!sp.value) return;
      busyAction.value = 'direct-hire';
      try {
        const res = await specialistsApi.directHire(sp.value.id, {
          engine: overrideEngine.value,
        });
        await Promise.all([store.refreshSpecialists(), store.refreshStorage()]);
        const hired = res.specialist || sp.value;
        store.showToast(
          `✅ 已跳过面试，直接录用「${hired.personaName || hired.name}」正式上岗（引擎：${hired.engine}）`,
        );
      } catch (err) {
        store.showToast(`直接录用失败：${(err as Error).message}`);
      } finally {
        busyAction.value = '';
      }
    }

    async function submitDecision(decision: 'hire' | 'probation' | 'reject_and_upgrade') {
      if (!sp.value || !activeAttempt.value) return;
      busyAction.value = decision;
      try {
        const res = await specialistsApi.decide(sp.value.id, {
          attemptId: activeAttempt.value.id,
          decision,
          score: Number(score.value),
          reviewerNotes: reviewerNotes.value.trim(),
          switchEngine: decision === 'reject_and_upgrade' ? switchEngineOnReject.value : undefined,
        });
        await Promise.all([store.refreshSpecialists(), store.refreshMemory(), store.refreshStorage()]);
        store.showToast(
          decision === 'hire'
            ? `✅ 已正式录用「${sp.value.personaName || sp.value.name}」`
            : decision === 'probation'
              ? '🟡 已设为试用期观察'
              : `⬆️ 已淘汰并猎头升级至 v${res.specialist?.version}`,
        );
      } catch (err) {
        store.showToast(`裁决失败：${(err as Error).message}`);
      } finally {
        busyAction.value = '';
      }
    }

    return () => {
      const cur = sp.value;
      const att = activeAttempt.value;

      return (
        <div class="interview-layout">
          <aside class="roster-sidebar">
            <div class="panel-header">
              <span>选择待面试专家</span>
              <button
                class="btn btn-sm"
                style="padding:2px 7px;font-size:11px;"
                onClick={() => (store.activeTab.value = 'roles')}
              >
                去角色库管理
              </button>
            </div>
            <div class="roster-list">
              {store.specialists.value.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  class={`roster-card ${cur?.id === item.id ? 'active' : ''}`}
                  onClick={() => (store.selectedSpecialistId.value = item.id)}
                >
                  <div style="display:flex;align-items:center;gap:8px;width:100%;">
                    <div class="persona-avatar sm" style={{ background: item.color }}>
                      {(item.personaName || item.name).slice(0, 1)}
                    </div>
                    <div style="min-width:0;flex:1;text-align:left;">
                      <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
                        <strong class="roster-name">{item.personaName || item.name}</strong>
                        <span class={`pill pill-${item.hireStatus}`}>
                          {item.hireStatus === 'hired'
                            ? '已上岗'
                            : item.hireStatus === 'probation'
                              ? '试用'
                              : '待面'}
                        </span>
                      </div>
                      <div class="roster-sub tabular">
                        <span>{item.name} · v{item.version}</span>
                        <span>
                          {item.engineConfigured === false ? '待配引擎' : store.formatEngineLabel(item.engine)} · {item.interviewHistory.length} 次
                        </span>
                      </div>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </aside>

          {cur ? (
            <main class="interview-main">
              <div class="interview-hero">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
                  <div style="display:flex;align-items:center;gap:12px;min-width:0;">
                    <div class="persona-avatar" style={{ background: cur.color }}>
                      {(cur.personaName || cur.name).slice(0, 1)}
                    </div>
                    <div style="min-width:0;">
                      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                        <h2 style="margin:0;font-size:16px;">{cur.personaName || cur.name}</h2>
                        <span style="color:var(--text-secondary);font-size:12.5px;">
                          {cur.name} · v{cur.version}
                        </span>
                        <span class="engine-tag">
                          {cur.engineConfigured === false
                          ? '尚未绑定默认引擎'
                          : `${store.formatEngineLabel(cur.engine)} / ${cur.sandbox}`}
                        </span>
                      </div>
                      <div style="font-size:12px;color:var(--text-secondary);margin-top:2px;">
                        {cur.tagline}
                      </div>
                    </div>
                  </div>
                  <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
                    {cur.hireStatus !== 'hired' && (
                      <button
                        class="btn btn-sm btn-success"
                        disabled={Boolean(busyAction.value)}
                        title="跳过面试考核，直接将当前角色正式录用上岗"
                        onClick={handleDirectHire}
                      >
                        {busyAction.value === 'direct-hire' ? '录用中…' : '⚡ 跳过面试 · 直接录用'}
                      </button>
                    )}
                    <button
                      class="btn btn-sm"
                      onClick={() => store.openConsultDrawer(cur.id)}
                    >
                      💬 直接单聊提问
                    </button>
                  </div>
                </div>
              </div>

              <div class="interview-card">
                <div class="form-grid-2">
                  <label class="field-mini">
                    <span>选择标准考题（含首席面试官生成的陷阱题）</span>
                    <select
                      class="select"
                      value={selectedCaseId.value}
                      onChange={(e) => (selectedCaseId.value = (e.target as HTMLSelectElement).value)}
                    >
                      {cur.interviewCases.map((c) => (
                        <option key={c.id} value={c.id}>
                          [{c.difficulty.toUpperCase()}] {c.title}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label class="field-mini">
                    <span>本次考核挂载引擎</span>
                    <select
                      class="select"
                      value={overrideEngine.value}
                      onChange={(e) => (overrideEngine.value = (e.target as HTMLSelectElement).value as EngineType)}
                    >
                      <option value="primary">
                        ★ 跟随主 Agent{store.primaryEngine.value ? `（${store.primaryEngine.value.displayName}）` : ''}
                      </option>
                      {(store.toolchain.value?.engines || []).map((eng) => (
                        <option key={eng.engine} value={eng.engine}>
                          {eng.available ? '● ' : '○ '}
                          {eng.displayName}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <label class="field-mini" style="margin-top:8px;">
                  <span>自定义追问 / 临时面试题（填写则优先使用此题）</span>
                  <textarea
                    class="textarea"
                    rows={2}
                    value={customPrompt.value}
                    placeholder="直接输入你的实战考题；留空则使用上方选中的标准考题"
                    onInput={(e) => (customPrompt.value = (e.target as HTMLTextAreaElement).value)}
                  />
                </label>

                <div class="interview-action-bar">
                  <button
                    class="btn btn-primary"
                    disabled={Boolean(busyAction.value)}
                    onClick={() => runInterview(false)}
                  >
                    {busyAction.value === 'live' ? '实机流式面试中…' : '▶ 开始实机流式面试'}
                  </button>
                  <div class="pk-inline">
                    <span style="font-size:11.5px;color:var(--text-muted);">同题 PK：</span>
                    <select
                      class="select"
                      style="width:130px;padding:4px 6px;"
                      value={pkEngineA.value}
                      onChange={(e) => (pkEngineA.value = (e.target as HTMLSelectElement).value as EngineType)}
                    >
                      <option value="primary">
                        ★ 跟随主 Agent{store.primaryEngine.value ? ` (${store.primaryEngine.value.displayName})` : ''}
                      </option>
                      {store.configurableEngines.value.map((eng) => (
                        <option key={eng.engine} value={eng.engine}>
                          {eng.displayName}
                        </option>
                      ))}
                    </select>
                    <span>vs</span>
                    <select
                      class="select"
                      style="width:130px;padding:4px 6px;"
                      value={pkEngineB.value}
                      onChange={(e) => (pkEngineB.value = (e.target as HTMLSelectElement).value as EngineType)}
                    >
                      <option value="primary">
                        ★ 跟随主 Agent{store.primaryEngine.value ? ` (${store.primaryEngine.value.displayName})` : ''}
                      </option>
                      {store.configurableEngines.value.map((eng) => (
                        <option key={eng.engine} value={eng.engine}>
                          {eng.displayName}
                        </option>
                      ))}
                    </select>
                    <button
                      class="btn btn-sm btn-accent"
                      disabled={Boolean(busyAction.value)}
                      onClick={() => runPK(false)}
                    >
                      ⚔ 发起实机 PK
                    </button>
                  </div>
                </div>

                <div style="margin-top:8px;">
                  <AgentLoadingBanner
                    active={interviewTimer.active.value}
                    label={interviewTimer.activeLabel.value}
                    elapsedMs={interviewTimer.elapsedMs.value}
                    lastRecord={interviewTimer.lastRecord.value}
                    history={interviewTimer.history.value}
                    cancellable={busyAction.value !== 'live' && busyAction.value !== 'dry'}
                    variant="inline"
                    onCancel={interviewTimer.cancel}
                  />
                </div>

                <div class="chief-gen-row">
                  <span class="pill pill-checkpoint">严衡 · 吏部考功郎出题</span>
                  <input
                    class="input"
                    style="flex:1;"
                    value={chiefTopic.value}
                    placeholder="输入考察主题（如：十万行表格性能 / 多端并发脏数据恢复）"
                    onInput={(e) => (chiefTopic.value = (e.target as HTMLInputElement).value)}
                  />
                  <select
                    class="select"
                    style="width:110px;"
                    value={chiefDifficulty.value}
                    onChange={(e) => (chiefDifficulty.value = (e.target as HTMLSelectElement).value as any)}
                  >
                    <option value="senior">Senior</option>
                    <option value="staff">Staff</option>
                    <option value="principal">Principal</option>
                  </select>
                  <button
                    class="btn btn-sm"
                    disabled={Boolean(busyAction.value)}
                    onClick={() => chiefMakeCase(false)}
                  >
                    生成大厂陷阱题
                  </button>
                </div>
              </div>

              {/* Permanent Clickable + Multi-Selectable Attempt History + Synthesizer Trigger */}
              <div class="interview-card" style="padding:12px 14px;">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:8px;">
                  <span class="section-label" style="margin:0;">
                    永久面试记录（{cur.interviewHistory.length} 条，可多选用于融合孵化下一代）：
                  </span>
                  <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                    {otherSpecialistsAttempts.value.length > 0 && (
                      <select
                        class="select"
                        style="width:220px;padding:4px 8px;font-size:11.5px;"
                        value={crossRefAttemptId.value}
                        onChange={(e) => (crossRefAttemptId.value = (e.target as HTMLSelectElement).value)}
                      >
                        <option value="">可选：再融合其他专家的 1 条记录…</option>
                        {otherSpecialistsAttempts.value.map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    )}
                    <button
                      class="btn btn-sm btn-accent"
                      disabled={effectiveSynthIds.value.length === 0}
                      onClick={() => (synthOpen.value = true)}
                    >
                      ✨ AI 总结优化 / 融合孵化下一代（已选 {effectiveSynthIds.value.length}）
                    </button>
                  </div>
                </div>

                <div class="attempt-pills">
                  {cur.interviewHistory.map((h) => {
                    const checked = checkedAttemptIds.value.includes(h.id);
                    return (
                      <div
                        key={h.id}
                        class={`attempt-pill ${att?.id === h.id ? 'active' : ''}`}
                        onClick={() => (activeAttemptId.value = h.id)}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onClick={(e) => toggleAttemptCheck(h.id, e)}
                        />
                        <span class="tabular">v{h.candidateVersion}</span>
                        <span>{h.engine}</span>
                        <span>{h.score !== null ? `${h.score}分` : '待评'}</span>
                      </div>
                    );
                  })}
                  {cur.interviewHistory.length === 0 && (
                    <span style="font-size:12px;color:var(--text-muted);">暂无历史记录，点击上方按钮开始面试</span>
                  )}
                </div>
              </div>

              {(isStreamingForThisSp.value || att) && (
                <div class="interview-playback-grid">
                  <div class="interview-card">
                    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">
                      <strong>
                        {isStreamingForThisSp.value ? '🧠 实时思考推理链（流式）' : '🧠 思考推理过程（Thinking）'}
                      </strong>
                      <span class="pill pill-soft tabular">
                        {isStreamingForThisSp.value
                          ? store.liveStream.engine
                          : `${att?.engine} · ${((att?.durationMs || 0) / 1000).toFixed(1)}s`}
                      </span>
                    </div>
                    <MarkdownView
                      content={isStreamingForThisSp.value ? store.liveStream.thinking : att?.thinking || ''}
                      streaming={isStreamingForThisSp.value}
                      variant="thinking"
                      emptyText="（该次执行未返回独立思考块）"
                    />
                  </div>

                  <div class="interview-card">
                    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">
                      <strong>
                        {isStreamingForThisSp.value ? '📝 实时正式回答（Markdown）' : '📝 专家正式回答（Answer）'}
                      </strong>
                      {att && !isStreamingForThisSp.value && (
                        <span class="pill pill-soft tabular">
                          {att.caseTitle} · exit={att.exitCode}
                        </span>
                      )}
                    </div>
                    <MarkdownView
                      content={isStreamingForThisSp.value ? store.liveStream.response : att?.response || ''}
                      streaming={isStreamingForThisSp.value}
                      variant="answer"
                      emptyText="（等待模型输出…）"
                    />
                  </div>
                </div>
              )}

              {att && !isStreamingForThisSp.value && (
                <div class="interview-card">
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
                    <strong>首席面试官毒舌初评 & 老板最终拍板</strong>
                    <div style="display:flex;gap:6px;">
                      <button
                        class="btn btn-sm"
                        disabled={Boolean(busyAction.value)}
                        onClick={() => chiefEvaluate(true)}
                      >
                        快速规则初评
                      </button>
                      <button
                        class="btn btn-sm btn-warning"
                        disabled={Boolean(busyAction.value)}
                        onClick={() => chiefEvaluate(false)}
                      >
                        ⚖ 请主考官实机毒舌初评
                      </button>
                    </div>
                  </div>

                  {att.interviewerEval && (
                    <div class="chief-eval-box">
                      <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;">
                        <span class="pill pill-checkpoint tabular">
                          建议分：{att.interviewerEval.suggestedScore}/100
                        </span>
                        <span class="pill pill-soft">
                          建议：{att.interviewerEval.recommendation}（仅供参考，最终由你拍板）
                        </span>
                      </div>
                      <p style="margin:0 0 6px;">{att.interviewerEval.summary}</p>
                      {att.interviewerEval.flaws.length > 0 && (
                        <div style="font-size:12px;color:var(--danger);">
                          硬伤：{att.interviewerEval.flaws.join('；')}
                        </div>
                      )}
                    </div>
                  )}

                  <div class="decision-bar">
                    <label class="field-mini" style="width:92px;">
                      <span>你的打分</span>
                      <input
                        class="input tabular"
                        type="number"
                        min={0}
                        max={100}
                        value={score.value}
                        onInput={(e) => (score.value = Number((e.target as HTMLInputElement).value) || 0)}
                      />
                    </label>
                    <label class="field-mini" style="flex:1;">
                      <span>你的评审评语 / 淘汰短板说明</span>
                      <input
                        class="input"
                        value={reviewerNotes.value}
                        placeholder="如：缺少极端并发兜底与大厂具体数据指标对比"
                        onInput={(e) => (reviewerNotes.value = (e.target as HTMLInputElement).value)}
                      />
                    </label>
                    <label class="field-mini" style="width:130px;">
                      <span>淘汰升级后引擎</span>
                      <select
                        class="select"
                        value={switchEngineOnReject.value}
                        onChange={(e) =>
                          (switchEngineOnReject.value = (e.target as HTMLSelectElement).value as EngineType)
                        }
                      >
                        <option value="primary">
                          ★ 跟随主 Agent{store.primaryEngine.value ? ` (${store.primaryEngine.value.displayName})` : ''}
                        </option>
                        {store.configurableEngines.value.map((eng) => (
                          <option key={eng.engine} value={eng.engine}>
                            {eng.displayName}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap;">
                    <button
                      class="btn btn-success"
                      disabled={Boolean(busyAction.value)}
                      onClick={() => submitDecision('hire')}
                    >
                      ✅ 正式录用上岗
                    </button>
                    <button
                      class="btn btn-warning"
                      disabled={Boolean(busyAction.value)}
                      onClick={() => submitDecision('probation')}
                    >
                      🟡 设为试用期观察
                    </button>
                    <button
                      class="btn btn-danger"
                      disabled={Boolean(busyAction.value)}
                      onClick={() => submitDecision('reject_and_upgrade')}
                    >
                      ⬆ 淘汰并猎头升级 v{cur.version + 1}
                    </button>
                  </div>
                </div>
              )}

              <SynthesizeDrawer
                open={synthOpen.value}
                primarySpecialist={cur}
                selectedAttemptIds={effectiveSynthIds.value}
                onClose={() => (synthOpen.value = false)}
                onCommitted={(res) => {
                  synthOpen.value = false;
                  if (res.workflow) {
                    store.openWorkflowDetail(res.workflow.id);
                  }
                }}
              />
            </main>
          ) : (
            <div class="empty-center">请先在专家角色库创建专家</div>
          )}
        </div>
      );
    };
  },
});
