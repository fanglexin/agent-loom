import { computed, defineComponent, reactive, ref } from 'vue';
import type { HardGateViolation, LessonRecord } from '../../shared/types';
import { memoryApi } from '../api/memoryApi';
import { DirectoryPicker } from '../components/common/DirectoryPicker';
import { useCorrectionFlow } from '../composables/useCorrectionFlow';
import { useGuildStore } from '../composables/useGuildStore';
import { t, tx } from '../i18n';

type LearningSubTab = 'inbox' | 'drafts' | 'active' | 'gates' | 'archived';

export const LearningView = defineComponent({
  name: 'LearningView',
  setup() {
    const store = useGuildStore();
    const flow = useCorrectionFlow();

    const subTab = ref<LearningSubTab>('inbox');
    const searchQuery = ref('');
    const searchResults = ref<LessonRecord[] | null>(null);
    const scanRepoPath = ref('');
    const scanResult = ref<{
      scannedFiles: number;
      rulesExecuted: number;
      passed: boolean;
      violations: HardGateViolation[];
    } | null>(null);
    const scanning = ref(false);

    const promoteTargetId = ref('');
    const promoteForm = reactive({
      fileGlob: '**/*.{ts,tsx,js,css,html}',
      kind: 'forbid_regex' as 'forbid_regex' | 'require_regex',
      pattern: '',
      severity: 'high' as 'blocking' | 'high',
    });

    const spName = (id: string) => {
      const sp = store.specialists.value.find((s) => s.id === id);
      return sp?.personaName || sp?.name || id;
    };

    const pendingCorrections = computed(() =>
      store.corrections.value.filter((c) => c.status === 'pending'),
    );
    const draftLessons = computed(() => store.lessons.value.filter((l) => l.tier === 'draft'));
    const activeLessons = computed(() =>
      (searchResults.value || store.lessons.value).filter(
        (l) => l.tier === 'soft' || l.tier === 'promoted_hard_gate',
      ),
    );
    const archivedLessons = computed(() =>
      store.lessons.value.filter((l) => l.tier === 'archived'),
    );

    async function runFtsSearch() {
      const q = searchQuery.value.trim();
      if (!q) {
        searchResults.value = null;
        return;
      }
      searchResults.value = await memoryApi.listLessons({ q });
    }

    async function activateDraft(lesson: LessonRecord) {
      await memoryApi.setLessonTier(lesson.id, 'soft');
      await Promise.all([store.refreshMemory(), store.refreshStorage()]);
      store.showToast(
        tx(
          `💉 已确认并注入专家「${spName(lesson.specialistId)}」的 L1 记忆（${lesson.id}）`,
          `💉 Activated and injected into "${spName(lesson.specialistId)}" L1 memory (${lesson.id})`,
        ),
      );
    }

    async function changeTier(lesson: LessonRecord, tier: 'draft' | 'soft' | 'archived') {
      await memoryApi.setLessonTier(lesson.id, tier);
      await Promise.all([store.refreshMemory(), store.refreshStorage()]);
      store.showToast(
        tier === 'archived'
          ? tx(`已归档 ${lesson.id}`, `Archived ${lesson.id}`)
          : tier === 'draft'
            ? tx(`已降级为草案 ${lesson.id}（停止注入 Prompt）`, `Demoted ${lesson.id} to draft (stopped prompt injection)`)
            : tx(`已重新激活 ${lesson.id}`, `Reactivated ${lesson.id}`),
      );
    }

    async function submitPromote(lessonId: string) {
      if (!promoteForm.pattern.trim()) {
        store.showToast(tx('请输入正则表达式 pattern', 'Please enter a regex pattern'));
        return;
      }
      try {
        await memoryApi.promoteLesson(lessonId, {
          fileGlob: promoteForm.fileGlob,
          kind: promoteForm.kind,
          pattern: promoteForm.pattern.trim(),
          severity: promoteForm.severity,
        });
        promoteTargetId.value = '';
        promoteForm.pattern = '';
        await Promise.all([store.refreshMemory(), store.refreshStorage()]);
        store.showToast(
          tx(`🛡️ 已将 ${lessonId} 晋升为 L3 确定性硬门禁`, `🛡️ Promoted ${lessonId} to L3 deterministic hard gate`),
        );
      } catch (err) {
        store.showToast(tx(`晋升失败：${(err as Error).message}`, `Promotion failed: ${(err as Error).message}`));
      }
    }

    async function runHardGateScan() {
      if (!scanRepoPath.value.trim()) {
        store.showToast(tx('请先选择要扫描的代码仓库目录', 'Please select a repository directory to scan first'));
        return;
      }
      scanning.value = true;
      try {
        scanResult.value = await memoryApi.scanHardGates(scanRepoPath.value.trim());
        await store.refreshMemory();
      } catch (err) {
        store.showToast(tx(`扫描失败：${(err as Error).message}`, `Scan failed: ${(err as Error).message}`));
      } finally {
        scanning.value = false;
      }
    }

    return () => (
      <div class="learning-page">
        <div class="page-header-bar">
          <div>
            <h2 class="page-h2">{tx('经验进化（三段式受控演进）', 'Evolution (3-Stage Controlled Learning)')}</h2>
            <p class="page-sub">
              {tx(
                '所有纠偏严格遵守「先提醒总结优化 → 存入待决定草案（绝不私自注入）→ 由你显式决定是否注入 L1 或晋升 L3 硬门禁」',
                'All corrections follow: Summarize feedback → Save as uninjected draft → Explicitly approve for L1 memory or promote to an L3 hard gate.',
              )}
            </p>
          </div>
          <div style="display:flex;gap:8px;align-items:center;">
            <input
              class="input"
              style="width:240px;"
              value={searchQuery.value}
              placeholder={tx('SQLite FTS5 全文检索经验…', 'Full-text search lessons (SQLite FTS5)…')}
              onInput={(e) => {
                searchQuery.value = (e.target as HTMLInputElement).value;
                if (!searchQuery.value.trim()) searchResults.value = null;
              }}
              onKeydown={(e) => {
                if (e.key === 'Enter') void runFtsSearch();
              }}
            />
            <button class="btn btn-sm" onClick={runFtsSearch}>
              {t('common.search')}
            </button>
          </div>
        </div>

        <div class="subtab-strip">
          <button
            class={`subtab-btn ${subTab.value === 'inbox' ? 'active' : ''}`}
            onClick={() => (subTab.value = 'inbox')}
          >
            {tx('📥 待整理纠错', '📥 Pending Feedback')}{' '}
            <span class="nav-badge tabular">{pendingCorrections.value.length}</span>
          </button>
          <button
            class={`subtab-btn ${subTab.value === 'drafts' ? 'active' : ''}`}
            onClick={() => (subTab.value = 'drafts')}
          >
            {tx('📝 待决定草案（未注入）', '📝 Drafts (Uninjected)')}{' '}
            <span class="nav-badge tabular">{draftLessons.value.length}</span>
          </button>
          <button
            class={`subtab-btn ${subTab.value === 'active' ? 'active' : ''}`}
            onClick={() => (subTab.value = 'active')}
          >
            {tx('💉 已激活 L1/L2 记忆', '💉 Active L1/L2 Memory')}{' '}
            <span class="nav-badge tabular">{activeLessons.value.length}</span>
          </button>
          <button
            class={`subtab-btn ${subTab.value === 'gates' ? 'active' : ''}`}
            onClick={() => (subTab.value = 'gates')}
          >
            {tx('🛡️ L3 确定性硬门禁', '🛡️ L3 Hard Gates')}{' '}
            <span class="nav-badge tabular">{store.hardGates.value.length}</span>
          </button>
          <button
            class={`subtab-btn ${subTab.value === 'archived' ? 'active' : ''}`}
            onClick={() => (subTab.value = 'archived')}
          >
            {tx('📦 已归档', '📦 Archived')}{' '}
            <span class="nav-badge tabular">{archivedLessons.value.length}</span>
          </button>
        </div>

        {/* SubTab 1: Pending Human Corrections */}
        {subTab.value === 'inbox' && (
          <div class="lesson-list">
            {pendingCorrections.value.length === 0 ? (
              <div class="empty-card">
                {tx(
                  '当前没有待整理的纠错记录。当你在流程把关打回重做、节点快速纠错或面试淘汰时，纠偏会自动汇集到这里，等待你决定是否总结。',
                  'No pending corrections. Feedback from rejected workflow approvals, quick node corrections, or interview rejections will gather here for review.',
                )}
              </div>
            ) : (
              pendingCorrections.value.map((cor) => (
                <article key={cor.id} class="lesson-card">
                  <div class="lesson-card-head">
                    <div style="display:flex;align-items:center;gap:8px;">
                      <span class="pill pill-checkpoint">{tx('待总结', 'Pending')}</span>
                      <strong>{spName(cor.specialistId)}</strong>
                      <span class="engine-tag">{cor.source}</span>
                      <span style="font-size:11.5px;color:var(--text-muted);">{cor.createdAt.slice(0, 16)}</span>
                    </div>
                    <div style="display:flex;gap:6px;">
                      <button
                        class="btn btn-sm btn-primary"
                        onClick={() => flow.openRefineForCorrection(cor)}
                      >
                        {tx('✨ 总结优化', '✨ Refine')}
                      </button>
                      <button
                        class="btn btn-sm"
                        onClick={() => flow.dismissCorrection(cor)}
                      >
                        {tx('忽略', 'Dismiss')}
                      </button>
                    </div>
                  </div>
                  <p style="margin:8px 0 0;font-size:13px;">{cor.rawFeedback}</p>
                  {cor.contextExcerpt && (
                    <div style="margin-top:6px;font-size:11.5px;color:var(--text-muted);">
                      {tx('上下文：', 'Context: ')}
                      {cor.contextExcerpt}
                    </div>
                  )}
                </article>
              ))
            )}
          </div>
        )}

        {/* SubTab 2: Drafts (NOT injected yet!) */}
        {subTab.value === 'drafts' && (
          <div class="lesson-list">
            {draftLessons.value.length === 0 ? (
              <div class="empty-card">
                {tx(
                  '暂无待决定草案。在纠偏总结时选择「仅存草案」即可先沉淀观察，完全不会污染专家 Prompt。',
                  'No draft lessons yet. Choose "Save as Draft" when refining feedback to stage lessons without polluting role prompts.',
                )}
              </div>
            ) : (
              draftLessons.value.map((l) => (
                <article key={l.id} class="lesson-card is-draft">
                  <div class="lesson-card-head">
                    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                      <span class="pill pill-probation">{tx('草案 · 暂未注入', 'Draft · Uninjected')}</span>
                      <strong>{l.id} {l.title}</strong>
                      <span class="engine-tag">{spName(l.specialistId)}</span>
                    </div>
                    <div style="display:flex;gap:6px;">
                      <button class="btn btn-sm btn-primary" onClick={() => activateDraft(l)}>
                        {tx('💉 确认注入专家 (L1)', '💉 Inject to Role (L1)')}
                      </button>
                      <button
                        class="btn btn-sm btn-accent"
                        onClick={() => (promoteTargetId.value = promoteTargetId.value === l.id ? '' : l.id)}
                      >
                        {tx('🛡️ 晋升 L3', '🛡️ Promote to L3')}
                      </button>
                      <button class="btn btn-sm" onClick={() => changeTier(l, 'archived')}>
                        {tx('归档', 'Archive')}
                      </button>
                    </div>
                  </div>
                  <div class="lesson-fields">
                    <div><span>{tx('触发：', 'Trigger: ')}</span>{l.trigger}</div>
                    <div><span>{tx('规则：', 'Rule: ')}</span>{l.rule}</div>
                    <div><span>{tx('边界：', 'Boundary: ')}</span>{l.boundary}</div>
                    <div><span>{tx('实证：', 'Evidence: ')}</span>{l.evidence}</div>
                  </div>
                  {promoteTargetId.value === l.id && (
                    <div class="promote-inline-box">
                      <input
                        class="input"
                        value={promoteForm.fileGlob}
                        placeholder={tx('Glob，如 **/*.{ts,tsx,css}', 'Glob, e.g. **/*.{ts,tsx,css}')}
                        onInput={(e) => (promoteForm.fileGlob = (e.target as HTMLInputElement).value)}
                      />
                      <select
                        class="select"
                        value={promoteForm.kind}
                        onChange={(e) => (promoteForm.kind = (e.target as HTMLSelectElement).value as any)}
                      >
                        <option value="forbid_regex">forbid_regex</option>
                        <option value="require_regex">require_regex</option>
                      </select>
                      <input
                        class="input"
                        value={promoteForm.pattern}
                        placeholder={tx('正则表达式 Pattern', 'Regex Pattern')}
                        onInput={(e) => (promoteForm.pattern = (e.target as HTMLInputElement).value)}
                      />
                      <button class="btn btn-sm btn-primary" onClick={() => submitPromote(l.id)}>
                        {tx('确认晋升', 'Confirm Promote')}
                      </button>
                    </div>
                  )}
                </article>
              ))
            )}
          </div>
        )}

        {/* SubTab 3: Active L1/L2 Lessons */}
        {subTab.value === 'active' && (
          <div class="lesson-list">
            {activeLessons.value.map((l) => (
              <article key={l.id} class="lesson-card">
                <div class="lesson-card-head">
                  <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                    <span class={`pill ${l.tier === 'promoted_hard_gate' ? 'pill-hard' : 'pill-hired'}`}>
                      {l.tier === 'promoted_hard_gate'
                        ? tx(`L3 硬门禁 ${l.hardGateId || ''}`, `L3 Hard Gate ${l.hardGateId || ''}`)
                        : tx('L1 已注入生效', 'L1 Active')}
                    </span>
                    <strong>{l.id} {l.title}</strong>
                    <span class="engine-tag">{spName(l.specialistId)}</span>
                    <span class="pill pill-soft tabular">
                      {tx(
                        `复发×${l.reinforcements} · 拦截×${l.preventedCount}`,
                        `Reinforced ×${l.reinforcements} · Prevented ×${l.preventedCount}`,
                      )}
                    </span>
                  </div>
                  <div style="display:flex;gap:6px;">
                    {l.tier === 'soft' && (
                      <button
                        class="btn btn-sm btn-accent"
                        onClick={() => (promoteTargetId.value = promoteTargetId.value === l.id ? '' : l.id)}
                      >
                        {tx('🛡️ 晋升 L3', '🛡️ Promote to L3')}
                      </button>
                    )}
                    <button class="btn btn-sm" onClick={() => changeTier(l, 'draft')}>
                      {tx('撤回为草案', 'Demote to Draft')}
                    </button>
                    <button class="btn btn-sm" onClick={() => changeTier(l, 'archived')}>
                      {tx('归档', 'Archive')}
                    </button>
                  </div>
                </div>
                <div class="lesson-fields">
                  <div><span>{tx('触发：', 'Trigger: ')}</span>{l.trigger}</div>
                  <div><span>{tx('规则：', 'Rule: ')}</span>{l.rule}</div>
                  <div><span>{tx('边界：', 'Boundary: ')}</span>{l.boundary}</div>
                  <div><span>{tx('实证：', 'Evidence: ')}</span>{l.evidence}</div>
                </div>
                {promoteTargetId.value === l.id && (
                  <div class="promote-inline-box">
                    <input
                      class="input"
                      value={promoteForm.fileGlob}
                      onInput={(e) => (promoteForm.fileGlob = (e.target as HTMLInputElement).value)}
                    />
                    <select
                      class="select"
                      value={promoteForm.kind}
                      onChange={(e) => (promoteForm.kind = (e.target as HTMLSelectElement).value as any)}
                    >
                      <option value="forbid_regex">forbid_regex</option>
                      <option value="require_regex">require_regex</option>
                    </select>
                    <input
                      class="input"
                      value={promoteForm.pattern}
                      placeholder={tx('正则表达式 Pattern', 'Regex Pattern')}
                      onInput={(e) => (promoteForm.pattern = (e.target as HTMLInputElement).value)}
                    />
                    <button class="btn btn-sm btn-primary" onClick={() => submitPromote(l.id)}>
                      {tx('确认晋升', 'Confirm Promote')}
                    </button>
                  </div>
                )}
              </article>
            ))}
          </div>
        )}

        {/* SubTab 4: L3 Deterministic Hard Gates + Live Repo Scanner */}
        {subTab.value === 'gates' && (
          <div style="display:flex;flex-direction:column;gap:12px;">
            <div class="lesson-card" style="display:flex;gap:10px;align-items:flex-start;flex-wrap:wrap;">
              <div style="flex:1;min-width:260px;">
                <DirectoryPicker
                  modelValue={scanRepoPath.value}
                  placeholder={tx('选择要执行 L3 硬门禁实扫的目标代码仓库', 'Select target repository for L3 hard-gate scan')}
                  onUpdate:modelValue={(v) => (scanRepoPath.value = v)}
                />
              </div>
              <button class="btn btn-primary" disabled={scanning.value} onClick={runHardGateScan}>
                {scanning.value
                  ? tx('扫描中…', 'Scanning…')
                  : tx('🔍 立即执行 L3 确定性实扫', '🔍 Run L3 Deterministic Scan')}
              </button>
            </div>

            {scanResult.value && (
              <div class={`lesson-card ${scanResult.value.passed ? '' : 'is-draft'}`}>
                <div style="display:flex;gap:10px;align-items:center;">
                  <span class={`pill ${scanResult.value.passed ? 'pill-hired' : 'pill-rejected'}`}>
                    {scanResult.value.passed
                      ? tx('✅ 全部硬门禁通过', '✅ All hard gates passed')
                      : tx(
                          `❌ 发现 ${scanResult.value.violations.length} 处违规`,
                          `❌ ${scanResult.value.violations.length} violation(s) found`,
                        )}
                  </span>
                  <span class="tabular" style="font-size:12px;color:var(--text-secondary);">
                    {tx(
                      `扫描 ${scanResult.value.scannedFiles} 个文件 · 执行 ${scanResult.value.rulesExecuted} 条规则`,
                      `Scanned ${scanResult.value.scannedFiles} files · Executed ${scanResult.value.rulesExecuted} rules`,
                    )}
                  </span>
                </div>
                {scanResult.value.violations.length > 0 && (
                  <ul style="margin:8px 0 0;padding-left:18px;font-size:12px;">
                    {scanResult.value.violations.slice(0, 20).map((v, i) => (
                      <li key={i}>
                        <code>{v.file}:{v.line}</code> [{v.ruleId}] {v.message}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            <div class="lesson-list">
              {store.hardGates.value.map((g) => (
                <article key={g.id} class="lesson-card">
                  <div class="lesson-card-head">
                    <div style="display:flex;align-items:center;gap:8px;">
                      <span class="pill pill-hard">{g.id}</span>
                      <strong>{g.name}</strong>
                      <span class="engine-tag">{g.kind}</span>
                      <span class="pill pill-soft tabular">
                        {tx(`累计拦截 ${g.hitCount} 次`, `${g.hitCount} hit(s)`)}
                      </span>
                    </div>
                  </div>
                  <div class="lesson-fields">
                    <div><span>{tx('规则说明：', 'Description: ')}</span>{g.description}</div>
                    <div><span>{tx('范围 Glob：', 'File Glob: ')}</span><code>{g.fileGlob}</code></div>
                    <div><span>{tx('正则 Pattern：', 'Regex Pattern: ')}</span><code>{g.pattern}</code></div>
                  </div>
                </article>
              ))}
            </div>
          </div>
        )}

        {/* SubTab 5: Archived */}
        {subTab.value === 'archived' && (
          <div class="lesson-list">
            {archivedLessons.value.length === 0 ? (
              <div class="empty-card">{tx('暂无已归档经验', 'No archived lessons')}</div>
            ) : (
              archivedLessons.value.map((l) => (
                <article key={l.id} class="lesson-card">
                  <div class="lesson-card-head">
                    <strong>{l.id} {l.title}</strong>
                    <button class="btn btn-sm" onClick={() => changeTier(l, 'soft')}>
                      {tx('重新激活', 'Reactivate')}
                    </button>
                  </div>
                  <div class="lesson-fields">
                    <div><span>{tx('规则：', 'Rule: ')}</span>{l.rule}</div>
                  </div>
                </article>
              ))
            )}
          </div>
        )}
      </div>
    );
  },
});
