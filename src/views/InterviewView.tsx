import { computed, defineComponent, ref, watch } from 'vue';
import type { EngineType, InterviewAttempt } from '../../shared/types';
import { specialistsApi } from '../api/specialistsApi';
import { AgentLoadingBanner, useAgentTaskTimer } from '../components/common/AgentLoadingBanner';
import { MarkdownView } from '../components/common/MarkdownView';
import { SynthesizeDrawer } from '../components/interview/SynthesizeDrawer';
import { useGuildStore } from '../composables/useGuildStore';
import { t, tx } from '../i18n';

export const InterviewView = defineComponent({
  name: 'InterviewView',
  setup() {
    const store = useGuildStore();
    const selectedCaseId = ref('');
    const customPrompt = ref('');
    const overrideEngine = ref<EngineType>('primary');
    const pkEngines = ref<EngineType[]>([]);
    const compareMode = ref(false);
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
            label: `${s.personaName || s.name} · v${a.candidateVersion} (${a.engine}, ${a.score != null ? tx(`${a.score}分`, `${a.score} pts`) : tx('未评', 'unrated')})`,
          });
        }
      }
      return out;
    });

    const pkEngineOptions = computed(() => {
      const opts: Array<{ id: EngineType; label: string }> = [
        {
          id: 'primary',
          label: `★ ${tx('主 Agent', 'Primary Agent')}${store.primaryEngine.value ? ` (${store.primaryEngine.value.displayName})` : ''}`,
        },
      ];
      for (const eng of store.configurableEngines.value) {
        opts.push({ id: eng.engine, label: eng.displayName });
      }
      return opts;
    });

    watch(
      pkEngineOptions,
      (opts) => {
        const validIds = new Set(opts.map((o) => o.id));
        const kept = pkEngines.value.filter((id) => validIds.has(id));
        if (kept.length >= 2) {
          pkEngines.value = kept;
          return;
        }
        // Default: select all available engines (excluding 'primary' if 2+ explicit engines exist, or primary + others)
        const explicit = opts.filter((o) => o.id !== 'primary').map((o) => o.id);
        pkEngines.value = explicit.length >= 2 ? explicit : opts.slice(0, 2).map((o) => o.id);
      },
      { immediate: true },
    );

    function togglePkEngine(id: EngineType) {
      const set = new Set(pkEngines.value);
      if (set.has(id)) set.delete(id);
      else set.add(id);
      pkEngines.value = [...set];
    }

    function selectAllPkEngines() {
      const explicit = pkEngineOptions.value.filter((o) => o.id !== 'primary').map((o) => o.id);
      pkEngines.value = explicit.length >= 2 ? explicit : pkEngineOptions.value.map((o) => o.id);
    }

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
          dryRun
            ? tx('演练面试', 'Dry-run interview')
            : tx(`实机面试 (${overrideEngine.value})`, `Live interview (${overrideEngine.value})`),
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
            ? tx('演练面试已完成', 'Dry-run interview completed')
            : tx(
                `实机面试已完成（耗时 ${(interviewTimer.elapsedMs.value / 1000).toFixed(1)}s）并永久归档`,
                `Live interview completed in ${(interviewTimer.elapsedMs.value / 1000).toFixed(1)}s and archived`,
              ),
        );
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          store.showToast(tx(`面试失败：${(err as Error).message}`, `Interview failed: ${(err as Error).message}`));
        }
      } finally {
        busyAction.value = '';
      }
    }

    async function runPK(dryRun: boolean) {
      if (!sp.value) return;
      if (pkEngines.value.length < 2) {
        store.showToast(tx('请至少勾选 2 个引擎发起同题群面 PK', 'Select at least 2 engines to start a group PK'));
        return;
      }
      busyAction.value = 'pk';
      try {
        const chosen = [...pkEngines.value];
        const res = await interviewTimer.run(
          tx(
            `${chosen.length} 引擎同题群面 (${chosen.map((e) => store.formatEngineLabel(e)).join(' vs ')})`,
            `${chosen.length}-engine group PK (${chosen.map((e) => store.formatEngineLabel(e)).join(' vs ')})`,
          ),
          (signal) =>
            specialistsApi.runPK(
              sp.value!.id,
              {
                caseId: customPrompt.value.trim() ? undefined : selectedCaseId.value || undefined,
                customPrompt: customPrompt.value.trim() || undefined,
                engines: chosen,
                dryRun,
              },
              signal,
            ),
        );
        await store.refreshSpecialists();
        const list =
          res.attempts && res.attempts.length > 0
            ? res.attempts
            : [res.attemptA, res.attemptB].filter((a): a is InterviewAttempt => Boolean(a));
        if (list.length > 0) {
          activeAttemptId.value = list[0].id;
          checkedAttemptIds.value = list.map((a) => a.id);
          if (list.length >= 2) compareMode.value = true;
        }
        const failNote =
          res.failures && res.failures.length > 0
            ? tx(
                `（${res.failures.length} 个引擎异常：${res.failures.map((f) => f.engine).join('、')}）`,
                ` (${res.failures.length} engine error(s): ${res.failures.map((f) => f.engine).join(', ')})`,
              )
            : '';
        store.showToast(
          tx(
            `${list.length} 引擎同题群面完成（耗时 ${(interviewTimer.elapsedMs.value / 1000).toFixed(1)}s）${failNote}，已开启横向对比并自动全选`,
            `${list.length}-engine PK finished in ${(interviewTimer.elapsedMs.value / 1000).toFixed(1)}s${failNote}. Side-by-side comparison enabled.`,
          ),
          4200,
        );
      } catch (err) {
        if ((err as Error).name === 'AbortError') {
          store.showToast(tx('已取消多引擎群面 PK', 'Multi-engine PK cancelled'));
        } else {
          store.showToast(tx(`群面 PK 失败：${(err as Error).message}`, `Group PK failed: ${(err as Error).message}`));
        }
      } finally {
        busyAction.value = '';
      }
    }

    async function chiefMakeCase(dryRun: boolean) {
      if (!sp.value) return;
      busyAction.value = 'chief-case';
      try {
        const res = await interviewTimer.run(
          tx('首席面试官出题', 'Chief interviewer generating case'),
          (signal) =>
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
          tx(
            `首席面试官已生成大厂陷阱题（耗时 ${(interviewTimer.elapsedMs.value / 1000).toFixed(1)}s）：${res.interviewCase?.title}`,
            `Chief interviewer generated trap case (${(interviewTimer.elapsedMs.value / 1000).toFixed(1)}s): ${res.interviewCase?.title}`,
          ),
        );
      } catch (err) {
        if ((err as Error).name === 'AbortError') {
          store.showToast(tx('已取消出题', 'Case generation cancelled'));
        } else {
          store.showToast(tx(`出题失败：${(err as Error).message}`, `Case generation failed: ${(err as Error).message}`));
        }
      } finally {
        busyAction.value = '';
      }
    }

    async function chiefEvaluate(dryRun: boolean) {
      if (!sp.value || !activeAttempt.value) return;
      busyAction.value = 'chief-eval';
      try {
        await interviewTimer.run(
          tx('首席面试官毒舌初评', 'Chief interviewer pre-evaluation'),
          (signal) =>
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
          tx(
            `首席面试官已完成初评（耗时 ${(interviewTimer.elapsedMs.value / 1000).toFixed(1)}s，最终拍板权归你）`,
            `Chief interviewer pre-evaluation done (${(interviewTimer.elapsedMs.value / 1000).toFixed(1)}s; final decision is yours)`,
          ),
        );
      } catch (err) {
        if ((err as Error).name === 'AbortError') {
          store.showToast(tx('已取消初评', 'Pre-evaluation cancelled'));
        } else {
          store.showToast(tx(`初评失败：${(err as Error).message}`, `Pre-evaluation failed: ${(err as Error).message}`));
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
          tx(
            `✅ 已跳过面试，直接录用「${hired.personaName || hired.name}」正式上岗（引擎：${hired.engine}）`,
            `✅ Interview skipped — hired "${hired.personaName || hired.name}" directly (engine: ${hired.engine})`,
          ),
        );
      } catch (err) {
        store.showToast(tx(`直接录用失败：${(err as Error).message}`, `Direct hire failed: ${(err as Error).message}`));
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
            ? tx(
                `✅ 已正式录用「${sp.value.personaName || sp.value.name}」`,
                `✅ Officially hired "${sp.value.personaName || sp.value.name}"`,
              )
            : decision === 'probation'
              ? tx('🟡 已设为试用期观察', '🟡 Placed on probation')
              : tx(
                  `✨ 已提炼优质准则并升级角色：${res.upgradeSummary || '已重写精炼系统提示词'}`,
                  `✨ Distilled guidelines & upgraded role: ${res.upgradeSummary || 'Refined system prompt'}`,
                ),
          4200,
        );
      } catch (err) {
        store.showToast(tx(`裁决失败：${(err as Error).message}`, `Decision failed: ${(err as Error).message}`));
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
              <span>{tx('选择待面试专家', 'Select Candidate')}</span>
              <button
                class="btn btn-sm"
                style="padding:2px 7px;font-size:11px;"
                onClick={() => (store.activeTab.value = 'roles')}
              >
                {tx('去角色库管理', 'Manage Roles')}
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
                            ? tx('已上岗', 'Hired')
                            : item.hireStatus === 'probation'
                              ? tx('试用', 'Probation')
                              : tx('待面', 'Pending')}
                        </span>
                      </div>
                      <div class="roster-sub tabular">
                        <span>{item.name} · v{item.version}</span>
                        <span>
                          {item.engineConfigured === false
                            ? t('common.unconfiguredEngine')
                            : store.formatEngineLabel(item.engine)}{' '}
                          · {tx(`${item.interviewHistory.length} 次`, `${item.interviewHistory.length} runs`)}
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
                            ? tx('尚未绑定默认引擎', 'No default engine bound')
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
                        title={tx('跳过面试考核，直接将当前角色正式录用上岗', 'Skip interview and hire this role directly')}
                        onClick={handleDirectHire}
                      >
                        {busyAction.value === 'direct-hire'
                          ? tx('录用中…', 'Hiring…')
                          : tx('⚡ 跳过面试 · 直接录用', '⚡ Skip Interview · Hire Now')}
                      </button>
                    )}
                    <button
                      class="btn btn-sm"
                      onClick={() => store.openConsultDrawer(cur.id)}
                    >
                      {tx('💬 直接单聊提问', '💬 Direct Ask')}
                    </button>
                  </div>
                </div>
              </div>

              <div class="interview-card">
                <div class="form-grid-2">
                  <label class="field-mini">
                    <span>{tx('选择标准考题（含首席面试官生成的陷阱题）', 'Standard Interview Case (incl. Chief Interviewer Traps)')}</span>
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
                    <span>{tx('本次考核挂载引擎', 'Engine for This Interview')}</span>
                    <select
                      class="select"
                      value={overrideEngine.value}
                      onChange={(e) => (overrideEngine.value = (e.target as HTMLSelectElement).value as EngineType)}
                    >
                      <option value="primary">
                        ★ {t('common.followPrimary')}
                        {store.primaryEngine.value ? ` (${store.primaryEngine.value.displayName})` : ''}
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
                  <span>{tx('自定义追问 / 临时面试题（填写则优先使用此题）', 'Custom Follow-up / Ad-hoc Prompt (overrides standard case)')}</span>
                  <textarea
                    class="textarea"
                    rows={2}
                    value={customPrompt.value}
                    placeholder={tx(
                      '直接输入你的实战考题；留空则使用上方选中的标准考题',
                      'Enter a custom interview prompt; leave empty to use the selected case above',
                    )}
                    onInput={(e) => (customPrompt.value = (e.target as HTMLTextAreaElement).value)}
                  />
                </label>

                <div class="interview-action-bar">
                  <button
                    class="btn btn-primary"
                    disabled={Boolean(busyAction.value)}
                    onClick={() => runInterview(false)}
                  >
                    {busyAction.value === 'live'
                      ? tx('实机流式面试中…', 'Running live interview…')
                      : tx('▶ 开始实机流式面试', '▶ Start Live Interview')}
                  </button>
                  <button
                    class="btn btn-accent"
                    disabled={Boolean(busyAction.value) || pkEngines.value.length < 2}
                    onClick={() => runPK(false)}
                    title={tx(
                      '让下方勾选的所有引擎同时作答同一道题，并行横向对比',
                      'Run all selected engines on the same prompt in parallel for side-by-side comparison',
                    )}
                  >
                    {busyAction.value === 'pk'
                      ? tx(
                          `${pkEngines.value.length} 引擎并行作答中…`,
                          `Running ${pkEngines.value.length} engines in parallel…`,
                        )
                      : tx(
                          `⚔ 发起 ${pkEngines.value.length} 引擎同题群面 PK`,
                          `⚔ Start ${pkEngines.value.length}-Engine PK`,
                        )}
                  </button>
                </div>

                <div class="pk-multi-bar">
                  <span class="pk-multi-label">
                    {tx('多引擎群面对象（勾选 ≥ 2 个并行对比）：', 'PK Engines (select ≥ 2 to compare):')}
                  </span>
                  <div class="pk-chip-group">
                    {pkEngineOptions.value.map((opt) => {
                      const active = pkEngines.value.includes(opt.id);
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          class={`pk-engine-chip ${active ? 'active' : ''}`}
                          onClick={() => togglePkEngine(opt.id)}
                        >
                          <span class="pk-chip-check">{active ? '✓' : '+'}</span>
                          <span>{opt.label}</span>
                        </button>
                      );
                    })}
                    {pkEngineOptions.value.length >= 3 && (
                      <button
                        type="button"
                        class="btn btn-sm"
                        style="padding:2px 8px;font-size:11px;"
                        onClick={selectAllPkEngines}
                      >
                        {tx('全选全部引擎', 'Select All')}
                      </button>
                    )}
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
                  <span class="pill pill-checkpoint">{tx('主考官出题', 'Chief Case Gen')}</span>
                  <input
                    class="input"
                    style="flex:1;"
                    value={chiefTopic.value}
                    placeholder={tx(
                      '输入考察主题（如：十万行表格性能 / 多端并发脏数据恢复）',
                      'Topic to test (e.g., 100k-row table perf / concurrent conflict recovery)',
                    )}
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
                    {tx('生成大厂陷阱题', 'Generate Trap Case')}
                  </button>
                </div>
              </div>

              {/* Permanent Clickable + Multi-Selectable Attempt History + Synthesizer Trigger */}
              <div class="interview-card" style="padding:12px 14px;">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:8px;">
                  <span class="section-label" style="margin:0;">
                    {tx(
                      `永久面试记录（${cur.interviewHistory.length} 条，可多选用于融合孵化下一代）：`,
                      `Archived Attempts (${cur.interviewHistory.length}, multi-select to synthesize next-gen):`,
                    )}
                  </span>
                  <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                    {otherSpecialistsAttempts.value.length > 0 && (
                      <select
                        class="select"
                        style="width:220px;padding:4px 8px;font-size:11.5px;"
                        value={crossRefAttemptId.value}
                        onChange={(e) => (crossRefAttemptId.value = (e.target as HTMLSelectElement).value)}
                      >
                        <option value="">
                          {tx('可选：再融合其他专家的 1 条记录…', 'Optional: include 1 attempt from another role…')}
                        </option>
                        {otherSpecialistsAttempts.value.map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    )}
                    {checkedAttemptIds.value.length >= 2 && (
                      <button
                        class={`btn btn-sm ${compareMode.value ? 'btn-primary' : ''}`}
                        onClick={() => (compareMode.value = !compareMode.value)}
                      >
                        {compareMode.value
                          ? tx('切回单份详看', 'Single View')
                          : tx(
                              `横向对比已选 (${checkedAttemptIds.value.length})`,
                              `Compare Selected (${checkedAttemptIds.value.length})`,
                            )}
                      </button>
                    )}
                    <button
                      class="btn btn-sm btn-accent"
                      disabled={effectiveSynthIds.value.length === 0}
                      onClick={() => (synthOpen.value = true)}
                    >
                      {tx(
                        `✨ AI 总结优化 / 融合孵化下一代（已选 ${effectiveSynthIds.value.length}）`,
                        `✨ AI Synthesize / Evolve Next-Gen (${effectiveSynthIds.value.length} selected)`,
                      )}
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
                        onClick={() => {
                          activeAttemptId.value = h.id;
                          compareMode.value = false;
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onClick={(e) => toggleAttemptCheck(h.id, e)}
                        />
                        <span>{store.formatEngineLabel(h.engine)}</span>
                        <span class="tabular" style="color:var(--text-muted);">
                          {((h.durationMs || 0) / 1000).toFixed(1)}s
                        </span>
                        <span>
                          {h.score !== null ? tx(`${h.score}分`, `${h.score} pts`) : tx('待评', 'Unrated')}
                        </span>
                      </div>
                    );
                  })}
                  {cur.interviewHistory.length === 0 && (
                    <span style="font-size:12px;color:var(--text-muted);">
                      {tx('暂无历史记录，点击上方按钮开始面试', 'No attempts yet. Click Start Live Interview above to begin.')}
                    </span>
                  )}
                </div>
              </div>

              {compareMode.value && !isStreamingForThisSp.value && checkedAttemptIds.value.length >= 2 && (
                <div class="pk-compare-grid">
                  {cur.interviewHistory
                    .filter((h) => checkedAttemptIds.value.includes(h.id))
                    .map((h) => (
                      <div key={h.id} class={`interview-card pk-compare-col ${att?.id === h.id ? 'is-focused' : ''}`}>
                        <div class="pk-compare-head">
                          <div style="display:flex;align-items:center;gap:6px;min-width:0;">
                            <strong>{store.formatEngineLabel(h.engine)}</strong>
                            <span class="pill pill-soft tabular">{((h.durationMs || 0) / 1000).toFixed(1)}s</span>
                            {h.score !== null && (
                              <span class="pill pill-hired tabular">{tx(`${h.score}分`, `${h.score} pts`)}</span>
                            )}
                          </div>
                          <button
                            class="btn btn-sm"
                            onClick={() => {
                              activeAttemptId.value = h.id;
                              compareMode.value = false;
                            }}
                          >
                            {tx('选中裁决', 'Select for Verdict')}
                          </button>
                        </div>
                        <div class="pk-compare-body">
                          <MarkdownView
                            content={h.response || ''}
                            variant="answer"
                            emptyText={tx('（无输出）', '(No output)')}
                          />
                        </div>
                      </div>
                    ))}
                </div>
              )}

              {(!compareMode.value || isStreamingForThisSp.value) && (isStreamingForThisSp.value || att) && (
                <div class="interview-playback-grid">
                  <div class="interview-card">
                    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">
                      <strong>
                        {isStreamingForThisSp.value
                          ? tx('🧠 实时思考推理链（流式）', '🧠 Live Reasoning Stream')
                          : tx('🧠 思考推理过程（Thinking）', '🧠 Reasoning Process (Thinking)')}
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
                      emptyText={tx('（该次执行未返回独立思考块）', '(No separate thinking block returned)')}
                    />
                  </div>

                  <div class="interview-card">
                    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">
                      <strong>
                        {isStreamingForThisSp.value
                          ? tx('📝 实时正式回答（Markdown）', '📝 Live Answer Stream (Markdown)')
                          : tx('📝 专家正式回答（Answer）', '📝 Candidate Answer')}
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
                      emptyText={tx('（等待模型输出…）', '(Waiting for model output…)')}
                    />
                  </div>
                </div>
              )}

              {att && !isStreamingForThisSp.value && (
                <div class="interview-card">
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
                    <strong>{tx('首席面试官毒舌初评 & 老板最终拍板', 'Chief Interviewer Pre-Eval & Final Verdict')}</strong>
                    <div style="display:flex;gap:6px;">
                      <button
                        class="btn btn-sm"
                        disabled={Boolean(busyAction.value)}
                        onClick={() => chiefEvaluate(true)}
                      >
                        {tx('快速规则初评', 'Quick Rule Pre-Eval')}
                      </button>
                      <button
                        class="btn btn-sm btn-warning"
                        disabled={Boolean(busyAction.value)}
                        onClick={() => chiefEvaluate(false)}
                      >
                        {tx('⚖ 请主考官实机毒舌初评', '⚖ Run Chief Live Pre-Eval')}
                      </button>
                    </div>
                  </div>

                  {att.interviewerEval && (
                    <div class="chief-eval-box">
                      <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;">
                        <span class="pill pill-checkpoint tabular">
                          {tx(
                            `建议分：${att.interviewerEval.suggestedScore}/100`,
                            `Suggested: ${att.interviewerEval.suggestedScore}/100`,
                          )}
                        </span>
                        <span class="pill pill-soft">
                          {tx(
                            `建议：${att.interviewerEval.recommendation}（仅供参考，最终由你拍板）`,
                            `Rec: ${att.interviewerEval.recommendation} (advisory only; final call is yours)`,
                          )}
                        </span>
                      </div>
                      <p style="margin:0 0 6px;">{att.interviewerEval.summary}</p>
                      {att.interviewerEval.flaws.length > 0 && (
                        <div style="font-size:12px;color:var(--danger);">
                          {tx(
                            `硬伤：${att.interviewerEval.flaws.join('；')}`,
                            `Flaws: ${att.interviewerEval.flaws.join('; ')}`,
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  <div class="decision-bar">
                    <label class="field-mini" style="width:92px;">
                      <span>{tx('你的打分', 'Your Score')}</span>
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
                      <span>{tx('你的评审评语 / 淘汰短板说明', 'Review Notes / Rejection Gaps')}</span>
                      <input
                        class="input"
                        value={reviewerNotes.value}
                        placeholder={tx(
                          '如：缺少极端并发兜底与大厂具体数据指标对比',
                          'e.g., Missing extreme concurrency fallback & concrete benchmark metrics',
                        )}
                        onInput={(e) => (reviewerNotes.value = (e.target as HTMLInputElement).value)}
                      />
                    </label>
                    <label class="field-mini" style="width:130px;">
                      <span>{tx('淘汰升级后引擎', 'Engine After Upgrade')}</span>
                      <select
                        class="select"
                        value={switchEngineOnReject.value}
                        onChange={(e) =>
                          (switchEngineOnReject.value = (e.target as HTMLSelectElement).value as EngineType)
                        }
                      >
                        <option value="primary">
                          ★ {t('common.followPrimary')}
                          {store.primaryEngine.value ? ` (${store.primaryEngine.value.displayName})` : ''}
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
                      {tx('✅ 正式录用上岗', '✅ Hire Officially')}
                    </button>
                    <button
                      class="btn btn-warning"
                      disabled={Boolean(busyAction.value)}
                      onClick={() => submitDecision('probation')}
                    >
                      {tx('🟡 设为试用期观察', '🟡 Set Probation')}
                    </button>
                    <button
                      class="btn btn-danger"
                      disabled={Boolean(busyAction.value)}
                      onClick={() => submitDecision('reject_and_upgrade')}
                      title={tx(
                        '分析本次失分点并提炼优质准则，重写更精炼的系统提示词（不堆砌版本号废话）',
                        'Analyze gaps, distill best practices, and rewrite a sharper system prompt',
                      )}
                    >
                      {busyAction.value === 'reject_and_upgrade'
                        ? tx('✨ AI 正在提炼优质准则升级…', '✨ Distilling guidelines & upgrading…')
                        : tx('✨ 未通过 · 提炼优质内容升级', '✨ Reject & Upgrade Prompt')}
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
            <div class="empty-center">{tx('请先在专家角色库创建专家', 'Create a role in the Roles tab first')}</div>
          )}
        </div>
      );
    };
  },
});
