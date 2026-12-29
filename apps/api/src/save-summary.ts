import { sql } from 'drizzle-orm';
import { gameSaves } from '@playball/db';

type SaveMode = 'CAREER' | 'CLUB';

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value : undefined;
}

function displayName(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== 'string') return undefined;
  if (!value.trim()) return null;
  // Accept only the same text constraints enforced by the restore endpoint.
  if ([...value].length > 200 || value.includes('\0') || Buffer.from(value, 'utf8').toString('utf8') !== value) return undefined;
  return value;
}

/**
 * Persist a display summary separately from the latest command receipt. Only
 * stable identity comes from canonical save state and previously persisted
 * server metadata; the receipt's command delta is never mutated.
 */
export function summaryAfterWrite(mode: SaveMode, latest: unknown, state: unknown, metadata: unknown): Record<string, unknown> {
  const summary = { ...record(latest) };
  const source = record(state);
  delete summary.displayName;
  delete summary.creationId;
  delete summary.restoredFrom;
  delete summary.name;
  delete summary.clubId;
  if (mode === 'CAREER') {
    const name = text(record(record(source.ui).protagonist).name);
    if (name !== undefined) summary.name = name;
  } else {
    const club = record(source.club);
    const clubId = text(club.userClubId);
    const seasonKey = text(record(club.world).seasonKey);
    delete summary.seasonKey;
    if (clubId !== undefined) summary.clubId = clubId;
    if (seasonKey !== undefined) summary.seasonKey = seasonKey;
  }

  const creationId = text(source.creationId);
  const restoredFrom = text(source.restoredFromBackupId);
  const label = displayName(record(metadata).displayName);
  if (creationId !== undefined) summary.creationId = creationId;
  if (restoredFrom !== undefined) summary.restoredFrom = restoredFrom;
  if (label !== undefined) summary.displayName = label;
  return summary;
}

/**
 * Historical rows saved by the old command path may lack the name/club fields.
 * Only if a semantic field is absent do these SQL CASE branches inspect the
 * JSONB state. They return scalars, never the full (potentially large) state.
 */
export const legacySummaryColumns = {
  fallbackName: sql<string | null>`CASE
    WHEN ${gameSaves.mode} = 'CAREER'
    AND (jsonb_typeof(${gameSaves.summary}->'name') IS DISTINCT FROM 'string'
      OR NULLIF(btrim(${gameSaves.summary}->>'name'), '') IS NULL)
    THEN CASE WHEN jsonb_typeof(${gameSaves.state}#>'{ui,protagonist,name}') = 'string'
      THEN ${gameSaves.state}#>>'{ui,protagonist,name}' END
    END`,
  fallbackClubId: sql<string | null>`CASE
    WHEN ${gameSaves.mode} = 'CLUB'
    AND (jsonb_typeof(${gameSaves.summary}->'clubId') IS DISTINCT FROM 'string'
      OR NULLIF(btrim(${gameSaves.summary}->>'clubId'), '') IS NULL)
    THEN CASE WHEN jsonb_typeof(${gameSaves.state}#>'{club,userClubId}') = 'string'
      THEN ${gameSaves.state}#>>'{club,userClubId}' END
    END`,
  fallbackSeasonKey: sql<string | null>`CASE
    WHEN ${gameSaves.mode} = 'CLUB'
    AND (jsonb_typeof(${gameSaves.summary}->'seasonKey') IS DISTINCT FROM 'string'
      OR NULLIF(btrim(${gameSaves.summary}->>'seasonKey'), '') IS NULL)
    THEN CASE WHEN jsonb_typeof(${gameSaves.state}#>'{club,world,seasonKey}') = 'string'
      THEN ${gameSaves.state}#>>'{club,world,seasonKey}' END
    END`,
};

type LegacySummaryIdentity = {
  fallbackName: string | null;
  fallbackClubId: string | null;
  fallbackSeasonKey: string | null;
};

/** Read repair is a projection only; no implicit write or invented label. */
export function summaryForRead(mode: SaveMode, persisted: unknown, fallback: LegacySummaryIdentity): Record<string, unknown> {
  const summary = { ...record(persisted) };
  if (mode === 'CAREER') {
    delete summary.clubId;
    const name = text(summary.name) ?? text(fallback.fallbackName);
    if (name !== undefined) summary.name = name;
    else delete summary.name;
  } else {
    delete summary.name;
    const clubId = text(summary.clubId) ?? text(fallback.fallbackClubId);
    const seasonKey = text(summary.seasonKey) ?? text(fallback.fallbackSeasonKey);
    if (clubId !== undefined) summary.clubId = clubId;
    else delete summary.clubId;
    if (seasonKey !== undefined) summary.seasonKey = seasonKey;
    else delete summary.seasonKey;
  }
  return summary;
}
