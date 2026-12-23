// Browser-safe contract shared by the account API and the IndexedDB worker.
import { canonicalSeal } from '@playball/engine';
import { RULES_VERSION } from '@playball/rules';
import type { CommandBody } from './engine-command.js';

export const CREATION_ID = /^[A-Za-z0-9._:-]{1,128}$/;
type NativeInput = { creationId: string; mode: 'CAREER' | 'CLUB'; payload?: Record<string, unknown> };
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

export function parseCreation(body: unknown): NativeInput | { error: string } {
  if (!record(body) || typeof body.creationId !== 'string' || !CREATION_ID.test(body.creationId)
    || (body.mode !== 'CAREER' && body.mode !== 'CLUB')) return { error: 'INVALID_REQUEST' };
  const {creationId, mode, payload} = body;
  const bundled = 'payload' in body || 'creationSchemaVersion' in body || 'rulesVersion' in body;
  if (!bundled) return { creationId, mode };
  if (body.creationSchemaVersion !== 2 || body.rulesVersion !== RULES_VERSION) return { error: 'CREATION_VERSION_MISMATCH' };
  if (!record(payload) || (mode === 'CLUB' && (typeof payload.clubId !== 'string' || Object.keys(payload).length !== 1))) {
    return { error: 'INVALID_REQUEST' };
  }
  return { creationId, mode, payload };
}

// Same canonical bytes as the account creation request hash; no WebCrypto await within a live IDB transaction.
export function creationFingerprint(mode: NativeInput['mode'], payload: Record<string, unknown>): string {
  return canonicalSeal({ type: `CREATE:${mode}:2:${RULES_VERSION}`, payload, expectedRevision: '0' }).slice('sha256:'.length);
}

export function firstNativeCommand(mode: NativeInput['mode'], payload: Record<string, unknown>): CommandBody {
  return { commandId: 'initial-create', expectedRevision: 0, type: mode === 'CAREER' ? 'CAREER_SCHOOL_CREATE' : 'CLUB_CREATE',
    payload: mode === 'CAREER' ? payload : { clubId: payload.clubId, worldKey: 'kbo-club', seed: crypto.randomUUID(), difficulty: 'REALISTIC' } };
}
