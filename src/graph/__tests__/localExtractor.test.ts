import { describe, expect, it } from 'vitest';
import type { NoteRecord } from '../../types/index';
import { extractLocalGraph } from '../localExtractor';

function makeNote(overrides: Partial<NoteRecord> & { id: string }): NoteRecord {
  return {
    folderId: null,
    title: 'Untitled',
    content: '',
    tags: [],
    version: 1,
    contentHash: `hash-${overrides.id}`,
    baseHash: null,
    ancestorHashes: [],
    lastMailboxHash: null,
    updatedAt: 1_700_000_000_000,
    updatedBy: 'device-1',
    deletedAt: null,
    syncStatus: 'local',
    ...overrides,
  };
}

describe('extractLocalGraph', () => {
  it('extracts_wikilinks_tags_and_shared_keywords_with_stopword_filtering', () => {
    const noteA = makeNote({
      id: 'note-a',
      title: 'Note A',
      tags: ['webrtc'],
      content: `# Note A

Kết nối [[Note B]] qua DataChannel với tốc độ cao và độ trễ thấp của hệ thống.
The quick DataChannel stream and peer signaling #webrtc #p2p.`,
    });

    const noteB = makeNote({
      id: 'note-b',
      title: 'Note B',
      tags: ['WebRTC'],
      content: `# Note B

DataChannel và cơ chế truyền tải của WebRTC giúp đồng bộ ngoại tuyến.
The DataChannel protocol and fallback mailbox.`,
    });

    const deletedNote = makeNote({
      id: 'note-deleted',
      title: 'Deleted Note',
      tags: ['ghosttag'],
      content: 'DataChannel [[Note A]] #ghosttag',
      deletedAt: 1_700_000_123_456,
    });

    const graph = extractLocalGraph([noteA, noteB, deletedNote]);

    const noteNodes = graph.nodes.filter((n) => n.type === 'note');
    expect(noteNodes).toHaveLength(2);
    expect(noteNodes.map((n) => n.noteId).sort()).toEqual(['note-a', 'note-b']);

    // Wikilink edge from Note A to Note B
    const noteNodeA = noteNodes.find((n) => n.noteId === 'note-a')!;
    const noteNodeB = noteNodes.find((n) => n.noteId === 'note-b')!;
    const wikilinkEdge = graph.edges.find(
      (e) => e.source === noteNodeA.id && e.target === noteNodeB.id
    );
    expect(wikilinkEdge).toBeDefined();

    // Concept nodes for #webrtc, #p2p, and shared keyword datachannel
    const conceptNodes = graph.nodes.filter((n) => n.type === 'concept');
    const conceptLabels = conceptNodes.map((n) => n.label.toLowerCase());

    expect(conceptLabels.some((l) => l.includes('webrtc'))).toBe(true);
    expect(conceptLabels.some((l) => l.includes('p2p'))).toBe(true);
    expect(conceptLabels).toContain('datachannel');

    // Soft-deleted note tag must not appear
    expect(conceptLabels.some((l) => l.includes('ghosttag'))).toBe(false);

    // Vietnamese and English stopwords must be filtered
    for (const stopword of ['và', 'của', 'the', 'and']) {
      expect(conceptLabels).not.toContain(stopword);
    }

    // Shared keyword datachannel links to both Note A and Note B
    const dataChannelNode = conceptNodes.find(
      (n) => n.label.toLowerCase() === 'datachannel'
    )!;
    const dataChannelEdges = graph.edges.filter(
      (e) => e.target === dataChannelNode.id || e.source === dataChannelNode.id
    );
    expect(dataChannelEdges).toHaveLength(2);
  });

  it('handles_empty_and_single_note_gracefully', () => {
    expect(extractLocalGraph([])).toEqual({ nodes: [], edges: [] });

    const onlyDeleted = makeNote({
      id: 'del-1',
      title: 'Deleted',
      tags: ['ignored'],
      deletedAt: 123,
    });
    expect(extractLocalGraph([onlyDeleted])).toEqual({ nodes: [], edges: [] });

    const singleNote = makeNote({
      id: 'single-1',
      folderId: 'folder-1',
      title: 'Ghi chú đơn lẻ',
      tags: ['offline'],
      content: `# Ghi chú đơn lẻ

Nội dung có thẻ #localfirst và ví dụ \`#notATag\` trong backticks.`,
    });

    const singleGraph = extractLocalGraph([singleNote], {
      'folder-1': 'Thư mục riêng',
    });

    const noteNodes = singleGraph.nodes.filter((n) => n.type === 'note');
    expect(noteNodes).toHaveLength(1);
    expect(noteNodes[0].noteId).toBe('single-1');
    expect(noteNodes[0].label).toBe('Ghi chú đơn lẻ');

    const conceptLabels = singleGraph.nodes
      .filter((n) => n.type === 'concept')
      .map((n) => n.label.toLowerCase());
    expect(conceptLabels).toContain('#offline');
    expect(conceptLabels).toContain('#localfirst');
    expect(conceptLabels).not.toContain('#notatag');
    // Single note should not create folder or shared-keyword concept nodes
    expect(conceptLabels).toHaveLength(2);
    expect(singleGraph.edges).toHaveLength(2);
  });

  it('links_shared_folders_when_two_or_more_notes_share_folder', () => {
    const n1 = makeNote({
      id: 'n1',
      folderId: 'f1',
      title: 'Alpha',
      content: 'First note',
    });
    const n2 = makeNote({
      id: 'n2',
      folderId: 'f1',
      title: 'Beta',
      content: 'Second note',
    });

    const graph = extractLocalGraph([n1, n2], { f1: 'Mạng P2P' });
    const folderConcept = graph.nodes.find(
      (n) => n.type === 'concept' && n.label === 'Mạng P2P'
    );
    expect(folderConcept).toBeDefined();
    expect(
      graph.edges.filter((e) => e.target === folderConcept!.id)
    ).toHaveLength(2);
  });

  it('ignores_wikilinks_and_tags_inside_fenced_code_and_url_fragments', () => {
    const n1 = makeNote({
      id: 'n1',
      title: 'Note One',
      content: [
        'Xem tài liệu tại https://example.com/docs#fakeAnchor và #validTag.',
        '~~~md',
        '[[Note Two]] #insideTildeFence',
        '~~~',
        '```ts',
        'const x = "[[Note Two]] #insideBacktickFence";',
        '```',
      ].join('\n'),
    });
    const n2 = makeNote({
      id: 'n2',
      title: 'Note Two',
      content: 'Nội dung độc lập',
    });

    const graph = extractLocalGraph([n1, n2]);
    const conceptLabels = graph.nodes
      .filter((n) => n.type === 'concept')
      .map((n) => n.label.toLowerCase());

    expect(conceptLabels).toContain('#validtag');
    expect(conceptLabels).not.toContain('#fakeanchor');
    expect(conceptLabels).not.toContain('#insidetildefence');
    expect(conceptLabels).not.toContain('#insidebacktickfence');
    expect(
      graph.edges.find((e) => e.source === 'note:n1' && e.target === 'note:n2')
    ).toBeUndefined();
  });
});
