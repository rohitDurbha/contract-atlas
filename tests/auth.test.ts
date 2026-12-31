import { describe, it, expect } from 'vitest';
import { createAuth, hashPassword, memoryStore, verifyPassword } from '../server/auth';
import { passwordProblem, passwordRules } from '../server/password-policy';
import { isProtected, teaser, SHOWN } from '../server/gate';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SECRET = 'a'.repeat(48);
const ORIGIN = 'https://nautilus.test';
const post = (path: string, body: unknown, headers: Record<string, string> = {}) => new Request(`${ORIGIN}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN, 'X-Forwarded-For': '203.0.113.9', ...headers }, body: JSON.stringify(body) });
const cookieOf = (r: Response) => (r.headers.get('set-cookie') ?? '').split(';')[0];
const GOOD = 'Harbor-Lights42!';

function setup() {
  const store = memoryStore();
  const auth = createAuth({ AUTH_SECRET: SECRET, STATS_TOKEN: 'stats-token-123' }, { store, cost: 10 });
  return { auth, store };
}

describe('passwords', () => {
  it('needs ten characters, mixed case, a number and a symbol, and nothing personal or common', () => {
    expect(passwordProblem(GOOD, { email: 'ada@example.com', name: 'Ada Lovelace' })).toBeNull();
    expect(passwordProblem('Short1!')).toMatch(/at least 10 characters/);
    expect(passwordProblem('alllowercase1!')).toMatch(/uppercase/);
    expect(passwordProblem('Lovelace-2026!', { name: 'Ada Lovelace' })).toMatch(/your name or email/);
    expect(passwordProblem('Password123!!')).toMatch(/common password/);
    expect(passwordProblem('Aaaa-bbbb-111!')).toMatch(/three times/);
    expect(passwordRules('').every(r => !r.ok)).toBe(true);
  });

  it('stores only a salted scrypt hash', async () => {
    const stored = await hashPassword(GOOD, 10);
    expect(stored).not.toContain(GOOD);
    expect(await verifyPassword(GOOD, stored)).toBe(true);
    expect(await verifyPassword('Harbor-Lights43!', stored)).toBe(false);
    expect(await hashPassword(GOOD, 10)).not.toBe(stored);
  });
});

describe('accounts', () => {
  it('stays off until the secret and the database are set', async () => {
    const auth = createAuth({});
    expect(auth.enabled).toBe(false);
    const me = await (await auth.handle(new Request(`${ORIGIN}/api/auth/me`)))!.json();
    expect(me).toEqual({ enabled: false, signedIn: false });
    expect(createAuth({ AUTH_SECRET: 'too-short', AUTH_DEV_MEMORY: '1' }).enabled).toBe(false);
  });

  it('signs up, keeps no email or name, and signs in with the cookie', async () => {
    const { auth, store } = setup();
    const r = (await auth.handle(post('/api/auth/signup', { name: 'Ada Lovelace', email: 'Ada@Example.com ', password: GOOD })))!;
    expect(r.status).toBe(201);
    const cookie = cookieOf(r);
    expect(r.headers.get('set-cookie')).toMatch(/HttpOnly; Secure; SameSite=Lax/);
    expect(auth.user(new Request(ORIGIN, { headers: { cookie } }))).toMatch(/^[\w-]{32}$/);
    const [count] = await store.run([['HLEN', 'users']]);
    expect(count).toBe(1);
    const dump = JSON.stringify(await store.run([['HGET', 'users', auth.user(new Request(ORIGIN, { headers: { cookie } }))!]]));
    expect(dump).not.toMatch(/ada|lovelace|example/i);
    const login = (await auth.handle(post('/api/auth/login', { email: 'ada@example.com', password: GOOD })))!;
    expect(login.status).toBe(200);
    const wrong = (await auth.handle(post('/api/auth/login', { email: 'ada@example.com', password: 'Wrong-Pass-99!' })))!;
    expect(wrong.status).toBe(401);
    expect((await wrong.json()).error).toBe('The email or password is not right.');
    const unknown = (await auth.handle(post('/api/auth/login', { email: 'nobody@example.com', password: GOOD })))!;
    expect((await unknown.json()).error).toBe('The email or password is not right.');
  });

  it('refuses weak passwords, bad names and requests from other sites', async () => {
    const { auth } = setup();
    expect((await auth.handle(post('/api/auth/signup', { name: 'Ada', email: 'a@b.co', password: 'short' })))!.status).toBe(400);
    expect((await auth.handle(post('/api/auth/signup', { name: '', email: 'a@b.co', password: GOOD })))!.status).toBe(400);
    expect((await auth.handle(post('/api/auth/signup', { name: 'Ada', email: 'a@b.co', password: GOOD }, { Origin: 'https://evil.test' })))!.status).toBe(403);
  });

  it('rejects a tampered or expired session', async () => {
    let now = Date.parse('2026-12-28T00:00:00Z');
    const store = memoryStore(() => now);
    const auth = createAuth({ AUTH_SECRET: SECRET }, { store, cost: 10, now: () => now });
    const cookie = cookieOf((await auth.handle(post('/api/auth/signup', { name: 'Grace Hopper', email: 'grace@example.com', password: GOOD })))!);
    const tampered = cookie.replace(/.$/, c => (c === 'A' ? 'B' : 'A'));
    expect(auth.user(new Request(ORIGIN, { headers: { cookie: tampered } }))).toBeNull();
    now += 31 * 86_400_000;
    expect(auth.user(new Request(ORIGIN, { headers: { cookie } }))).toBeNull();
  });

  it('slows down password guessing', async () => {
    const { auth } = setup();
    await auth.handle(post('/api/auth/signup', { name: 'Ada Lovelace', email: 'ada@example.com', password: GOOD }));
    let last = 0;
    for (let i = 0; i < 12; i++) last = (await auth.handle(post('/api/auth/login', { email: 'ada@example.com', password: `Wrong-Pass-${i}x!` })))!.status;
    expect(last).toBe(429);
  });

  it('gives MCP keys that stop working once the account is deleted', async () => {
    const { auth } = setup();
    const cookie = cookieOf((await auth.handle(post('/api/auth/signup', { name: 'Ada Lovelace', email: 'ada@example.com', password: GOOD })))!);
    const { key } = await (await auth.handle(post('/api/auth/mcp-key', {}, { cookie })))!.json();
    const mcp = (k: string) => auth.mcpUser(new Request(`${ORIGIN}/api/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${k}` } }));
    expect(await mcp(key)).not.toBeNull();
    expect(await mcp(key.slice(0, -2) + 'xx')).toBeNull();
    expect((await auth.handle(post('/api/auth/delete', { password: GOOD }, { cookie })))!.status).toBe(200);
    expect(await mcp(key)).toBeNull();
  });

  it('counts visits and users for the stats token only', async () => {
    const { auth } = setup();
    await auth.handle(post('/api/auth/signup', { name: 'Ada Lovelace', email: 'ada@example.com', password: GOOD }));
    await auth.handle(new Request(`${ORIGIN}/api/visit`, { method: 'POST' }));
    await auth.handle(new Request(`${ORIGIN}/api/visit`, { method: 'POST' }));
    expect((await auth.handle(new Request(`${ORIGIN}/api/admin/stats`)))!.status).toBe(404);
    const stats = await (await auth.handle(new Request(`${ORIGIN}/api/admin/stats`, { headers: { Authorization: 'Bearer stats-token-123' } })))!.json();
    expect(stats.users).toBe(1);
    expect(stats.visits.total).toBe(2);
    expect(stats.visits.today).toBe(2);
  });
});

describe('admins', () => {
  const signUp = async (auth: ReturnType<typeof createAuth>, email: string) => {
    const r = (await auth.handle(post('/api/auth/signup', { name: 'Ada Lovelace', email, password: GOOD })))!;
    return new Request(`${ORIGIN}/api/auth/me`, { headers: { cookie: cookieOf(r) } });
  };

  it('lets admin accounts past the daily limits and holds everyone else to them', async () => {
    const auth = createAuth({ AUTH_SECRET: SECRET, ADMIN_EMAILS: ' Ada@Example.com , not-an-email' }, { store: memoryStore(), cost: 10 });
    const admin = auth.user(await signUp(auth, 'ada@example.com'))!;
    const other = auth.user(await signUp(auth, 'grace@example.com'))!;
    expect(auth.isAdmin(admin)).toBe(true);
    expect(auth.isAdmin(other)).toBe(false);
    expect(auth.isAdmin(null)).toBe(false);
    for (let i = 0; i < 12; i++) expect(await auth.allow(admin, 'source-add', 5)).toBe(true);
    const others = [];
    for (let i = 0; i < 6; i++) others.push(await auth.allow(other, 'source-add', 5));
    expect(others).toEqual([true, true, true, true, true, false]);
  });

  it('tells only the admin about admin status, and keeps no admin email in the store', async () => {
    const store = memoryStore();
    const auth = createAuth({ AUTH_SECRET: SECRET, ADMIN_EMAILS: 'ada@example.com' }, { store, cost: 10 });
    const adminReq = await signUp(auth, 'ada@example.com'), otherReq = await signUp(auth, 'grace@example.com');
    const adminMe = await (await auth.handle(adminReq))!.json();
    const otherMe = await (await auth.handle(otherReq))!.json();
    expect(adminMe).toEqual({ enabled: true, signedIn: true, admin: true });
    expect(otherMe).toEqual({ enabled: true, signedIn: true });
    const signedOut = await (await auth.handle(new Request(`${ORIGIN}/api/auth/me`)))!.json();
    expect(signedOut).toEqual({ enabled: true, signedIn: false });
    const keys = [auth.user(adminReq), auth.user(otherReq)];
    expect(keys.every(k => typeof k === 'string')).toBe(true);
    expect(JSON.stringify(await store.run(keys.map(k => ['HGET', 'users', k!])))).not.toMatch(/ada|grace|example/i);
  });

  it('has no admins without the setting or the secret', async () => {
    const auth = createAuth({ AUTH_SECRET: SECRET }, { store: memoryStore(), cost: 10 });
    expect(auth.isAdmin(auth.user(await signUp(auth, 'ada@example.com')))).toBe(false);
    expect(createAuth({ ADMIN_EMAILS: 'ada@example.com' }).isAdmin('anything')).toBe(false);
  });
});

describe('what needs signing in', () => {
  it('covers every route that returns roles', () => {
    for (const p of ['/api/jobs', '/api/jobs/abc', '/api/startups/jobs', '/api/startups/companies', '/api/fulltime', '/api/role-vectors']) expect(isProtected(p)).toBe(true);
    for (const p of ['/api/overview', '/api/startups/overview', '/api/teaser', '/api/auth/me', '/api/health']) expect(isProtected(p)).toBe(false);
  });

  it('covers the tools built on the roles, and leaves the Add a source steps to their own checks', () => {
    for (const p of ['/api/sources', '/api/runs', '/api/trends', '/api/market-summary']) expect(isProtected(p)).toBe(true);
    for (const p of ['/api/sources/check', '/api/sources/add', '/api/sources/status', '/api/sources/submit']) expect(isProtected(p)).toBe(false);
  });
});

describe('what a visitor sees before signing in', () => {
  const write = () => {
    const dir = mkdtempSync(join(tmpdir(), 'teaser-'));
    const file = join(dir, 'fulltime.json');
    const now = Date.now();
    const roles = Array.from({ length: 20 }, (_, i) => ({ id: `greenhouse:co:${i}`, ats: 'greenhouse', board: 'co', company: `Company ${i}`, title: `Secret Title ${i}`, family: 'Data', location: 'Remote', remote: true, postedAt: new Date(now - (i + 1) * 60_000).toISOString(), firstSeenAt: new Date(now).toISOString(), url: `https://example.com/jobs/${i}`, team: null, pay: null }));
    writeFileSync(file, JSON.stringify({ generatedAt: new Date(now).toISOString(), boards: [], roles }));
    return file;
  };

  it('sends only the roles the page shows in full, one row of locked cards and a count for the rest', async () => {
    const t = await teaser({} as never, 'fulltime', write(), { open: 4, cols: 4 });
    expect(t.total).toBe(20);
    expect(t.shown.map(r => r.title)).toEqual(['Secret Title 0', 'Secret Title 1', 'Secret Title 2', 'Secret Title 3']);
    expect(t.shown[0]).toMatchObject({ company: 'Company 0', href: 'https://example.com/jobs/0' });
    expect(t.cards.map(c => c.company)).toEqual(['Company 4', 'Company 5', 'Company 6', 'Company 7']);
    expect(t.blank).toBe(5);
    const hidden = JSON.stringify({ cards: t.cards, blank: t.blank });
    expect(hidden).not.toContain('Secret Title');
    expect(hidden).not.toContain('example.com');
    for (const c of t.cards) expect(Object.keys(c).sort()).toEqual(['company', 'location', 'pay', 'postedAt', 'tags']);
    expect(JSON.stringify(t)).not.toMatch(/Company (8|9|1\d)\b/);
  });

  it('never sends more than its limits, whatever the page asks for', async () => {
    const t = await teaser({} as never, 'fulltime', write(), { open: 50, cols: 50 });
    expect(t.shown).toHaveLength(SHOWN);
    expect(t.cards).toHaveLength(4);
    const fallback = await teaser({} as never, 'fulltime', write(), { open: NaN, cols: NaN });
    expect(fallback.shown).toHaveLength(4);
    expect(fallback.cards).toHaveLength(3);
  });
});
