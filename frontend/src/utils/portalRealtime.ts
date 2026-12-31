// frontend/src/utils/portalRealtime.ts
// Pure helpers & wire protocol types for VPS-Direct Portal WebSocket Realtime Hub

export type PortalWsConnectionState = 'connected' | 'connecting' | 'disconnected';

export type PortalRole = 'owner' | 'partner' | 'operator';

export interface LiveBoothState {
  kioskId: string;
  code: string;
  name: string;
  partnerId: string | null;
  online: boolean;
  transport: 'ws' | 'offline';
  screen: string;
  activeSessionId?: string | null;
  printerStatus?: string | null;
  cameraStatus?: string | null;
  paperRemaining?: number | null;
  appVersion?: string | null;
  errorSummary?: string | null;
  lastSeenAt: string;
}

export interface PortalCommandAckEvent {
  type: 'COMMAND_ACK';
  kioskId: string;
  partnerId: string | null;
  commandId: string;
  command?: string;
  status: 'executed' | 'deferred' | 'failed' | string;
  message?: string;
  data?: Record<string, unknown>;
  ackedAt: string;
}

export interface PortalSessionEvent {
  type: 'SESSION_EVENT';
  event: 'SESSION_COMPLETED' | 'PAYMENT_SETTLED';
  kioskId: string;
  partnerId?: string | null;
  sessionId?: string | null;
  amount?: number;
  timestamp: string;
}

export interface RemoteBoothLogEntry {
  id: string;
  ts: string;
  wib?: string;
  level: string;
  category: string;
  source?: string;
  message: string;
  sessionId?: string;
  code?: string;
  repeatCount?: number;
  stack?: string;
}

export interface BoothLogsSnapshotEvent {
  type: 'BOOTH_LOGS_SNAPSHOT';
  kioskId: string;
  requestId: string;
  entries: RemoteBoothLogEntry[];
  totalMatched?: number;
  truncated?: boolean;
  totalBytes?: number;
  error?: string;
}

export interface BoothLogLineEvent {
  type: 'BOOTH_LOG_LINE';
  kioskId: string;
  entry: RemoteBoothLogEntry | null;
  receivedAt: string;
}

export interface BoothLogStreamStoppedEvent {
  type: 'BOOTH_LOG_STREAM_STOPPED';
  kioskId: string;
  reason: string;
}

export interface PortalWsErrorEvent {
  type: 'ERROR';
  code: string;
  message: string;
}

export interface FetchBoothLogsParams {
  kioskId: string;
  requestId: string;
  limit?: number;
  level?: string;
  category?: string;
  search?: string;
}

export interface RealtimeTicketResponse {
  ticket: string;
  expiresInSeconds: number;
  wsPath: string;
}

/**
 * Derive a secure Portal WebSocket URL from API base URL, server wsPath, and one-time ticket.
 * Never embeds JWTs — only the short-lived single-use ticket.
 */
export function derivePortalWebSocketUrl(
  apiBaseUrl: string,
  wsPath: string,
  ticket: string
): string | null {
  const trimmedTicket = String(ticket || '').trim();
  const trimmedPath = String(wsPath || '').trim();
  if (!trimmedTicket || !trimmedPath) return null;
  // Require a root-relative path and block protocol-relative redirects (e.g. "//evil.com")
  if (!trimmedPath.startsWith('/') || trimmedPath.startsWith('//')) return null;

  const rawBase = String(apiBaseUrl || '').trim();
  let originUrl: URL;
  try {
    if (/^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(rawBase)) {
      originUrl = new URL(rawBase);
    } else if (typeof window !== 'undefined' && window.location?.origin) {
      originUrl = new URL(rawBase || '/', window.location.origin);
    } else {
      return null;
    }
  } catch {
    return null;
  }

  let wsProtocol: 'wss:' | 'ws:';
  if (originUrl.protocol === 'https:' || originUrl.protocol === 'wss:') {
    wsProtocol = 'wss:';
  } else if (originUrl.protocol === 'http:' || originUrl.protocol === 'ws:') {
    wsProtocol = 'ws:';
  } else {
    return null;
  }

  let targetUrl: URL;
  try {
    targetUrl = new URL(trimmedPath, originUrl.origin);
  } catch {
    return null;
  }

  if (targetUrl.host !== originUrl.host) return null;

  targetUrl.hash = '';
  targetUrl.searchParams.delete('ticket');
  const existingQuery = targetUrl.searchParams.toString();
  const encodedTicket = encodeURIComponent(trimmedTicket);
  const query = existingQuery ? `${existingQuery}&ticket=${encodedTicket}` : `ticket=${encodedTicket}`;

  return `${wsProtocol}//${targetUrl.host}${targetUrl.pathname}?${query}`;
}

export function formatKioskScreenLabel(
  screen?: string | null
): { label: string; tone: 'idle' | 'active' | 'offline' } {
  const raw = String(screen || '').trim();
  const normalized = raw.toUpperCase();

  switch (normalized) {
    case 'WELCOME':
    case 'IDLE':
      return { label: 'Standby', tone: 'idle' };
    case 'PACKAGE':
      return { label: 'Pilih Paket', tone: 'active' };
    case 'PAYMENT':
      return { label: 'Pembayaran', tone: 'active' };
    case 'CAMERA':
      return { label: 'Sesi Kamera', tone: 'active' };
    case 'EDITOR':
      return { label: 'Edit Frame', tone: 'active' };
    case 'ADD_PRINT':
      return { label: 'Pilih Cetak', tone: 'active' };
    case 'DELIVERY':
      return { label: 'Cetak & Galeri', tone: 'active' };
    case 'MAINTENANCE':
      return { label: 'Maintenance', tone: 'offline' };
    case 'OFFLINE':
    case '':
      return { label: 'Offline', tone: 'offline' };
    default:
      return { label: raw, tone: 'active' };
  }
}

const COMMAND_LABELS: Record<string, string> = {
  LOCK: 'Kunci Booth',
  UNLOCK: 'Buka Kunci Booth',
  RESET_SESSION: 'Reset Sesi',
  BYPASS_PAYMENT: 'Bypass Pembayaran',
  REPRINT: 'Cetak Ulang',
  REFILL_PAPER: 'Sinkron Kertas',
  CONFIG_UPDATED: 'Pembaruan Konfigurasi',
  VOUCHER_SYNC: 'Sinkron Voucher',
  LICENSE_REVOKED: 'Pencabutan Lisensi',
  KEY_ROTATED: 'Rotasi API Key',
};

export function formatCommandAckFeedback(
  ack: PortalCommandAckEvent,
  boothLabel?: string
): { type: 'success' | 'info' | 'error'; text: string } {
  const cmdKey = String(ack.command || '').toUpperCase();
  const cmdLabel = COMMAND_LABELS[cmdKey] || (ack.command ? ack.command : 'Perintah');
  const prefix = boothLabel ? `[${boothLabel}] ` : '';
  const detail = ack.message && ack.message.trim() ? ` (${ack.message.trim()})` : '';
  const status = String(ack.status || '').toLowerCase();

  if (status === 'executed' || status === 'ok') {
    return {
      type: 'success',
      text: `${prefix}${cmdLabel} berhasil dijalankan booth${detail}.`,
    };
  }
  if (status === 'deferred') {
    return {
      type: 'info',
      text: `${prefix}${cmdLabel} ditunda sampai sesi pelanggan selesai${detail}.`,
    };
  }
  if (status === 'failed') {
    return {
      type: 'error',
      text: `${prefix}${cmdLabel} gagal dieksekusi booth${detail}.`,
    };
  }
  return {
    type: 'info',
    text: `${prefix}${cmdLabel}: ${ack.message?.trim() || ack.status}.`,
  };
}
