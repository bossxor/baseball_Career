-- Nullable and metadata-only: existing saves and backup content remain unchanged.
ALTER TABLE game_saves ADD COLUMN IF NOT EXISTS activation jsonb;
