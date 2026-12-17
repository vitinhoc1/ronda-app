// Desbloqueio por Face ID/Touch ID via passkey (WebAuthn) com extensão PRF:
// o autenticador devolve um segredo que embrulha a chave de dados. Sem PRF,
// a opção não é oferecida (o PIN continua obrigatório).
import { b64, randomBytes, unb64 } from '../data/crypto';

export async function platformAuthAvailable(): Promise<boolean> {
  try {
    return !!window.PublicKeyCredential && (await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable());
  } catch {
    return false;
  }
}

interface PrfResults { results?: { first?: ArrayBuffer } }

export async function registerPasskey(label: string): Promise<{ credId: string; prfSalt: Uint8Array; secret: Uint8Array }> {
  const prfSalt = randomBytes(32);
  const cred = (await navigator.credentials.create({
    publicKey: {
      challenge: randomBytes(32) as BufferSource,
      rp: { name: 'Ronda' },
      user: { id: randomBytes(16) as BufferSource, name: label, displayName: label },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred' },
      extensions: { prf: { eval: { first: prfSalt } } } as AuthenticationExtensionsClientInputs,
    },
  })) as PublicKeyCredential | null;
  if (!cred) throw new Error('Cadastro cancelado.');
  const credId = b64(cred.rawId);
  const ext = cred.getClientExtensionResults() as { prf?: PrfResults & { enabled?: boolean } };
  let first = ext.prf?.results?.first;
  if (!first) {
    if (ext.prf?.enabled === false) throw new Error('Este aparelho não oferece chave derivada (PRF) para passkeys. Use o PIN.');
    first = await evalPrf(credId, prfSalt);
  }
  return { credId, prfSalt, secret: new Uint8Array(first) };
}

async function evalPrf(credId: string, prfSalt: Uint8Array): Promise<ArrayBuffer> {
  const a = (await navigator.credentials.get({
    publicKey: {
      challenge: randomBytes(32) as BufferSource,
      allowCredentials: [{ type: 'public-key', id: unb64(credId) as BufferSource }],
      userVerification: 'required',
      extensions: { prf: { eval: { first: prfSalt } } } as AuthenticationExtensionsClientInputs,
    },
  })) as PublicKeyCredential | null;
  const first = (a?.getClientExtensionResults() as { prf?: PrfResults }).prf?.results?.first;
  if (!first) throw new Error('Este aparelho não oferece chave derivada (PRF) para passkeys. Use o PIN.');
  return first;
}

export async function unlockSecret(credId: string, prfSaltB64: string): Promise<Uint8Array> {
  return new Uint8Array(await evalPrf(credId, unb64(prfSaltB64)));
}
