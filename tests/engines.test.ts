import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import type { DagWorkflow } from '../shared/types.js';
import {
  decideSpecialistInterview,
  evaluateAttemptWithChief,
  generateInterviewCaseWithChief,
  runHeadToHeadPK,
  runSpecialistInterview,
} from '../server/domains/interviewService.js';
import {
  buildDraftFromCorrection,
  enqueueCorrection,
  promoteLessonToHardGate,
  recordLesson,
  refineCorrectionToLesson,
  retrieveTopLessons,
  scanRepoWithHardGates,
  setLessonTier,
} from '../server/domains/learningService.js';
import { discoverInstalledSkills, loadBoundSkillsPromptBlock } from '../server/domains/skillsCatalog.js';
import {
  cloneSpecialistVariant,
  directHireSpecialist,
  recruitNewSpecialist,
  removeSpecialistRole,
  updateSpecialistProfile,
} from '../server/domains/specialistService.js';
import {
  computeTopologicalWaves,
  executeDagWorkflow,
  resolveRunCheckpoint,
  startDagWorkflow,
} from '../server/domains/workflowService.js';
import { EngineRegistry } from '../server/engines/registry.js';
import { splitThinkingAndAnswer } from '../server/engines/thinkingParser.js';
import type { IEngineAdapter } from '../server/engines/types.js';
import { ArchiveVault } from '../server/storage/archiveVault.js';
import {
  CHIEF_INTERVIEWER_SYSTEM_PROMPT,
  isLegacyChiefInterviewerPrompt,
} from '../server/storage/builtinPrompts.js';
import { migrateLegacyJsonIfNeeded } from '../server/storage/migrateFromJson.js';
import { SqliteGuildRepository } from '../server/storage/sqliteRepository.js';
import { prepareStreamingMarkdown } from '../src/utils/markdown.js';

const tempDirs: string[] = [];

function seedSampleFixtures(repo: SqliteGuildRepository) {
  const now = new Date().toISOString();
  for (const eng of [
    { engine: 'antigravity', displayName: 'Antigravity Test', adapterKind: 'antigravity' as const, supportsStreaming: true },
    { engine: 'codex', displayName: 'Codex Test', adapterKind: 'codex' as const, supportsStreaming: true },
    { engine: 'ocr', displayName: 'OCR Test', adapterKind: 'ocr' as const, supportsStreaming: false },
  ]) {
    repo.upsertDeviceEngine({
      engine: eng.engine,
      displayName: eng.displayName,
      adapterKind: eng.adapterKind,
      defaultModel: 'default',
      defaultTimeoutSec: 300,
      maxConcurrency: 2,
      supportsStreaming: eng.supportsStreaming,
      enabled: true,
      source: 'discovered',
      updatedAt: now,
    });
  }
  const sampleRoles = [
    {
      id: 'architect',
      name: '首席架构师',
      personaName: '房玄 · 尚书左仆射',
      roleTitle: 'Principal Systems Architect',
      tagline: '负责架构方案冻结与关键技术权衡',
      color: '#2563eb',
      engine: 'antigravity',
      hireStatus: 'candidate' as const,
      moduleKey: 'architecture',
    },
    {
      id: 'researcher',
      name: '行业标杆研究员',
      personaName: '杜晦 · 中书舍人',
      roleTitle: 'Staff Industry Researcher',
      tagline: '负责竞品与一线大厂方案调研',
      color: '#059669',
      engine: 'antigravity',
      hireStatus: 'hired' as const,
      moduleKey: 'research',
    },
    {
      id: 'ui-craft',
      name: '界面工艺师',
      personaName: '吴道 · 将作大匠',
      roleTitle: 'Staff UI Craft Engineer',
      tagline: '负责界面交互与视觉细节打磨',
      color: '#7c3aed',
      engine: 'antigravity',
      hireStatus: 'hired' as const,
      moduleKey: 'ui-craft',
    },
    {
      id: 'codex-redteam',
      name: '红队审计官',
      personaName: '魏徵 · 门下给事中',
      roleTitle: 'Principal Security & Code Red-Team Auditor',
      tagline: '负责红队评审与缺陷封驳打回',
      color: '#dc2626',
      engine: 'codex',
      hireStatus: 'hired' as const,
      moduleKey: 'redteam',
    },
  ];
  for (const r of sampleRoles) {
    if (!repo.getSpecialist(r.id)) {
      repo.createSpecialist({
        ...r,
        model: 'default',
        effort: 'high',
        sandbox: 'read-only',
        version: 1,
        benchmarkPolicy: '对标一线大厂百万级用户生产标准',
        allowedCapabilities: ['方案设计与评审'],
        forbiddenCapabilities: ['禁止空洞套话'],
        inputArtifacts: ['requirement'],
        outputArtifacts: ['deliverable.md'],
        systemPrompt: `你是${r.name}。`,
        interviewCases: [
          {
            id: `${r.id}-case-1`,
            title: `${r.name} 核心场景实战考题`,
            difficulty: 'staff',
            prompt: `请针对百万级并发生产场景，给出 ${r.name} 职责范围内的关键架构取舍、容错边界与回滚预案。`,
            rubric: ['有量化指标与权衡依据', '覆盖极端边界与降级止血方案'],
          },
        ],
        interviewHistory: [],
        upgradeLog: [],
      });
    }
  }
}

function createIsolatedEnv(options?: { withSampleFixtures?: boolean }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-guild-v3-test-'));
  tempDirs.push(dir);
  const repo = new SqliteGuildRepository(dir);
  const vault = new ArchiveVault(repo.paths.archivesDir);
  const migration = migrateLegacyJsonIfNeeded(repo, vault);
  if (options?.withSampleFixtures !== false) {
    seedSampleFixtures(repo);
  }
  const engines = new EngineRegistry();
  return { dir, repo, vault, engines, migration };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    try {
      fs.rmSync(d, { recursive: true, force: true });
    } catch {
      // ignore windows locked file cleanup in tmp
    }
  }
});

describe('Agent Guild v3 — Storage, Pluggable Engines, Role Library & 3-Stage Evolution', () => {
  it('starts clean with only hired chief-interviewer, no built-in AI engines, and protects chief-interviewer from deletion', () => {
    const { repo, migration } = createIsolatedEnv({ withSampleFixtures: false });
    expect(migration.skipped).toBe(false);
    expect(migration.specialistsImported).toBe(1);
    expect(migration.workflowsImported).toBe(0);

    const chief = repo.getSpecialist('chief-interviewer');
    expect(chief).toBeDefined();
    expect(chief?.personaName).toBe('首席面试官');
    expect(chief?.hireStatus).toBe('hired');
    expect(chief?.isMetaInterviewer).toBe(true);
    expect(chief?.systemPrompt).toBe(CHIEF_INTERVIEWER_SYSTEM_PROMPT);
    expect(chief?.systemPrompt).not.toMatch(/\[v\d+\s*面试淘汰升级强化指令\]/);

    // Built-in AI engines (antigravity/codex/ocr) are removed; only system deterministic remains
    const deviceEngines = repo.listDeviceEngines();
    expect(deviceEngines.map((e) => e.engine)).toEqual(['deterministic']);

    // Check permanent Markdown archive files were created
    const manualPath = path.join(repo.paths.archivesDir, 'knowledge', 'specialists', 'chief-interviewer.md');
    expect(fs.existsSync(manualPath)).toBe(true);

    const info = repo.getStorageInfo();
    expect(info.migratedFromLegacy).toBe(true);
    expect(info.counts.specialists).toBe(1);

    // Users can delete any role, including chief-interviewer
    expect(repo.deleteSpecialist('chief-interviewer')).toBe(true);
    expect(repo.getSpecialist('chief-interviewer')).toBeUndefined();
    repo.close();
  });

  it('migrates legacy or v2/v3 polluted chief-interviewer systemPrompt cleanly while preserving custom prompts', () => {
    const pollutedPrompt = [
      '你是全行业首席专家面试官（曾任一线大厂技术委员会与产品评审委员会主考官）。你的职责是帮老板把好「用人关」。',
      '',
      '[v2 面试淘汰升级强化指令] 上一任候选人（v1）因「深度或边界严谨度未达行业专家预期」被淘汰。',
      '',
      '[v3 面试淘汰升级强化指令] 上一任候选人（v2）因「深度或边界严谨度未达行业专家预期」被淘汰。',
    ].join('\n');

    expect(isLegacyChiefInterviewerPrompt(pollutedPrompt)).toBe(true);
    expect(isLegacyChiefInterviewerPrompt(CHIEF_INTERVIEWER_SYSTEM_PROMPT)).toBe(false);
    expect(isLegacyChiefInterviewerPrompt('这是老板自定义的专业面试官提示词')).toBe(false);

    // 1. Polluted existing DB gets auto-upgraded on reopen
    const { repo, dir } = createIsolatedEnv({ withSampleFixtures: false });
    const dbPath = repo.paths.dbPath;
    repo.updateSpecialist('chief-interviewer', { systemPrompt: pollutedPrompt });
    repo.close();

    const rawDb = new DatabaseSync(dbPath);
    rawDb.exec("DELETE FROM schema_migrations WHERE id = 'schema_v3_6_chief_interviewer_prompt';");
    rawDb.close();

    const reopened = new SqliteGuildRepository(dir);
    const upgradedChief = reopened.getSpecialist('chief-interviewer');
    expect(upgradedChief?.systemPrompt).toBe(CHIEF_INTERVIEWER_SYSTEM_PROMPT);
    expect(upgradedChief?.systemPrompt).not.toMatch(/\[v\d+\s*面试淘汰升级强化指令\]/);

    // 2. Custom user-authored prompt is NOT overwritten by migration
    const customPrompt = '这是老板完全自定义的行业面试官指令，不可覆盖。';
    reopened.updateSpecialist('chief-interviewer', { systemPrompt: customPrompt });
    reopened.close();

    const rawDb2 = new DatabaseSync(dbPath);
    rawDb2.exec("DELETE FROM schema_migrations WHERE id = 'schema_v3_6_chief_interviewer_prompt';");
    rawDb2.close();

    const reopened2 = new SqliteGuildRepository(dir);
    expect(reopened2.getSpecialist('chief-interviewer')?.systemPrompt).toBe(customPrompt);
    reopened2.close();
  });

  it('enforces 3-stage correction flow: draft lessons are NEVER injected into retrieveTopLessons until explicitly activated', () => {
    const { repo, vault } = createIsolatedEnv();

    // Stage 1: capture raw correction
    const cor = enqueueCorrection(repo, {
      specialistId: 'ui-craft',
      source: 'dag_revise',
      sourceRefId: 'run-demo/n1',
      rawFeedback: '弹窗按钮禁止使用 transition: all 导致高度抖动',
      contextExcerpt: 'button { transition: all 0.3s; }',
    });
    expect(cor.status).toBe('pending');

    // Stage 2: summarize into draft
    const proposed = buildDraftFromCorrection(repo, cor.id);
    expect(proposed.ok).toBe(true);
    const refined = refineCorrectionToLesson(
      repo,
      cor.id,
      { ...proposed.draftInput!, tier: 'draft' },
      vault,
    );
    expect(refined.ok).toBe(true);
    expect(refined.lesson?.tier).toBe('draft');

    // CRITICAL: draft MUST NOT be returned by retrieveTopLessons!
    const beforeActivate = retrieveTopLessons(repo, 'ui-craft', 20);
    expect(beforeActivate.some((l) => l.id === refined.lesson!.id)).toBe(false);

    // FTS5 search finds the lesson cleanly
    const ftsHits = repo.searchLessons('transition', 'ui-craft');
    expect(ftsHits.some((l) => l.id === refined.lesson!.id)).toBe(true);

    // Stage 3: user explicitly activates draft -> soft
    const activated = setLessonTier(repo, refined.lesson!.id, 'soft', vault);
    expect(activated?.tier).toBe('soft');
    const afterActivate = retrieveTopLessons(repo, 'ui-craft', 20);
    expect(afterActivate.some((l) => l.id === refined.lesson!.id)).toBe(true);

    // Promote to L3 Hard Gate & scan a mock repo
    const promoted = promoteLessonToHardGate(
      repo,
      refined.lesson!.id,
      {
        fileGlob: '**/*.css',
        kind: 'forbid_regex',
        pattern: 'transition\\s*:\\s*all',
        severity: 'blocking',
      },
      vault,
    );
    expect(promoted.ok).toBe(true);

    const mockRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-scan-'));
    tempDirs.push(mockRepo);
    fs.writeFileSync(path.join(mockRepo, 'bad.css'), '.btn { transition: all 0.2s; }\n', 'utf-8');
    const scan = scanRepoWithHardGates(repo, mockRepo);
    expect(scan.passed).toBe(false);
    expect(scan.violations.some((v) => v.ruleId === promoted.gate!.id)).toBe(true);
    repo.close();
  });

  it('rejects vague lessons at L1 3-criteria admission gate', () => {
    const { repo } = createIsolatedEnv();
    const bad = recordLesson(repo, {
      specialistId: 'architect',
      title: '空话',
      trigger: 'a',
      rootCause: 'b',
      rule: 'c',
      evidence: 'd',
      boundary: 'e',
    });
    expect(bad.ok).toBe(false);
    repo.close();
  });

  it('supports recruiting, editing personaName, cloning A1/A2 engine variants, and deleting role cleanly without touching device engines', () => {
    const { repo, vault } = createIsolatedEnv();

    const recruited = recruitNewSpecialist(
      repo,
      {
        personaName: '专家 A1 · 安全审计',
        name: '安全红队专家',
        engine: 'codex',
        specialtyTags: ['权限穿透', 'SQL 注入'],
        boundSkills: ['emil-design-eng'],
      },
      vault,
    );
    expect(recruited.ok).toBe(true);
    const spA1 = recruited.specialist!;
    expect(spA1.sandbox).toBe('read-only');

    // Edit personaName later (explicit user requirement!)
    const renamed = updateSpecialistProfile(repo, spA1.id, { personaName: '赵盾 · 首席安全官' }, vault);
    expect(renamed.personaName).toBe('赵盾 · 首席安全官');

    // Clone sibling variant on Antigravity
    const cloned = cloneSpecialistVariant(
      repo,
      spA1.id,
      { personaName: '专家 A2 · AGY 变体', engine: 'antigravity' },
      vault,
    );
    expect(cloned.ok).toBe(true);
    expect(cloned.specialist?.engine).toBe('antigravity');
    expect(cloned.specialist?.id).not.toBe(spA1.id);

    // Add A2 into a workflow, then remove A2 and verify dangling DAG node is cleaned while device engines remain intact
    const wf: DagWorkflow = {
      id: 'wf-role-clean-test',
      name: '清理测试流程',
      description: '',
      requireHiredOnly: false,
      nodes: [
        { id: 'n-keep', specialistId: spA1.id, label: '保留节点', position: { x: 0, y: 0 }, enabled: true },
        { id: 'n-dead', specialistId: cloned.specialist!.id, label: '待删节点', position: { x: 250, y: 0 }, enabled: true },
      ],
      edges: [{ id: 'e1', source: 'n-keep', target: 'n-dead', kind: 'sequence' }],
      updatedAt: new Date().toISOString(),
    };
    repo.upsertWorkflow(wf);

    const delRes = removeSpecialistRole(repo, cloned.specialist!.id);
    expect(delRes.ok).toBe(true);
    expect(delRes.removedNodes).toBe(1);

    const chiefDel = removeSpecialistRole(repo, 'chief-interviewer');
    expect(chiefDel.ok).toBe(true);
    expect(repo.getSpecialist('chief-interviewer')).toBeUndefined();

    const refreshedWf = repo.getWorkflow('wf-role-clean-test')!;
    expect(refreshedWf.nodes).toHaveLength(1);
    expect(refreshedWf.edges).toHaveLength(0);
    // Device engines remain completely untouched!
    expect(repo.listDeviceEngines().length).toBe(4);
    repo.close();
  });

  it('supports pluggable IEngineAdapter execution, thinkingParser, and streaming Markdown cleanup', async () => {
    const parsed = splitThinkingAndAnswer(
      '<thinking>步1\n步2</thinking>\n<answer>### 最终结论\n落地细节</answer>',
      '原生推理块',
    );
    expect(parsed.thinking).toContain('原生推理块');
    expect(parsed.thinking).toContain('步1');
    expect(parsed.answer).toContain('### 最终结论');

    const md = prepareStreamingMarkdown('<answer>```ts\nconst x = 1;', true);
    expect(md.endsWith('```')).toBe(true);
    expect(md).not.toContain('<answer>');

    const mockAdapter: IEngineAdapter = {
      engine: 'deterministic',
      displayName: 'Mock Engine',
      supportsStreaming: false,
      async probe() {
        return { available: true, binary: 'mock', version: '1.0' };
      },
      async execute(req) {
        return {
          exitCode: 0,
          stdout: `ECHO:${req.prompt.slice(0, 12)}`,
          stderr: '',
          durationMs: 2,
          thinking: 'mock-think',
          traceEvents: [],
        };
      },
    };
    const registry = new EngineRegistry([mockAdapter]);
    const res = await registry.execute({
      engine: 'deterministic',
      model: 'default',
      effort: 'high',
      sandbox: 'read-only',
      prompt: 'Hello Pluggable Engine',
      cwd: process.cwd(),
    });
    expect(res.exitCode).toBe(0);
    expect(res.stdout).toBe('ECHO:Hello Plugga');
  });

  it('runs interview, PK, Chief Interviewer eval, and reject+upgrade (enqueuing correction without silent L1 injection)', async () => {
    const { repo, engines, vault } = createIsolatedEnv();

    const gen = await generateInterviewCaseWithChief(repo, engines, {
      specialistId: 'architect',
      focusTopic: '高并发状态机一致性',
      difficulty: 'principal',
      dryRun: true,
    });
    expect(gen.ok).toBe(true);

    const run1 = await runSpecialistInterview(repo, engines, 'architect', { dryRun: true }, vault);
    expect(run1.ok).toBe(true);

    const pk = await runHeadToHeadPK(
      repo,
      engines,
      'architect',
      { engines: ['antigravity', 'codex', 'ocr'], dryRun: true },
      vault,
    );
    expect(pk.ok).toBe(true);
    expect(pk.attempts).toHaveLength(3);
    expect(repo.listInterviewAttempts('architect').length).toBeGreaterThanOrEqual(4);

    const evalRes = await evaluateAttemptWithChief(
      repo,
      engines,
      { specialistId: 'architect', attemptId: run1.attempt!.id, dryRun: true },
      vault,
    );
    expect(evalRes.ok).toBe(true);
    expect(repo.getSpecialist('architect')?.hireStatus).not.toBe('hired');

    const beforeLessons = retrieveTopLessons(repo, 'architect', 50).length;
    const dec = decideSpecialistInterview(
      repo,
      'architect',
      {
        attemptId: run1.attempt!.id,
        decision: 'reject_and_upgrade',
        score: 65,
        reviewerNotes: '缺少分布式锁超时与脏数据恢复边界',
      },
      vault,
    );
    expect(dec.ok).toBe(true);
    expect(dec.upgraded).toBe(true);
    expect(dec.specialist?.systemPrompt).not.toMatch(/v\d+\s*面试淘汰升级强化指令|上一任候选人/);
    expect(dec.specialist?.systemPrompt).toContain('缺少分布式锁超时与脏数据恢复边界');
    expect(dec.correction?.status).toBe('pending');
    // Verify rejection did NOT silently pollute active L1 lessons!
    expect(retrieveTopLessons(repo, 'architect', 50).length).toBe(beforeLessons);
    repo.close();
  });

  it('pauses DAG at requireApproval checkpoint, handles revise -> approve, writes SHA-256 manifest, and queues correction reminder', async () => {
    const { repo, engines, vault } = createIsolatedEnv();
    const wf: DagWorkflow = {
      id: 'wf-checkpoint-test',
      name: '把关测试流程',
      description: '',
      requireHiredOnly: false,
      nodes: [
        { id: 'n1', specialistId: 'researcher', label: '调研把关', position: { x: 0, y: 0 }, enabled: true, requireApproval: true },
        { id: 'n2', specialistId: 'architect', label: '架构设计', position: { x: 260, y: 0 }, enabled: true },
        { id: 'n3', specialistId: 'ui-craft', label: '视觉设计', position: { x: 260, y: 120 }, enabled: true },
      ],
      edges: [
        { id: 'e1', source: 'n1', target: 'n2', kind: 'sequence' },
        { id: 'e2', source: 'n1', target: 'n3', kind: 'sequence' },
      ],
      updatedAt: new Date().toISOString(),
    };
    repo.upsertWorkflow(wf);

    const waves = computeTopologicalWaves(wf, 'full');
    expect(waves.length).toBe(2);
    expect(waves[1].length).toBe(2);

    const events: string[] = [];
    const prep = startDagWorkflow(
      repo,
      engines,
      vault,
      {
        workflowId: wf.id,
        requirement: '验证关键节点暂停与纠偏提醒',
        targetRepo: repo.paths.projectRoot,
        mode: 'full',
        executionMode: 'dry_run',
      },
      (ev) => {
        events.push(ev);
      },
    );
    expect(prep.ok).toBe(true);

    // Wait for first pause
    await new Promise((r) => setTimeout(r, 260));
    expect(repo.getRun(prep.run!.id)?.status).toBe('waiting_approval');

    // Revise with feedback -> queues correction reminder without silent injection
    expect(resolveRunCheckpoint(prep.run!.id, { action: 'revise', feedback: '补充 3 家大厂量化对比表' }).ok).toBe(true);
    await new Promise((r) => setTimeout(r, 260));
    expect(events).toContain('correction:created');

    // Approve -> completes wave 2 + writes manifest.json
    expect(resolveRunCheckpoint(prep.run!.id, { action: 'approve' }).ok).toBe(true);
    const doneRun = await prep.completion!;
    expect(doneRun.status).toBe('passed');
    expect(doneRun.nodes.n1.revisionCount).toBe(1);

    const manifestPath = path.join(doneRun.artifactsDir, 'manifest.json');
    expect(fs.existsSync(manifestPath)).toBe(true);
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
    expect(manifest.files.length).toBeGreaterThanOrEqual(4);

    // Bypass approvals fast run
    const fast = await executeDagWorkflow(
      repo,
      engines,
      vault,
      {
        workflowId: wf.id,
        requirement: '快速演练',
        targetRepo: repo.paths.projectRoot,
        mode: 'single_node',
        entryNodeId: 'n1',
        executionMode: 'dry_run',
        bypassApprovals: true,
      },
      () => {},
    );
    expect(fast.ok).toBe(true);
    expect(fast.run?.status).toBe('passed');
    repo.close();
  });

  it('discovers installed local skills and formats bound skills prompt block', () => {
    const skills = discoverInstalledSkills();
    expect(skills.length).toBeGreaterThan(0);
    const first = skills[0];
    const block = loadBoundSkillsPromptBlock([first.name]);
    expect(block).toContain(first.name);
  });
});

describe('Agent Guild v3.1 — Protocol Parser, AGY Quick Role, Direct Consult, Synthesis, Peer-Reject & Module Inheritance', () => {
  it('parses <thinking>, <resource_request>, <peer_reject>, <handoff>, and <answer> cleanly', async () => {
    const { parseSpecialistOutput } = await import('../server/engines/protocolParser.js');
    const sample = [
      '<thinking>分析需求边界</thinking>',
      '<answer>## 核心结论\n已交付方案</answer>',
      '<handoff>- 冻结接口路径 /api/v1/pay</handoff>',
      '<resource_request>{"reason":"缺测试环境 URL","canProceedWithAssumptions":true,"items":[{"key":"url","label":"测试地址","type":"url","required":true}]}</resource_request>',
      '<peer_reject>{"targetNodeId":"n1","severity":"blocking","reason":"缺幂等键","requiredFixes":["补 idempotencyKey"]}</peer_reject>',
    ].join('\n');

    const parsed = parseSpecialistOutput(sample, '原生推理');
    expect(parsed.thinking).toContain('原生推理');
    expect(parsed.thinking).toContain('分析需求边界');
    expect(parsed.answer).toContain('核心结论');
    expect(parsed.handoff).toContain('/api/v1/pay');
    expect(parsed.resourceRequest?.items[0].key).toBe('url');
    expect(parsed.peerReject?.reason).toBe('缺幂等键');
    expect(parsed.peerReject?.requiredFixes).toContain('补 idempotencyKey');
  });

  it('generates engine-agnostic role draft via AGY, creates as candidate with engineConfigured=false, and enables engine on update', async () => {
    const { generateRoleDraftWithAgy } = await import('../server/domains/roleGeneratorService.js');
    const { repo, engines, vault } = createIsolatedEnv();

    const gen = await generateRoleDraftWithAgy(repo, engines, {
      idea: '帮我建一个前端性能优化专家，专盯首屏包体积与长列表卡顿',
      dryRun: true,
    });
    expect(gen.ok).toBe(true);
    expect(gen.draft?.outputContract.userGoal.length).toBeGreaterThan(5);
    expect(gen.draft?.outputContract.nextSpecialistGoal.length).toBeGreaterThan(5);

    const created = recruitNewSpecialist(
      repo,
      {
        ...gen.draft!,
        engineConfigured: false,
      },
      vault,
    );
    expect(created.ok).toBe(true);
    expect(created.specialist?.hireStatus).toBe('candidate');
    expect(created.specialist?.engineConfigured).toBe(false);

    // After creation, user binds an engine -> engineConfigured flips to true
    const bound = updateSpecialistProfile(repo, created.specialist!.id, { engine: 'codex' }, vault);
    expect(bound.engineConfigured).toBe(true);
    expect(bound.engine).toBe('codex');
    repo.close();
  });

  it('persists multi-turn Direct Consult sessions, permanently archives deliverable artifacts with FTS5 search, and supports moduleKey inheritance (A -> A1)', async () => {
    const { askConsultSpecialist, createConsultSession } = await import('../server/domains/consultService.js');
    const { retrieveContextualLessons } = await import('../server/domains/learningService.js');
    const { repo, engines, vault } = createIsolatedEnv();

    // Specialist A works on module "mod-checkout"
    const sess = createConsultSession(repo, {
      specialistId: 'architect',
      targetRepo: repo.paths.projectRoot,
      moduleKey: 'mod-checkout',
    });
    const turn = await askConsultSpecialist(repo, engines, vault, {
      sessionId: sess.id,
      content: '设计结算模块防重复下单方案',
      dryRun: true,
    });
    expect(turn.artifact).toBeDefined();
    expect(turn.artifact?.moduleKey).toBe('mod-checkout');
    expect(fs.existsSync(turn.artifact!.filePath)).toBe(true);

    // Record an active lesson by Architect on module "mod-checkout"
    const les = recordLesson(
      repo,
      {
        specialistId: 'architect',
        moduleKey: 'mod-checkout',
        title: '结算模块必须强制幂等键校验',
        trigger: '实现结算或支付下单接口时',
        rootCause: '缺少幂等键导致弱网重试双倍扣款',
        rule: '所有下单接口强制带 idempotencyKey 并在数据库建唯一索引',
        evidence: '生产压测复现双倍扣款',
        boundary: '适用于结算模块全部写接口',
        tier: 'soft',
      },
      vault,
    );
    expect(les.ok).toBe(true);

    // Now Specialist A1 ("domain-security") takes over "mod-checkout" -> transparently inherits A's module lesson & artifacts!
    const inheritedLessons = retrieveContextualLessons(repo, 'domain-security', 'mod-checkout', 10);
    expect(inheritedLessons.some((l) => l.id === les.lesson!.id)).toBe(true);

    const moduleArtifacts = repo.listArtifacts({ moduleKey: 'mod-checkout', q: '防重复下单' });
    expect(moduleArtifacts.some((a) => a.id === turn.artifact!.id)).toBe(true);
    repo.close();
  });

  it('synthesizes multiple interview attempts into a next-gen specialist, wires it into a workflow, and stores draft lesson without auto-injection', async () => {
    const { commitInterviewSynthesis, previewInterviewSynthesis } = await import(
      '../server/domains/synthesisService.js'
    );
    const { repo, engines, vault } = createIsolatedEnv();

    const pk = await runHeadToHeadPK(
      repo,
      engines,
      'architect',
      { engineA: 'antigravity', engineB: 'codex', dryRun: true },
      vault,
    );
    expect(pk.ok).toBe(true);

    const preview = await previewInterviewSynthesis(repo, engines, {
      sourceAttemptIds: [pk.attemptA!.id, pk.attemptB!.id],
      instruction: '保留 AGY 分层清晰度，吸收 Codex 并发挑刺，去掉废话',
      dryRun: true,
    });
    expect(preview.sourceAttemptIds).toHaveLength(2);

    const wf: DagWorkflow = {
      id: 'wf-synth-target',
      name: '孵化目标流程',
      description: '测试一键入编',
      requireHiredOnly: false,
      nodes: [{ id: 'n0', specialistId: 'researcher', label: '调研', position: { x: 0, y: 0 }, enabled: true }],
      edges: [],
      updatedAt: new Date().toISOString(),
    };
    repo.upsertWorkflow(wf);

    const committed = commitInterviewSynthesis(repo, vault, {
      mode: 'create_new',
      targetSpecialistId: 'architect',
      sourceAttemptIds: preview.sourceAttemptIds,
      personaName: '沈策 · 融合进化版',
      name: '架构师融合版',
      engine: 'antigravity',
      specialtyTags: preview.recommendedSpecialtyTags,
      systemPrompt: preview.nextSystemPrompt,
      outputContract: preview.recommendedOutputContract,
      summary: preview.summary,
      addToWorkflow: { workflowId: wf.id, afterNodeId: 'n0', requireApproval: true },
      saveDraftLesson: preview.suggestedDraftLesson,
    });

    expect(committed.specialist.id).not.toBe('architect');
    expect(committed.workflow?.nodes).toHaveLength(2);
    expect(committed.workflow?.edges).toHaveLength(1);
    expect(committed.draftLesson?.tier).toBe('draft');
    // Verify draft lesson is NOT injected!
    expect(retrieveTopLessons(repo, committed.specialist.id, 20)).toHaveLength(0);
    repo.close();
  });

  it('handles <resource_request> pause/resume, <peer_reject> auto-loopback + circuit breaker, and human artifact refinement (.raw.md + .md)', async () => {
    const { saveHumanRefinedNodeArtifact } = await import('../server/domains/workflowService.js');
    const { repo, engines, vault } = createIsolatedEnv();

    const wf: DagWorkflow = {
      id: 'wf-v31-gates',
      name: '资源请求与互审打回测试',
      description: '测试标准协议闭环',
      requireHiredOnly: false,
      nodes: [
        {
          id: 'n1',
          specialistId: 'architect',
          label: '方案架构',
          moduleKey: 'mod-core',
          maxRejectLoops: 1,
          position: { x: 0, y: 0 },
          enabled: true,
          customInstruction: '__SIMULATE_RESOURCE_REQUEST__',
        },
        {
          id: 'n2',
          specialistId: 'codex-redteam',
          label: '红队评审',
          position: { x: 280, y: 0 },
          enabled: true,
          customInstruction: '__SIMULATE_PEER_REJECT__',
        },
      ],
      edges: [
        { id: 'e1', source: 'n1', target: 'n2', kind: 'sequence' },
        { id: 'e2', source: 'n2', target: 'n1', kind: 'loop_on_fail' },
      ],
      updatedAt: new Date().toISOString(),
    };
    repo.upsertWorkflow(wf);

    const prep = startDagWorkflow(
      repo,
      engines,
      vault,
      {
        workflowId: wf.id,
        requirement: '验证资源补充与专家互审自动返工',
        targetRepo: repo.paths.projectRoot,
        mode: 'full',
        executionMode: 'dry_run',
      },
      () => {},
    );
    expect(prep.ok).toBe(true);

    // Wait for n1 to pause in awaiting_input due to <resource_request>
    await new Promise((r) => setTimeout(r, 220));
    expect(repo.getRun(prep.run!.id)?.status).toBe('waiting_input');

    // Supply resources -> n1 finishes -> n2 emits <peer_reject> -> auto loops back to n1 -> n2 passes!
    expect(
      resolveRunCheckpoint(prep.run!.id, {
        action: 'provide_resources',
        resourceResponse: { env_url: 'https://staging.local' },
      }).ok,
    ).toBe(true);

    const done = await prep.completion!;
    expect(done.status).toBe('passed');
    expect((done.nodes.n1.peerRejectHistory || []).length).toBe(1);

    // Human refines n1 artifact after completion -> preserves .raw.md and writes .md
    const refined = saveHumanRefinedNodeArtifact(repo, vault, {
      runId: done.id,
      nodeId: 'n1',
      finalContent: '# 人工调优最终定稿\n已精简冗余方案。',
      finalHandoff: '- 冻结最终精简契约',
      humanEditNote: '删减过度设计',
    });
    expect(refined.node.humanEdited).toBe(true);
    expect(fs.existsSync(path.join(done.artifactsDir, 'n1.raw.md'))).toBe(true);
    expect(fs.readFileSync(path.join(done.artifactsDir, 'n1.md'), 'utf-8')).toContain('人工调优最终定稿');
    repo.close();
  });
});

describe('Agent Guild v3.2 — Recent Directories & Recurring Workflow Scheduler', () => {
  it('persists recently selected directories cleanly', () => {
    const { repo } = createIsolatedEnv();
    repo.touchRecentDirectory(repo.paths.projectRoot);
    expect(repo.listRecentDirectories(5)).toContain(repo.paths.projectRoot);
    repo.close();
  });

  it('computes accurate nextRunAt for daily, weekly, and interval schedules and enforces overlap guard', async () => {
    const { computeNextRunAt, WorkflowScheduler } = await import('../server/domains/schedulerService.js');
    const { repo, engines, vault } = createIsolatedEnv();

    // Daily: 08:00 when now is 07:30 -> same day 08:00; when now is 09:30 -> next day 08:00
    const baseMorning = new Date(2026, 11, 4, 7, 30, 0);
    const sameDay = new Date(computeNextRunAt({ frequency: 'daily', timeOfDay: '08:00', daysOfWeek: [], intervalMinutes: 60 }, baseMorning));
    expect(sameDay.getDate()).toBe(4);
    expect(sameDay.getHours()).toBe(8);

    const baseLate = new Date(2026, 11, 4, 9, 30, 0);
    const nextDay = new Date(computeNextRunAt({ frequency: 'daily', timeOfDay: '08:00', daysOfWeek: [], intervalMinutes: 60 }, baseLate));
    expect(nextDay.getDate()).toBe(5);
    expect(nextDay.getHours()).toBe(8);

    // Weekly: Friday Dec 4 2026 (day=5) 10:00 -> next Monday (day=1) = Dec 7 09:00
    const nextMon = new Date(computeNextRunAt({ frequency: 'weekly', timeOfDay: '09:00', daysOfWeek: [1], intervalMinutes: 60 }, baseLate));
    expect(nextMon.getDay()).toBe(1);
    expect(nextMon.getHours()).toBe(9);

    // Interval: +120 min
    const nextInt = new Date(computeNextRunAt({ frequency: 'interval', timeOfDay: '09:00', daysOfWeek: [], intervalMinutes: 120 }, baseMorning));
    expect(nextInt.getTime() - baseMorning.getTime()).toBe(120 * 60_000);

    // Scheduler CRUD + trigger + overlap guard
    const wf: DagWorkflow = {
      id: 'wf-sched-test',
      name: '定时巡检测试流程',
      description: '验证定时调度',
      requireHiredOnly: false,
      nodes: [
        { id: 'n1', specialistId: 'researcher', label: '巡检节点', position: { x: 0, y: 0 }, enabled: true, requireApproval: true },
      ],
      edges: [],
      updatedAt: new Date().toISOString(),
    };
    repo.upsertWorkflow(wf);

    const scheduler = new WorkflowScheduler(repo, engines, vault, () => {});
    const sch = scheduler.createOrUpdate({
      name: '每日早间巡检',
      workflowId: wf.id,
      requirement: '检查代码质量',
      targetRepo: repo.paths.projectRoot,
      frequency: 'daily',
      timeOfDay: '09:00',
      bypassApprovals: false,
    });
    expect(sch.enabled).toBe(true);
    expect(sch.nextRunAt).toBeTruthy();

    const trig = scheduler.triggerSchedule(sch.id, { executionMode: 'dry_run' });
    expect(trig.ok).toBe(true);
    expect(trig.run?.id).toBeTruthy();

    // Wait for run to pause at approval checkpoint -> tick() MUST skip due to overlap guard!
    await new Promise((r) => setTimeout(r, 220));
    repo.upsertSchedule({ ...trig.schedule!, nextRunAt: new Date(Date.now() - 60_000).toISOString() });
    const firedDuringWait = await scheduler.tick(new Date());
    expect(firedDuringWait).toHaveLength(0);

    // Cleanly abort paused run and let final save settle before closing DB
    resolveRunCheckpoint(trig.run!.id, { action: 'abort' });
    await new Promise((r) => setTimeout(r, 120));
    scheduler.stop();
    repo.close();
  });

  it('replays full path subgraph (A -> B -> C) when C rejects ancestor A instead of skipping B', async () => {
    const { computeRollbackSubgraphWaves } = await import('../server/domains/workflowService.js');
    const { repo, engines, vault } = createIsolatedEnv();

    const wf: DagWorkflow = {
      id: 'wf-rollback-abc',
      name: '跨级打回 A->B->C 测试',
      description: '验证 C 打回 A 时重跑 A -> B -> C',
      requireHiredOnly: false,
      nodes: [
        { id: 'nodeA', specialistId: 'architect', label: 'A 架构', position: { x: 0, y: 0 }, enabled: true, maxRejectLoops: 2 },
        { id: 'nodeB', specialistId: 'ui-craft', label: 'B 实现', position: { x: 200, y: 0 }, enabled: true },
        {
          id: 'nodeC',
          specialistId: 'codex-redteam',
          label: 'C 评审',
          position: { x: 400, y: 0 },
          enabled: true,
          customInstruction: '__SIMULATE_PEER_REJECT_TARGET:nodeA__',
        },
      ],
      edges: [
        { id: 'e-ab', source: 'nodeA', target: 'nodeB', kind: 'sequence' },
        { id: 'e-bc', source: 'nodeB', target: 'nodeC', kind: 'sequence' },
        { id: 'e-ca', source: 'nodeC', target: 'nodeA', kind: 'loop_on_fail', condition: '架构错误打回 A' },
        { id: 'e-cb', source: 'nodeC', target: 'nodeB', kind: 'loop_on_fail', condition: '实现缺陷打回 B' },
      ],
      updatedAt: new Date().toISOString(),
    };
    repo.upsertWorkflow(wf);

    // Subgraph waves must include B in the middle!
    const subWaves = computeRollbackSubgraphWaves(wf, 'nodeA', 'nodeC');
    expect(subWaves.map((w) => w.map((n) => n.id))).toEqual([['nodeA'], ['nodeB'], ['nodeC']]);

    const executionOrder: string[] = [];
    const res = await executeDagWorkflow(
      repo,
      engines,
      vault,
      {
        workflowId: wf.id,
        requirement: '验证跨级打回',
        targetRepo: repo.paths.projectRoot,
        mode: 'full',
        executionMode: 'dry_run',
        bypassApprovals: true,
      },
      (ev, payload) => {
        if (ev === 'node:update') {
          const p = payload as { node: { nodeId: string; status: string } };
          if (p.node.status === 'running') executionOrder.push(p.node.nodeId);
        }
      },
    );

    expect(res.ok).toBe(true);
    expect(res.run?.status).toBe('passed');
    expect(res.run?.nodes.nodeA.peerRejectHistory?.length).toBe(1);
    // Exact order: initial A -> B -> C (rejects A), then replay A -> B -> C (passes)
    expect(executionOrder).toEqual(['nodeA', 'nodeB', 'nodeC', 'nodeA', 'nodeB', 'nodeC']);
    repo.close();
  });

  it('executes fan-out {A, B, C} -> D in parallel with strict blind edge isolation', async () => {
    const { repo, engines, vault } = createIsolatedEnv();

    const wf: DagWorkflow = {
      id: 'wf-fanout-fanin',
      name: '并行评审汇总 A/B/C -> D',
      description: '验证同波次并发与盲态隔离',
      requireHiredOnly: false,
      nodes: [
        { id: 'a', specialistId: 'researcher', label: '方案 A', position: { x: 0, y: 0 }, enabled: true },
        { id: 'b', specialistId: 'architect', label: '方案 B', position: { x: 0, y: 120 }, enabled: true },
        { id: 'c', specialistId: 'ui-craft', label: '方案 C', position: { x: 0, y: 240 }, enabled: true },
        { id: 'd', specialistId: 'codex-redteam', label: 'D 评估总结', position: { x: 320, y: 120 }, enabled: true, joinEvaluationPrompt: true },
      ],
      edges: [
        { id: 'e-ad', source: 'a', target: 'd', kind: 'sequence' },
        { id: 'e-bd', source: 'b', target: 'd', kind: 'sequence' },
        { id: 'e-cd', source: 'c', target: 'd', kind: 'sequence' },
      ],
      updatedAt: new Date().toISOString(),
    };
    repo.upsertWorkflow(wf);

    const res = await executeDagWorkflow(
      repo,
      engines,
      vault,
      {
        workflowId: wf.id,
        requirement: '三路独立出方案并汇总',
        targetRepo: repo.paths.projectRoot,
        mode: 'full',
        executionMode: 'dry_run',
        bypassApprovals: true,
      },
      () => {},
    );

    expect(res.ok).toBe(true);
    expect(res.run?.status).toBe('passed');
    // Blind isolation: A, B, C MUST NOT see each other's upstream outputs!
    expect(res.run?.nodes.a.outputPreview).toContain('接收上游**：`无`');
    expect(res.run?.nodes.b.outputPreview).toContain('接收上游**：`无`');
    expect(res.run?.nodes.c.outputPreview).toContain('接收上游**：`无`');
    // Fan-in D MUST receive all three upstream nodes!
    expect(res.run?.nodes.d.outputPreview).toContain('a, b, c');
    repo.close();
  });

  it('supports direct_role entryMode without requirement and 3-level workingDir inheritance (default inherit upstream)', async () => {
    const { repo, engines, vault } = createIsolatedEnv();

    // Give researcher a specialist-level defaultWorkingDir
    updateSpecialistProfile(repo, 'researcher', { defaultWorkingDir: 'D:\\mock\\research-dir' }, vault);

    const wf: DagWorkflow = {
      id: 'wf-direct-wd',
      name: '直达角色 + 工作目录继承',
      description: '每日巡检任务',
      entryMode: 'direct_role',
      requireHiredOnly: false,
      nodes: [
        // Node 1: default inherit -> no upstream, empty run targetRepo -> falls back to specialist defaultWorkingDir
        { id: 'n1', specialistId: 'researcher', label: 'A 巡检', position: { x: 0, y: 0 }, enabled: true, workingDirMode: 'inherit_upstream' },
        // Node 2: default inherit -> inherits n1's resolvedWorkingDir ('D:\\mock\\research-dir')
        { id: 'n2', specialistId: 'architect', label: 'B 继承目录', position: { x: 200, y: 0 }, enabled: true },
        // Node 3: custom workingDir -> overrides to its own directory
        { id: 'n3', specialistId: 'ui-craft', label: 'C 自定义目录', position: { x: 400, y: 0 }, enabled: true, workingDirMode: 'custom', workingDir: 'D:\\mock\\custom-ui-dir' },
        // Node 4: default inherit -> inherits n3's custom directory!
        { id: 'n4', specialistId: 'codex-redteam', label: 'D 继承 C 目录', position: { x: 600, y: 0 }, enabled: true },
      ],
      edges: [
        { id: 'e12', source: 'n1', target: 'n2', kind: 'sequence' },
        { id: 'e23', source: 'n2', target: 'n3', kind: 'sequence' },
        { id: 'e34', source: 'n3', target: 'n4', kind: 'sequence' },
      ],
      updatedAt: new Date().toISOString(),
    };
    const savedWf = repo.upsertWorkflow(wf);
    expect(savedWf.entryMode).toBe('direct_role');

    const res = await executeDagWorkflow(
      repo,
      engines,
      vault,
      {
        workflowId: wf.id,
        requirement: '',
        targetRepo: '',
        mode: 'full',
        executionMode: 'dry_run',
        bypassApprovals: true,
      },
      () => {},
    );

    expect(res.ok).toBe(true);
    expect(res.run?.status).toBe('passed');
    expect(res.run?.requirement).toBe('每日巡检任务');
    expect(res.run?.nodes.n1.resolvedWorkingDir).toBe('D:\\mock\\research-dir');
    expect(res.run?.nodes.n2.resolvedWorkingDir).toBe('D:\\mock\\research-dir');
    expect(res.run?.nodes.n3.resolvedWorkingDir).toBe('D:\\mock\\custom-ui-dir');
    expect(res.run?.nodes.n4.resolvedWorkingDir).toBe('D:\\mock\\custom-ui-dir');
    repo.close();
  });

  it('supports direct-hire to skip interview and respects explicit __START__ edges in DAG waves', () => {
    const { repo, vault } = createIsolatedEnv();

    // 1. Create candidate role and directly hire it without any interview attempt
    const created = recruitNewSpecialist(
      repo,
      { name: '直录架构师', engineConfigured: false },
      vault,
    );
    expect(created.ok).toBe(true);
    expect(created.specialist?.hireStatus).toBe('candidate');
    expect(created.specialist?.engineConfigured).toBe(false);

    const hired = directHireSpecialist(repo, created.specialist!.id, { engine: 'codex' }, vault);
    expect(hired.ok).toBe(true);
    expect(hired.specialist?.hireStatus).toBe('hired');
    expect(hired.specialist?.engine).toBe('codex');
    expect(hired.specialist?.sandbox).toBe('read-only');
    expect(hired.specialist?.engineConfigured).toBe(true);
    expect(hired.specialist?.lockedEngine).toBe(true);
    expect(hired.specialist?.interviewHistory.length).toBe(0);

    // 2. Create role directly as hired on creation
    const instant = recruitNewSpecialist(
      repo,
      { name: '秒上岗专家', hireStatus: 'hired', engine: 'antigravity' },
      vault,
    );
    expect(instant.ok).toBe(true);
    expect(instant.specialist?.hireStatus).toBe('hired');
    expect(instant.specialist?.engineConfigured).toBe(true);
    expect(instant.specialist?.lockedEngine).toBe(true);

    // 3. Explicit __START__ edges only execute reachable nodes, ignoring unlinked standalone nodes
    const wf: DagWorkflow = {
      id: 'wf-explicit-start',
      name: '显式起点连线测试',
      description: '',
      requireHiredOnly: false,
      nodes: [
        { id: 'a', specialistId: hired.specialist!.id, label: 'A', position: { x: 0, y: 0 }, enabled: true },
        { id: 'b', specialistId: instant.specialist!.id, label: 'B', position: { x: 200, y: 0 }, enabled: true },
        { id: 'unlinked', specialistId: 'architect', label: '未连线角色', position: { x: 400, y: 200 }, enabled: true },
      ],
      edges: [
        { id: 'e-start-a', source: '__START__', target: 'a', kind: 'sequence' },
        { id: 'e-ab', source: 'a', target: 'b', kind: 'sequence' },
      ],
      updatedAt: new Date().toISOString(),
    };
    const waves = computeTopologicalWaves(wf, 'full');
    expect(waves.map((w) => w.map((n) => n.id))).toEqual([['a'], ['b']]);
    repo.close();
  });
});

describe('Agent Guild v3.3 — Dynamic API+Key Engines, Local Discovery & StreamingThinkSplitter', () => {
  it('splits <think> and <thinking> across fragmented chunks without leaking tags into response', async () => {
    const { StreamingThinkSplitter } = await import('../server/engines/streamTagSplitter.js');
    const splitter = new StreamingThinkSplitter();
    let thinking = '';
    let response = '';

    const chunks = ['前导', '<thi', 'nk>内部推理1', '；推理2</th', 'ink>最终', '<thinking>补充</thinking>结论'];
    for (const c of chunks) {
      splitter.push(
        c,
        (t) => {
          thinking += t;
        },
        (r) => {
          response += r;
        },
      );
    }
    splitter.flush(
      (t) => {
        thinking += t;
      },
      (r) => {
        response += r;
      },
    );

    expect(thinking).toBe('内部推理1；推理2补充');
    expect(response).toBe('前导最终结论');
  });

  it('persists custom API+Key engine, masks apiKey in client output, allows role switching, and deletes cleanly', async () => {
    const { sanitizeDeviceConfigForClient } = await import('../server/engines/registry.js');
    const { repo, vault } = createIsolatedEnv();

    const saved = repo.upsertDeviceEngine({
      engine: 'deepseek-prod',
      displayName: 'DeepSeek 生产',
      adapterKind: 'openai-compatible',
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: 'sk-1234567890abcdef',
      defaultModel: 'deepseek-reasoner',
      defaultTimeoutSec: 180,
      maxConcurrency: 3,
      supportsStreaming: true,
      enabled: true,
      source: 'api',
      updatedAt: new Date().toISOString(),
    });

    expect(saved.hasApiKey).toBe(true);
    expect(saved.apiKeyMasked).toBe('sk-1****cdef');

    const safe = sanitizeDeviceConfigForClient(saved);
    expect(safe.apiKey).toBeUndefined();
    expect(safe.apiKeyMasked).toBe('sk-1****cdef');

    // Role can switch freely to this custom API engine
    const switched = updateSpecialistProfile(
      repo,
      'architect',
      { engine: 'deepseek-prod', model: 'deepseek-reasoner' },
      vault,
    );
    expect(switched.engine).toBe('deepseek-prod');
    expect(switched.model).toBe('deepseek-reasoner');

    // Deleting custom engine succeeds while deterministic remains protected
    expect(repo.deleteDeviceEngine('deepseek-prod')).toBe(true);
    expect(() => repo.deleteDeviceEngine('deterministic')).toThrow();
    repo.close();
  });
});
