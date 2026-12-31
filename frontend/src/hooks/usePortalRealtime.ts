// frontend/src/hooks/usePortalRealtime.ts
// Reusable leak-free WebSocket hook for Owner / Partner / Operator portals.
// Connects via single-use ticket (POST /api/realtime/ticket -> wss://.../api/portal/ws?ticket=...).

import { useState, useEffect, useRef, useCallback } from 'react';
import { cloudApi, getApiBaseUrl } from '../services/cloudApi';
import {
  derivePortalWebSocketUrl,
  LiveBoothState,
  PortalCommandAckEvent,
  PortalSessionEvent,
  BoothLogsSnapshotEvent,
  BoothLogLineEvent,
  BoothLogStreamStoppedEvent,
  PortalWsErrorEvent,
  PortalWsConnectionState,
  FetchBoothLogsParams,
} from '../utils/portalRealtime';

const RECONNECT_BACKOFF_MS = [1500, 3000, 6000, 12000, 30000];

export interface UsePortalRealtimeOptions {
  token: string | null;
  enabled?: boolean;
  onCommandAck?: (ack: PortalCommandAckEvent) => void;
  onSessionEvent?: (ev: PortalSessionEvent) => void;
  onLogsSnapshot?: (snap: BoothLogsSnapshotEvent) => void;
  onLogLine?: (line: BoothLogLineEvent) => void;
  onLogStreamStopped?: (ev: BoothLogStreamStoppedEvent) => void;
  onError?: (err: PortalWsErrorEvent) => void;
}

export interface UsePortalRealtimeResult {
  wsStatus: PortalWsConnectionState;
  liveBoothsById: Record<string, LiveBoothState>;
  fetchBoothLogs: (params: FetchBoothLogsParams) => boolean;
  startLogStream: (kioskId: string) => boolean;
  keepaliveLogStream: (kioskId: string) => boolean;
  stopLogStream: (kioskId: string) => boolean;
}

export function usePortalRealtime(options: UsePortalRealtimeOptions): UsePortalRealtimeResult {
  const {
    token,
    enabled = true,
    onCommandAck,
    onSessionEvent,
    onLogsSnapshot,
    onLogLine,
    onLogStreamStopped,
    onError,
  } = options;

  const [wsStatus, setWsStatus] = useState<PortalWsConnectionState>('disconnected');
  const [liveBoothsById, setLiveBoothsById] = useState<Record<string, LiveBoothState>>({});

  // Store callbacks in refs so inline callbacks never tear down or reconnect the socket
  const onCommandAckRef = useRef(onCommandAck);
  const onSessionEventRef = useRef(onSessionEvent);
  const onLogsSnapshotRef = useRef(onLogsSnapshot);
  const onLogLineRef = useRef(onLogLine);
  const onLogStreamStoppedRef = useRef(onLogStreamStopped);
  const onErrorRef = useRef(onError);

  useEffect(() => {
    onCommandAckRef.current = onCommandAck;
    onSessionEventRef.current = onSessionEvent;
    onLogsSnapshotRef.current = onLogsSnapshot;
    onLogLineRef.current = onLogLine;
    onLogStreamStoppedRef.current = onLogStreamStopped;
    onErrorRef.current = onError;
  }, [onCommandAck, onSessionEvent, onLogsSnapshot, onLogLine, onLogStreamStopped, onError]);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectAttemptRef = useRef(0);

  const sendJson = useCallback((payload: Record<string, unknown>): boolean => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    try {
      ws.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }, []);

  const fetchBoothLogs = useCallback(
    (params: FetchBoothLogsParams): boolean => {
      if (!params.kioskId || !params.requestId) return false;
      const payload: Record<string, unknown> = {
        type: 'FETCH_LOGS',
        kioskId: params.kioskId,
        requestId: params.requestId,
      };
      if (typeof params.limit === 'number') payload.limit = params.limit;
      if (params.level) payload.level = params.level;
      if (params.category) payload.category = params.category;
      if (params.search) payload.search = params.search;
      return sendJson(payload);
    },
    [sendJson]
  );

  const startLogStream = useCallback(
    (kioskId: string): boolean => {
      if (!kioskId) return false;
      return sendJson({ type: 'LOG_STREAM_START', kioskId });
    },
    [sendJson]
  );

  const keepaliveLogStream = useCallback(
    (kioskId: string): boolean => {
      if (!kioskId) return false;
      return sendJson({ type: 'LOG_STREAM_KEEPALIVE', kioskId });
    },
    [sendJson]
  );

  const stopLogStream = useCallback(
    (kioskId: string): boolean => {
      if (!kioskId) return false;
      return sendJson({ type: 'LOG_STREAM_STOP', kioskId });
    },
    [sendJson]
  );

  useEffect(() => {
    let isCancelled = false;
    let stoppedByAuth = false;
    let invalidTicketRetried = false;
    reconnectAttemptRef.current = 0;

    const clearReconnectTimer = () => {
      if (reconnectTimerRef.current !== null) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
    };

    const closeActiveSocket = () => {
      const active = wsRef.current;
      wsRef.current = null;
      if (active) {
        try {
          active.close(1000, 'CLIENT_CLOSED');
        } catch {
          // ignore close errors
        }
      }
    };

    if (!token || !enabled) {
      clearReconnectTimer();
      closeActiveSocket();
      reconnectAttemptRef.current = 0;
      setLiveBoothsById({});
      setWsStatus('disconnected');
      return undefined;
    }

    const scheduleReconnect = () => {
      if (isCancelled || stoppedByAuth) return;
      clearReconnectTimer();
      const idx = Math.min(reconnectAttemptRef.current, RECONNECT_BACKOFF_MS.length - 1);
      const baseDelay = RECONNECT_BACKOFF_MS[idx];
      reconnectAttemptRef.current += 1;
      const jitter = Math.floor(Math.random() * 450);
      reconnectTimerRef.current = setTimeout(() => {
        reconnectTimerRef.current = null;
        void connect();
      }, baseDelay + jitter);
    };

    const connect = async () => {
      if (isCancelled || stoppedByAuth) return;
      closeActiveSocket();
      setWsStatus('connecting');

      const ticketRes = await cloudApi.requestRealtimeTicket(token);
      if (isCancelled) return;

      if (!ticketRes.success || !ticketRes.data?.ticket || !ticketRes.data?.wsPath) {
        if (!ticketRes.success && ticketRes.error?.code === 'UNAUTHORIZED') {
          stoppedByAuth = true;
          setWsStatus('disconnected');
          return;
        }
        setWsStatus('disconnected');
        scheduleReconnect();
        return;
      }

      const wsUrl = derivePortalWebSocketUrl(
        getApiBaseUrl(),
        ticketRes.data.wsPath,
        ticketRes.data.ticket
      );
      if (!wsUrl) {
        setWsStatus('disconnected');
        scheduleReconnect();
        return;
      }

      let ws: WebSocket;
      try {
        ws = new WebSocket(wsUrl);
      } catch {
        setWsStatus('disconnected');
        scheduleReconnect();
        return;
      }

      wsRef.current = ws;

      ws.onopen = () => {
        if (isCancelled || wsRef.current !== ws) {
          try {
            ws.close(1000, 'STALE_SOCKET');
          } catch {
            // ignore
          }
          return;
        }
        reconnectAttemptRef.current = 0;
        invalidTicketRetried = false;
        setWsStatus('connected');
      };

      ws.onmessage = (event) => {
        if (isCancelled || wsRef.current !== ws) return;
        if (typeof event.data !== 'string') return;
        let msg: Record<string, any>;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }
        if (!msg || typeof msg.type !== 'string') return;

        switch (msg.type) {
          case 'PORTAL_HELLO': {
            const nextMap: Record<string, LiveBoothState> = {};
            if (Array.isArray(msg.liveBooths)) {
              for (const b of msg.liveBooths as LiveBoothState[]) {
                if (b && typeof b.kioskId === 'string') {
                  nextMap[b.kioskId] = b;
                }
              }
            }
            setLiveBoothsById(nextMap);
            break;
          }
          case 'BOOTH_STATUS': {
            const booth = msg.booth as LiveBoothState | undefined;
            if (booth && typeof booth.kioskId === 'string') {
              setLiveBoothsById((prev) => ({
                ...prev,
                [booth.kioskId]: booth,
              }));
            }
            break;
          }
          case 'COMMAND_ACK':
            onCommandAckRef.current?.(msg as PortalCommandAckEvent);
            break;
          case 'SESSION_EVENT':
            onSessionEventRef.current?.(msg as PortalSessionEvent);
            break;
          case 'BOOTH_LOGS_SNAPSHOT':
            onLogsSnapshotRef.current?.(msg as BoothLogsSnapshotEvent);
            break;
          case 'BOOTH_LOG_LINE':
            onLogLineRef.current?.(msg as BoothLogLineEvent);
            break;
          case 'BOOTH_LOG_STREAM_STOPPED':
            onLogStreamStoppedRef.current?.(msg as BoothLogStreamStoppedEvent);
            break;
          case 'ERROR':
            onErrorRef.current?.(msg as PortalWsErrorEvent);
            break;
          default:
            break;
        }
      };

      ws.onerror = () => {
        // Error details are intentionally suppressed; onclose handles status & backoff
      };

      ws.onclose = (event) => {
        const wasActive = wsRef.current === ws;
        if (wasActive) {
          wsRef.current = null;
        }
        if (isCancelled || !wasActive) return;
        setWsStatus('disconnected');
        setLiveBoothsById({});
        if (event.code === 4001) {
          const reason = String(event.reason || '').toUpperCase();
          if (reason === 'INVALID_TICKET' && !invalidTicketRetried) {
            invalidTicketRetried = true;
            scheduleReconnect();
            return;
          }
          stoppedByAuth = true;
          return;
        }
        scheduleReconnect();
      };
    };

    void connect();

    return () => {
      isCancelled = true;
      clearReconnectTimer();
      closeActiveSocket();
      setWsStatus('disconnected');
      setLiveBoothsById({});
    };
  }, [token, enabled]);

  return {
    wsStatus,
    liveBoothsById,
    fetchBoothLogs,
    startLogStream,
    keepaliveLogStream,
    stopLogStream,
  };
}
