import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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
import { migrateLegacyJsonIfNeeded } from '../server/storage/migrateFromJson.js';
import { SqliteGuildRepository } from '../server/storage/sqliteRepository.js';
import { prepareStreamingMarkdown } from '../src/utils/markdown.js';

const tempDirs: string[] = [];

function createIsolatedEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-guild-v3-test-'));
  tempDirs.push(dir);
  const repo = new SqliteGuildRepository(dir);
  const vault = new ArchiveVault(repo.paths.archivesDir);
  const migration = migrateLegacyJsonIfNeeded(repo, vault);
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
  it('losslessly migrates legacy JSON into SQLite WAL + ArchiveVault with persona names and zero attempt truncation', () => {
    const { repo, migration } = createIsolatedEnv();
    expect(migration.skipped).toBe(false);
    expect(migration.specialistsImported).toBeGreaterThanOrEqual(8);

    const chief = repo.getSpecialist('chief-interviewer');
    expect(chief).toBeDefined();
    expect(chief?.personaName).toBe('严衡 · 主考官');
    expect(chief?.interviewHistory.length).toBeGreaterThanOrEqual(1);

    // Check permanent Markdown archive files were created
    const manualPath = path.join(repo.paths.archivesDir, 'knowledge', 'specialists', 'chief-interviewer.md');
    expect(fs.existsSync(manualPath)).toBe(true);

    const info = repo.getStorageInfo();
    expect(info.migratedFromLegacy).toBe(true);
    expect(info.counts.specialists).toBeGreaterThanOrEqual(8);
    repo.close();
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

    const protectedDel = removeSpecialistRole(repo, 'chief-interviewer');
    expect(protectedDel.ok).toBe(false);

    const delRes = removeSpecialistRole(repo, cloned.specialist!.id);
    expect(delRes.ok).toBe(true);
    expect(delRes.removedNodes).toBe(1);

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
      { engineA: 'antigravity', engineB: 'codex', dryRun: true },
      vault,
    );
    expect(pk.ok).toBe(true);
    expect(repo.listInterviewAttempts('architect').length).toBeGreaterThanOrEqual(3);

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
});
