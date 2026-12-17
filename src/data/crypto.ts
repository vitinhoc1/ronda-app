// Criptografia local (Web Crypto): AES-GCM 256 para os registros; a chave de
// dados (DEK) é aleatória e fica guardada apenas "embrulhada" por uma chave
// derivada do PIN (PBKDF2-SHA256) e, opcionalmente, por uma chave de passkey
// (WebAuthn PRF / Face ID). O PIN nunca é armazenado.

export const PBKDF2_ITERATIONS = 310_000;

export function b64(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function unb64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function randomBytes(n: number): Uint8Array {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return b;
}

export async function deriveKeyFromPin(pin: string, salt: Uint8Array, iterations = PBKDF2_ITERATIONS): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function keyFromSecret(secret: Uint8Array, info: string): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', secret as BufferSource, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: new TextEncoder().encode(info) },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export interface Sealed { iv: string; ct: string }

export async function seal(key: CryptoKey, data: Uint8Array): Promise<Sealed> {
  const iv = randomBytes(12);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, data as BufferSource);
  return { iv: b64(iv), ct: b64(ct) };
}

export async function open(key: CryptoKey, s: Sealed): Promise<Uint8Array> {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(s.iv) as BufferSource }, key, unb64(s.ct) as BufferSource);
  return new Uint8Array(pt);
}

export async function sealJSON(key: CryptoKey, obj: unknown): Promise<Sealed> {
  return seal(key, new TextEncoder().encode(JSON.stringify(obj)));
}

export async function openJSON<T>(key: CryptoKey, s: Sealed): Promise<T> {
  return JSON.parse(new TextDecoder().decode(await open(key, s))) as T;
}

/** Gera a chave de dados e devolve-a (não extraível) e seus bytes brutos. */
export async function newDataKey(): Promise<{ key: CryptoKey; raw: Uint8Array }> {
  const raw = randomBytes(32);
  const key = await importDataKey(raw);
  return { key, raw };
}

export function importDataKey(raw: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', raw as BufferSource, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export function validatePin(pin: string): string | null {
  if (!/^\d{6,12}$/.test(pin)) return 'Use de 6 a 12 dígitos.';
  if (/^(\d)\1+$/.test(pin)) return 'Evite dígitos repetidos.';
  if ('01234567890123456789'.includes(pin) || '98765432109876543210'.includes(pin)) return 'Evite sequências.';
  return null;
}

/** Usuário: sem distinção de maiúsculas/acentos de espaço nas pontas. */
export function normalizeUser(u: string): string {
  return u.trim().toLowerCase().normalize('NFC');
}

export function validateUser(u: string): string | null {
  const n = normalizeUser(u);
  if (n.length < 3) return 'O usuário precisa ter ao menos 3 caracteres.';
  if (n.length > 64) return 'Usuário longo demais.';
  return null;
}

export function validatePassword(p: string): string | null {
  if (p.length < 8) return 'A senha precisa ter ao menos 8 caracteres.';
  if (!/[A-Za-zÀ-ÿ]/.test(p) || !/\d/.test(p)) return 'Use letras e números na senha.';
  if (/^(.)\1+$/.test(p)) return 'Evite caracteres repetidos.';
  return null;
}
