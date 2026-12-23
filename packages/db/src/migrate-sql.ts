/** Bootstrap SQL for M3 core tables (fresh DB / PGlite). */
export const M3_CORE_SQL = `
DO $$ BEGIN
  CREATE TYPE save_mode AS ENUM ('CAREER', 'CLUB');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE allowlist_status AS ENUM ('ACTIVE', 'REVOKED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS profiles (
  id text PRIMARY KEY,
  display_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS auth_allowed_subjects (
  subject text PRIMARY KEY,
  status allowlist_status NOT NULL DEFAULT 'ACTIVE',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS game_saves (
  id text PRIMARY KEY,
  owner_id text NOT NULL REFERENCES profiles(id),
  mode save_mode NOT NULL,
  revision bigint NOT NULL DEFAULT 0 CHECK (revision >= 0),
  versions integer NOT NULL DEFAULT 1 CHECK (versions >= 1),
  phase text NOT NULL DEFAULT 'BOOT',
  summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  state jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

CREATE INDEX IF NOT EXISTS game_saves_owner_updated_idx
  ON game_saves (owner_id, updated_at DESC);

ALTER TABLE game_saves ADD COLUMN IF NOT EXISTS state_format text NOT NULL DEFAULT 'JSONB';

CREATE TABLE IF NOT EXISTS game_save_parts (
  save_id text NOT NULL REFERENCES game_saves(id) ON DELETE CASCADE,
  revision bigint NOT NULL CHECK (revision >= 0),
  part integer NOT NULL CHECK (part >= 0),
  payload text NOT NULL,
  sha256 text NOT NULL,
  PRIMARY KEY (save_id, revision, part)
);

CREATE TABLE IF NOT EXISTS command_receipts (
  save_id text NOT NULL REFERENCES game_saves(id) ON DELETE CASCADE,
  command_id text NOT NULL,
  request_hash text NOT NULL,
  result jsonb NOT NULL,
  resulting_revision bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (save_id, command_id)
);

DO $$ BEGIN
  CREATE TYPE private_file_kind AS ENUM ('BACKUP', 'CHRONICLE_JSON', 'CARD_PNG');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE private_file_status AS ENUM ('READY', 'FAILED', 'EXPIRED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS private_files (
  id text PRIMARY KEY,
  owner_id text NOT NULL REFERENCES profiles(id),
  save_id text REFERENCES game_saves(id) ON DELETE SET NULL,
  kind private_file_kind NOT NULL,
  status private_file_status NOT NULL DEFAULT 'READY',
  mime text NOT NULL,
  byte_size integer NOT NULL CHECK (byte_size >= 0),
  content_hash text NOT NULL,
  body text NOT NULL,
  file_name text NOT NULL,
  request_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  UNIQUE (owner_id, request_id)
);

CREATE INDEX IF NOT EXISTS private_files_owner_created_idx
  ON private_files (owner_id, created_at DESC);

CREATE INDEX IF NOT EXISTS private_files_save_idx
  ON private_files (save_id, created_at DESC);

-- One durable season run per owned save. Existing save state and receipts are preserved.
CREATE TABLE IF NOT EXISTS season_jobs (
  save_id text PRIMARY KEY REFERENCES game_saves(id) ON DELETE CASCADE,
  run_id text NOT NULL CONSTRAINT season_jobs_run_id_check CHECK (length(run_id) > 0),
  request_id text NOT NULL CONSTRAINT season_jobs_request_id_check CHECK (length(request_id) > 0),
  status text NOT NULL DEFAULT 'RUNNING' CONSTRAINT season_jobs_status_check CHECK (status IN ('RUNNING', 'STOPPED', 'FAILED')),
  next_expected_revision bigint NOT NULL CONSTRAINT season_jobs_revision_check CHECK (next_expected_revision >= 0),
  step_ordinal integer NOT NULL DEFAULT 0 CONSTRAINT season_jobs_step_check CHECK (step_ordinal >= 0),
  stop_reason text,
  progress jsonb NOT NULL DEFAULT '{"seasonKey":null,"phase":null,"completedGames":0,"scheduledGames":0}'::jsonb
    CONSTRAINT season_jobs_progress_check CHECK (jsonb_typeof(progress) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS season_jobs_run_id_uidx ON season_jobs (run_id);

CREATE TABLE IF NOT EXISTS device_backups (
  owner_id text NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  id text NOT NULL,
  mode save_mode NOT NULL,
  revision bigint NOT NULL CONSTRAINT device_backups_revision_check CHECK (revision > 0),
  phase text NOT NULL,
  summary jsonb NOT NULL CONSTRAINT device_backups_summary_check CHECK (jsonb_typeof(summary) = 'object'),
  part_count integer NOT NULL CONSTRAINT device_backups_part_count_check CHECK (part_count >= 0),
  content_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_id, id)
);

CREATE INDEX IF NOT EXISTS device_backups_owner_created_idx ON device_backups (owner_id, created_at, id);

CREATE TABLE IF NOT EXISTS device_backup_parts (
  owner_id text NOT NULL,
  backup_id text NOT NULL,
  part integer NOT NULL CONSTRAINT device_backup_parts_part_check CHECK (part >= 0),
  payload text NOT NULL,
  PRIMARY KEY (owner_id, backup_id, part),
  FOREIGN KEY (owner_id, backup_id) REFERENCES device_backups(owner_id, id) ON DELETE CASCADE
);

-- Nullable and metadata-only: existing saves and backup content remain unchanged.
ALTER TABLE game_saves ADD COLUMN IF NOT EXISTS activation jsonb;
`;
