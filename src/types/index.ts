export type SyncStatus = 'local' | 'synced' | 'pending' | 'conflict';

export interface FolderRecord {
  id: string;
  name: string;
  parentId: string | null;
  updatedAt: number;
  updatedBy: string;
  deletedAt: number | null;
  syncStatus: 'local' | 'synced' | 'pending';
  lastMailboxUpdatedAt: number | null;
}

export interface NoteRecord {
  id: string;
  folderId: string | null;
  title: string;
  content: string;
  tags: string[];
  version: number;
  contentHash: string;
  baseHash: string | null;
  ancestorHashes: string[];
  lastMailboxHash: string | null;
  updatedAt: number;
  updatedBy: string;
  deletedAt: number | null;
  syncStatus: SyncStatus;
  purgedLocally?: boolean;
}

export interface NoteSnapshot {
  id: string;
  folderId: string | null;
  title: string;
  content: string;
  tags: string[];
  version: number;
  contentHash: string;
  baseHash: string | null;
  ancestorHashes: string[];
  updatedAt: number;
  updatedBy: string;
  deletedAt: number | null;
}

export interface ConflictRecord {
  id: string;
  noteId: string;
  localSnapshot: NoteSnapshot;
  remoteSnapshot: NoteSnapshot;
  remoteDeviceName: string;
  detectedAt: number;
}

export interface GraphNode {
  id: string;
  label: string;
  type: 'note' | 'concept';
  noteId?: string;
  weight: number;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  label: string;
}

export type GraphFallbackReason =
  | 'NO_API_KEY'
  | 'RATE_LIMITED'
  | 'OFFLINE'
  | 'GEMINI_ERROR'
  | 'INVALID_RESPONSE';

export interface GraphCacheRecord {
  id: 'workspace';
  nodes: GraphNode[];
  edges: GraphEdge[];
  sourceMode: 'gemini' | 'local-fallback';
  fallbackReason?: GraphFallbackReason | null;
  analyzedAt: number;
  fingerprint: string;
}

export interface PairingMeta {
  pairingCode: string;
  roomHash: string;
  pairedAt: number;
  autoSync: boolean;
  mailboxEnabled?: boolean;
}

export interface PendingPeerApproval {
  deviceId: string;
  deviceName: string;
  sasCode: string;
}

export type MetaEntry =
  | { key: 'deviceId'; value: string }
  | { key: 'deviceName'; value: string }
  | { key: 'pairing'; value: PairingMeta | null }
  | { key: 'trustedPeers'; value: Record<string, string[]> }
  | { key: 'customGeminiKey'; value: string | null }
  | { key: 'theme'; value: 'light' | 'dark' };

export type MetaKey = MetaEntry['key'];

export interface ProtocolLogEntry {
  id: string;
  timestamp: number;
  level: 'info' | 'webrtc' | 'mailbox' | 'warn' | 'error';
  tag: string;
  message: string;
}

export type ConflictResolution = 'keep-local' | 'keep-remote' | 'keep-both';
