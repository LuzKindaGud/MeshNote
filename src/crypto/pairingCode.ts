export const PAIRING_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

const PAIRING_CODE_LENGTH = 10;
const PAIRING_GROUP_LENGTH = 5;
const PAIRING_CHAR_SET = new Set(PAIRING_ALPHABET);

function formatNormalizedCode(normalized: string): string {
  return `${normalized.slice(0, PAIRING_GROUP_LENGTH)}-${normalized.slice(PAIRING_GROUP_LENGTH)}`;
}

/**
 * Generates a random 10-character pairing code formatted as `XXXXX-XXXXX`
 * using the unambiguous `PAIRING_ALPHABET`.
 */
export function generatePairingCode(): string {
  const randomBytes = globalThis.crypto.getRandomValues(
    new Uint8Array(PAIRING_CODE_LENGTH)
  );
  let raw = '';
  for (let i = 0; i < PAIRING_CODE_LENGTH; i++) {
    // PAIRING_ALPHABET.length is 32, which divides 256 evenly (no modulo bias).
    raw += PAIRING_ALPHABET[randomBytes[i] % PAIRING_ALPHABET.length];
  }
  return formatNormalizedCode(raw);
}

/**
 * Strips all non-alphanumeric characters from a pairing code and uppercases it.
 */
export function normalizePairingCode(code: string): string {
  return code.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
}

/**
 * Validates that a pairing code normalizes to 10 characters all within `PAIRING_ALPHABET`.
 */
export function isValidPairingCode(code: string): boolean {
  const normalized = normalizePairingCode(code);
  if (normalized.length !== PAIRING_CODE_LENGTH) {
    return false;
  }
  for (const ch of normalized) {
    if (!PAIRING_CHAR_SET.has(ch)) {
      return false;
    }
  }
  return true;
}

/**
 * Builds a pairing URL using a hash fragment (`#pair=XXXXX-XXXXX`) so the
 * pairing secret is never sent to servers via query parameters.
 */
export function buildPairingUrl(origin: string, code: string): string {
  const normalized = normalizePairingCode(code);
  if (!isValidPairingCode(normalized)) {
    throw new Error('Invalid pairing code');
  }
  const cleanOrigin = origin.replace(/\/+$/, '');
  return `${cleanOrigin}/#pair=${formatNormalizedCode(normalized)}`;
}

/**
 * Extracts and formats a valid pairing code from a URL hash fragment (`#pair=...`),
 * returning `null` if absent or invalid.
 */
export function parsePairingCodeFromHash(hash: string): string | null {
  if (!hash) {
    return null;
  }
  const trimmed = hash.startsWith('#') ? hash.slice(1) : hash;
  const params = new URLSearchParams(trimmed);
  const raw = params.get('pair');
  if (!raw) {
    return null;
  }
  const normalized = normalizePairingCode(raw);
  if (!isValidPairingCode(normalized)) {
    return null;
  }
  return formatNormalizedCode(normalized);
}
