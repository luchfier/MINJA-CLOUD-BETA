// frontend/src/pages/owner/utils/useOwnerRealtime.ts
// Encapsulates VPS-direct WebSocket realtime hub (usePortalRealtime), COMMAND_ACK,
// SESSION_EVENT debounced refresh, and on-demand BoothLiveLogDrawer streaming state.

import { useState, useEffect, useCallback, useRef } from 'react';
import { cloudApi } from '../../../services/cloudApi';
import { usePortalRealtime } from '../../../hooks/usePortalRealtime';
import {
  formatCommandAckFeedback,
  PortalCommandAckEvent,
  PortalSessionEvent,
  BoothLogsSnapshotEvent,
  BoothLogLineEvent,
  BoothLogStreamStoppedEvent,
  RemoteBoothLogEntry,
  FetchBoothLogsParams,
} from '../../../utils/portalRealtime';
import type { KioskItem } from '../../../types/api';
import type { ShowFeedbackFn } from './ownerHelpers';

export interface UseOwnerRealtimeOptions {
  token: string | null;
  kiosks: KioskItem[];
  setKiosks: React.Dispatch<React.SetStateAction<KioskItem[]>>;
  fetchAllData: () => Promise<void>;
  showFeedback: ShowFeedbackFn;
}

export function useOwnerRealtime({
  token,
  kiosks,
  setKiosks,
  fetchAllData,
  showFeedback,
}: UseOwnerRealtimeOptions) {
  // On-demand Booth Live Log Drawer states (max 300 streamed entries in browser RAM)
  const [activeLogKiosk, setActiveLogKiosk] = useState<KioskItem | null>(null);
  const [logSnapshot, setLogSnapshot] = useState<BoothLogsSnapshotEvent | null>(null);
  const [streamLines, setStreamLines] = useState<RemoteBoothLogEntry[]>([]);
  const [isLogStreaming, setIsLogStreaming] = useState(false);
  const [logStreamStopReason, setLogStreamStopReason] = useState<string | null>(null);
  const [isFetchingLogs, setIsFetchingLogs] = useState(false);

  const activeLogKioskIdRef = useRef<string | null>(null);
  const activeLogRequestIdRef = useRef<string | null>(null);
  const isLogStreamingRef = useRef(false);
  const stopLogStreamRef = useRef<(kioskId: string) => boolean>(() => false);
  const sessionRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const kiosksRef = useRef<KioskItem[]>(kiosks);
  const tokenRef = useRef<string | null>(token);
  const fetchAllDataRef = useRef<() => Promise<void>>(fetchAllData);

  useEffect(() => {
    isLogStreamingRef.current = isLogStreaming;
  }, [isLogStreaming]);

  useEffect(() => {
    kiosksRef.current = kiosks;
  }, [kiosks]);

  useEffect(() => {
    tokenRef.current = token;
  }, [token]);

  useEffect(() => {
    fetchAllDataRef.current = fetchAllData;
  }, [fetchAllData]);

  const handleCommandAck = useCallback(
    (ack: PortalCommandAckEvent) => {
      const boothCode = kiosksRef.current.find((k) => k.id === ack.kioskId)?.code;
      const fb = formatCommandAckFeedback(ack, boothCode);
      showFeedback(fb.type, fb.text);

      const cmd = String(ack.command || '').toUpperCase();
      if (cmd === 'LOCK' || cmd === 'UNLOCK' || cmd === 'REFILL_PAPER') {
        const activeToken = tokenRef.current;
        if (activeToken) {
          void cloudApi.getOwnerKiosks(activeToken).then((res) => {
            if (res.success && res.data && tokenRef.current === activeToken) {
              setKiosks(res.data);
            }
          });
        }
      }
    },
    [showFeedback, setKiosks]
  );

  const handleSessionEvent = useCallback(
    (ev: PortalSessionEvent) => {
      const boothCode = kiosksRef.current.find((k) => k.id === ev.kioskId)?.code || 'BOOTH';
      if (ev.event === 'PAYMENT_SETTLED') {
        const amountLabel =
          typeof ev.amount === 'number' && ev.amount > 0
            ? ` Rp ${ev.amount.toLocaleString('id-ID')}`
            : '';
        showFeedback('info', `[${boothCode}] Pembayaran masuk${amountLabel}.`);
      } else {
        showFeedback('info', `[${boothCode}] Sesi foto selesai.`);
      }

      if (sessionRefreshTimerRef.current !== null) {
        clearTimeout(sessionRefreshTimerRef.current);
      }
      sessionRefreshTimerRef.current = setTimeout(() => {
        sessionRefreshTimerRef.current = null;
        if (tokenRef.current) {
          void fetchAllDataRef.current();
        }
      }, 1500);
    },
    [showFeedback]
  );

  const handleLogsSnapshot = useCallback((snap: BoothLogsSnapshotEvent) => {
    if (!activeLogKioskIdRef.current || snap.kioskId !== activeLogKioskIdRef.current) return;
    if (!activeLogRequestIdRef.current || snap.requestId !== activeLogRequestIdRef.current) return;
    setLogSnapshot(snap);
    setIsFetchingLogs(false);
  }, []);

  const handleLogLine = useCallback((line: BoothLogLineEvent) => {
    if (!activeLogKioskIdRef.current || line.kioskId !== activeLogKioskIdRef.current) return;
    if (!line.entry) return;
    setStreamLines((prev) => {
      const next = [...prev, line.entry as RemoteBoothLogEntry];
      return next.length > 300 ? next.slice(next.length - 300) : next;
    });
  }, []);

  const handleLogStreamStopped = useCallback((ev: BoothLogStreamStoppedEvent) => {
    if (!activeLogKioskIdRef.current || ev.kioskId !== activeLogKioskIdRef.current) return;
    setIsLogStreaming(false);
    setLogStreamStopReason(ev.reason || 'STOPPED');
  }, []);

  const handleRealtimeError = useCallback(
    (err: { code: string; message: string }) => {
      if (err?.message) {
        showFeedback('error', err.message);
      }
    },
    [showFeedback]
  );

  const {
    wsStatus,
    liveBoothsById,
    fetchBoothLogs,
    startLogStream,
    keepaliveLogStream,
    stopLogStream,
  } = usePortalRealtime({
    token,
    enabled: Boolean(token),
    onCommandAck: handleCommandAck,
    onSessionEvent: handleSessionEvent,
    onLogsSnapshot: handleLogsSnapshot,
    onLogLine: handleLogLine,
    onLogStreamStopped: handleLogStreamStopped,
    onError: handleRealtimeError,
  });

  useEffect(() => {
    stopLogStreamRef.current = stopLogStream;
  }, [stopLogStream]);

  useEffect(() => {
    if (wsStatus !== 'connected') {
      setIsFetchingLogs(false);
      if (isLogStreamingRef.current) {
        setIsLogStreaming(false);
        setLogStreamStopReason('WS_DISCONNECTED');
      }
    }
  }, [wsStatus]);

  useEffect(() => {
    return () => {
      if (sessionRefreshTimerRef.current !== null) {
        clearTimeout(sessionRefreshTimerRef.current);
        sessionRefreshTimerRef.current = null;
      }
    };
  }, []);

  const resetRealtimeSessionState = useCallback(() => {
    if (sessionRefreshTimerRef.current !== null) {
      clearTimeout(sessionRefreshTimerRef.current);
      sessionRefreshTimerRef.current = null;
    }
    if (activeLogKioskIdRef.current && isLogStreamingRef.current) {
      isLogStreamingRef.current = false;
      stopLogStreamRef.current(activeLogKioskIdRef.current);
    }
    activeLogKioskIdRef.current = null;
    activeLogRequestIdRef.current = null;
    setActiveLogKiosk(null);
    setLogSnapshot(null);
    setStreamLines([]);
    setIsLogStreaming(false);
    setLogStreamStopReason(null);
    setIsFetchingLogs(false);
  }, []);

  const handleOpenLiveLogs = useCallback(
    (kiosk: KioskItem) => {
      if (
        activeLogKioskIdRef.current &&
        activeLogKioskIdRef.current !== kiosk.id &&
        isLogStreamingRef.current
      ) {
        isLogStreamingRef.current = false;
        stopLogStream(activeLogKioskIdRef.current);
      }
      activeLogKioskIdRef.current = kiosk.id;
      activeLogRequestIdRef.current = null;
      setActiveLogKiosk(kiosk);
      setLogSnapshot(null);
      setStreamLines([]);
      setIsLogStreaming(false);
      setLogStreamStopReason(null);
      setIsFetchingLogs(false);
    },
    [stopLogStream]
  );

  const handleCloseLiveLogs = useCallback(() => {
    if (activeLogKioskIdRef.current && isLogStreamingRef.current) {
      isLogStreamingRef.current = false;
      stopLogStream(activeLogKioskIdRef.current);
    }
    activeLogKioskIdRef.current = null;
    activeLogRequestIdRef.current = null;
    setActiveLogKiosk(null);
    setLogSnapshot(null);
    setStreamLines([]);
    setIsLogStreaming(false);
    setLogStreamStopReason(null);
    setIsFetchingLogs(false);
  }, [stopLogStream]);

  const handleFetchBoothLogs = useCallback(
    (params: FetchBoothLogsParams): boolean => {
      activeLogRequestIdRef.current = params.requestId;
      const sent = fetchBoothLogs(params);
      if (sent) {
        setIsFetchingLogs(true);
      } else {
        setIsFetchingLogs(false);
        showFeedback('error', 'WebSocket portal belum terhubung untuk menarik log booth.');
      }
      return sent;
    },
    [fetchBoothLogs, showFeedback]
  );

  const handleStartLogStream = useCallback(
    (kioskId: string): boolean => {
      const sent = startLogStream(kioskId);
      if (sent) {
        isLogStreamingRef.current = true;
        setIsLogStreaming(true);
        setLogStreamStopReason(null);
      } else {
        showFeedback('error', 'Gagal memulai live stream — WebSocket belum terhubung.');
      }
      return sent;
    },
    [startLogStream, showFeedback]
  );

  const handleStopLogStream = useCallback(
    (kioskId: string): boolean => {
      isLogStreamingRef.current = false;
      const sent = stopLogStream(kioskId);
      setIsLogStreaming(false);
      setLogStreamStopReason('OWNER_STOPPED');
      return sent;
    },
    [stopLogStream]
  );

  return {
    wsStatus,
    liveBoothsById,
    activeLogKiosk,
    logSnapshot,
    streamLines,
    isLogStreaming,
    logStreamStopReason,
    isFetchingLogs,
    keepaliveLogStream,
    handleOpenLiveLogs,
    handleCloseLiveLogs,
    handleFetchBoothLogs,
    handleStartLogStream,
    handleStopLogStream,
    resetRealtimeSessionState,
  };
}
