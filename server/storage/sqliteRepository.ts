import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import {
  CHIEF_INTERVIEWER_SYSTEM_PROMPT,
  isLegacyChiefInterviewerPrompt,
} from './builtinPrompts.js';
import { BUILTIN_GENERAL_ROLES } from './builtinRoles.js';
import type {
  BotChannelConfig,
  BotMessageRecord,
  BotRoomConfig,
  ConsultMessage,
  ConsultSession,
  CorrectionInboxItem,
  DagWorkflow,
  DeviceEngineConfig,
  EngineAdapterKind,
  EngineType,
  HardGateRule,
  HarnessErrorStat,
  InterviewAttempt,
  LessonRecord,
  NodeExecutionHistoryItem,
  NodeRunRecord,
  OutputContract,
  ProjectVerificationProfile,
  PromptMode,
  ResourceHint,
  SpecialistArtifactRecord,
  SpecialistProfile,
  StorageInfo,
  VerificationConfig,
  VerificationRoundResult,
  WorkflowRunRecord,
  WorkflowSchedule,
} from '../../shared/types.js';
import type { GuildPaths } from './paths.js';
import { resolveGuildPaths } from './paths.js';
import { AppError, type ArtifactFilter, type IGuildRepository } from './repository.js';

const _repoFile = fileURLToPath(import.meta.url);
const _repoDir = path.dirname(_repoFile);

const DEFAULT_DEVICE_ENGINES: Array<Omit<DeviceEngineConfig, 'updatedAt'>> = [
  {
    engine: 'deterministic',
    displayName: '确定性硬门禁引擎',
    adapterKind: 'deterministic',
    defaultModel: 'builtin',
    defaultTimeoutSec: 30,
    maxConcurrency: 4,
    supportsStreaming: false,
    enabled: true,
    source: 'builtin',
    notes: '零幻觉确定性规则扫描与构建门禁（系统内置）。',
  },
];

export function buildDefaultOutputContract(sp: { id: string; name: string; roleTitle: string }): OutputContract {
  const byId: Record<string, OutputContract> = {
    'chief-interviewer': {
      audience: 'user',
      userGoal: '交付客观可审计的候选专家量化得分卡、亮点、致命硬伤、追问陷阱题与定向升级处方（绝不越权录用）',
      nextSpecialistGoal: '如用户决定淘汰升级，提供精准的短板修补清单供下一代专家注入',
      requiredSections: ['量化得分与建议', '已验证亮点', '致命硬伤与盲区', '追问陷阱题与升级处方'],
      qualityChecklist: ['对标一线大厂百万级用户标准', '逐条引用作答证据', '不代替老板拍板'],
    },
    researcher: {
      audience: 'both',
      userGoal: '给出 2–3 个一线大厂百万级用户标杆方案的量化对比表、推荐取舍结论与关键风险提示',
      nextSpecialistGoal: '交付已选定标杆的架构范式、必须规避的反模式与待架构师冻结的边界清单',
      requiredSections: ['核心结论与推荐路线', '大厂标杆对比矩阵', '关键风险与边界', '下游专家交接包'],
      qualityChecklist: ['拒绝小众玩具参考', '明确说明取舍代价', '附可执行建议'],
    },
    architect: {
      audience: 'both',
      userGoal: '交付清晰可评审的系统架构图、数据/接口契约、状态机边界与验收清单',
      nextSpecialistGoal: '冻结文件归属、TypeScript/SQL 契约、状态转移表与各并行开发专家的精确实现边界',
      requiredSections: ['架构与模块划分', '数据与接口契约', '极端边界与兜底方案', '验收清单与下游交接包'],
      qualityChecklist: ['契约无二义性', '覆盖并发与脏数据', '无越界改动存量模块'],
    },
    'codex-redteam': {
      audience: 'both',
      userGoal: '交付按严重级别排序的红队漏洞与缺陷清单（精确到文件/场景/复现路径与修复建议）',
      nextSpecialistGoal: '若发现阻断级缺陷，通过 <peer_reject> 明确打回目标、必填修改项与复审验收标准',
      requiredSections: ['红队裁决结论', '阻断/高危缺陷清单', '边界与并发压力点', '下游修复或放行交接包'],
      qualityChecklist: ['物理只读不改代码', '每条缺陷有确凿依据', '阻断项给出明确修复红线'],
    },
    'domain-security': {
      audience: 'both',
      userGoal: '交付核心领域逻辑与安全防线的完整可运行代码、变更文件清单与单测验证结果',
      nextSpecialistGoal: '提供已实现接口签名、状态约束、自测命令与待 QA 重点验证的边界场景',
      requiredSections: ['实现摘要与变更文件', '核心逻辑与安全防线', '自测与验证证据', '下游专家交接包'],
      qualityChecklist: ['零硬编码密钥', '输入校验与错误恢复完备', '遵循既有架构风格'],
    },
    'ui-craft': {
      audience: 'both',
      userGoal: '交付高克制、高流畅度的交互与视觉实现（含空态/加载态/极端文本与响应式适配）',
      nextSpecialistGoal: '说明新增组件路径、交互状态入口与待 QA 浏览器验收的视觉/动效检查点',
      requiredSections: ['交互与视觉改动摘要', '关键工艺与极值态处理', '验证清单', '下游专家交接包'],
      qualityChecklist: ['禁止 transition: all', '支持 prefers-reduced-motion', '无横向溢出与视觉错位'],
    },
    'qa-craft-auditor': {
      audience: 'both',
      userGoal: '交付真实运行态验收报告（功能通过率、控制台/网络零报错证据、体验打分与未覆盖边界）',
      nextSpecialistGoal: '若存在阻断缺陷，通过 <peer_reject> 精准打回对应研发专家并附复现步骤；否则放行交付',
      requiredSections: ['验收结论与通过率', '实测证据与硬门禁结果', '发现问题与打回项', '交付放行交接包'],
      qualityChecklist: ['区分静态检查与实测证据', '零猜测未测项', '列出未覆盖边界'],
    },
  };
  return (
    byId[sp.id] || {
      audience: 'both',
      userGoal: `围绕「${sp.name}」职责，向用户交付结论清晰、证据扎实、可直接落地的标准 Markdown 成果`,
      nextSpecialistGoal: '通过 <handoff> 提供已冻结结论、关键产物路径与下一位专家必须继承的约束与待办',
      requiredSections: ['核心结论摘要', '可执行交付物', '风险边界与验收清单', '下游专家交接包'],
      qualityChecklist: ['自主优先，能自己做绝不反问琐碎问题', '无空话套话', '所有结论有据可查'],
    }
  );
}

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export class SqliteGuildRepository implements IGuildRepository {
  public readonly paths: GuildPaths;
  private readonly db: DatabaseSync;

  constructor(customDataDir?: string) {
    this.paths = resolveGuildPaths(customDataDir);
    fs.mkdirSync(this.paths.dbDir, { recursive: true });
    fs.mkdirSync(this.paths.backupsDir, { recursive: true });
    fs.mkdirSync(this.paths.archivesDir, { recursive: true });

    this.createDailyBackupIfNeeded();

    this.db = new DatabaseSync(this.paths.dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA busy_timeout = 5000;');

    const schemaPath = path.join(_repoDir, 'schema.sql');
    const schemaSql = fs.readFileSync(schemaPath, 'utf-8');
    this.db.exec(schemaSql);

    this.applyV31SchemaUpgrade();
    this.ensureDefaultDeviceEngines();
  }

  close(): void {
    this.db.close();
  }

  private createDailyBackupIfNeeded(): void {
    if (!fs.existsSync(this.paths.dbPath)) return;
    const stat = fs.statSync(this.paths.dbPath);
    if (stat.size === 0) return;

    const today = new Date().toISOString().slice(0, 10);
    const backupFile = path.join(this.paths.backupsDir, `guild-${today}.db`);
    if (!fs.existsSync(backupFile)) {
      try {
        fs.copyFileSync(this.paths.dbPath, backupFile);
      } catch {
        // non-fatal
      }
    }
  }

  private ensureColumn(table: string, column: string, definition: string): void {
    const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === column)) {
      this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  }

  /**
   * Idempotent lossless v3 -> v3.1 schema upgrade preserving 100% of existing user data.
   */
  private applyV31SchemaUpgrade(): void {
    this.ensureColumn('specialists', 'engine_configured', 'INTEGER NOT NULL DEFAULT 1');
    this.ensureColumn('specialists', 'output_contract_json', 'TEXT');
    this.ensureColumn('specialists', 'resource_hints_json', "TEXT NOT NULL DEFAULT '[]'");
    this.ensureColumn('specialists', 'default_working_dir', 'TEXT');
    this.ensureColumn('specialists', 'prompt_mode', "TEXT NOT NULL DEFAULT 'structured'");

    this.ensureColumn('workflows', 'entry_mode', "TEXT NOT NULL DEFAULT 'requirement_composer'");
    this.ensureColumn('workflows', 'prompt_mode', 'TEXT');
    this.ensureColumn('workflows', 'verification_json', 'TEXT');

    this.ensureColumn('workflow_runs', 'priority', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('workflow_runs', 'prompt_mode', 'TEXT');
    this.ensureColumn('workflow_runs', 'verification_json', 'TEXT');
    this.ensureColumn('workflow_runs', 'parent_batch_id', 'TEXT');
    this.ensureColumn('workflow_runs', 'queue_reason', 'TEXT');
    this.ensureColumn('workflow_runs', 'archived_at', 'TEXT');

    this.ensureColumn('lessons', 'module_key', 'TEXT');
    this.ensureColumn('correction_inbox', 'module_key', 'TEXT');

    this.ensureColumn('run_node_executions', 'module_key', 'TEXT');
    this.ensureColumn('run_node_executions', 'raw_output', 'TEXT');
    this.ensureColumn('run_node_executions', 'final_handoff', 'TEXT');
    this.ensureColumn('run_node_executions', 'human_edited', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('run_node_executions', 'human_edit_note', 'TEXT');
    this.ensureColumn('run_node_executions', 'pending_resource_request_json', 'TEXT');
    this.ensureColumn('run_node_executions', 'peer_reject_history_json', "TEXT NOT NULL DEFAULT '[]'");
    this.ensureColumn('run_node_executions', 'artifact_id', 'TEXT');
    this.ensureColumn('run_node_executions', 'resolved_working_dir', 'TEXT');
    this.ensureColumn('run_node_executions', 'verification_rounds_json', "TEXT NOT NULL DEFAULT '[]'");
    this.ensureColumn('run_node_executions', 'verification_passed', 'INTEGER');

    // v3.3: Dynamic Agent Hub (API+Key, Local Discovery, Custom CLI)
    this.ensureColumn('device_engines', 'adapter_kind', "TEXT NOT NULL DEFAULT 'antigravity'");
    this.ensureColumn('device_engines', 'provider_preset', 'TEXT');
    this.ensureColumn('device_engines', 'base_url', 'TEXT');
    this.ensureColumn('device_engines', 'api_key', 'TEXT');
    this.ensureColumn('device_engines', 'custom_args', 'TEXT');
    this.ensureColumn('device_engines', 'available_models_json', "TEXT NOT NULL DEFAULT '[]'");
    this.ensureColumn('device_engines', 'enabled_models_json', "TEXT NOT NULL DEFAULT '[]'");
    this.ensureColumn('device_engines', 'enabled', 'INTEGER NOT NULL DEFAULT 1');
    this.ensureColumn('device_engines', 'source', "TEXT NOT NULL DEFAULT 'builtin'");
    this.db.exec("UPDATE device_engines SET adapter_kind = 'codex' WHERE engine = 'codex' AND adapter_kind = 'antigravity';");
    this.db.exec("UPDATE device_engines SET adapter_kind = 'ocr' WHERE engine = 'ocr' AND adapter_kind = 'antigravity';");
    this.db.exec("UPDATE device_engines SET adapter_kind = 'deterministic' WHERE engine = 'deterministic' AND adapter_kind = 'antigravity';");

    this.db.exec('CREATE INDEX IF NOT EXISTS idx_lessons_module_tier ON lessons(module_key, tier);');

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS bot_channels (
        id TEXT PRIMARY KEY,
        platform TEXT NOT NULL,
        name TEXT NOT NULL,
        app_id TEXT NOT NULL,
        app_secret TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'disconnected',
        last_error TEXT,
        default_specialist_id TEXT,
        specialist_ids_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS bot_rooms (
        id TEXT PRIMARY KEY,
        channel_id TEXT NOT NULL,
        chat_id TEXT NOT NULL,
        chat_type TEXT NOT NULL,
        title TEXT NOT NULL,
        mode TEXT NOT NULL DEFAULT 'mention',
        specialist_ids_json TEXT NOT NULL DEFAULT '[]',
        default_specialist_id TEXT,
        max_discuss_rounds INTEGER NOT NULL DEFAULT 8,
        target_repo TEXT,
        sandbox TEXT NOT NULL DEFAULT 'read-only',
        admin_open_ids_json TEXT NOT NULL DEFAULT '[]',
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(channel_id, chat_id)
      );

      CREATE TABLE IF NOT EXISTS bot_messages (
        id TEXT PRIMARY KEY,
        room_id TEXT NOT NULL,
        platform_msg_id TEXT NOT NULL UNIQUE,
        root_id TEXT,
        parent_id TEXT,
        sender_type TEXT NOT NULL,
        sender_id TEXT NOT NULL,
        sender_name TEXT,
        specialist_id TEXT,
        content TEXT NOT NULL,
        engine TEXT,
        duration_ms INTEGER,
        status TEXT NOT NULL DEFAULT 'done',
        error_message TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_bot_messages_room_time ON bot_messages(room_id, created_at DESC);
    `);

    const channelCols = this.db.prepare('PRAGMA table_info(bot_channels)').all() as Array<{ name: string }>;
    if (!channelCols.some((c) => c.name === 'default_specialist_id')) {
      this.db.exec('ALTER TABLE bot_channels ADD COLUMN default_specialist_id TEXT;');
    }
    if (!channelCols.some((c) => c.name === 'specialist_ids_json')) {
      this.db.exec("ALTER TABLE bot_channels ADD COLUMN specialist_ids_json TEXT NOT NULL DEFAULT '[]';");
    }

    const roomCols = this.db.prepare('PRAGMA table_info(bot_rooms)').all() as Array<{ name: string }>;
    if (!roomCols.some((c) => c.name === 'sandbox')) {
      this.db.exec("ALTER TABLE bot_rooms ADD COLUMN sandbox TEXT NOT NULL DEFAULT 'read-only';");
    }

    if (!this.hasMigration('schema_v3_1')) {
      this.withTransaction(() => {
        // Upgrade default 150s timeouts to 300s for AGY & Codex
        this.db.exec(
          "UPDATE device_engines SET default_timeout_sec = 300 WHERE engine IN ('antigravity', 'codex') AND default_timeout_sec = 150;",
        );
        // Backfill default dual-audience outputContract on any existing specialist missing one
        const rows = this.db
          .prepare('SELECT id, name, role_title, output_contract_json FROM specialists')
          .all() as Array<{ id: string; name: string; role_title: string; output_contract_json: string | null }>;
        const upd = this.db.prepare('UPDATE specialists SET output_contract_json = ? WHERE id = ?');
        for (const r of rows) {
          if (!r.output_contract_json) {
            upd.run(
              JSON.stringify(buildDefaultOutputContract({ id: r.id, name: r.name, roleTitle: r.role_title })),
              r.id,
            );
          }
        }
        this.recordMigration('schema_v3_1');
      });
    }

    if (!this.hasMigration('schema_v3_4_primary_agent')) {
      this.withTransaction(() => {
        // Migrate existing unlocked antigravity roles to follow Primary Agent ('primary')
        this.db.exec(
          "UPDATE specialists SET engine = 'primary' WHERE engine = 'antigravity' AND locked_engine = 0;",
        );
        this.recordMigration('schema_v3_4_primary_agent');
      });
    }

    if (!this.hasMigration('schema_v3_5_clean_builtins')) {
      this.withTransaction(() => {
        // Remove all legacy built-in roles, retaining only chief-interviewer as hired
        this.db.exec("DELETE FROM specialists WHERE id != 'chief-interviewer';");
        this.db.exec("DELETE FROM interview_attempts WHERE specialist_id != 'chief-interviewer';");
        this.db.exec(
          "UPDATE specialists SET hire_status = 'hired', engine = 'primary', locked_engine = 0 WHERE id = 'chief-interviewer';",
        );
        // Remove legacy sample workflow referencing deleted built-in roles
        this.db.exec("DELETE FROM workflows WHERE id = 'wf-mx8k495c';");
        // Remove legacy built-in AI engines (AGY / Codex / OCR) so all AI engines are onboarded via Local Discovery or API
        this.db.exec(
          "DELETE FROM device_engines WHERE engine IN ('antigravity', 'codex', 'ocr') AND source = 'builtin';",
        );
        // Clear primary_engine_id if it now points to a removed engine
        const primaryRow = this.db
          .prepare("SELECT value FROM app_settings WHERE key = 'primary_engine_id'")
          .get() as { value?: string } | undefined;
        if (primaryRow?.value) {
          const exists = this.db
            .prepare('SELECT 1 FROM device_engines WHERE engine = ?')
            .get(primaryRow.value);
          if (!exists) {
            this.db.prepare("DELETE FROM app_settings WHERE key = 'primary_engine_id'").run();
          }
        }
        this.recordMigration('schema_v3_5_clean_builtins');
      });
    }

    if (!this.hasMigration('schema_v3_6_chief_interviewer_prompt')) {
      this.withTransaction(() => {
        const chiefRow = this.db
          .prepare("SELECT system_prompt FROM specialists WHERE id = 'chief-interviewer'")
          .get() as { system_prompt?: string } | undefined;
        if (chiefRow && isLegacyChiefInterviewerPrompt(chiefRow.system_prompt)) {
          this.db
            .prepare("UPDATE specialists SET system_prompt = ?, updated_at = ? WHERE id = 'chief-interviewer'")
            .run(CHIEF_INTERVIEWER_SYSTEM_PROMPT, new Date().toISOString());
        }
        this.recordMigration('schema_v3_6_chief_interviewer_prompt');
      });
    }

    if (!this.hasMigration('seed_builtin_general_roles_v1')) {
      for (const role of BUILTIN_GENERAL_ROLES) {
        if (!this.getSpecialist(role.id)) {
          this.createSpecialist(role);
        }
      }
      this.recordMigration('seed_builtin_general_roles_v1');
    }
  }

  private ensureDefaultDeviceEngines(): void {
    const now = new Date().toISOString();
    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO device_engines (
        engine, display_name, adapter_kind, binary_override, default_model,
        default_timeout_sec, max_concurrency, supports_streaming, enabled, source, notes, updated_at
      ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, 1, 'builtin', ?, ?)
    `);
    for (const d of DEFAULT_DEVICE_ENGINES) {
      stmt.run(
        d.engine,
        d.displayName,
        d.adapterKind || d.engine,
        d.defaultModel,
        d.defaultTimeoutSec,
        d.maxConcurrency,
        d.supportsStreaming ? 1 : 0,
        d.notes || null,
        now,
      );
    }
  }

  private withTransaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback failure
      }
      throw err;
    }
  }

  // ---- Device Engines ----

  private mapDeviceEngine(row: Record<string, unknown>): DeviceEngineConfig {
    const engId = String(row.engine) as EngineType;
    const rawKind = row.adapter_kind ? String(row.adapter_kind) : '';
    const inferredKind: EngineAdapterKind =
      rawKind && rawKind !== 'antigravity'
        ? (rawKind as EngineAdapterKind)
        : engId === 'codex' || engId === 'ocr' || engId === 'deterministic'
          ? (engId as EngineAdapterKind)
          : 'antigravity';
    const rawKey = row.api_key ? String(row.api_key) : undefined;
    return {
      engine: engId,
      displayName: String(row.display_name),
      adapterKind: inferredKind,
      providerPreset: row.provider_preset ? String(row.provider_preset) : undefined,
      binaryOverride: row.binary_override ? String(row.binary_override) : undefined,
      baseUrl: row.base_url ? String(row.base_url) : undefined,
      apiKey: rawKey,
      hasApiKey: Boolean(rawKey && rawKey.trim().length > 0),
      apiKeyMasked: rawKey && rawKey.length > 8
        ? `${rawKey.slice(0, 4)}****${rawKey.slice(-4)}`
        : rawKey
          ? '****'
          : undefined,
      customArgs: row.custom_args ? String(row.custom_args) : undefined,
      availableModels: parseJson<string[]>(row.available_models_json, []),
      enabledModels: parseJson<string[]>(row.enabled_models_json, []),
      defaultModel: String(row.default_model || 'default'),
      defaultTimeoutSec: Number(row.default_timeout_sec || 300),
      maxConcurrency: Number(row.max_concurrency || 2),
      supportsStreaming: Boolean(row.supports_streaming),
      enabled: row.enabled === undefined ? true : Boolean(row.enabled),
      source: (row.source ? String(row.source) : 'builtin') as DeviceEngineConfig['source'],
      notes: row.notes ? String(row.notes) : undefined,
      updatedAt: String(row.updated_at),
    };
  }

  listDeviceEngines(): DeviceEngineConfig[] {
    const rows = this.db
      .prepare("SELECT * FROM device_engines ORDER BY CASE source WHEN 'api' THEN 0 WHEN 'discovered' THEN 1 WHEN 'custom' THEN 2 ELSE 3 END, engine")
      .all() as Record<string, unknown>[];
    return rows.map((r) => this.mapDeviceEngine(r));
  }

  getDeviceEngine(engine: EngineType): DeviceEngineConfig | undefined {
    const row = this.db.prepare('SELECT * FROM device_engines WHERE engine = ?').get(engine) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapDeviceEngine(row) : undefined;
  }

  upsertDeviceEngine(config: DeviceEngineConfig): DeviceEngineConfig {
    const now = new Date().toISOString();
    const existing = this.getDeviceEngine(config.engine);
    const effectiveApiKey = config.apiKey !== undefined ? config.apiKey : existing?.apiKey;
    const updated: DeviceEngineConfig = {
      ...existing,
      ...config,
      adapterKind: config.adapterKind || existing?.adapterKind || 'antigravity',
      apiKey: effectiveApiKey,
      enabled: config.enabled ?? existing?.enabled ?? true,
      source: config.source || existing?.source || 'builtin',
      availableModels: config.availableModels ?? existing?.availableModels ?? [],
      enabledModels: config.enabledModels ?? existing?.enabledModels ?? [],
      updatedAt: now,
    };
    this.db
      .prepare(`
        INSERT INTO device_engines (
          engine, display_name, adapter_kind, provider_preset, binary_override,
          base_url, api_key, custom_args, available_models_json, enabled_models_json, default_model,
          default_timeout_sec, max_concurrency, supports_streaming, enabled, source, notes, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(engine) DO UPDATE SET
          display_name = excluded.display_name,
          adapter_kind = excluded.adapter_kind,
          provider_preset = excluded.provider_preset,
          binary_override = excluded.binary_override,
          base_url = excluded.base_url,
          api_key = excluded.api_key,
          custom_args = excluded.custom_args,
          available_models_json = excluded.available_models_json,
          enabled_models_json = excluded.enabled_models_json,
          default_model = excluded.default_model,
          default_timeout_sec = excluded.default_timeout_sec,
          max_concurrency = excluded.max_concurrency,
          supports_streaming = excluded.supports_streaming,
          enabled = excluded.enabled,
          source = excluded.source,
          notes = excluded.notes,
          updated_at = excluded.updated_at
      `)
      .run(
        updated.engine,
        updated.displayName,
        updated.adapterKind || 'antigravity',
        updated.providerPreset || null,
        updated.binaryOverride || null,
        updated.baseUrl || null,
        updated.apiKey || null,
        updated.customArgs || null,
        JSON.stringify(updated.availableModels || []),
        JSON.stringify(updated.enabledModels || []),
        updated.defaultModel || 'default',
        updated.defaultTimeoutSec,
        updated.maxConcurrency,
        updated.supportsStreaming ? 1 : 0,
        updated.enabled === false ? 0 : 1,
        updated.source || 'builtin',
        updated.notes || null,
        updated.updatedAt,
      );
    return this.getDeviceEngine(updated.engine)!;
  }

  deleteDeviceEngine(engine: EngineType): boolean {
    if (engine === 'deterministic') {
      throw new AppError('PROTECTED_RESOURCE', '内置确定性硬门禁引擎不可删除', 403);
    }
    const info = this.db.prepare('DELETE FROM device_engines WHERE engine = ?').run(engine);
    if (Number(info.changes) > 0 && this.getPrimaryEngineId() === engine) {
      this.setPrimaryEngineId(null);
    }
    return Number(info.changes) > 0;
  }

  // ---- App Settings & Primary Agent ----

  getSetting(key: string): string | undefined {
    const row = this.db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as
      | { value?: string }
      | undefined;
    return row?.value;
  }

  setSetting(key: string, value: string): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(key, value, now);
  }

  deleteSetting(key: string): void {
    this.db.prepare('DELETE FROM app_settings WHERE key = ?').run(key);
  }

  getPrimaryEngineId(): EngineType | null {
    const val = this.getSetting('primary_engine_id');
    return val && val.trim() ? (val.trim() as EngineType) : null;
  }

  setPrimaryEngineId(engine: EngineType | null): void {
    if (!engine || engine === 'primary') {
      this.deleteSetting('primary_engine_id');
      return;
    }
    this.setSetting('primary_engine_id', String(engine));
  }

  // ---- Specialists & Interview Attempts ----

  private mapAttempt(row: Record<string, unknown>): InterviewAttempt {
    return {
      id: String(row.id),
      specialistId: String(row.specialist_id),
      candidateVersion: Number(row.candidate_version),
      engine: String(row.engine) as EngineType,
      model: String(row.model),
      caseTitle: String(row.case_title),
      prompt: String(row.prompt),
      fullPrompt: row.full_prompt ? String(row.full_prompt) : undefined,
      injectedLessonIds: parseJson<string[]>(row.injected_lesson_ids_json, []),
      thinking: String(row.thinking || ''),
      response: String(row.response || ''),
      traceEvents: parseJson(row.trace_events_json, []),
      usage: parseJson(row.usage_json, undefined),
      durationMs: Number(row.duration_ms || 0),
      exitCode: Number(row.exit_code || 0),
      score: row.score === null || row.score === undefined ? null : Number(row.score),
      verdict: String(row.verdict || 'pending') as InterviewAttempt['verdict'],
      reviewerNotes: String(row.reviewer_notes || ''),
      interviewerEval: parseJson(row.interviewer_eval_json, undefined),
      createdAt: String(row.created_at),
    };
  }

  private mapSpecialist(row: Record<string, unknown>, attempts: InterviewAttempt[]): SpecialistProfile {
    const id = String(row.id);
    const name = String(row.name);
    const roleTitle = String(row.role_title);
    const parsedContract = parseJson<OutputContract | undefined>(row.output_contract_json, undefined);
    return {
      id,
      personaName: row.persona_name ? String(row.persona_name) : undefined,
      name,
      roleTitle,
      tagline: String(row.tagline),
      specialtyTags: parseJson<string[]>(row.specialty_tags_json, []),
      color: String(row.color),
      engine: String(row.engine) as EngineType,
      engineConfigured: row.engine_configured === undefined ? true : Boolean(row.engine_configured),
      boundSkills: parseJson<string[]>(row.bound_skills_json, []),
      model: String(row.model || 'default'),
      effort: String(row.effort || 'high') as SpecialistProfile['effort'],
      sandbox: String(row.sandbox || 'read-only') as SpecialistProfile['sandbox'],
      promptMode: (row.prompt_mode === 'native' ? 'native' : 'structured') as PromptMode,
      defaultWorkingDir: row.default_working_dir ? String(row.default_working_dir) : undefined,
      version: Number(row.version || 1),
      hireStatus: String(row.hire_status || 'candidate') as SpecialistProfile['hireStatus'],
      lockedEngine: Boolean(row.locked_engine),
      isMetaInterviewer: Boolean(row.is_meta_interviewer),
      benchmarkPolicy: row.benchmark_policy ? String(row.benchmark_policy) : undefined,
      outputContract: parsedContract || buildDefaultOutputContract({ id, name, roleTitle }),
      resourceHints: parseJson<ResourceHint[]>(row.resource_hints_json, []),
      allowedCapabilities: parseJson<string[]>(row.allowed_capabilities_json, []),
      forbiddenCapabilities: parseJson<string[]>(row.forbidden_capabilities_json, []),
      inputArtifacts: parseJson<string[]>(row.input_artifacts_json, []),
      outputArtifacts: parseJson<string[]>(row.output_artifacts_json, []),
      systemPrompt: String(row.system_prompt || ''),
      interviewCases: parseJson(row.interview_cases_json, []),
      interviewHistory: attempts,
      upgradeLog: parseJson(row.upgrade_log_json, []),
    };
  }

  listInterviewAttempts(specialistId: string): InterviewAttempt[] {
    const rows = this.db
      .prepare('SELECT * FROM interview_attempts WHERE specialist_id = ? ORDER BY created_at DESC')
      .all(specialistId) as Record<string, unknown>[];
    return rows.map((r) => this.mapAttempt(r));
  }

  getInterviewAttempt(attemptId: string): InterviewAttempt | undefined {
    const row = this.db.prepare('SELECT * FROM interview_attempts WHERE id = ?').get(attemptId) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapAttempt(row) : undefined;
  }

  listSpecialists(): SpecialistProfile[] {
    const rows = this.db
      .prepare('SELECT * FROM specialists ORDER BY is_meta_interviewer DESC, sort_order ASC, created_at ASC')
      .all() as Record<string, unknown>[];
    const allAttemptRows = this.db
      .prepare('SELECT * FROM interview_attempts ORDER BY created_at DESC')
      .all() as Record<string, unknown>[];

    const attemptsBySp = new Map<string, InterviewAttempt[]>();
    for (const r of allAttemptRows) {
      const att = this.mapAttempt(r);
      const list = attemptsBySp.get(att.specialistId) || [];
      list.push(att);
      attemptsBySp.set(att.specialistId, list);
    }

    return rows.map((r) => this.mapSpecialist(r, attemptsBySp.get(String(r.id)) || []));
  }

  getSpecialist(id: string): SpecialistProfile | undefined {
    const row = this.db.prepare('SELECT * FROM specialists WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!row) return undefined;
    return this.mapSpecialist(row, this.listInterviewAttempts(id));
  }

  createSpecialist(profile: SpecialistProfile): SpecialistProfile {
    if (this.getSpecialist(profile.id)) {
      throw new AppError('CONFLICT', `专家角色 ID 已存在：${profile.id}`, 409);
    }
    const now = new Date().toISOString();
    const countRow = this.db.prepare('SELECT COUNT(*) AS c FROM specialists').get() as { c: number };
    const sortOrder = profile.isMetaInterviewer ? 0 : Number(countRow?.c || 0) + 1;
    const contract =
      profile.outputContract ||
      buildDefaultOutputContract({ id: profile.id, name: profile.name, roleTitle: profile.roleTitle });

    this.withTransaction(() => {
      this.db
        .prepare(`
          INSERT INTO specialists (
            id, persona_name, name, role_title, tagline, specialty_tags_json,
            color, engine, engine_configured, bound_skills_json, model, effort, sandbox, prompt_mode, default_working_dir,
            version, hire_status, locked_engine, is_meta_interviewer, benchmark_policy,
            output_contract_json, resource_hints_json,
            allowed_capabilities_json, forbidden_capabilities_json,
            input_artifacts_json, output_artifacts_json, system_prompt,
            interview_cases_json, upgrade_log_json, sort_order, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          profile.id,
          profile.personaName || null,
          profile.name,
          profile.roleTitle,
          profile.tagline,
          JSON.stringify(profile.specialtyTags || []),
          profile.color,
          profile.engine,
          profile.engineConfigured === false ? 0 : 1,
          JSON.stringify(profile.boundSkills || []),
          profile.model || 'default',
          profile.effort || 'high',
          profile.sandbox || 'read-only',
          profile.promptMode === 'structured' ? 'structured' : 'native',
          profile.defaultWorkingDir?.trim() || null,
          profile.version || 1,
          profile.hireStatus || 'candidate',
          profile.lockedEngine ? 1 : 0,
          profile.isMetaInterviewer ? 1 : 0,
          profile.benchmarkPolicy || null,
          JSON.stringify(contract),
          JSON.stringify(profile.resourceHints || []),
          JSON.stringify(profile.allowedCapabilities || []),
          JSON.stringify(profile.forbiddenCapabilities || []),
          JSON.stringify(profile.inputArtifacts || []),
          JSON.stringify(profile.outputArtifacts || []),
          profile.systemPrompt || '',
          JSON.stringify(profile.interviewCases || []),
          JSON.stringify(profile.upgradeLog || []),
          sortOrder,
          now,
          now,
        );

      for (const att of profile.interviewHistory || []) {
        this.insertAttemptRow(att);
      }
    });

    return this.getSpecialist(profile.id)!;
  }

  updateSpecialist(id: string, patch: Partial<SpecialistProfile>): SpecialistProfile | undefined {
    const existing = this.getSpecialist(id);
    if (!existing) return undefined;

    const merged: SpecialistProfile = {
      ...existing,
      ...patch,
      id: existing.id,
    };
    const now = new Date().toISOString();

    this.withTransaction(() => {
      this.db
        .prepare(`
          UPDATE specialists SET
            persona_name = ?,
            name = ?,
            role_title = ?,
            tagline = ?,
            specialty_tags_json = ?,
            color = ?,
            engine = ?,
            engine_configured = ?,
            bound_skills_json = ?,
            model = ?,
            effort = ?,
            sandbox = ?,
            prompt_mode = ?,
            default_working_dir = ?,
            version = ?,
            hire_status = ?,
            locked_engine = ?,
            is_meta_interviewer = ?,
            benchmark_policy = ?,
            output_contract_json = ?,
            resource_hints_json = ?,
            allowed_capabilities_json = ?,
            forbidden_capabilities_json = ?,
            input_artifacts_json = ?,
            output_artifacts_json = ?,
            system_prompt = ?,
            interview_cases_json = ?,
            upgrade_log_json = ?,
            updated_at = ?
          WHERE id = ?
        `)
        .run(
          merged.personaName || null,
          merged.name,
          merged.roleTitle,
          merged.tagline,
          JSON.stringify(merged.specialtyTags || []),
          merged.color,
          merged.engine,
          merged.engineConfigured === false ? 0 : 1,
          JSON.stringify(merged.boundSkills || []),
          merged.model || 'default',
          merged.effort || 'high',
          merged.sandbox || 'read-only',
          merged.promptMode === 'native' ? 'native' : 'structured',
          merged.defaultWorkingDir?.trim() || null,
          merged.version || 1,
          merged.hireStatus || 'candidate',
          merged.lockedEngine ? 1 : 0,
          merged.isMetaInterviewer ? 1 : 0,
          merged.benchmarkPolicy || null,
          merged.outputContract ? JSON.stringify(merged.outputContract) : null,
          JSON.stringify(merged.resourceHints || []),
          JSON.stringify(merged.allowedCapabilities || []),
          JSON.stringify(merged.forbiddenCapabilities || []),
          JSON.stringify(merged.inputArtifacts || []),
          JSON.stringify(merged.outputArtifacts || []),
          merged.systemPrompt || '',
          JSON.stringify(merged.interviewCases || []),
          JSON.stringify(merged.upgradeLog || []),
          now,
          id,
        );
    });

    return this.getSpecialist(id);
  }

  deleteSpecialist(id: string): boolean {
    const res = this.db.prepare('DELETE FROM specialists WHERE id = ?').run(id);
    return Number(res.changes || 0) > 0;
  }

  private insertAttemptRow(attempt: InterviewAttempt): void {
    this.db
      .prepare(`
        INSERT OR REPLACE INTO interview_attempts (
          id, specialist_id, candidate_version, engine, model, case_title,
          prompt, full_prompt, injected_lesson_ids_json, thinking, response,
          trace_events_json, usage_json, duration_ms, exit_code,
          score, verdict, reviewer_notes, interviewer_eval_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        attempt.id,
        attempt.specialistId,
        attempt.candidateVersion,
        attempt.engine,
        attempt.model,
        attempt.caseTitle,
        attempt.prompt,
        attempt.fullPrompt || null,
        JSON.stringify(attempt.injectedLessonIds || []),
        attempt.thinking || '',
        attempt.response || '',
        JSON.stringify(attempt.traceEvents || []),
        attempt.usage ? JSON.stringify(attempt.usage) : null,
        attempt.durationMs || 0,
        attempt.exitCode ?? 0,
        attempt.score === null || attempt.score === undefined ? null : attempt.score,
        attempt.verdict || 'pending',
        attempt.reviewerNotes || '',
        attempt.interviewerEval ? JSON.stringify(attempt.interviewerEval) : null,
        attempt.createdAt || new Date().toISOString(),
      );
  }

  addInterviewAttempt(attempt: InterviewAttempt): InterviewAttempt {
    this.insertAttemptRow(attempt);
    return attempt;
  }

  updateInterviewAttempt(
    attemptId: string,
    patch: Partial<Pick<InterviewAttempt, 'score' | 'verdict' | 'reviewerNotes' | 'interviewerEval'>>,
  ): InterviewAttempt | undefined {
    const existing = this.getInterviewAttempt(attemptId);
    if (!existing) return undefined;
    const merged: InterviewAttempt = { ...existing, ...patch };
    this.db
      .prepare(`
        UPDATE interview_attempts
        SET score = ?, verdict = ?, reviewer_notes = ?, interviewer_eval_json = ?
        WHERE id = ?
      `)
      .run(
        merged.score === null || merged.score === undefined ? null : merged.score,
        merged.verdict,
        merged.reviewerNotes || '',
        merged.interviewerEval ? JSON.stringify(merged.interviewerEval) : null,
        attemptId,
      );
    return merged;
  }

  // ---- Workflows ----

  private mapWorkflow(row: Record<string, unknown>): DagWorkflow {
    return {
      id: String(row.id),
      name: String(row.name),
      description: String(row.description || ''),
      requireHiredOnly: Boolean(row.require_hired_only),
      entryMode: (row.entry_mode === 'direct_role' ? 'direct_role' : 'requirement_composer'),
      promptMode: row.prompt_mode === 'native' || row.prompt_mode === 'structured' ? (row.prompt_mode as PromptMode) : undefined,
      verification: parseJson<VerificationConfig | undefined>(row.verification_json, undefined),
      nodes: parseJson(row.nodes_json, []),
      edges: parseJson(row.edges_json, []),
      updatedAt: String(row.updated_at),
    };
  }

  listWorkflows(): DagWorkflow[] {
    const rows = this.db.prepare('SELECT * FROM workflows ORDER BY updated_at DESC').all() as Record<
      string,
      unknown
    >[];
    return rows.map((r) => this.mapWorkflow(r));
  }

  getWorkflow(id: string): DagWorkflow | undefined {
    const row = this.db.prepare('SELECT * FROM workflows WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapWorkflow(row) : undefined;
  }

  upsertWorkflow(workflow: DagWorkflow): DagWorkflow {
    const updated: DagWorkflow = {
      ...workflow,
      entryMode: workflow.entryMode === 'direct_role' ? 'direct_role' : 'requirement_composer',
      updatedAt: new Date().toISOString(),
    };
    this.db
      .prepare(`
        INSERT INTO workflows (id, name, description, require_hired_only, entry_mode, prompt_mode, verification_json, nodes_json, edges_json, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          description = excluded.description,
          require_hired_only = excluded.require_hired_only,
          entry_mode = excluded.entry_mode,
          prompt_mode = excluded.prompt_mode,
          verification_json = excluded.verification_json,
          nodes_json = excluded.nodes_json,
          edges_json = excluded.edges_json,
          updated_at = excluded.updated_at
      `)
      .run(
        updated.id,
        updated.name,
        updated.description || '',
        updated.requireHiredOnly ? 1 : 0,
        updated.entryMode || 'requirement_composer',
        updated.promptMode || null,
        updated.verification ? JSON.stringify(updated.verification) : null,
        JSON.stringify(updated.nodes || []),
        JSON.stringify(updated.edges || []),
        updated.updatedAt,
      );
    return updated;
  }

  deleteWorkflow(id: string): boolean {
    let deleted = false;
    this.withTransaction(() => {
      this.db.prepare('DELETE FROM workflow_schedules WHERE workflow_id = ?').run(id);
      const res = this.db.prepare('DELETE FROM workflows WHERE id = ?').run(id);
      deleted = Number(res.changes || 0) > 0;
    });
    return deleted;
  }

  // ---- Runs & Node Executions ----

  private mapNodeRun(row: Record<string, unknown>): NodeRunRecord {
    return {
      nodeId: String(row.node_id),
      specialistId: String(row.specialist_id),
      moduleKey: row.module_key ? String(row.module_key) : undefined,
      label: String(row.label),
      engine: String(row.engine) as EngineType,
      status: String(row.status) as NodeRunRecord['status'],
      requireApproval: Boolean(row.require_approval),
      revisionCount: Number(row.revision_count || 0),
      humanFeedback: row.human_feedback ? String(row.human_feedback) : undefined,
      rawOutput: row.raw_output ? String(row.raw_output) : undefined,
      finalHandoff: row.final_handoff ? String(row.final_handoff) : undefined,
      humanEdited: Boolean(row.human_edited),
      humanEditNote: row.human_edit_note ? String(row.human_edit_note) : undefined,
      pendingResourceRequest: parseJson(row.pending_resource_request_json, null),
      peerRejectHistory: parseJson(row.peer_reject_history_json, []),
      artifactId: row.artifact_id ? String(row.artifact_id) : undefined,
      startedAt: row.started_at ? String(row.started_at) : undefined,
      finishedAt: row.finished_at ? String(row.finished_at) : undefined,
      durationMs: row.duration_ms === null || row.duration_ms === undefined ? undefined : Number(row.duration_ms),
      exitCode: row.exit_code === null || row.exit_code === undefined ? undefined : Number(row.exit_code),
      injectedLessonIds: parseJson<string[]>(row.injected_lesson_ids_json, []),
      outputPreview: String(row.output_preview || ''),
      artifactPath: row.artifact_path ? String(row.artifact_path) : undefined,
      resolvedWorkingDir: row.resolved_working_dir ? String(row.resolved_working_dir) : undefined,
      verificationRounds: parseJson<VerificationRoundResult[]>(row.verification_rounds_json, []),
      verificationPassed:
        row.verification_passed === null || row.verification_passed === undefined
          ? undefined
          : Boolean(row.verification_passed),
      error: row.error ? String(row.error) : undefined,
    };
  }

  private hydrateRun(row: Record<string, unknown>): WorkflowRunRecord {
    const runId = String(row.id);
    const nodeRows = this.db
      .prepare('SELECT * FROM run_node_executions WHERE run_id = ?')
      .all(runId) as Record<string, unknown>[];
    const nodes: Record<string, NodeRunRecord> = {};
    for (const nr of nodeRows) {
      const mapped = this.mapNodeRun(nr);
      nodes[mapped.nodeId] = mapped;
    }
    return {
      id: runId,
      workflowId: String(row.workflow_id),
      workflowName: String(row.workflow_name),
      requirement: String(row.requirement),
      targetRepo: String(row.target_repo),
      mode: String(row.mode) as WorkflowRunRecord['mode'],
      entryNodeId: row.entry_node_id ? String(row.entry_node_id) : undefined,
      executionMode: String(row.execution_mode) as WorkflowRunRecord['executionMode'],
      status: String(row.status) as WorkflowRunRecord['status'],
      pendingApprovalNodeId: row.pending_approval_node_id ? String(row.pending_approval_node_id) : undefined,
      startedAt: String(row.started_at),
      finishedAt: row.finished_at ? String(row.finished_at) : undefined,
      artifactsDir: String(row.artifacts_dir),
      nodes,
      lessonsLearned: Number(row.lessons_learned || 0),
      priority: Number(row.priority || 0),
      promptMode: row.prompt_mode === 'native' || row.prompt_mode === 'structured' ? (row.prompt_mode as PromptMode) : undefined,
      verification: parseJson<VerificationConfig | undefined>(row.verification_json, undefined),
      parentBatchId: row.parent_batch_id ? String(row.parent_batch_id) : undefined,
      queueReason: row.queue_reason ? String(row.queue_reason) : undefined,
      archivedAt: row.archived_at ? String(row.archived_at) : undefined,
    };
  }

  private buildRunFilterWhere(filter: {
    workflowId?: string;
    q?: string;
    status?: string;
    includeDryRun?: boolean;
    archived?: 'exclude' | 'only' | 'all';
  }): { whereSql: string; params: Array<string | number> } {
    const where: string[] = [];
    const params: Array<string | number> = [];

    if (filter.workflowId) {
      where.push('workflow_id = ?');
      params.push(filter.workflowId);
    }
    if (filter.includeDryRun === false) {
      where.push("execution_mode != 'dry_run'");
    }
    const archivedMode = filter.archived ?? 'exclude';
    if (archivedMode === 'exclude') {
      where.push('archived_at IS NULL');
    } else if (archivedMode === 'only') {
      where.push('archived_at IS NOT NULL');
    }
    if (filter.status && filter.status !== 'all') {
      if (filter.status === 'action') {
        where.push("status IN ('waiting_approval', 'waiting_input')");
      } else if (filter.status === 'failed_or_aborted') {
        where.push("status IN ('failed', 'aborted')");
      } else if (filter.status === 'blocked') {
        where.push("status IN ('waiting_input', 'failed', 'degraded', 'aborted')");
      } else {
        where.push('status = ?');
        params.push(filter.status);
      }
    }
    if (filter.q && filter.q.trim()) {
      const like = `%${filter.q.trim().toLowerCase()}%`;
      where.push(
        '(LOWER(requirement) LIKE ? OR LOWER(id) LIKE ? OR LOWER(target_repo) LIKE ? OR LOWER(workflow_name) LIKE ?)',
      );
      params.push(like, like, like, like);
    }

    return {
      whereSql: where.length > 0 ? `WHERE ${where.join(' AND ')}` : '',
      params,
    };
  }

  listRuns(
    limitOrFilter:
      | number
      | {
          workflowId?: string;
          q?: string;
          status?: string;
          includeDryRun?: boolean;
          archived?: 'exclude' | 'only' | 'all';
          limit?: number;
          offset?: number;
        } = 40,
  ): WorkflowRunRecord[] {
    const filter =
      typeof limitOrFilter === 'number'
        ? { limit: limitOrFilter }
        : limitOrFilter || {};
    const limit = Math.max(1, Math.min(200, filter.limit ?? 40));
    const offset = Math.max(0, Number(filter.offset ?? 0));
    const { whereSql, params } = this.buildRunFilterWhere(filter);
    const rows = this.db
      .prepare(`SELECT * FROM workflow_runs ${whereSql} ORDER BY started_at DESC LIMIT ? OFFSET ?`)
      .all(...params, limit, offset) as Record<string, unknown>[];
    return rows.map((r) => this.hydrateRun(r));
  }

  listRunsPaged(
    filter: {
      workflowId?: string;
      q?: string;
      status?: string;
      includeDryRun?: boolean;
      archived?: 'exclude' | 'only' | 'all';
      limit?: number;
      offset?: number;
    } = {},
  ): { items: WorkflowRunRecord[]; total: number; limit: number; offset: number } {
    const limit = Math.max(1, Math.min(200, filter.limit ?? 20));
    const offset = Math.max(0, Number(filter.offset ?? 0));
    const { whereSql, params } = this.buildRunFilterWhere(filter);
    const countRow = this.db
      .prepare(`SELECT COUNT(*) AS c FROM workflow_runs ${whereSql}`)
      .get(...params) as { c?: number } | undefined;
    const total = Number(countRow?.c || 0);
    const rows = this.db
      .prepare(`SELECT * FROM workflow_runs ${whereSql} ORDER BY started_at DESC LIMIT ? OFFSET ?`)
      .all(...params, limit, offset) as Record<string, unknown>[];
    return {
      items: rows.map((r) => this.hydrateRun(r)),
      total,
      limit,
      offset,
    };
  }

  setRunArchived(runId: string, archived: boolean): WorkflowRunRecord | undefined {
    const archivedAt = archived ? new Date().toISOString() : null;
    const res = this.db
      .prepare('UPDATE workflow_runs SET archived_at = ? WHERE id = ?')
      .run(archivedAt, runId);
    if (res.changes === 0) return undefined;
    return this.getRun(runId);
  }

  archiveRunsByStatus(statuses: WorkflowRunRecord['status'][]): number {
    if (statuses.length === 0) return 0;
    const placeholders = statuses.map(() => '?').join(', ');
    const archivedAt = new Date().toISOString();
    const res = this.db
      .prepare(
        `UPDATE workflow_runs SET archived_at = ? WHERE archived_at IS NULL AND status IN (${placeholders})`,
      )
      .run(archivedAt, ...statuses);
    return Number(res.changes || 0);
  }

  getRun(runId: string): WorkflowRunRecord | undefined {
    const row = this.db.prepare('SELECT * FROM workflow_runs WHERE id = ?').get(runId) as
      | Record<string, unknown>
      | undefined;
    return row ? this.hydrateRun(row) : undefined;
  }

  saveRun(run: WorkflowRunRecord): WorkflowRunRecord {
    this.withTransaction(() => {
      this.db
        .prepare(`
          INSERT INTO workflow_runs (
            id, workflow_id, workflow_name, requirement, target_repo, mode,
            entry_node_id, execution_mode, status, pending_approval_node_id,
            started_at, finished_at, artifacts_dir, lessons_learned,
            priority, prompt_mode, verification_json, parent_batch_id, queue_reason, archived_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            status = excluded.status,
            pending_approval_node_id = excluded.pending_approval_node_id,
            finished_at = excluded.finished_at,
            lessons_learned = excluded.lessons_learned,
            priority = excluded.priority,
            prompt_mode = excluded.prompt_mode,
            verification_json = excluded.verification_json,
            parent_batch_id = excluded.parent_batch_id,
            queue_reason = excluded.queue_reason,
            archived_at = COALESCE(excluded.archived_at, workflow_runs.archived_at)
        `)
        .run(
          run.id,
          run.workflowId,
          run.workflowName,
          run.requirement,
          run.targetRepo,
          run.mode,
          run.entryNodeId || null,
          run.executionMode,
          run.status,
          run.pendingApprovalNodeId || null,
          run.startedAt,
          run.finishedAt || null,
          run.artifactsDir,
          run.lessonsLearned || 0,
          run.priority || 0,
          run.promptMode || null,
          run.verification ? JSON.stringify(run.verification) : null,
          run.parentBatchId || null,
          run.queueReason || null,
          run.archivedAt || null,
        );

      const nodeStmt = this.db.prepare(`
        INSERT INTO run_node_executions (
          run_id, node_id, specialist_id, module_key, label, engine, status,
          require_approval, revision_count, human_feedback,
          raw_output, final_handoff, human_edited, human_edit_note,
          pending_resource_request_json, peer_reject_history_json, artifact_id,
          started_at, finished_at, duration_ms, exit_code, injected_lesson_ids_json,
          output_preview, artifact_path, resolved_working_dir,
          verification_rounds_json, verification_passed, error
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(run_id, node_id) DO UPDATE SET
          module_key = excluded.module_key,
          status = excluded.status,
          revision_count = excluded.revision_count,
          human_feedback = excluded.human_feedback,
          raw_output = excluded.raw_output,
          final_handoff = excluded.final_handoff,
          human_edited = excluded.human_edited,
          human_edit_note = excluded.human_edit_note,
          pending_resource_request_json = excluded.pending_resource_request_json,
          peer_reject_history_json = excluded.peer_reject_history_json,
          artifact_id = excluded.artifact_id,
          started_at = excluded.started_at,
          finished_at = excluded.finished_at,
          duration_ms = excluded.duration_ms,
          exit_code = excluded.exit_code,
          injected_lesson_ids_json = excluded.injected_lesson_ids_json,
          output_preview = excluded.output_preview,
          artifact_path = excluded.artifact_path,
          resolved_working_dir = excluded.resolved_working_dir,
          verification_rounds_json = excluded.verification_rounds_json,
          verification_passed = excluded.verification_passed,
          error = excluded.error
      `);

      for (const n of Object.values(run.nodes)) {
        nodeStmt.run(
          run.id,
          n.nodeId,
          n.specialistId,
          n.moduleKey || null,
          n.label,
          n.engine,
          n.status,
          n.requireApproval ? 1 : 0,
          n.revisionCount || 0,
          n.humanFeedback || null,
          n.rawOutput || null,
          n.finalHandoff || null,
          n.humanEdited ? 1 : 0,
          n.humanEditNote || null,
          n.pendingResourceRequest ? JSON.stringify(n.pendingResourceRequest) : null,
          JSON.stringify(n.peerRejectHistory || []),
          n.artifactId || null,
          n.startedAt || null,
          n.finishedAt || null,
          n.durationMs ?? null,
          n.exitCode ?? null,
          JSON.stringify(n.injectedLessonIds || []),
          n.outputPreview || '',
          n.artifactPath || null,
          n.resolvedWorkingDir || null,
          JSON.stringify(n.verificationRounds || []),
          n.verificationPassed === undefined ? null : n.verificationPassed ? 1 : 0,
          n.error || null,
        );
      }
    });
    return run;
  }

  listNodeExecutionHistory(filter: {
    workflowId: string;
    nodeId?: string;
    specialistId?: string;
    includeDryRun?: boolean;
    limit?: number;
  }): NodeExecutionHistoryItem[] {
    const clauses: string[] = [
      'r.workflow_id = ?',
      "(n.started_at IS NOT NULL OR n.status != 'pending')",
    ];
    const params: Array<string | number> = [filter.workflowId];
    if (filter.nodeId) {
      clauses.push('n.node_id = ?');
      params.push(filter.nodeId);
    }
    if (filter.specialistId) {
      clauses.push('n.specialist_id = ?');
      params.push(filter.specialistId);
    }
    if (filter.includeDryRun === false) {
      clauses.push("r.execution_mode != 'dry_run'");
    }
    const limit = Math.max(1, Math.min(200, Number(filter.limit || 50)));
    params.push(limit);

    const rows = this.db
      .prepare(`
        SELECT
          n.*,
          r.workflow_id AS wf_id,
          r.workflow_name AS wf_name,
          r.requirement AS run_requirement,
          r.target_repo AS run_target_repo,
          r.mode AS run_mode,
          r.execution_mode AS run_execution_mode,
          r.status AS run_status,
          r.started_at AS run_started_at,
          r.finished_at AS run_finished_at
        FROM run_node_executions n
        INNER JOIN workflow_runs r ON r.id = n.run_id
        WHERE ${clauses.join(' AND ')}
        ORDER BY COALESCE(n.started_at, r.started_at) DESC, r.started_at DESC
        LIMIT ?
      `)
      .all(...params) as Record<string, unknown>[];

    return rows.map((row) => ({
      runId: String(row.run_id),
      workflowId: String(row.wf_id),
      workflowName: String(row.wf_name),
      requirement: String(row.run_requirement || ''),
      targetRepo: String(row.run_target_repo || ''),
      mode: String(row.run_mode) as WorkflowRunRecord['mode'],
      executionMode: String(row.run_execution_mode) as WorkflowRunRecord['executionMode'],
      runStatus: String(row.run_status) as WorkflowRunRecord['status'],
      runStartedAt: String(row.run_started_at),
      runFinishedAt: row.run_finished_at ? String(row.run_finished_at) : undefined,
      node: this.mapNodeRun(row),
    }));
  }

  // ---- Lessons & FTS5 ----

  private mapLesson(row: Record<string, unknown>): LessonRecord {
    return {
      id: String(row.id),
      fingerprint: String(row.fingerprint),
      specialistId: String(row.specialist_id),
      moduleKey: row.module_key ? String(row.module_key) : undefined,
      title: String(row.title),
      trigger: String(row.trigger_cond),
      rootCause: String(row.root_cause),
      rule: String(row.rule),
      evidence: String(row.evidence),
      boundary: String(row.boundary),
      tags: parseJson<string[]>(row.tags_json, []),
      severity: String(row.severity || 'high') as LessonRecord['severity'],
      tier: String(row.tier || 'draft') as LessonRecord['tier'],
      reinforcements: Number(row.reinforcements || 1),
      preventedCount: Number(row.prevented_count || 0),
      hardGateId: row.hard_gate_id ? String(row.hard_gate_id) : undefined,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  listLessons(filter?: { specialistId?: string; moduleKey?: string; tier?: LessonRecord['tier'] }): LessonRecord[] {
    const clauses: string[] = [];
    const params: string[] = [];
    if (filter?.specialistId) {
      clauses.push('specialist_id = ?');
      params.push(filter.specialistId);
    }
    if (filter?.moduleKey) {
      clauses.push('module_key = ?');
      params.push(filter.moduleKey);
    }
    if (filter?.tier) {
      clauses.push('tier = ?');
      params.push(filter.tier);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = this.db
      .prepare(`SELECT * FROM lessons ${where} ORDER BY updated_at DESC`)
      .all(...params) as Record<string, unknown>[];
    return rows.map((r) => this.mapLesson(r));
  }

  getLesson(id: string): LessonRecord | undefined {
    const row = this.db.prepare('SELECT * FROM lessons WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapLesson(row) : undefined;
  }

  findLessonByFingerprint(fingerprint: string): LessonRecord | undefined {
    const row = this.db.prepare('SELECT * FROM lessons WHERE fingerprint = ?').get(fingerprint) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapLesson(row) : undefined;
  }

  upsertLesson(lesson: LessonRecord): LessonRecord {
    this.withTransaction(() => {
      this.db
        .prepare(`
          INSERT INTO lessons (
            id, fingerprint, specialist_id, module_key, title, trigger_cond, root_cause,
            rule, evidence, boundary, tags_json, severity, tier,
            reinforcements, prevented_count, hard_gate_id, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            module_key = excluded.module_key,
            title = excluded.title,
            trigger_cond = excluded.trigger_cond,
            root_cause = excluded.root_cause,
            rule = excluded.rule,
            evidence = excluded.evidence,
            boundary = excluded.boundary,
            tags_json = excluded.tags_json,
            severity = excluded.severity,
            tier = excluded.tier,
            reinforcements = excluded.reinforcements,
            prevented_count = excluded.prevented_count,
            hard_gate_id = excluded.hard_gate_id,
            updated_at = excluded.updated_at
        `)
        .run(
          lesson.id,
          lesson.fingerprint,
          lesson.specialistId,
          lesson.moduleKey || null,
          lesson.title,
          lesson.trigger,
          lesson.rootCause,
          lesson.rule,
          lesson.evidence,
          lesson.boundary,
          JSON.stringify(lesson.tags || []),
          lesson.severity,
          lesson.tier,
          lesson.reinforcements,
          lesson.preventedCount,
          lesson.hardGateId || null,
          lesson.createdAt,
          lesson.updatedAt,
        );

      this.db.prepare('DELETE FROM lessons_fts WHERE lesson_id = ?').run(lesson.id);
      this.db
        .prepare(`
          INSERT INTO lessons_fts (lesson_id, specialist_id, title, trigger_cond, root_cause, rule, boundary, tags)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          lesson.id,
          lesson.specialistId,
          lesson.title,
          lesson.trigger,
          lesson.rootCause,
          lesson.rule,
          lesson.boundary,
          [...(lesson.tags || []), lesson.moduleKey || ''].filter(Boolean).join(' '),
        );
    });
    return lesson;
  }

  searchLessons(query: string, specialistId?: string, limit: number = 20): LessonRecord[] {
    const clean = query.trim().replace(/["'*^]/g, ' ');
    if (!clean) {
      return this.listLessons(specialistId ? { specialistId } : undefined).slice(0, limit);
    }

    try {
      const ftsQuery = clean
        .split(/\s+/)
        .filter(Boolean)
        .map((tok) => `"${tok}"`)
        .join(' OR ');

      const sql = specialistId
        ? `
          SELECT l.* FROM lessons_fts f
          JOIN lessons l ON l.id = f.lesson_id
          WHERE lessons_fts MATCH ? AND l.specialist_id = ?
          ORDER BY bm25(lessons_fts) ASC
          LIMIT ?
        `
        : `
          SELECT l.* FROM lessons_fts f
          JOIN lessons l ON l.id = f.lesson_id
          WHERE lessons_fts MATCH ?
          ORDER BY bm25(lessons_fts) ASC
          LIMIT ?
        `;
      const rows = (
        specialistId
          ? this.db.prepare(sql).all(ftsQuery, specialistId, limit)
          : this.db.prepare(sql).all(ftsQuery, limit)
      ) as Record<string, unknown>[];
      if (rows.length > 0) return rows.map((r) => this.mapLesson(r));
    } catch {
      // Fall through to LIKE
    }

    const like = `%${clean}%`;
    const rows = (
      specialistId
        ? this.db
            .prepare(`
              SELECT * FROM lessons
              WHERE specialist_id = ? AND (title LIKE ? OR rule LIKE ? OR root_cause LIKE ? OR tags_json LIKE ? OR module_key LIKE ?)
              ORDER BY updated_at DESC LIMIT ?
            `)
            .all(specialistId, like, like, like, like, like, limit)
        : this.db
            .prepare(`
              SELECT * FROM lessons
              WHERE title LIKE ? OR rule LIKE ? OR root_cause LIKE ? OR tags_json LIKE ? OR module_key LIKE ?
              ORDER BY updated_at DESC LIMIT ?
            `)
            .all(like, like, like, like, like, limit)
    ) as Record<string, unknown>[];
    return rows.map((r) => this.mapLesson(r));
  }

  // ---- Hard Gates ----

  private mapHardGate(row: Record<string, unknown>): HardGateRule {
    return {
      id: String(row.id),
      lessonId: String(row.lesson_id),
      specialistId: String(row.specialist_id),
      name: String(row.name),
      description: String(row.description),
      fileGlob: String(row.file_glob),
      kind: String(row.kind) as HardGateRule['kind'],
      pattern: String(row.pattern),
      severity: String(row.severity || 'high') as HardGateRule['severity'],
      enabled: Boolean(row.enabled),
      hitCount: Number(row.hit_count || 0),
      createdAt: String(row.created_at),
    };
  }

  listHardGates(): HardGateRule[] {
    const rows = this.db.prepare('SELECT * FROM hard_gates ORDER BY created_at DESC').all() as Record<
      string,
      unknown
    >[];
    return rows.map((r) => this.mapHardGate(r));
  }

  upsertHardGate(gate: HardGateRule): HardGateRule {
    this.db
      .prepare(`
        INSERT INTO hard_gates (
          id, lesson_id, specialist_id, name, description,
          file_glob, kind, pattern, severity, enabled, hit_count, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          description = excluded.description,
          file_glob = excluded.file_glob,
          kind = excluded.kind,
          pattern = excluded.pattern,
          severity = excluded.severity,
          enabled = excluded.enabled,
          hit_count = excluded.hit_count
      `)
      .run(
        gate.id,
        gate.lessonId,
        gate.specialistId,
        gate.name,
        gate.description,
        gate.fileGlob,
        gate.kind,
        gate.pattern,
        gate.severity,
        gate.enabled ? 1 : 0,
        gate.hitCount || 0,
        gate.createdAt,
      );
    return gate;
  }

  // ---- Correction Inbox ----

  private mapCorrection(row: Record<string, unknown>): CorrectionInboxItem {
    return {
      id: String(row.id),
      specialistId: String(row.specialist_id),
      moduleKey: row.module_key ? String(row.module_key) : undefined,
      source: String(row.source) as CorrectionInboxItem['source'],
      sourceRefId: String(row.source_ref_id),
      rawFeedback: String(row.raw_feedback),
      contextExcerpt: String(row.context_excerpt || ''),
      status: String(row.status || 'pending') as CorrectionInboxItem['status'],
      lessonId: row.lesson_id ? String(row.lesson_id) : undefined,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  listCorrections(status?: CorrectionInboxItem['status']): CorrectionInboxItem[] {
    const rows = (
      status
        ? this.db
            .prepare('SELECT * FROM correction_inbox WHERE status = ? ORDER BY created_at DESC')
            .all(status)
        : this.db.prepare('SELECT * FROM correction_inbox ORDER BY created_at DESC').all()
    ) as Record<string, unknown>[];
    return rows.map((r) => this.mapCorrection(r));
  }

  getCorrection(id: string): CorrectionInboxItem | undefined {
    const row = this.db.prepare('SELECT * FROM correction_inbox WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapCorrection(row) : undefined;
  }

  createCorrection(item: CorrectionInboxItem): CorrectionInboxItem {
    this.db
      .prepare(`
        INSERT INTO correction_inbox (
          id, specialist_id, module_key, source, source_ref_id, raw_feedback,
          context_excerpt, status, lesson_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        item.id,
        item.specialistId,
        item.moduleKey || null,
        item.source,
        item.sourceRefId,
        item.rawFeedback,
        item.contextExcerpt || '',
        item.status,
        item.lessonId || null,
        item.createdAt,
        item.updatedAt,
      );
    return item;
  }

  updateCorrection(
    id: string,
    patch: Partial<Pick<CorrectionInboxItem, 'status' | 'lessonId' | 'rawFeedback'>>,
  ): CorrectionInboxItem | undefined {
    const existing = this.getCorrection(id);
    if (!existing) return undefined;
    const merged: CorrectionInboxItem = {
      ...existing,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    this.db
      .prepare(`
        UPDATE correction_inbox
        SET status = ?, lesson_id = ?, raw_feedback = ?, updated_at = ?
        WHERE id = ?
      `)
      .run(merged.status, merged.lessonId || null, merged.rawFeedback, merged.updatedAt, id);
    return merged;
  }

  // ---- Direct Consult Sessions & Messages ----

  private mapConsultMessage(row: Record<string, unknown>): ConsultMessage {
    return {
      id: String(row.id),
      sessionId: String(row.session_id),
      role: String(row.role) as ConsultMessage['role'],
      content: String(row.content || ''),
      thinking: String(row.thinking || ''),
      handoff: String(row.handoff || ''),
      resourceRequest: parseJson(row.resource_request_json, null),
      resourceResponse: parseJson(row.resource_response_json, null),
      engine: row.engine ? (String(row.engine) as EngineType) : undefined,
      durationMs: row.duration_ms === null || row.duration_ms === undefined ? undefined : Number(row.duration_ms),
      artifactId: row.artifact_id ? String(row.artifact_id) : undefined,
      createdAt: String(row.created_at),
    };
  }

  private mapConsultSession(row: Record<string, unknown>, messages?: ConsultMessage[]): ConsultSession {
    return {
      id: String(row.id),
      specialistId: String(row.specialist_id),
      title: String(row.title),
      targetRepo: row.target_repo ? String(row.target_repo) : undefined,
      sandbox: String(row.sandbox || 'read-only') as ConsultSession['sandbox'],
      moduleKey: row.module_key ? String(row.module_key) : undefined,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      messages,
    };
  }

  listConsultSessions(specialistId?: string): ConsultSession[] {
    const rows = (
      specialistId
        ? this.db
            .prepare('SELECT * FROM consult_sessions WHERE specialist_id = ? ORDER BY updated_at DESC LIMIT 60')
            .all(specialistId)
        : this.db.prepare('SELECT * FROM consult_sessions ORDER BY updated_at DESC LIMIT 60').all()
    ) as Record<string, unknown>[];
    return rows.map((r) => this.mapConsultSession(r));
  }

  listConsultMessages(sessionId: string): ConsultMessage[] {
    const rows = this.db
      .prepare('SELECT * FROM consult_messages WHERE session_id = ? ORDER BY created_at ASC')
      .all(sessionId) as Record<string, unknown>[];
    return rows.map((r) => this.mapConsultMessage(r));
  }

  getConsultSession(sessionId: string): ConsultSession | undefined {
    const row = this.db.prepare('SELECT * FROM consult_sessions WHERE id = ?').get(sessionId) as
      | Record<string, unknown>
      | undefined;
    if (!row) return undefined;
    return this.mapConsultSession(row, this.listConsultMessages(sessionId));
  }

  createConsultSession(session: ConsultSession): ConsultSession {
    this.db
      .prepare(`
        INSERT INTO consult_sessions (
          id, specialist_id, title, target_repo, sandbox, module_key, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        session.id,
        session.specialistId,
        session.title,
        session.targetRepo || null,
        session.sandbox,
        session.moduleKey || null,
        session.createdAt,
        session.updatedAt,
      );
    return { ...session, messages: [] };
  }

  updateConsultSession(
    sessionId: string,
    patch: Partial<Pick<ConsultSession, 'title' | 'targetRepo' | 'sandbox' | 'moduleKey'>>,
  ): ConsultSession | undefined {
    const existing = this.getConsultSession(sessionId);
    if (!existing) return undefined;
    const now = new Date().toISOString();
    this.db
      .prepare(`
        UPDATE consult_sessions
        SET title = ?, target_repo = ?, sandbox = ?, module_key = ?, updated_at = ?
        WHERE id = ?
      `)
      .run(
        patch.title ?? existing.title,
        patch.targetRepo !== undefined ? patch.targetRepo || null : existing.targetRepo || null,
        patch.sandbox ?? existing.sandbox,
        patch.moduleKey !== undefined ? patch.moduleKey || null : existing.moduleKey || null,
        now,
        sessionId,
      );
    return this.getConsultSession(sessionId);
  }

  deleteConsultSession(sessionId: string): boolean {
    const res = this.db.prepare('DELETE FROM consult_sessions WHERE id = ?').run(sessionId);
    return Number(res.changes || 0) > 0;
  }

  addConsultMessage(message: ConsultMessage): ConsultMessage {
    this.withTransaction(() => {
      this.db
        .prepare(`
          INSERT INTO consult_messages (
            id, session_id, role, content, thinking, handoff,
            resource_request_json, resource_response_json, engine, duration_ms, artifact_id, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          message.id,
          message.sessionId,
          message.role,
          message.content,
          message.thinking || '',
          message.handoff || '',
          message.resourceRequest ? JSON.stringify(message.resourceRequest) : null,
          message.resourceResponse ? JSON.stringify(message.resourceResponse) : null,
          message.engine || null,
          message.durationMs ?? null,
          message.artifactId || null,
          message.createdAt,
        );
      this.db
        .prepare('UPDATE consult_sessions SET updated_at = ? WHERE id = ?')
        .run(message.createdAt, message.sessionId);
    });
    return message;
  }

  // ---- Specialist Final Deliverables Archive + FTS5 ----

  private mapArtifact(row: Record<string, unknown>): SpecialistArtifactRecord {
    return {
      id: String(row.id),
      specialistId: String(row.specialist_id),
      specialistVersion: Number(row.specialist_version || 1),
      engine: String(row.engine) as EngineType,
      moduleKey: row.module_key ? String(row.module_key) : undefined,
      source: String(row.source) as SpecialistArtifactRecord['source'],
      sourceRefId: String(row.source_ref_id),
      workflowId: row.workflow_id ? String(row.workflow_id) : undefined,
      projectRepo: row.project_repo ? String(row.project_repo) : undefined,
      title: String(row.title),
      requirementExcerpt: String(row.requirement_excerpt || ''),
      rawContent: String(row.raw_content || ''),
      finalContent: String(row.final_content || ''),
      handoffSummary: String(row.handoff_summary || ''),
      humanEdited: Boolean(row.human_edited),
      humanEditNote: String(row.human_edit_note || ''),
      peerRejectCount: Number(row.peer_reject_count || 0),
      tags: parseJson<string[]>(row.tags_json, []),
      filePath: String(row.file_path),
      sha256: String(row.sha256),
      lessonExtractedIds: parseJson<string[]>(row.lesson_extracted_ids_json, []),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  listArtifacts(filter: ArtifactFilter = {}): SpecialistArtifactRecord[] {
    const limit = filter.limit ?? 50;
    const q = (filter.q || '').trim().replace(/["'*^]/g, ' ');

    if (q) {
      try {
        const ftsQuery = q
          .split(/\s+/)
          .filter(Boolean)
          .map((t) => `"${t}"`)
          .join(' OR ');
        const rows = this.db
          .prepare(`
            SELECT a.* FROM specialist_artifacts_fts f
            JOIN specialist_artifacts a ON a.id = f.artifact_id
            WHERE specialist_artifacts_fts MATCH ?
            ORDER BY bm25(specialist_artifacts_fts) ASC
            LIMIT ?
          `)
          .all(ftsQuery, limit * 2) as Record<string, unknown>[];
        const filtered = rows.map((r) => this.mapArtifact(r)).filter((a) => {
          if (filter.specialistId && a.specialistId !== filter.specialistId) return false;
          if (filter.moduleKey && a.moduleKey !== filter.moduleKey) return false;
          if (filter.source && a.source !== filter.source) return false;
          if (filter.humanEdited !== undefined && a.humanEdited !== filter.humanEdited) return false;
          return true;
        });
        if (filtered.length > 0) return filtered.slice(0, limit);
      } catch {
        // fall through to SQL LIKE
      }
    }

    const clauses: string[] = [];
    const params: Array<string | number> = [];
    if (filter.specialistId) {
      clauses.push('specialist_id = ?');
      params.push(filter.specialistId);
    }
    if (filter.moduleKey) {
      clauses.push('module_key = ?');
      params.push(filter.moduleKey);
    }
    if (filter.source) {
      clauses.push('source = ?');
      params.push(filter.source);
    }
    if (filter.humanEdited !== undefined) {
      clauses.push('human_edited = ?');
      params.push(filter.humanEdited ? 1 : 0);
    }
    if (q) {
      const like = `%${q}%`;
      clauses.push('(title LIKE ? OR final_content LIKE ? OR handoff_summary LIKE ? OR module_key LIKE ?)');
      params.push(like, like, like, like);
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = this.db
      .prepare(`SELECT * FROM specialist_artifacts ${where} ORDER BY created_at DESC LIMIT ?`)
      .all(...params, limit) as Record<string, unknown>[];
    return rows.map((r) => this.mapArtifact(r));
  }

  getArtifact(id: string): SpecialistArtifactRecord | undefined {
    const row = this.db.prepare('SELECT * FROM specialist_artifacts WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapArtifact(row) : undefined;
  }

  upsertArtifact(artifact: SpecialistArtifactRecord): SpecialistArtifactRecord {
    this.withTransaction(() => {
      this.db
        .prepare(`
          INSERT INTO specialist_artifacts (
            id, specialist_id, specialist_version, engine, module_key, source, source_ref_id,
            workflow_id, project_repo, title, requirement_excerpt, raw_content, final_content,
            handoff_summary, human_edited, human_edit_note, peer_reject_count,
            tags_json, file_path, sha256, lesson_extracted_ids_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            module_key = excluded.module_key,
            title = excluded.title,
            final_content = excluded.final_content,
            handoff_summary = excluded.handoff_summary,
            human_edited = excluded.human_edited,
            human_edit_note = excluded.human_edit_note,
            peer_reject_count = excluded.peer_reject_count,
            tags_json = excluded.tags_json,
            file_path = excluded.file_path,
            sha256 = excluded.sha256,
            lesson_extracted_ids_json = excluded.lesson_extracted_ids_json,
            updated_at = excluded.updated_at
        `)
        .run(
          artifact.id,
          artifact.specialistId,
          artifact.specialistVersion,
          artifact.engine,
          artifact.moduleKey || null,
          artifact.source,
          artifact.sourceRefId,
          artifact.workflowId || null,
          artifact.projectRepo || null,
          artifact.title,
          artifact.requirementExcerpt || '',
          artifact.rawContent,
          artifact.finalContent,
          artifact.handoffSummary || '',
          artifact.humanEdited ? 1 : 0,
          artifact.humanEditNote || '',
          artifact.peerRejectCount || 0,
          JSON.stringify(artifact.tags || []),
          artifact.filePath,
          artifact.sha256,
          JSON.stringify(artifact.lessonExtractedIds || []),
          artifact.createdAt,
          artifact.updatedAt,
        );

      this.db.prepare('DELETE FROM specialist_artifacts_fts WHERE artifact_id = ?').run(artifact.id);
      this.db
        .prepare(`
          INSERT INTO specialist_artifacts_fts (
            artifact_id, specialist_id, module_key, title, final_content, handoff_summary, human_edit_note
          ) VALUES (?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          artifact.id,
          artifact.specialistId,
          artifact.moduleKey || '',
          artifact.title,
          artifact.finalContent,
          artifact.handoffSummary || '',
          artifact.humanEditNote || '',
        );
    });
    return artifact;
  }

  countArtifactsBySpecialist(): Record<string, number> {
    const rows = this.db
      .prepare('SELECT specialist_id, COUNT(*) AS c FROM specialist_artifacts GROUP BY specialist_id')
      .all() as Array<{ specialist_id: string; c: number }>;
    const out: Record<string, number> = {};
    for (const r of rows) out[r.specialist_id] = Number(r.c || 0);
    return out;
  }

  // ---- Recent Directories & Workflow Schedules ----

  listRecentDirectories(limit: number = 10): string[] {
    const rows = this.db
      .prepare('SELECT path FROM recent_directories ORDER BY last_used_at DESC LIMIT ?')
      .all(limit) as Array<{ path: string }>;
    return rows.map((r) => String(r.path));
  }

  touchRecentDirectory(dirPath: string): void {
    const clean = dirPath.trim();
    if (!clean) return;
    this.db
      .prepare(`
        INSERT INTO recent_directories (path, last_used_at)
        VALUES (?, ?)
        ON CONFLICT(path) DO UPDATE SET last_used_at = excluded.last_used_at
      `)
      .run(clean, new Date().toISOString());
  }

  private mapSchedule(row: Record<string, unknown>): WorkflowSchedule {
    return {
      id: String(row.id),
      name: String(row.name),
      workflowId: String(row.workflow_id),
      requirement: String(row.requirement),
      targetRepo: String(row.target_repo),
      frequency: String(row.frequency || 'daily') as WorkflowSchedule['frequency'],
      timeOfDay: String(row.time_of_day || '09:00'),
      daysOfWeek: parseJson<number[]>(row.days_of_week_json, [1, 2, 3, 4, 5]),
      intervalMinutes: Number(row.interval_minutes || 120),
      bypassApprovals: Boolean(row.bypass_approvals),
      enabled: Boolean(row.enabled),
      lastRunAt: row.last_run_at ? String(row.last_run_at) : undefined,
      lastRunId: row.last_run_id ? String(row.last_run_id) : undefined,
      nextRunAt: row.next_run_at ? String(row.next_run_at) : undefined,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  listSchedules(): WorkflowSchedule[] {
    const rows = this.db
      .prepare('SELECT * FROM workflow_schedules ORDER BY enabled DESC, updated_at DESC')
      .all() as Record<string, unknown>[];
    return rows.map((r) => this.mapSchedule(r));
  }

  getSchedule(id: string): WorkflowSchedule | undefined {
    const row = this.db.prepare('SELECT * FROM workflow_schedules WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapSchedule(row) : undefined;
  }

  upsertSchedule(schedule: WorkflowSchedule): WorkflowSchedule {
    const updated: WorkflowSchedule = { ...schedule, updatedAt: new Date().toISOString() };
    this.db
      .prepare(`
        INSERT INTO workflow_schedules (
          id, name, workflow_id, requirement, target_repo, frequency, time_of_day,
          days_of_week_json, interval_minutes, bypass_approvals, enabled,
          last_run_at, last_run_id, next_run_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          workflow_id = excluded.workflow_id,
          requirement = excluded.requirement,
          target_repo = excluded.target_repo,
          frequency = excluded.frequency,
          time_of_day = excluded.time_of_day,
          days_of_week_json = excluded.days_of_week_json,
          interval_minutes = excluded.interval_minutes,
          bypass_approvals = excluded.bypass_approvals,
          enabled = excluded.enabled,
          last_run_at = excluded.last_run_at,
          last_run_id = excluded.last_run_id,
          next_run_at = excluded.next_run_at,
          updated_at = excluded.updated_at
      `)
      .run(
        updated.id,
        updated.name,
        updated.workflowId,
        updated.requirement,
        updated.targetRepo,
        updated.frequency,
        updated.timeOfDay,
        JSON.stringify(updated.daysOfWeek || [1, 2, 3, 4, 5]),
        updated.intervalMinutes || 120,
        updated.bypassApprovals ? 1 : 0,
        updated.enabled ? 1 : 0,
        updated.lastRunAt || null,
        updated.lastRunId || null,
        updated.nextRunAt || null,
        updated.createdAt,
        updated.updatedAt,
      );
    return updated;
  }

  deleteSchedule(id: string): boolean {
    const res = this.db.prepare('DELETE FROM workflow_schedules WHERE id = ?').run(id);
    return Number(res.changes || 0) > 0;
  }

  deleteSchedulesByWorkflow(workflowId: string): number {
    const res = this.db.prepare('DELETE FROM workflow_schedules WHERE workflow_id = ?').run(workflowId);
    return Number(res.changes || 0);
  }

  // ---- v3.3: Harness Error Stats & Per-Project Verification Profiles ----

  private mapHarnessErrorStat(row: Record<string, unknown>): HarnessErrorStat {
    return {
      fingerprint: String(row.fingerprint),
      projectRepo: String(row.project_repo || ''),
      command: String(row.command || ''),
      errorCode: String(row.error_code || ''),
      sampleError: String(row.sample_error || ''),
      hitCount: Number(row.hit_count || 1),
      lastFixSummary: String(row.last_fix_summary || ''),
      correctionId: row.correction_id ? String(row.correction_id) : undefined,
      lessonId: row.lesson_id ? String(row.lesson_id) : undefined,
      dismissed: Boolean(row.dismissed),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  getHarnessErrorStat(fingerprint: string): HarnessErrorStat | undefined {
    const row = this.db
      .prepare('SELECT * FROM harness_error_stats WHERE fingerprint = ?')
      .get(fingerprint) as Record<string, unknown> | undefined;
    return row ? this.mapHarnessErrorStat(row) : undefined;
  }

  upsertHarnessErrorStat(stat: HarnessErrorStat): HarnessErrorStat {
    const now = new Date().toISOString();
    const saved: HarnessErrorStat = {
      ...stat,
      createdAt: stat.createdAt || now,
      updatedAt: now,
    };
    this.db
      .prepare(`
        INSERT INTO harness_error_stats (
          fingerprint, project_repo, command, error_code, sample_error,
          hit_count, last_fix_summary, correction_id, lesson_id, dismissed,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(fingerprint) DO UPDATE SET
          project_repo = excluded.project_repo,
          command = excluded.command,
          error_code = excluded.error_code,
          sample_error = excluded.sample_error,
          hit_count = excluded.hit_count,
          last_fix_summary = excluded.last_fix_summary,
          correction_id = excluded.correction_id,
          lesson_id = excluded.lesson_id,
          dismissed = excluded.dismissed,
          updated_at = excluded.updated_at
      `)
      .run(
        saved.fingerprint,
        saved.projectRepo,
        saved.command,
        saved.errorCode || '',
        saved.sampleError,
        saved.hitCount,
        saved.lastFixSummary || '',
        saved.correctionId || null,
        saved.lessonId || null,
        saved.dismissed ? 1 : 0,
        saved.createdAt,
        saved.updatedAt,
      );
    return saved;
  }

  listHarnessErrorStats(projectRepo?: string, limit: number = 50): HarnessErrorStat[] {
    const safeLimit = Math.max(1, Math.min(200, limit));
    if (projectRepo && projectRepo.trim()) {
      const rows = this.db
        .prepare('SELECT * FROM harness_error_stats WHERE project_repo = ? ORDER BY hit_count DESC, updated_at DESC LIMIT ?')
        .all(projectRepo.trim(), safeLimit) as Record<string, unknown>[];
      return rows.map((r) => this.mapHarnessErrorStat(r));
    }
    const rows = this.db
      .prepare('SELECT * FROM harness_error_stats ORDER BY hit_count DESC, updated_at DESC LIMIT ?')
      .all(safeLimit) as Record<string, unknown>[];
    return rows.map((r) => this.mapHarnessErrorStat(r));
  }

  markHarnessErrorDismissedByCorrection(correctionId: string): void {
    this.db
      .prepare('UPDATE harness_error_stats SET dismissed = 1, updated_at = ? WHERE correction_id = ?')
      .run(new Date().toISOString(), correctionId);
  }

  private normalizeRepoKey(projectRepo: string): string {
    return path.resolve(projectRepo.trim()).replace(/\\/g, '/').toLowerCase();
  }

  getProjectVerificationProfile(projectRepo: string): ProjectVerificationProfile | undefined {
    if (!projectRepo?.trim()) return undefined;
    const key = `project_verification:${this.normalizeRepoKey(projectRepo)}`;
    const raw = this.getSetting(key);
    return parseJson<ProjectVerificationProfile | undefined>(raw, undefined);
  }

  saveProjectVerificationProfile(profile: ProjectVerificationProfile): ProjectVerificationProfile {
    const saved: ProjectVerificationProfile = {
      ...profile,
      projectRepo: profile.projectRepo.trim(),
      updatedAt: new Date().toISOString(),
    };
    const key = `project_verification:${this.normalizeRepoKey(saved.projectRepo)}`;
    this.setSetting(key, JSON.stringify(saved));
    return saved;
  }

  listProjectVerificationProfiles(): ProjectVerificationProfile[] {
    const rows = this.db
      .prepare("SELECT value FROM app_settings WHERE key LIKE 'project_verification:%' ORDER BY updated_at DESC")
      .all() as Array<{ value: string }>;
    const list: ProjectVerificationProfile[] = [];
    for (const r of rows) {
      const parsed = parseJson<ProjectVerificationProfile | undefined>(r.value, undefined);
      if (parsed) list.push(parsed);
    }
    return list;
  }

  // ---- Migrations & Storage Info ----

  hasMigration(id: string): boolean {
    const row = this.db.prepare('SELECT id FROM schema_migrations WHERE id = ?').get(id);
    return Boolean(row);
  }

  recordMigration(id: string): void {
    this.db
      .prepare('INSERT OR IGNORE INTO schema_migrations (id, applied_at) VALUES (?, ?)')
      .run(id, new Date().toISOString());
  }

  getStorageInfo(): StorageInfo {
    const count = (sql: string): number => {
      const row = this.db.prepare(sql).get() as { c: number } | undefined;
      return Number(row?.c || 0);
    };

    return {
      dataDir: this.paths.dataDir,
      dbPath: this.paths.dbPath,
      archivesDir: this.paths.archivesDir,
      backupsDir: this.paths.backupsDir,
      migratedFromLegacy: this.hasMigration('legacy_json_v1'),
      counts: {
        specialists: count('SELECT COUNT(*) AS c FROM specialists'),
        interviewAttempts: count('SELECT COUNT(*) AS c FROM interview_attempts'),
        workflows: count('SELECT COUNT(*) AS c FROM workflows'),
        workflowRuns: count('SELECT COUNT(*) AS c FROM workflow_runs'),
        lessons: count('SELECT COUNT(*) AS c FROM lessons'),
        draftLessons: count("SELECT COUNT(*) AS c FROM lessons WHERE tier = 'draft'"),
        hardGates: count('SELECT COUNT(*) AS c FROM hard_gates'),
        pendingCorrections: count("SELECT COUNT(*) AS c FROM correction_inbox WHERE status = 'pending'"),
        artifacts: count('SELECT COUNT(*) AS c FROM specialist_artifacts'),
        consultSessions: count('SELECT COUNT(*) AS c FROM consult_sessions'),
        schedules: count('SELECT COUNT(*) AS c FROM workflow_schedules'),
      },
    };
  }

  // ---- Feishu / IM Bot Gateway ----

  listBotChannels(): BotChannelConfig[] {
    const rows = this.db
      .prepare('SELECT * FROM bot_channels ORDER BY created_at DESC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapBotChannelRow(r));
  }

  getBotChannel(id: string): BotChannelConfig | undefined {
    const row = this.db
      .prepare('SELECT * FROM bot_channels WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapBotChannelRow(row) : undefined;
  }

  upsertBotChannel(channel: BotChannelConfig): BotChannelConfig {
    const now = new Date().toISOString();
    const existing = this.getBotChannel(channel.id);
    const appSecret = channel.appSecret ?? existing?.appSecret ?? '';
    const saved: BotChannelConfig = {
      ...channel,
      appSecret,
      createdAt: existing?.createdAt || channel.createdAt || now,
      updatedAt: now,
    };
    this.db
      .prepare(`
        INSERT INTO bot_channels (
          id, platform, name, app_id, app_secret, enabled, status, last_error,
          default_specialist_id, specialist_ids_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          platform = excluded.platform,
          name = excluded.name,
          app_id = excluded.app_id,
          app_secret = excluded.app_secret,
          enabled = excluded.enabled,
          status = excluded.status,
          last_error = excluded.last_error,
          default_specialist_id = excluded.default_specialist_id,
          specialist_ids_json = excluded.specialist_ids_json,
          updated_at = excluded.updated_at
      `)
      .run(
        saved.id,
        saved.platform || 'feishu',
        saved.name || '机器人',
        saved.appId || '',
        appSecret,
        saved.enabled ? 1 : 0,
        saved.status || 'disconnected',
        saved.lastError || null,
        saved.defaultSpecialistId || null,
        JSON.stringify(saved.specialistIds || []),
        saved.createdAt,
        saved.updatedAt,
      );
    return this.getBotChannel(saved.id)!;
  }

  deleteBotChannel(id: string): boolean {
    let deleted = false;
    this.withTransaction(() => {
      this.db
        .prepare('DELETE FROM bot_messages WHERE room_id IN (SELECT id FROM bot_rooms WHERE channel_id = ?)')
        .run(id);
      this.db.prepare('DELETE FROM bot_rooms WHERE channel_id = ?').run(id);
      const res = this.db.prepare('DELETE FROM bot_channels WHERE id = ?').run(id);
      deleted = res.changes > 0;
    });
    return deleted;
  }

  private mapBotChannelRow(r: Record<string, unknown>): BotChannelConfig {
    return {
      id: String(r.id),
      platform: (String(r.platform) as BotChannelConfig['platform']) || 'feishu',
      name: String(r.name),
      appId: String(r.app_id),
      appSecret: String(r.app_secret || ''),
      enabled: Boolean(r.enabled),
      status: (String(r.status) as BotChannelConfig['status']) || 'disconnected',
      lastError: r.last_error ? String(r.last_error) : undefined,
      defaultSpecialistId: r.default_specialist_id ? String(r.default_specialist_id) : undefined,
      specialistIds: parseJson<string[]>(String(r.specialist_ids_json || '[]'), []),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  listBotRooms(channelId?: string): BotRoomConfig[] {
    const rows = channelId
      ? (this.db
          .prepare('SELECT * FROM bot_rooms WHERE channel_id = ? ORDER BY updated_at DESC')
          .all(channelId) as Array<Record<string, unknown>>)
      : (this.db
          .prepare('SELECT * FROM bot_rooms ORDER BY updated_at DESC')
          .all() as Array<Record<string, unknown>>);
    return rows.map((r) => this.mapBotRoomRow(r));
  }

  getBotRoom(id: string): BotRoomConfig | undefined {
    const row = this.db
      .prepare('SELECT * FROM bot_rooms WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapBotRoomRow(row) : undefined;
  }

  getBotRoomByChat(channelId: string, chatId: string): BotRoomConfig | undefined {
    const row = this.db
      .prepare('SELECT * FROM bot_rooms WHERE channel_id = ? AND chat_id = ?')
      .get(channelId, chatId) as Record<string, unknown> | undefined;
    return row ? this.mapBotRoomRow(row) : undefined;
  }

  upsertBotRoom(room: BotRoomConfig): BotRoomConfig {
    const now = new Date().toISOString();
    const existing = this.getBotRoom(room.id) || this.getBotRoomByChat(room.channelId, room.chatId);
    const id = existing?.id || room.id;
    const saved: BotRoomConfig = {
      ...room,
      id,
      createdAt: existing?.createdAt || room.createdAt || now,
      updatedAt: now,
    };
    this.db
      .prepare(`
        INSERT INTO bot_rooms (
          id, channel_id, chat_id, chat_type, title, mode,
          specialist_ids_json, default_specialist_id, max_discuss_rounds,
          target_repo, sandbox, admin_open_ids_json, active, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          title = excluded.title,
          mode = excluded.mode,
          specialist_ids_json = excluded.specialist_ids_json,
          default_specialist_id = excluded.default_specialist_id,
          max_discuss_rounds = excluded.max_discuss_rounds,
          target_repo = excluded.target_repo,
          sandbox = excluded.sandbox,
          admin_open_ids_json = excluded.admin_open_ids_json,
          active = excluded.active,
          updated_at = excluded.updated_at
      `)
      .run(
        saved.id,
        saved.channelId,
        saved.chatId,
        saved.chatType || 'group',
        saved.title || existing?.title || '未命名会话',
        saved.mode || existing?.mode || 'mention',
        JSON.stringify(saved.specialistIds || []),
        saved.defaultSpecialistId || null,
        saved.maxDiscussRounds || 8,
        saved.targetRepo || null,
        saved.sandbox === 'workspace-write' ? 'workspace-write' : 'read-only',
        JSON.stringify(saved.adminOpenIds || []),
        saved.active ? 1 : 0,
        saved.createdAt,
        saved.updatedAt,
      );
    return this.getBotRoom(saved.id)!;
  }

  deleteBotRoom(id: string): boolean {
    const res = this.db.prepare('DELETE FROM bot_rooms WHERE id = ?').run(id);
    return res.changes > 0;
  }

  private mapBotRoomRow(r: Record<string, unknown>): BotRoomConfig {
    return {
      id: String(r.id),
      channelId: String(r.channel_id),
      chatId: String(r.chat_id),
      chatType: (String(r.chat_type) as 'group' | 'p2p') || 'group',
      title: String(r.title),
      mode: (String(r.mode) as BotRoomConfig['mode']) || 'mention',
      specialistIds: parseJson<string[]>(String(r.specialist_ids_json || '[]'), []),
      defaultSpecialistId: r.default_specialist_id ? String(r.default_specialist_id) : undefined,
      maxDiscussRounds: Number(r.max_discuss_rounds || 8),
      targetRepo: r.target_repo ? String(r.target_repo) : undefined,
      sandbox: r.sandbox === 'workspace-write' ? 'workspace-write' : 'read-only',
      adminOpenIds: parseJson<string[]>(String(r.admin_open_ids_json || '[]'), []),
      active: Boolean(r.active),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  listBotMessages(roomId?: string, limit = 100): BotMessageRecord[] {
    const safeLimit = Math.max(1, Math.min(500, limit));
    const rows = roomId
      ? (this.db
          .prepare('SELECT * FROM bot_messages WHERE room_id = ? ORDER BY created_at DESC LIMIT ?')
          .all(roomId, safeLimit) as Array<Record<string, unknown>>)
      : (this.db
          .prepare('SELECT * FROM bot_messages ORDER BY created_at DESC LIMIT ?')
          .all(safeLimit) as Array<Record<string, unknown>>);
    return rows.map((r) => this.mapBotMessageRow(r)).reverse();
  }

  getBotMessageByPlatformId(platformMsgId: string): BotMessageRecord | undefined {
    const row = this.db
      .prepare('SELECT * FROM bot_messages WHERE platform_msg_id = ?')
      .get(platformMsgId) as Record<string, unknown> | undefined;
    return row ? this.mapBotMessageRow(row) : undefined;
  }

  upsertBotMessage(msg: BotMessageRecord): BotMessageRecord {
    this.db
      .prepare(`
        INSERT INTO bot_messages (
          id, room_id, platform_msg_id, root_id, parent_id,
          sender_type, sender_id, sender_name, specialist_id,
          content, engine, duration_ms, status, error_message, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(platform_msg_id) DO UPDATE SET
          content = excluded.content,
          engine = excluded.engine,
          duration_ms = excluded.duration_ms,
          status = excluded.status,
          error_message = excluded.error_message
      `)
      .run(
        msg.id,
        msg.roomId,
        msg.platformMsgId,
        msg.rootId || null,
        msg.parentId || null,
        msg.senderType,
        msg.senderId,
        msg.senderName || null,
        msg.specialistId || null,
        msg.content,
        msg.engine || null,
        msg.durationMs ?? null,
        msg.status,
        msg.errorMessage || null,
        msg.createdAt,
      );
    return this.getBotMessageByPlatformId(msg.platformMsgId)!;
  }

  private mapBotMessageRow(r: Record<string, unknown>): BotMessageRecord {
    return {
      id: String(r.id),
      roomId: String(r.room_id),
      platformMsgId: String(r.platform_msg_id),
      rootId: r.root_id ? String(r.root_id) : undefined,
      parentId: r.parent_id ? String(r.parent_id) : undefined,
      senderType: (String(r.sender_type) as BotMessageRecord['senderType']) || 'user',
      senderId: String(r.sender_id),
      senderName: r.sender_name ? String(r.sender_name) : undefined,
      specialistId: r.specialist_id ? String(r.specialist_id) : undefined,
      content: String(r.content),
      engine: r.engine ? (String(r.engine) as BotMessageRecord['engine']) : undefined,
      durationMs: r.duration_ms !== null && r.duration_ms !== undefined ? Number(r.duration_ms) : undefined,
      status: (String(r.status) as BotMessageRecord['status']) || 'done',
      errorMessage: r.error_message ? String(r.error_message) : undefined,
      createdAt: String(r.created_at),
    };
  }
}
