import { useCallback, useEffect, useRef, useState } from 'react';
import {
  generatePairingCode,
  parsePairingCodeFromHash,
} from '../crypto/pairingCode';
import {
  db,
  getCustomGeminiKey,
  getOrInitDeviceInfo,
  resetLocalWorkspace,
  setCustomGeminiKey,
  setDeviceName,
  type MeshNoteDB,
} from '../db/database';
import { resolveConflict } from '../sync/mergeEngine';
import {
  SyncCoordinator,
  type SyncCoordinatorState,
} from '../sync/syncCoordinator';
import type { ConflictResolution } from '../types/index';

const INITIAL_SYNC_STATE: SyncCoordinatorState = {
  mode: 'local',
  pairing: null,
  peerOnline: false,
  peerName: null,
  pendingApproval: null,
  conflictCount: 0,
  logs: [],
  lastSyncAt: null,
  isSyncing: false,
  syncRevision: 0,
};

export interface UseSyncOptions {
  database?: MeshNoteDB;
  onWorkspaceUpdated: () => Promise<void>;
  onHashPaired?: () => void;
}

export function useSync(options: UseSyncOptions) {
  const database = options.database ?? db;
  const { onWorkspaceUpdated } = options;

  const [deviceName, setDeviceNameState] = useState('MeshNote');
  const [customGeminiKey, setCustomGeminiKeyState] = useState<string | null>(
    null
  );
  const [syncState, setSyncState] =
    useState<SyncCoordinatorState>(INITIAL_SYNC_STATE);
  const [pendingHashPairingCode, setPendingHashPairingCode] = useState<
    string | null
  >(null);

  const coordinatorRef = useRef<SyncCoordinator | null>(null);
  const lastSyncMarkerRef = useRef<string>('');
  const onHashPairedRef = useRef(options.onHashPaired);

  onHashPairedRef.current = options.onHashPaired;

  useEffect(() => {
    let cancelled = false;

    if (!coordinatorRef.current) {
      coordinatorRef.current = new SyncCoordinator({ db: database });
    }
    const coordinator = coordinatorRef.current;

    const unsubscribe = coordinator.subscribe((nextState) => {
      if (!cancelled) {
        setSyncState(nextState);
      }
    });

    const handleHashPairing = async () => {
      if (typeof window === 'undefined') {
        return;
      }
      const hashCode = parsePairingCodeFromHash(window.location.hash);
      if (!hashCode || cancelled) {
        return;
      }
      // Clear URL hash immediately so secret never lingers in address bar/history
      window.history.replaceState(
        null,
        '',
        window.location.pathname + window.location.search
      );
      const currentCode = coordinator.getState().pairing?.pairingCode ?? null;
      if (currentCode === hashCode) {
        return;
      }
      if (!cancelled) {
        // Never silently auto-pair: require explicit user confirmation in SyncModal
        setPendingHashPairingCode(hashCode);
        onHashPairedRef.current?.();
      }
    };

    const initialize = async () => {
      const [deviceInfo, savedKey] = await Promise.all([
        getOrInitDeviceInfo(database),
        getCustomGeminiKey(database),
        onWorkspaceUpdated(),
      ]);

      if (cancelled) {
        return;
      }
      setDeviceNameState(deviceInfo.deviceName);
      setCustomGeminiKeyState(savedKey);

      await coordinator.start();
      if (!cancelled) {
        await handleHashPairing();
        await onWorkspaceUpdated();
      }
    };

    void initialize();

    const onHashChange = () => {
      void handleHashPairing();
    };
    window.addEventListener('hashchange', onHashChange);

    return () => {
      cancelled = true;
      window.removeEventListener('hashchange', onHashChange);
      unsubscribe();
      void coordinator.stop();
    };
  }, [database, onWorkspaceUpdated]);

  useEffect(() => {
    const latestSyncLog = [...syncState.logs]
      .reverse()
      .find(
        (entry) =>
          entry.tag === 'WEBRTC' ||
          entry.tag === 'MAILBOX' ||
          entry.tag === 'PAIRING'
      );

    const marker = [
      syncState.syncRevision,
      syncState.lastSyncAt ?? 'none',
      syncState.conflictCount,
      syncState.mode,
      syncState.pairing?.pairingCode ?? 'none',
      latestSyncLog?.id ?? 'none',
    ].join('|');

    if (!lastSyncMarkerRef.current) {
      lastSyncMarkerRef.current = marker;
      return;
    }

    if (lastSyncMarkerRef.current !== marker) {
      lastSyncMarkerRef.current = marker;
      void onWorkspaceUpdated();
    }
  }, [
    syncState.syncRevision,
    syncState.lastSyncAt,
    syncState.conflictCount,
    syncState.mode,
    syncState.pairing,
    syncState.logs,
    onWorkspaceUpdated,
  ]);

  const notifyLocalChange = useCallback(() => {
    coordinatorRef.current?.notifyLocalChange();
  }, []);

  const refreshConflictCount = useCallback(async () => {
    await coordinatorRef.current?.refreshConflictCount();
  }, []);

  const handleCreatePair = useCallback(async () => {
    const code = generatePairingCode();
    await coordinatorRef.current?.pairWithCode(code);
    await onWorkspaceUpdated();
  }, [onWorkspaceUpdated]);

  const handleJoinPair = useCallback(
    async (code: string) => {
      await coordinatorRef.current?.pairWithCode(code);
      await onWorkspaceUpdated();
    },
    [onWorkspaceUpdated]
  );

  const handleUnpair = useCallback(async () => {
    await coordinatorRef.current?.unpair();
    await onWorkspaceUpdated();
  }, [onWorkspaceUpdated]);

  const handleSyncNow = useCallback(async () => {
    await coordinatorRef.current?.syncNow();
    await onWorkspaceUpdated();
  }, [onWorkspaceUpdated]);

  const handleResolveConflict = useCallback(
    async (conflictId: string, resolution: ConflictResolution) => {
      await resolveConflict(database, conflictId, resolution);
      await onWorkspaceUpdated();
      await coordinatorRef.current?.refreshConflictCount();
      coordinatorRef.current?.notifyLocalChange();
    },
    [database, onWorkspaceUpdated]
  );

  const handleConfirmHashPair = useCallback(async () => {
    const code = pendingHashPairingCode;
    if (!code) {
      return;
    }
    await coordinatorRef.current?.pairWithCode(code);
    setPendingHashPairingCode(null);
    await onWorkspaceUpdated();
  }, [onWorkspaceUpdated, pendingHashPairingCode]);

  const handleDismissHashPair = useCallback(() => {
    setPendingHashPairingCode(null);
  }, []);

  const handleApprovePeer = useCallback(async () => {
    await coordinatorRef.current?.approvePendingPeer();
  }, []);

  const handleRejectPeer = useCallback(() => {
    coordinatorRef.current?.rejectPendingPeer();
  }, []);

  const handleToggleMailboxEnabled = useCallback(
    async (enabled: boolean) => {
      await coordinatorRef.current?.setMailboxEnabled(enabled);
      await onWorkspaceUpdated();
    },
    [onWorkspaceUpdated]
  );

  const handleResetDevice = useCallback(async () => {
    await coordinatorRef.current?.unpair();
    await resetLocalWorkspace(database);
    setPendingHashPairingCode(null);
    await onWorkspaceUpdated();
  }, [database, onWorkspaceUpdated]);

  const handleSaveSettings = useCallback(
    async (settings: {
      deviceName: string;
      customGeminiKey: string | null;
    }) => {
      const prevName = deviceName;
      await setDeviceName(settings.deviceName, database);
      await setCustomGeminiKey(settings.customGeminiKey, database);
      setDeviceNameState(settings.deviceName);
      setCustomGeminiKeyState(settings.customGeminiKey);

      if (settings.deviceName !== prevName && coordinatorRef.current) {
        await coordinatorRef.current.stop();
        await coordinatorRef.current.start();
      }
    },
    [database, deviceName]
  );

  return {
    syncState,
    deviceName,
    customGeminiKey,
    pendingHashPairingCode,
    handleCreatePair,
    handleJoinPair,
    handleUnpair,
    handleSyncNow,
    handleResolveConflict,
    handleConfirmHashPair,
    handleDismissHashPair,
    handleApprovePeer,
    handleRejectPeer,
    handleToggleMailboxEnabled,
    handleResetDevice,
    handleSaveSettings,
    notifyLocalChange,
    refreshConflictCount,
  };
}
