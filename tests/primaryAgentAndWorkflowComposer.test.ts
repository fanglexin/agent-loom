import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  commitGeneratedWorkflow,
  planWorkflowDag,
  planWorkflowRoles,
} from '../server/domains/workflowGeneratorService.js';
import { EngineRegistry } from '../server/engines/registry.js';
import type { IEngineAdapter } from '../server/engines/types.js';
import { createGuildServer } from '../server/index.js';
import { ArchiveVault } from '../server/storage/archiveVault.js';
import { SqliteGuildRepository } from '../server/storage/sqliteRepository.js';

const tempDirs: string[] = [];

function createTestEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-guild-primary-test-'));
  tempDirs.push(dir);
  const repo = new SqliteGuildRepository(dir);
  const vault = new ArchiveVault(repo.paths.archivesDir);
  const mockOpenAiAdapter: IEngineAdapter = {
    engine: 'openai-compatible',
    displayName: 'Mock OpenAI Compatible',
    supportsStreaming: true,
    async probe(cfg) {
      return {
        available: Boolean(cfg?.baseUrl),
        binary: cfg?.baseUrl || null,
        version: 'mock-api',
      };
    },
    async execute(req) {
      return {
        exitCode: 0,
        stdout: `OK from ${req.engine}/${req.model}`,
        stderr: '',
        durationMs: 12,
        thinking: '',
        traceEvents: [],
      };
    },
  };
  const engines = new EngineRegistry([mockOpenAiAdapter]);
  return { repo, vault, engines };
}

afterEach(() => {
  for (const d of tempDirs.splice(0)) {
    try {
      fs.rmSync(d, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

describe('Primary Agent & Two-Step One-Sentence Workflow Composer', () => {
  it('resolves primary engine dynamically when switched without editing specialist profiles', async () => {
    const { repo, engines } = createTestEnv();
    try {
      repo.upsertDeviceEngine({
        engine: 'deepseek-api',
        displayName: 'DeepSeek API',
        adapterKind: 'openai-compatible',
        baseUrl: 'https://api.deepseek.com/v1',
        apiKey: 'sk-test-1',
        defaultModel: 'deepseek-reasoner',
        defaultTimeoutSec: 120,
        maxConcurrency: 2,
        supportsStreaming: true,
        enabled: true,
        source: 'api',
        updatedAt: new Date().toISOString(),
      });
      repo.upsertDeviceEngine({
        engine: 'qwen-api',
        displayName: 'Qwen API',
        adapterKind: 'openai-compatible',
        baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
        apiKey: 'sk-test-2',
        defaultModel: 'qwen-plus',
        defaultTimeoutSec: 120,
        maxConcurrency: 2,
        supportsStreaming: true,
        enabled: true,
        source: 'api',
        updatedAt: new Date().toISOString(),
      });

      // Set DeepSeek as Primary Agent
      repo.setPrimaryEngineId('deepseek-api');
      const r1 = await engines.resolveExecutionEngine('primary', repo);
      expect(r1.engine).toBe('deepseek-api');
      expect(r1.resolvedFromPrimary).toBe(true);

      // Switch Primary Agent to Qwen -> 'primary' automatically resolves to Qwen
      repo.setPrimaryEngineId('qwen-api');
      const r2 = await engines.resolveExecutionEngine('primary', repo);
      expect(r2.engine).toBe('qwen-api');
      expect(r2.resolvedFromPrimary).toBe(true);

      // Explicit independent engine override stays on DeepSeek
      const r3 = await engines.resolveExecutionEngine('deepseek-api', repo);
      expect(r3.engine).toBe('deepseek-api');
      expect(r3.resolvedFromPrimary).toBe(false);

      // Probe toolchain reflects primaryEngineId & capabilities
      const status = await engines.probeToolchain(repo.listDeviceEngines(), repo.getPrimaryEngineId());
      expect(status.primaryEngineId).toBe('qwen-api');
      const qwenHealth = status.engines.find((e) => e.engine === 'qwen-api');
      expect(qwenHealth?.isPrimary).toBe(true);
      expect(qwenHealth?.capabilities?.workspaceWrite).toBe(false);
    } finally {
      repo.close();
    }
  });

  it('plans roles (reusing existing first), plans default DAG, and commits hired + candidate new roles', async () => {
    const { repo, vault, engines } = createTestEnv();
    try {
      // Seed one existing specialist in repo
      repo.createSpecialist({
        id: 'existing-arch',
        personaName: '裴策 · 架构师',
        name: '系统架构师',
        roleTitle: 'System Architect',
        tagline: '负责高可用系统架构与接口契约设计',
        specialtyTags: ['架构设计', '权限控制'],
        color: '#0369a1',
        engine: 'primary',
        engineConfigured: true,
        model: 'default',
        effort: 'high',
        sandbox: 'read-only',
        version: 1,
        hireStatus: 'hired',
        allowedCapabilities: ['架构设计'],
        forbiddenCapabilities: [],
        inputArtifacts: [],
        outputArtifacts: [],
        systemPrompt: '架构师提示词',
        interviewCases: [],
        interviewHistory: [],
        upgradeLog: [],
      });

      // Step 1: Plan roles (dryRun fallback matches existing-arch)
      const rolePlan = await planWorkflowRoles(repo, engines, {
        idea: '做一个带权限控制的用户后台架构设计',
        dryRun: true,
      });
      expect(rolePlan.matchedRoles.some((m) => m.specialistId === 'existing-arch')).toBe(true);

      // Step 2: Confirm 1 existing + 2 new roles (one 一键上岗 hired, one 待面试上岗 candidate)
      const dagPlan = await planWorkflowDag(repo, engines, {
        idea: '做一个带权限控制的用户后台架构设计并压测',
        confirmedRoles: [
          {
            refId: 'existing-arch',
            isNew: false,
            name: '系统架构师',
            personaName: '裴策 · 架构师',
            roleTitle: 'System Architect',
            assignedDuty: '输出权限模型与接口契约',
            engine: 'primary',
          },
          {
            refId: 'new-role-1',
            isNew: true,
            name: '压测工程师',
            personaName: '崔衡 · 压测官',
            roleTitle: 'Performance Engineer',
            assignedDuty: '设计高并发压测方案',
            engine: 'primary',
            hireMode: 'hired',
          },
          {
            refId: 'new-role-2',
            isNew: true,
            name: '合规审计官',
            personaName: '沈砚 · 审计官',
            roleTitle: 'Compliance Auditor',
            assignedDuty: '审计权限越权边界',
            engine: 'primary',
            hireMode: 'candidate',
          },
        ],
        dryRun: true,
      });
      expect(dagPlan.nodes.length).toBe(3);
      expect(dagPlan.edges.length).toBe(2);

      // Step 3: Commit atomically
      const committed = commitGeneratedWorkflow(repo, vault, {
        name: dagPlan.name,
        description: dagPlan.description,
        entryMode: dagPlan.entryMode,
        newRoles: [
          {
            tempId: 'new-role-1',
            engine: 'primary',
            hireMode: 'hired',
            draft: {
              personaName: '崔衡 · 压测官',
              name: '压测工程师',
              roleTitle: 'Performance Engineer',
              tagline: '高并发压测',
              specialtyTags: ['压测'],
              color: '#0f766e',
              boundSkills: [],
              allowedCapabilities: ['压测'],
              forbiddenCapabilities: [],
              benchmarkPolicy: '高标准',
              outputContract: {
                audience: 'both',
                userGoal: '交付压测报告',
                nextSpecialistGoal: '交付瓶颈清单',
                requiredSections: ['报告'],
                qualityChecklist: ['可复现'],
              },
              resourceHints: [],
              systemPrompt: '你是压测工程师',
              interviewCases: [],
            },
          },
          {
            tempId: 'new-role-2',
            engine: 'primary',
            hireMode: 'candidate',
            draft: {
              personaName: '沈砚 · 审计官',
              name: '合规审计官',
              roleTitle: 'Compliance Auditor',
              tagline: '权限越权审计',
              specialtyTags: ['安全审计'],
              color: '#7c3aed',
              boundSkills: [],
              allowedCapabilities: ['审计'],
              forbiddenCapabilities: [],
              benchmarkPolicy: '高标准',
              outputContract: {
                audience: 'both',
                userGoal: '交付审计报告',
                nextSpecialistGoal: '交付整改清单',
                requiredSections: ['清单'],
                qualityChecklist: ['零遗漏'],
              },
              resourceHints: [],
              systemPrompt: '你是合规审计官',
              interviewCases: [],
            },
          },
        ],
        nodes: dagPlan.nodes,
        edges: dagPlan.edges,
      });

      expect(committed.createdSpecialists.length).toBe(2);
      expect(committed.createdSpecialists[0].hireStatus).toBe('hired');
      expect(committed.createdSpecialists[0].engine).toBe('primary');
      expect(committed.createdSpecialists[1].hireStatus).toBe('candidate');
      expect(committed.createdSpecialists[1].engine).toBe('primary');
      expect(committed.workflow.requireHiredOnly).toBe(false);
      expect(committed.workflow.nodes.length).toBe(3);
      expect(committed.workflow.nodes[0].specialistId).toBe('existing-arch');
      expect(committed.workflow.nodes[1].specialistId).toBe(committed.createdSpecialists[0].id);
      expect(committed.workflow.nodes[2].specialistId).toBe(committed.createdSpecialists[1].id);
    } finally {
      repo.close();
    }
  });

  it('serves all Primary Agent & two-step workflow composer HTTP routes without crashes', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-guild-http-e2e-'));
    tempDirs.push(dir);
    const { server, ctx } = createGuildServer(dir);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const base = `http://127.0.0.1:${port}`;

    try {
      // 1. Seeded specialists should all follow 'primary'
      const spsRes = await fetch(`${base}/api/specialists`);
      expect(spsRes.status).toBe(200);
      const sps = (await spsRes.json()) as Array<{ id: string; engine: string }>;
      expect(sps.length).toBeGreaterThan(0);
      expect(sps.every((s) => s.engine === 'primary')).toBe(true);

      // 2. Create API engine -> auto-promoted to Primary Agent
      const createEngRes = await fetch(`${base}/api/engines`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName: 'DeepSeek E2E',
          adapterKind: 'openai-compatible',
          baseUrl: 'https://api.deepseek.com/v1',
          apiKey: 'sk-e2e-test',
          defaultModel: 'deepseek-reasoner',
        }),
      });
      expect(createEngRes.status).toBe(201);
      const createdEng = (await createEngRes.json()) as { engine: string };

      // 3. Explicit setPrimaryEngine route
      const setPriRes = await fetch(`${base}/api/settings/primary-engine`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ engine: createdEng.engine }),
      });
      expect(setPriRes.status).toBe(200);
      const setPri = (await setPriRes.json()) as { ok: boolean; primaryEngineId: string };
      expect(setPri.ok).toBe(true);
      expect(setPri.primaryEngineId).toBe(createdEng.engine);

      // 3.5 Recruit a domain specialist so plan-roles can verify matching existing roles
      const recRes = await fetch(`${base}/api/specialists`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: '后端架构师',
          roleTitle: 'Backend Systems Architect',
          tagline: '负责权限控制与后台系统架构设计',
          engine: 'primary',
          hireStatus: 'hired',
        }),
      });
      expect(recRes.status).toBe(201);

      // 4. Step 1: plan-roles (dryRun)
      const rolesRes = await fetch(`${base}/api/workflows/plan-roles`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idea: '做一个带权限控制的用户后台架构设计与红队安全审计', dryRun: true }),
      });
      expect(rolesRes.status).toBe(200);
      const rolesPlan = (await rolesRes.json()) as {
        matchedRoles: Array<{ specialistId: string }>;
        proposedNewRoles: unknown[];
      };
      expect(rolesPlan.matchedRoles.length).toBeGreaterThan(0);

      // 5. Step 2: plan-dag (dryRun)
      const firstId = rolesPlan.matchedRoles[0].specialistId;
      const dagRes = await fetch(`${base}/api/workflows/plan-dag`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          idea: '做一个带权限控制的用户后台架构设计与红队安全审计',
          confirmedRoles: [
            {
              refId: firstId,
              isNew: false,
              name: '架构师',
              roleTitle: 'Architect',
              assignedDuty: '架构设计',
              engine: 'primary',
            },
          ],
          dryRun: true,
        }),
      });
      expect(dagRes.status).toBe(200);
      const dagPlan = (await dagRes.json()) as {
        name: string;
        description: string;
        nodes: unknown[];
        edges: unknown[];
      };
      expect(dagPlan.nodes.length).toBe(1);

      // 6. Step 3: commit-generated
      const commitRes = await fetch(`${base}/api/workflows/commit-generated`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: dagPlan.name,
          description: dagPlan.description,
          entryMode: 'requirement_composer',
          newRoles: [],
          nodes: dagPlan.nodes,
          edges: dagPlan.edges,
        }),
      });
      expect(commitRes.status).toBe(201);
      const committed = (await commitRes.json()) as { workflow: { id: string; requireHiredOnly: boolean } };
      expect(committed.workflow.id).toBeTruthy();
      expect(committed.workflow.requireHiredOnly).toBe(false);
    } finally {
      ctx.scheduler.stop();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      ctx.repo.close();
    }
  });
});
