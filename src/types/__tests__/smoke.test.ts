import { describe, expect, it } from 'vitest';
import type {
  ConflictResolution,
  MetaEntry,
  NoteRecord,
} from '../index';

describe('MeshNote project scaffold & shared types', () => {
  it('provides Web Crypto subtle API and IndexedDB in the test environment', async () => {
    expect(globalThis.crypto).toBeDefined();
    expect(globalThis.crypto.subtle).toBeDefined();
    expect(typeof globalThis.crypto.subtle.digest).toBe('function');

    const payload = new TextEncoder().encode('meshnote');
    const digest = await globalThis.crypto.subtle.digest('SHA-256', payload);
    expect(digest.byteLength).toBe(32);

    expect(globalThis.indexedDB).toBeDefined();
  });

  it('exports valid shared domain types for notes, conflicts, and metadata', async () => {
    const typesModule = await import('../index');
    expect(typesModule).toBeDefined();

    const resolution: ConflictResolution = 'keep-local';
    const meta: MetaEntry = { key: 'deviceId', value: 'dev-1' };
    const note: NoteRecord = {
      id: 'note-1',
      folderId: null,
      title: 'Ghi chú đầu tiên',
      content: '# Xin chào MeshNote',
      tags: ['demo'],
      version: 1,
      contentHash: 'abc123',
      baseHash: null,
      ancestorHashes: [],
      lastMailboxHash: null,
      updatedAt: 1700000000000,
      updatedBy: 'dev-1',
      deletedAt: null,
      syncStatus: 'local',
    };

    expect(resolution).toBe('keep-local');
    expect(meta.key).toBe('deviceId');
    expect(note.syncStatus).toBe('local');
  });
});
