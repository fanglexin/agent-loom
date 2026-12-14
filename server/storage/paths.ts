import path from 'node:path';
import { fileURLToPath } from 'node:url';

const _pathsFile = fileURLToPath(import.meta.url);
const _pathsDir = path.dirname(_pathsFile);

const envProjectRoot =
  process.env.AGENTLOOM_ROOT || process.env.WORTHYHALL_ROOT || process.env.AGENT_GUILD_ROOT;
export const PROJECT_ROOT = envProjectRoot
  ? path.resolve(envProjectRoot)
  : path.resolve(_pathsDir, '../..');

export interface GuildPaths {
  projectRoot: string;
  dataDir: string;
  dbDir: string;
  dbPath: string;
  backupsDir: string;
  archivesDir: string;
  legacySpecialistsFile: string;
  legacyWorkflowsFile: string;
  legacyLessonsFile: string;
  legacyHardGatesFile: string;
  legacyRunsDir: string;
}

export function resolveGuildPaths(customDataDir?: string): GuildPaths {
  const dataDir = path.resolve(
    customDataDir ||
      process.env.AGENTLOOM_DATA_DIR ||
      process.env.WORTHYHALL_DATA_DIR ||
      process.env.AGENT_GUILD_DATA_DIR ||
      path.join(PROJECT_ROOT, 'data'),
  );
  const dbDir = path.join(dataDir, 'db');
  return {
    projectRoot: PROJECT_ROOT,
    dataDir,
    dbDir,
    dbPath: path.join(dbDir, 'guild.db'),
    backupsDir: path.join(dbDir, 'backups'),
    archivesDir: path.join(dataDir, 'archives'),
    legacySpecialistsFile: path.join(PROJECT_ROOT, 'specialists', 'registry.json'),
    legacyWorkflowsFile: path.join(PROJECT_ROOT, 'workflows', 'workflows.json'),
    legacyLessonsFile: path.join(PROJECT_ROOT, 'memory', 'lessons.json'),
    legacyHardGatesFile: path.join(PROJECT_ROOT, 'memory', 'hard-gates.json'),
    legacyRunsDir: path.join(PROJECT_ROOT, 'runs'),
  };
}
