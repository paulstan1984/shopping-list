import { env } from 'cloudflare:workers';
import { hashPassword as derivePasswordHash, validCredentials, verifyPassword as verifyDerivedPassword } from '../password';

export { validCredentials };

const SESSION_COOKIE = '__Host-shopping-session';
const SESSION_DURATION_SECONDS = 60 * 60 * 24 * 7;
interface WorkerBindings {
  DB: D1Database;
  ADMIN_SETUP_TOKEN?: string;
  PASSWORD_PEPPER?: string;
}
export type UserRole = 'admin' | 'primary' | 'subuser';

export interface User {
  id: string;
  username: string;
  role: UserRole;
  parent_id: string | null;
  locale: 'ro' | 'en';
  disabled_at?: number | null;
}

interface SessionRow extends User {
  csrf_hash: string;
}

export function database(): D1Database {
  return (env as unknown as WorkerBindings).DB;
}

function passwordPepper(): string {
  const pepper = (env as unknown as WorkerBindings).PASSWORD_PEPPER;
  if (typeof pepper !== 'string' || pepper.length < 32) {
    throw new Error('PASSWORD_PEPPER must contain at least 32 characters.');
  }
  return pepper;
}

export async function hashPassword(password: string): Promise<string> {
  return derivePasswordHash(password, passwordPepper());
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  return verifyDerivedPassword(password, storedHash, passwordPepper());
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

async function digest(value: string): Promise<string> {
  const result = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return toBase64Url(new Uint8Array(result));
}

function randomToken(): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

export function json(data: unknown, status = 200): Response {
  return Response.json(data, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });
}

export async function createSession(user: User): Promise<Response> {
  const token = randomToken();
  const csrfToken = randomToken();
  const now = Math.floor(Date.now() / 1000);
  await database().prepare(
    'INSERT INTO sessions (token_hash, user_id, csrf_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)',
  ).bind(
    await digest(token),
    user.id,
    await digest(csrfToken),
    now + SESSION_DURATION_SECONDS,
    now,
  ).run();

  const headers = new Headers({
    'Cache-Control': 'no-store',
    'Set-Cookie': `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_DURATION_SECONDS}`,
  });
  headers.append(
    'Set-Cookie',
    `shopping-csrf=${csrfToken}; Path=/; Secure; SameSite=Strict; Max-Age=${SESSION_DURATION_SECONDS}`,
  );
  return Response.json({ user, csrfToken }, { headers });
}

function getCookie(request: Request, name: string): string | null {
  const cookie = request.headers.get('Cookie');
  if (!cookie) return null;
  for (const part of cookie.split(';')) {
    const separator = part.indexOf('=');
    if (separator > 0 && part.slice(0, separator).trim() === name) {
      return part.slice(separator + 1).trim();
    }
  }
  return null;
}

export async function authenticatedUser(request: Request, requireCsrf = false): Promise<User | null> {
  const token = getCookie(request, SESSION_COOKIE);
  if (!token) return null;
  const now = Math.floor(Date.now() / 1000);
  const row = await database().prepare(
    `SELECT u.id, u.username, u.role, u.parent_id, u.locale, s.csrf_hash
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ? AND u.disabled_at IS NULL`,
  ).bind(await digest(token), now).first<SessionRow>();
  if (!row) return null;
  if (requireCsrf) {
    const csrf = request.headers.get('X-CSRF-Token');
    if (!csrf || await digest(csrf) !== row.csrf_hash) return null;
  }
  const { csrf_hash: _csrfHash, ...user } = row;
  return user;
}

export async function endSession(request: Request): Promise<Headers> {
  const token = getCookie(request, SESSION_COOKIE);
  if (token) {
    await database().prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await digest(token)).run();
  }
  return new Headers({
    'Cache-Control': 'no-store',
    'Set-Cookie': `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`,
  });
}

export async function setupIsAvailable(): Promise<boolean> {
  const configuredSecret = (env as unknown as WorkerBindings).ADMIN_SETUP_TOKEN;
  if (typeof configuredSecret !== 'string' || configuredSecret.length < 32) return false;
  const admin = await database().prepare("SELECT 1 FROM users WHERE role = 'admin' LIMIT 1").first();
  return !admin;
}

export async function verifySetupToken(token: unknown): Promise<boolean> {
  const expected = (env as unknown as WorkerBindings).ADMIN_SETUP_TOKEN;
  if (typeof token !== 'string' || typeof expected !== 'string' || expected.length < 32) return false;
  const expectedHash = await digest(expected);
  const providedHash = await digest(token);
  let difference = 0;
  for (let index = 0; index < expectedHash.length; index += 1) {
    difference |= expectedHash.charCodeAt(index) ^ providedHash.charCodeAt(index);
  }
  return difference === 0;
}
