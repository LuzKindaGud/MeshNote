import type { NoteSnapshot } from '../types/index';
import { PAIRING_ALPHABET, normalizePairingCode } from './pairingCode';

export interface EncryptedEnvelope {
  iv: string;
  ciphertext: string;
}

export interface DerivedPairingKeys {
  roomHash: string;
  mailboxAuthToken: string;
  aesKey: CryptoKey;
}

const KDF_PBKDF2_SALT = 'meshnote-kdf-v2-salt';
const KDF_PBKDF2_ITERATIONS = 210_000;
const HKDF_SALT = 'meshnote-hkdf-v2';
const HKDF_INFO_ROOM_HASH = 'meshnote-v2-room-hash';
const HKDF_INFO_MAILBOX_AUTH = 'meshnote-v2-mailbox-auth';
const HKDF_INFO_AES_GCM = 'meshnote-v2-aes-gcm';
const SAS_PREFIX = 'meshnote-sas-v2:';
const SAS_CODE_LENGTH = 6;
const AES_GCM_IV_BYTES = 12;
const BASE64_CHUNK_SIZE = 8192;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function getSubtleCrypto(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto API (crypto.subtle) is unavailable');
  }
  return subtle;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += BASE64_CHUNK_SIZE) {
    const slice = bytes.subarray(i, i + BASE64_CHUNK_SIZE);
    chunks.push(String.fromCharCode(...slice));
  }
  return btoa(chunks.join(''));
}

function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function deriveMasterHkdfKey(pairingCode: string): Promise<CryptoKey> {
  const normalized = normalizePairingCode(pairingCode);
  const subtle = getSubtleCrypto();
  const keyMaterial = await subtle.importKey(
    'raw',
    textEncoder.encode(normalized),
    'PBKDF2',
    false,
    ['deriveBits']
  );

  const masterBits = await subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: textEncoder.encode(KDF_PBKDF2_SALT),
      iterations: KDF_PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );

  return subtle.importKey('raw', masterBits, 'HKDF', false, [
    'deriveBits',
    'deriveKey',
  ]);
}

async function deriveHkdfHex(
  masterKey: CryptoKey,
  info: string
): Promise<string> {
  const bits = await getSubtleCrypto().deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: textEncoder.encode(HKDF_SALT),
      info: textEncoder.encode(info),
    },
    masterKey,
    256
  );
  return bytesToHex(new Uint8Array(bits));
}

async function deriveHkdfAesKey(masterKey: CryptoKey): Promise<CryptoKey> {
  return getSubtleCrypto().deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: textEncoder.encode(HKDF_SALT),
      info: textEncoder.encode(HKDF_INFO_AES_GCM),
    },
    masterKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

/**
 * Derives all domain-separated v2 pairing keys (`roomHash`, `mailboxAuthToken`,
 * and non-extractable `aesKey`) from a single stretched PBKDF2-SHA256 (210k) + HKDF-SHA256 pass.
 */
export async function derivePairingKeys(
  pairingCode: string
): Promise<DerivedPairingKeys> {
  const masterKey = await deriveMasterHkdfKey(pairingCode);
  const [roomHash, mailboxAuthToken, aesKey] = await Promise.all([
    deriveHkdfHex(masterKey, HKDF_INFO_ROOM_HASH),
    deriveHkdfHex(masterKey, HKDF_INFO_MAILBOX_AUTH),
    deriveHkdfAesKey(masterKey),
  ]);
  return { roomHash, mailboxAuthToken, aesKey };
}

/**
 * Derives a domain-separated 64-character hex room identifier via PBKDF2-210k + HKDF-SHA256.
 */
export async function deriveRoomHash(pairingCode: string): Promise<string> {
  const masterKey = await deriveMasterHkdfKey(pairingCode);
  return deriveHkdfHex(masterKey, HKDF_INFO_ROOM_HASH);
}

/**
 * Derives a domain-separated 64-character hex mailbox auth token via PBKDF2-210k + HKDF-SHA256.
 */
export async function deriveMailboxAuthToken(
  pairingCode: string
): Promise<string> {
  const masterKey = await deriveMasterHkdfKey(pairingCode);
  return deriveHkdfHex(masterKey, HKDF_INFO_MAILBOX_AUTH);
}

/**
 * Derives a domain-separated 256-bit AES-GCM CryptoKey via PBKDF2-210k + HKDF-SHA256.
 */
export async function deriveAesKey(pairingCode: string): Promise<CryptoKey> {
  const masterKey = await deriveMasterHkdfKey(pairingCode);
  return deriveHkdfAesKey(masterKey);
}

/**
 * Computes a symmetric 6-character SAS verification code (`XXX-XXX`) for peer approval.
 */
export async function computePeerSasCode(
  roomHash: string,
  deviceIdA: string,
  deviceIdB: string
): Promise<string> {
  const sorted = [deviceIdA, deviceIdB].sort((a, b) => a.localeCompare(b));
  const input = `${SAS_PREFIX}${roomHash}:${sorted[0]}:${sorted[1]}`;
  const digest = await getSubtleCrypto().digest(
    'SHA-256',
    textEncoder.encode(input)
  );
  const bytes = new Uint8Array(digest);
  let code = '';
  for (let i = 0; i < SAS_CODE_LENGTH; i++) {
    code += PAIRING_ALPHABET[bytes[i] % PAIRING_ALPHABET.length];
  }
  return `${code.slice(0, 3)}-${code.slice(3)}`;
}

/**
 * Encrypts a JSON-serializable payload with AES-GCM using a fresh random 12-byte IV.
 */
export async function encryptJson(
  key: CryptoKey,
  data: unknown
): Promise<EncryptedEnvelope> {
  const iv = globalThis.crypto.getRandomValues(
    new Uint8Array(AES_GCM_IV_BYTES)
  );
  const plaintext = textEncoder.encode(JSON.stringify(data));
  const encrypted = await getSubtleCrypto().encrypt(
    { name: 'AES-GCM', iv },
    key,
    plaintext
  );

  return {
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(encrypted)),
  };
}

/**
 * Decrypts and parses an AES-GCM encrypted JSON envelope.
 */
export async function decryptJson<T>(
  key: CryptoKey,
  envelope: EncryptedEnvelope
): Promise<T> {
  const iv = base64ToBytes(envelope.iv);
  const ciphertext = base64ToBytes(envelope.ciphertext);
  const decrypted = await getSubtleCrypto().decrypt(
    { name: 'AES-GCM', iv },
    key,
    ciphertext
  );

  return JSON.parse(textDecoder.decode(decrypted)) as T;
}

/**
 * Computes a deterministic SHA-256 hex digest over canonicalized note content fields.
 */
export async function computeNoteContentHash(
  fields: Pick<
    NoteSnapshot,
    'folderId' | 'title' | 'content' | 'tags' | 'deletedAt'
  >
): Promise<string> {
  const canonical = JSON.stringify({
    folderId: fields.folderId ?? null,
    title: fields.title,
    content: fields.content,
    tags: [...fields.tags],
    deletedAt: fields.deletedAt ?? null,
  });
  const digest = await getSubtleCrypto().digest(
    'SHA-256',
    textEncoder.encode(canonical)
  );
  return bytesToHex(new Uint8Array(digest));
}
