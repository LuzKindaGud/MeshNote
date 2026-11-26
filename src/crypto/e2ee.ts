import type { NoteSnapshot } from '../types/index';
import { normalizePairingCode } from './pairingCode';

export interface EncryptedEnvelope {
  iv: string;
  ciphertext: string;
}

const ROOM_HASH_PREFIX = 'meshnote-room-v1:';
const E2EE_PBKDF2_SALT = 'meshnote-e2ee-v1';
const E2EE_PBKDF2_ITERATIONS = 100_000;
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

/**
 * Derives a deterministic 64-character SHA-256 hex room identifier from a pairing code.
 */
export async function deriveRoomHash(pairingCode: string): Promise<string> {
  const normalized = normalizePairingCode(pairingCode);
  const data = textEncoder.encode(`${ROOM_HASH_PREFIX}${normalized}`);
  const digest = await getSubtleCrypto().digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

/**
 * Derives a 256-bit AES-GCM CryptoKey from a pairing code using PBKDF2-SHA256.
 */
export async function deriveAesKey(pairingCode: string): Promise<CryptoKey> {
  const normalized = normalizePairingCode(pairingCode);
  const subtle = getSubtleCrypto();
  const keyMaterial = await subtle.importKey(
    'raw',
    textEncoder.encode(normalized),
    'PBKDF2',
    false,
    ['deriveKey']
  );

  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: textEncoder.encode(E2EE_PBKDF2_SALT),
      iterations: E2EE_PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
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
