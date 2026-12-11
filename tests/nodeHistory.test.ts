import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { WorkflowRunRecord } from '../shared/types.js';
import { SqliteGuildRepository } from '../server/storage/sqliteRepository.js';

const tempDirs: string[] = [];

function createTempRepo(): SqliteGuildRepository {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-guild-history-'));
  tempDirs.push(dir);
  return new SqliteGuildRepository(dir);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup race on windows
    }
  }
});

describe('SqliteGuildRepository.listNodeExecutionHistory', () => {
  it('returns executed runs in descending order and filters unstarted pending nodes and dry runs', () => {
    const repo = createTempRepo();
    try {
      const mkRun = (overrides: Partial<WorkflowRunRecord>): WorkflowRunRecord => ({
        id: 'run-1',
        workflowId: 'wf-main',
        workflowName: '研发交付流',
        requirement: '需求 1',
        targetRepo: 'D:/repo',
        mode: 'full',
        executionMode: 'live',
        status: 'passed',
        startedAt: '2026-12-08T10:00:00.000Z',
        finishedAt: '2026-12-08T10:01:00.000Z',
        artifactsDir: 'D:/repo/runs/run-1',
        lessonsLearned: 0,
        nodes: {},
        ...overrides,
      });

      // Run 1: executed live run
      repo.saveRun(
        mkRun({
          id: 'run-1',
          requirement: '第一次正式需求',
          startedAt: '2026-12-08T09:00:00.000Z',
          nodes: {
            'n-arch': {
              nodeId: 'n-arch',
              specialistId: 'sp-arch',
              label: '架构师',
              engine: 'antigravity',
              status: 'passed',
              startedAt: '2026-12-08T09:00:05.000Z',
              finishedAt: '2026-12-08T09:00:20.000Z',
              durationMs: 15000,
              injectedLessonIds: [],
              outputPreview: '第一次架构方案输出',
            },
          },
        }),
      );

      // Run 2: dry_run
      repo.saveRun(
        mkRun({
          id: 'run-2',
          requirement: '模拟校验',
          executionMode: 'dry_run',
          startedAt: '2026-12-08T10:00:00.000Z',
          nodes: {
            'n-arch': {
              nodeId: 'n-arch',
              specialistId: 'sp-arch',
              label: '架构师',
              engine: 'antigravity',
              status: 'passed',
              startedAt: '2026-12-08T10:00:02.000Z',
              finishedAt: '2026-12-08T10:00:03.000Z',
              durationMs: 1000,
              injectedLessonIds: [],
              outputPreview: '模拟输出',
            },
          },
        }),
      );

      // Run 3: n-arch never started (remained pending) -> should be excluded
      repo.saveRun(
        mkRun({
          id: 'run-3',
          requirement: '未到达该节点',
          status: 'failed',
          startedAt: '2026-12-08T11:00:00.000Z',
          nodes: {
            'n-arch': {
              nodeId: 'n-arch',
              specialistId: 'sp-arch',
              label: '架构师',
              engine: 'antigravity',
              status: 'pending',
              injectedLessonIds: [],
              outputPreview: '',
            },
          },
        }),
      );

      // Run 4: newer live run with human edit
      repo.saveRun(
        mkRun({
          id: 'run-4',
          requirement: '第二次正式需求',
          startedAt: '2026-12-08T12:00:00.000Z',
          nodes: {
            'n-arch': {
              nodeId: 'n-arch',
              specialistId: 'sp-arch',
              label: '架构师',
              engine: 'codex',
              status: 'passed',
              humanEdited: true,
              revisionCount: 1,
              startedAt: '2026-12-08T12:00:10.000Z',
              finishedAt: '2026-12-08T12:00:35.000Z',
              durationMs: 25000,
              injectedLessonIds: [],
              outputPreview: '第二次架构方案输出',
            },
          },
        }),
      );

      // Run 5: different workflow -> should not appear
      repo.saveRun(
        mkRun({
          id: 'run-5',
          workflowId: 'wf-other',
          requirement: '其他流程需求',
          startedAt: '2026-12-08T13:00:00.000Z',
          nodes: {
            'n-arch': {
              nodeId: 'n-arch',
              specialistId: 'sp-arch',
              label: '架构师',
              engine: 'antigravity',
              status: 'passed',
              startedAt: '2026-12-08T13:00:05.000Z',
              injectedLessonIds: [],
              outputPreview: '其他流程输出',
            },
          },
        }),
      );

      const all = repo.listNodeExecutionHistory({
        workflowId: 'wf-main',
        nodeId: 'n-arch',
        includeDryRun: true,
      });
      expect(all.map((i) => i.runId)).toEqual(['run-4', 'run-2', 'run-1']);
      expect(all[0].requirement).toBe('第二次正式需求');
      expect(all[0].node.humanEdited).toBe(true);
      expect(all[0].node.revisionCount).toBe(1);

      const liveOnly = repo.listNodeExecutionHistory({
        workflowId: 'wf-main',
        nodeId: 'n-arch',
        includeDryRun: false,
      });
      expect(liveOnly.map((i) => i.runId)).toEqual(['run-4', 'run-1']);
    } finally {
      repo.close();
    }
  });

  it('filters workflow runs by workflowId, keyword q, status, and includeDryRun', () => {
    const repo = createTempRepo();
    try {
      const mkRun = (overrides: Partial<WorkflowRunRecord>): WorkflowRunRecord => ({
        id: 'run-a',
        workflowId: 'wf-main',
        workflowName: '主流程',
        requirement: '实现登录页双因素认证',
        targetRepo: 'D:/repo/auth',
        mode: 'full',
        executionMode: 'live',
        status: 'passed',
        startedAt: '2026-12-08T10:00:00.000Z',
        finishedAt: '2026-12-08T10:01:00.000Z',
        artifactsDir: 'D:/repo/runs/run-a',
        lessonsLearned: 0,
        nodes: {},
        ...overrides,
      });

      repo.saveRun(mkRun({ id: 'run-a', startedAt: '2026-12-08T09:00:00.000Z' }));
      repo.saveRun(
        mkRun({
          id: 'run-b',
          requirement: '支付回调重试机制',
          executionMode: 'dry_run',
          status: 'passed',
          startedAt: '2026-12-08T10:00:00.000Z',
        }),
      );
      repo.saveRun(
        mkRun({
          id: 'run-c',
          requirement: '支付回调异常排查',
          status: 'failed',
          startedAt: '2026-12-08T11:00:00.000Z',
        }),
      );
      repo.saveRun(
        mkRun({
          id: 'run-d',
          workflowId: 'wf-other',
          requirement: '支付网关改造',
          status: 'waiting_approval',
          startedAt: '2026-12-08T12:00:00.000Z',
        }),
      );

      expect(repo.listRuns({ workflowId: 'wf-main' }).map((r) => r.id)).toEqual([
        'run-c',
        'run-b',
        'run-a',
      ]);
      expect(
        repo.listRuns({ workflowId: 'wf-main', includeDryRun: false }).map((r) => r.id),
      ).toEqual(['run-c', 'run-a']);
      expect(
        repo.listRuns({ workflowId: 'wf-main', q: '支付回调' }).map((r) => r.id),
      ).toEqual(['run-c', 'run-b']);
      expect(
        repo.listRuns({ workflowId: 'wf-main', status: 'failed_or_aborted' }).map((r) => r.id),
      ).toEqual(['run-c']);
      expect(repo.listRuns({ status: 'action' }).map((r) => r.id)).toEqual(['run-d']);
    } finally {
      repo.close();
    }
  });
});
