export const PASSWORD_ITERATIONS = 600_000;
export const SESSION_DURATION_SECONDS = 8 * 60 * 60;

export interface D1Statement {
  bind(...values: (string | number | null)[]): D1Statement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ success: boolean; meta: { changes: number } }>;
}

export interface D1Database {
  prepare(query: string): D1Statement;
  batch<T = unknown>(statements: D1Statement[]): Promise<T[]>;
}

export interface WorkerEnv {
  DB: D1Database;
  PASSWORD_PEPPER?: string;
  ADMIN_INITIAL_PASSWORD?: string;
}

export interface AccountSession {
  username: string;
  role: 'admin' | 'primary';
  status: 'active' | 'disabled';
  must_change_password: number;
  csrf_token: string;
}

const encoder = new TextEncoder();

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function fromHex(value: string): Uint8Array | null {
  if (!/^(?:[0-9a-f]{2})+$/i.test(value)) return null;
  return Uint8Array.from(value.match(/.{2}/g)!, (byte) => Number.parseInt(byte, 16));
}

function equalBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left[index] ^ right[index];
  }
  return difference === 0;
}

async function derivePassword(password: string, pepper: string, salt: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(`${password}:${pepper}`),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PASSWORD_ITERATIONS },
    key,
    256,
  );
  return new Uint8Array(bits);
}

export async function hashPassword(password: string, pepper: string): Promise<string> {
  if (pepper.length < 32) throw new Error('PASSWORD_PEPPER must contain at least 32 characters.');
  if (password.length > 1024) throw new Error('Password is too long.');

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const derived = await derivePassword(password, pepper, salt);
  return `pbkdf2-sha256$${PASSWORD_ITERATIONS}$${toHex(salt)}$${toHex(derived)}`;
}

export async function verifyPassword(password: string, encoded: string, pepper: string): Promise<boolean> {
  if (pepper.length < 32 || password.length > 1024) return false;
  const parts = encoded.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2-sha256' || parts[1] !== String(PASSWORD_ITERATIONS)) {
    return false;
  }

  const salt = fromHex(parts[2]);
  const expected = fromHex(parts[3]);
  if (!salt || salt.length !== 16 || !expected || expected.length !== 32) return false;

  const actual = await derivePassword(password, pepper, salt);
  return equalBytes(actual, expected);
}

export function isValidUsername(username: string): boolean {
  return /^[a-zA-Z0-9._-]{3,32}$/.test(username);
}

export function normalizeUsername(username: string): string {
  return username.trim().toLowerCase();
}

export function createToken(byteLength = 32): string {
  return toHex(crypto.getRandomValues(new Uint8Array(byteLength)));
}

export async function tokenHash(token: string): Promise<string> {
  return toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(token))));
}

export async function ensureInitialAdmin(db: D1Database, env: WorkerEnv): Promise<boolean> {
  const initialPassword = env.ADMIN_INITIAL_PASSWORD;
  if (!initialPassword || initialPassword.length < 12 || initialPassword.length > 1024) return false;
  if (!env.PASSWORD_PEPPER || env.PASSWORD_PEPPER.length < 32) {
    throw new Error('PASSWORD_PEPPER must contain at least 32 characters.');
  }

  const exists = await db.prepare('SELECT username FROM users LIMIT 1').first();
  if (exists) return false;

  const passwordHash = await hashPassword(initialPassword, env.PASSWORD_PEPPER);
  await db.batch([
    db.prepare(
      `INSERT INTO users (username, password)
       SELECT 'admin', ? WHERE NOT EXISTS (SELECT 1 FROM users)`,
    ).bind(passwordHash),
    db.prepare(
      `INSERT OR IGNORE INTO account_profiles (username, role, status, must_change_password)
       SELECT 'admin', 'admin', 'active', 1
       WHERE EXISTS (SELECT 1 FROM users WHERE username = 'admin')`,
    ),
  ]);
  return true;
}

export function readCookie(request: Request, name: string): string | null {
  const cookies = request.headers.get('Cookie')?.split(';') ?? [];
  for (const cookie of cookies) {
    const [key, ...value] = cookie.trim().split('=');
    if (key === name) return value.join('=') || null;
  }
  return null;
}

export async function getSession(db: D1Database, request: Request): Promise<AccountSession | null> {
  const token = readCookie(request, 'shopping-list-session');
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;

  const result = await db.prepare(
    `SELECT p.username, p.role, p.status, p.must_change_password, s.csrf_token
     FROM sessions s
     JOIN account_profiles p ON p.username = s.username
     WHERE s.token_hash = ? AND s.expires_at > ?`,
  ).bind(await tokenHash(token), Math.floor(Date.now() / 1000)).first<AccountSession>();

  return result?.status === 'active' ? result : null;
}

export async function createSession(
  db: D1Database,
  username: string,
): Promise<{ token: string; csrfToken: string; expiresAt: number }> {
  const token = createToken();
  const csrfToken = createToken(24);
  const now = Math.floor(Date.now() / 1000);
  const expiresAt = now + SESSION_DURATION_SECONDS;
  await db.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(now).run();
  await db.prepare(
    'INSERT INTO sessions (token_hash, username, csrf_token, expires_at) VALUES (?, ?, ?, ?)',
  ).bind(await tokenHash(token), username, csrfToken, expiresAt).run();
  return { token, csrfToken, expiresAt };
}

export function hasValidOrigin(request: Request): boolean {
  return request.headers.get('Origin') === new URL(request.url).origin;
}

export function hasValidCsrf(session: AccountSession, form: URLSearchParams): boolean {
  const csrf = form.get('csrf');
  return typeof csrf === 'string' && csrf === session.csrf_token;
}
