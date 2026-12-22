import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MeshNoteDB,
  createFolder,
  createNote,
  getOrInitDeviceInfo,
  setPairing,
} from '../../db/database';
import { deriveAesKey, deriveRoomHash } from '../../crypto/e2ee';
import { getSupabaseClient } from '../supabaseClient';
import {
  SyncCoordinator,
  type SyncCoordinatorState,
} from '../syncCoordinator';
import {
  SupabaseSignalingTransport,
  WebRTCManager,
  buildIceServers,
  isLexicographicalOfferer,
  type PeerPresenceInfo,
  type SignalingBroadcastEvent,
  type SignalingHandlers,
  type SignalingTransport,
} from '../webrtcManager';
import { MailboxClient, type MailboxSupabaseLike } from '../mailboxClient';

class FakeDataChannel {
  label: string;
  ordered: boolean;
  readyState: RTCDataChannelState = 'connecting';
  onopen: ((ev: Event) => void) | null = null;
  onclose: ((ev: Event) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  sentMessages: string[] = [];
  peerChannel: FakeDataChannel | null = null;

  constructor(label: string, ordered = true) {
    this.label = label;
    this.ordered = ordered;
  }

  send(data: string) {
    this.sentMessages.push(data);
    if (this.peerChannel && this.peerChannel.readyState === 'open') {
      queueMicrotask(() => {
        this.peerChannel?.onmessage?.({ data } as MessageEvent);
      });
    }
  }

  openPair(other: FakeDataChannel) {
    this.peerChannel = other;
    other.peerChannel = this;
    this.readyState = 'open';
    other.readyState = 'open';
    this.onopen?.(new Event('open'));
    other.onopen?.(new Event('open'));
  }

  close() {
    this.readyState = 'closed';
    this.onclose?.(new Event('close'));
  }
}

class FakeRTCPeerConnection {
  localDescription: RTCSessionDescriptionInit | null = null;
  remoteDescription: RTCSessionDescriptionInit | null = null;
  iceConnectionState: RTCIceConnectionState = 'new';
  connectionState: RTCPeerConnectionState = 'new';
  onicecandidate: ((ev: RTCPeerConnectionIceEvent) => void) | null = null;
  ondatachannel: ((ev: RTCDataChannelEvent) => void) | null = null;
  oniceconnectionstatechange: ((ev: Event) => void) | null = null;
  onconnectionstatechange: ((ev: Event) => void) | null = null;
  createdChannels: FakeDataChannel[] = [];
  addedIceCandidates: RTCIceCandidateInit[] = [];
  closed = false;

  createDataChannel(label: string, options?: RTCDataChannelInit) {
    const dc = new FakeDataChannel(label, options?.ordered ?? true);
    this.createdChannels.push(dc);
    return dc as unknown as RTCDataChannel;
  }

  async createOffer(): Promise<RTCSessionDescriptionInit> {
    return { type: 'offer', sdp: 'fake-sdp-offer' };
  }

  async createAnswer(): Promise<RTCSessionDescriptionInit> {
    return { type: 'answer', sdp: 'fake-sdp-answer' };
  }

  async setLocalDescription(desc: RTCSessionDescriptionInit): Promise<void> {
    this.localDescription = desc;
  }

  async setRemoteDescription(desc: RTCSessionDescriptionInit): Promise<void> {
    this.remoteDescription = desc;
  }

  async addIceCandidate(candidate: RTCIceCandidateInit): Promise<void> {
    this.addedIceCandidates.push(candidate);
  }

  close(): void {
    this.closed = true;
    this.connectionState = 'closed';
  }
}

class InMemorySignalingBus {
  private peers = new Map<
    string,
    { presence: PeerPresenceInfo; handlers: SignalingHandlers }
  >();

  createTransport(localPresence: PeerPresenceInfo): SignalingTransport {
    let connected = false;
    return {
      connect: async (handlers: SignalingHandlers) => {
        connected = true;
        this.peers.set(localPresence.deviceId, {
          presence: localPresence,
          handlers,
        });
        handlers.onStatus?.('SUBSCRIBED');
        this.broadcastPeers();
      },
      sendSignal: async (event: SignalingBroadcastEvent) => {
        if (!connected) return;
        for (const [deviceId, entry] of this.peers.entries()) {
          if (deviceId !== localPresence.deviceId) {
            entry.handlers.onSignal?.(event);
          }
        }
      },
      destroy: async () => {
        connected = false;
        this.peers.delete(localPresence.deviceId);
        this.broadcastPeers();
      },
    };
  }

  private broadcastPeers() {
    for (const [deviceId, entry] of this.peers.entries()) {
      const remotes = Array.from(this.peers.values())
        .filter((p) => p.presence.deviceId !== deviceId)
        .map((p) => p.presence);
      entry.handlers.onPeersChanged?.(remotes);
    }
  }
}

function createFakeSupabaseClient(): MailboxSupabaseLike {
  return {
    rpc: async () => ({ data: [], error: null }),
  };
}

const createdDbs: MeshNoteDB[] = [];

function createTestDb(): MeshNoteDB {
  const testDb = new MeshNoteDB(`test-coord-${crypto.randomUUID()}`);
  createdDbs.push(testDb);
  return testDb;
}

afterEach(async () => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  while (createdDbs.length > 0) {
    const testDb = createdDbs.pop();
    if (testDb) {
      await testDb.delete();
    }
  }
});

describe('WebRTCManager & SyncCoordinator', () => {
  it('runs_in_local_mode_without_supabase_config', async () => {
    const db = createTestDb();
    const coordinator = new SyncCoordinator({
      db,
      supabase: null,
    });

    const observedStates: SyncCoordinatorState[] = [];
    const unsubscribe = coordinator.subscribe((state) => {
      observedStates.push(state);
    });

    await coordinator.start();
    const state = coordinator.getState();
    expect(state.mode).toBe('local');
    expect(state.pairing).toBeNull();
    expect(state.peerOnline).toBe(false);

    // Calling local-change and syncNow without Supabase should be safe no-ops
    coordinator.notifyLocalChange();
    await coordinator.syncNow();
    expect(coordinator.getState().mode).toBe('local');
    expect(observedStates.length).toBeGreaterThanOrEqual(1);

    unsubscribe();
    await coordinator.destroy();
  });

  it('enforces_lexicographical_offerer_glare_rule', async () => {
    expect(isLexicographicalOfferer('device-001', 'device-002')).toBe(true);
    expect(isLexicographicalOfferer('device-002', 'device-001')).toBe(false);
    expect(isLexicographicalOfferer('device-001', 'device-001')).toBe(false);

    const dbA = createTestDb();
    const dbB = createTestDb();
    const bus = new InMemorySignalingBus();
    const pcsA: FakeRTCPeerConnection[] = [];
    const pcsB: FakeRTCPeerConnection[] = [];

    const transportA = bus.createTransport({
      deviceId: '0000-device-a',
      deviceName: 'Device A',
      joinedAt: 1000,
    });
    const transportB = bus.createTransport({
      deviceId: 'ffff-device-b',
      deviceName: 'Device B',
      joinedAt: 1001,
    });

    const managerA = new WebRTCManager({
      db: dbA,
      deviceId: '0000-device-a',
      deviceName: 'Device A',
      transport: transportA,
      peerConnectionFactory: () => {
        const pc = new FakeRTCPeerConnection();
        pcsA.push(pc);
        return pc as unknown as RTCPeerConnection;
      },
      log: () => {},
    });

    const managerB = new WebRTCManager({
      db: dbB,
      deviceId: 'ffff-device-b',
      deviceName: 'Device B',
      transport: transportB,
      peerConnectionFactory: () => {
        const pc = new FakeRTCPeerConnection();
        pcsB.push(pc);
        return pc as unknown as RTCPeerConnection;
      },
      log: () => {},
    });

    await managerA.start();
    await managerB.start();
    // Flush microtasks for async createOffer/createAnswer exchange
    await new Promise((r) => setTimeout(r, 20));

    expect(managerA.isOfferer).toBe(true);
    expect(managerB.isOfferer).toBe(false);

    // Only Offerer (A) creates the DataChannel "meshnote-sync" { ordered: true }
    expect(pcsA).toHaveLength(1);
    expect(pcsA[0].createdChannels).toHaveLength(1);
    expect(pcsA[0].createdChannels[0].label).toBe('meshnote-sync');
    expect(pcsA[0].createdChannels[0].ordered).toBe(true);
    expect(pcsA[0].localDescription?.type).toBe('offer');
    expect(pcsA[0].remoteDescription?.type).toBe('answer');

    expect(pcsB).toHaveLength(1);
    expect(pcsB[0].createdChannels).toHaveLength(0);
    expect(pcsB[0].remoteDescription?.type).toBe('offer');
    expect(pcsB[0].localDescription?.type).toBe('answer');

    await managerA.destroy();
    await managerB.destroy();
  });

  it('falls_back_to_e2ee_mailbox_after_8s_nat_timeout', async () => {
    const db = createTestDb();
    await db.meta.put({ key: 'deviceId', value: '0000-local-device' });
    await db.meta.put({ key: 'deviceName', value: 'Laptop NAT' });

    const pairingCode = '23456-789AB';
    const roomHash = await deriveRoomHash(pairingCode);
    await setPairing(
      {
        pairingCode,
        roomHash,
        pairedAt: Date.now(),
        autoSync: true,
        mailboxEnabled: true,
      },
      db
    );
    await createNote({ title: 'NAT Blocked Note', content: 'Pending note' }, db);

    let capturedHandlers: SignalingHandlers | null = null;
    const sentSignals: SignalingBroadcastEvent[] = [];
    const mockPushPending = vi.fn(async () => ({
      pushedNotes: 1,
      pushedFolders: 0,
      rowCount: 1,
    }));
    const mockPullAndDelete = vi.fn(async () => ({
      processedRows: 0,
      skippedCorruptRows: 0,
      appliedNoteIds: [],
      newConflictIds: [],
    }));

    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    });

    const coordinator = new SyncCoordinator({
      db,
      supabase: createFakeSupabaseClient(),
      transportFactory: () => ({
        connect: async (handlers) => {
          capturedHandlers = handlers;
          handlers.onStatus?.('SUBSCRIBED');
        },
        sendSignal: async (event) => {
          sentSignals.push(event);
        },
        destroy: async () => {},
      }),
      mailboxFactory: () => ({
        pushPending: mockPushPending,
        pullAndDelete: mockPullAndDelete,
      }),
      peerConnectionFactory: () => {
        // Stays connecting forever (simulates Symmetric NAT blocking WebRTC)
        return new FakeRTCPeerConnection() as unknown as RTCPeerConnection;
      },
      isOnline: () => true,
    });

    await coordinator.start();
    expect(coordinator.getState().mode).toBe('waiting');

    // Peer joins Presence, WebRTC does not reach open
    capturedHandlers!.onPeersChanged?.([
      {
        deviceId: 'ffff-remote-device',
        deviceName: 'Phone 4G',
        joinedAt: Date.now(),
      },
    ]);
    await vi.advanceTimersByTimeAsync(100);
    expect(coordinator.getState().peerOnline).toBe(true);
    expect(coordinator.getState().peerName).toBe('Phone 4G');
    expect(mockPushPending).not.toHaveBeenCalled();

    // Advance to 7,999ms (total 8,099ms from start, 7,999ms from peer join? wait: 7,899ms)
    await vi.advanceTimersByTimeAsync(7_800);
    expect(mockPushPending).not.toHaveBeenCalled();

    // Cross the 8,000ms NAT fallback threshold
    await vi.advanceTimersByTimeAsync(200);

    expect(mockPushPending).toHaveBeenCalledTimes(1);
    expect(coordinator.getState().mode).toBe('mailbox');
    expect(
      coordinator
        .getState()
        .logs.some(
          (entry) =>
            entry.tag === 'FALLBACK' || entry.message.includes('[FALLBACK]')
        )
    ).toBe(true);
    expect(sentSignals.some((s) => s.type === 'mailbox-notify')).toBe(true);

    await coordinator.destroy();
  });

  it('syncs_notes_over_open_datachannel_including_large_utf8_and_cleans_up_on_stop', async () => {
    const dbA = createTestDb();
    const dbB = createTestDb();
    await dbA.meta.put({ key: 'deviceId', value: '0000-peer-a' });
    await dbA.meta.put({ key: 'deviceName', value: 'Laptop A' });
    await dbB.meta.put({ key: 'deviceId', value: 'ffff-peer-b' });
    await dbB.meta.put({ key: 'deviceName', value: 'Desktop B' });

    const pairingCode = '23456-789AD';
    const roomHash = await deriveRoomHash(pairingCode);
    await setPairing({ pairingCode, roomHash, pairedAt: 1000, autoSync: true }, dbA);
    await setPairing({ pairingCode, roomHash, pairedAt: 1000, autoSync: true }, dbB);

    const largeContent = 'Đồng bộ WebRTC tiếng Việt có dấu 🚀 '.repeat(900);
    const localNote = await createNote(
      { title: 'Ghi chú lớn P2P', content: largeContent, tags: ['webrtc'] },
      dbA
    );

    const bus = new InMemorySignalingBus();
    const pcsA: FakeRTCPeerConnection[] = [];
    const pcsB: FakeRTCPeerConnection[] = [];

    const infoA = await getOrInitDeviceInfo(dbA);
    const infoB = await getOrInitDeviceInfo(dbB);

    const managerA = new WebRTCManager({
      db: dbA,
      deviceId: infoA.deviceId,
      deviceName: infoA.deviceName,
      requirePeerApproval: false,
      transport: bus.createTransport({ ...infoA, joinedAt: 1 }),
      peerConnectionFactory: () => {
        const pc = new FakeRTCPeerConnection();
        pcsA.push(pc);
        return pc as unknown as RTCPeerConnection;
      },
      log: () => {},
    });

    const managerB = new WebRTCManager({
      db: dbB,
      deviceId: infoB.deviceId,
      deviceName: infoB.deviceName,
      requirePeerApproval: false,
      transport: bus.createTransport({ ...infoB, joinedAt: 2 }),
      peerConnectionFactory: () => {
        const pc = new FakeRTCPeerConnection();
        pcsB.push(pc);
        return pc as unknown as RTCPeerConnection;
      },
      log: () => {},
    });

    await managerA.start();
    await managerB.start();
    await new Promise((r) => setTimeout(r, 20));

    // Simulate ICE connecting both DataChannels
    const dcA = pcsA[0].createdChannels[0];
    const dcB = new FakeDataChannel('meshnote-sync', true);
    pcsB[0].ondatachannel?.({ channel: dcB as unknown as RTCDataChannel } as RTCDataChannelEvent);
    dcA.openPair(dcB);

    await new Promise((r) => setTimeout(r, 50));

    // Verify B received the large Vietnamese note and A received SYNC_ACK
    const noteOnB = await dbB.notes.get(localNote.id);
    expect(noteOnB?.title).toBe('Ghi chú lớn P2P');
    expect(noteOnB?.content).toBe(largeContent);
    expect(noteOnB?.syncStatus).toBe('synced');

    const noteOnA = await dbA.notes.get(localNote.id);
    expect(noteOnA?.syncStatus).toBe('synced');
    expect(noteOnA?.baseHash).toBe(localNote.contentHash);

    await managerA.destroy();
    await managerB.destroy();
    expect(pcsA[0].closed).toBe(true);
    expect(pcsB[0].closed).toBe(true);
  });

  it('debounces_800ms_p2p_and_1500ms_mailbox_handles_pair_unpair_mailbox_notify_and_online', async () => {
    const db = createTestDb();
    await db.meta.put({ key: 'deviceId', value: '0000-local-dev' });
    await db.meta.put({ key: 'deviceName', value: 'Laptop' });

    // Create a local note before pairing — pairWithCode should promote it to 'pending'
    const prePairNote = await createNote(
      { title: 'Trước ghép nối', content: 'Local first' },
      db
    );
    expect(prePairNote.syncStatus).toBe('local');

    let handlers: SignalingHandlers | null = null;
    const destroyTransport = vi.fn(async () => {});
    const sendSignal = vi.fn(async () => {});
    const pushPending = vi.fn(async () => ({
      pushedNotes: 1,
      pushedFolders: 0,
      rowCount: 1,
    }));
    const pullAndDelete = vi.fn(async () => ({
      processedRows: 0,
      skippedCorruptRows: 0,
      appliedNoteIds: [],
      newConflictIds: [],
    }));
    const pcs: FakeRTCPeerConnection[] = [];
    let online = true;

    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    });

    const coordinator = new SyncCoordinator({
      db,
      supabase: createFakeSupabaseClient(),
      requirePeerApproval: false,
      transportFactory: () => ({
        connect: async (h) => {
          handlers = h;
          h.onStatus?.('SUBSCRIBED');
        },
        sendSignal,
        destroy: destroyTransport,
      }),
      mailboxFactory: () => ({
        pushPending,
        pullAndDelete,
      }),
      peerConnectionFactory: () => {
        const pc = new FakeRTCPeerConnection();
        pcs.push(pc);
        return pc as unknown as RTCPeerConnection;
      },
      isOnline: () => online,
    });

    await coordinator.start();
    expect(coordinator.getState().mode).toBe('local');

    // Pair with valid code -> converts 'local' notes to 'pending', pulls mailbox (opt-in enabled)
    const pairing = await coordinator.pairWithCode('23456789ab', {
      mailboxEnabled: true,
    });
    expect(pairing.pairingCode).toBe('23456-789AB');
    expect((await db.notes.get(prePairNote.id))?.syncStatus).toBe('pending');
    expect(pullAndDelete).toHaveBeenCalledTimes(1);

    // Peer is offline -> notifyLocalChange debounces 1500ms to mailbox
    coordinator.notifyLocalChange();
    await vi.advanceTimersByTimeAsync(1_400);
    expect(pushPending).toHaveBeenCalledTimes(0);
    await vi.advanceTimersByTimeAsync(200);
    expect(pushPending).toHaveBeenCalledTimes(1);
    expect(coordinator.getState().mode).toBe('mailbox');

    // Peer sends mailbox-notify -> triggers pullAndDelete
    handlers!.onSignal?.({
      type: 'mailbox-notify',
      fromDeviceId: 'ffff-remote',
      sentAt: Date.now(),
    });
    await vi.advanceTimersByTimeAsync(10);
    expect(pullAndDelete).toHaveBeenCalledTimes(2);

    // Peer joins & DataChannel opens -> mode becomes 'p2p', notifyLocalChange debounces 800ms over DataChannel
    handlers!.onPeersChanged?.([
      { deviceId: 'ffff-remote', deviceName: 'Phone', joinedAt: Date.now() },
    ]);
    await vi.advanceTimersByTimeAsync(20);
    const localDc = pcs[0].createdChannels[0];
    const remoteDc = new FakeDataChannel('meshnote-sync', true);
    localDc.openPair(remoteDc);
    await vi.advanceTimersByTimeAsync(20);
    expect(coordinator.getState().mode).toBe('p2p');

    const sentCountBefore = localDc.sentMessages.length;
    coordinator.notifyLocalChange();
    await vi.advanceTimersByTimeAsync(750);
    expect(localDc.sentMessages.length).toBe(sentCountBefore);
    await vi.advanceTimersByTimeAsync(100);
    expect(localDc.sentMessages.length).toBeGreaterThan(sentCountBefore);

    // Window offline -> online event pulls mailbox
    online = false;
    window.dispatchEvent(new Event('offline'));
    expect(coordinator.getState().mode).toBe('offline');
    online = true;
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(10);
    expect(pullAndDelete.mock.calls.length).toBeGreaterThanOrEqual(3);

    // Unpair tears down transport & PC and resets pending -> local
    await coordinator.unpair();
    expect(destroyTransport).toHaveBeenCalledTimes(1);
    expect(pcs[0].closed).toBe(true);
    expect(coordinator.getState().mode).toBe('local');
    expect(coordinator.getState().pairing).toBeNull();
    expect((await db.notes.get(prePairNote.id))?.syncStatus).toBe('local');

    await coordinator.destroy();
  });

  it('returns_null_supabase_client_when_env_missing_and_builds_stun_turn_ice_servers', () => {
    vi.stubEnv('VITE_SUPABASE_URL', '');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', '');
    expect(getSupabaseClient()).toBeNull();

    vi.stubEnv('VITE_SUPABASE_URL', 'https://example.supabase.co');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'anon-key-123');
    const client = getSupabaseClient();
    expect(client).not.toBeNull();

    const defaultIce = buildIceServers({});
    expect(defaultIce).toEqual([
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
    ]);

    const withTurn = buildIceServers({
      VITE_TURN_URL: 'turn:turn.example.com:3478',
      VITE_TURN_USERNAME: 'mesh',
      VITE_TURN_CREDENTIAL: 'secret',
    });
    expect(withTurn).toEqual([
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      {
        urls: 'turn:turn.example.com:3478',
        username: 'mesh',
        credential: 'secret',
      },
    ]);
  });

  it('prevents_leaks_on_strictmode_double_mount_and_buffers_early_ice_candidates', async () => {
    const db = createTestDb();
    await db.meta.put({ key: 'deviceId', value: '0000-strict-a' });
    await db.meta.put({ key: 'deviceName', value: 'Strict A' });
    const pairingCode = '23456-789AE';
    const roomHash = await deriveRoomHash(pairingCode);
    await setPairing(
      {
        pairingCode,
        roomHash,
        pairedAt: 1000,
        autoSync: true,
        mailboxEnabled: true,
      },
      db
    );

    let connectCount = 0;
    let destroyCount = 0;
    const pcs: FakeRTCPeerConnection[] = [];
    let latestHandlers: SignalingHandlers | null = null;

    const coordinator = new SyncCoordinator({
      db,
      supabase: createFakeSupabaseClient(),
      transportFactory: () => ({
        connect: async (h) => {
          connectCount += 1;
          latestHandlers = h;
          h.onStatus?.('SUBSCRIBED');
        },
        sendSignal: async () => {},
        destroy: async () => {
          destroyCount += 1;
        },
      }),
      mailboxFactory: () => ({
        pushPending: async () => ({
          pushedNotes: 0,
          pushedFolders: 0,
          rowCount: 0,
        }),
        pullAndDelete: async () => ({
          processedRows: 0,
          skippedCorruptRows: 0,
          appliedNoteIds: [],
          newConflictIds: [],
        }),
      }),
      peerConnectionFactory: () => {
        const pc = new FakeRTCPeerConnection();
        pcs.push(pc);
        return pc as unknown as RTCPeerConnection;
      },
      isOnline: () => true,
    });

    // Simulate React StrictMode mount -> immediate unmount -> remount
    const firstStart = coordinator.start();
    const firstStop = coordinator.stop();
    await Promise.all([firstStart, firstStop]);
    await coordinator.start();

    expect(connectCount).toBe(1);

    // Peer joins; send early ICE candidate before sdp-answer arrives
    latestHandlers!.onPeersChanged?.([
      { deviceId: 'ffff-peer', deviceName: 'Peer', joinedAt: 1 },
    ]);
    await new Promise((r) => setTimeout(r, 20));
    expect(pcs).toHaveLength(1);

    // Glare check: incoming sdp-offer from peer with larger ID must be ignored by Offerer
    latestHandlers!.onSignal?.({
      type: 'sdp-offer',
      fromDeviceId: 'ffff-peer',
      toDeviceId: '0000-strict-a',
      sdp: { type: 'offer', sdp: 'rogue-offer' },
    });
    await new Promise((r) => setTimeout(r, 10));
    expect(pcs[0].remoteDescription).toBeNull();

    // Early ICE candidate arrives before remoteDescription -> buffered, then flushed on sdp-answer
    latestHandlers!.onSignal?.({
      type: 'ice-candidate',
      fromDeviceId: 'ffff-peer',
      toDeviceId: '0000-strict-a',
      candidate: { candidate: 'candidate:1 1 udp 1 127.0.0.1 9999 typ host' },
    });
    expect(pcs[0].addedIceCandidates).toHaveLength(0);

    latestHandlers!.onSignal?.({
      type: 'sdp-answer',
      fromDeviceId: 'ffff-peer',
      toDeviceId: '0000-strict-a',
      sdp: { type: 'answer', sdp: 'valid-answer' },
    });
    await new Promise((r) => setTimeout(r, 10));
    expect(pcs[0].addedIceCandidates).toHaveLength(1);

    await coordinator.destroy();
    expect(destroyCount).toBe(1);
    expect(pcs[0].closed).toBe(true);
  });

  it('recovers_webrtc_signaling_on_window_online_after_offline_start_or_connect_failure', async () => {
    // Part A: paired device starts while offline, then window fires 'online'
    const dbOffline = createTestDb();
    await dbOffline.meta.put({ key: 'deviceId', value: '0000-offline-start' });
    await dbOffline.meta.put({ key: 'deviceName', value: 'Laptop' });
    const pairingCode = '23456-789AF';
    const roomHash = await deriveRoomHash(pairingCode);
    await setPairing(
      {
        pairingCode,
        roomHash,
        pairedAt: 1000,
        autoSync: true,
        mailboxEnabled: true,
      },
      dbOffline
    );

    let online = false;
    let connectAttempts = 0;
    const pullFn = vi.fn(async () => ({
      processedRows: 0,
      skippedCorruptRows: 0,
      appliedNoteIds: [],
      newConflictIds: [],
    }));
    const pushFn = vi.fn(async () => ({
      pushedNotes: 0,
      pushedFolders: 0,
      rowCount: 0,
    }));

    const coordOffline = new SyncCoordinator({
      db: dbOffline,
      supabase: createFakeSupabaseClient(),
      transportFactory: () => ({
        connect: async (h) => {
          connectAttempts += 1;
          h.onStatus?.('SUBSCRIBED');
        },
        sendSignal: async () => {},
        destroy: async () => {},
      }),
      mailboxFactory: () => ({
        pushPending: pushFn,
        pullAndDelete: pullFn,
      }),
      peerConnectionFactory: () =>
        new FakeRTCPeerConnection() as unknown as RTCPeerConnection,
      isOnline: () => online,
    });

    await coordOffline.start();
    expect(coordOffline.getState().mode).toBe('offline');
    expect(connectAttempts).toBe(0);

    online = true;
    window.dispatchEvent(new Event('online'));
    await new Promise((r) => setTimeout(r, 40));
    expect(connectAttempts).toBe(1);
    expect(pullFn).toHaveBeenCalledTimes(1);
    expect(coordOffline.getState().mode).toBe('waiting');
    await coordOffline.destroy();

    // Part B: initial transport.connect() rejects while online -> destroyed cleanly, recovers on next 'online'
    const dbRetry = createTestDb();
    await dbRetry.meta.put({ key: 'deviceId', value: '0000-retry-start' });
    await dbRetry.meta.put({ key: 'deviceName', value: 'Laptop' });
    await setPairing(
      { pairingCode, roomHash, pairedAt: 1000, autoSync: true },
      dbRetry
    );

    let retryConnectCalls = 0;
    let retryDestroyCalls = 0;
    const coordRetry = new SyncCoordinator({
      db: dbRetry,
      supabase: createFakeSupabaseClient(),
      transportFactory: () => ({
        connect: async (h) => {
          retryConnectCalls += 1;
          if (retryConnectCalls === 1) {
            throw new Error('Realtime timeout');
          }
          h.onStatus?.('SUBSCRIBED');
        },
        sendSignal: async () => {},
        destroy: async () => {
          retryDestroyCalls += 1;
        },
      }),
      mailboxFactory: () => ({
        pushPending: pushFn,
        pullAndDelete: pullFn,
      }),
      peerConnectionFactory: () =>
        new FakeRTCPeerConnection() as unknown as RTCPeerConnection,
      isOnline: () => true,
    });

    await coordRetry.start();
    expect(retryConnectCalls).toBe(1);
    expect(retryDestroyCalls).toBe(1);

    window.dispatchEvent(new Event('online'));
    await new Promise((r) => setTimeout(r, 40));
    expect(retryConnectCalls).toBe(2);
    await coordRetry.destroy();
    expect(retryDestroyCalls).toBe(2);
  });

  it('resets_lastMailboxHash_and_sync_status_when_re_pairing_to_new_room', async () => {
    const db = createTestDb();
    await db.meta.put({ key: 'deviceId', value: '0000-repair-dev' });
    await db.meta.put({ key: 'deviceName', value: 'Laptop' });

    const insertedRows: Array<Record<string, unknown>> = [];
    const fakeSupabase: MailboxSupabaseLike = {
      async rpc(fn: string, params: Record<string, unknown> = {}) {
        if (fn === 'mailbox_push') {
          insertedRows.push(params);
          return { data: `row-${insertedRows.length}`, error: null };
        }
        if (fn === 'mailbox_pull') {
          return { data: [], error: null };
        }
        if (fn === 'mailbox_ack_delete') {
          return { data: 0, error: null };
        }
        return { data: null, error: { message: `Unknown RPC: ${fn}` } };
      },
    };

    const coordinator = new SyncCoordinator({
      db,
      supabase: fakeSupabase,
      transportFactory: () => ({
        connect: async (h) => h.onStatus?.('SUBSCRIBED'),
        sendSignal: async () => {},
        destroy: async () => {},
      }),
      mailboxFactory: (deps) => new MailboxClient(deps),
      peerConnectionFactory: () =>
        new FakeRTCPeerConnection() as unknown as RTCPeerConnection,
      isOnline: () => true,
    });

    await coordinator.start();
    await coordinator.pairWithCode('23456-789AG', { mailboxEnabled: true });

    const folder = await createFolder('Room A Folder', db);
    const pushedNote = await createNote(
      { folderId: folder.id, title: 'Note A', content: 'In Room A' },
      db
    );
    const syncedNote = await createNote(
      { folderId: folder.id, title: 'Synced Note', content: 'Synced in Room A' },
      db
    );
    await db.notes.update(syncedNote.id, { syncStatus: 'synced' });

    // Push pending records to Room A
    await coordinator.syncNow();
    expect(insertedRows).toHaveLength(1);
    expect((await db.notes.get(pushedNote.id))?.lastMailboxHash).toBe(
      pushedNote.contentHash
    );
    expect((await db.folders.get(folder.id))?.lastMailboxUpdatedAt).toBe(
      folder.updatedAt
    );

    // Unpair from Room A, then pair with Room B
    await coordinator.unpair();
    expect((await db.notes.get(pushedNote.id))?.lastMailboxHash).toBeNull();
    expect((await db.folders.get(folder.id))?.lastMailboxUpdatedAt).toBeNull();

    await coordinator.pairWithCode('34567-89ABH', { mailboxEnabled: true });
    expect((await db.notes.get(pushedNote.id))?.syncStatus).toBe('pending');
    expect((await db.notes.get(syncedNote.id))?.syncStatus).toBe('pending');
    expect((await db.folders.get(folder.id))?.syncStatus).toBe('pending');

    await coordinator.syncNow();
    expect(insertedRows).toHaveLength(2);
    expect(insertedRows[1].p_room_hash).toBe(
      await deriveRoomHash('34567-89ABH')
    );

    await coordinator.destroy();
  });

  it('does_not_reset_8s_nat_fallback_timer_when_ice_fails_early', async () => {
    const db = createTestDb();
    await db.meta.put({ key: 'deviceId', value: '0000-ice-fail' });
    await db.meta.put({ key: 'deviceName', value: 'Laptop' });
    const pairingCode = '23456-789AJ';
    const roomHash = await deriveRoomHash(pairingCode);
    await setPairing(
      {
        pairingCode,
        roomHash,
        pairedAt: 1000,
        autoSync: true,
        mailboxEnabled: true,
      },
      db
    );

    let handlers: SignalingHandlers | null = null;
    const pcs: FakeRTCPeerConnection[] = [];
    const pushPending = vi.fn(async () => ({
      pushedNotes: 1,
      pushedFolders: 0,
      rowCount: 1,
    }));

    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    });

    const coordinator = new SyncCoordinator({
      db,
      supabase: createFakeSupabaseClient(),
      transportFactory: () => ({
        connect: async (h) => {
          handlers = h;
          h.onStatus?.('SUBSCRIBED');
        },
        sendSignal: async () => {},
        destroy: async () => {},
      }),
      mailboxFactory: () => ({
        pushPending,
        pullAndDelete: async () => ({
          processedRows: 0,
          skippedCorruptRows: 0,
          appliedNoteIds: [],
          newConflictIds: [],
        }),
      }),
      peerConnectionFactory: () => {
        const pc = new FakeRTCPeerConnection();
        pcs.push(pc);
        return pc as unknown as RTCPeerConnection;
      },
      isOnline: () => true,
    });

    await coordinator.start();
    handlers!.onPeersChanged?.([
      { deviceId: 'ffff-remote', deviceName: 'Phone', joinedAt: 1 },
    ]);
    await vi.advanceTimersByTimeAsync(4_000);

    // ICE fails at 4s -> channelState transitions to 'closed'
    pcs[0].iceConnectionState = 'failed';
    pcs[0].oniceconnectionstatechange?.(new Event('iceconnectionstatechange'));
    expect(pushPending).not.toHaveBeenCalled();

    // Advancing 4,000ms more (8,000ms total from peer join) MUST trigger fallback
    await vi.advanceTimersByTimeAsync(4_000);
    expect(pushPending).toHaveBeenCalledTimes(1);
    expect(coordinator.getState().mode).toBe('mailbox');
    expect(
      coordinator.getState().logs.some((l) => l.tag === 'FALLBACK')
    ).toBe(true);

    await coordinator.destroy();
  });

  it('aborts_stale_handleSignal_resumption_after_peer_leave_or_destroy', async () => {
    const db = createTestDb();
    let resolveAnswer!: (desc: RTCSessionDescriptionInit) => void;
    const sentSignals: SignalingBroadcastEvent[] = [];
    const logs: Array<{ tag: string; message: string }> = [];
    let handlers: SignalingHandlers | null = null;
    let pcRef: FakeRTCPeerConnection | null = null;

    class DeferredAnswerPC extends FakeRTCPeerConnection {
      override createAnswer(): Promise<RTCSessionDescriptionInit> {
        return new Promise((resolve) => {
          resolveAnswer = resolve;
        });
      }
    }

    const manager = new WebRTCManager({
      db,
      deviceId: 'zzzz-answerer',
      deviceName: 'Answerer',
      transport: {
        connect: async (h) => {
          handlers = h;
          h.onStatus?.('SUBSCRIBED');
        },
        sendSignal: async (event) => {
          sentSignals.push(event);
        },
        destroy: async () => {},
      },
      peerConnectionFactory: () => {
        pcRef = new DeferredAnswerPC();
        return pcRef as unknown as RTCPeerConnection;
      },
      log: (_level, tag, message) => logs.push({ tag, message }),
    });

    await manager.start();
    handlers!.onPeersChanged?.([
      { deviceId: '0000-offerer', deviceName: 'Offerer', joinedAt: 1 },
    ]);

    // Trigger sdp-offer handling which suspends inside createAnswer()
    handlers!.onSignal?.({
      type: 'sdp-offer',
      fromDeviceId: '0000-offerer',
      toDeviceId: 'zzzz-answerer',
      sdp: { type: 'offer', sdp: 'offer-sdp' },
    });
    await new Promise((r) => setTimeout(r, 10));
    expect(pcRef).not.toBeNull();

    // Peer leaves while createAnswer() is pending -> pc is closed and cleared
    handlers!.onPeersChanged?.([]);
    expect(pcRef!.closed).toBe(true);

    // Now resolve the suspended createAnswer() promise -> must abort cleanly without sending stale sdp-answer
    resolveAnswer({ type: 'answer', sdp: 'stale-answer' });
    await new Promise((r) => setTimeout(r, 10));

    expect(pcRef!.localDescription).toBeNull();
    expect(sentSignals).toHaveLength(0);
    expect(logs.some((l) => l.message.includes('gửi SDP Answer'))).toBe(false);

    await manager.destroy();
  });

  it('syncs_folder_only_p2p_with_sync_ack_bumps_syncRevision_and_preserves_unacked_folders', async () => {
    const dbA = createTestDb();
    const dbB = createTestDb();
    await dbA.meta.put({ key: 'deviceId', value: '0000-folder-a' });
    await dbA.meta.put({ key: 'deviceName', value: 'Device A' });
    await dbB.meta.put({ key: 'deviceId', value: 'ffff-folder-b' });
    await dbB.meta.put({ key: 'deviceName', value: 'Device B' });

    const pairingCode = '23456-789AK';
    const roomHash = await deriveRoomHash(pairingCode);
    await setPairing({ pairingCode, roomHash, pairedAt: 1000, autoSync: true }, dbA);
    await setPairing({ pairingCode, roomHash, pairedAt: 1000, autoSync: true }, dbB);

    const folder1 = await createFolder('Folder Sync Only', dbA);

    const bus = new InMemorySignalingBus();
    const pcsA: FakeRTCPeerConnection[] = [];
    const pcsB: FakeRTCPeerConnection[] = [];

    const coordA = new SyncCoordinator({
      db: dbA,
      supabase: createFakeSupabaseClient(),
      requirePeerApproval: false,
      transportFactory: ({ localPresence }) => bus.createTransport(localPresence),
      mailboxFactory: () => ({
        pushPending: async () => ({
          pushedNotes: 0,
          pushedFolders: 0,
          rowCount: 0,
        }),
        pullAndDelete: async () => ({
          processedRows: 0,
          skippedCorruptRows: 0,
          appliedNoteIds: [],
          appliedFolderIds: [],
          newConflictIds: [],
        }),
      }),
      peerConnectionFactory: () => {
        const pc = new FakeRTCPeerConnection();
        pcsA.push(pc);
        return pc as unknown as RTCPeerConnection;
      },
      isOnline: () => true,
    });

    const coordB = new SyncCoordinator({
      db: dbB,
      supabase: createFakeSupabaseClient(),
      requirePeerApproval: false,
      transportFactory: ({ localPresence }) => bus.createTransport(localPresence),
      mailboxFactory: () => ({
        pushPending: async () => ({
          pushedNotes: 0,
          pushedFolders: 0,
          rowCount: 0,
        }),
        pullAndDelete: async () => ({
          processedRows: 0,
          skippedCorruptRows: 0,
          appliedNoteIds: [],
          appliedFolderIds: [],
          newConflictIds: [],
        }),
      }),
      peerConnectionFactory: () => {
        const pc = new FakeRTCPeerConnection();
        pcsB.push(pc);
        return pc as unknown as RTCPeerConnection;
      },
      isOnline: () => true,
    });

    await coordA.start();
    await coordB.start();
    await new Promise((r) => setTimeout(r, 20));

    const initialRevA = coordA.getState().syncRevision;
    const initialRevB = coordB.getState().syncRevision;

    const dcA = pcsA[0].createdChannels[0];
    const dcB = new FakeDataChannel('meshnote-sync', true);
    pcsB[0].ondatachannel?.({
      channel: dcB as unknown as RTCDataChannel,
    } as RTCDataChannelEvent);
    dcA.openPair(dcB);

    await vi.waitFor(async () => {
      expect((await dbB.folders.get(folder1.id))?.name).toBe(
        'Folder Sync Only'
      );
      expect((await dbA.folders.get(folder1.id))?.syncStatus).toBe('synced');
    });

    expect(coordA.getState().syncRevision).toBeGreaterThan(initialRevA);
    expect(coordB.getState().syncRevision).toBeGreaterThan(initialRevB);

    await coordA.destroy();
    await coordB.destroy();

    // Verify selective sentFolderVersions cleanup on partial/stale SYNC_ACK
    const dbSel = createTestDb();
    const fAck = await createFolder('Acked Folder', dbSel);
    const fKeep = await createFolder('Unacked Folder', dbSel);
    await dbSel.folders.update(fAck.id, { syncStatus: 'pending' });
    await dbSel.folders.update(fKeep.id, { syncStatus: 'pending' });

    let selHandlers: SignalingHandlers | null = null;
    const selPcs: FakeRTCPeerConnection[] = [];
    const onDataSyncedSpy = vi.fn();
    const selManager = new WebRTCManager({
      db: dbSel,
      deviceId: '0000-sel-a',
      deviceName: 'Sel A',
      requirePeerApproval: false,
      transport: {
        connect: async (h) => {
          selHandlers = h;
          h.onStatus?.('SUBSCRIBED');
        },
        sendSignal: async () => {},
        destroy: async () => {},
      },
      peerConnectionFactory: () => {
        const pc = new FakeRTCPeerConnection();
        selPcs.push(pc);
        return pc as unknown as RTCPeerConnection;
      },
      log: () => {},
      onDataSynced: onDataSyncedSpy,
    });

    await selManager.start();
    selHandlers!.onPeersChanged?.([
      { deviceId: 'ffff-sel-b', deviceName: 'Sel B', joinedAt: 1 },
    ]);
    await new Promise((r) => setTimeout(r, 20));
    const selDc = selPcs[0].createdChannels[0];
    const selPeerDc = new FakeDataChannel('meshnote-sync', true);
    selDc.openPair(selPeerDc);
    await new Promise((r) => setTimeout(r, 20));

    // Send partial SYNC_ACK acknowledging only fAck (and wrong version for fKeep)
    const { encodeMessageChunks } = await import('../protocol');
    for (const frame of encodeMessageChunks({
      type: 'SYNC_ACK',
      syncedNoteHashes: {},
      syncedFolderVersions: {
        [fAck.id]: fAck.updatedAt,
        [fKeep.id]: fKeep.updatedAt - 1,
      },
    })) {
      selDc.onmessage?.({ data: JSON.stringify(frame) } as MessageEvent);
    }
    await new Promise((r) => setTimeout(r, 30));

    expect((await dbSel.folders.get(fAck.id))?.syncStatus).toBe('synced');
    expect((await dbSel.folders.get(fKeep.id))?.syncStatus).toBe('pending');
    expect(onDataSyncedSpy).toHaveBeenCalledWith(
      expect.objectContaining({ appliedFolderIds: [fAck.id] })
    );

    // Subsequent legacy SYNC_ACK without syncedFolderVersions still acks retained fKeep!
    for (const frame of encodeMessageChunks({
      type: 'SYNC_ACK',
      syncedNoteHashes: {},
    })) {
      selDc.onmessage?.({ data: JSON.stringify(frame) } as MessageEvent);
    }
    await new Promise((r) => setTimeout(r, 30));
    expect((await dbSel.folders.get(fKeep.id))?.syncStatus).toBe('synced');

    await selManager.destroy();
  });

  it('settles_pending_SupabaseSignalingTransport_connect_on_CLOSED_and_destroy_without_wedging_stop', async () => {
    let subscribeCb: ((status: string, err?: Error) => void) | null = null;
    const mockChannel = {
      on: () => mockChannel,
      subscribe: (cb: (status: string, err?: Error) => void) => {
        subscribeCb = cb;
        return mockChannel;
      },
      track: async () => 'ok',
      untrack: async () => 'ok',
      unsubscribe: async () => 'ok',
      send: async () => 'ok',
      presenceState: () => ({}),
    };
    const fakeSupabase = {
      channel: () => mockChannel,
      removeChannel: async () => 'ok',
      from: () => ({}),
    };

    // Part A: unexpected 'CLOSED' status rejects connect()
    const transportA = new SupabaseSignalingTransport({
      supabase: fakeSupabase as unknown as MailboxSupabaseLike,
      roomHash: 'r'.repeat(64),
      localPresence: { deviceId: 'd1', deviceName: 'D1', joinedAt: 1 },
    });
    const connectPromiseA = transportA.connect({});
    subscribeCb!('CLOSED');
    await expect(connectPromiseA).rejects.toThrow(/CLOSED/);
    await transportA.destroy();

    // Part B: destroy() / SyncCoordinator.stop() while connect() is pending resolves immediately
    const db = createTestDb();
    await db.meta.put({ key: 'deviceId', value: '0000-wedge-test' });
    await db.meta.put({ key: 'deviceName', value: 'Wedge' });
    const pairingCode = '23456-789AL';
    await setPairing(
      {
        pairingCode,
        roomHash: await deriveRoomHash(pairingCode),
        pairedAt: 1000,
        autoSync: true,
        mailboxEnabled: true,
      },
      db
    );

    const coordinator = new SyncCoordinator({
      db,
      supabase: fakeSupabase as unknown as MailboxSupabaseLike,
      mailboxFactory: () => ({
        pushPending: async () => ({
          pushedNotes: 0,
          pushedFolders: 0,
          rowCount: 0,
        }),
        pullAndDelete: async () => ({
          processedRows: 0,
          skippedCorruptRows: 0,
          appliedNoteIds: [],
          appliedFolderIds: [],
          newConflictIds: [],
        }),
      }),
      peerConnectionFactory: () =>
        new FakeRTCPeerConnection() as unknown as RTCPeerConnection,
      isOnline: () => true,
    });

    const startPromise = coordinator.start();
    await new Promise((r) => setTimeout(r, 20));
    await coordinator.stop();
    await startPromise;
    expect(coordinator.getState().mode).toBe('waiting');
    await coordinator.destroy();
  });

  it('rejects_syncNow_preserving_lastSyncAt_on_mailbox_failure_and_coalesces_concurrent_stop', async () => {
    const db = createTestDb();
    await db.meta.put({ key: 'deviceId', value: '0000-sync-err' });
    await db.meta.put({ key: 'deviceName', value: 'Laptop' });
    const pairingCode = '23456-789AM';
    await setPairing(
      {
        pairingCode,
        roomHash: await deriveRoomHash(pairingCode),
        pairedAt: 1000,
        autoSync: true,
        mailboxEnabled: true,
      },
      db
    );

    let failPull = false;
    let destroyCalls = 0;
    let resolveDestroy!: () => void;

    const coordinator = new SyncCoordinator({
      db,
      supabase: createFakeSupabaseClient(),
      transportFactory: () => ({
        connect: async (h) => h.onStatus?.('SUBSCRIBED'),
        sendSignal: async () => {},
        destroy: async () => {
          destroyCalls += 1;
          await new Promise<void>((resolve) => {
            resolveDestroy = resolve;
          });
        },
      }),
      mailboxFactory: () => ({
        pushPending: async () => ({
          pushedNotes: 0,
          pushedFolders: 0,
          rowCount: 0,
        }),
        pullAndDelete: async () => {
          if (failPull) {
            throw new Error('Supabase mailbox unavailable');
          }
          return {
            processedRows: 0,
            skippedCorruptRows: 0,
            appliedNoteIds: [],
            appliedFolderIds: [],
            newConflictIds: [],
          };
        },
      }),
      peerConnectionFactory: () =>
        new FakeRTCPeerConnection() as unknown as RTCPeerConnection,
      isOnline: () => true,
    });

    await coordinator.start();
    expect(coordinator.getState().lastSyncAt).toBeNull();

    failPull = true;
    await expect(coordinator.syncNow()).rejects.toThrow(
      'Supabase mailbox unavailable'
    );
    expect(coordinator.getState().lastSyncAt).toBeNull();
    expect(coordinator.getState().isSyncing).toBe(false);

    // Concurrent stop() calls must coalesce onto the same pending stopPromise
    const stop1 = coordinator.stop();
    const stop2 = coordinator.stop();
    await new Promise((r) => setTimeout(r, 10));
    expect(destroyCalls).toBe(1);
    resolveDestroy();
    await Promise.all([stop1, stop2]);
    expect(destroyCalls).toBe(1);
  });

  it('ignores_stray_peer_signals_guards_stale_manifest_tx_and_handles_sendPendingChanges_error', async () => {
    const db = createTestDb();
    let handlers: SignalingHandlers | null = null;
    const pcs: FakeRTCPeerConnection[] = [];

    const note = await createNote(
      { title: 'Concurrent Edit', content: 'v1' },
      db
    );
    await db.notes.update(note.id, { syncStatus: 'pending' });

    const manager = new WebRTCManager({
      db,
      deviceId: '0000-local',
      deviceName: 'Local',
      transport: {
        connect: async (h) => {
          handlers = h;
          h.onStatus?.('SUBSCRIBED');
        },
        sendSignal: async () => {},
        destroy: async () => {},
      },
      peerConnectionFactory: () => {
        const pc = new FakeRTCPeerConnection();
        pcs.push(pc);
        return pc as unknown as RTCPeerConnection;
      },
      log: () => {},
    });

    await manager.start();
    handlers!.onPeersChanged?.([
      { deviceId: 'ffff-active-peer', deviceName: 'Active Peer', joinedAt: 1 },
    ]);
    await new Promise((r) => setTimeout(r, 20));
    expect(pcs).toHaveLength(1);

    // Stray 3rd device signal must be ignored without touching active pc
    handlers!.onSignal?.({
      type: 'sdp-answer',
      fromDeviceId: 'mmmm-rogue-peer',
      toDeviceId: '0000-local',
      sdp: { type: 'answer', sdp: 'rogue-answer' },
    });
    await new Promise((r) => setTimeout(r, 10));
    expect(pcs[0].remoteDescription).toBeNull();

    // Open DataChannel and test SYNC_MANIFEST re-read guard when note mutates mid-flight
    const dcLocal = pcs[0].createdChannels[0];
    const dcRemote = new FakeDataChannel('meshnote-sync', true);
    dcLocal.openPair(dcRemote);

    const origGet = db.notes.get.bind(db.notes);
    let intercepted = false;
    vi.spyOn(db.notes, 'get').mockImplementation(((id: string) => {
      if (!intercepted && id === note.id) {
        intercepted = true;
        // Simulate concurrent local edit changing contentHash before update
        return db.notes
          .update(note.id, { contentHash: 'mutated-local-hash' })
          .then(() => origGet(id));
      }
      return origGet(id);
    }) as typeof db.notes.get);

    // Inject a SYNC_MANIFEST with the OLD hash
    const manifestFrames = (await import('../protocol')).encodeMessageChunks({
      type: 'SYNC_MANIFEST',
      deviceId: 'ffff-active-peer',
      deviceName: 'Active Peer',
      folders: [],
      notes: [
        {
          id: note.id,
          updatedAt: note.updatedAt,
          contentHash: note.contentHash,
          baseHash: null,
          ancestorHashes: [],
          deletedAt: null,
        },
      ],
    });
    for (const frame of manifestFrames) {
      dcLocal.onmessage?.({ data: JSON.stringify(frame) } as MessageEvent);
    }
    await new Promise((r) => setTimeout(r, 40));
    expect((await db.notes.get(note.id))?.syncStatus).toBe('pending');

    await manager.destroy();

    // Verify SyncCoordinator.notifyLocalChange catches rejecting sendPendingChanges cleanly
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    });
    const dbErr = createTestDb();
    await dbErr.meta.put({ key: 'deviceId', value: '0000-err-send' });
    await dbErr.meta.put({ key: 'deviceName', value: 'Err' });
    const pCode = '23456-789AN';
    await setPairing(
      {
        pairingCode: pCode,
        roomHash: await deriveRoomHash(pCode),
        pairedAt: 1000,
        autoSync: true,
      },
      dbErr
    );
    let errHandlers: SignalingHandlers | null = null;
    const errPcs: FakeRTCPeerConnection[] = [];
    const coordErr = new SyncCoordinator({
      db: dbErr,
      supabase: createFakeSupabaseClient(),
      requirePeerApproval: false,
      transportFactory: () => ({
        connect: async (h) => {
          errHandlers = h;
          h.onStatus?.('SUBSCRIBED');
        },
        sendSignal: async () => {},
        destroy: async () => {},
      }),
      mailboxFactory: () => ({
        pushPending: async () => ({
          pushedNotes: 0,
          pushedFolders: 0,
          rowCount: 0,
        }),
        pullAndDelete: async () => ({
          processedRows: 0,
          skippedCorruptRows: 0,
          appliedNoteIds: [],
          appliedFolderIds: [],
          newConflictIds: [],
        }),
      }),
      peerConnectionFactory: () => {
        const pc = new FakeRTCPeerConnection();
        errPcs.push(pc);
        return pc as unknown as RTCPeerConnection;
      },
      isOnline: () => true,
    });
    await coordErr.start();
    errHandlers!.onPeersChanged?.([
      { deviceId: 'ffff-remote', deviceName: 'Remote', joinedAt: 1 },
    ]);
    await vi.advanceTimersByTimeAsync(20);
    const localCh = errPcs[0].createdChannels[0];
    const remoteCh = new FakeDataChannel('meshnote-sync', true);
    localCh.openPair(remoteCh);
    await vi.advanceTimersByTimeAsync(20);

    vi.spyOn(dbErr.notes, 'where').mockImplementationOnce(() => {
      throw new Error('IndexedDB read failure');
    });
    coordErr.notifyLocalChange();
    await vi.advanceTimersByTimeAsync(900);
    expect(
      coordErr
        .getState()
        .logs.some((l) => l.level === 'warn' && l.tag === 'WEBRTC')
    ).toBe(true);

    await coordErr.destroy();
  });

  it('aborts_in_flight_mailbox_pull_when_unpair_or_pairWithCode_races', async () => {
    const db = createTestDb();
    await db.meta.put({ key: 'deviceId', value: '0000-race-dev' });
    await db.meta.put({ key: 'deviceName', value: 'Race Dev' });

    const roomACode = '23456-789AP';
    const roomAHash = await deriveRoomHash(roomACode);
    const roomAKey = await (await import('../../crypto/e2ee')).deriveAesKey(
      roomACode
    );

    const senderDb = createTestDb();
    const remoteNote = await createNote(
      { title: 'Room A Secret', content: 'Must not leak after unpair' },
      senderDb
    );
    const env = await (await import('../../crypto/e2ee')).encryptJson(
      roomAKey,
      {
        type: 'SYNC_PAYLOAD',
        deviceId: 'ffff-sender',
        deviceName: 'Sender',
        folders: [],
        notes: [
          {
            id: remoteNote.id,
            folderId: remoteNote.folderId,
            title: remoteNote.title,
            content: remoteNote.content,
            tags: remoteNote.tags,
            version: remoteNote.version,
            contentHash: remoteNote.contentHash,
            baseHash: remoteNote.baseHash,
            ancestorHashes: remoteNote.ancestorHashes,
            updatedAt: remoteNote.updatedAt,
            updatedBy: remoteNote.updatedBy,
            deletedAt: remoteNote.deletedAt,
          },
        ],
      }
    );

    let resolveRoomASelect!: (val: {
      data: Array<Record<string, unknown>>;
      error: null;
    }) => void;
    let notifySelectStarted!: () => void;
    const selectStarted = new Promise<void>((resolve) => {
      notifySelectStarted = resolve;
    });
    let deleteCalled = false;
    let selectCount = 0;

    const fakeSupabase: MailboxSupabaseLike = {
      async rpc(fn: string) {
        if (fn === 'mailbox_pull') {
          selectCount += 1;
          if (selectCount === 1) {
            notifySelectStarted();
            return new Promise((resolve) => {
              resolveRoomASelect = resolve;
            });
          }
          return { data: [], error: null };
        }
        if (fn === 'mailbox_ack_delete') {
          deleteCalled = true;
          return { data: 0, error: null };
        }
        return { data: null, error: null };
      },
    };

    const coordinator = new SyncCoordinator({
      db,
      supabase: fakeSupabase,
      transportFactory: () => ({
        connect: async (h) => h.onStatus?.('SUBSCRIBED'),
        sendSignal: async () => {},
        destroy: async () => {},
      }),
      mailboxFactory: (deps) => new MailboxClient(deps),
      peerConnectionFactory: () =>
        new FakeRTCPeerConnection() as unknown as RTCPeerConnection,
      isOnline: () => true,
    });

    await coordinator.start();
    const pairPromise = coordinator.pairWithCode(roomACode, {
      mailboxEnabled: true,
    });
    // Deterministically wait until MailboxClient.pullAndDelete reaches Room A select()
    await selectStarted;
    expect(selectCount).toBe(1);

    // Unpair while Room A pull is still in flight
    const unpairPromise = coordinator.unpair();
    resolveRoomASelect({
      data: [
        {
          id: 'row-room-a-1',
          room_hash: roomAHash,
          sender_id: 'ffff-sender',
          iv: env.iv,
          ciphertext: env.ciphertext,
          created_at: '2026-11-26T10:00:00.000Z',
        },
      ],
      error: null,
    });
    await Promise.all([pairPromise, unpairPromise]);

    expect(await db.notes.get(remoteNote.id)).toBeUndefined();
    expect(deleteCalled).toBe(false);
    expect(coordinator.getState().mode).toBe('local');
    expect(coordinator.getState().pairing).toBeNull();

    await coordinator.destroy();
  });

  it('encrypts_and_decrypts_signaling_and_rejects_wrong_key_and_plaintext_downgrade', async () => {
    type BroadcastListener = (msg: { payload?: unknown }) => void;
    const sentWireMessages: Array<{
      event: string;
      payload: unknown;
    }> = [];
    const listenersByTransport = new Map<
      string,
      Map<string, BroadcastListener[]>
    >();

    function createBroadcastSupabase(transportId: string): MailboxSupabaseLike {
      const eventMap = new Map<string, BroadcastListener[]>();
      listenersByTransport.set(transportId, eventMap);

      const channel = {
        on: (
          type: string,
          filter: { event: string },
          cb: BroadcastListener
        ) => {
          if (type === 'broadcast') {
            const list = eventMap.get(filter.event) ?? [];
            list.push(cb);
            eventMap.set(filter.event, list);
          }
          return channel;
        },
        subscribe: (cb: (status: string) => void) => {
          cb('SUBSCRIBED');
          return channel;
        },
        track: async () => 'ok',
        untrack: async () => 'ok',
        unsubscribe: async () => 'ok',
        presenceState: () => ({}),
        send: async (msg: {
          type: string;
          event: string;
          payload: unknown;
        }) => {
          sentWireMessages.push({ event: msg.event, payload: msg.payload });
          for (const [peerId, peerEvents] of listenersByTransport.entries()) {
            if (peerId === transportId) continue;
            const cbs = peerEvents.get(msg.event) ?? [];
            for (const cb of cbs) {
              cb({ payload: msg.payload });
            }
          }
          return 'ok';
        },
      };

      return {
        channel: () => channel,
        removeChannel: async () => 'ok',
        from: () => ({}),
      } as unknown as MailboxSupabaseLike;
    }

    const roomKey = await deriveAesKey('23456-789AQ');
    const wrongKey = await deriveAesKey('98765-432ZY');
    const roomHash = await deriveRoomHash('23456-789AQ');

    const warningsB: string[] = [];
    const warningsWrong: string[] = [];
    const warningsPlain: string[] = [];
    const receivedByB: SignalingBroadcastEvent[] = [];
    const receivedByWrong: SignalingBroadcastEvent[] = [];
    const receivedByPlain: SignalingBroadcastEvent[] = [];

    const transportA = new SupabaseSignalingTransport({
      supabase: createBroadcastSupabase('A'),
      roomHash,
      localPresence: { deviceId: 'dev-a', deviceName: 'Laptop A', joinedAt: 1 },
      aesKey: roomKey,
    });
    const transportB = new SupabaseSignalingTransport({
      supabase: createBroadcastSupabase('B'),
      roomHash,
      localPresence: { deviceId: 'dev-b', deviceName: 'Phone B', joinedAt: 2 },
      aesKey: roomKey,
      onWarn: (msg) => warningsB.push(msg),
    });
    const transportWrong = new SupabaseSignalingTransport({
      supabase: createBroadcastSupabase('W'),
      roomHash,
      localPresence: { deviceId: 'dev-w', deviceName: 'Wrong Key', joinedAt: 3 },
      aesKey: wrongKey,
      onWarn: (msg) => warningsWrong.push(msg),
    });
    const transportPlain = new SupabaseSignalingTransport({
      supabase: createBroadcastSupabase('P'),
      roomHash,
      localPresence: { deviceId: 'dev-p', deviceName: 'Legacy Plain', joinedAt: 4 },
      onWarn: (msg) => warningsPlain.push(msg),
    });

    await transportA.connect({});
    await transportB.connect({ onSignal: (e) => receivedByB.push(e) });
    await transportWrong.connect({ onSignal: (e) => receivedByWrong.push(e) });
    await transportPlain.connect({ onSignal: (e) => receivedByPlain.push(e) });

    // 1. Encrypted sdp-offer, sdp-answer, and ice-candidate
    const offerEvent: SignalingBroadcastEvent = {
      type: 'sdp-offer',
      fromDeviceId: 'dev-a',
      toDeviceId: 'dev-b',
      sdp: { type: 'offer', sdp: 'v=0\r\nsecret-sdp-offer-payload' },
    };
    const answerEvent: SignalingBroadcastEvent = {
      type: 'sdp-answer',
      fromDeviceId: 'dev-a',
      toDeviceId: 'dev-b',
      sdp: { type: 'answer', sdp: 'v=0\r\nsecret-sdp-answer-payload' },
    };
    const iceEvent: SignalingBroadcastEvent = {
      type: 'ice-candidate',
      fromDeviceId: 'dev-a',
      toDeviceId: 'dev-b',
      candidate: { candidate: 'candidate:1 1 udp 2122260223 192.168.1.9 55555 typ host' },
    };

    await transportA.sendSignal(offerEvent);
    await transportA.sendSignal(answerEvent);
    await transportA.sendSignal(iceEvent);

    // Wire payloads must be strictly EncryptedSignalWireEnvelope with zero plaintext leakage
    expect(sentWireMessages).toHaveLength(3);
    for (const msg of sentWireMessages) {
      const wire = msg.payload as Record<string, unknown>;
      expect(wire.encrypted).toBe(true);
      expect(wire.type).toBe(msg.event);
      expect(typeof wire.iv).toBe('string');
      expect(typeof wire.ciphertext).toBe('string');
      expect(JSON.stringify(wire)).not.toContain('secret-sdp');
      expect(JSON.stringify(wire)).not.toContain('192.168.1.9');
    }

    await vi.waitFor(() => {
      expect(receivedByB).toHaveLength(3);
    });
    expect(receivedByB).toEqual([offerEvent, answerEvent, iceEvent]);
    expect(warningsB).toHaveLength(0);

    // Wrong-key peer must reject all 3 with warnings and never deliver signals
    await vi.waitFor(() => {
      expect(warningsWrong).toHaveLength(3);
    });
    expect(receivedByWrong).toHaveLength(0);

    // Unencrypted peer receiving encrypted envelope must warn and ignore safely
    await vi.waitFor(() => {
      expect(warningsPlain).toHaveLength(3);
    });
    expect(receivedByPlain).toHaveLength(0);

    // 2. mailbox-notify MUST also be AES-256-GCM encrypted to prevent metadata leaks
    const notifyEvent: SignalingBroadcastEvent = {
      type: 'mailbox-notify',
      fromDeviceId: 'dev-a',
      sentAt: 1_700_000_000_000,
    };
    await transportA.sendSignal(notifyEvent);
    const notifyWire = sentWireMessages[3].payload as Record<string, unknown>;
    expect(notifyWire.encrypted).toBe(true);
    expect(typeof notifyWire.iv).toBe('string');
    expect(typeof notifyWire.ciphertext).toBe('string');
    await vi.waitFor(() => {
      expect(receivedByB).toHaveLength(4);
    });
    expect(receivedByB[3]).toEqual(notifyEvent);

    // 3. Plaintext downgrade attack sent by unencrypted peer to E2EE peer B must be rejected + warned
    await transportPlain.sendSignal({
      type: 'sdp-offer',
      fromDeviceId: 'dev-p',
      toDeviceId: 'dev-b',
      sdp: { type: 'offer', sdp: 'downgrade-plaintext-sdp' },
    });
    await vi.waitFor(() => {
      expect(warningsB.length).toBeGreaterThanOrEqual(1);
    });
    expect(receivedByB).toHaveLength(4);
    expect(warningsB[0]).toMatch(/không mã hóa E2EE|hạ cấp/i);

    // Channel stays healthy after rejected downgrade: subsequent encrypted signal still succeeds
    const validIceAfterAttack: SignalingBroadcastEvent = {
      type: 'ice-candidate',
      fromDeviceId: 'dev-a',
      toDeviceId: 'dev-b',
      candidate: { candidate: 'candidate:2 1 udp 1 10.0.0.2 12345 typ host' },
    };
    await transportA.sendSignal(validIceAfterAttack);
    await vi.waitFor(() => {
      expect(receivedByB).toHaveLength(5);
    });
    expect(receivedByB[4]).toEqual(validIceAfterAttack);

    await transportA.destroy();
    await transportB.destroy();
    await transportWrong.destroy();
    await transportPlain.destroy();
  });

  it('passes_aesKey_and_onWarn_from_SyncCoordinator_and_logs_e2ee_signaling_milestones', async () => {
    const db = createTestDb();
    await db.meta.put({ key: 'deviceId', value: '0000-e2ee-coord' });
    await db.meta.put({ key: 'deviceName', value: 'Laptop E2EE' });

    const pairingCode = '23456-789AR';
    const roomHash = await deriveRoomHash(pairingCode);
    await setPairing(
      { pairingCode, roomHash, pairedAt: 1000, autoSync: true },
      db
    );

    let receivedAesKey: CryptoKey | undefined;
    let receivedOnWarn: ((msg: string) => void) | undefined;

    const coordinator = new SyncCoordinator({
      db,
      supabase: createFakeSupabaseClient(),
      transportFactory: (params) => {
        receivedAesKey = params.aesKey;
        receivedOnWarn = params.onWarn;
        return {
          connect: async (h) => h.onStatus?.('SUBSCRIBED'),
          sendSignal: async () => {},
          destroy: async () => {},
        };
      },
      mailboxFactory: () => ({
        pushPending: async () => ({
          pushedNotes: 0,
          pushedFolders: 0,
          rowCount: 0,
        }),
        pullAndDelete: async () => ({
          processedRows: 0,
          skippedCorruptRows: 0,
          appliedNoteIds: [],
          newConflictIds: [],
        }),
      }),
      peerConnectionFactory: () =>
        new FakeRTCPeerConnection() as unknown as RTCPeerConnection,
      isOnline: () => true,
    });

    await coordinator.start();
    expect(receivedAesKey).toBeDefined();
    expect(typeof receivedOnWarn).toBe('function');

    const logsBeforeWarn = coordinator.getState().logs;
    expect(
      logsBeforeWarn.some(
        (l) =>
          l.tag === 'E2EE-SIGNALING' && l.message.includes('AES-256-GCM')
      )
    ).toBe(true);

    receivedOnWarn?.('Từ chối tín hiệu sdp-offer không mã hóa E2EE.');
    const logsAfterWarn = coordinator.getState().logs;
    expect(
      logsAfterWarn.some(
        (l) =>
          l.level === 'warn' &&
          l.tag === 'E2EE-SIGNALING' &&
          l.message.includes('sdp-offer')
      )
    ).toBe(true);

    await coordinator.destroy();
  });

  it('defaults_to_p2p_only_with_zero_mailbox_calls_until_opted_in', async () => {
    const db = createTestDb();
    await db.meta.put({ key: 'deviceId', value: '0000-p2p-only' });
    await db.meta.put({ key: 'deviceName', value: 'Secure Laptop' });

    const pushPending = vi.fn().mockResolvedValue({
      pushedNotes: 1,
      pushedFolders: 0,
      rowCount: 1,
    });
    const pullAndDelete = vi.fn().mockResolvedValue({
      processedRows: 0,
      skippedCorruptRows: 0,
      appliedNoteIds: [],
      newConflictIds: [],
    });

    let triggerPeers: ((peers: PeerPresenceInfo[]) => void) | undefined;
    const coordinator = new SyncCoordinator({
      db,
      supabase: createFakeSupabaseClient(),
      natFallbackTimeoutMs: 60,
      transportFactory: () => ({
        connect: async (h) => {
          triggerPeers = h.onPeersChanged;
          h.onStatus?.('SUBSCRIBED');
        },
        sendSignal: async () => {},
        destroy: async () => {},
      }),
      mailboxFactory: () => ({ pushPending, pullAndDelete }),
      peerConnectionFactory: () =>
        new FakeRTCPeerConnection() as unknown as RTCPeerConnection,
      isOnline: () => true,
    });

    await coordinator.start();
    const pairing = await coordinator.pairWithCode('23456-789AZ');
    expect(pairing.mailboxEnabled).toBe(false);

    await createNote({ title: 'Secret Local', content: 'Stay local' }, db);
    triggerPeers?.([
      { deviceId: 'ffff-remote', deviceName: 'Remote', joinedAt: 2000 },
    ]);

    await new Promise((r) => setTimeout(r, 150));
    expect(pushPending).not.toHaveBeenCalled();
    expect(pullAndDelete).not.toHaveBeenCalled();
    expect(coordinator.getState().mode).toBe('waiting');
    expect(
      coordinator.getState().logs.some((l) => l.tag === 'P2P-ONLY')
    ).toBe(true);

    // Explicit opt-in enables mailbox RPC fallback
    await coordinator.setMailboxEnabled(true);
    expect(pullAndDelete).toHaveBeenCalledTimes(1);
    await coordinator.syncNow();
    expect(pushPending).toHaveBeenCalledTimes(1);

    await coordinator.destroy();
  });

  it('blocks_sync_until_both_peers_approve_with_matching_sas', async () => {
    const dbA = createTestDb();
    const dbB = createTestDb();
    await dbA.meta.put({ key: 'deviceId', value: '0000-peer-a' });
    await dbA.meta.put({ key: 'deviceName', value: 'Laptop A' });
    await dbB.meta.put({ key: 'deviceId', value: 'ffff-peer-b' });
    await dbB.meta.put({ key: 'deviceName', value: 'Phone B' });

    await createNote({ title: 'Private Note A', content: 'Top secret' }, dbA);

    const bus = new InMemorySignalingBus();
    const pcsA: FakeRTCPeerConnection[] = [];
    const pcsB: FakeRTCPeerConnection[] = [];
    const approvalsA: Array<{ deviceId: string; sasCode: string }> = [];
    const approvalsB: Array<{ deviceId: string; sasCode: string }> = [];
    const roomHash = await deriveRoomHash('23456-789AP');

    const mgrA = new WebRTCManager({
      db: dbA,
      deviceId: '0000-peer-a',
      deviceName: 'Laptop A',
      roomHash,
      requirePeerApproval: true,
      isPeerTrusted: async () => false,
      onPeerApprovalRequired: (req) => approvalsA.push(req),
      transport: bus.createTransport({
        deviceId: '0000-peer-a',
        deviceName: 'Thiết bị từ xa',
        joinedAt: 1000,
      }),
      peerConnectionFactory: () => {
        const pc = new FakeRTCPeerConnection();
        pcsA.push(pc);
        return pc as unknown as RTCPeerConnection;
      },
      log: () => {},
    });

    const mgrB = new WebRTCManager({
      db: dbB,
      deviceId: 'ffff-peer-b',
      deviceName: 'Phone B',
      roomHash,
      requirePeerApproval: true,
      isPeerTrusted: async () => false,
      onPeerApprovalRequired: (req) => approvalsB.push(req),
      transport: bus.createTransport({
        deviceId: 'ffff-peer-b',
        deviceName: 'Thiết bị từ xa',
        joinedAt: 1001,
      }),
      peerConnectionFactory: () => {
        const pc = new FakeRTCPeerConnection();
        pcsB.push(pc);
        return pc as unknown as RTCPeerConnection;
      },
      log: () => {},
    });

    await mgrA.start();
    await mgrB.start();
    await new Promise((r) => setTimeout(r, 30));

    const dcA = pcsA[0].createdChannels[0];
    const dcB = new FakeDataChannel('meshnote-sync', true);
    pcsB[0].ondatachannel?.({
      channel: dcB as unknown as RTCDataChannel,
    } as RTCDataChannelEvent);
    dcA.openPair(dcB);

    await new Promise((r) => setTimeout(r, 50));

    // Before approval: BOTH received matching SAS code, and NO notes leaked to B
    expect(approvalsA).toHaveLength(1);
    expect(approvalsB).toHaveLength(1);
    expect(approvalsA[0].sasCode).toBe(approvalsB[0].sasCode);
    expect(await dbB.notes.count()).toBe(0);

    // Only one side approving is NOT enough
    expect(mgrA.approvePendingPeer('ffff-peer-b')).toBe(true);
    await new Promise((r) => setTimeout(r, 50));
    expect(await dbB.notes.count()).toBe(0);

    // Once both sides approve, sync succeeds cleanly
    expect(mgrB.approvePendingPeer('0000-peer-a')).toBe(true);
    await new Promise((r) => setTimeout(r, 80));
    const notesOnB = await dbB.notes.toArray();
    expect(notesOnB).toHaveLength(1);
    expect(notesOnB[0].title).toBe('Private Note A');

    await mgrA.destroy();
    await mgrB.destroy();
  });

  it('tracks_anonymous_presence_and_encrypts_mailbox_notify', async () => {
    const { deriveAesKey } = await import('../../crypto/e2ee');
    const aesKey = await deriveAesKey('23456-789AQ');
    const roomHash = await deriveRoomHash('23456-789AQ');

    const trackedPayloads: Array<Record<string, unknown>> = [];
    const sentFrames: Array<Record<string, unknown>> = [];
    const broadcastHandlers = new Map<
      string,
      Array<(msg: { payload: unknown }) => void>
    >();

    const fakeChannel = {
      on(type: string, filter: { event: string }, cb: (msg: { payload: unknown }) => void) {
        if (type === 'broadcast') {
          const list = broadcastHandlers.get(filter.event) ?? [];
          list.push(cb);
          broadcastHandlers.set(filter.event, list);
        }
        return fakeChannel;
      },
      subscribe(cb: (status: string) => void) {
        cb('SUBSCRIBED');
        return fakeChannel;
      },
      presenceState: () => ({}),
      track: async (payload: Record<string, unknown>) => {
        trackedPayloads.push(payload);
      },
      untrack: async () => {},
      unsubscribe: async () => {},
      send: async (frame: Record<string, unknown>) => {
        sentFrames.push(frame);
      },
    };

    const fakeSupabase = {
      channel: () => fakeChannel,
      removeChannel: async () => {},
    } as unknown as MailboxSupabaseLike;

    const warnings: string[] = [];
    const receivedSignals: SignalingBroadcastEvent[] = [];

    const transport = new SupabaseSignalingTransport({
      supabase: fakeSupabase,
      roomHash,
      localPresence: {
        deviceId: 'dev-secret-name',
        deviceName: 'Sangs Private Laptop',
        joinedAt: 1000,
      },
      aesKey,
      onWarn: (msg) => warnings.push(msg),
    });

    await transport.connect({
      onSignal: (ev) => receivedSignals.push(ev),
    });

    // Presence MUST NOT leak plaintext deviceName
    expect(trackedPayloads).toHaveLength(1);
    expect(trackedPayloads[0]).not.toHaveProperty('deviceName');
    expect(trackedPayloads[0].deviceId).toBe('dev-secret-name');

    // Outgoing mailbox-notify MUST be encrypted
    await transport.sendSignal({
      type: 'mailbox-notify',
      fromDeviceId: 'dev-secret-name',
      sentAt: 1234,
    });
    expect(sentFrames).toHaveLength(1);
    expect((sentFrames[0].payload as Record<string, unknown>).encrypted).toBe(
      true
    );

    // Incoming plaintext mailbox-notify MUST be rejected
    for (const cb of broadcastHandlers.get('mailbox-notify') ?? []) {
      cb({
        payload: {
          type: 'mailbox-notify',
          fromDeviceId: 'attacker',
          sentAt: 9999,
        },
      });
    }
    await new Promise((r) => setTimeout(r, 20));
    expect(receivedSignals).toHaveLength(0);
    expect(warnings.some((w) => w.includes('mailbox-notify'))).toBe(true);

    await transport.destroy();
  });
});
