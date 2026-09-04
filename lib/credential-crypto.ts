/**
 * Real encryption for `authorization_grant.credential_ciphertext`.
 *
 * Found in an adversarial security review: the column is named `credential_ciphertext` but was
 * being written as `Buffer.from(code, 'utf8')` — plaintext. Any reader of the row (a DB backup, a
 * misconfigured export, a compromised read replica) recovered the code directly, and the column
 * name actively lied about that.
 *
 * AES-256-GCM via `node:crypto` only — no new dependency. The key comes from `CREDENTIAL_KEY`, a
 * base64-encoded 32-byte value. If it is not set, every write FAILS CLOSED: this module refuses to
 * store a credential rather than silently falling back to plaintext.
 *
 * On-disk layout of the `bytea` column: `iv (12 bytes) || authTag (16 bytes) || ciphertext`.
 */
import 'server-only';
import { randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** The column is named `credential_ciphertext`; nothing may write plaintext into it. */
export class CredentialEncryptionNotConfiguredError extends Error {
  constructor(detail: string) {
    super(`Credential encryption is not configured: ${detail}`);
    this.name = 'CredentialEncryptionNotConfiguredError';
  }
}

export class CredentialDecryptionError extends Error {
  constructor(detail: string) {
    super(`Could not decrypt authorization credential: ${detail}`);
    this.name = 'CredentialDecryptionError';
  }
}

function loadKey(): Buffer {
  const b64 = process.env.CREDENTIAL_KEY;
  if (!b64) {
    throw new CredentialEncryptionNotConfiguredError(
      'CREDENTIAL_KEY is not set. Set it to a base64-encoded 32-byte key before any authorization can be stored or revealed.',
    );
  }
  let key: Buffer;
  try {
    key = Buffer.from(b64, 'base64');
  } catch {
    throw new CredentialEncryptionNotConfiguredError('CREDENTIAL_KEY is not valid base64.');
  }
  if (key.length !== KEY_BYTES) {
    throw new CredentialEncryptionNotConfiguredError(
      `CREDENTIAL_KEY must decode to exactly ${KEY_BYTES} bytes for AES-256-GCM (got ${key.length}).`,
    );
  }
  return key;
}

export function isCredentialEncryptionConfigured(): boolean {
  try {
    loadKey();
    return true;
  } catch {
    return false;
  }
}

/**
 * Encrypts a plaintext credential for storage. Throws `CredentialEncryptionNotConfiguredError`
 * (never silently stores plaintext) when `CREDENTIAL_KEY` is absent or malformed — callers must
 * treat that as a write failure, not fall back to `Buffer.from(plaintext)`.
 */
export function encryptCredential(plaintext: string): Buffer {
  const key = loadKey();
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([iv, authTag, ciphertext]);
}

const DEMO_PLAINTEXT_PREFIX = 'DEMO-INVALID';

export interface DecryptedCredential {
  value: string;
  /**
   * True when the stored value is the seeded, deliberately non-functional placeholder rather than
   * something that was ever encrypted. The UI must label it as such.
   */
  isDemoPlaceholder: boolean;
}

/**
 * Decrypts a stored credential.
 *
 * A seeded `DEMO-INVALID-NOT-A-REAL-TIKTOK-CODE-<n>` is NOT a secret and never was — it is a
 * deliberately non-functional placeholder, and refusing to return it would break the demo while
 * protecting nothing. It is returned flagged, so the surface can say plainly what it is.
 *
 * The property that actually matters is upheld elsewhere: `encryptCredential` fails closed when no
 * key is configured, so a REAL creator-submitted code can never be written in plaintext in the
 * first place. Anything that is neither a known placeholder nor valid ciphertext is refused.
 */
export function decryptCredential(stored: Buffer): DecryptedCredential {
  if (stored.length >= DEMO_PLAINTEXT_PREFIX.length) {
    const head = stored.subarray(0, DEMO_PLAINTEXT_PREFIX.length).toString('utf8');
    if (head === DEMO_PLAINTEXT_PREFIX) {
      return { value: stored.toString('utf8'), isDemoPlaceholder: true };
    }
  }
  if (stored.length < IV_BYTES + TAG_BYTES) {
    throw new CredentialDecryptionError('Stored value is too short to contain an iv, auth tag, and ciphertext.');
  }
  const key = loadKey();
  const iv = stored.subarray(0, IV_BYTES);
  const authTag = stored.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
  const ciphertext = stored.subarray(IV_BYTES + TAG_BYTES);
  try {
    const decipher = createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(authTag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return { value: plaintext.toString('utf8'), isDemoPlaceholder: false };
  } catch {
    // GCM auth-tag mismatch, wrong key, or corrupted bytes — never surface the raw crypto error
    // (it can leak timing/implementation detail); report it as what it is to the caller.
    throw new CredentialDecryptionError(
      'Authentication failed while decrypting — the key may have rotated or the stored value is corrupted.',
    );
  }
}

export const CREDENTIAL_KEY_VERSION_CURRENT = 1;
