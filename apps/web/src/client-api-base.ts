export type ClientApiBase = { kind: 'demo' } | { kind: 'invalid' } | { kind: 'api'; baseUrl: string };
type ApiContext = { origin?: string; dev?: boolean };

/** Parse build config before accessing bearer storage or constructing an HTTP adapter.
 * Only an omitted value selects demo mode. A malformed configured value fails closed.
 */
export function resolveClientApiBase(raw: string | undefined, context: ApiContext = {}): ClientApiBase {
  if (raw === undefined) return { kind: 'demo' };
  const value = raw.trim();
  if (!value) return { kind: 'invalid' };
  let target: URL;
  try {
    if (value.startsWith('/') && !value.startsWith('//') && context.origin) {
      const site = new URL(context.origin);
      target = new URL(value, site.origin);
      // Prevent an apparent relative path from resolving to another origin.
      if (target.origin !== site.origin) return { kind: 'invalid' };
    } else {
      if (!/^https?:\/\//i.test(value)) return { kind: 'invalid' };
      target = new URL(value);
    }
  } catch {
    return { kind: 'invalid' };
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(target.hostname);
  const secure = target.protocol === 'https:' || (context.dev && target.protocol === 'http:' && loopback);
  if (!secure || target.username || target.password || target.href.includes('?') || target.href.includes('#')) return { kind: 'invalid' };
  return { kind: 'api', baseUrl: target.href.replace(/\/+$/, '') };
}
