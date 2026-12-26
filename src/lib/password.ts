const PASSWORD_ITERATIONS = 600_000;

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

function fromBase64Url(value: string): Uint8Array {
  const normalized = value.replaceAll('-', '+').replaceAll('_', '/');
  const binary = atob(normalized + '='.repeat((4 - (normalized.length % 4)) % 4));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

export async function hashPassword(password: string, pepper: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(`${password}:${pepper}`), 'PBKDF2', false, ['deriveBits']);
  const result = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PASSWORD_ITERATIONS },
    key,
    256,
  );
  return `pbkdf2-sha256-peppered$${PASSWORD_ITERATIONS}$${toBase64Url(salt)}$${toBase64Url(new Uint8Array(result))}`;
}

export async function verifyPassword(password: string, storedHash: string, pepper: string): Promise<boolean> {
  const [algorithm, iterationText, saltText, hashText, ...extra] = storedHash.split('$');
  const iterations = Number(iterationText);
  if (
    (algorithm !== 'pbkdf2-sha256' && algorithm !== 'pbkdf2-sha256-peppered')
    || extra.length
    || !Number.isSafeInteger(iterations)
    || iterations < 100_000
    || iterations > 1_000_000
  ) return false;

  try {
    const salt = fromBase64Url(saltText);
    const expected = fromBase64Url(hashText);
    if (salt.length !== 16 || expected.length !== 32) return false;
    const passwordMaterial = algorithm === 'pbkdf2-sha256'
      ? password
      : `${password}:${pepper}`;
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(passwordMaterial), 'PBKDF2', false, ['deriveBits']);
    const actual = new Uint8Array(await crypto.subtle.deriveBits(
      { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
      key,
      256,
    ));
    let difference = 0;
    for (let index = 0; index < expected.length; index += 1) {
      difference |= expected[index] ^ actual[index];
    }
    return difference === 0;
  } catch {
    return false;
  }
}

export function validCredentials(username: unknown, password: unknown): username is string {
  return typeof username === 'string'
    && /^[a-zA-Z0-9._-]{3,32}$/.test(username)
    && typeof password === 'string'
    && password.length >= 12
    && password.length <= 256;
}
