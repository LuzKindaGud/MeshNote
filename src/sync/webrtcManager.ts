import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import { computePeerSasCode, decryptJson, encryptJson } from '../crypto/e2ee';
import type { MeshNoteDB } from '../db/database';
import type {
  NoteRecord,
  NoteSnapshot,
  PendingPeerApproval,
  ProtocolLogEntry,
} from '../types/index';
import {
  toFolderWireRecord,
  toNoteSnapshot,
  type MailboxSupabaseLike,
  type SyncLogFn,
} from './mailboxClient';
import { mergeIncomingRecords } from './mergeEngine';
import {
  CHUNK_SIZE_BYTES,
  MessageReassembler,
  diffManifest,
  encodeMessageChunks,
  type FolderWireRecord,
  type NoteSummary,
  type SyncWireMessage,
  type WireChunkFrame,
} from './protocol';

const DEFAULT_STUN_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

const MAX_PENDING_ICE_CANDIDATES = 128;
const textEncoder = new TextEncoder();

export interface PeerPresenceInfo {
  deviceId: string;
  deviceName: string;
  joinedAt: number;
}

export type EncryptedSignalingEventType =
  | 'sdp-offer'
  | 'sdp-answer'
  | 'ice-candidate'
  | 'mailbox-notify';

export interface EncryptedSignalWireEnvelope {
  encrypted: true;
  type: EncryptedSignalingEventType;
  iv: string;
  ciphertext: string;
}

export type SignalingBroadcastEvent =
  | {
      type: 'sdp-offer';
      fromDeviceId: string;
      toDeviceId: string;
      sdp: RTCSessionDescriptionInit;
    }
  | {
      type: 'sdp-answer';
      fromDeviceId: string;
      toDeviceId: string;
      sdp: RTCSessionDescriptionInit;
    }
  | {
      type: 'ice-candidate';
      fromDeviceId: string;
      toDeviceId: string;
      candidate: RTCIceCandidateInit;
    }
  | {
      type: 'mailbox-notify';
      fromDeviceId: string;
      sentAt: number;
    };

function isEncryptedSignalEventType(
  type: SignalingBroadcastEvent['type']
): type is EncryptedSignalingEventType {
  return (
    type === 'sdp-offer' ||
    type === 'sdp-answer' ||
    type === 'ice-candidate' ||
    type === 'mailbox-notify'
  );
}

function isEncryptedSignalEnvelope(
  payload: unknown
): payload is EncryptedSignalWireEnvelope {
  if (!payload || typeof payload !== 'object') {
    return false;
  }
  const record = payload as Record<string, unknown>;
  return (
    record.encrypted === true &&
    typeof record.type === 'string' &&
    isEncryptedSignalEventType(record.type as SignalingBroadcastEvent['type']) &&
    typeof record.iv === 'string' &&
    record.iv.length > 0 &&
    typeof record.ciphertext === 'string' &&
    record.ciphertext.length > 0
  );
}

export type SignalingStatus =
  | 'SUBSCRIBED'
  | 'CHANNEL_ERROR'
  | 'TIMED_OUT'
  | 'CLOSED';

export interface SignalingHandlers {
  onPeersChanged?: (peers: PeerPresenceInfo[]) => void;
  onSignal?: (event: SignalingBroadcastEvent) => void;
  onStatus?: (status: SignalingStatus, err?: Error) => void;
}

export interface SignalingTransport {
  connect(handlers: SignalingHandlers): Promise<void>;
  sendSignal(event: SignalingBroadcastEvent): Promise<void>;
  destroy(): Promise<void>;
}

/**
 * Lexicographical glare prevention rule: the peer with smaller deviceId
 * acts as WebRTC Offerer and creates the DataChannel.
 */
export function isLexicographicalOfferer(
  localDeviceId: string,
  remoteDeviceId: string
): boolean {
  return localDeviceId < remoteDeviceId;
}

/**
 * Builds WebRTC ICE server list from default Google STUN servers plus optional
 * VITE_TURN_URL / VITE_TURN_USERNAME / VITE_TURN_CREDENTIAL environment vars.
 */
export function buildIceServers(
  env: Record<string, string | undefined> = import.meta.env
): RTCIceServer[] {
  const servers: RTCIceServer[] = [...DEFAULT_STUN_SERVERS];
  const turnUrl = typeof env.VITE_TURN_URL === 'string' ? env.VITE_TURN_URL.trim() : '';

  if (turnUrl) {
    const turnServer: RTCIceServer = { urls: turnUrl };
    const username =
      typeof env.VITE_TURN_USERNAME === 'string'
        ? env.VITE_TURN_USERNAME.trim()
        : '';
    const credential =
      typeof env.VITE_TURN_CREDENTIAL === 'string'
        ? env.VITE_TURN_CREDENTIAL.trim()
        : '';

    if (username) {
      turnServer.username = username;
    }
    if (credential) {
      turnServer.credential = credential;
    }
    servers.push(turnServer);
  }

  return servers;
}

/**
 * Supabase Realtime channel transport implementing Presence + Broadcast signaling.
 */
export class SupabaseSignalingTransport implements SignalingTransport {
  private readonly supabase: SupabaseClient;
  private readonly roomHash: string;
  private readonly localPresence: PeerPresenceInfo;
  private readonly aesKey?: CryptoKey;
  private readonly onWarn?: (message: string) => void;
  private channel: RealtimeChannel | null = null;
  private handlers: SignalingHandlers = {};
  private destroyed = false;
  private settlePendingConnect: ((err?: Error) => void) | null = null;

  constructor(deps: {
    supabase: SupabaseClient | MailboxSupabaseLike;
    roomHash: string;
    localPresence: PeerPresenceInfo;
    aesKey?: CryptoKey;
    onWarn?: (message: string) => void;
  }) {
    this.supabase = deps.supabase as SupabaseClient;
    this.roomHash = deps.roomHash;
    this.localPresence = deps.localPresence;
    this.aesKey = deps.aesKey;
    this.onWarn = deps.onWarn;
  }

  private emitRemotePeers(): void {
    if (this.destroyed || !this.channel) {
      return;
    }
    const state = this.channel.presenceState<PeerPresenceInfo>();
    const byId = new Map<string, PeerPresenceInfo>();

    for (const entries of Object.values(state)) {
      if (!Array.isArray(entries)) {
        continue;
      }
      for (const entry of entries) {
        if (
          !entry ||
          typeof entry.deviceId !== 'string' ||
          entry.deviceId === this.localPresence.deviceId
        ) {
          continue;
        }
        const existing = byId.get(entry.deviceId);
        if (!existing || entry.joinedAt >= existing.joinedAt) {
          byId.set(entry.deviceId, {
            deviceId: entry.deviceId,
            deviceName:
              typeof entry.deviceName === 'string' &&
              entry.deviceName.trim().length > 0
                ? entry.deviceName
                : 'Thiết bị từ xa',
            joinedAt: typeof entry.joinedAt === 'number' ? entry.joinedAt : 0,
          });
        }
      }
    }

    const peers = Array.from(byId.values()).sort((a, b) =>
      a.deviceId.localeCompare(b.deviceId)
    );
    this.handlers.onPeersChanged?.(peers);
  }

  async connect(handlers: SignalingHandlers): Promise<void> {
    if (this.destroyed) {
      return;
    }
    this.handlers = handlers;

    const channel = this.supabase.channel(`signaling:${this.roomHash}`, {
      config: {
        presence: { key: this.localPresence.deviceId, enabled: true },
        broadcast: { self: false },
      },
    });
    this.channel = channel;

    channel
      .on('presence', { event: 'sync' }, () => this.emitRemotePeers())
      .on('presence', { event: 'join' }, () => this.emitRemotePeers())
      .on('presence', { event: 'leave' }, () => this.emitRemotePeers());

    const broadcastTypes: SignalingBroadcastEvent['type'][] = [
      'sdp-offer',
      'sdp-answer',
      'ice-candidate',
      'mailbox-notify',
    ];
    for (const eventType of broadcastTypes) {
      channel.on('broadcast', { event: eventType }, (msg) => {
        if (this.destroyed) {
          return;
        }
        void this.handleIncomingBroadcast(eventType, msg?.payload);
      });
    }

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const settleResolve = () => {
        if (!settled) {
          settled = true;
          this.settlePendingConnect = null;
          resolve();
        }
      };
      const settleReject = (err: Error) => {
        if (!settled) {
          settled = true;
          this.settlePendingConnect = null;
          reject(err);
        }
      };

      this.settlePendingConnect = (err?: Error) => {
        if (err) {
          settleReject(err);
        } else {
          settleResolve();
        }
      };

      channel.subscribe((status, err) => {
        if (this.destroyed) {
          settleResolve();
          return;
        }

        const mappedStatus = status as SignalingStatus;
        this.handlers.onStatus?.(mappedStatus, err);

        if (status === 'SUBSCRIBED') {
          // Track anonymous presence only (no plaintext deviceName on Supabase Realtime)
          void channel
            .track({
              deviceId: this.localPresence.deviceId,
              joinedAt: this.localPresence.joinedAt,
            })
            .then(() => {
              if (!this.destroyed) {
                this.emitRemotePeers();
              }
              settleResolve();
            })
            .catch((trackErr) => {
              settleReject(
                trackErr instanceof Error
                  ? trackErr
                  : new Error(String(trackErr))
              );
            });
          return;
        }

        if (
          status === 'CHANNEL_ERROR' ||
          status === 'TIMED_OUT' ||
          status === 'CLOSED'
        ) {
          settleReject(
            err ?? new Error(`Supabase Realtime signaling failed: ${status}`)
          );
        }
      });

      if (this.destroyed) {
        settleResolve();
      }
    });
  }

  private async handleIncomingBroadcast(
    eventType: SignalingBroadcastEvent['type'],
    rawPayload: unknown
  ): Promise<void> {
    if (this.destroyed || !rawPayload || typeof rawPayload !== 'object') {
      return;
    }

    if (!isEncryptedSignalEventType(eventType)) {
      this.handlers.onSignal?.(rawPayload as SignalingBroadcastEvent);
      return;
    }

    const record = rawPayload as Record<string, unknown>;

    if (this.aesKey) {
      if (!isEncryptedSignalEnvelope(rawPayload)) {
        this.onWarn?.(
          `Từ chối tín hiệu ${eventType} không mã hóa E2EE (ngăn chặn hạ cấp bảo mật).`
        );
        return;
      }

      if (rawPayload.type !== eventType) {
        this.onWarn?.(
          `Bỏ qua tín hiệu E2EE có loại không khớp (${rawPayload.type} ≠ ${eventType}).`
        );
        return;
      }

      try {
        const decrypted = await decryptJson<SignalingBroadcastEvent>(
          this.aesKey,
          rawPayload
        );
        if (this.destroyed) {
          return;
        }
        if (
          !decrypted ||
          typeof decrypted !== 'object' ||
          decrypted.type !== eventType
        ) {
          this.onWarn?.(
            `Bỏ qua gói tín hiệu E2EE ${eventType} có nội dung giải mã không hợp lệ.`
          );
          return;
        }
        this.handlers.onSignal?.(decrypted);
      } catch {
        if (this.destroyed) {
          return;
        }
        this.onWarn?.(
          `Giải mã tín hiệu E2EE ${eventType} thất bại (sai khóa hoặc gói bị hỏng) — đã bỏ qua an toàn.`
        );
      }
      return;
    }

    if (record.encrypted === true) {
      this.onWarn?.(
        `Nhận tín hiệu E2EE ${eventType} nhưng kênh chưa cấu hình khóa AES-256-GCM — đã bỏ qua an toàn.`
      );
      return;
    }

    this.handlers.onSignal?.(rawPayload as SignalingBroadcastEvent);
  }

  async sendSignal(event: SignalingBroadcastEvent): Promise<void> {
    if (this.destroyed || !this.channel) {
      return;
    }
    let payload: SignalingBroadcastEvent | EncryptedSignalWireEnvelope = event;
    if (this.aesKey && isEncryptedSignalEventType(event.type)) {
      const encrypted = await encryptJson(this.aesKey, event);
      if (this.destroyed || !this.channel) {
        return;
      }
      payload = {
        encrypted: true,
        type: event.type,
        iv: encrypted.iv,
        ciphertext: encrypted.ciphertext,
      };
    }
    await this.channel.send({
      type: 'broadcast',
      event: event.type,
      payload,
    });
  }

  async destroy(): Promise<void> {
    this.destroyed = true;
    this.handlers = {};
    this.settlePendingConnect?.();
    this.settlePendingConnect = null;
    const ch = this.channel;
    this.channel = null;
    if (!ch) {
      return;
    }
    try {
      await ch.untrack();
    } catch {
      // Ignore cleanup errors when channel already closed
    }
    try {
      await this.supabase.removeChannel(ch);
    } catch {
      try {
        await ch.unsubscribe();
      } catch {
        // Ignore
      }
    }
  }
}

export type WebRTCChannelState = 'idle' | 'connecting' | 'open' | 'closed';

export interface WebRTCManagerDeps {
  db: MeshNoteDB;
  deviceId: string;
  deviceName: string;
  transport: SignalingTransport;
  roomHash?: string;
  requirePeerApproval?: boolean;
  isPeerTrusted?: (deviceId: string) => Promise<boolean>;
  onPeerApprovalRequired?: (req: PendingPeerApproval) => void;
  onPeerRejected?: (deviceId: string) => void;
  onPeerIdentity?: (peer: { deviceId: string; deviceName: string }) => void;
  iceServers?: RTCIceServer[];
  peerConnectionFactory?: (config: RTCConfiguration) => RTCPeerConnection;
  log: SyncLogFn;
  onPeerPresenceChange?: (
    peerOnline: boolean,
    peer: PeerPresenceInfo | null
  ) => void;
  onChannelStateChange?: (state: WebRTCChannelState) => void;
  onDataSynced?: (result: {
    appliedNoteIds: string[];
    appliedFolderIds: string[];
    newConflictIds: string[];
    bytesTransferred: number;
  }) => void;
  onMailboxNotify?: (fromDeviceId: string) => void;
}

function toNoteSummary(note: NoteRecord): NoteSummary {
  return {
    id: note.id,
    updatedAt: note.updatedAt,
    contentHash: note.contentHash,
    baseHash: note.baseHash,
    ancestorHashes: [...note.ancestorHashes],
    deletedAt: note.deletedAt,
  };
}

/**
 * Manages RTCPeerConnection handshake, glare avoidance, ordered DataChannel
 * `"meshnote-sync"`, 16 KB chunking/reassembly, and the 4-step sync protocol.
 */
export class WebRTCManager {
  private readonly db: MeshNoteDB;
  private readonly deviceId: string;
  private readonly deviceName: string;
  private readonly transport: SignalingTransport;
  private readonly roomHash: string;
  private readonly requirePeerApproval: boolean;
  private readonly isPeerTrusted?: WebRTCManagerDeps['isPeerTrusted'];
  private readonly onPeerApprovalRequired?: WebRTCManagerDeps['onPeerApprovalRequired'];
  private readonly onPeerRejected?: WebRTCManagerDeps['onPeerRejected'];
  private readonly onPeerIdentity?: WebRTCManagerDeps['onPeerIdentity'];
  private readonly iceServers: RTCIceServer[];
  private readonly peerConnectionFactory: (
    config: RTCConfiguration
  ) => RTCPeerConnection;
  private readonly log: SyncLogFn;
  private readonly onPeerPresenceChange?: WebRTCManagerDeps['onPeerPresenceChange'];
  private readonly onChannelStateChange?: WebRTCManagerDeps['onChannelStateChange'];
  private readonly onDataSynced?: WebRTCManagerDeps['onDataSynced'];
  private readonly onMailboxNotify?: WebRTCManagerDeps['onMailboxNotify'];

  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private reassembler = new MessageReassembler();
  private activePeer: PeerPresenceInfo | null = null;
  private peerSynthetic = false;
  private _isOfferer = false;
  private _channelState: WebRTCChannelState = 'idle';
  private pendingIceCandidates: RTCIceCandidateInit[] = [];
  private sentFolderVersions = new Map<string, number>();
  private localApproved = false;
  private remoteApproved = false;
  private pendingRemotePeer: { deviceId: string; deviceName: string } | null =
    null;
  private manifestStarted = false;
  private destroyed = false;

  constructor(deps: WebRTCManagerDeps) {
    this.db = deps.db;
    this.deviceId = deps.deviceId;
    this.deviceName = deps.deviceName;
    this.transport = deps.transport;
    this.roomHash = deps.roomHash ?? '';
    this.requirePeerApproval = deps.requirePeerApproval ?? true;
    this.isPeerTrusted = deps.isPeerTrusted;
    this.onPeerApprovalRequired = deps.onPeerApprovalRequired;
    this.onPeerRejected = deps.onPeerRejected;
    this.onPeerIdentity = deps.onPeerIdentity;
    this.iceServers = deps.iceServers ?? buildIceServers();
    this.peerConnectionFactory =
      deps.peerConnectionFactory ??
      ((config) => new globalThis.RTCPeerConnection(config));
    this.log = deps.log;
    this.onPeerPresenceChange = deps.onPeerPresenceChange;
    this.onChannelStateChange = deps.onChannelStateChange;
    this.onDataSynced = deps.onDataSynced;
    this.onMailboxNotify = deps.onMailboxNotify;
  }

  get isOfferer(): boolean {
    return this._isOfferer;
  }

  get channelState(): WebRTCChannelState {
    return this._channelState;
  }

  get activePeerInfo(): PeerPresenceInfo | null {
    return this.activePeer;
  }

  private setChannelState(next: WebRTCChannelState): void {
    if (this._channelState === next) {
      return;
    }
    this._channelState = next;
    if (!this.destroyed) {
      this.onChannelStateChange?.(next);
    }
  }

  async start(): Promise<void> {
    if (this.destroyed) {
      return;
    }
    await this.transport.connect({
      onPeersChanged: (peers) => this.handlePeersChanged(peers),
      onSignal: (event) => {
        void this.handleSignal(event).catch((err) => {
          if (this.destroyed) {
            return;
          }
          const msg = err instanceof Error ? err.message : String(err);
          this.log('warn', 'SIGNALING', `Lỗi xử lý tín hiệu WebRTC: ${msg}`);
        });
      },
      onStatus: (status, err) => {
        if (this.destroyed) return;
        const level: ProtocolLogEntry['level'] =
          status === 'SUBSCRIBED' ? 'info' : 'warn';
        const detail = err ? ` (${err.message})` : '';
        this.log(level, 'SIGNALING', `Trạng thái Realtime: ${status}${detail}`);
      },
    });
  }

  private handlePeersChanged(peers: PeerPresenceInfo[]): void {
    if (this.destroyed) {
      return;
    }

    const sortedPeers = [...peers].sort((a, b) =>
      a.deviceId.localeCompare(b.deviceId)
    );
    const chosenPeer =
      (this.activePeer &&
        sortedPeers.find((p) => p.deviceId === this.activePeer?.deviceId)) ??
      sortedPeers[0] ??
      null;

    if (!chosenPeer) {
      if (this.activePeer) {
        this.log(
          'info',
          'PRESENCE',
          `Thiết bị "${this.activePeer.deviceName}" đã rời phòng.`
        );
        this.activePeer = null;
        this.peerSynthetic = false;
        this._isOfferer = false;
        this.closePeerConnection();
        this.setChannelState('idle');
        this.onPeerPresenceChange?.(false, null);
      }
      return;
    }

    if (
      this.peerSynthetic &&
      this.activePeer &&
      this.activePeer.deviceId === chosenPeer.deviceId
    ) {
      this.activePeer = chosenPeer;
      this.peerSynthetic = false;
      this._isOfferer = isLexicographicalOfferer(
        this.deviceId,
        chosenPeer.deviceId
      );
      this.onPeerPresenceChange?.(true, chosenPeer);
      return;
    }

    const isNewPeerSession =
      !this.activePeer ||
      this.activePeer.deviceId !== chosenPeer.deviceId ||
      this.activePeer.joinedAt !== chosenPeer.joinedAt;
    this.activePeer = chosenPeer;
    this.peerSynthetic = false;
    this._isOfferer = isLexicographicalOfferer(
      this.deviceId,
      chosenPeer.deviceId
    );

    if (isNewPeerSession) {
      this.closePeerConnection();
      this.log(
        'info',
        'PRESENCE',
        `Phát hiện peer "${chosenPeer.deviceName}" (${chosenPeer.deviceId.slice(0, 8)}…) — vai trò: ${this._isOfferer ? 'Offerer' : 'Answerer'}.`
      );
      this.onPeerPresenceChange?.(true, chosenPeer);
      void this.initiateConnection(chosenPeer);
    }
  }

  private ensurePeerConnection(remotePeerId: string): RTCPeerConnection | null {
    if (this.destroyed) {
      return null;
    }
    if (this.pc) {
      return this.pc;
    }

    let pc: RTCPeerConnection;
    try {
      pc = this.peerConnectionFactory({ iceServers: this.iceServers });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.log('warn', 'WEBRTC', `Không thể khởi tạo RTCPeerConnection: ${msg}`);
      return null;
    }

    this.pc = pc;
    this.setChannelState('connecting');

    pc.onicecandidate = (event) => {
      if (this.destroyed || !event.candidate) {
        return;
      }
      const candidateInit =
        typeof event.candidate.toJSON === 'function'
          ? event.candidate.toJSON()
          : (event.candidate as unknown as RTCIceCandidateInit);
      this.log('webrtc', 'ICE', 'Thu thập và gửi ICE candidate.');
      void this.transport
        .sendSignal({
          type: 'ice-candidate',
          fromDeviceId: this.deviceId,
          toDeviceId: remotePeerId,
          candidate: candidateInit,
        })
        .catch(() => undefined);
    };

    pc.oniceconnectionstatechange = () => {
      if (this.destroyed || !this.pc) {
        return;
      }
      const state = this.pc.iceConnectionState;
      this.log('webrtc', 'ICE', `ICE connection state: ${state}`);
      if (state === 'failed' || state === 'closed') {
        this.setChannelState('closed');
      }
    };

    pc.onconnectionstatechange = () => {
      if (this.destroyed || !this.pc) {
        return;
      }
      const state = this.pc.connectionState;
      if (state === 'failed' || state === 'closed') {
        this.log('warn', 'WEBRTC', `PeerConnection state: ${state}`);
        this.setChannelState('closed');
      }
    };

    pc.ondatachannel = (event) => {
      if (this.destroyed || !event.channel) {
        return;
      }
      this.setupDataChannel(event.channel);
    };

    return pc;
  }

  private async initiateConnection(peer: PeerPresenceInfo): Promise<void> {
    const pc = this.ensurePeerConnection(peer.deviceId);
    if (!pc || !this._isOfferer || this.destroyed) {
      return;
    }

    try {
      const dc = pc.createDataChannel('meshnote-sync', { ordered: true });
      this.setupDataChannel(dc);

      const offer = await pc.createOffer();
      if (this.destroyed || this.pc !== pc) {
        return;
      }
      await pc.setLocalDescription(offer);
      if (this.destroyed || this.pc !== pc) {
        return;
      }

      this.log('webrtc', 'SDP', 'Tạo và gửi SDP Offer.');
      await this.transport.sendSignal({
        type: 'sdp-offer',
        fromDeviceId: this.deviceId,
        toDeviceId: peer.deviceId,
        sdp: pc.localDescription ?? offer,
      });
    } catch (err) {
      if (this.destroyed || this.pc !== pc) {
        return;
      }
      const msg = err instanceof Error ? err.message : String(err);
      this.log('warn', 'SDP', `Lỗi tạo SDP Offer: ${msg}`);
    }
  }

  private resetApprovalState(): void {
    this.localApproved = !this.requirePeerApproval;
    this.remoteApproved = !this.requirePeerApproval;
    this.pendingRemotePeer = null;
    this.manifestStarted = false;
  }

  private isSyncAuthorized(): boolean {
    return !this.requirePeerApproval || (this.localApproved && this.remoteApproved);
  }

  private startAuthorizedSync(): void {
    if (this.manifestStarted || !this.isSyncAuthorized()) {
      return;
    }
    this.manifestStarted = true;
    this.log(
      'webrtc',
      'SECURITY',
      'Cả hai thiết bị đã xác thực — bắt đầu đồng bộ manifest.'
    );
    void this.sendManifest().catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      this.log('warn', 'SYNC', `Lỗi gửi SYNC_MANIFEST ban đầu: ${msg}`);
    });
  }

  approvePendingPeer(deviceId: string): boolean {
    if (
      this.destroyed ||
      !this.dc ||
      this.dc.readyState !== 'open' ||
      !this.pendingRemotePeer ||
      this.pendingRemotePeer.deviceId !== deviceId
    ) {
      return false;
    }
    this.pendingRemotePeer = null;
    this.localApproved = true;
    this.sendWireMessage({
      type: 'PEER_APPROVED',
      deviceId: this.deviceId,
    });
    this.log(
      'info',
      'SECURITY',
      `Đã chấp thuận thiết bị từ xa (${deviceId.slice(0, 8)}…).`
    );
    if (this.remoteApproved) {
      this.startAuthorizedSync();
    }
    return true;
  }

  rejectPendingPeer(deviceId: string): void {
    if (
      this.pendingRemotePeer &&
      this.pendingRemotePeer.deviceId === deviceId
    ) {
      this.pendingRemotePeer = null;
    }
    this.localApproved = false;
    this.remoteApproved = false;
    this.manifestStarted = false;
    if (this.dc && this.dc.readyState === 'open' && !this.destroyed) {
      this.sendWireMessage({
        type: 'PEER_REJECTED',
        deviceId: this.deviceId,
      });
    }
    this.log(
      'warn',
      'SECURITY',
      `Đã từ chối yêu cầu đồng bộ từ thiết bị (${deviceId.slice(0, 8)}…).`
    );
    const dc = this.dc;
    this.closePeerConnection();
    if (dc) {
      this.setChannelState('closed');
    }
  }

  private setupDataChannel(channel: RTCDataChannel): void {
    this.dc = channel;
    this.reassembler = new MessageReassembler();
    this.resetApprovalState();
    let opened = false;

    const handleOpen = () => {
      if (opened || this.destroyed || this.dc !== channel) {
        return;
      }
      opened = true;
      this.log(
        'webrtc',
        'DATACHANNEL',
        `Kênh "${channel.label}" đã mở (ordered=${String(channel.ordered)}).`
      );
      this.setChannelState('open');
      if (this.requirePeerApproval) {
        this.log(
          'info',
          'SECURITY',
          'Gửi PEER_HELLO — chờ xác thực chấp thuận từ hai thiết bị trước khi đồng bộ.'
        );
        this.sendWireMessage({
          type: 'PEER_HELLO',
          deviceId: this.deviceId,
          deviceName: this.deviceName,
        });
      } else {
        this.startAuthorizedSync();
      }
    };

    channel.onopen = handleOpen;

    channel.onclose = () => {
      if (this.destroyed || this.dc !== channel) {
        return;
      }
      this.log('webrtc', 'DATACHANNEL', 'Kênh dữ liệu WebRTC đã đóng.');
      this.setChannelState('closed');
    };

    channel.onerror = () => {
      if (this.destroyed || this.dc !== channel) {
        return;
      }
      this.log('warn', 'DATACHANNEL', 'Kênh dữ liệu WebRTC gặp sự cố.');
    };

    channel.onmessage = (event) => {
      if (this.destroyed || this.dc !== channel) {
        return;
      }
      void this.handleIncomingChunk(event.data).catch((err) => {
        const msg = err instanceof Error ? err.message : String(err);
        this.log('warn', 'SYNC', `Lỗi xử lý gói tin DataChannel: ${msg}`);
      });
    };

    if (channel.readyState === 'open') {
      handleOpen();
    }
  }

  private async handleSignal(event: SignalingBroadcastEvent): Promise<void> {
    if (this.destroyed) {
      return;
    }

    if (event.type === 'mailbox-notify') {
      if (event.fromDeviceId !== this.deviceId) {
        this.log(
          'mailbox',
          'MAILBOX',
          'Nhận thông báo broadcast có gói tin mới trong hộp thư E2EE.'
        );
        this.onMailboxNotify?.(event.fromDeviceId);
      }
      return;
    }

    if (
      event.toDeviceId !== this.deviceId ||
      event.fromDeviceId === this.deviceId
    ) {
      return;
    }

    if (this.activePeer && event.fromDeviceId !== this.activePeer.deviceId) {
      this.log(
        'warn',
        'SIGNALING',
        `Bỏ qua tín hiệu ${event.type} từ thiết bị không khớp (${event.fromDeviceId.slice(0, 8)}…).`
      );
      return;
    }

    if (event.type === 'sdp-offer') {
      if (isLexicographicalOfferer(this.deviceId, event.fromDeviceId)) {
        this.log(
          'warn',
          'SDP',
          'Bỏ qua SDP Offer đến vì thiết bị này giữ vai trò Offerer (glare rule).'
        );
        return;
      }

      if (!this.activePeer) {
        this.activePeer = {
          deviceId: event.fromDeviceId,
          deviceName: 'Peer',
          joinedAt: -1,
        };
        this.peerSynthetic = true;
        this._isOfferer = false;
      }

      const pc = this.ensurePeerConnection(event.fromDeviceId);
      if (!pc) {
        return;
      }

      const remoteDesc =
        typeof globalThis.RTCSessionDescription !== 'undefined'
          ? new globalThis.RTCSessionDescription(event.sdp)
          : (event.sdp as RTCSessionDescription);

      await pc.setRemoteDescription(remoteDesc);
      if (this.destroyed || this.pc !== pc) {
        return;
      }
      await this.flushPendingIceCandidates(pc);
      if (this.destroyed || this.pc !== pc) {
        return;
      }

      const answer = await pc.createAnswer();
      if (this.destroyed || this.pc !== pc) {
        return;
      }
      await pc.setLocalDescription(answer);
      if (this.destroyed || this.pc !== pc) {
        return;
      }
      this.log('webrtc', 'SDP', 'Nhận SDP Offer và gửi SDP Answer.');

      await this.transport.sendSignal({
        type: 'sdp-answer',
        fromDeviceId: this.deviceId,
        toDeviceId: event.fromDeviceId,
        sdp: pc.localDescription ?? answer,
      });
      return;
    }

    if (event.type === 'sdp-answer') {
      const pc = this.pc;
      if (!this._isOfferer || !pc) {
        return;
      }
      const remoteDesc =
        typeof globalThis.RTCSessionDescription !== 'undefined'
          ? new globalThis.RTCSessionDescription(event.sdp)
          : (event.sdp as RTCSessionDescription);

      await pc.setRemoteDescription(remoteDesc);
      if (this.destroyed || this.pc !== pc) {
        return;
      }
      await this.flushPendingIceCandidates(pc);
      if (this.destroyed || this.pc !== pc) {
        return;
      }
      this.log('webrtc', 'SDP', 'Đã nhận SDP Answer từ peer.');
      return;
    }

    if (event.type === 'ice-candidate') {
      const pc = this.pc;
      if (!pc || !pc.remoteDescription) {
        if (this.pendingIceCandidates.length < MAX_PENDING_ICE_CANDIDATES) {
          this.pendingIceCandidates.push(event.candidate);
        }
        return;
      }
      await this.addIceCandidate(pc, event.candidate);
      if (this.destroyed || this.pc !== pc) {
        return;
      }
      this.log('webrtc', 'ICE', 'Đã áp dụng ICE candidate từ peer.');
    }
  }

  private async addIceCandidate(
    pc: RTCPeerConnection,
    candidateInit: RTCIceCandidateInit
  ): Promise<void> {
    const candidate =
      typeof globalThis.RTCIceCandidate !== 'undefined'
        ? new globalThis.RTCIceCandidate(candidateInit)
        : (candidateInit as RTCIceCandidate);
    await pc.addIceCandidate(candidate);
  }

  private async flushPendingIceCandidates(pc: RTCPeerConnection): Promise<void> {
    const queued = this.pendingIceCandidates.splice(0);
    for (const candidate of queued) {
      if (this.destroyed || this.pc !== pc) {
        return;
      }
      await this.addIceCandidate(pc, candidate);
    }
  }

  private async handleIncomingChunk(raw: unknown): Promise<void> {
    if (typeof raw !== 'string') {
      return;
    }
    const frame = JSON.parse(raw) as WireChunkFrame;
    const msg = this.reassembler.push(frame);
    if (!msg) {
      return;
    }
    const bytesReceived = textEncoder.encode(JSON.stringify(msg)).length;
    await this.handleSyncMessage(msg, bytesReceived);
  }

  private async handleSyncMessage(
    msg: SyncWireMessage,
    bytesReceived: number
  ): Promise<void> {
    if (msg.type === 'PEER_HELLO') {
      if (
        !msg.deviceId ||
        msg.deviceId === this.deviceId ||
        (this.activePeer && msg.deviceId !== this.activePeer.deviceId)
      ) {
        this.log(
          'warn',
          'SECURITY',
          'Từ chối PEER_HELLO có định danh thiết bị không hợp lệ.'
        );
        return;
      }
      const peerName =
        typeof msg.deviceName === 'string' && msg.deviceName.trim().length > 0
          ? msg.deviceName.trim()
          : 'Thiết bị từ xa';
      if (this.activePeer && this.activePeer.deviceId === msg.deviceId) {
        this.activePeer = { ...this.activePeer, deviceName: peerName };
      }
      this.onPeerIdentity?.({ deviceId: msg.deviceId, deviceName: peerName });

      if (!this.requirePeerApproval) {
        this.localApproved = true;
        this.remoteApproved = true;
        this.startAuthorizedSync();
        return;
      }

      const trusted = (await this.isPeerTrusted?.(msg.deviceId)) ?? false;
      if (this.destroyed || !this.dc || this.dc.readyState !== 'open') {
        return;
      }
      if (trusted) {
        this.pendingRemotePeer = null;
        this.localApproved = true;
        this.sendWireMessage({
          type: 'PEER_APPROVED',
          deviceId: this.deviceId,
        });
        this.log(
          'info',
          'SECURITY',
          `Thiết bị "${peerName}" đã nằm trong danh sách tin cậy.`
        );
        if (this.remoteApproved) {
          this.startAuthorizedSync();
        }
      } else {
        const sasCode = await computePeerSasCode(
          this.roomHash,
          this.deviceId,
          msg.deviceId
        );
        if (this.destroyed || !this.dc || this.dc.readyState !== 'open') {
          return;
        }
        this.pendingRemotePeer = {
          deviceId: msg.deviceId,
          deviceName: peerName,
        };
        this.log(
          'warn',
          'SECURITY',
          `Chờ bạn chấp thuận thiết bị "${peerName}" (mã đối chiếu SAS: ${sasCode}).`
        );
        this.onPeerApprovalRequired?.({
          deviceId: msg.deviceId,
          deviceName: peerName,
          sasCode,
        });
      }
      return;
    }

    if (msg.type === 'PEER_APPROVED') {
      if (
        !msg.deviceId ||
        msg.deviceId === this.deviceId ||
        (this.activePeer && msg.deviceId !== this.activePeer.deviceId)
      ) {
        return;
      }
      this.remoteApproved = true;
      this.log(
        'info',
        'SECURITY',
        `Thiết bị từ xa (${msg.deviceId.slice(0, 8)}…) đã chấp thuận kết nối.`
      );
      if (this.localApproved) {
        this.startAuthorizedSync();
      }
      return;
    }

    if (msg.type === 'PEER_REJECTED') {
      if (
        !msg.deviceId ||
        msg.deviceId === this.deviceId ||
        (this.activePeer && msg.deviceId !== this.activePeer.deviceId)
      ) {
        return;
      }
      this.log(
        'warn',
        'SECURITY',
        `Thiết bị từ xa (${msg.deviceId.slice(0, 8)}…) đã từ chối đồng bộ.`
      );
      this.pendingRemotePeer = null;
      this.localApproved = false;
      this.remoteApproved = false;
      this.manifestStarted = false;
      this.onPeerRejected?.(msg.deviceId);
      const dc = this.dc;
      this.closePeerConnection();
      if (dc) {
        this.setChannelState('closed');
      }
      return;
    }

    if (!this.isSyncAuthorized()) {
      this.log(
        'warn',
        'SECURITY',
        `Bỏ qua ${msg.type} vì thiết bị chưa được chấp thuận đồng bộ.`
      );
      return;
    }

    switch (msg.type) {
      case 'SYNC_MANIFEST': {
        this.log(
          'webrtc',
          'SYNC',
          `Nhận SYNC_MANIFEST (${msg.notes.length} ghi chú, ${msg.folders.length} thư mục).`
        );

        // Merge folder metadata immediately via LWW
        const folderMergeRes =
          msg.folders.length > 0
            ? await mergeIncomingRecords(this.db, {
                remoteDeviceName: msg.deviceName,
                folders: msg.folders,
                notes: [],
              })
            : null;
        const appliedFolderIds = folderMergeRes?.appliedFolderIds ?? [];

        // Mark local pending notes that already match peer manifest identically
        const remoteById = new Map(msg.notes.map((n) => [n.id, n]));
        const manifestSyncedNoteIds: string[] = [];
        let localNotes: NoteRecord[] = [];
        await this.db.transaction('rw', this.db.notes, async () => {
          localNotes = await this.db.notes.toArray();
          for (const local of localNotes) {
            const remote = remoteById.get(local.id);
            if (
              remote &&
              local.syncStatus === 'pending' &&
              local.contentHash === remote.contentHash &&
              local.deletedAt === remote.deletedAt
            ) {
              const current = await this.db.notes.get(local.id);
              if (
                current &&
                current.syncStatus === 'pending' &&
                current.contentHash === remote.contentHash &&
                current.deletedAt === remote.deletedAt
              ) {
                await this.db.notes.update(local.id, {
                  baseHash: current.contentHash,
                  syncStatus: 'synced',
                });
                manifestSyncedNoteIds.push(local.id);
              }
            }
          }
        });

        const neededIds = diffManifest(localNotes, msg.notes);
        if (neededIds.length > 0) {
          this.log(
            'webrtc',
            'SYNC',
            `Gửi SYNC_REQUEST cho ${neededIds.length} ghi chú.`
          );
          this.sendWireMessage({
            type: 'SYNC_REQUEST',
            noteIds: neededIds,
          });
          if (appliedFolderIds.length > 0 || manifestSyncedNoteIds.length > 0) {
            this.onDataSynced?.({
              appliedNoteIds: manifestSyncedNoteIds,
              appliedFolderIds,
              newConflictIds: [],
              bytesTransferred: bytesReceived,
            });
          }
        } else {
          if (
            msg.folders.length > 0 &&
            folderMergeRes &&
            Object.keys(folderMergeRes.syncedFolderVersions).length > 0
          ) {
            this.sendWireMessage({
              type: 'SYNC_ACK',
              syncedNoteHashes: {},
              syncedFolderVersions: folderMergeRes.syncedFolderVersions,
            });
          }
          this.onDataSynced?.({
            appliedNoteIds: manifestSyncedNoteIds,
            appliedFolderIds,
            newConflictIds: [],
            bytesTransferred: bytesReceived,
          });
        }
        break;
      }

      case 'SYNC_REQUEST': {
        this.log(
          'webrtc',
          'SYNC',
          `Nhận SYNC_REQUEST (${msg.noteIds.length} ghi chú).`
        );
        const [rawNotes, allFolders] = await Promise.all([
          this.db.notes.bulkGet(msg.noteIds),
          this.db.folders.toArray(),
        ]);
        const notes: NoteSnapshot[] = rawNotes
          .filter((n): n is NoteRecord => n !== undefined)
          .map(toNoteSnapshot);
        const folders: FolderWireRecord[] = allFolders.map(toFolderWireRecord);
        this.trackSentFolders(allFolders);

        this.sendWireMessage({
          type: 'SYNC_PAYLOAD',
          deviceId: this.deviceId,
          deviceName: this.deviceName,
          folders,
          notes,
        });
        break;
      }

      case 'SYNC_PAYLOAD': {
        this.log(
          'webrtc',
          'SYNC',
          `Nhận SYNC_PAYLOAD (${msg.notes.length} ghi chú, ${msg.folders.length} thư mục).`
        );
        const mergeRes = await mergeIncomingRecords(this.db, {
          remoteDeviceName: msg.deviceName,
          folders: msg.folders,
          notes: msg.notes,
        });

        if (
          Object.keys(mergeRes.syncedHashes).length > 0 ||
          Object.keys(mergeRes.syncedFolderVersions).length > 0
        ) {
          this.sendWireMessage({
            type: 'SYNC_ACK',
            syncedNoteHashes: mergeRes.syncedHashes,
            syncedFolderVersions: mergeRes.syncedFolderVersions,
          });
        }

        this.onDataSynced?.({
          appliedNoteIds: mergeRes.appliedNoteIds,
          appliedFolderIds: mergeRes.appliedFolderIds,
          newConflictIds: mergeRes.newConflictIds,
          bytesTransferred: bytesReceived,
        });
        break;
      }

      case 'SYNC_ACK': {
        const entries = Object.entries(msg.syncedNoteHashes);
        const folderAckEntries: Array<[string, number]> =
          msg.syncedFolderVersions
            ? Object.entries(msg.syncedFolderVersions)
            : Array.from(this.sentFolderVersions.entries());

        this.log(
          'webrtc',
          'SYNC',
          `Nhận SYNC_ACK cho ${entries.length} ghi chú${folderAckEntries.length > 0 ? `, ${folderAckEntries.length} thư mục` : ''}.`
        );

        const ackedNoteIds: string[] = [];
        const ackedFolderIds: string[] = [];

        await this.db.transaction(
          'rw',
          [this.db.notes, this.db.folders],
          async () => {
            for (const [noteId, ackedHash] of entries) {
              const local = await this.db.notes.get(noteId);
              if (
                local &&
                local.contentHash === ackedHash &&
                local.syncStatus !== 'conflict' &&
                (local.syncStatus !== 'synced' || local.baseHash !== ackedHash)
              ) {
                await this.db.notes.update(noteId, {
                  baseHash: ackedHash,
                  syncStatus: 'synced',
                });
                ackedNoteIds.push(noteId);
              }
            }

            for (const [folderId, ackedUpdatedAt] of folderAckEntries) {
              const trackedSentAt = this.sentFolderVersions.get(folderId);
              if (
                msg.syncedFolderVersions &&
                trackedSentAt !== undefined &&
                trackedSentAt !== ackedUpdatedAt
              ) {
                continue;
              }

              const localFolder = await this.db.folders.get(folderId);
              if (
                localFolder &&
                localFolder.syncStatus === 'pending' &&
                localFolder.updatedAt === ackedUpdatedAt
              ) {
                await this.db.folders.update(folderId, {
                  syncStatus: 'synced',
                });
                ackedFolderIds.push(folderId);
              }
            }
          }
        );

        for (const [folderId, ackedUpdatedAt] of folderAckEntries) {
          if (this.sentFolderVersions.get(folderId) === ackedUpdatedAt) {
            this.sentFolderVersions.delete(folderId);
          }
        }

        this.onDataSynced?.({
          appliedNoteIds: ackedNoteIds,
          appliedFolderIds: ackedFolderIds,
          newConflictIds: [],
          bytesTransferred: bytesReceived,
        });
        break;
      }
    }
  }

  private trackSentFolders(folders: { id: string; updatedAt: number; syncStatus: string }[]): void {
    for (const folder of folders) {
      if (folder.syncStatus === 'pending') {
        this.sentFolderVersions.set(folder.id, folder.updatedAt);
      }
    }
  }

  sendWireMessage(msg: SyncWireMessage): boolean {
    if (!this.dc || this.dc.readyState !== 'open' || this.destroyed) {
      return false;
    }
    const frames = encodeMessageChunks(msg, CHUNK_SIZE_BYTES);
    let totalBytes = 0;
    for (const frame of frames) {
      const serialized = JSON.stringify(frame);
      totalBytes += textEncoder.encode(serialized).length;
      this.dc.send(serialized);
    }
    this.log(
      'webrtc',
      'TRANSFER',
      `Đã gửi ${msg.type} (${frames.length} mảnh, ${(totalBytes / 1024).toFixed(1)} KB).`
    );
    return true;
  }

  async sendManifest(): Promise<boolean> {
    if (
      !this.dc ||
      this.dc.readyState !== 'open' ||
      this.destroyed ||
      !this.isSyncAuthorized()
    ) {
      return false;
    }
    const [folders, notes] = await Promise.all([
      this.db.folders.toArray(),
      this.db.notes.toArray(),
    ]);
    this.trackSentFolders(folders);

    return this.sendWireMessage({
      type: 'SYNC_MANIFEST',
      deviceId: this.deviceId,
      deviceName: this.deviceName,
      folders: folders.map(toFolderWireRecord),
      notes: notes.map(toNoteSummary),
    });
  }

  async sendPendingChanges(): Promise<boolean> {
    if (
      !this.dc ||
      this.dc.readyState !== 'open' ||
      this.destroyed ||
      !this.isSyncAuthorized()
    ) {
      return false;
    }
    const [pendingFolders, pendingNotes] = await Promise.all([
      this.db.folders.where('syncStatus').equals('pending').toArray(),
      this.db.notes.where('syncStatus').equals('pending').toArray(),
    ]);
    if (pendingFolders.length === 0 && pendingNotes.length === 0) {
      return false;
    }
    this.trackSentFolders(pendingFolders);

    return this.sendWireMessage({
      type: 'SYNC_PAYLOAD',
      deviceId: this.deviceId,
      deviceName: this.deviceName,
      folders: pendingFolders.map(toFolderWireRecord),
      notes: pendingNotes.map(toNoteSnapshot),
    });
  }

  async notifyMailboxUpdate(): Promise<void> {
    if (this.destroyed) {
      return;
    }
    await this.transport.sendSignal({
      type: 'mailbox-notify',
      fromDeviceId: this.deviceId,
      sentAt: Date.now(),
    });
  }

  private closePeerConnection(): void {
    this.pendingIceCandidates = [];
    this.sentFolderVersions.clear();
    this.resetApprovalState();

    const dc = this.dc;
    this.dc = null;
    if (dc) {
      dc.onopen = null;
      dc.onclose = null;
      dc.onerror = null;
      dc.onmessage = null;
      try {
        dc.close();
      } catch {
        // Ignore close errors
      }
    }

    const pc = this.pc;
    this.pc = null;
    if (pc) {
      pc.onicecandidate = null;
      pc.oniceconnectionstatechange = null;
      pc.onconnectionstatechange = null;
      pc.ondatachannel = null;
      try {
        pc.close();
      } catch {
        // Ignore close errors
      }
    }
  }

  async destroy(): Promise<void> {
    if (this.destroyed) {
      return;
    }
    this.destroyed = true;
    this.activePeer = null;
    this._isOfferer = false;
    this.closePeerConnection();
    this._channelState = 'idle';
    await this.transport.destroy();
  }
}
