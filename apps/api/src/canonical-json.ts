import { createHash } from 'node:crypto';

const MAX_CANONICAL_DEPTH = 64;

function validateText(value: string): void {
  // PostgreSQL JSONB cannot store NUL or unpaired UTF-16 surrogates.
  if (value.includes('\0') || Buffer.from(value, 'utf8').toString('utf8') !== value) {
    throw new Error('INVALID_PAYLOAD_TEXT');
  }
}

function sortValue(value: unknown, depth = 0): unknown {
  // A small request can still contain thousands of nesting levels.
  if (depth > MAX_CANONICAL_DEPTH) throw new Error('INVALID_PAYLOAD_DEPTH');
  if (typeof value === 'string') validateText(value);
  // JSON.parse can produce Infinity from an overflowing exponent; JSON.stringify then emits null.
  if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('INVALID_PAYLOAD_NUMBER');
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(item => sortValue(item, depth + 1));
  const obj = value as Record<string, unknown>;
  // Preserve own "__proto__" fields instead of invoking Object.prototype's setter.
  const out = Object.create(null) as Record<string, unknown>;
  for (const key of Object.keys(obj).sort()) {
    validateText(key);
    out[key] = sortValue(obj[key], depth + 1);
  }
  return out;
}

/** request_hash = type/payload/expectedRevision only (28). */
export function requestHash(input: {
  type: string;
  payload: unknown;
  expectedRevision: number | string | bigint;
}): string {
  const canonical = JSON.stringify(
    sortValue({
      type: input.type,
      payload: input.payload,
      expectedRevision: String(input.expectedRevision),
    }),
  );
  return createHash('sha256').update(canonical).digest('hex');
}
