// The rules for account details, shared by the sign-up page and the server so
// both say the same thing. No imports, so the page can load it too.

export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 128;

// Words that make up most guessed passwords. A password that is only one of
// these with digits and symbols around it is refused.
const COMMON = ['password', 'passw0rd', 'welcome', 'qwerty', 'qwertyuiop', 'asdfgh', 'letmein', 'admin', 'administrator', 'iloveyou', 'monkey', 'dragon', 'football', 'baseball', 'sunshine', 'princess', 'starwars', 'whatever', 'trustno1', 'abc', 'abcdef', 'nautilus', 'login', 'secret', 'changeme', 'master', 'shadow', 'superman', 'batman', 'summer', 'winter', 'spring', 'autumn', 'freedom', 'hello'];

export interface PasswordRule { id: string; label: string; ok: boolean }

/** Each rule with whether the password meets it, for the live checklist. */
export function passwordRules(password: string, context: { email?: string; name?: string } = {}): PasswordRule[] {
  const lower = password.toLowerCase();
  const core = lower.replace(/[^a-z]/g, '');
  const local = (context.email ?? '').toLowerCase().split('@')[0].replace(/[^a-z0-9]/g, '');
  const names = (context.name ?? '').toLowerCase().split(/[^\p{L}]+/u).filter(n => n.length >= 3);
  const personal = (local.length >= 4 && lower.includes(local)) || names.some(n => lower.includes(n));
  return [
    { id: 'length', label: `At least ${PASSWORD_MIN} characters`, ok: password.length >= PASSWORD_MIN && password.length <= PASSWORD_MAX },
    { id: 'lower', label: 'A lowercase letter', ok: /\p{Ll}/u.test(password) },
    { id: 'upper', label: 'An uppercase letter', ok: /\p{Lu}/u.test(password) },
    { id: 'digit', label: 'A number', ok: /\d/.test(password) },
    { id: 'symbol', label: 'A symbol such as ! ? # or %', ok: /[^\p{L}\d\s]/u.test(password) },
    { id: 'repeat', label: 'No character three times in a row', ok: password.length > 0 && !/(.)\1\1/u.test(password) },
    { id: 'personal', label: 'Does not contain your name or email', ok: password.length > 0 && !personal },
    { id: 'common', label: 'Not a common password', ok: password.length > 0 && !COMMON.includes(core) && !/^(.{1,3})\1+$/.test(lower) },
  ];
}

export function passwordProblem(password: string, context: { email?: string; name?: string } = {}): string | null {
  if (typeof password !== 'string' || !password) return 'Choose a password.';
  if (password.length > PASSWORD_MAX) return `Use at most ${PASSWORD_MAX} characters for the password.`;
  const missing = passwordRules(password, context).filter(r => !r.ok);
  return missing.length ? `The password needs ${missing.map(r => r.label.charAt(0).toLowerCase() + r.label.slice(1)).join(', ')}.` : null;
}

export function normalizeEmail(email: unknown): string {
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
}
export function emailProblem(email: string): string | null {
  if (!email) return 'Enter your email address.';
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return 'Enter a valid email address.';
  return null;
}
export function nameProblem(name: unknown): string | null {
  const n = typeof name === 'string' ? name.trim() : '';
  if (!n) return 'Enter your full legal name.';
  if (n.length < 2 || n.length > 100) return 'Your name should be between 2 and 100 characters.';
  if (!/^[\p{L}\p{M}][\p{L}\p{M}' .,-]*$/u.test(n)) return 'Use letters, spaces, hyphens and apostrophes in your name.';
  return null;
}
