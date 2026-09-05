CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS tasks (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source          text NOT NULL,
  source_ref      text,
  parent_task_id  uuid,
  agent_id        text NOT NULL,
  input           text NOT NULL,
  status          text NOT NULL DEFAULT 'queued',
  result          text,
  error           text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  started_at      timestamptz,
  finished_at     timestamptz
);

CREATE INDEX IF NOT EXISTS tasks_status_idx ON tasks (status);
CREATE INDEX IF NOT EXISTS tasks_created_at_idx ON tasks (created_at);
CREATE INDEX IF NOT EXISTS tasks_source_ref_idx ON tasks (source_ref);

CREATE TABLE IF NOT EXISTS task_files (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id       uuid NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
  filename      text NOT NULL,
  storage_path  text NOT NULL,
  mime_type     text NOT NULL,
  size_bytes    bigint NOT NULL,
  sha256        text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS task_files_task_id_idx ON task_files (task_id);

CREATE TABLE IF NOT EXISTS task_events (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id     uuid NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
  type        text NOT NULL,
  message     text,
  data        jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS task_events_task_id_idx ON task_events (task_id);

CREATE TABLE IF NOT EXISTS model_usage (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id             uuid REFERENCES tasks (id) ON DELETE SET NULL,
  agent_id            text NOT NULL,
  model               text NOT NULL,
  input_tokens        integer NOT NULL DEFAULT 0,
  output_tokens       integer NOT NULL DEFAULT 0,
  cache_read_tokens   integer NOT NULL DEFAULT 0,
  cache_write_tokens  integer NOT NULL DEFAULT 0,
  cost_usd            numeric(12, 6) NOT NULL DEFAULT 0,
  created_at          timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS model_usage_task_id_idx ON model_usage (task_id);
CREATE INDEX IF NOT EXISTS model_usage_created_at_idx ON model_usage (created_at);
