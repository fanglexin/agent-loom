import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { InstalledSkillInfo } from '../../shared/types.js';
import { PROJECT_ROOT } from '../storage/paths.js';

function parseFrontmatter(content: string): { name?: string; description?: string; body: string } {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) return { body: content };
  const yaml = match[1];
  const body = match[2];

  let name: string | undefined;
  let description: string | undefined;

  const nameMatch = yaml.match(/^name:\s*["']?([^\r\n"']+)["']?\s*$/m);
  if (nameMatch) name = nameMatch[1].trim();

  const descBlock = yaml.match(/^description:\s*>-?\s*\r?\n((?:[ \t]+.*\r?\n?)+)/m);
  if (descBlock) {
    description = descBlock[1]
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .join(' ');
  } else {
    const descLine = yaml.match(/^description:\s*["']?([^\r\n]+?)["']?\s*$/m);
    if (descLine) description = descLine[1].trim();
  }

  return { name, description, body };
}

function scanSkillsDir(dir: string, source: InstalledSkillInfo['source']): InstalledSkillInfo[] {
  if (!fs.existsSync(dir)) return [];
  const found: InstalledSkillInfo[] = [];
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  for (const ent of entries) {
    if (!ent.isDirectory() && !ent.isSymbolicLink()) continue;
    const skillMd = path.join(dir, ent.name, 'SKILL.md');
    if (!fs.existsSync(skillMd)) continue;
    try {
      const raw = fs.readFileSync(skillMd, 'utf-8');
      const fm = parseFrontmatter(raw);
      found.push({
        name: fm.name || ent.name,
        description: (fm.description || '').slice(0, 260),
        path: skillMd,
        source,
      });
    } catch {
      // skip unreadable skill
    }
  }
  return found;
}

export function discoverInstalledSkills(): InstalledSkillInfo[] {
  const home = os.homedir();
  const candidates: InstalledSkillInfo[] = [
    ...scanSkillsDir(path.join(home, '.gemini', 'config', 'skills'), 'gemini'),
    ...scanSkillsDir(path.join(home, '.agents', 'skills'), 'agents'),
    ...scanSkillsDir(path.join(PROJECT_ROOT, 'plugin', 'skills'), 'plugin'),
  ];

  const seen = new Map<string, InstalledSkillInfo>();
  for (const item of candidates) {
    if (!seen.has(item.name)) {
      seen.set(item.name, item);
    }
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function loadBoundSkillsPromptBlock(
  skillNames: string[] | undefined,
  maxCharsPerSkill: number = 2600,
): string {
  if (!skillNames || skillNames.length === 0) return '';
  const catalog = new Map(discoverInstalledSkills().map((s) => [s.name, s]));
  const blocks: string[] = [];

  for (const name of skillNames) {
    const info = catalog.get(name);
    if (!info || !fs.existsSync(info.path)) continue;
    try {
      const raw = fs.readFileSync(info.path, 'utf-8');
      const { body } = parseFrontmatter(raw);
      const clipped = body.trim().slice(0, maxCharsPerSkill);
      blocks.push(
        `### 已绑定技能：${info.name}\n${clipped}${body.length > maxCharsPerSkill ? '\n...[已节选核心规范]' : ''}`,
      );
    } catch {
      // ignore unreadable skill
    }
  }

  if (blocks.length === 0) return '';
  return `## 已绑定的专属 Skills（执行时必须遵循）\n\n${blocks.join('\n\n')}`;
}
