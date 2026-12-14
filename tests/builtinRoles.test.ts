import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { composeSpecialistPrompt } from '../server/domains/promptBuilder.js';
import { removeSpecialistRole } from '../server/domains/specialistService.js';
import { BUILTIN_GENERAL_ROLES } from '../server/storage/builtinRoles.js';
import { SqliteGuildRepository } from '../server/storage/sqliteRepository.js';

const tempDirs: string[] = [];

function createTempRepo(): { dataDir: string; repo: SqliteGuildRepository } {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'worthyhall-builtin-roles-'));
  tempDirs.push(dataDir);
  const repo = new SqliteGuildRepository(dataDir);
  return { dataDir, repo };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Builtin general roles', () => {
  it('seeds all 8 general roles as hired with native lightweight promptMode', () => {
    const { repo } = createTempRepo();
    try {
      const specialists = repo.listSpecialists();
      const expectedIds = [
        'product-manager',
        'system-architect',
        'backend-engineer',
        'frontend-engineer',
        'ui-designer',
        'qa-engineer',
        'code-reviewer',
        'devops',
      ];
      expect(BUILTIN_GENERAL_ROLES).toHaveLength(8);
      for (const id of expectedIds) {
        const sp = specialists.find((item) => item.id === id);
        expect(sp, `Expected built-in role ${id} to exist`).toBeDefined();
        expect(sp!.hireStatus).toBe('hired');
        expect(sp!.promptMode).toBe('native');
        expect(sp!.boundSkills).toEqual([]);
        expect(sp!.systemPrompt.length).toBeLessThanOrEqual(260);
      }
    } finally {
      repo.close();
    }
  });

  it('allows deleting built-in roles and does not re-seed them on restart', () => {
    const { dataDir, repo } = createTempRepo();
    const res = removeSpecialistRole(repo, 'devops');
    expect(res.ok).toBe(true);
    expect(repo.getSpecialist('devops')).toBeUndefined();
    repo.close();

    // Reopen the same SQLite DB to simulate app restart
    const reopened = new SqliteGuildRepository(dataDir);
    try {
      expect(reopened.getSpecialist('devops')).toBeUndefined();
      expect(reopened.getSpecialist('frontend-engineer')).toBeDefined();
    } finally {
      reopened.close();
    }
  });

  it('keeps prompt injection compact in native mode without heavy structured boilerplate', () => {
    const { repo } = createTempRepo();
    try {
      const backend = repo.getSpecialist('backend-engineer')!;
      const prompt = composeSpecialistPrompt(backend, '实现分页查询接口');
      expect(prompt).toContain('后端开发工程师');
      expect(prompt).toContain('实现分页查询接口');
      expect(prompt).not.toContain('目标结果契约');
      expect(prompt).not.toContain('行业标杆策略');
      expect(prompt).not.toContain('<resource_request>');
      expect(prompt.length).toBeLessThan(400);
    } finally {
      repo.close();
    }
  });
});
