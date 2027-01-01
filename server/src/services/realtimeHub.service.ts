// minja-cloud/server/src/services/realtimeHub.service.ts
// VPS-Direct Zero-Egress Realtime WebSocket Hub
// - Zero new Supabase tables, zero extra Supabase egress on ping/pong/status/command/ACK/log relay
// - Zero booth log persistence on VPS disk, DB, or RAM arrays (strict Owner-only pass-through)
// - Enforces all 7 hard RAM guardrails

import crypto from 'node:crypto';
import { registerPortalAuthInvalidator } from '../middleware/auth.middleware.js';

export type RealtimeCommandType =
  | 'LOCK'
  | 'UNLOCK'
  | 'RESET_SESSION'
  | 'BYPASS_PAYMENT'
  | 'REPRINT'
  | 'REFILL_PAPER'
  | 'CONFIG_UPDATED'
  | 'VOUCHER_SYNC'
  | 'LICENSE_REVOKED'
  | 'KEY_ROTATED';

export type PortalRole = 'owner' | 'partner' | 'operator';

export interface PortalPrincipal {
  userId: string;
  role: PortalRole;
  partnerId?: string | null;
  kioskId?: string | null;
}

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

export interface CloudVoucherSyncItem {
  id: string;
  code: string;
  name: string;
  description?: string | null;
  discountType: 'percentage' | 'fixed';
  discountValue: number;
  maxDiscount?: number | null;
  minPurchase?: number;
  quota: number;
  usedCount: number;
  validFrom?: string;
  validUntil: string;
  applicablePackageIds?: string[];
  isActive: boolean;
  kioskId?: string | null;
  partnerId?: string | null;
}

export interface RealtimeCommandPayload {
  id: string;
  command: RealtimeCommandType;
  payload?: Record<string, unknown>;
  forceNow?: boolean;
  requestedBy?: string;
  createdAt?: string;
}

export interface RealtimeSessionEvent {
  event: 'SESSION_COMPLETED' | 'PAYMENT_SETTLED';
  kioskId: string;
  partnerId?: string | null;
  sessionId?: string | null;
  amount?: number;
}

/**
 * Structural WebSocket contract matching `ws` WebSocket provided by @fastify/websocket v11
 * without requiring separate @types/ws installation.
 */
export interface RealtimeSocket {
  readyState: number;
  bufferedAmount: number;
  send(data: string | Buffer): void;
  ping?(data?: unknown): void;
  close(code?: number, reason?: string): void;
  terminate(): void;
  on(event: string, listener: (...args: any[]) => void): any;
  removeListener?(event: string, listener: (...args: any[]) => void): any;
  off?(event: string, listener: (...args: any[]) => void): any;
}

export function mapPrismaVoucherToSyncItem(voucher: {
  id: string;
  code: string;
  name?: string | null;
  description?: string | null;
  discountType: string;
  discountValue: number;
  maxDiscount?: number | null;
  minSpend?: number | null;
  minPurchase?: number | null;
  usageLimit?: number | null;
  quota?: number | null;
  usedCount?: number | null;
  validFrom?: Date | string | null;
  validUntil: Date | string;
  applicablePackageIds?: string[];
  isActive: boolean;
  kioskId?: string | null;
  partnerId?: string | null;
}): CloudVoucherSyncItem {
  const toIso = (val: Date | string | null | undefined): string | undefined => {
    if (!val) return undefined;
    return val instanceof Date ? val.toISOString() : String(val);
  };
  return {
    id: voucher.id,
    code: voucher.code,
    name: voucher.name || voucher.code,
    description: voucher.description ?? undefined,
    discountType: voucher.discountType === 'fixed' ? 'fixed' : 'percentage',
    discountValue: Number(voucher.discountValue) || 0,
    maxDiscount: voucher.maxDiscount ?? null,
    minPurchase: Number(voucher.minPurchase ?? voucher.minSpend ?? 0),
    quota: Number(voucher.quota ?? voucher.usageLimit ?? 0),
    usedCount: Number(voucher.usedCount ?? 0),
    validFrom: toIso(voucher.validFrom),
    validUntil: toIso(voucher.validUntil) || new Date(0).toISOString(),
    applicablePackageIds: Array.isArray(voucher.applicablePackageIds)
      ? voucher.applicablePackageIds
      : undefined,
    isActive: Boolean(voucher.isActive),
    kioskId: voucher.kioskId ?? null,
    partnerId: voucher.partnerId ?? null,
  };
}

interface BoothSocketState {
  kioskId: string;
  code: string;
  name: string;
  partnerId: string | null;
  socket: RealtimeSocket;
  isAlive: boolean;
  disconnecting?: boolean;
  connectedAt: number;
}

interface PortalSocketState {
  principal: PortalPrincipal;
  socket: RealtimeSocket;
  isAlive: boolean;
  connectedAt: number;
}

interface TicketEntry {
  principal: PortalPrincipal;
  expiresAt: number;
}

interface PendingLogRequest {
  internalRequestId: string;
  clientRequestId: string;
  kioskId: string;
  ownerSocket: RealtimeSocket;
  expiresAt: number;
  timer: NodeJS.Timeout;
}

const WS_OPEN = 1;
const MAX_PORTAL_SOCKETS = 200;
const MAX_PORTAL_SOCKETS_PER_USER = 5;
const MAX_WS_TICKETS = 500;
const WS_TICKET_TTL_MS = 30_000;
const MAX_LIVE_BOOTH_STATES = 500;
const MAX_PENDING_LOG_REQUESTS = 100;
const PENDING_LOG_REQUEST_TTL_MS = 15_000;
const LOG_STREAM_IDLE_TIMEOUT_MS = 300_000; // 5 menit auto-stop
const LOG_BACKPRESSURE_LIMIT_BYTES = 128 * 1024; // 128 KB
const REAPER_INTERVAL_MS = 25_000;
const DISCONNECT_FLUSH_MS = 150;
const DISCONNECT_TERMINATE_FALLBACK_MS = 500;

function trimStr(val: unknown, maxLen: number): string | null | undefined {
  if (val === undefined) return undefined;
  if (val === null) return null;
  return String(val).slice(0, maxLen);
}

function unrefTimer(timer: NodeJS.Timeout): NodeJS.Timeout {
  if (typeof timer.unref === 'function') {
    timer.unref();
  }
  return timer;
}

export class RealtimeHubService {
  private readonly boothSockets = new Map<string, BoothSocketState>();
  private readonly portalSockets = new Map<RealtimeSocket, PortalSocketState>();
  private readonly portalSocketsByUser = new Map<string, RealtimeSocket[]>();
  private readonly tickets = new Map<string, TicketEntry>();
  private readonly liveBoothStates = new Map<string, LiveBoothState>();
  private readonly pendingLogRequests = new Map<string, PendingLogRequest>();
  // kioskId -> Map<ownerSocket, idleTimer>
  private readonly logStreamSubscribers = new Map<string, Map<RealtimeSocket, NodeJS.Timeout>>();
  private readonly disconnectTimers = new Set<NodeJS.Timeout>();
  private reaperTimer: NodeJS.Timeout | null = null;

  public static readonly MAX_PORTAL_SOCKETS = MAX_PORTAL_SOCKETS;
  public static readonly MAX_PORTAL_SOCKETS_PER_USER = MAX_PORTAL_SOCKETS_PER_USER;
  public static readonly MAX_WS_TICKETS = MAX_WS_TICKETS;
  public static readonly WS_TICKET_TTL_MS = WS_TICKET_TTL_MS;
  public static readonly MAX_LIVE_BOOTH_STATES = MAX_LIVE_BOOTH_STATES;
  public static readonly LOG_STREAM_IDLE_TIMEOUT_MS = LOG_STREAM_IDLE_TIMEOUT_MS;
  public static readonly LOG_BACKPRESSURE_LIMIT_BYTES = LOG_BACKPRESSURE_LIMIT_BYTES;
  public static readonly REAPER_INTERVAL_MS = REAPER_INTERVAL_MS;

  private safeSend(socket: RealtimeSocket, payload: unknown, checkBackpressure = false): boolean {
    if (!socket || socket.readyState !== WS_OPEN) return false;
    if (checkBackpressure && socket.bufferedAmount > LOG_BACKPRESSURE_LIMIT_BYTES) {
      return false;
    }
    try {
      socket.send(typeof payload === 'string' ? payload : JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  private safeTerminate(socket: RealtimeSocket): void {
    try {
      socket.terminate();
    } catch {
      try {
        socket.close();
      } catch {
        // ignore
      }
    }
  }

  private canPortalAccessBooth(
    principal: PortalPrincipal,
    kioskId: string,
    partnerId: string | null | undefined
  ): boolean {
    if (principal.role === 'owner') return true;
    if (principal.role === 'partner') {
      return Boolean(principal.partnerId && partnerId && principal.partnerId === partnerId);
    }
    if (principal.role === 'operator') {
      return Boolean(principal.kioskId && principal.kioskId === kioskId);
    }
    return false;
  }

  private setLiveBoothState(state: LiveBoothState): void {
    if (!this.liveBoothStates.has(state.kioskId) && this.liveBoothStates.size >= MAX_LIVE_BOOTH_STATES) {
      // Evict oldest offline entry first, otherwise oldest entry overall
      let evictKey: string | undefined;
      for (const [k, v] of this.liveBoothStates.entries()) {
        if (!v.online) {
          evictKey = k;
          break;
        }
      }
      if (evictKey === undefined) {
        evictKey = this.liveBoothStates.keys().next().value;
      }
      if (evictKey !== undefined) {
        this.liveBoothStates.delete(evictKey);
      }
    }
    // Refresh insertion order for FIFO/LRU-style eviction
    this.liveBoothStates.delete(state.kioskId);
    this.liveBoothStates.set(state.kioskId, state);
  }

  private broadcastToScopedPortals(
    kioskId: string,
    partnerId: string | null | undefined,
    message: Record<string, unknown>
  ): number {
    const serialized = JSON.stringify(message);
    let count = 0;
    for (const [socket, entry] of this.portalSockets.entries()) {
      if (!this.canPortalAccessBooth(entry.principal, kioskId, partnerId)) continue;
      if (this.safeSend(socket, serialized)) {
        count++;
      }
    }
    return count;
  }

  // ---------------------------------------------------------------------------
  // Ticket Management (RAM only, 0 DB queries, single-use, TTL 30s)
  // ---------------------------------------------------------------------------

  public issuePortalTicket(principal: PortalPrincipal): { ticket: string; expiresInSeconds: 30 } {
    const now = Date.now();
    // Prune expired tickets first
    for (const [tok, entry] of this.tickets.entries()) {
      if (entry.expiresAt <= now) {
        this.tickets.delete(tok);
      }
    }
    while (this.tickets.size >= MAX_WS_TICKETS) {
      const oldestKey = this.tickets.keys().next().value;
      if (oldestKey === undefined) break;
      this.tickets.delete(oldestKey);
    }

    const ticket = crypto.randomBytes(24).toString('base64url');
    this.tickets.set(ticket, {
      principal: {
        userId: principal.userId,
        role: principal.role,
        partnerId: principal.partnerId ?? null,
        kioskId: principal.kioskId ?? null,
      },
      expiresAt: now + WS_TICKET_TTL_MS,
    });
    return { ticket, expiresInSeconds: 30 };
  }

  public consumePortalTicket(ticket: string): PortalPrincipal | null {
    if (!ticket || typeof ticket !== 'string') return null;
    const trimmed = ticket.trim();
    const entry = this.tickets.get(trimmed);
    if (!entry) return null;
    // Atomic single-use delete before expiry check
    this.tickets.delete(trimmed);
    if (entry.expiresAt <= Date.now()) {
      return null;
    }
    return entry.principal;
  }

  // ---------------------------------------------------------------------------
  // Booth Socket Lifecycle (Single active socket per kioskId)
  // ---------------------------------------------------------------------------

  public registerBoothSocket(
    kiosk: { id: string; code: string; name: string; partnerId: string | null },
    socket: RealtimeSocket,
    initialSyncPayload?: Record<string, unknown>
  ): void {
    const kioskId = kiosk.id;
    const prev = this.boothSockets.get(kioskId);
    if (prev && prev.socket !== socket) {
      // Replace immediately before terminating old socket so delayed close cannot evict the new one
      // AND preserve logStreamSubscribers so active Owner live tail resumes on the new socket.
      this.boothSockets.delete(kioskId);
      this.safeTerminate(prev.socket);

      // Fail any in-flight FETCH_LOGS sent to the previous socket so Owners do not hang 15s
      for (const [internalId, req] of this.pendingLogRequests.entries()) {
        if (req.kioskId === kioskId) {
          clearTimeout(req.timer);
          this.pendingLogRequests.delete(internalId);
          this.safeSend(req.ownerSocket, {
            type: 'BOOTH_LOGS_SNAPSHOT',
            kioskId,
            requestId: req.clientRequestId,
            entries: [],
            error: 'Booth terhubung ulang, silakan muat ulang log.',
          });
        }
      }
    }

    const state: BoothSocketState = {
      kioskId,
      code: kiosk.code,
      name: kiosk.name,
      partnerId: kiosk.partnerId ?? null,
      socket,
      isAlive: true,
      connectedAt: Date.now(),
    };
    this.boothSockets.set(kioskId, state);

    const existingLive = this.liveBoothStates.get(kioskId);
    const liveState: LiveBoothState = {
      kioskId,
      code: kiosk.code,
      name: kiosk.name,
      partnerId: kiosk.partnerId ?? null,
      online: true,
      transport: 'ws',
      screen: existingLive?.screen || 'IDLE',
      activeSessionId: existingLive?.activeSessionId ?? null,
      printerStatus: existingLive?.printerStatus ?? null,
      cameraStatus: existingLive?.cameraStatus ?? null,
      paperRemaining:
        typeof initialSyncPayload?.paperRemaining === 'number'
          ? initialSyncPayload.paperRemaining
          : existingLive?.paperRemaining ?? null,
      appVersion: existingLive?.appVersion ?? null,
      errorSummary: null,
      lastSeenAt: new Date().toISOString(),
    };
    this.setLiveBoothState(liveState);

    socket.on('pong', () => {
      if (this.boothSockets.get(kioskId)?.socket === socket) {
        state.isAlive = true;
      }
    });

    socket.on('message', (raw: unknown) => {
      if (this.boothSockets.get(kioskId)?.socket !== socket) return;
      this.handleBoothMessage(state, raw);
    });

    socket.on('error', () => {
      // Swallow socket errors so uncaught emitter crashes never kill VPS process
    });

    socket.on('close', () => {
      this.cleanupBoothSocket(kioskId, socket);
    });

    this.safeSend(socket, {
      type: 'WELCOME_ACK',
      kioskId,
      code: kiosk.code,
      name: kiosk.name,
      serverTime: new Date().toISOString(),
      initialSync: initialSyncPayload ?? {},
    });

    // If any Owner already had an active live log stream subscribed for this booth, resume it immediately
    const activeSubs = this.logStreamSubscribers.get(kioskId);
    if (activeSubs && activeSubs.size > 0) {
      this.safeSend(socket, {
        type: 'LOG_STREAM_START',
        kioskId,
      });
    }

    this.broadcastToScopedPortals(kioskId, state.partnerId, {
      type: 'BOOTH_STATUS',
      booth: liveState,
    });
  }

  private cleanupBoothSocket(kioskId: string, socket: RealtimeSocket): void {
    const active = this.boothSockets.get(kioskId);
    // Crucial race guard: ignore close event from an already-replaced socket
    if (!active || active.socket !== socket) return;

    this.boothSockets.delete(kioskId);

    // Clear all pending log snapshot requests targeted at this booth
    for (const [internalId, req] of this.pendingLogRequests.entries()) {
      if (req.kioskId === kioskId) {
        clearTimeout(req.timer);
        this.pendingLogRequests.delete(internalId);
        this.safeSend(req.ownerSocket, {
          type: 'BOOTH_LOGS_SNAPSHOT',
          kioskId,
          requestId: req.clientRequestId,
          entries: [],
          error: 'Booth terputus sebelum log diterima.',
        });
      }
    }

    // Stop & clean up all active log streams for this booth
    const subs = this.logStreamSubscribers.get(kioskId);
    if (subs) {
      this.logStreamSubscribers.delete(kioskId);
      for (const [ownerSock, timer] of subs.entries()) {
        clearTimeout(timer);
        this.safeSend(ownerSock, {
          type: 'BOOTH_LOG_STREAM_STOPPED',
          kioskId,
          reason: 'BOOTH_DISCONNECTED',
        });
      }
    }

    const prevLive = this.liveBoothStates.get(kioskId);
    const offlineState: LiveBoothState = {
      kioskId,
      code: active.code,
      name: active.name,
      partnerId: active.partnerId,
      online: false,
      transport: 'offline',
      screen: 'OFFLINE',
      activeSessionId: null,
      printerStatus: prevLive?.printerStatus ?? null,
      cameraStatus: prevLive?.cameraStatus ?? null,
      paperRemaining: prevLive?.paperRemaining ?? null,
      appVersion: prevLive?.appVersion ?? null,
      errorSummary: prevLive?.errorSummary ?? null,
      lastSeenAt: new Date().toISOString(),
    };
    this.setLiveBoothState(offlineState);

    this.broadcastToScopedPortals(kioskId, active.partnerId, {
      type: 'BOOTH_STATUS',
      booth: offlineState,
    });
  }

  private parseMessage(raw: unknown): Record<string, any> | null {
    let text = '';
    if (typeof raw === 'string') {
      text = raw;
    } else if (Buffer.isBuffer(raw)) {
      text = raw.toString('utf8');
    } else if (Array.isArray(raw)) {
      text = Buffer.concat(raw as Buffer[]).toString('utf8');
    } else if (raw instanceof ArrayBuffer) {
      text = Buffer.from(raw).toString('utf8');
    } else {
      return null;
    }
    if (!text || text.length > 64 * 1024) return null;
    try {
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  private handleBoothMessage(state: BoothSocketState, raw: unknown): void {
    if (state.disconnecting) return;
    const msg = this.parseMessage(raw);
    if (!msg || typeof msg.type !== 'string') return;

    const { kioskId, partnerId } = state;

    switch (msg.type) {
      case 'PING': {
        this.safeSend(state.socket, { type: 'PONG', serverTime: new Date().toISOString() });
        return;
      }

      case 'STATUS_UPDATE': {
        const prev = this.liveBoothStates.get(kioskId);
        const next: LiveBoothState = {
          kioskId,
          code: state.code,
          name: state.name,
          partnerId,
          online: true,
          transport: 'ws',
          screen: trimStr(msg.screen, 48) || prev?.screen || 'IDLE',
          activeSessionId:
            msg.activeSessionId !== undefined
              ? trimStr(msg.activeSessionId, 80) ?? null
              : prev?.activeSessionId ?? null,
          printerStatus:
            msg.printerStatus !== undefined
              ? trimStr(msg.printerStatus, 48) ?? null
              : prev?.printerStatus ?? null,
          cameraStatus:
            msg.cameraStatus !== undefined
              ? trimStr(msg.cameraStatus, 48) ?? null
              : prev?.cameraStatus ?? null,
          paperRemaining:
            typeof msg.paperRemaining === 'number' && Number.isFinite(msg.paperRemaining)
              ? Math.max(0, Math.round(msg.paperRemaining))
              : prev?.paperRemaining ?? null,
          appVersion:
            msg.appVersion !== undefined
              ? trimStr(msg.appVersion, 32) ?? null
              : prev?.appVersion ?? null,
          errorSummary:
            msg.errorSummary !== undefined
              ? trimStr(msg.errorSummary, 240) ?? null
              : prev?.errorSummary ?? null,
          lastSeenAt: new Date().toISOString(),
        };
        this.setLiveBoothState(next);
        this.broadcastToScopedPortals(kioskId, partnerId, {
          type: 'BOOTH_STATUS',
          booth: next,
        });
        return;
      }

      case 'COMMAND_ACK': {
        const commandId = trimStr(msg.commandId, 120);
        if (!commandId) return;
        this.broadcastToScopedPortals(kioskId, partnerId, {
          type: 'COMMAND_ACK',
          kioskId,
          partnerId,
          commandId,
          command: trimStr(msg.command, 40) ?? undefined,
          status: trimStr(msg.status, 24) || 'ok',
          message: trimStr(msg.message, 300) ?? undefined,
          data: msg.data && typeof msg.data === 'object' ? msg.data : undefined,
          ackedAt: new Date().toISOString(),
        });
        return;
      }

      case 'LOGS_SNAPSHOT': {
        // Strict pass-through to requesting Owner socket ONLY — zero disk, zero DB, zero RAM history
        const internalRequestId = trimStr(msg.requestId, 120);
        if (!internalRequestId) return;
        const pending = this.pendingLogRequests.get(internalRequestId);
        if (!pending || pending.kioskId !== kioskId) return;
        this.pendingLogRequests.delete(internalRequestId);
        clearTimeout(pending.timer);
        if (pending.expiresAt <= Date.now()) return;

        const ownerEntry = this.portalSockets.get(pending.ownerSocket);
        if (!ownerEntry || ownerEntry.principal.role !== 'owner') return;

        this.safeSend(pending.ownerSocket, {
          type: 'BOOTH_LOGS_SNAPSHOT',
          kioskId,
          requestId: pending.clientRequestId,
          entries: Array.isArray(msg.entries) ? msg.entries : [],
          totalMatched: typeof msg.totalMatched === 'number' ? msg.totalMatched : undefined,
          truncated: typeof msg.truncated === 'boolean' ? msg.truncated : undefined,
          totalBytes: typeof msg.totalBytes === 'number' ? msg.totalBytes : undefined,
          error: trimStr(msg.error, 200) ?? undefined,
        });
        return;
      }

      case 'LOG_LINE': {
        // Strict pass-through to subscribed Owner sockets with 128 KB backpressure drop guardrail
        const subs = this.logStreamSubscribers.get(kioskId);
        if (!subs || subs.size === 0) return;

        const linePayload = JSON.stringify({
          type: 'BOOTH_LOG_LINE',
          kioskId,
          entry: msg.entry ?? msg.line ?? msg.payload ?? null,
          receivedAt: new Date().toISOString(),
        });

        for (const ownerSock of subs.keys()) {
          const entry = this.portalSockets.get(ownerSock);
          if (!entry || entry.principal.role !== 'owner') continue;
          // Backpressure guardrail: drop line instead of queueing in VPS RAM
          this.safeSend(ownerSock, linePayload, true);
        }
        return;
      }

      default:
        return;
    }
  }

  // ---------------------------------------------------------------------------
  // Portal Socket Lifecycle (Hard caps: 200 global, 5 per user)
  // ---------------------------------------------------------------------------

  public registerPortalSocket(principal: PortalPrincipal, socket: RealtimeSocket): boolean {
    // Prune dead references before checking global cap
    for (const [sock, entry] of this.portalSockets.entries()) {
      if (sock.readyState !== WS_OPEN) {
        this.cleanupPortalSocket(sock, entry.principal.userId);
      }
    }

    const userKey = `${principal.role}:${principal.userId}`;
    const existingList = this.portalSocketsByUser.get(userKey) || [];
    while (existingList.length >= MAX_PORTAL_SOCKETS_PER_USER) {
      const oldest = existingList.shift();
      if (oldest && oldest !== socket) {
        this.cleanupPortalSocket(oldest, principal.userId, principal.role);
        this.safeTerminate(oldest);
      }
    }

    if (this.portalSockets.size >= MAX_PORTAL_SOCKETS) {
      try {
        socket.close(4008, 'SERVER_FULL');
      } catch {
        this.safeTerminate(socket);
      }
      return false;
    }

    const state: PortalSocketState = {
      principal: {
        userId: principal.userId,
        role: principal.role,
        partnerId: principal.partnerId ?? null,
        kioskId: principal.kioskId ?? null,
      },
      socket,
      isAlive: true,
      connectedAt: Date.now(),
    };

    this.portalSockets.set(socket, state);
    existingList.push(socket);
    this.portalSocketsByUser.set(userKey, existingList);

    socket.on('pong', () => {
      if (this.portalSockets.get(socket) === state) {
        state.isAlive = true;
      }
    });

    socket.on('message', (raw: unknown) => {
      if (this.portalSockets.get(socket) !== state) return;
      this.handlePortalMessage(state, raw);
    });

    socket.on('error', () => {
      // ignore
    });

    socket.on('close', () => {
      this.cleanupPortalSocket(socket, state.principal.userId, state.principal.role);
    });

    const scopedLiveBooths: LiveBoothState[] = [];
    for (const booth of this.liveBoothStates.values()) {
      if (this.canPortalAccessBooth(state.principal, booth.kioskId, booth.partnerId)) {
        scopedLiveBooths.push(booth);
      }
    }

    this.safeSend(socket, {
      type: 'PORTAL_HELLO',
      role: state.principal.role,
      serverTime: new Date().toISOString(),
      liveBooths: scopedLiveBooths,
    });

    return true;
  }

  private cleanupPortalSocket(
    socket: RealtimeSocket,
    userId: string,
    role?: PortalRole
  ): void {
    const existing = this.portalSockets.get(socket);
    const resolvedRole = role ?? existing?.principal.role;
    this.portalSockets.delete(socket);

    if (resolvedRole) {
      const userKey = `${resolvedRole}:${userId}`;
      const list = this.portalSocketsByUser.get(userKey);
      if (list) {
        const nextList = list.filter((s) => s !== socket);
        if (nextList.length === 0) {
          this.portalSocketsByUser.delete(userKey);
        } else {
          this.portalSocketsByUser.set(userKey, nextList);
        }
      }
    }

    // Clear pending log requests issued by this socket
    for (const [reqId, req] of this.pendingLogRequests.entries()) {
      if (req.ownerSocket === socket) {
        clearTimeout(req.timer);
        this.pendingLogRequests.delete(reqId);
      }
    }

    // Stop any log stream subscriptions owned by this socket
    for (const [kioskId, subs] of this.logStreamSubscribers.entries()) {
      const timer = subs.get(socket);
      if (!timer) continue;
      clearTimeout(timer);
      subs.delete(socket);
      if (subs.size === 0) {
        this.logStreamSubscribers.delete(kioskId);
        const booth = this.boothSockets.get(kioskId);
        if (booth) {
          this.safeSend(booth.socket, {
            type: 'LOG_STREAM_STOP',
            kioskId,
            reason: 'NO_SUBSCRIBERS',
          });
        }
      }
    }
  }

  private removeLogStreamSubscriber(kioskId: string, ownerSocket: RealtimeSocket, reason: string): void {
    const subs = this.logStreamSubscribers.get(kioskId);
    if (!subs) return;
    const timer = subs.get(ownerSocket);
    if (!timer) return;
    clearTimeout(timer);
    subs.delete(ownerSocket);
    if (subs.size === 0) {
      this.logStreamSubscribers.delete(kioskId);
      const booth = this.boothSockets.get(kioskId);
      if (booth) {
        this.safeSend(booth.socket, {
          type: 'LOG_STREAM_STOP',
          kioskId,
          reason,
        });
      }
    }
  }

  private handlePortalMessage(state: PortalSocketState, raw: unknown): void {
    const msg = this.parseMessage(raw);
    if (!msg || typeof msg.type !== 'string') return;

    if (msg.type === 'PING') {
      this.safeSend(state.socket, { type: 'PONG', serverTime: new Date().toISOString() });
      return;
    }

    if (
      msg.type === 'FETCH_LOGS' ||
      msg.type === 'LOG_STREAM_START' ||
      msg.type === 'LOG_STREAM_KEEPALIVE' ||
      msg.type === 'LOG_STREAM_STOP'
    ) {
      // Strictly Owner-only!
      if (state.principal.role !== 'owner') {
        this.safeSend(state.socket, {
          type: 'ERROR',
          code: 'FORBIDDEN',
          message: 'Akses log booth hanya untuk Owner.',
        });
        return;
      }

      const kioskId = trimStr(msg.kioskId, 120);
      if (!kioskId) {
        this.safeSend(state.socket, {
          type: 'ERROR',
          code: 'VALIDATION_ERROR',
          message: 'kioskId wajib disertakan.',
        });
        return;
      }

      if (msg.type === 'FETCH_LOGS') {
        const clientRequestId =
          trimStr(msg.requestId, 120) ||
          `logreq_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
        const booth = this.boothSockets.get(kioskId);
        if (!booth || booth.disconnecting || booth.socket.readyState !== WS_OPEN) {
          this.safeSend(state.socket, {
            type: 'BOOTH_LOGS_SNAPSHOT',
            kioskId,
            requestId: clientRequestId,
            entries: [],
            error: 'Booth sedang offline.',
          });
          return;
        }

        // Enforce cap on pendingLogRequests
        const now = Date.now();
        for (const [id, req] of this.pendingLogRequests.entries()) {
          if (req.expiresAt <= now) {
            clearTimeout(req.timer);
            this.pendingLogRequests.delete(id);
          }
        }
        while (this.pendingLogRequests.size >= MAX_PENDING_LOG_REQUESTS) {
          const oldestId = this.pendingLogRequests.keys().next().value;
          if (oldestId === undefined) break;
          const oldest = this.pendingLogRequests.get(oldestId);
          if (oldest) clearTimeout(oldest.timer);
          this.pendingLogRequests.delete(oldestId);
        }

        // Use server-generated internalRequestId so two Owner tabs with identical requestId never collide
        const internalRequestId = `srvlog_${crypto.randomBytes(12).toString('base64url')}`;
        const timer = unrefTimer(
          setTimeout(() => {
            const pending = this.pendingLogRequests.get(internalRequestId);
            if (!pending) return;
            this.pendingLogRequests.delete(internalRequestId);
            this.safeSend(pending.ownerSocket, {
              type: 'BOOTH_LOGS_SNAPSHOT',
              kioskId,
              requestId: pending.clientRequestId,
              entries: [],
              error: 'Permintaan log booth kehabisan waktu (timeout).',
            });
          }, PENDING_LOG_REQUEST_TTL_MS)
        );

        this.pendingLogRequests.set(internalRequestId, {
          internalRequestId,
          clientRequestId,
          kioskId,
          ownerSocket: state.socket,
          expiresAt: now + PENDING_LOG_REQUEST_TTL_MS,
          timer,
        });

        const limit =
          typeof msg.limit === 'number' && Number.isFinite(msg.limit)
            ? Math.max(1, Math.min(100, Math.round(msg.limit)))
            : undefined;
        const level = trimStr(msg.level, 16) ?? undefined;
        const category = trimStr(msg.category, 40) ?? undefined;
        const search = trimStr(msg.search, 120) ?? undefined;

        this.safeSend(booth.socket, {
          type: 'FETCH_LOGS',
          requestId: internalRequestId,
          ...(limit !== undefined ? { limit } : {}),
          ...(level ? { level } : {}),
          ...(category ? { category } : {}),
          ...(search ? { search } : {}),
        });
        return;
      }

      if (msg.type === 'LOG_STREAM_START' || msg.type === 'LOG_STREAM_KEEPALIVE') {
        const booth = this.boothSockets.get(kioskId);
        if (!booth || booth.disconnecting || booth.socket.readyState !== WS_OPEN) {
          this.safeSend(state.socket, {
            type: 'BOOTH_LOG_STREAM_STOPPED',
            kioskId,
            reason: 'BOOTH_OFFLINE',
          });
          return;
        }

        let subs = this.logStreamSubscribers.get(kioskId);
        const isFirstSubscriber = !subs || subs.size === 0;
        if (!subs) {
          subs = new Map<RealtimeSocket, NodeJS.Timeout>();
          this.logStreamSubscribers.set(kioskId, subs);
        }

        const prevTimer = subs.get(state.socket);
        if (prevTimer) clearTimeout(prevTimer);

        const idleTimer = unrefTimer(
          setTimeout(() => {
            this.removeLogStreamSubscriber(kioskId, state.socket, 'IDLE_TIMEOUT');
            this.safeSend(state.socket, {
              type: 'BOOTH_LOG_STREAM_STOPPED',
              kioskId,
              reason: 'IDLE_TIMEOUT',
            });
          }, LOG_STREAM_IDLE_TIMEOUT_MS)
        );
        subs.set(state.socket, idleTimer);

        if (isFirstSubscriber || msg.type === 'LOG_STREAM_KEEPALIVE') {
          this.safeSend(booth.socket, {
            type: 'LOG_STREAM_START',
            kioskId,
          });
        }
        return;
      }

      if (msg.type === 'LOG_STREAM_STOP') {
        this.removeLogStreamSubscriber(kioskId, state.socket, 'OWNER_STOPPED');
        return;
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Server Push APIs (0 Extra DB Queries)
  // ---------------------------------------------------------------------------

  public isBoothConnected(kioskId: string): boolean {
    const booth = this.boothSockets.get(kioskId);
    return Boolean(booth && !booth.disconnecting && booth.socket.readyState === WS_OPEN);
  }

  public getLiveBoothState(kioskId: string): LiveBoothState | undefined {
    return this.liveBoothStates.get(kioskId);
  }

  public updateBoothPartner(kioskId: string, newPartnerId: string | null): void {
    const booth = this.boothSockets.get(kioskId);
    if (booth) {
      booth.partnerId = newPartnerId ?? null;
    }
    const live = this.liveBoothStates.get(kioskId);
    if (live) {
      const updatedLive: LiveBoothState = {
        ...live,
        partnerId: newPartnerId ?? null,
        lastSeenAt: new Date().toISOString(),
      };
      this.setLiveBoothState(updatedLive);
      this.broadcastToScopedPortals(kioskId, updatedLive.partnerId, {
        type: 'BOOTH_STATUS',
        booth: updatedLive,
      });
    }
  }

  public detachPartnerBooths(partnerId: string): void {
    if (!partnerId) return;
    for (const booth of this.boothSockets.values()) {
      if (booth.partnerId === partnerId) {
        booth.partnerId = null;
      }
    }
    for (const [kioskId, live] of this.liveBoothStates.entries()) {
      if (live.partnerId === partnerId) {
        const updatedLive: LiveBoothState = {
          ...live,
          partnerId: null,
          lastSeenAt: new Date().toISOString(),
        };
        this.liveBoothStates.set(kioskId, updatedLive);
        this.broadcastToScopedPortals(kioskId, null, {
          type: 'BOOTH_STATUS',
          booth: updatedLive,
        });
      }
    }
  }

  public disconnectPortalPrincipals(filter: { userId?: string; partnerId?: string }): number {
    if (!filter.userId && !filter.partnerId) return 0;
    const toDisconnect: Array<{ socket: RealtimeSocket; userId: string; role: PortalRole }> = [];
    for (const [sock, entry] of this.portalSockets.entries()) {
      const matchUser = Boolean(filter.userId && entry.principal.userId === filter.userId);
      const matchPartner = Boolean(filter.partnerId && entry.principal.partnerId === filter.partnerId);
      if (matchUser || matchPartner) {
        toDisconnect.push({ socket: sock, userId: entry.principal.userId, role: entry.principal.role });
      }
    }
    for (const target of toDisconnect) {
      this.cleanupPortalSocket(target.socket, target.userId, target.role);
      try {
        target.socket.close(4001, 'AUTH_REVOKED');
      } catch {
        this.safeTerminate(target.socket);
      }
      const fallbackTimer = unrefTimer(
        setTimeout(() => {
          this.disconnectTimers.delete(fallbackTimer);
          if (target.socket.readyState !== 3) {
            this.safeTerminate(target.socket);
          }
        }, DISCONNECT_TERMINATE_FALLBACK_MS)
      );
      this.disconnectTimers.add(fallbackTimer);
    }
    return toDisconnect.length;
  }

  public sendCommandToBooth(
    kioskId: string,
    cmd: RealtimeCommandPayload
  ): { deliveredRealtime: boolean } {
    const booth = this.boothSockets.get(kioskId);
    if (!booth || booth.disconnecting || booth.socket.readyState !== WS_OPEN) {
      return { deliveredRealtime: false };
    }
    const ok = this.safeSend(booth.socket, {
      type: 'COMMAND',
      id: cmd.id,
      command: cmd.command,
      payload: cmd.payload ?? {},
      forceNow: Boolean(cmd.forceNow),
      requestedBy: cmd.requestedBy,
      createdAt: cmd.createdAt || new Date().toISOString(),
    });
    return { deliveredRealtime: ok };
  }

  public disconnectBooth(kioskId: string, code = 4001, reason = 'DISCONNECTED'): void {
    const booth = this.boothSockets.get(kioskId);
    if (!booth) return;
    // Immediately mark disconnecting so nothing slips out during the flush window
    booth.disconnecting = true;
    const targetSocket = booth.socket;
    const timer = unrefTimer(
      setTimeout(() => {
        this.disconnectTimers.delete(timer);
        if (this.boothSockets.get(kioskId)?.socket !== targetSocket) return;
        this.cleanupBoothSocket(kioskId, targetSocket);
        try {
          targetSocket.close(code, reason);
        } catch {
          this.safeTerminate(targetSocket);
        }
        const terminateFallback = unrefTimer(
          setTimeout(() => {
            this.disconnectTimers.delete(terminateFallback);
            if (targetSocket.readyState !== 3) {
              this.safeTerminate(targetSocket);
            }
          }, DISCONNECT_TERMINATE_FALLBACK_MS)
        );
        this.disconnectTimers.add(terminateFallback);
      }, DISCONNECT_FLUSH_MS)
    );
    this.disconnectTimers.add(timer);
  }

  public broadcastVoucherSync(
    action: 'UPSERT' | 'DELETE',
    voucher: CloudVoucherSyncItem
  ): number {
    const serialized = JSON.stringify({
      type: 'VOUCHER_SYNC',
      action,
      voucher,
      syncedAt: new Date().toISOString(),
    });
    let delivered = 0;

    if (voucher.kioskId) {
      const target = this.boothSockets.get(voucher.kioskId);
      if (target && !target.disconnecting && this.safeSend(target.socket, serialized)) {
        delivered++;
      }
      return delivered;
    }

    for (const booth of this.boothSockets.values()) {
      if (booth.disconnecting) continue;
      if (voucher.partnerId && booth.partnerId !== voucher.partnerId) {
        continue;
      }
      if (this.safeSend(booth.socket, serialized)) {
        delivered++;
      }
    }
    return delivered;
  }

  public broadcastSessionEvent(event: RealtimeSessionEvent): void {
    if (!event.kioskId) return;
    const resolvedPartnerId =
      event.partnerId !== undefined
        ? event.partnerId
        : this.liveBoothStates.get(event.kioskId)?.partnerId ??
          this.boothSockets.get(event.kioskId)?.partnerId ??
          null;

    this.broadcastToScopedPortals(event.kioskId, resolvedPartnerId, {
      type: 'SESSION_EVENT',
      event: event.event,
      kioskId: event.kioskId,
      partnerId: resolvedPartnerId,
      sessionId: event.sessionId ?? null,
      amount: event.amount,
      timestamp: new Date().toISOString(),
    });
  }

  /**
   * Menyiarkan notifikasi ringan UPDATE_AVAILABLE ke seluruh booth online di RAM VPS (0 egress Supabase).
   */
  public broadcastReleaseNotice(payload: { channel: 'stable' | 'beta'; version?: string }): number {
    let notifiedCount = 0;
    const msg = {
      type: 'UPDATE_AVAILABLE',
      channel: payload.channel,
      version: payload.version || null,
      timestamp: new Date().toISOString(),
    };
    for (const [, state] of this.boothSockets.entries()) {
      if (this.safeSend(state.socket, msg, true)) {
        notifiedCount += 1;
      }
    }
    return notifiedCount;
  }

  // ---------------------------------------------------------------------------
  // Zombie Reaper & Clean Shutdown
  // ---------------------------------------------------------------------------

  public start(): void {
    if (this.reaperTimer) return;
    this.reaperTimer = unrefTimer(
      setInterval(() => {
        const now = Date.now();
        // Prune expired tickets
        for (const [tok, entry] of this.tickets.entries()) {
          if (entry.expiresAt <= now) {
            this.tickets.delete(tok);
          }
        }

        // Sweep booth sockets
        for (const [kioskId, state] of this.boothSockets.entries()) {
          if (!state.isAlive) {
            const sock = state.socket;
            this.cleanupBoothSocket(kioskId, sock);
            this.safeTerminate(sock);
            continue;
          }
          state.isAlive = false;
          try {
            if (typeof state.socket.ping === 'function') {
              state.socket.ping();
            } else {
              state.isAlive = true;
            }
          } catch {
            const sock = state.socket;
            this.cleanupBoothSocket(kioskId, sock);
            this.safeTerminate(sock);
          }
        }

        // Sweep portal sockets
        for (const [sock, state] of this.portalSockets.entries()) {
          if (!state.isAlive) {
            this.cleanupPortalSocket(sock, state.principal.userId, state.principal.role);
            this.safeTerminate(sock);
            continue;
          }
          state.isAlive = false;
          try {
            if (typeof sock.ping === 'function') {
              sock.ping();
            } else {
              state.isAlive = true;
            }
          } catch {
            this.cleanupPortalSocket(sock, state.principal.userId, state.principal.role);
            this.safeTerminate(sock);
          }
        }
      }, REAPER_INTERVAL_MS)
    );
  }

  public stop(): void {
    if (this.reaperTimer) {
      clearInterval(this.reaperTimer);
      this.reaperTimer = null;
    }

    for (const timer of this.disconnectTimers) {
      clearTimeout(timer);
    }
    this.disconnectTimers.clear();

    for (const req of this.pendingLogRequests.values()) {
      clearTimeout(req.timer);
    }
    this.pendingLogRequests.clear();

    for (const subs of this.logStreamSubscribers.values()) {
      for (const timer of subs.values()) {
        clearTimeout(timer);
      }
    }
    this.logStreamSubscribers.clear();

    for (const booth of this.boothSockets.values()) {
      this.safeTerminate(booth.socket);
    }
    this.boothSockets.clear();

    for (const sock of this.portalSockets.keys()) {
      this.safeTerminate(sock);
    }
    this.portalSockets.clear();
    this.portalSocketsByUser.clear();
    this.tickets.clear();
    this.liveBoothStates.clear();
  }

  public resetForTesting(): void {
    this.stop();
  }
}

export const realtimeHub = new RealtimeHubService();

registerPortalAuthInvalidator((filter) => {
  realtimeHub.disconnectPortalPrincipals(filter);
});

/**
 * Error handler untuk @fastify/websocket:
 * - Untuk WS_ERR_UNSUPPORTED_MESSAGE_LENGTH (>64KB), biarkan ws menyelesaikan flush close frame 1009
 *   (defaultErrorHandler milik @fastify/websocket memanggil terminate() terlalu cepat -> 1006).
 * - Error tak terduga lainnya langsung di-terminate tanpa spam log.
 */
export function realtimeWebsocketErrorHandler(error: any, socket: RealtimeSocket): void {
  if (error?.code === 'WS_ERR_UNSUPPORTED_MESSAGE_LENGTH') {
    return;
  }
  try {
    socket.terminate();
  } catch {
    // ignore
  }
}
