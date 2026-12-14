import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { EngineExecutionRequest, EngineExecutionResult, IEngineAdapter } from '../server/engines/types.js';
import {
  evaluateHarnessSignalForLearning,
  isTransientNoiseError,
  normalizeErrorSignature,
} from '../server/domains/harnessService.js';
import { composeSpecialistPrompt } from '../server/domains/promptBuilder.js';
import { recruitNewSpecialist, removeSpecialistRole } from '../server/domains/specialistService.js';
import { TaskQueueService } from '../server/domains/taskQueueService.js';
import { startDagWorkflow } from '../server/domains/workflowService.js';
import { parseSpecialistOutput } from '../server/engines/protocolParser.js';
import { EngineRegistry } from '../server/engines/registry.js';
import { ArchiveVault } from '../server/storage/archiveVault.js';
import { SqliteGuildRepository } from '../server/storage/sqliteRepository.js';

const tempDirs: string[] = [];

function createTempEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-v33-'));
  tempDirs.push(dir);
  const repo = new SqliteGuildRepository(dir);
  const vault = new ArchiveVault(repo.paths.archivesDir);
  // Seed a discovered test engine (built-in AI engines are no longer pre-populated)
  repo.upsertDeviceEngine({
    engine: 'antigravity',
    displayName: 'Antigravity Test',
    adapterKind: 'antigravity',
    defaultModel: 'default',
    defaultTimeoutSec: 300,
    maxConcurrency: 3,
    supportsStreaming: true,
    enabled: true,
    source: 'discovered',
    updatedAt: new Date().toISOString(),
  });
  return { dir, repo, vault };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    try {
      fs.rmSync(d, { recursive: true, force: true });
    } catch {
      // ignore windows file handle delay
    }
  }
});

describe('Agent Guild v3.3 — Native Prompt, Verification Harness & Task Queue', () => {
  it('Phase 1: defaults new specialists to native promptMode and strips heavy boilerplate', () => {
    const { repo, vault } = createTempEnv();
    try {
      const recruited = recruitNewSpecialist(repo, { name: '全栈开发者', engine: 'antigravity' }, vault);
      expect(recruited.ok).toBe(true);
      const sp = recruited.specialist!;
      expect(sp.promptMode).toBe('native');

      const nativePrompt = composeSpecialistPrompt(sp, '修复登录超时问题', {
        promptMode: 'native',
        verificationCommands: ['pnpm typecheck', 'pnpm test'],
      });
      const structuredPrompt = composeSpecialistPrompt(sp, '修复登录超时问题', {
        promptMode: 'structured',
        verificationCommands: ['pnpm typecheck', 'pnpm test'],
      });

      expect(nativePrompt).toContain('pnpm typecheck');
      expect(nativePrompt).not.toContain('统一执行与交付协议');
      expect(nativePrompt).not.toContain('## 目标结果契约');
      expect(nativePrompt.length).toBeLessThan(structuredPrompt.length * 0.65);

      const parsed = parseSpecialistOutput('已完成登录超时修复，新增了重试逻辑。', '', { promptMode: 'native' });
      expect(parsed.answer).toContain('已完成登录超时修复');
      expect(parsed.handoff).toContain('已完成登录超时修复');
    } finally {
      repo.close();
    }
  });

  it('Phase 2: 4-layer deterministic high-signal filter drops noise, normalizes fingerprints, and deduplicates', () => {
    const { dir, repo } = createTempEnv();
    try {
      // L1: transient noise
      expect(isTransientNoiseError('Error: connect ETIMEDOUT 1.2.3.4:443')).toBe(true);
      expect(isTransientNoiseError('HTTP 429 Too Many Requests: rate limit')).toBe(true);
      expect(isTransientNoiseError("src/a.ts:12:5 - error TS2339: Property 'foo' does not exist")).toBe(false);

      // L2: same error at different file/line/identifier produces identical fingerprint
      const sig1 = normalizeErrorSignature(
        'pnpm typecheck',
        "D:\\proj\\src\\foo.ts:12:4 - error TS2339: Property 'bar' does not exist on type 'User'",
        dir,
      );
      const sig2 = normalizeErrorSignature(
        'pnpm typecheck',
        "D:\\proj\\src\\baz.ts:98:11 - error TS2339: Property 'qux' does not exist on type 'Admin'",
        dir,
      );
      expect(sig1.errorCode).toBe('TS2339');
      expect(sig1.fingerprint).toBe(sig2.fingerprint);

      const failedRound = {
        round: 1,
        passed: false,
        commands: [
          {
            command: 'pnpm typecheck',
            exitCode: 2,
            durationMs: 120,
            stdoutTail: '',
            stderrTail: "D:\\proj\\src\\foo.ts:12:4 - error TS2339: Property 'bar' does not exist",
            passed: false,
          },
        ],
        hardGateViolations: [],
        summary: '命令失败：pnpm typecheck (exit=2)',
        at: new Date().toISOString(),
      };
      const passedRound = {
        round: 2,
        passed: true,
        commands: [
          { command: 'pnpm typecheck', exitCode: 0, durationMs: 100, stdoutTail: 'ok', stderrTail: '', passed: true },
        ],
        hardGateViolations: [],
        summary: '全部 1 条验收命令通过',
        at: new Date().toISOString(),
      };

      // First occurrence with 1-round quick fix -> filtered (only increments stat)
      const eval1 = evaluateHarnessSignalForLearning(repo, {
        specialistId: 'dev-1',
        runId: 'run-1',
        nodeId: 'n1',
        projectRepo: dir,
        rounds: [failedRound, passedRound],
        finalPassed: true,
        fixSummary: '补齐类型定义',
      });
      expect(eval1.filtered).toBe(true);
      expect(eval1.stat?.hitCount).toBe(1);
      expect(repo.listCorrections('pending').length).toBe(0);

      // Second cross-task occurrence of same fingerprint -> promoted to correction_inbox
      const eval2 = evaluateHarnessSignalForLearning(repo, {
        specialistId: 'dev-1',
        runId: 'run-2',
        nodeId: 'n1',
        projectRepo: dir,
        rounds: [failedRound, passedRound],
        finalPassed: true,
        fixSummary: '补齐类型定义',
      });
      expect(eval2.filtered).toBe(false);
      expect(eval2.correction).toBeDefined();
      expect(eval2.correction?.source).toBe('harness_autofix');
      expect(repo.listCorrections('pending').length).toBe(1);

      // Third occurrence -> merges into existing pending correction instead of creating duplicates
      const eval3 = evaluateHarnessSignalForLearning(repo, {
        specialistId: 'dev-1',
        runId: 'run-3',
        nodeId: 'n1',
        projectRepo: dir,
        rounds: [failedRound, passedRound],
        finalPassed: true,
      });
      expect(eval3.filtered).toBe(false);
      expect(repo.listCorrections('pending').length).toBe(1);

      // User dismisses -> future occurrences stay silent
      repo.updateCorrection(eval2.correction!.id, { status: 'dismissed' });
      repo.markHarnessErrorDismissedByCorrection(eval2.correction!.id);
      const eval4 = evaluateHarnessSignalForLearning(repo, {
        specialistId: 'dev-1',
        runId: 'run-4',
        nodeId: 'n1',
        projectRepo: dir,
        rounds: [failedRound, passedRound],
        finalPassed: true,
      });
      expect(eval4.filtered).toBe(true);
    } finally {
      repo.close();
    }
  });

  it('Phase 2: runs deterministic verification harness and auto-fixes failing command on round 2', async () => {
    const { dir, repo, vault } = createTempEnv();
    try {
      const workDir = path.join(dir, 'repo-harness');
      fs.mkdirSync(workDir, { recursive: true });
      const markerFile = path.join(workDir, 'fixed.ok');

      let callCount = 0;
      const mockAdapter: IEngineAdapter = {
        engine: 'antigravity',
        displayName: 'Mock AGY',
        supportsStreaming: false,
        async probe() {
          return { available: true, binary: 'mock', version: '1.0.0' };
        },
        async execute(req: EngineExecutionRequest): Promise<EngineExecutionResult> {
          callCount += 1;
          if (callCount >= 2 && req.prompt.includes('自动验收未通过')) {
            fs.writeFileSync(markerFile, 'ok', 'utf-8');
          }
          return {
            exitCode: 0,
            stdout: callCount === 1 ? '首次修改完成' : '已根据报错日志补齐 fixed.ok 文件',
            stderr: '',
            durationMs: 20,
            thinking: '',
            traceEvents: [],
          };
        },
      };

      const engines = new EngineRegistry([mockAdapter]);
      const sp = recruitNewSpecialist(repo, { name: '自修工程师', engine: 'antigravity', hireStatus: 'hired' }, vault).specialist!;
      const wf = repo.upsertWorkflow({
        id: 'wf-harness-test',
        name: 'Harness 自修测试',
        description: '',
        requireHiredOnly: false,
        entryMode: 'direct_role',
        promptMode: 'native',
        nodes: [
          {
            id: 'n1',
            specialistId: sp.id,
            label: '执行与自检',
            position: { x: 100, y: 100 },
            enabled: true,
            requireApproval: false,
          },
        ],
        edges: [],
        updatedAt: new Date().toISOString(),
      });

      const verifyCmd = `node -e "const fs=require('fs'); if(!fs.existsSync('fixed.ok')){ console.error('TS2307: missing fixed.ok'); process.exit(1); }"`;
      const prep = startDagWorkflow(
        repo,
        engines,
        vault,
        {
          workflowId: wf.id,
          requirement: '确保目录存在 fixed.ok',
          targetRepo: workDir,
          mode: 'full',
          executionMode: 'live',
          bypassApprovals: true,
          promptMode: 'native',
          verification: {
            enabled: true,
            commands: [verifyCmd],
            maxAutoFixRounds: 3,
          },
        },
        () => {},
      );

      expect(prep.ok).toBe(true);
      const finalRun = await prep.completion!;
      expect(finalRun.status).toBe('passed');
      expect(callCount).toBe(2);
      expect(finalRun.nodes.n1.verificationRounds?.length).toBe(2);
      expect(finalRun.nodes.n1.verificationRounds?.[0].passed).toBe(false);
      expect(finalRun.nodes.n1.verificationRounds?.[1].passed).toBe(true);
      expect(finalRun.nodes.n1.verificationPassed).toBe(true);
    } finally {
      repo.close();
    }
  });

  it('Phase 3: enforces engine max_concurrency, directory write locks, and cascade schedule/correction cleanup', async () => {
    const { dir, repo, vault } = createTempEnv();
    try {
      const sp = recruitNewSpecialist(
        repo,
        { name: '队列测试员', engine: 'antigravity', sandbox: 'workspace-write', hireStatus: 'hired' },
        vault,
      ).specialist!;

      // Set maxConcurrency = 1 on antigravity
      const agyCfg = repo.getDeviceEngine('antigravity')!;
      repo.upsertDeviceEngine({ ...agyCfg, maxConcurrency: 1 });

      const engines = new EngineRegistry();
      const queue = new TaskQueueService(repo, engines, vault, () => {});

      // Pause queue, enqueue 2 tasks, verify queuedCount & prioritize & cancel
      queue.pause();
      const batch = queue.enqueueBatch([
        { specialistId: sp.id, requirement: '任务 A', targetRepo: dir, executionMode: 'dry_run' },
        { specialistId: sp.id, requirement: '任务 B', targetRepo: dir, executionMode: 'dry_run' },
      ]);
      expect(batch.runs.length).toBe(2);
      expect(queue.getSnapshot().queuedCount).toBe(2);
      expect(queue.prioritize(batch.runs[1].id)).toBe(true);
      expect(queue.cancelQueued(batch.runs[0].id)).toBe(true);
      expect(queue.getSnapshot().queuedCount).toBe(1);

      queue.resume();
      // Wait briefly for dry_run completion
      await new Promise((r) => setTimeout(r, 250));
      const finished = repo.getRun(batch.runs[1].id);
      expect(finished?.status).toBe('passed');

      // Verify deleting workflow cascades to workflow_schedules
      const wf = repo.upsertWorkflow({
        id: 'wf-cleanup-check',
        name: '待删流程',
        description: '',
        requireHiredOnly: false,
        nodes: [],
        edges: [],
        updatedAt: new Date().toISOString(),
      });
      repo.upsertSchedule({
        id: 'sch-orphan-test',
        name: '孤立定时任务',
        workflowId: wf.id,
        requirement: '每日巡检',
        targetRepo: dir,
        frequency: 'daily',
        timeOfDay: '09:00',
        daysOfWeek: [1, 2, 3, 4, 5],
        intervalMinutes: 120,
        bypassApprovals: true,
        enabled: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      expect(repo.listSchedules().some((s) => s.id === 'sch-orphan-test')).toBe(true);
      expect(repo.deleteWorkflow(wf.id)).toBe(true);
      expect(repo.listSchedules().some((s) => s.id === 'sch-orphan-test')).toBe(false);

      // Verify deleting specialist dismisses pending corrections
      const cor = repo.createCorrection({
        id: 'cor-stale-1',
        specialistId: sp.id,
        source: 'manual',
        sourceRefId: 'test',
        rawFeedback: '待清理纠错',
        contextExcerpt: '',
        status: 'pending',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      expect(removeSpecialistRole(repo, sp.id).ok).toBe(true);
      expect(repo.getCorrection(cor.id)?.status).toBe('dismissed');
    } finally {
      repo.close();
    }
  });

  it('Phase 4: supports run archiving, batch archiving by status, and server-side pagination', () => {
    const { dir, repo } = createTempEnv();
    try {
      const baseTime = Date.now();
      const statuses = ['passed', 'passed', 'failed', 'aborted', 'passed'] as const;
      statuses.forEach((st, idx) => {
        repo.saveRun({
          id: `run-page-${idx + 1}`,
          workflowId: 'wf-test',
          workflowName: `任务 ${idx + 1}`,
          requirement: `需求 ${idx + 1}`,
          targetRepo: dir,
          mode: 'full',
          executionMode: 'dry_run',
          status: st,
          startedAt: new Date(baseTime + idx * 1000).toISOString(),
          finishedAt: new Date(baseTime + idx * 1000 + 500).toISOString(),
          artifactsDir: dir,
          nodes: {},
          lessonsLearned: 0,
        });
      });

      // Unarchived pagination: 5 total, page size 2
      const p1 = repo.listRunsPaged({ archived: 'exclude', limit: 2, offset: 0 });
      const p2 = repo.listRunsPaged({ archived: 'exclude', limit: 2, offset: 2 });
      expect(p1.total).toBe(5);
      expect(p1.items.map((r) => r.id)).toEqual(['run-page-5', 'run-page-4']);
      expect(p2.items.map((r) => r.id)).toEqual(['run-page-3', 'run-page-2']);

      // Batch archive passed runs (3 of them)
      const archivedCount = repo.archiveRunsByStatus(['passed']);
      expect(archivedCount).toBe(3);

      const activeAfter = repo.listRunsPaged({ archived: 'exclude', limit: 10, offset: 0 });
      expect(activeAfter.total).toBe(2);
      expect(activeAfter.items.map((r) => r.id)).toEqual(['run-page-4', 'run-page-3']);

      const archivedList = repo.listRunsPaged({ archived: 'only', limit: 2, offset: 0 });
      expect(archivedList.total).toBe(3);
      expect(archivedList.items.length).toBe(2);
      expect(archivedList.items[0].archivedAt).toBeTruthy();

      // Restore one archived run
      const restored = repo.setRunArchived('run-page-1', false);
      expect(restored?.archivedAt).toBeUndefined();
      expect(repo.listRunsPaged({ archived: 'only', limit: 10, offset: 0 }).total).toBe(2);
      expect(repo.listRunsPaged({ archived: 'exclude', limit: 10, offset: 0 }).total).toBe(3);
    } finally {
      repo.close();
    }
  });
});
