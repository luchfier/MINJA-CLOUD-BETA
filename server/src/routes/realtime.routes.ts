// minja-cloud/server/src/routes/realtime.routes.ts
// Endpoint WebSocket Hub VPS-Direct (Zero Extra Supabase Egress):
// - POST /api/realtime/ticket  (One-time RAM ticket, 30s TTL, rate-limited 30/min)
// - GET  /api/kiosk/ws         (Booth WS authenticated strictly via headers x-booth-key & x-hardware-id)
// - GET  /api/portal/ws        (Portal WS authenticated via single-use ?ticket=)

import type { FastifyInstance, FastifyRequest } from 'fastify';
import { getEnv } from '../config/env.js';
import { resolvePortalPrincipal } from '../middleware/auth.middleware.js';
import { createRateLimiter } from '../middleware/rateLimit.middleware.js';
import { sendSuccess } from '../middleware/error.middleware.js';
import { KioskService, resolveBoothForRealtime } from '../services/kiosk.service.js';
import {
  mapPrismaVoucherToSyncItem,
  realtimeHub,
  type CloudVoucherSyncItem,
  type RealtimeSocket,
} from '../services/realtimeHub.service.js';
import { popRemoteCommands, queueRemoteCommand } from '../utils/remoteCommandQueue.util.js';

function sendAndClose(
  socket: any,
  code: number,
  reason: string,
  errorCode: string,
  message: string
): void {
  try {
    if (socket.readyState === 1) {
      socket.send(
        JSON.stringify({
          type: 'ERROR',
          code: errorCode,
          message,
        })
      );
    }
  } catch {
    // ignore
  }
  try {
    socket.close(code, reason);
  } catch {
    try {
      socket.terminate();
    } catch {
      // ignore
    }
  }
}

export async function realtimeRoutes(app: FastifyInstance): Promise<void> {
  const ticketRateLimiter = createRateLimiter({
    max: 30,
    timeWindowMs: 60 * 1000,
    keyPrefix: 'realtime-ticket',
    message: 'Terlalu banyak permintaan tiket WebSocket. Silakan tunggu sebentar.',
  });

  /**
   * POST /api/realtime/ticket
   * Menerbitkan tiket one-time RAM (TTL 30 detik) untuk handshake Portal WebSocket.
   */
  app.post(
    '/api/realtime/ticket',
    { preHandler: [ticketRateLimiter] },
    async (request, reply) => {
      const principal = await resolvePortalPrincipal(request);
      const { ticket, expiresInSeconds } = realtimeHub.issuePortalTicket(principal);
      sendSuccess(reply, {
        ticket,
        expiresInSeconds,
        wsPath: '/api/portal/ws',
      });
    }
  );

  /**
   * GET /api/kiosk/ws
   * Koneksi persisten WebSocket dari PC Booth (autentikasi HANYA via HTTP upgrade headers).
   * Fastify v5 + @fastify/websocket v11: handler menerima (socket, request).
   */
  app.get(
    '/api/kiosk/ws',
    { websocket: true } as any,
    (async (socket: RealtimeSocket, request: FastifyRequest) => {
    const rawKey = request.headers['x-booth-key'];
    const apiKey = typeof rawKey === 'string' ? rawKey.trim() : '';
    const rawHw = request.headers['x-hardware-id'];
    const hardwareId = typeof rawHw === 'string' ? rawHw.trim() : '';

    if (!apiKey) {
      sendAndClose(
        socket,
        4001,
        'UNAUTHORIZED',
        'UNAUTHORIZED',
        'Header X-Booth-Key wajib disertakan.'
      );
      return;
    }

    let authResult;
    try {
      authResult = await resolveBoothForRealtime(app.prisma, apiKey, hardwareId);
    } catch {
      sendAndClose(
        socket,
        4503,
        'SERVICE_UNAVAILABLE',
        'SERVICE_UNAVAILABLE',
        'Layanan autentikasi booth sedang sibuk.'
      );
      return;
    }

    if (!authResult.ok) {
      sendAndClose(
        socket,
        authResult.closeCode,
        authResult.code,
        authResult.code,
        authResult.message
      );
      return;
    }

    // Jika socket sudah keburu tertutup saat lookup DB selesai, hentikan agar tidak bocor di Map
    if (socket.readyState !== 1) {
      return;
    }

    const kiosk = authResult.kiosk;

    // 1 lightweight query saat connect saja (bukan saat ping/pong/status) untuk sinkronisasi voucher aktif
    let vouchers: CloudVoucherSyncItem[] = [];
    if (typeof (app.prisma as any)?.voucher?.findMany === 'function') {
      try {
        const now = new Date();
        const scopeOr: Array<Record<string, unknown>> = [
          { kioskId: kiosk.id },
          { kioskId: null, partnerId: null },
        ];
        if (kiosk.partnerId) {
          scopeOr.push({ kioskId: null, partnerId: kiosk.partnerId });
        }
        const rows = await app.prisma.voucher.findMany({
          where: {
            isActive: true,
            validUntil: { gt: now },
            OR: scopeOr,
          },
          take: 100,
          orderBy: { createdAt: 'desc' },
        });
        vouchers = rows.map((row) => mapPrismaVoucherToSyncItem(row));
      } catch {
        vouchers = [];
      }
    }

    // Guard ulang jika socket ditutup saat query voucher berlangsung
    if (socket.readyState !== 1) {
      return;
    }

    const env = getEnv();
    const initialSync: Record<string, unknown> = {
      kioskId: kiosk.id,
      code: kiosk.code,
      name: kiosk.name,
      location: kiosk.location,
      isLocked: kiosk.isLocked,
      lockReason: kiosk.lockReason || undefined,
      paperRemaining: kiosk.paperRemaining,
      paperRollCapacity: kiosk.paperRollCapacity,
      paperEpoch: KioskService.extractPaperEpoch(kiosk.disabledPackageIds) || undefined,
      isPaperTrackingEnabled:
        Array.isArray(kiosk.disabledPackageIds) &&
        kiosk.disabledPackageIds.includes('__CFG:PAPER_TRACKING_ON__'),
      r2PublicDomain:
        env.R2_PUBLIC_DOMAIN ||
        (env.S3_ENDPOINT ? 'https://tampung.minja.my.id' : undefined),
      vouchers,
    };

    realtimeHub.registerBoothSocket(
      {
        id: kiosk.id,
        code: kiosk.code,
        name: kiosk.name,
        partnerId: kiosk.partnerId ?? null,
      },
      socket,
      initialSync
    );

    // Kuras perintah offline RAM (reprint & remote command) langsung lewat WS begitu booth terhubung;
    // jika socket tertutup di tengah drain, kembalikan ke antrean offline agar tidak hilang.
    const queuedPrints = KioskService.popPrintCommands(kiosk.id);
    for (const cmd of queuedPrints) {
      const res = realtimeHub.sendCommandToBooth(kiosk.id, {
        id: cmd.id,
        command: 'REPRINT',
        payload: cmd as unknown as Record<string, unknown>,
        requestedBy: cmd.requestedBy,
        createdAt: cmd.createdAt,
      });
      if (!res.deliveredRealtime) {
        KioskService.enqueuePrintCommandOffline(kiosk.id, cmd);
      }
    }

    const queuedRemote = popRemoteCommands(kiosk.id);
    for (const cmd of queuedRemote) {
      const res = realtimeHub.sendCommandToBooth(kiosk.id, {
        id: cmd.id,
        command: cmd.type,
        payload: cmd as unknown as Record<string, unknown>,
        requestedBy: cmd.requestedBy,
        createdAt: cmd.createdAt,
      });
      if (!res.deliveredRealtime) {
        queueRemoteCommand(kiosk.id, cmd);
      }
    }
  }) as any
  );

  /**
   * GET /api/portal/ws?ticket=...
   * Koneksi persisten WebSocket dari Owner / Partner / Operator Portal.
   */
  app.get(
    '/api/portal/ws',
    { websocket: true } as any,
    (async (socket: RealtimeSocket, request: FastifyRequest) => {
    const query = (request.query || {}) as { ticket?: string };
    const rawTicket = typeof query.ticket === 'string' ? query.ticket : '';
    const principal = realtimeHub.consumePortalTicket(rawTicket);

    if (!principal) {
      sendAndClose(
        socket,
        4001,
        'INVALID_TICKET',
        'INVALID_TICKET',
        'Tiket WebSocket tidak valid, telah kedaluwarsa, atau sudah digunakan.'
      );
      return;
    }

    realtimeHub.registerPortalSocket(principal, socket);
  }) as any
  );
}
