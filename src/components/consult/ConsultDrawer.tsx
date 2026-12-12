import { computed, defineComponent, ref, watch } from 'vue';
import type { ConsultSession, SandboxMode } from '../../../shared/types';
import { consultApi } from '../../api/consultApi';
import { memoryApi } from '../../api/memoryApi';
import { useGuildStore } from '../../composables/useGuildStore';
import { t, tx } from '../../i18n';
import { AgentLoadingBanner, useAgentTaskTimer } from '../common/AgentLoadingBanner';
import { DirectoryPicker } from '../common/DirectoryPicker';
import { MarkdownView } from '../common/MarkdownView';
import { ResourceRequestCard } from '../common/ResourceRequestCard';

export const ConsultDrawer = defineComponent({
  name: 'ConsultDrawer',
  setup() {
    const store = useGuildStore();
    const wideMode = ref(false);
    const sessions = ref<ConsultSession[]>([]);
    const activeSession = ref<ConsultSession | null>(null);
    const question = ref('');
    const targetRepo = ref('');
    const sandbox = ref<SandboxMode>('read-only');
    const sending = ref(false);
    const consultTimer = useAgentTaskTimer();

    const activeSp = computed(() =>
      store.specialists.value.find((s) => s.id === store.consultSpecialistId.value) || null,
    );

    async function loadSessionsForSpecialist(spId: string) {
      if (!spId) return;
      const spDefaultDir = store.specialists.value.find((s) => s.id === spId)?.defaultWorkingDir || '';
      const list = await consultApi.listSessions(spId);
      sessions.value = list;
      if (list.length > 0) {
        activeSession.value = await consultApi.getSession(list[0].id);
        targetRepo.value =
          store.consultInitialRepo.value || activeSession.value.targetRepo || spDefaultDir;
        sandbox.value = activeSession.value.sandbox;
      } else {
        activeSession.value = null;
        targetRepo.value = store.consultInitialRepo.value || spDefaultDir;
      }
    }

    watch(
      () => [store.consultDrawerOpen.value, store.consultSpecialistId.value] as const,
      ([open, spId]) => {
        if (!open || !spId) return;
        targetRepo.value = store.consultInitialRepo.value || '';
        void loadSessionsForSpecialist(spId);
      },
      { immediate: true },
    );

    async function startNewSession() {
      if (!store.consultSpecialistId.value) return;
      const created = await consultApi.createSession({
        specialistId: store.consultSpecialistId.value,
        targetRepo: targetRepo.value.trim() || undefined,
        sandbox: sandbox.value,
      });
      sessions.value = [created, ...sessions.value];
      activeSession.value = created;
    }

    async function openSession(id: string) {
      activeSession.value = await consultApi.getSession(id);
      targetRepo.value = activeSession.value.targetRepo || '';
      sandbox.value = activeSession.value.sandbox;
    }

    async function sendQuestion() {
      const text = question.value.trim();
      if (!text || !store.consultSpecialistId.value) return;
      sending.value = true;
      try {
        let sess = activeSession.value;
        if (!sess || sess.specialistId !== store.consultSpecialistId.value) {
          sess = await consultApi.createSession({
            specialistId: store.consultSpecialistId.value,
            title: text.slice(0, 32),
            targetRepo: targetRepo.value.trim() || undefined,
            sandbox: sandbox.value,
          });
          sessions.value = [sess, ...sessions.value];
        } else if ((sess.targetRepo || '') !== targetRepo.value.trim() || sess.sandbox !== sandbox.value) {
          await consultApi.updateSession(sess.id, {
            targetRepo: targetRepo.value.trim(),
            sandbox: sandbox.value,
          });
        }

        question.value = '';
        const res = await consultTimer.run(
          t('consult.askLabel', {
            name: activeSp.value?.personaName || activeSp.value?.name || tx('专家', 'Specialist'),
          }),
          () => consultApi.sendMessage(sess!.id, text, false),
        );
        activeSession.value = res.session;
        sessions.value = await consultApi.listSessions(store.consultSpecialistId.value);
        await store.refreshArtifactCounts();
      } catch (err) {
        store.showToast(t('consult.askFailed', { msg: (err as Error).message }));
      } finally {
        sending.value = false;
      }
    }

    async function handleResourceSupply(payload: {
      resourceResponse?: Record<string, unknown>;
      useDefaultAssumptions?: boolean;
      note?: string;
    }) {
      if (!activeSession.value) return;
      sending.value = true;
      try {
        const res = await consultApi.submitResources(activeSession.value.id, {
          ...payload,
          dryRun: false,
        });
        activeSession.value = res.session;
        await store.refreshArtifactCounts();
      } catch (err) {
        store.showToast(t('consult.submitFailed', { msg: (err as Error).message }));
      } finally {
        sending.value = false;
      }
    }

    async function quickCorrectMessage(msgId: string, content: string) {
      const fb = window.prompt(t('consult.correctPrompt'));
      if (!fb || fb.trim().length < 4 || !activeSession.value) return;
      await memoryApi.createCorrection({
        specialistId: activeSession.value.specialistId,
        source: 'consult_feedback',
        sourceRefId: `${activeSession.value.id}/${msgId}`,
        rawFeedback: fb.trim(),
        contextExcerpt: content.slice(0, 220),
      });
      await store.refreshMemory();
    }

    return () => {
      if (!store.consultDrawerOpen.value) return null;
      const sp = activeSp.value;
      const sess = activeSession.value;
      const messages = sess?.messages || [];
      const isStreamingHere =
        store.consultLiveStream.active && sess && store.consultLiveStream.sessionId === sess.id;

      return (
        <div
          class="drawer-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) store.consultDrawerOpen.value = false;
          }}
        >
          <aside class={`drawer-panel consult-drawer ${wideMode.value ? 'is-fullwidth' : ''}`}>
            <div class="drawer-header">
              <div style="display:flex;align-items:center;gap:10px;min-width:0;flex:1;">
                <div class="persona-avatar sm" style={{ background: sp?.color || '#334155' }}>
                  {(sp?.personaName || sp?.name || tx('专', 'A')).slice(0, 1)}
                </div>
                <div style="min-width:0;flex:1;">
                  <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                    <span class="drawer-title">{t('consult.title')}</span>
                    <select
                      class="select"
                      style="width:210px;padding:4px 8px;"
                      value={store.consultSpecialistId.value}
                      onChange={(e) =>
                        (store.consultSpecialistId.value = (e.target as HTMLSelectElement).value)
                      }
                    >
                      {store.specialists.value.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.personaName || s.name} ({s.engineConfigured === false ? t('common.unconfiguredEngine') : store.formatEngineLabel(s.engine)})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div class="drawer-sub">
                    {t('consult.subtitle')}
                  </div>
                </div>
              </div>
              <div style="display:flex;gap:6px;flex-shrink:0;">
                <button class="btn btn-sm" onClick={startNewSession}>
                  {t('consult.newChat')}
                </button>
                <button class="btn btn-sm" onClick={() => (wideMode.value = !wideMode.value)}>
                  {wideMode.value ? t('common.narrowWidth') : t('common.fullWidth')}
                </button>
                <button class="btn btn-sm" onClick={() => (store.consultDrawerOpen.value = false)}>
                  {t('common.close')}
                </button>
              </div>
            </div>

            {/* Context Bar: Session switcher + Target Repo + Sandbox */}
            <div class="consult-context-bar">
              <select
                class="select"
                style="max-width:190px;padding:4px 8px;font-size:11.5px;"
                value={sess?.id || ''}
                onChange={(e) => {
                  const id = (e.target as HTMLSelectElement).value;
                  if (id) void openSession(id);
                }}
              >
                <option value="">
                  {sessions.value.length ? t('consult.switchSession') : t('consult.firstSession')}
                </option>
                {sessions.value.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.title}
                  </option>
                ))}
              </select>
              <div style="flex:1;min-width:200px;">
                <DirectoryPicker
                  modelValue={targetRepo.value}
                  placeholder={t('consult.workspacePlaceholder')}
                  compact
                  onUpdate:modelValue={(v) => (targetRepo.value = v)}
                />
              </div>
              <select
                class="select"
                style="width:128px;padding:4px 8px;font-size:11.5px;"
                value={sp?.engine === 'codex' || sp?.engine === 'ocr' ? 'read-only' : sandbox.value}
                disabled={sp?.engine === 'codex' || sp?.engine === 'ocr'}
                onChange={(e) => (sandbox.value = (e.target as HTMLSelectElement).value as SandboxMode)}
              >
                <option value="read-only">{t('consult.readOnlyMode')}</option>
                <option value="workspace-write">{t('consult.writeMode')}</option>
              </select>
            </div>

            {/* Messages Thread */}
            <div class="consult-messages">
              {messages.length === 0 && !isStreamingHere ? (
                <div class="empty-card" style="margin:12px 0;">
                  <strong style="display:block;margin-bottom:6px;">
                    {t('consult.emptyTitle', { name: sp?.personaName || sp?.name || '' })}
                  </strong>
                  <div style="font-size:12px;">
                    {sp?.outputContract?.userGoal || t('consult.emptyFallback')}
                  </div>
                </div>
              ) : (
                messages.map((m) => (
                  <div key={m.id} class={`consult-msg role-${m.role}`}>
                    <div class="consult-msg-meta">
                      <strong>
                        {m.role === 'user'
                          ? t('consult.roleUser')
                          : m.role === 'resource_submission'
                            ? t('consult.roleResource')
                            : `🤖 ${sp?.personaName || sp?.name}`}
                      </strong>
                      <span class="tabular" style="color:var(--text-muted);font-size:11px;">
                        {m.createdAt.slice(11, 19)}
                        {m.durationMs ? ` · ${(m.durationMs / 1000).toFixed(1)}s` : ''}
                        {m.artifactId ? tx(' · 已留档产物', ' · Archived') : ''}
                      </span>
                    </div>

                    {m.role === 'assistant' ? (
                      <>
                        {m.thinking && (
                          <details class="consult-thinking-details">
                            <summary>{tx('查看思考推理过程', 'View reasoning trace')}</summary>
                            <MarkdownView content={m.thinking} variant="thinking" />
                          </details>
                        )}
                        <MarkdownView content={m.content} variant="answer" />
                        {m.resourceRequest && (
                          <div style="margin-top:8px;">
                            <ResourceRequestCard
                              request={m.resourceRequest}
                              busy={sending.value}
                              onSubmit={(p) => handleResourceSupply(p)}
                              onAssume={(p) =>
                                handleResourceSupply({ useDefaultAssumptions: true, note: p.note })
                              }
                            />
                          </div>
                        )}
                        {m.handoff && (
                          <details class="consult-thinking-details" style="margin-top:6px;">
                            <summary>
                              {tx('🤝 查看给下一位专家的交接包（Handoff）', '🤝 View handoff package for next role')}
                            </summary>
                            <MarkdownView content={m.handoff} variant="compact" />
                          </details>
                        )}
                        <div class="consult-msg-actions">
                          <button
                            class="btn btn-sm"
                            onClick={() => quickCorrectMessage(m.id, m.content)}
                          >
                            {tx('💬 纠偏总结', '💬 Feedback')}
                          </button>
                          <button
                            class="btn btn-sm"
                            onClick={() =>
                              store.launchRequirementInWorkflow(
                                tx(
                                  `基于与「${sp?.personaName || sp?.name}」的讨论结论继续落地：\n\n${m.handoff || m.content.slice(0, 1200)}`,
                                  `Continue implementing based on discussion with "${sp?.personaName || sp?.name}":\n\n${m.handoff || m.content.slice(0, 1200)}`,
                                ),
                              )
                            }
                          >
                            {tx('🚀 带此结论去跑流程', '🚀 Run Workflow with This')}
                          </button>
                        </div>
                      </>
                    ) : (
                      <div style="white-space:pre-wrap;font-size:13px;">{m.content}</div>
                    )}
                  </div>
                ))
              )}

              {isStreamingHere && (
                <div class="consult-msg role-assistant">
                  <div class="consult-msg-meta">
                    <strong>
                      🤖 {sp?.personaName || sp?.name}
                      {tx('（实时输出中…）', ' (Streaming…)')}
                    </strong>
                    <span class="pill pill-checkpoint tabular">
                      ⏱ {(consultTimer.elapsedMs.value / 1000).toFixed(1)}s
                    </span>
                  </div>
                  {store.consultLiveStream.traceEvents.length > 0 && (
                    <div class="live-trace-chips" style="margin-bottom:6px;">
                      {store.consultLiveStream.traceEvents.slice(-5).map((evt, idx) => (
                        <span key={idx} class="live-trace-chip tabular" title={evt.detail || ''}>
                          {(evt.elapsedMs / 1000).toFixed(1)}s · {evt.summary}
                        </span>
                      ))}
                    </div>
                  )}
                  {store.consultLiveStream.thinking && (
                    <MarkdownView
                      content={store.consultLiveStream.thinking}
                      streaming
                      variant="thinking"
                    />
                  )}
                  <MarkdownView
                    content={store.consultLiveStream.response}
                    streaming
                    variant="answer"
                    emptyText={tx('正在等待引擎思考与首字返回…', 'Waiting for engine response…')}
                  />
                </div>
              )}

              {(consultTimer.active.value || consultTimer.lastRecord.value) && !isStreamingHere && (
                <div style="margin-top:8px;">
                  <AgentLoadingBanner
                    active={consultTimer.active.value}
                    label={consultTimer.activeLabel.value}
                    elapsedMs={consultTimer.elapsedMs.value}
                    lastRecord={consultTimer.lastRecord.value}
                    history={consultTimer.history.value}
                    cancellable={false}
                    variant="inline"
                    compact
                  />
                </div>
              )}
            </div>

            {/* Composer Footer */}
            <div class="drawer-footer">
              <div style="display:flex;gap:8px;align-items:flex-end;">
                <textarea
                  class="textarea"
                  rows={2}
                  style="flex:1;min-height:54px;"
                  value={question.value}
                  placeholder={tx(
                    '直接输入你的问题或粘贴报错/代码片段（Ctrl + Enter 发送）',
                    'Type your question or paste errors/code snippets (Ctrl + Enter to send)',
                  )}
                  onInput={(e) => (question.value = (e.target as HTMLTextAreaElement).value)}
                  onKeydown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') void sendQuestion();
                  }}
                />
                <button
                  class="btn btn-primary"
                  style="height:40px;"
                  disabled={sending.value || !question.value.trim()}
                  onClick={sendQuestion}
                >
                  {sending.value ? tx('回答中…', 'Replying…') : tx('发送提问', 'Send')}
                </button>
              </div>
            </div>
          </aside>
        </div>
      );
    };
  },
});
