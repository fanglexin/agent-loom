-- Agent Guild v3.1 SQLite Permanent Schema (WAL + Foreign Keys + FTS5)

CREATE TABLE IF NOT EXISTS schema_migrations (
  id TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS device_engines (
  engine TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  adapter_kind TEXT NOT NULL DEFAULT 'antigravity',
  provider_preset TEXT,
  binary_override TEXT,
  base_url TEXT,
  api_key TEXT,
  custom_args TEXT,
  available_models_json TEXT NOT NULL DEFAULT '[]',
  enabled_models_json TEXT NOT NULL DEFAULT '[]',
  default_model TEXT NOT NULL DEFAULT 'default',
  default_timeout_sec INTEGER NOT NULL DEFAULT 300,
  max_concurrency INTEGER NOT NULL DEFAULT 2,
  supports_streaming INTEGER NOT NULL DEFAULT 1,
  enabled INTEGER NOT NULL DEFAULT 1,
  source TEXT NOT NULL DEFAULT 'builtin',
  notes TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS specialists (
  id TEXT PRIMARY KEY,
  persona_name TEXT,
  name TEXT NOT NULL,
  role_title TEXT NOT NULL,
  tagline TEXT NOT NULL,
  specialty_tags_json TEXT NOT NULL DEFAULT '[]',
  color TEXT NOT NULL,
  engine TEXT NOT NULL,
  engine_configured INTEGER NOT NULL DEFAULT 1,
  bound_skills_json TEXT NOT NULL DEFAULT '[]',
  model TEXT NOT NULL DEFAULT 'default',
  effort TEXT NOT NULL DEFAULT 'high',
  sandbox TEXT NOT NULL DEFAULT 'read-only',
  prompt_mode TEXT NOT NULL DEFAULT 'structured',
  version INTEGER NOT NULL DEFAULT 1,
  hire_status TEXT NOT NULL DEFAULT 'candidate',
  locked_engine INTEGER NOT NULL DEFAULT 0,
  is_meta_interviewer INTEGER NOT NULL DEFAULT 0,
  benchmark_policy TEXT,
  output_contract_json TEXT,
  resource_hints_json TEXT NOT NULL DEFAULT '[]',
  allowed_capabilities_json TEXT NOT NULL DEFAULT '[]',
  forbidden_capabilities_json TEXT NOT NULL DEFAULT '[]',
  input_artifacts_json TEXT NOT NULL DEFAULT '[]',
  output_artifacts_json TEXT NOT NULL DEFAULT '[]',
  system_prompt TEXT NOT NULL,
  interview_cases_json TEXT NOT NULL DEFAULT '[]',
  upgrade_log_json TEXT NOT NULL DEFAULT '[]',
  sort_order INTEGER NOT NULL DEFAULT 100,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS interview_attempts (
  id TEXT PRIMARY KEY,
  specialist_id TEXT NOT NULL,
  candidate_version INTEGER NOT NULL,
  engine TEXT NOT NULL,
  model TEXT NOT NULL,
  case_title TEXT NOT NULL,
  prompt TEXT NOT NULL,
  full_prompt TEXT,
  injected_lesson_ids_json TEXT NOT NULL DEFAULT '[]',
  thinking TEXT NOT NULL DEFAULT '',
  response TEXT NOT NULL DEFAULT '',
  trace_events_json TEXT NOT NULL DEFAULT '[]',
  usage_json TEXT,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  exit_code INTEGER NOT NULL DEFAULT 0,
  score INTEGER,
  verdict TEXT NOT NULL DEFAULT 'pending',
  reviewer_notes TEXT NOT NULL DEFAULT '',
  interviewer_eval_json TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (specialist_id) REFERENCES specialists(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_attempts_specialist_created
  ON interview_attempts(specialist_id, created_at DESC);

CREATE TABLE IF NOT EXISTS workflows (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  require_hired_only INTEGER NOT NULL DEFAULT 0,
  prompt_mode TEXT,
  verification_json TEXT,
  nodes_json TEXT NOT NULL DEFAULT '[]',
  edges_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS workflow_runs (
  id TEXT PRIMARY KEY,
  workflow_id TEXT NOT NULL,
  workflow_name TEXT NOT NULL,
  requirement TEXT NOT NULL,
  target_repo TEXT NOT NULL,
  mode TEXT NOT NULL,
  entry_node_id TEXT,
  execution_mode TEXT NOT NULL,
  status TEXT NOT NULL,
  pending_approval_node_id TEXT,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  artifacts_dir TEXT NOT NULL,
  lessons_learned INTEGER NOT NULL DEFAULT 0,
  priority INTEGER NOT NULL DEFAULT 0,
  prompt_mode TEXT,
  verification_json TEXT,
  parent_batch_id TEXT,
  queue_reason TEXT,
  archived_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_runs_started
  ON workflow_runs(started_at DESC);

CREATE INDEX IF NOT EXISTS idx_runs_workflow_started
  ON workflow_runs(workflow_id, started_at DESC);

CREATE TABLE IF NOT EXISTS run_node_executions (
  run_id TEXT NOT NULL,
  node_id TEXT NOT NULL,
  specialist_id TEXT NOT NULL,
  module_key TEXT,
  label TEXT NOT NULL,
  engine TEXT NOT NULL,
  status TEXT NOT NULL,
  require_approval INTEGER NOT NULL DEFAULT 0,
  revision_count INTEGER NOT NULL DEFAULT 0,
  human_feedback TEXT,
  raw_output TEXT,
  final_handoff TEXT,
  human_edited INTEGER NOT NULL DEFAULT 0,
  human_edit_note TEXT,
  pending_resource_request_json TEXT,
  peer_reject_history_json TEXT NOT NULL DEFAULT '[]',
  artifact_id TEXT,
  started_at TEXT,
  finished_at TEXT,
  duration_ms INTEGER,
  exit_code INTEGER,
  injected_lesson_ids_json TEXT NOT NULL DEFAULT '[]',
  output_preview TEXT NOT NULL DEFAULT '',
  artifact_path TEXT,
  verification_rounds_json TEXT NOT NULL DEFAULT '[]',
  verification_passed INTEGER,
  error TEXT,
  PRIMARY KEY (run_id, node_id),
  FOREIGN KEY (run_id) REFERENCES workflow_runs(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_node_exec_node
  ON run_node_executions(node_id);

CREATE TABLE IF NOT EXISTS lessons (
  id TEXT PRIMARY KEY,
  fingerprint TEXT NOT NULL UNIQUE,
  specialist_id TEXT NOT NULL,
  module_key TEXT,
  title TEXT NOT NULL,
  trigger_cond TEXT NOT NULL,
  root_cause TEXT NOT NULL,
  rule TEXT NOT NULL,
  evidence TEXT NOT NULL,
  boundary TEXT NOT NULL,
  tags_json TEXT NOT NULL DEFAULT '[]',
  severity TEXT NOT NULL DEFAULT 'high',
  tier TEXT NOT NULL DEFAULT 'draft',
  reinforcements INTEGER NOT NULL DEFAULT 1,
  prevented_count INTEGER NOT NULL DEFAULT 0,
  hard_gate_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_lessons_specialist_tier
  ON lessons(specialist_id, tier);

CREATE VIRTUAL TABLE IF NOT EXISTS lessons_fts USING fts5(
  lesson_id UNINDEXED,
  specialist_id,
  title,
  trigger_cond,
  root_cause,
  rule,
  boundary,
  tags
);

CREATE TABLE IF NOT EXISTS hard_gates (
  id TEXT PRIMARY KEY,
  lesson_id TEXT NOT NULL,
  specialist_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  file_glob TEXT NOT NULL,
  kind TEXT NOT NULL,
  pattern TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'high',
  enabled INTEGER NOT NULL DEFAULT 1,
  hit_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS correction_inbox (
  id TEXT PRIMARY KEY,
  specialist_id TEXT NOT NULL,
  module_key TEXT,
  source TEXT NOT NULL,
  source_ref_id TEXT NOT NULL,
  raw_feedback TEXT NOT NULL,
  context_excerpt TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  lesson_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_corrections_status_created
  ON correction_inbox(status, created_at DESC);

-- v3.1: Direct Consult Multi-Turn Sessions
CREATE TABLE IF NOT EXISTS consult_sessions (
  id TEXT PRIMARY KEY,
  specialist_id TEXT NOT NULL,
  title TEXT NOT NULL,
  target_repo TEXT,
  sandbox TEXT NOT NULL DEFAULT 'read-only',
  module_key TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (specialist_id) REFERENCES specialists(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_consult_sessions_sp
  ON consult_sessions(specialist_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS consult_messages (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  thinking TEXT NOT NULL DEFAULT '',
  handoff TEXT NOT NULL DEFAULT '',
  resource_request_json TEXT,
  resource_response_json TEXT,
  engine TEXT,
  duration_ms INTEGER,
  artifact_id TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (session_id) REFERENCES consult_sessions(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_consult_msgs_session
  ON consult_messages(session_id, created_at ASC);

-- v3.1: Permanent Specialist Final Deliverables Archive + FTS5
CREATE TABLE IF NOT EXISTS specialist_artifacts (
  id TEXT PRIMARY KEY,
  specialist_id TEXT NOT NULL,
  specialist_version INTEGER NOT NULL DEFAULT 1,
  engine TEXT NOT NULL,
  module_key TEXT,
  source TEXT NOT NULL,
  source_ref_id TEXT NOT NULL,
  workflow_id TEXT,
  project_repo TEXT,
  title TEXT NOT NULL,
  requirement_excerpt TEXT NOT NULL DEFAULT '',
  raw_content TEXT NOT NULL,
  final_content TEXT NOT NULL,
  handoff_summary TEXT NOT NULL DEFAULT '',
  human_edited INTEGER NOT NULL DEFAULT 0,
  human_edit_note TEXT NOT NULL DEFAULT '',
  peer_reject_count INTEGER NOT NULL DEFAULT 0,
  tags_json TEXT NOT NULL DEFAULT '[]',
  file_path TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  lesson_extracted_ids_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_artifacts_sp_created
  ON specialist_artifacts(specialist_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_artifacts_module_created
  ON specialist_artifacts(module_key, created_at DESC);

CREATE VIRTUAL TABLE IF NOT EXISTS specialist_artifacts_fts USING fts5(
  artifact_id UNINDEXED,
  specialist_id,
  module_key,
  title,
  final_content,
  handoff_summary,
  human_edit_note
);

-- v3.2: Recent Directories & Recurring Workflow Schedules
CREATE TABLE IF NOT EXISTS recent_directories (
  path TEXT PRIMARY KEY,
  last_used_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS workflow_schedules (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  workflow_id TEXT NOT NULL,
  requirement TEXT NOT NULL,
  target_repo TEXT NOT NULL,
  frequency TEXT NOT NULL DEFAULT 'daily',
  time_of_day TEXT NOT NULL DEFAULT '09:00',
  days_of_week_json TEXT NOT NULL DEFAULT '[1,2,3,4,5]',
  interval_minutes INTEGER NOT NULL DEFAULT 120,
  bypass_approvals INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_run_at TEXT,
  last_run_id TEXT,
  next_run_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_schedules_enabled_next
  ON workflow_schedules(enabled, next_run_at);

-- v3.3: Harness Error Fingerprint Stats (4-layer high-signal filter)
CREATE TABLE IF NOT EXISTS harness_error_stats (
  fingerprint TEXT PRIMARY KEY,
  project_repo TEXT NOT NULL,
  command TEXT NOT NULL,
  error_code TEXT NOT NULL DEFAULT '',
  sample_error TEXT NOT NULL,
  hit_count INTEGER NOT NULL DEFAULT 1,
  last_fix_summary TEXT NOT NULL DEFAULT '',
  correction_id TEXT,
  lesson_id TEXT,
  dismissed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_harness_stats_repo_updated
  ON harness_error_stats(project_repo, updated_at DESC);
