// Accounts, sign-in and visit counts, built to keep as little as possible.
//
// What is stored, in a Redis database (Upstash on Vercel):
//   users       one entry per account: a keyed fingerprint of the email
//               (HMAC-SHA256 with AUTH_SECRET, so the list holds no emails)
//               and a scrypt hash of the password.
//   visits:*    plain counters of visits, in total and per day.
//   rl:*        short-lived counters that slow down password guessing, keyed
//               by a fingerprint of the address, which expire within an hour.
// The name asked for at sign-up is checked and then dropped. Nothing else
// about a person is kept, so there is no password reset by email.
//
// Sign-in lasts 30 days in a signed, HttpOnly cookie, so pages need no
// database read to know who is signed in. Accounts switch on only when
// AUTH_SECRET and the database are set; until then the site stays open.
import { createHmac, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { emailProblem, nameProblem, normalizeEmail, passwordProblem } from './password-policy.js';

export interface AuthEnv {
  AUTH_SECRET?: string;
  KV_REST_API_URL?: string;
  KV_REST_API_TOKEN?: string;
  UPSTASH_REDIS_REST_URL?: string;
  UPSTASH_REDIS_REST_TOKEN?: string;
  /** Bearer token for GET /api/admin/stats. */
  STATS_TOKEN?: string;
  /** Comma-separated emails of the site's admins, whose accounts skip the
   * daily limits on checking and adding sources. Only their keyed
   * fingerprints are kept in memory, the same way every account is stored. */
  ADMIN_EMAILS?: string;
  /** Local development only: keep accounts in memory. */
  AUTH_DEV_MEMORY?: string;
}

/** The few Redis commands the accounts need. */
export interface Store {
  run(commands: (string | number)[][]): Promise<unknown[]>;
}

export function upstashStore(url: string, token: string, doFetch: typeof fetch = fetch): Store {
  return {
    async run(commands) {
      const r = await doFetch(`${url.replace(/\/+$/, '')}/pipeline`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(commands) });
      if (!r.ok) throw new Error(`The account database answered HTTP ${r.status}.`);
      const out = await r.json() as { result?: unknown; error?: string }[];
      return out.map(o => { if (o.error) throw new Error(o.error); return o.result; });
    },
  };
}

/** An in-memory store with the same commands, for tests and local work. */
export function memoryStore(now: () => number = Date.now): Store {
  const hashes = new Map<string, Map<string, string>>();
  const values = new Map<string, { v: number; exp: number }>();
  const live = (k: string) => { const e = values.get(k); if (e && e.exp && e.exp <= now()) { values.delete(k); return undefined; } return e; };
  return {
    async run(commands) {
      return commands.map(([cmd, key, ...args]) => {
        const k = String(key);
        switch (String(cmd).toUpperCase()) {
          case 'HGET': return hashes.get(k)?.get(String(args[0])) ?? null;
          case 'HEXISTS': return hashes.get(k)?.has(String(args[0])) ? 1 : 0;
          case 'HSETNX': { const h = hashes.get(k) ?? new Map(); hashes.set(k, h); if (h.has(String(args[0]))) return 0; h.set(String(args[0]), String(args[1])); return 1; }
          case 'HDEL': return hashes.get(k)?.delete(String(args[0])) ? 1 : 0;
          case 'HLEN': return hashes.get(k)?.size ?? 0;
          case 'INCR': { const e = live(k) ?? { v: 0, exp: 0 }; e.v += 1; values.set(k, e); return e.v; }
          case 'EXPIRE': { const e = live(k); if (!e) return 0; if (args[1] === 'NX' && e.exp) return 0; e.exp = now() + Number(args[0]) * 1000; return 1; }
          case 'GET': { const e = live(k); return e ? String(e.v) : null; }
          case 'MGET': return [k, ...args].map(x => { const e = live(String(x)); return e ? String(e.v) : null; });
          default: throw new Error(`Unsupported command ${cmd}`);
        }
      });
    },
  };
}

const b64 = (buf: Buffer | string) => Buffer.from(buf).toString('base64url');
const unb64 = (s: string) => Buffer.from(s, 'base64url');
function scrypt(password: string, salt: Buffer, n: number): Promise<Buffer> {
  return new Promise((resolve, reject) => scryptCallback(password.normalize('NFKC'), salt, 32, { N: n, r: 8, p: 1, maxmem: 96 * 1024 * 1024 }, (e, key) => e ? reject(e) : resolve(key)));
}
export async function hashPassword(password: string, cost = 15): Promise<string> {
  const salt = randomBytes(16);
  return `scrypt$${cost}$${b64(salt)}$${b64(await scrypt(password, salt, 2 ** cost))}`;
}
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [kind, cost, salt, hash] = stored.split('$');
  if (kind !== 'scrypt' || !salt || !hash) return false;
  const key = await scrypt(password, unb64(salt), 2 ** Number(cost));
  const expected = unb64(hash);
  return key.length === expected.length && timingSafeEqual(key, expected);
}

const COOKIE = '__Host-nautilus';
const SESSION_DAYS = 30;
const USERS = 'users';
export const LOCKED_MESSAGE = 'Sign in to see roles.';

export interface Auth {
  enabled: boolean;
  /** The account fingerprint of a signed-in request, or null. */
  user(request: Request): string | null;
  /** The account behind an MCP connection key, or null. */
  mcpUser(request: Request): Promise<string | null>;
  /** Counts one more of something per account per day; false once the limit is reached. Admins always pass. */
  allow(user: string, what: string, perDay: number): Promise<boolean>;
  /** Whether a signed-in account is one of the site's admins. */
  isAdmin(user: string | null): boolean;
  /** Answers the account routes, or returns null for any other path. */
  handle(request: Request): Promise<Response | null>;
}

export function createAuth(env: AuthEnv, options: { store?: Store; now?: () => number; cost?: number } = {}): Auth {
  const secret = env.AUTH_SECRET && env.AUTH_SECRET.length >= 32 ? env.AUTH_SECRET : '';
  const url = env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL, token = env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN;
  const store = options.store ?? (url && token ? upstashStore(url, token) : env.AUTH_DEV_MEMORY === '1' ? memoryStore() : null);
  const enabled = !!secret && !!store;
  const now = options.now ?? Date.now;
  const cost = options.cost ?? 15;
  const key = (purpose: string) => createHmac('sha256', secret).update(`nautilus:${purpose}`).digest();
  const mac = (purpose: string, value: string) => createHmac('sha256', key(purpose)).update(value).digest('base64url');
  const fingerprint = (email: string) => mac('email', email).slice(0, 32);
  const sameMac = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
  const admins = new Set(secret ? (env.ADMIN_EMAILS ?? '').split(',').map(e => e.trim()).filter(e => !emailProblem(e)).map(e => fingerprint(normalizeEmail(e))) : []);
  const isAdmin = (u: string | null) => !!u && enabled && admins.has(u);

  const sign = (purpose: string, payload: object) => { const body = b64(JSON.stringify(payload)); return `${body}.${mac(purpose, body)}`; };
  const read = (purpose: string, value: string): Record<string, unknown> | null => {
    const [body, sig] = value.split('.');
    if (!body || !sig || !sameMac(sig, mac(purpose, body))) return null;
    try { return JSON.parse(unb64(body).toString('utf8')); } catch { return null; }
  };

  function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } });
  }
  const cookie = (value: string, maxAge: number) => `${COOKIE}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
  const signIn = (user: string, status = 200) => {
    const iat = Math.floor(now() / 1000);
    return json({ signedIn: true }, status, { 'Set-Cookie': cookie(`v1.${sign('session', { u: user, iat, exp: iat + SESSION_DAYS * 86_400 })}`, SESSION_DAYS * 86_400) });
  };

  function user(request: Request): string | null {
    if (!enabled) return null;
    const raw = request.headers.get('cookie')?.split(/;\s*/).find(c => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
    if (!raw?.startsWith('v1.')) return null;
    const p = read('session', raw.slice(3));
    return p && typeof p.u === 'string' && typeof p.exp === 'number' && p.exp * 1000 > now() ? p.u : null;
  }

  // Requests from other sites cannot post here: the body must be JSON and the
  // Origin, when sent, must be this site.
  function sameSite(request: Request): boolean {
    const origin = request.headers.get('origin');
    if (origin && origin !== new URL(request.url).origin) return false;
    return (request.headers.get('content-type') ?? '').includes('application/json');
  }
  // The address is kept only as a fingerprint, and only for an hour.
  const ipKey = (request: Request) => mac('ip', (request.headers.get('x-forwarded-for') ?? 'unknown').split(',')[0].trim()).slice(0, 24);
  async function limited(bucket: string, limit: number, seconds: number): Promise<boolean> {
    const [count] = await store!.run([['INCR', `rl:${bucket}`], ['EXPIRE', `rl:${bucket}`, seconds, 'NX']]);
    return Number(count) > limit;
  }
  async function body(request: Request): Promise<Record<string, unknown> | null> {
    try { const text = await request.text(); return text.length > 4096 ? null : JSON.parse(text); } catch { return null; }
  }
  const day = (offset = 0) => new Date(now() - offset * 86_400_000).toISOString().slice(0, 10);
  // Spends the same time on an unknown email as on a wrong password.
  let decoy: Promise<string> | null = null;

  async function handle(request: Request): Promise<Response | null> {
    const path = new URL(request.url).pathname;
    if (path === '/api/auth/me') {
      const u = user(request);
      return json(isAdmin(u) ? { enabled, signedIn: true, admin: true } : { enabled, signedIn: !!u });
    }
    if (path === '/api/visit') {
      if (request.method !== 'POST') return json({ error: 'Use POST.' }, 405);
      if (enabled) await store!.run([['INCR', 'visits:total'], ['INCR', `visits:d:${day()}`], ['EXPIRE', `visits:d:${day()}`, 400 * 86_400, 'NX']]).catch(() => undefined);
      return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
    }
    if (path === '/api/admin/stats') {
      const given = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
      if (!enabled || !env.STATS_TOKEN || !sameMac(mac('stats', given), mac('stats', env.STATS_TOKEN))) return json({ error: 'Not found.' }, 404);
      const days = Array.from({ length: 30 }, (_, i) => day(i));
      const [users, total, perDay] = await store!.run([['HLEN', USERS], ['GET', 'visits:total'], ['MGET', ...days.map(d => `visits:d:${d}`)]]);
      const counts = (perDay as (string | null)[]).map(Number);
      return json({ users: Number(users), visits: { total: Number(total ?? 0), today: counts[0], last7Days: counts.slice(0, 7).reduce((a, b) => a + b, 0), last30Days: counts.reduce((a, b) => a + b, 0), byDay: Object.fromEntries(days.map((d, i) => [d, counts[i]])) } });
    }
    if (!path.startsWith('/api/auth/')) return null;
    if (!enabled) return json({ error: 'Accounts are not switched on for this site.' }, 503);
    if (request.method !== 'POST') return json({ error: 'Use POST.' }, 405);
    if (!sameSite(request)) return json({ error: 'This request must come from the site itself.' }, 403);

    if (path === '/api/auth/logout') return json({ signedIn: false }, 200, { 'Set-Cookie': cookie('', 0) });

    if (path === '/api/auth/mcp-key') {
      const u = user(request);
      if (!u) return json({ error: 'Sign in first.' }, 401);
      return json({ key: `nk1.${sign('mcp', { u, iat: Math.floor(now() / 1000), n: b64(randomBytes(6)) })}` });
    }

    const data = await body(request);
    if (!data) return json({ error: 'Send the form as JSON.' }, 400);
    const email = normalizeEmail(data.email), password = typeof data.password === 'string' ? data.password : '';

    if (path === '/api/auth/signup') {
      if (await limited(`signup:${ipKey(request)}`, 8, 3600)) return json({ error: 'Too many sign-ups from this network. Try again in an hour.' }, 429);
      const problem = nameProblem(data.name) ?? emailProblem(email) ?? passwordProblem(password, { email, name: String(data.name ?? '') });
      if (problem) return json({ error: problem }, 400);
      const fp = fingerprint(email);
      const [created] = await store!.run([['HSETNX', USERS, fp, await hashPassword(password, cost)]]);
      if (Number(created) === 1) return signIn(fp, 201);
      // The email already has an account. The right password just signs in;
      // anything else gets the same answer as a wrong sign-in.
      const [stored] = await store!.run([['HGET', USERS, fp]]);
      if (typeof stored === 'string' && await verifyPassword(password, stored)) return signIn(fp);
      return json({ error: 'This account could not be created. If you already have one, sign in instead.' }, 409);
    }

    if (path === '/api/auth/login' || path === '/api/auth/delete') {
      const fp = path === '/api/auth/delete' ? user(request) : (emailProblem(email) ? null : fingerprint(email));
      if (path === '/api/auth/delete' && !fp) return json({ error: 'Sign in first.' }, 401);
      if (await limited(`login:${ipKey(request)}`, 20, 900) || (fp && await limited(`login:${fp}`, 10, 3600))) return json({ error: 'Too many attempts. Wait a few minutes and try again.' }, 429);
      const [stored] = fp ? await store!.run([['HGET', USERS, fp]]) : [null];
      const ok = typeof stored === 'string' ? await verifyPassword(password, stored) : (await verifyPassword(password, await (decoy ??= hashPassword('decoy password', cost))), false);
      if (!ok || !fp) return json({ error: path === '/api/auth/delete' ? 'That password is not right.' : 'The email or password is not right.' }, 401);
      if (path === '/api/auth/login') return signIn(fp);
      await store!.run([['HDEL', USERS, fp]]);
      return json({ deleted: true, signedIn: false }, 200, { 'Set-Cookie': cookie('', 0) });
    }
    return json({ error: 'API endpoint not found.' }, 404);
  }

  async function mcpUser(request: Request): Promise<string | null> {
    if (!enabled) return null;
    const given = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
    if (!given.startsWith('nk1.')) return null;
    const p = read('mcp', given.slice(4));
    if (!p || typeof p.u !== 'string') return null;
    const [exists] = await store!.run([['HEXISTS', USERS, p.u]]);
    return Number(exists) === 1 ? p.u : null;
  }

  async function allow(u: string, what: string, perDay: number): Promise<boolean> {
    if (!enabled || isAdmin(u)) return true;
    return !(await limited(`${what}:${u}:${day()}`, perDay, 86_400));
  }

  return { enabled, user, mcpUser, allow, isAdmin, handle };
}
