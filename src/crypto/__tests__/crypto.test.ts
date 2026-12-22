import { describe, expect, it } from 'vitest';
import {
  PAIRING_ALPHABET,
  buildPairingUrl,
  generatePairingCode,
  isValidPairingCode,
  normalizePairingCode,
  parsePairingCodeFromHash,
} from '../pairingCode';
import {
  computeNoteContentHash,
  computePeerSasCode,
  decryptJson,
  deriveAesKey,
  deriveMailboxAuthToken,
  derivePairingKeys,
  deriveRoomHash,
  encryptJson,
} from '../e2ee';

describe('pairingCode and e2ee crypto', () => {
  it('generates_valid_pairing_code_and_parses_hash_url', () => {
    const code = generatePairingCode();
    expect(PAIRING_ALPHABET).toBe('23456789ABCDEFGHJKLMNPQRSTUVWXYZ');
    expect(code).toMatch(/^[2-9A-HJ-NP-Z]{5}-[2-9A-HJ-NP-Z]{5}$/);
    expect(isValidPairingCode(code)).toBe(true);
    expect(isValidPairingCode(code.toLowerCase().replace('-', ''))).toBe(true);
    expect(normalizePairingCode(` ${code.toLowerCase()} `)).toBe(
      code.replace('-', '')
    );

    expect(isValidPairingCode('00000-11111')).toBe(false);
    expect(isValidPairingCode('IIIII-OOOOO')).toBe(false);
    expect(isValidPairingCode('ABC-123')).toBe(false);

    const url = buildPairingUrl('https://mesh.app', code);
    expect(url).toContain('#pair=');
    expect(url).not.toContain('?');
    expect(url).toBe(`https://mesh.app/#pair=${code}`);

    expect(parsePairingCodeFromHash(`#pair=${code}`)).toBe(code);
    expect(
      parsePairingCodeFromHash(`#pair=${code.toLowerCase().replace('-', '')}`)
    ).toBe(code);
    expect(parsePairingCodeFromHash('')).toBeNull();
    expect(parsePairingCodeFromHash('#other=ABCDE-23456')).toBeNull();
    expect(parsePairingCodeFromHash('#pair=INVALID')).toBeNull();
    expect(parsePairingCodeFromHash('#pair=00000-OOOOO')).toBeNull();
  });

  it('derives_deterministic_64_char_room_hash', async () => {
    const h1 = await deriveRoomHash('ABCDE-23456');
    const h2 = await deriveRoomHash('abcde23456');
    const h3 = await deriveRoomHash('abcde-23456');
    const hOther = await deriveRoomHash('FGHJK-78923');

    expect(h1).toMatch(/^[0-9a-f]{64}$/);
    expect(h1).toBe(h2);
    expect(h1).toBe(h3);
    expect(h1).not.toBe(hOther);
  });

  it('encrypts_and_decrypts_vietnamese_json_with_unique_iv', async () => {
    const key = await deriveAesKey('ABCDE-23456');
    const payload = {
      title: 'Ghi chú tiếng Việt: Đặng Văn Sáng 🚀',
      content:
        'Nội dung thử nghiệm AES-GCM 256-bit với dấu thanh sắc huyền hỏi ngã nặng.',
      tags: ['đồ-án', 'mã-hóa'],
    };

    const env1 = await encryptJson(key, payload);
    const env2 = await encryptJson(key, payload);

    expect(env1.iv).not.toBe(env2.iv);
    expect(env1.ciphertext).not.toBe(env2.ciphertext);

    const dec1 = await decryptJson<typeof payload>(key, env1);
    const dec2 = await decryptJson<typeof payload>(key, env2);
    expect(dec1).toEqual(payload);
    expect(dec2).toEqual(payload);

    // Ensure chunk-safe Base64 handles payloads > 64 KB without stack overflow
    const largePayload = { text: 'ă'.repeat(80_000) };
    const largeEnv = await encryptJson(key, largePayload);
    const largeDec = await decryptJson<typeof largePayload>(key, largeEnv);
    expect(largeDec).toEqual(largePayload);
  });

  it('rejects_wrong_key_and_tampered_ciphertext', async () => {
    const keyA = await deriveAesKey('ABCDE-23456');
    const keyB = await deriveAesKey('FGHJK-78923');
    const envelope = await encryptJson(keyA, { secret: 'meshnote-e2ee' });

    await expect(decryptJson(keyB, envelope)).rejects.toThrow();

    const firstChar = envelope.ciphertext[0];
    const flippedChar = firstChar === 'A' ? 'B' : 'A';
    const tampered = {
      ...envelope,
      ciphertext: flippedChar + envelope.ciphertext.slice(1),
    };
    await expect(decryptJson(keyA, tampered)).rejects.toThrow();
  });

  it('computes_deterministic_note_content_hash', async () => {
    const h1 = await computeNoteContentHash({
      folderId: 'folder-1',
      title: 'Note',
      content: 'Body',
      tags: ['a', 'b'],
      deletedAt: null,
    });
    const h2 = await computeNoteContentHash({
      folderId: 'folder-1',
      title: 'Note',
      content: 'Body',
      tags: [...['a', 'b']],
      deletedAt: null,
    });
    const hDeleted = await computeNoteContentHash({
      folderId: 'folder-1',
      title: 'Note',
      content: 'Body',
      tags: ['a', 'b'],
      deletedAt: 1700000000000,
    });
    const hEdited = await computeNoteContentHash({
      folderId: 'folder-1',
      title: 'Note',
      content: 'Body updated',
      tags: ['a', 'b'],
      deletedAt: null,
    });

    expect(h1).toMatch(/^[0-9a-f]{64}$/);
    expect(h1).toBe(h2);
    expect(h1).not.toBe(hDeleted);
    expect(h1).not.toBe(hEdited);
  });

  it('derives_domain_separated_pairing_keys_and_matches_helpers', async () => {
    const keys = await derivePairingKeys('ABCDE-23456');
    const roomHash = await deriveRoomHash('ABCDE-23456');
    const authToken = await deriveMailboxAuthToken('ABCDE-23456');
    const aesKey = await deriveAesKey('ABCDE-23456');

    expect(keys.roomHash).toMatch(/^[0-9a-f]{64}$/);
    expect(keys.mailboxAuthToken).toMatch(/^[0-9a-f]{64}$/);
    expect(keys.roomHash).not.toBe(keys.mailboxAuthToken);
    expect(keys.roomHash).toBe(roomHash);
    expect(keys.mailboxAuthToken).toBe(authToken);

    const env = await encryptJson(keys.aesKey, { ok: true });
    expect(await decryptJson(aesKey, env)).toEqual({ ok: true });
  });

  it('computes_symmetric_6_char_sas_code', async () => {
    const roomA = await deriveRoomHash('ABCDE-23456');
    const roomB = await deriveRoomHash('FGHJK-78923');

    const sasAB = await computePeerSasCode(roomA, 'device-alpha', 'device-beta');
    const sasBA = await computePeerSasCode(roomA, 'device-beta', 'device-alpha');
    const sasOtherRoom = await computePeerSasCode(
      roomB,
      'device-alpha',
      'device-beta'
    );
    const sasOtherDevice = await computePeerSasCode(
      roomA,
      'device-alpha',
      'device-gamma'
    );

    expect(sasAB).toMatch(/^[2-9A-HJ-NP-Z]{3}-[2-9A-HJ-NP-Z]{3}$/);
    expect(sasAB).toBe(sasBA);
    expect(sasAB).not.toBe(sasOtherRoom);
    expect(sasAB).not.toBe(sasOtherDevice);
  });
});
