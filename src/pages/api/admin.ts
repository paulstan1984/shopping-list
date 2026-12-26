import type { APIRoute } from 'astro';
import { env as workerEnv } from 'cloudflare:workers';
import {
  createSession,
  ensureInitialAdmin,
  getSession,
  hasValidCsrf,
  hasValidOrigin,
  hashPassword,
  isValidUsername,
  normalizeUsername,
  readCookie,
  SESSION_DURATION_SECONDS,
  tokenHash,
  verifyPassword,
  type AccountSession,
  type WorkerEnv,
} from '../../lib/admin-auth';

export const prerender = false;

const sessionCookie = 'shopping-list-session';
const cookieOptions = 'Path=/; HttpOnly; Secure; SameSite=Strict';

const messages = {
  ro: {
    loginFailed: 'Autentificare nereușită. Verifică datele sau încearcă din nou mai târziu.',
    noCsrf: 'Sesiune expirată. Autentifică-te din nou.',
    notAdmin: 'Acest cont nu are acces la panoul de administrare.',
    badUsername: 'Numele trebuie să aibă 3–32 de caractere: litere, cifre, punct, cratimă sau underscore.',
    badPassword: 'Parola trebuie să aibă cel puțin 12 caractere.',
    genericError: 'Operația nu a putut fi finalizată. Verifică datele și încearcă din nou.',
    accountCreated: 'Contul a fost creat. Comunică datele temporare de activare utilizatorului printr-un canal sigur.',
    activationPassword: 'Parolă temporară — se afișează o singură dată:',
    loginLink: 'Mergi la administrare',
    invalidSetup: 'Configurarea inițială nu este validă. Verifică secretele și migrarea D1.',
    updated: 'Datele au fost actualizate. Autentifică-te din nou.',
    unchangedCredentials: 'Alege un nume de utilizator și o parolă diferite de cele inițiale.',
  },
  en: {
    loginFailed: 'Sign in failed. Check your credentials or try again later.',
    noCsrf: 'Your session expired. Sign in again.',
    notAdmin: 'This account cannot access the administration panel.',
    badUsername: 'Use 3–32 characters: letters, numbers, dot, hyphen, or underscore.',
    badPassword: 'Password must be at least 12 characters.',
    genericError: 'The operation failed. Check the details and try again.',
    accountCreated: 'Account created. Share the temporary activation credentials with the user through a secure channel.',
    activationPassword: 'Temporary password — shown only once:',
    loginLink: 'Return to administration',
    invalidSetup: 'Initial configuration is invalid. Check the secrets and D1 migration.',
    updated: 'Credentials updated. Sign in again.',
    unchangedCredentials: 'Choose a username and password different from the initial credentials.',
  },
} as const;

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character]!);
}

function page(
  message: string,
  lang: 'ro' | 'en',
  details?: { username: string; password: string },
): Response {
  const words = messages[lang];
  const secret = details
    ? `<p>${words.activationPassword}</p><dl><dt>${lang === 'ro' ? 'Utilizator' : 'Username'}</dt><dd>${escapeHtml(details.username)}</dd><dt>${lang === 'ro' ? 'Parolă' : 'Password'}</dt><dd><code>${escapeHtml(details.password)}</code></dd></dl>`
    : '';
  return new Response(
    `<!doctype html><html lang="${lang}"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${lang === 'ro' ? 'Administrare' : 'Administration'}</title><body><main><h1>${escapeHtml(message)}</h1>${secret}<a href="/admin?lang=${lang}">${words.loginLink}</a></main></body></html>`,
    {
      status: details ? 201 : 400,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
        'X-Content-Type-Options': 'nosniff',
      },
    },
  );
}

function redirect(location: string, cookie?: string): Response {
  const headers = new Headers({ Location: location, 'Cache-Control': 'no-store' });
  if (cookie) headers.set('Set-Cookie', cookie);
  return new Response(null, { status: 303, headers });
}

function normalizedLang(value: string | null): 'ro' | 'en' {
  return value === 'en' ? 'en' : 'ro';
}

function textField(form: URLSearchParams, name: string): string {
  const value = form.get(name);
  return value ?? '';
}

async function recordLoginFailure(db: WorkerEnv['DB'], keys: string[]): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  await db.batch(keys.map((key) => db.prepare(
    `INSERT INTO login_attempts (username, attempts, locked_until) VALUES (?, 1, 0)
     ON CONFLICT(username) DO UPDATE SET
       attempts = CASE
         WHEN locked_until > 0 AND locked_until <= ? THEN 1
         ELSE attempts + 1
       END,
       locked_until = CASE
         WHEN locked_until > ? THEN locked_until
         WHEN locked_until > 0 THEN 0
         WHEN attempts >= 4 THEN ?
         ELSE 0
       END`,
  ).bind(key, now, now, now + 900)));
}

async function login(
  db: WorkerEnv['DB'],
  env: WorkerEnv,
  form: URLSearchParams,
  request: Request,
  lang: 'ro' | 'en',
): Promise<Response> {
  const word = messages[lang];
  const username = normalizeUsername(textField(form, 'username'));
  const password = textField(form, 'password');
  const pepper = env.PASSWORD_PEPPER ?? '';
  if (!pepper || pepper.length < 32) return page(word.invalidSetup, lang);

  const now = Math.floor(Date.now() / 1000);
  const addressKey = `ip:${await tokenHash(request.headers.get('CF-Connecting-IP') ?? 'unknown')}`;
  const usernameKey = `user:${isValidUsername(username) ? username : 'invalid'}`;
  const keys = [usernameKey, addressKey];
  const locks = await db.prepare(
    'SELECT locked_until FROM login_attempts WHERE username IN (?, ?)',
  ).bind(...keys).all<{ locked_until: number }>();
  if (locks.results.some((lock) => lock.locked_until > now)) return page(word.loginFailed, lang);

  const account = isValidUsername(username)
    ? await db.prepare(
      `SELECT u.password, p.role, p.status
       FROM users u JOIN account_profiles p ON p.username = u.username
       WHERE u.username = ?`,
    ).bind(username).first<{ password: string; role: string; status: string }>()
    : null;

  let valid = false;
  if (account) valid = await verifyPassword(password, account.password, pepper);
  else await hashPassword(password, pepper);

  if (!valid || !account || account.role !== 'admin' || account.status !== 'active') {
    await recordLoginFailure(db, keys);
    return page(word.loginFailed, lang);
  }

  await db.prepare('DELETE FROM login_attempts WHERE username IN (?, ?)').bind(...keys).run();
  const session = await createSession(db, username);
  return redirect(
    `/admin?lang=${lang}`,
    `${sessionCookie}=${session.token}; ${cookieOptions}; Max-Age=${SESSION_DURATION_SECONDS}`,
  );
}

async function accountPassword(
  db: WorkerEnv['DB'],
  username: string,
): Promise<string | null> {
  return (await db.prepare('SELECT password FROM users WHERE username = ?')
    .bind(username).first<{ password: string }>())?.password ?? null;
}

async function readForm(request: Request): Promise<URLSearchParams | null> {
  if (!request.headers.get('Content-Type')?.startsWith('application/x-www-form-urlencoded')) return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 8192) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    const body = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      body.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return new URLSearchParams(new TextDecoder('utf-8', { fatal: true }).decode(body));
  } catch {
    return null;
  }
}

export const POST: APIRoute = async ({ request, locals }) => {
  const langForError = new URL(request.url).searchParams.get('lang') === 'en' ? 'en' : 'ro';
  const wordForError = messages[langForError];
  const env = workerEnv as unknown as WorkerEnv;
  if (!env?.DB || !hasValidOrigin(request)) return page(wordForError.genericError, langForError);

  const form = await readForm(request);
  if (!form || [...form.entries()].some(([key, value]) => key.length > 64 || value.length > 2048)) {
    return page(wordForError.genericError, langForError);
  }

  const lang = normalizedLang(form.get('lang'));
  const words = messages[lang];
  const action = textField(form, 'action');
  try {
    if (action === 'login') {
      await ensureInitialAdmin(env.DB, env);
      return await login(env.DB, env, form, request, lang);
    }

    const session = await getSession(env.DB, request);
    if (!session || session.role !== 'admin') return page(words.notAdmin, lang);
    if (!hasValidCsrf(session, form)) return redirect(`/admin?lang=${lang}&status=session-expired`);

    if (action === 'logout') {
      await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?')
        .bind(await tokenHash(readCookie(request, sessionCookie) ?? ''))
        .run();
      return redirect(`/admin?lang=${lang}`, `${sessionCookie}=; ${cookieOptions}; Max-Age=0`);
    }

    if (session.must_change_password !== 0 && action !== 'change-credentials') {
      return page(words.genericError, lang);
    }

    const pepper = env.PASSWORD_PEPPER ?? '';
    if (pepper.length < 32) return page(words.invalidSetup, lang);

    if (action === 'change-credentials') {
      const currentPassword = textField(form, 'current_password');
      const newUsername = normalizeUsername(textField(form, 'new_username'));
      const newPassword = textField(form, 'new_password');
      const confirmPassword = textField(form, 'confirm_password');
      if (!isValidUsername(newUsername)) return page(words.badUsername, lang);
      if (newPassword.length < 12 || newPassword.length > 1024) return page(words.badPassword, lang);
      if (newPassword !== confirmPassword) return page(words.genericError, lang);
      const currentHash = await accountPassword(env.DB, session.username);
      if (!currentHash || !await verifyPassword(currentPassword, currentHash, pepper)) {
        return page(words.genericError, lang);
      }
      if (newPassword === currentPassword || (session.must_change_password === 1 && newUsername === session.username)) {
        return page(words.unchangedCredentials, lang);
      }
      const newHash = await hashPassword(newPassword, pepper);
      await env.DB.batch([
        env.DB.prepare('DELETE FROM sessions WHERE username = ?').bind(session.username),
        env.DB.prepare('UPDATE users SET username = ?, password = ? WHERE username = ?')
          .bind(newUsername, newHash, session.username),
      ]);
      return redirect(
        `/admin?lang=${lang}&status=credentials-updated`,
        `${sessionCookie}=; ${cookieOptions}; Max-Age=0`,
      );
    }

    if (action === 'create-primary') {
      const username = normalizeUsername(textField(form, 'username'));
      if (!isValidUsername(username) || username === 'admin') return page(words.badUsername, lang);
      const temporaryPassword = createOneTimePassword();
      const passwordHash = await hashPassword(temporaryPassword, pepper);
      await env.DB.batch([
        env.DB.prepare('INSERT INTO users (username, password) VALUES (?, ?)').bind(username, passwordHash),
        env.DB.prepare(
          "INSERT INTO account_profiles (username, role, status, must_change_password) VALUES (?, 'primary', 'active', 1)",
        ).bind(username),
      ]);
      return page(words.accountCreated, lang, { username, password: temporaryPassword });
    }

    if (action === 'disable-primary') {
      const username = normalizeUsername(textField(form, 'username'));
      if (!isValidUsername(username) || username === session.username) return page(words.genericError, lang);
      await env.DB.batch([
        env.DB.prepare(
          "UPDATE account_profiles SET status = 'disabled' WHERE username = ? AND role = 'primary'",
        ).bind(username),
        env.DB.prepare('DELETE FROM sessions WHERE username = ?').bind(username),
      ]);
      return redirect(`/admin?lang=${lang}`);
    }

    return page(words.genericError, lang);
  } catch {
    return page(words.genericError, lang);
  }
};

function createOneTimePassword(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}
