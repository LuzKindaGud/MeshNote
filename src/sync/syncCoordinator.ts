import type { SupabaseClient } from '@supabase/supabase-js';
import { deriveAesKey, deriveRoomHash } from '../crypto/e2ee';
import { isValidPairingCode, normalizePairingCode } from '../crypto/pairingCode';
import {
  MeshNoteDB,
  db as defaultDb,
  getOrInitDeviceInfo,
  getPairing,
  setPairing,
} from '../db/database';
import type { PairingMeta, ProtocolLogEntry } from '../types/index';
import {
  MailboxClient,
  type MailboxSupabaseLike,
  type SyncLogFn,
} from './mailboxClient';
import { getSupabaseClient } from './supabaseClient';
import {
  SupabaseSignalingTransport,
  WebRTCManager,
  type PeerPresenceInfo,
  type SignalingTransport,
  type WebRTCChannelState,
} from './webrtcManager';

export type ConnectionMode =
  | 'local'
  | 'waiting'
  | 'p2p'
  | 'mailbox'
  | 'offline';

export interface SyncCoordinatorState {
  mode: ConnectionMode;
  pairing: PairingMeta | null;
  peerOnline: boolean;
  peerName: string | null;
  conflictCount: number;
  logs: ProtocolLogEntry[];
  lastSyncAt: number | null;
  isSyncing: boolean;
  syncRevision: number;
}

export interface SyncCoordinatorMailboxLike {
  pushPending: MailboxClient['pushPending'];
  pullAndDelete: () => Promise<{
    processedRows: number;
    skippedCorruptRows: number;
    appliedNoteIds: string[];
    appliedFolderIds?: string[];
    newConflictIds: string[];
  }>;
}

export interface SyncCoordinatorOptions {
  db?: MeshNoteDB;
  supabase?: SupabaseClient | MailboxSupabaseLike | null;
  transportFactory?: (params: {
    supabase: SupabaseClient | MailboxSupabaseLike;
    roomHash: string;
    localPresence: PeerPresenceInfo;
    aesKey?: CryptoKey;
    onWarn?: (message: string) => void;
  }) => SignalingTransport;
  mailboxFactory?: (deps: {
    supabase: SupabaseClient | MailboxSupabaseLike;
    db: MeshNoteDB;
    deviceId: string;
    deviceName: string;
    roomHash: string;
    aesKey: CryptoKey;
    log: SyncLogFn;
    isStale?: () => boolean;
  }) => SyncCoordinatorMailboxLike;
  peerConnectionFactory?: (config: RTCConfiguration) => RTCPeerConnection;
  isOnline?: () => boolean;
  natFallbackTimeoutMs?: number;
  p2pDebounceMs?: number;
  mailboxDebounceMs?: number;
}

const DEFAULT_NAT_FALLBACK_TIMEOUT_MS = 8_000;
const DEFAULT_P2P_DEBOUNCE_MS = 800;
const DEFAULT_MAILBOX_DEBOUNCE_MS = 1_500;
const MAX_LOG_ENTRIES = 200;

function formatPairingCode(normalized: string): string {
  return `${normalized.slice(0, 5)}-${normalized.slice(5)}`;
}

/**
 * Orchestrates local-first IndexedDB persistence, WebRTC P2P DataChannel sync,
 * 8-second NAT fallback to E2EE Supabase Mailbox, and live protocol logs.
 */
export class SyncCoordinator {
  private readonly db: MeshNoteDB;
  private readonly supabase: SupabaseClient | MailboxSupabaseLike | null;
  private readonly transportFactory: NonNullable<
    SyncCoordinatorOptions['transportFactory']
  >;
  private readonly mailboxFactory: NonNullable<
    SyncCoordinatorOptions['mailboxFactory']
  >;
  private readonly peerConnectionFactory?: (
    config: RTCConfiguration
  ) => RTCPeerConnection;
  private readonly isOnlineFn: () => boolean;
  private readonly natFallbackTimeoutMs: number;
  private readonly p2pDebounceMs: number;
  private readonly mailboxDebounceMs: number;

  private listeners = new Set<(state: SyncCoordinatorState) => void>();
  private state: SyncCoordinatorState = {
    mode: 'local',
    pairing: null,
    peerOnline: false,
    peerName: null,
    conflictCount: 0,
    logs: [],
    lastSyncAt: null,
    isSyncing: false,
    syncRevision: 0,
  };

  private deviceId = '';
  private deviceName = '';
  private webrtcManager: WebRTCManager | null = null;
  private mailboxClient: SyncCoordinatorMailboxLike | null = null;
  private cachedAesKey: { pairingCode: string; key: CryptoKey } | null = null;
  private channelState: WebRTCChannelState = 'idle';
  private mailboxFallbackActive = false;

  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private natFallbackTimer: ReturnType<typeof setTimeout> | null = null;
  private windowListenersAttached = false;
  private started = false;
  private activeActivationCount = 0;
  private stopPromise: Promise<void> | null = null;
  private runId = 0;

  constructor(options: SyncCoordinatorOptions = {}) {
    this.db = options.db ?? defaultDb;
    this.supabase =
      options.supabase !== undefined ? options.supabase : getSupabaseClient();
    this.transportFactory =
      options.transportFactory ??
      ((params) => new SupabaseSignalingTransport(params));
    this.mailboxFactory =
      options.mailboxFactory ?? ((deps) => new MailboxClient(deps));
    this.peerConnectionFactory = options.peerConnectionFactory;
    this.isOnlineFn =
      options.isOnline ??
      (() =>
        typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean'
          ? navigator.onLine
          : true);
    this.natFallbackTimeoutMs =
      options.natFallbackTimeoutMs ?? DEFAULT_NAT_FALLBACK_TIMEOUT_MS;
    this.p2pDebounceMs = options.p2pDebounceMs ?? DEFAULT_P2P_DEBOUNCE_MS;
    this.mailboxDebounceMs =
      options.mailboxDebounceMs ?? DEFAULT_MAILBOX_DEBOUNCE_MS;
  }

  get isOfferer(): boolean {
    return this.webrtcManager?.isOfferer ?? false;
  }

  getState(): SyncCoordinatorState {
    return {
      ...this.state,
      logs: [...this.state.logs],
    };
  }

  subscribe(listener: (state: SyncCoordinatorState) => void): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitState(): void {
    const snapshot = this.getState();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }

  private updateState(patch: Partial<SyncCoordinatorState>): void {
    this.state = {
      ...this.state,
      ...patch,
    };
    this.emitState();
  }

  private appendLog = (
    level: ProtocolLogEntry['level'],
    tag: string,
    message: string
  ): void => {
    const entry: ProtocolLogEntry = {
      id: crypto.randomUUID(),
      timestamp: Date.now(),
      level,
      tag,
      message,
    };
    const nextLogs = [...this.state.logs, entry].slice(-MAX_LOG_ENTRIES);
    this.state = {
      ...this.state,
      logs: nextLogs,
    };
    this.emitState();
  };

  private computeMode(pairing: PairingMeta | null = this.state.pairing): ConnectionMode {
    if (!pairing || !this.supabase) {
      return 'local';
    }
    if (!this.isOnlineFn()) {
      return 'offline';
    }
    if (this.channelState === 'open') {
      return 'p2p';
    }
    if (this.mailboxFallbackActive) {
      return 'mailbox';
    }
    return 'waiting';
  }

  private syncMode(): void {
    const nextMode = this.computeMode();
    if (nextMode !== this.state.mode) {
      this.updateState({ mode: nextMode });
    }
  }

  private clearDebounceTimer(): void {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
  }

  private clearNatFallbackTimer(): void {
    if (this.natFallbackTimer !== null) {
      clearTimeout(this.natFallbackTimer);
      this.natFallbackTimer = null;
    }
  }

  private clearAllTimers(): void {
    this.clearDebounceTimer();
    this.clearNatFallbackTimer();
  }

  private handleOnline = (): void => {
    if (!this.started) {
      return;
    }
    this.appendLog('info', 'NETWORK', 'Thiết bị đã có kết nối mạng trở lại.');
    this.syncMode();

    if (this.state.pairing && this.supabase) {
      if (!this.webrtcManager) {
        if (this.activeActivationCount === 0) {
          const currentRunId = this.runId;
          void this.activatePairingSession(this.state.pairing, currentRunId).then(
            () => {
              if (
                this.started &&
                currentRunId === this.runId &&
                !this.state.peerOnline
              ) {
                this.scheduleMailboxDebounce();
              }
            }
          );
        }
      } else {
        void this.pullFromMailbox();
        if (!this.state.peerOnline) {
          this.scheduleMailboxDebounce();
        } else if (
          this.channelState !== 'open' &&
          this.natFallbackTimer === null
        ) {
          this.startNatFallbackTimer(this.runId);
        }
      }
    }
  };

  private handleOffline = (): void => {
    if (!this.started) {
      return;
    }
    this.clearNatFallbackTimer();
    this.appendLog('warn', 'NETWORK', 'Mất kết nối mạng — chuyển chế độ Offline.');
    this.syncMode();
  };

  private attachWindowListeners(): void {
    if (this.windowListenersAttached || typeof window === 'undefined') {
      return;
    }
    window.addEventListener('online', this.handleOnline);
    window.addEventListener('offline', this.handleOffline);
    this.windowListenersAttached = true;
  }

  private detachWindowListeners(): void {
    if (!this.windowListenersAttached || typeof window === 'undefined') {
      return;
    }
    window.removeEventListener('online', this.handleOnline);
    window.removeEventListener('offline', this.handleOffline);
    this.windowListenersAttached = false;
  }

  private startNatFallbackTimer(expectedRunId: number): void {
    this.clearNatFallbackTimer();
    if (!this.state.pairing || !this.supabase || !this.isOnlineFn()) {
      return;
    }

    this.natFallbackTimer = setTimeout(() => {
      this.natFallbackTimer = null;
      if (
        !this.started ||
        expectedRunId !== this.runId ||
        this.channelState === 'open' ||
        !this.state.pairing
      ) {
        return;
      }

      this.mailboxFallbackActive = true;
      this.appendLog(
        'warn',
        'FALLBACK',
        '[FALLBACK] Quá 8 giây chưa thiết lập được WebRTC DataChannel (NAT/Firewall) — chuyển sang Hộp thư E2EE.'
      );
      this.updateState({ mode: this.computeMode() });
      void this.pushToMailboxAndNotify();
    }, this.natFallbackTimeoutMs);
  }

  private scheduleMailboxDebounce(): void {
    this.clearDebounceTimer();
    const expectedRunId = this.runId;
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      if (!this.started || expectedRunId !== this.runId) {
        return;
      }
      void this.pushToMailboxAndNotify();
    }, this.mailboxDebounceMs);
  }

  private async pullFromMailbox(options?: {
    throwOnError?: boolean;
  }): Promise<void> {
    if (!this.mailboxClient || !this.isOnlineFn()) {
      return;
    }
    const expectedRunId = this.runId;
    try {
      const res = await this.mailboxClient.pullAndDelete();
      if (!this.started || expectedRunId !== this.runId) {
        return;
      }
      const conflictCount = await this.db.conflicts.count();
      if (!this.started || expectedRunId !== this.runId) {
        return;
      }
      const hasDbMutation =
        res.appliedNoteIds.length > 0 ||
        (res.appliedFolderIds?.length ?? 0) > 0 ||
        res.newConflictIds.length > 0;
      if (
        res.processedRows > 0 ||
        hasDbMutation ||
        conflictCount !== this.state.conflictCount
      ) {
        this.updateState({
          conflictCount,
          syncRevision: hasDbMutation
            ? this.state.syncRevision + 1
            : this.state.syncRevision,
          lastSyncAt:
            res.processedRows > 0 ? Date.now() : this.state.lastSyncAt,
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.appendLog('warn', 'MAILBOX', `Kéo hộp thư E2EE thất bại: ${msg}`);
      if (options?.throwOnError) {
        throw err;
      }
    }
  }

  private async pushToMailboxAndNotify(options?: {
    throwOnError?: boolean;
  }): Promise<void> {
    if (!this.mailboxClient || !this.isOnlineFn()) {
      return;
    }
    const expectedRunId = this.runId;
    try {
      const res = await this.mailboxClient.pushPending();
      if (!this.started || expectedRunId !== this.runId) {
        return;
      }
      if (res.rowCount > 0) {
        this.mailboxFallbackActive = true;
      }
      this.updateState({
        mode: this.computeMode(),
        syncRevision:
          res.rowCount > 0
            ? this.state.syncRevision + 1
            : this.state.syncRevision,
        lastSyncAt: res.rowCount > 0 ? Date.now() : this.state.lastSyncAt,
      });

      if (res.rowCount > 0 && this.webrtcManager) {
        await this.webrtcManager.notifyMailboxUpdate().catch(() => undefined);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.appendLog('error', 'MAILBOX', `Đẩy hộp thư E2EE thất bại: ${msg}`);
      if (options?.throwOnError) {
        throw err;
      }
    }
  }

  private async teardownSession(): Promise<void> {
    this.clearAllTimers();
    this.mailboxClient = null;
    this.channelState = 'idle';
    this.mailboxFallbackActive = false;

    const manager = this.webrtcManager;
    this.webrtcManager = null;
    if (manager) {
      await manager.destroy();
    }
  }

  private async activatePairingSession(
    pairing: PairingMeta,
    expectedRunId: number
  ): Promise<void> {
    this.activeActivationCount += 1;
    try {
      await this.teardownSession();
      if (!this.started || expectedRunId !== this.runId || !this.supabase) {
        return;
      }

      const aesKey =
        this.cachedAesKey?.pairingCode === pairing.pairingCode
          ? this.cachedAesKey.key
          : await deriveAesKey(pairing.pairingCode);
      if (!this.started || expectedRunId !== this.runId) {
        return;
      }
      this.cachedAesKey = { pairingCode: pairing.pairingCode, key: aesKey };

      this.mailboxClient = this.mailboxFactory({
        supabase: this.supabase,
        db: this.db,
        deviceId: this.deviceId,
        deviceName: this.deviceName,
        roomHash: pairing.roomHash,
        aesKey,
        log: this.appendLog,
        isStale: () => !this.started || expectedRunId !== this.runId,
      });

      if (!this.isOnlineFn()) {
        this.syncMode();
        return;
      }

      const transport = this.transportFactory({
        supabase: this.supabase,
        roomHash: pairing.roomHash,
        localPresence: {
          deviceId: this.deviceId,
          deviceName: this.deviceName,
          joinedAt: Date.now(),
        },
        aesKey,
        onWarn: (message) => {
          if (!this.started || expectedRunId !== this.runId) {
            return;
          }
          this.appendLog('warn', 'E2EE-SIGNALING', message);
        },
      });
      this.appendLog(
        'info',
        'E2EE-SIGNALING',
        'Đã kích hoạt mã hóa đầu cuối AES-256-GCM cho tín hiệu WebRTC (SDP Offer/Answer & ICE Candidate).'
      );

      const manager = new WebRTCManager({
        db: this.db,
        deviceId: this.deviceId,
        deviceName: this.deviceName,
        transport,
        peerConnectionFactory: this.peerConnectionFactory,
        log: this.appendLog,
        onPeerPresenceChange: (peerOnline, peer) => {
          if (!this.started || expectedRunId !== this.runId) {
            return;
          }
          this.updateState({
            peerOnline,
            peerName: peer?.deviceName ?? null,
          });
          if (peerOnline) {
            this.clearDebounceTimer();
            this.mailboxFallbackActive = false;
            this.syncMode();
            if (
              this.channelState !== 'open' &&
              this.natFallbackTimer === null
            ) {
              this.startNatFallbackTimer(expectedRunId);
            }
          } else {
            this.clearNatFallbackTimer();
            this.mailboxFallbackActive = false;
            this.syncMode();
          }
        },
        onChannelStateChange: (nextChannelState) => {
          if (!this.started || expectedRunId !== this.runId) {
            return;
          }
          this.channelState = nextChannelState;
          if (nextChannelState === 'open') {
            this.clearNatFallbackTimer();
            this.mailboxFallbackActive = false;
          } else if (
            nextChannelState === 'closed' &&
            this.state.peerOnline &&
            !this.mailboxFallbackActive &&
            this.natFallbackTimer === null
          ) {
            this.startNatFallbackTimer(expectedRunId);
          }
          this.syncMode();
        },
        onDataSynced: ({
          appliedNoteIds,
          appliedFolderIds,
          newConflictIds,
        }) => {
          if (!this.started || expectedRunId !== this.runId) {
            return;
          }
          const hasMutation =
            appliedNoteIds.length > 0 ||
            appliedFolderIds.length > 0 ||
            newConflictIds.length > 0;
          void this.db.conflicts.count().then((conflictCount) => {
            if (!this.started || expectedRunId !== this.runId) {
              return;
            }
            this.updateState({
              conflictCount,
              syncRevision: hasMutation
                ? this.state.syncRevision + 1
                : this.state.syncRevision,
              lastSyncAt: hasMutation
                ? Date.now()
                : (this.state.lastSyncAt ?? Date.now()),
            });
          });
        },
        onMailboxNotify: () => {
          if (!this.started || expectedRunId !== this.runId) {
            return;
          }
          void this.pullFromMailbox();
        },
      });

      this.webrtcManager = manager;
      this.syncMode();

      await this.pullFromMailbox();
      if (!this.started || expectedRunId !== this.runId) {
        if (this.webrtcManager === manager) {
          this.webrtcManager = null;
        }
        await manager.destroy();
        return;
      }

      try {
        await manager.start();
        if (this.started && expectedRunId === this.runId) {
          this.appendLog(
            'info',
            'E2EE-SIGNALING',
            'Kênh Signaling E2EE (AES-256-GCM) đã sẵn sàng trao đổi SDP/ICE.'
          );
        }
      } catch (err) {
        if (this.webrtcManager === manager) {
          this.webrtcManager = null;
          this.channelState = 'idle';
          this.updateState({
            peerOnline: false,
            peerName: null,
            mode: this.computeMode(),
          });
        }
        await manager.destroy().catch(() => undefined);
        const msg = err instanceof Error ? err.message : String(err);
        this.appendLog(
          'warn',
          'SIGNALING',
          `Không thể kết nối Signaling Realtime, dùng Hộp thư E2EE dự phòng: ${msg}`
        );
        return;
      }

      if (!this.started || expectedRunId !== this.runId) {
        if (this.webrtcManager === manager) {
          this.webrtcManager = null;
        }
        await manager.destroy();
      }
    } finally {
      this.activeActivationCount = Math.max(0, this.activeActivationCount - 1);
    }
  }

  /**
   * Starts synchronization coordinator, restoring device identity and pairing state.
   */
  async start(): Promise<void> {
    if (this.stopPromise) {
      await this.stopPromise;
    }
    if (this.started) {
      await this.stop();
    }
    const currentRunId = ++this.runId;
    this.started = true;
    this.attachWindowListeners();

    const [deviceInfo, pairing, conflictCount] = await Promise.all([
      getOrInitDeviceInfo(this.db),
      getPairing(this.db),
      this.db.conflicts.count(),
    ]);

    if (!this.started || currentRunId !== this.runId) {
      return;
    }

    this.deviceId = deviceInfo.deviceId;
    this.deviceName = deviceInfo.deviceName;

    this.updateState({
      pairing,
      conflictCount,
      peerOnline: false,
      peerName: null,
      mode: this.computeMode(pairing),
    });

    if (!this.supabase) {
      this.appendLog(
        'info',
        'SYNC',
        'Chế độ cục bộ (chưa cấu hình Supabase) — dữ liệu chỉ lưu trên IndexedDB.'
      );
      return;
    }

    if (!pairing) {
      this.appendLog(
        'info',
        'SYNC',
        'Chế độ cục bộ (chưa ghép nối thiết bị).'
      );
      return;
    }

    await this.activatePairingSession(pairing, currentRunId);
  }

  /**
   * Stops timers, listeners, signaling channels, and WebRTC connections cleanly.
   */
  async stop(): Promise<void> {
    if (this.stopPromise) {
      return this.stopPromise;
    }
    this.runId += 1;
    this.started = false;
    this.detachWindowListeners();
    const pendingStop = (async () => {
      await this.teardownSession();
      this.updateState({
        peerOnline: false,
        peerName: null,
        isSyncing: false,
        mode: this.computeMode(this.state.pairing),
      });
    })();
    this.stopPromise = pendingStop;
    try {
      await pendingStop;
    } finally {
      if (this.stopPromise === pendingStop) {
        this.stopPromise = null;
      }
    }
  }

  /**
   * Alias for `stop()` clearing all active listeners for unmount cleanup.
   */
  async destroy(): Promise<void> {
    await this.stop();
    this.cachedAesKey = null;
    this.listeners.clear();
  }

  /**
   * Pairs this device with a 10-character pairing code, promotes local-only
   * records to pending, and connects WebRTC signaling + E2EE mailbox.
   */
  async pairWithCode(code: string): Promise<PairingMeta> {
    if (!isValidPairingCode(code)) {
      throw new Error('Mã ghép nối không hợp lệ (cần đúng 10 ký tự hợp lệ).');
    }

    const normalized = normalizePairingCode(code);
    const formatted = formatPairingCode(normalized);
    const roomHash = await deriveRoomHash(formatted);
    const pairing: PairingMeta = {
      pairingCode: formatted,
      roomHash,
      pairedAt: Date.now(),
      autoSync: true,
    };

    if (!this.deviceId) {
      const info = await getOrInitDeviceInfo(this.db);
      this.deviceId = info.deviceId;
      this.deviceName = info.deviceName;
    }

    const expectedRunId = ++this.runId;
    await this.teardownSession();
    if (expectedRunId !== this.runId) {
      return pairing;
    }

    const previousPairing = this.state.pairing ?? (await getPairing(this.db));
    const isSameActiveRoom = previousPairing?.roomHash === roomHash;

    await setPairing(pairing, this.db);

    // Promote local/previous-room records so they sync cleanly in the new room,
    // and clear mailbox watermarks so previously pushed records are re-uploaded.
    await this.db.transaction(
      'rw',
      [this.db.folders, this.db.notes],
      async () => {
        await this.db.folders.toCollection().modify((folder) => {
          if (!isSameActiveRoom) {
            folder.lastMailboxUpdatedAt = null;
            folder.syncStatus = 'pending';
          } else if (folder.syncStatus === 'local') {
            folder.syncStatus = 'pending';
          }
        });
        await this.db.notes.toCollection().modify((note) => {
          if (!isSameActiveRoom) {
            note.lastMailboxHash = null;
            if (note.syncStatus !== 'conflict') {
              note.syncStatus = 'pending';
            }
          } else if (note.syncStatus === 'local') {
            note.syncStatus = 'pending';
          }
        });
      }
    );

    if (expectedRunId !== this.runId) {
      return pairing;
    }

    this.appendLog(
      'info',
      'PAIRING',
      `Đã ghép nối phòng ${formatted} (roomHash=${roomHash.slice(0, 10)}…).`
    );

    const conflictCount = await this.db.conflicts.count();
    if (expectedRunId !== this.runId) {
      return pairing;
    }
    this.updateState({
      pairing,
      conflictCount,
      peerOnline: false,
      peerName: null,
      mode: this.computeMode(pairing),
    });

    if (this.started && this.supabase && expectedRunId === this.runId) {
      await this.activatePairingSession(pairing, expectedRunId);
    }

    return pairing;
  }

  /**
   * Disconnects from the current pairing room and restores local-only mode.
   */
  async unpair(): Promise<void> {
    const unpairRunId = ++this.runId;
    this.cachedAesKey = null;
    await this.teardownSession();
    if (unpairRunId !== this.runId) {
      return;
    }
    await setPairing(null, this.db);
    if (unpairRunId !== this.runId) {
      return;
    }

    await this.db.transaction(
      'rw',
      [this.db.folders, this.db.notes],
      async () => {
        await this.db.folders.toCollection().modify((folder) => {
          folder.lastMailboxUpdatedAt = null;
          if (folder.syncStatus === 'pending') {
            folder.syncStatus = 'local';
          }
        });
        await this.db.notes.toCollection().modify((note) => {
          note.lastMailboxHash = null;
          if (note.syncStatus === 'pending') {
            note.syncStatus = 'local';
          }
        });
      }
    );

    this.appendLog('info', 'PAIRING', 'Đã ngắt ghép nối thiết bị.');
    this.updateState({
      pairing: null,
      peerOnline: false,
      peerName: null,
      isSyncing: false,
      mode: 'local',
    });
  }

  /**
   * Schedules debounced synchronization after a local note or folder edit:
   * 800ms over an open WebRTC DataChannel, or 1500ms fallback to E2EE Mailbox.
   */
  notifyLocalChange(): void {
    if (!this.started || !this.state.pairing || !this.supabase) {
      return;
    }
    if (!this.isOnlineFn()) {
      this.syncMode();
      return;
    }

    const expectedRunId = this.runId;

    if (this.channelState === 'open' && this.webrtcManager) {
      this.clearDebounceTimer();
      this.debounceTimer = setTimeout(() => {
        this.debounceTimer = null;
        if (!this.started || expectedRunId !== this.runId) {
          return;
        }
        void this.webrtcManager
          ?.sendPendingChanges()
          .then((sent) => {
            if (!this.started || expectedRunId !== this.runId) {
              return;
            }
            if (sent) {
              this.updateState({ lastSyncAt: Date.now() });
            } else if (this.channelState !== 'open') {
              this.scheduleMailboxDebounce();
            }
          })
          .catch((err) => {
            if (!this.started || expectedRunId !== this.runId) {
              return;
            }
            const msg = err instanceof Error ? err.message : String(err);
            this.appendLog(
              'warn',
              'WEBRTC',
              `Gửi thay đổi qua WebRTC DataChannel thất bại: ${msg}`
            );
            if (this.channelState !== 'open') {
              this.scheduleMailboxDebounce();
            }
          });
      }, this.p2pDebounceMs);
      return;
    }

    if (!this.state.peerOnline || this.mailboxFallbackActive) {
      this.scheduleMailboxDebounce();
      return;
    }

    // Peer is present and WebRTC is still negotiating within the 8s window
    if (this.natFallbackTimer === null) {
      this.startNatFallbackTimer(expectedRunId);
    }
  }

  /**
   * Immediately refreshes conflictCount from IndexedDB (e.g. after resolving conflicts).
   */
  async refreshConflictCount(): Promise<void> {
    const conflictCount = await this.db.conflicts.count();
    this.updateState({ conflictCount });
  }

  /**
   * Triggers an immediate two-way synchronization pass across P2P or E2EE Mailbox.
   */
  async syncNow(): Promise<void> {
    if (!this.state.pairing || !this.supabase) {
      return;
    }
    if (!this.isOnlineFn()) {
      this.syncMode();
      this.appendLog('warn', 'SYNC', 'Không thể đồng bộ khi đang offline.');
      return;
    }

    const expectedRunId = this.runId;
    this.updateState({ isSyncing: true });
    try {
      if (this.channelState === 'open' && this.webrtcManager) {
        await this.webrtcManager.sendManifest();
        await this.pullFromMailbox({ throwOnError: true });
      } else {
        await this.pullFromMailbox({ throwOnError: true });
        await this.pushToMailboxAndNotify({ throwOnError: true });
      }
      if (expectedRunId !== this.runId) {
        return;
      }
      const conflictCount = await this.db.conflicts.count();
      if (expectedRunId !== this.runId) {
        return;
      }
      this.updateState({
        conflictCount,
        lastSyncAt: Date.now(),
        mode: this.computeMode(),
      });
    } finally {
      this.updateState({ isSyncing: false });
    }
  }
}
