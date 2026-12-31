// tests/realtime-hub.test.ts
// Pengujian Offline Komprehensif Fase 1A: VPS-Direct Realtime WebSocket Hub
// 100% Offline (tanpa Supabase live), memakai Fastify + @fastify/websocket + real ws client pada 127.0.0.1:0

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import websocket from '@fastify/websocket';
import WebSocket from 'ws';
import { reloadEnv } from '../src/config/env.js';
import { globalErrorHandler } from '../src/middleware/error.middleware.js';
import { invalidateBoothAuthCache, invalidatePartnerAuthCache, invalidateOperatorAuthCache } from '../src/middleware/auth.middleware.js';
import { signCustomToken } from '../src/utils/auth.util.js';
import { buildCloudApp } from '../src/app.js';
import { realtimeRoutes } from '../src/routes/realtime.routes.js';
import { kioskRoutes } from '../src/routes/kiosk.routes.js';
import { ownerRoutes } from '../src/routes/owner.routes.js';
import { partnerRoutes } from '../src/routes/partner.routes.js';
import { operatorRoutes } from '../src/routes/operator.routes.js';
import { KioskService, invalidateKioskHeartbeatCache, resolveBoothForRealtime } from '../src/services/kiosk.service.js';
import { PartnerService } from '../src/services/partner.service.js';
import { VoucherService } from '../src/services/voucher.service.js';
import {
  RealtimeHubService,
  realtimeHub,
  realtimeWebsocketErrorHandler,
  type CloudVoucherSyncItem,
} from '../src/services/realtimeHub.service.js';
import { clearRemoteCommands, popRemoteCommands } from '../src/utils/remoteCommandQueue.util.js';

process.env['DATABASE_URL'] = 'postgresql://postgres:postgres@localhost:5432/minja_test';
process.env['JWT_SECRET'] = 'test-realtime-hub-secret-key-at-least-32-chars';
process.env['NODE_ENV'] = 'test';
process.env['LOG_LEVEL'] = 'silent';
reloadEnv();

interface MockKioskRecord {
  id: string;
  code: string;
  name: string;
  location: string;
  apiKey: string;
  partnerId: string | null;
  status: string;
  hardwareId: string | null;
  isLocked: boolean;
  lockReason: string | null;
  paperRemaining: number;
  paperRollCapacity: number;
  disabledPackageIds: string[];
  printerStatus: string | null;
  cameraStatus: string | null;
  appVersion: string | null;
  ipAddress: string | null;
  lastHeartbeat: Date | null;
}

function createMockDb() {
  const kiosks: MockKioskRecord[] = [
    {
      id: 'kiosk-a1',
      code: 'MJA-A1',
      name: 'Booth Alpha 1',
      location: 'Mall Alpha Lt 1',
      apiKey: 'key-a1',
      partnerId: 'partner-a',
      status: 'ONLINE',
      hardwareId: 'HW-A1',
      isLocked: false,
      lockReason: null,
      paperRemaining: 300,
      paperRollCapacity: 400,
      disabledPackageIds: ['__CFG:PAPER_TRACKING_ON__'],
      printerStatus: 'READY',
      cameraStatus: 'READY',
      appVersion: '2.1.0',
      ipAddress: '127.0.0.1',
      lastHeartbeat: new Date(),
    },
    {
      id: 'kiosk-a2',
      code: 'MJA-A2',
      name: 'Booth Alpha 2',
      location: 'Mall Alpha Lt 2',
      apiKey: 'key-a2',
      partnerId: 'partner-a',
      status: 'ONLINE',
      hardwareId: 'HW-A2',
      isLocked: false,
      lockReason: null,
      paperRemaining: 250,
      paperRollCapacity: 400,
      disabledPackageIds: [],
      printerStatus: 'READY',
      cameraStatus: 'READY',
      appVersion: '2.1.0',
      ipAddress: '127.0.0.1',
      lastHeartbeat: new Date(),
    },
    {
      id: 'kiosk-b1',
      code: 'MJA-B1',
      name: 'Booth Beta 1',
      location: 'Mall Beta Lt 1',
      apiKey: 'key-b1',
      partnerId: 'partner-b',
      status: 'ONLINE',
      hardwareId: 'HW-B1',
      isLocked: false,
      lockReason: null,
      paperRemaining: 180,
      paperRollCapacity: 400,
      disabledPackageIds: [],
      printerStatus: 'READY',
      cameraStatus: 'READY',
      appVersion: '2.1.0',
      ipAddress: '127.0.0.1',
      lastHeartbeat: new Date(),
    },
  ];

  const vouchers = [
    {
      id: 'v-global',
      code: 'GLOBAL10',
      name: 'Global 10%',
      discountType: 'percentage',
      discountValue: 10,
      minSpend: 10000,
      maxDiscount: 5000,
      validFrom: new Date(Date.now() - 3600_000),
      validUntil: new Date(Date.now() + 86400_000),
      usageLimit: 100,
      usedCount: 0,
      isActive: true,
      partnerId: null,
      kioskId: null,
      createdAt: new Date(),
    },
    {
      id: 'v-partner-a',
      code: 'ALPHAPROMO',
      name: 'Alpha Promo',
      discountType: 'fixed',
      discountValue: 5000,
      minSpend: 0,
      maxDiscount: null,
      validFrom: new Date(Date.now() - 3600_000),
      validUntil: new Date(Date.now() + 86400_000),
      usageLimit: 50,
      usedCount: 0,
      isActive: true,
      partnerId: 'partner-a',
      kioskId: null,
      createdAt: new Date(),
    },
    {
      id: 'v-kiosk-b1',
      code: 'BETAONLY',
      name: 'Beta 1 Only',
      discountType: 'fixed',
      discountValue: 7000,
      minSpend: 0,
      maxDiscount: null,
      validFrom: new Date(Date.now() - 3600_000),
      validUntil: new Date(Date.now() + 86400_000),
      usageLimit: 20,
      usedCount: 0,
      isActive: true,
      partnerId: 'partner-b',
      kioskId: 'kiosk-b1',
      createdAt: new Date(),
    },
  ];

  const prisma = {
    kiosk: {
      findUnique: async ({ where }: any) => {
        if (where.apiKey) return kiosks.find((k) => k.apiKey === where.apiKey) || null;
        if (where.id) return kiosks.find((k) => k.id === where.id) || null;
        return null;
      },
      findFirst: async ({ where }: any) => {
        return (
          kiosks.find((k) => {
            if (where?.id && k.id !== where.id) return false;
            if (where?.partnerId && k.partnerId !== where.partnerId) return false;
            return true;
          }) || null
        );
      },
      update: async ({ where, data }: any) => {
        const target = kiosks.find((k) => k.id === where.id);
        if (!target) throw new Error('Kiosk not found');
        Object.assign(target, data);
        return { ...target };
      },
    },
    partner: {
      findUnique: async ({ where }: any) => {
        if (where.id === 'partner-a') return { id: 'partner-a', isActive: true, name: 'Partner A' };
        if (where.id === 'partner-b') return { id: 'partner-b', isActive: true, name: 'Partner B' };
        return null;
      },
    },
    operator: {
      findUnique: async ({ where }: any) => {
        if (where.id === 'op-a1') {
          return {
            id: 'op-a1',
            name: 'Kasir A1',
            username: 'kasir_a1',
            partnerId: 'partner-a',
            kioskId: 'kiosk-a1',
            isActive: true,
            partner: { isActive: true },
          };
        }
        return null;
      },
    },
    session: {
      findFirst: async ({ where }: any) => ({
        id: 'ses-a1-1',
        kioskId: where?.kioskId || 'kiosk-a1',
        photos: [],
      }),
      updateMany: async () => ({ count: 0 }),
    },
    voucher: {
      findMany: async ({ where }: any) => {
        return vouchers.filter((v) => {
          if (where?.isActive !== undefined && v.isActive !== where.isActive) return false;
          if (Array.isArray(where?.OR)) {
            return where.OR.some((cond: any) => {
              if ('kioskId' in cond && 'partnerId' in cond) {
                return v.kioskId === cond.kioskId && v.partnerId === cond.partnerId;
              }
              if ('kioskId' in cond) {
                return v.kioskId === cond.kioskId;
              }
              return false;
            });
          }
          return true;
        });
      },
      findUnique: async ({ where }: any) => {
        if (where.id) return vouchers.find((v) => v.id === where.id) || null;
        if (where.code) return vouchers.find((v) => v.code === where.code) || null;
        return null;
      },
      create: async ({ data }: any) => {
        const row = {
          id: `v-${vouchers.length + 1}`,
          usedCount: 0,
          createdAt: new Date(),
          ...data,
          kiosk: null,
        };
        vouchers.push(row);
        return row;
      },
      update: async ({ where, data }: any) => {
        const idx = vouchers.findIndex((v) => v.id === where.id);
        if (idx < 0) throw new Error('Voucher not found');
        vouchers[idx] = { ...vouchers[idx], ...data };
        return { ...vouchers[idx], kiosk: null };
      },
      delete: async ({ where }: any) => {
        const idx = vouchers.findIndex((v) => v.id === where.id);
        if (idx >= 0) vouchers.splice(idx, 1);
        return {};
      },
    },
    auditLog: {
      create: async () => ({}),
    },
  };

  return { prisma: prisma as any, kiosks, vouchers };
}

function connectWs(url: string, headers?: Record<string, string>): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, { headers });
    const onOpen = () => {
      cleanup();
      resolve(ws);
    };
    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    const cleanup = () => {
      ws.off('open', onOpen);
      ws.off('error', onError);
    };
    ws.on('open', onOpen);
    ws.on('error', onError);
  });
}

function waitForMessage<T = any>(
  ws: WebSocket,
  predicate: (msg: any) => boolean,
  timeoutMs = 2000
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', handler);
      reject(new Error(`Timed out waiting for WS message after ${timeoutMs}ms`));
    }, timeoutMs);

    const handler = (raw: WebSocket.RawData) => {
      let parsed: any;
      try {
        parsed = JSON.parse(raw.toString('utf8'));
      } catch {
        return;
      }
      if (predicate(parsed)) {
        clearTimeout(timer);
        ws.off('message', handler);
        resolve(parsed as T);
      }
    };
    ws.on('message', handler);
  });
}

function waitForClose(
  ws: WebSocket,
  timeoutMs = 2000
): Promise<{ code: number; reason: string }> {
  return new Promise((resolve, reject) => {
    if (ws.readyState === WebSocket.CLOSED) {
      resolve({ code: 1006, reason: '' });
      return;
    }
    const timer = setTimeout(() => {
      ws.off('close', handler);
      reject(new Error(`Timed out waiting for WS close after ${timeoutMs}ms`));
    }, timeoutMs);
    const handler = (code: number, reason: Buffer) => {
      clearTimeout(timer);
      resolve({ code, reason: reason.toString('utf8') });
    };
    ws.on('close', handler);
  });
}

function closeClient(ws: WebSocket | undefined): Promise<void> {
  if (!ws || ws.readyState === WebSocket.CLOSED) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(), 500);
    ws.once('close', () => {
      clearTimeout(timer);
      resolve();
    });
    try {
      ws.terminate();
    } catch {
      clearTimeout(timer);
      resolve();
    }
  });
}

describe('Fase 1A: VPS-Direct Realtime WebSocket Hub', () => {
  let app: FastifyInstance;
  let baseUrl: string;
  let wsBaseUrl: string;
  let mockDb: ReturnType<typeof createMockDb>;
  const openClients: WebSocket[] = [];

  const track = (ws: WebSocket) => {
    openClients.push(ws);
    return ws;
  };

  async function issueTicket(token: string): Promise<string> {
    const res = await app.inject({
      method: 'POST',
      url: '/api/realtime/ticket',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(body.data.expiresInSeconds).toBe(30);
    expect(body.data.wsPath).toBe('/api/portal/ws');
    return body.data.ticket as string;
  }

  beforeEach(async () => {
    realtimeHub.resetForTesting();
    invalidateBoothAuthCache();
    invalidateKioskHeartbeatCache();
    invalidatePartnerAuthCache();
    invalidateOperatorAuthCache();
    clearRemoteCommands('kiosk-a1');
    clearRemoteCommands('kiosk-a2');
    clearRemoteCommands('kiosk-b1');
    KioskService.clearPrintCommands('kiosk-a1');
    KioskService.clearPrintCommands('kiosk-a2');
    KioskService.clearPrintCommands('kiosk-b1');

    mockDb = createMockDb();
    app = Fastify({ logger: false });
    app.setErrorHandler(globalErrorHandler);
    app.decorate('prisma', mockDb.prisma);
    app.addHook('onClose', async () => {
      realtimeHub.stop();
    });

    await app.register(websocket, {
      errorHandler: realtimeWebsocketErrorHandler,
      options: {
        maxPayload: 64 * 1024,
        perMessageDeflate: false,
      },
    });
    await app.register(realtimeRoutes);
    await app.register(kioskRoutes);
    await app.register(ownerRoutes);
    await app.register(partnerRoutes);
    await app.register(operatorRoutes);

    await app.listen({ port: 0, host: '127.0.0.1' });
    const addr = app.server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
    wsBaseUrl = `ws://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    while (openClients.length > 0) {
      await closeClient(openClients.pop());
    }
    if (app) {
      await app.close();
    }
    realtimeHub.resetForTesting();
    vi.useRealTimers();
  });

  it('buildCloudApp() memasang @fastify/websocket dengan maxPayload=64KB & perMessageDeflate=false', async () => {
    const cloudApp = await buildCloudApp();
    try {
      expect(cloudApp.websocketServer).toBeDefined();
      expect((cloudApp.websocketServer.options as any).maxPayload).toBe(64 * 1024);
      expect((cloudApp.websocketServer.options as any).perMessageDeflate).toBe(false);
    } finally {
      await cloudApp.close();
    }
  });

  it('1. Booth WS auth menolak missing/invalid x-booth-key (4001) & mismatched x-hardware-id (4003), menerima valid headers dengan WELCOME_ACK', async () => {
    // Missing key -> 4001
    const missingWs = track(new WebSocket(`${wsBaseUrl}/api/kiosk/ws`));
    const missingClose = await waitForClose(missingWs);
    expect(missingClose.code).toBe(4001);

    // Invalid key -> 4001
    const invalidWs = track(
      new WebSocket(`${wsBaseUrl}/api/kiosk/ws`, {
        headers: { 'x-booth-key': 'wrong-key', 'x-hardware-id': 'HW-A1' },
      })
    );
    const invalidClose = await waitForClose(invalidWs);
    expect(invalidClose.code).toBe(4001);

    // Query string bypass must NOT work -> 4001
    const qsWs = track(new WebSocket(`${wsBaseUrl}/api/kiosk/ws?key=key-a1&hw=HW-A1`));
    const qsClose = await waitForClose(qsWs);
    expect(qsClose.code).toBe(4001);

    // Mismatched hardwareId -> 4003
    const hwWs = track(
      new WebSocket(`${wsBaseUrl}/api/kiosk/ws`, {
        headers: { 'x-booth-key': 'key-a1', 'x-hardware-id': 'HW-SPOOF' },
      })
    );
    const hwClose = await waitForClose(hwWs);
    expect(hwClose.code).toBe(4003);

    // Valid headers -> WELCOME_ACK with scoped initialSync vouchers
    const validWs = track(new WebSocket(`${wsBaseUrl}/api/kiosk/ws`, {
      headers: { 'x-booth-key': 'key-a1', 'x-hardware-id': 'HW-A1' },
    }));
    const welcome = await waitForMessage(validWs, (m) => m.type === 'WELCOME_ACK');
    expect(welcome.kioskId).toBe('kiosk-a1');
    expect(welcome.code).toBe('MJA-A1');
    expect(welcome.initialSync.paperRemaining).toBe(300);
    const voucherCodes = (welcome.initialSync.vouchers as CloudVoucherSyncItem[]).map((v) => v.code);
    expect(voucherCodes).toContain('GLOBAL10');
    expect(voucherCodes).toContain('ALPHAPROMO');
    expect(voucherCodes).not.toContain('BETAONLY');
    expect(realtimeHub.isBoothConnected('kiosk-a1')).toBe(true);
  });

  it('2. Single-socket per booth: koneksi kedua langsung memutus socket lama tanpa membuang socket baru', async () => {
    const sock1 = track(new WebSocket(`${wsBaseUrl}/api/kiosk/ws`, {
      headers: { 'x-booth-key': 'key-a1', 'x-hardware-id': 'HW-A1' },
    }));
    await waitForMessage(sock1, (m) => m.type === 'WELCOME_ACK');

    const sock1Closed = waitForClose(sock1);
    const sock2 = track(new WebSocket(`${wsBaseUrl}/api/kiosk/ws`, {
      headers: { 'x-booth-key': 'key-a1', 'x-hardware-id': 'HW-A1' },
    }));
    const welcome2 = await waitForMessage(sock2, (m) => m.type === 'WELCOME_ACK');
    expect(welcome2.kioskId).toBe('kiosk-a1');

    // Old socket terminated
    await sock1Closed;
    // Give delayed close handlers a tick to run
    await new Promise((r) => setTimeout(r, 80));

    // New socket MUST remain active and receive commands
    expect(realtimeHub.isBoothConnected('kiosk-a1')).toBe(true);
    const cmdPromise = waitForMessage(sock2, (m) => m.type === 'COMMAND');
    const push = realtimeHub.sendCommandToBooth('kiosk-a1', {
      id: 'cmd-after-replace',
      command: 'UNLOCK',
    });
    expect(push.deliveredRealtime).toBe(true);
    const received = await cmdPromise;
    expect(received.id).toBe('cmd-after-replace');
  });

  it('3. Portal one-time ticket: valid ticket sukses, replay ditolak (4001), expired ditolak (4001)', async () => {
    const ownerToken = signCustomToken({ sub: 'owner-1', role: 'owner' }).token;
    const ticket = await issueTicket(ownerToken);

    const p1 = track(new WebSocket(`${wsBaseUrl}/api/portal/ws?ticket=${encodeURIComponent(ticket)}`));
    const hello = await waitForMessage(p1, (m) => m.type === 'PORTAL_HELLO');
    expect(hello.role).toBe('owner');
    expect(Array.isArray(hello.liveBooths)).toBe(true);

    // Replay same ticket -> 4001
    const replayWs = track(
      new WebSocket(`${wsBaseUrl}/api/portal/ws?ticket=${encodeURIComponent(ticket)}`)
    );
    const replayClose = await waitForClose(replayWs);
    expect(replayClose.code).toBe(4001);

    // Expired ticket -> 4001
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const expiringTicket = await issueTicket(ownerToken);
    vi.advanceTimersByTime(31_000);
    const expiredWs = track(
      new WebSocket(`${wsBaseUrl}/api/portal/ws?ticket=${encodeURIComponent(expiringTicket)}`)
    );
    const expiredClose = await waitForClose(expiredWs);
    expect(expiredClose.code).toBe(4001);
    vi.useRealTimers();
  });

  it('4. Round-trip instan VPS -> Booth -> Portal: LOCK (soft & forceNow), RESET_SESSION, REPRINT < 500ms + COMMAND_ACK scoped', async () => {
    const boothA1 = track(new WebSocket(`${wsBaseUrl}/api/kiosk/ws`, {
      headers: { 'x-booth-key': 'key-a1', 'x-hardware-id': 'HW-A1' },
    }));
    await waitForMessage(boothA1, (m) => m.type === 'WELCOME_ACK');

    const ownerToken = signCustomToken({ sub: 'owner-1', role: 'owner' }).token;
    const partnerAToken = signCustomToken({ sub: 'partner-a', role: 'partner', partnerId: 'partner-a' }).token;
    const partnerBToken = signCustomToken({ sub: 'partner-b', role: 'partner', partnerId: 'partner-b' }).token;
    const opA1Token = signCustomToken({ sub: 'op-a1', role: 'operator', partnerId: 'partner-a', kioskId: 'kiosk-a1' }).token;

    const ownerWs = track(await connectWs(`${wsBaseUrl}/api/portal/ws?ticket=${await issueTicket(ownerToken)}`));
    const partnerAWs = track(await connectWs(`${wsBaseUrl}/api/portal/ws?ticket=${await issueTicket(partnerAToken)}`));
    const partnerBWs = track(await connectWs(`${wsBaseUrl}/api/portal/ws?ticket=${await issueTicket(partnerBToken)}`));
    const opA1Ws = track(await connectWs(`${wsBaseUrl}/api/portal/ws?ticket=${await issueTicket(opA1Token)}`));

    let partnerBGotLeak = false;
    partnerBWs.on('message', (raw) => {
      const m = JSON.parse(raw.toString('utf8'));
      if (m.type === 'COMMAND_ACK' || (m.type === 'BOOTH_STATUS' && m.booth?.kioskId === 'kiosk-a1')) {
        partnerBGotLeak = true;
      }
    });

    // Soft LOCK
    const t0 = Date.now();
    const softLockMsgPromise = waitForMessage(boothA1, (m) => m.type === 'COMMAND' && m.command === 'LOCK');
    const lockRes = await app.inject({
      method: 'POST',
      url: '/api/owner/kiosks/kiosk-a1/lock',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { enabled: true, reason: 'Isi kertas' },
    });
    expect(lockRes.statusCode).toBe(200);
    expect(JSON.parse(lockRes.body).data.deliveredRealtime).toBe(true);
    const softLockMsg = await softLockMsgPromise;
    expect(softLockMsg.forceNow).toBe(false);
    expect(softLockMsg.payload.lockReason).toBe('Isi kertas');
    expect(Date.now() - t0).toBeLessThan(500);

    // Force LOCK
    const forceLockPromise = waitForMessage(boothA1, (m) => m.type === 'COMMAND' && m.command === 'LOCK' && m.forceNow === true);
    const forceRes = await app.inject({
      method: 'POST',
      url: '/api/owner/kiosks/kiosk-a1/lock',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { enabled: true, reason: 'Darurat', forceNow: true },
    });
    expect(forceRes.statusCode).toBe(200);
    const forceLockMsg = await forceLockPromise;
    expect(forceLockMsg.forceNow).toBe(true);

    // RESET_SESSION (must NOT hit heartbeat RAM queue)
    const resetPromise = waitForMessage(boothA1, (m) => m.type === 'COMMAND' && m.command === 'RESET_SESSION');
    const resetRes = await app.inject({
      method: 'POST',
      url: '/api/owner/kiosks/kiosk-a1/reset',
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(resetRes.statusCode).toBe(200);
    expect(JSON.parse(resetRes.body).data.deliveredRealtime).toBe(true);
    await resetPromise;
    expect(popRemoteCommands('kiosk-a1')).toHaveLength(0);

    // REPRINT (must NOT hit heartbeat RAM queue)
    const reprintPromise = waitForMessage(boothA1, (m) => m.type === 'COMMAND' && m.command === 'REPRINT');
    const reprintRes = await app.inject({
      method: 'POST',
      url: '/api/operator/reprint-session',
      headers: { authorization: `Bearer ${opA1Token}` },
      payload: { sessionId: 'ses-a1-1', copies: 2, reason: 'Kertas macet' },
    });
    expect(reprintRes.statusCode).toBe(200);
    const reprintBody = JSON.parse(reprintRes.body).data;
    expect(reprintBody.status).toBe('sent');
    expect(reprintBody.deliveredRealtime).toBe(true);
    const reprintMsg = await reprintPromise;
    expect(reprintMsg.payload.copies).toBe(2);
    expect(KioskService.popPrintCommands('kiosk-a1')).toHaveLength(0);

    // Booth sends COMMAND_ACK -> Owner, Partner A, Operator A1 receive it; Partner B does NOT
    const ownerAckP = waitForMessage(ownerWs, (m) => m.type === 'COMMAND_ACK' && m.commandId === reprintMsg.id);
    const partnerAAckP = waitForMessage(partnerAWs, (m) => m.type === 'COMMAND_ACK' && m.commandId === reprintMsg.id);
    const opA1AckP = waitForMessage(opA1Ws, (m) => m.type === 'COMMAND_ACK' && m.commandId === reprintMsg.id);

    boothA1.send(JSON.stringify({
      type: 'COMMAND_ACK',
      commandId: reprintMsg.id,
      command: 'REPRINT',
      status: 'ok',
      message: 'Dicetak ulang 2 lembar',
    }));

    const [ownerAck, partnerAAck, opA1Ack] = await Promise.all([ownerAckP, partnerAAckP, opA1AckP]);
    expect(ownerAck.status).toBe('ok');
    expect(partnerAAck.kioskId).toBe('kiosk-a1');
    expect(opA1Ack.command).toBe('REPRINT');

    await new Promise((r) => setTimeout(r, 80));
    expect(partnerBGotLeak).toBe(false);
  });

  it('5. Offline fallback: REPRINT & RESET_SESSION masuk RAM queue saat booth offline dan terkuras saat reconnect WS', async () => {
    const ownerToken = signCustomToken({ sub: 'owner-1', role: 'owner' }).token;
    const opA1Token = signCustomToken({ sub: 'op-a1', role: 'operator', partnerId: 'partner-a', kioskId: 'kiosk-a1' }).token;

    expect(realtimeHub.isBoothConnected('kiosk-a1')).toBe(false);

    const reprintRes = await app.inject({
      method: 'POST',
      url: '/api/operator/reprint-session',
      headers: { authorization: `Bearer ${opA1Token}` },
      payload: { sessionId: 'ses-a1-1', copies: 1, reason: 'Offline test' },
    });
    expect(reprintRes.statusCode).toBe(200);
    expect(JSON.parse(reprintRes.body).data.status).toBe('queued');
    expect(JSON.parse(reprintRes.body).data.deliveredRealtime).toBe(false);

    const resetRes = await app.inject({
      method: 'POST',
      url: '/api/owner/kiosks/kiosk-a1/reset',
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(resetRes.statusCode).toBe(200);
    expect(JSON.parse(resetRes.body).data.deliveredRealtime).toBe(false);

    // Reconnect booth A1 -> queued commands drain immediately over WS!
    const receivedCommands: string[] = [];
    const boothWs = track(new WebSocket(`${wsBaseUrl}/api/kiosk/ws`, {
      headers: { 'x-booth-key': 'key-a1', 'x-hardware-id': 'HW-A1' },
    }));
    const allReceived = new Promise<void>((resolve) => {
      boothWs.on('message', (raw) => {
        const msg = JSON.parse(raw.toString('utf8'));
        if (msg.type === 'COMMAND') {
          receivedCommands.push(msg.command);
          if (receivedCommands.length >= 2) resolve();
        }
      });
    });
    await allReceived;
    expect(receivedCommands).toContain('REPRINT');
    expect(receivedCommands).toContain('RESET_SESSION');
    // Queues are drained (no duplicate on next heartbeat)
    expect(KioskService.popPrintCommands('kiosk-a1')).toHaveLength(0);
    expect(popRemoteCommands('kiosk-a1')).toHaveLength(0);
  });

  it('6. RBAC isolation & log pass-through: Partner/Operator ditolak log & hanya lihat booth sendiri; Owner terima snapshot + stream + stop saat disconnect', async () => {
    const boothA1 = track(new WebSocket(`${wsBaseUrl}/api/kiosk/ws`, {
      headers: { 'x-booth-key': 'key-a1', 'x-hardware-id': 'HW-A1' },
    }));
    const boothB1 = track(new WebSocket(`${wsBaseUrl}/api/kiosk/ws`, {
      headers: { 'x-booth-key': 'key-b1', 'x-hardware-id': 'HW-B1' },
    }));
    await Promise.all([
      waitForMessage(boothA1, (m) => m.type === 'WELCOME_ACK'),
      waitForMessage(boothB1, (m) => m.type === 'WELCOME_ACK'),
    ]);

    const ownerToken = signCustomToken({ sub: 'owner-1', role: 'owner' }).token;
    const partnerAToken = signCustomToken({ sub: 'partner-a', role: 'partner', partnerId: 'partner-a' }).token;
    const opA1Token = signCustomToken({ sub: 'op-a1', role: 'operator', partnerId: 'partner-a', kioskId: 'kiosk-a1' }).token;

    const partnerAWs = track(new WebSocket(`${wsBaseUrl}/api/portal/ws?ticket=${await issueTicket(partnerAToken)}`));
    const partnerHello = await waitForMessage(partnerAWs, (m) => m.type === 'PORTAL_HELLO');
    expect(partnerHello.liveBooths.map((b: any) => b.kioskId)).toEqual(['kiosk-a1']);

    const opA1Ws = track(new WebSocket(`${wsBaseUrl}/api/portal/ws?ticket=${await issueTicket(opA1Token)}`));
    const opHello = await waitForMessage(opA1Ws, (m) => m.type === 'PORTAL_HELLO');
    expect(opHello.liveBooths.map((b: any) => b.kioskId)).toEqual(['kiosk-a1']);

    // Partner & Operator strictly FORBIDDEN from FETCH_LOGS & LOG_STREAM_START
    const pLogErrP = waitForMessage(partnerAWs, (m) => m.type === 'ERROR' && m.code === 'FORBIDDEN');
    partnerAWs.send(JSON.stringify({ type: 'FETCH_LOGS', kioskId: 'kiosk-a1' }));
    expect((await pLogErrP).code).toBe('FORBIDDEN');

    const pStreamErrP = waitForMessage(partnerAWs, (m) => m.type === 'ERROR' && m.code === 'FORBIDDEN');
    partnerAWs.send(JSON.stringify({ type: 'LOG_STREAM_START', kioskId: 'kiosk-a1' }));
    expect((await pStreamErrP).code).toBe('FORBIDDEN');

    const opLogErrP = waitForMessage(opA1Ws, (m) => m.type === 'ERROR' && m.code === 'FORBIDDEN');
    opA1Ws.send(JSON.stringify({ type: 'FETCH_LOGS', kioskId: 'kiosk-a1' }));
    expect((await opLogErrP).code).toBe('FORBIDDEN');

    // Owner FETCH_LOGS -> relayed from booth -> Owner ONLY
    const ownerWs = track(new WebSocket(`${wsBaseUrl}/api/portal/ws?ticket=${await issueTicket(ownerToken)}`));
    await waitForMessage(ownerWs, (m) => m.type === 'PORTAL_HELLO');

    let partnerSawLogs = false;
    partnerAWs.on('message', (raw) => {
      const m = JSON.parse(raw.toString('utf8'));
      if (m.type === 'BOOTH_LOGS_SNAPSHOT' || m.type === 'BOOTH_LOG_LINE') {
        partnerSawLogs = true;
      }
    });

    const boothFetchP = waitForMessage(boothA1, (m) => m.type === 'FETCH_LOGS');
    const ownerSnapP = waitForMessage(ownerWs, (m) => m.type === 'BOOTH_LOGS_SNAPSHOT');
    ownerWs.send(JSON.stringify({ type: 'FETCH_LOGS', kioskId: 'kiosk-a1', requestId: 'req-123', limit: 50 }));

    const boothFetch = await boothFetchP;
    expect(boothFetch.requestId).toBeDefined();
    expect(boothFetch.requestId).not.toBe('req-123'); // server-generated internalRequestId
    boothA1.send(JSON.stringify({
      type: 'LOGS_SNAPSHOT',
      requestId: boothFetch.requestId,
      entries: [{ level: 'info', msg: 'Hello from booth RAM' }],
    }));
    const snap = await ownerSnapP;
    expect(snap.requestId).toBe('req-123'); // mapped back to clientRequestId
    expect(snap.entries).toHaveLength(1);
    expect(snap.entries[0].msg).toBe('Hello from booth RAM');

    // Owner LOG_STREAM_START -> live LOG_LINE pass-through -> LOG_STREAM_KEEPALIVE refreshes booth timer -> LOG_STREAM_STOP when Owner closes
    const streamStartP = waitForMessage(boothA1, (m) => m.type === 'LOG_STREAM_START');
    ownerWs.send(JSON.stringify({ type: 'LOG_STREAM_START', kioskId: 'kiosk-a1' }));
    await streamStartP;

    const keepaliveStartP = waitForMessage(boothA1, (m) => m.type === 'LOG_STREAM_START' && m.kioskId === 'kiosk-a1');
    ownerWs.send(JSON.stringify({ type: 'LOG_STREAM_KEEPALIVE', kioskId: 'kiosk-a1' }));
    const keepaliveStart = await keepaliveStartP;
    expect(keepaliveStart.type).toBe('LOG_STREAM_START');
    expect(keepaliveStart.kioskId).toBe('kiosk-a1');

    const lineP = waitForMessage(ownerWs, (m) => m.type === 'BOOTH_LOG_LINE');
    boothA1.send(JSON.stringify({
      type: 'LOG_LINE',
      entry: { level: 'warn', msg: 'Paper low warning' },
    }));
    const lineMsg = await lineP;
    expect(lineMsg.entry.msg).toBe('Paper low warning');

    const streamStopP = waitForMessage(boothA1, (m) => m.type === 'LOG_STREAM_STOP');
    await closeClient(ownerWs);
    const stopMsg = await streamStopP;
    expect(stopMsg.reason).toBe('NO_SUBSCRIBERS');
    expect(partnerSawLogs).toBe(false);
  });

  it('7. Voucher push: broadcastVoucherSync mengirim VOUCHER_SYNC hanya ke booth yang memenuhi scope (kiosk/partner/global)', async () => {
    const boothA1 = track(new WebSocket(`${wsBaseUrl}/api/kiosk/ws`, {
      headers: { 'x-booth-key': 'key-a1', 'x-hardware-id': 'HW-A1' },
    }));
    const boothA2 = track(new WebSocket(`${wsBaseUrl}/api/kiosk/ws`, {
      headers: { 'x-booth-key': 'key-a2', 'x-hardware-id': 'HW-A2' },
    }));
    const boothB1 = track(new WebSocket(`${wsBaseUrl}/api/kiosk/ws`, {
      headers: { 'x-booth-key': 'key-b1', 'x-hardware-id': 'HW-B1' },
    }));
    await Promise.all([
      waitForMessage(boothA1, (m) => m.type === 'WELCOME_ACK'),
      waitForMessage(boothA2, (m) => m.type === 'WELCOME_ACK'),
      waitForMessage(boothB1, (m) => m.type === 'WELCOME_ACK'),
    ]);

    const gotA1: string[] = [];
    const gotA2: string[] = [];
    const gotB1: string[] = [];
    boothA1.on('message', (r) => {
      const m = JSON.parse(r.toString('utf8'));
      if (m.type === 'VOUCHER_SYNC') gotA1.push(`${m.action}:${m.voucher.code}`);
    });
    boothA2.on('message', (r) => {
      const m = JSON.parse(r.toString('utf8'));
      if (m.type === 'VOUCHER_SYNC') gotA2.push(`${m.action}:${m.voucher.code}`);
    });
    boothB1.on('message', (r) => {
      const m = JSON.parse(r.toString('utf8'));
      if (m.type === 'VOUCHER_SYNC') gotB1.push(`${m.action}:${m.voucher.code}`);
    });

    const voucherSvc = new VoucherService(mockDb.prisma);
    const createdGlobal = await voucherSvc.createVoucher({
      code: 'ALLBOOTH',
      name: 'All Booth',
      discountType: 'fixed',
      discountValue: 5000,
      minSpend: 0,
      usageLimit: 10,
      validUntil: '2030-12-31',
      isActive: true,
    });
    await voucherSvc.createVoucher({
      code: 'PARTNERA_NEW',
      name: 'Partner A New',
      discountType: 'fixed',
      discountValue: 6000,
      minSpend: 0,
      usageLimit: 10,
      validUntil: '2030-12-31',
      isActive: true,
      partnerId: 'partner-a',
    });
    await voucherSvc.createVoucher({
      code: 'ONLY_B1',
      name: 'Only B1',
      discountType: 'fixed',
      discountValue: 8000,
      minSpend: 0,
      usageLimit: 10,
      validUntil: '2030-12-31',
      isActive: true,
      partnerId: 'partner-b',
      kioskId: 'kiosk-b1',
    });
    await voucherSvc.deleteVoucher(createdGlobal.id);

    await new Promise((r) => setTimeout(r, 120));

    expect(gotA1).toEqual(['UPSERT:ALLBOOTH', 'UPSERT:PARTNERA_NEW', 'DELETE:ALLBOOTH']);
    expect(gotA2).toEqual(['UPSERT:ALLBOOTH', 'UPSERT:PARTNERA_NEW', 'DELETE:ALLBOOTH']);
    expect(gotB1).toEqual(['UPSERT:ALLBOOTH', 'UPSERT:ONLY_B1', 'DELETE:ALLBOOTH']);
  });

  it('8. RAM safety: maxPayload > 64KB ditolak, backpressure drop log > 128KB, dan auto-stop idle 5 menit', async () => {
    // A. maxPayload > 64KB rejected by @fastify/websocket (close code 1009)
    const boothWs = track(new WebSocket(`${wsBaseUrl}/api/kiosk/ws`, {
      headers: { 'x-booth-key': 'key-a1', 'x-hardware-id': 'HW-A1' },
    }));
    await waitForMessage(boothWs, (m) => m.type === 'WELCOME_ACK');
    const oversizeCloseP = waitForClose(boothWs);
    boothWs.send(JSON.stringify({ type: 'STATUS_UPDATE', errorSummary: 'X'.repeat(70 * 1024) }));
    const oversizeClose = await oversizeCloseP;
    expect(oversizeClose.code).toBe(1009);

    // B. Backpressure > 128KB drops BOOTH_LOG_LINE instead of queueing in VPS RAM
    vi.useFakeTimers();
    const hub = new RealtimeHubService();
    const makeFakeSocket = (bufferedAmount = 0) => {
      const listeners = new Map<string, Array<(...args: any[]) => void>>();
      const sent: string[] = [];
      return {
        readyState: 1,
        bufferedAmount,
        sent,
        terminated: false,
        send(data: string | Buffer) {
          sent.push(String(data));
        },
        ping() {},
        close() {
          this.readyState = 3;
          for (const fn of listeners.get('close') || []) fn();
        },
        terminate() {
          this.terminated = true;
          this.readyState = 3;
          for (const fn of listeners.get('close') || []) fn();
        },
        on(event: string, listener: (...args: any[]) => void) {
          const arr = listeners.get(event) || [];
          arr.push(listener);
          listeners.set(event, arr);
        },
        emit(event: string, ...args: any[]) {
          for (const fn of listeners.get(event) || []) fn(...args);
        },
      };
    };

    const fakeBooth = makeFakeSocket(0);
    const fakeOwner = makeFakeSocket(200 * 1024); // > 128KB backpressure!
    hub.registerBoothSocket({ id: 'kb', code: 'MJA-B', name: 'Booth B', partnerId: null }, fakeBooth);
    hub.registerPortalSocket({ userId: 'own', role: 'owner', partnerId: null, kioskId: null }, fakeOwner);

    fakeOwner.emit('message', JSON.stringify({ type: 'LOG_STREAM_START', kioskId: 'kb' }));
    const ownerSentBefore = fakeOwner.sent.length;
    fakeBooth.emit('message', JSON.stringify({ type: 'LOG_LINE', entry: { msg: 'should-drop' } }));
    expect(fakeOwner.sent.length).toBe(ownerSentBefore); // dropped due to backpressure!

    // Restore low buffer -> line goes through
    fakeOwner.bufferedAmount = 0;
    fakeBooth.emit('message', JSON.stringify({ type: 'LOG_LINE', entry: { msg: 'should-deliver' } }));
    expect(fakeOwner.sent.length).toBe(ownerSentBefore + 1);
    expect(JSON.parse(fakeOwner.sent[fakeOwner.sent.length - 1]).entry.msg).toBe('should-deliver');

    // C. 5-minute idle auto-stop sends LOG_STREAM_STOP to booth
    vi.advanceTimersByTime(300_000);
    const boothMessages = fakeBooth.sent.map((s) => JSON.parse(s));
    expect(boothMessages.some((m) => m.type === 'LOG_STREAM_STOP' && m.reason === 'IDLE_TIMEOUT')).toBe(true);

    // D. Per-user portal socket cap (max 5) evicts oldest socket
    const sockets = Array.from({ length: 6 }, () => makeFakeSocket(0));
    for (const s of sockets) {
      hub.registerPortalSocket({ userId: 'same-user', role: 'owner', partnerId: null, kioskId: null }, s);
    }
    expect(sockets[0].terminated).toBe(true);
    expect(sockets[5].terminated).toBe(false);

    hub.stop();
  });

  it('9. (Fix #1) Reassign partnerId langsung memutus akses partner lama & mengarahkan event/voucher ke partner baru; delete/invalidate memutus portal WS', async () => {
    const boothA1 = track(new WebSocket(`${wsBaseUrl}/api/kiosk/ws`, {
      headers: { 'x-booth-key': 'key-a1', 'x-hardware-id': 'HW-A1' },
    }));
    await waitForMessage(boothA1, (m) => m.type === 'WELCOME_ACK');

    const partnerAToken = signCustomToken({ sub: 'partner-a', role: 'partner', partnerId: 'partner-a' }).token;
    const partnerBToken = signCustomToken({ sub: 'partner-b', role: 'partner', partnerId: 'partner-b' }).token;
    const partnerAWs = track(await connectWs(`${wsBaseUrl}/api/portal/ws?ticket=${await issueTicket(partnerAToken)}`));
    const partnerBWs = track(await connectWs(`${wsBaseUrl}/api/portal/ws?ticket=${await issueTicket(partnerBToken)}`));

    const partnerAMsgs: any[] = [];
    const partnerBMsgPromise = waitForMessage(
      partnerBWs,
      (m) => m.type === 'COMMAND_ACK' && m.commandId === 'cmd-after-reassign'
    );
    partnerAWs.on('message', (raw) => partnerAMsgs.push(JSON.parse(raw.toString('utf8'))));

    // Reassign kiosk-a1 from partner-a to partner-b via PartnerService.assignKiosk
    const partnerSvc = new PartnerService(mockDb.prisma);
    await partnerSvc.assignKiosk('kiosk-a1', 'partner-b');

    // Clear initial messages recorded before reassign
    partnerAMsgs.length = 0;

    // Partner-scoped voucher for partner-a must NOT hit kiosk-a1; partner-b voucher MUST hit kiosk-a1
    const aVoucherCount = realtimeHub.broadcastVoucherSync('UPSERT', {
      id: 'va',
      code: 'ONLYA',
      name: 'Only A',
      discountType: 'fixed',
      discountValue: 1000,
      quota: 5,
      usedCount: 0,
      validUntil: new Date(Date.now() + 86400_000).toISOString(),
      isActive: true,
      partnerId: 'partner-a',
    });
    const bVoucherCount = realtimeHub.broadcastVoucherSync('UPSERT', {
      id: 'vb',
      code: 'ONLYB',
      name: 'Only B',
      discountType: 'fixed',
      discountValue: 1000,
      quota: 5,
      usedCount: 0,
      validUntil: new Date(Date.now() + 86400_000).toISOString(),
      isActive: true,
      partnerId: 'partner-b',
    });
    expect(aVoucherCount).toBe(0);
    expect(bVoucherCount).toBe(1);

    // COMMAND_ACK from boothA1 must now route to partner B, NOT partner A
    boothA1.send(JSON.stringify({
      type: 'COMMAND_ACK',
      commandId: 'cmd-after-reassign',
      command: 'UNLOCK',
      status: 'ok',
    }));
    const bAck = await partnerBMsgPromise;
    expect(bAck.kioskId).toBe('kiosk-a1');
    await new Promise((r) => setTimeout(r, 80));
    expect(partnerAMsgs.some((m) => m.commandId === 'cmd-after-reassign')).toBe(false);

    // Invalidating partner-a auth cache immediately closes partner A's open portal socket
    const pAClosedP = waitForClose(partnerAWs);
    invalidatePartnerAuthCache('partner-a');
    const pAClosed = await pAClosedP;
    expect(pAClosed.code).toBe(4001);

    // detachPartnerBooths clears partner-b from liveBoothStates & boothSockets
    realtimeHub.detachPartnerBooths('partner-b');
    expect(realtimeHub.getLiveBoothState('kiosk-a1')?.partnerId).toBeNull();
  });

  it('10. (Fix #2 & #8) disconnectBooth segera memblokir command/voucher saat flush window lalu menghapus socket dan set screen=OFFLINE', async () => {
    const boothA1 = track(new WebSocket(`${wsBaseUrl}/api/kiosk/ws`, {
      headers: { 'x-booth-key': 'key-a1', 'x-hardware-id': 'HW-A1' },
    }));
    await waitForMessage(boothA1, (m) => m.type === 'WELCOME_ACK');

    boothA1.send(JSON.stringify({ type: 'STATUS_UPDATE', screen: 'CAPTURE' }));
    await new Promise((r) => setTimeout(r, 40));
    expect(realtimeHub.getLiveBoothState('kiosk-a1')?.screen).toBe('CAPTURE');

    const closeP = waitForClose(boothA1);
    realtimeHub.disconnectBooth('kiosk-a1', 4001, 'KEY_ROTATED');

    // Immediately during 150ms flush window: blocked from commands, vouchers, and isBoothConnected
    expect(realtimeHub.isBoothConnected('kiosk-a1')).toBe(false);
    expect(realtimeHub.sendCommandToBooth('kiosk-a1', { id: 'blocked', command: 'UNLOCK' }).deliveredRealtime).toBe(false);
    expect(
      realtimeHub.broadcastVoucherSync('UPSERT', {
        id: 'vx',
        code: 'NOPE',
        name: 'Nope',
        discountType: 'fixed',
        discountValue: 1000,
        quota: 1,
        usedCount: 0,
        validUntil: new Date(Date.now() + 86400_000).toISOString(),
        isActive: true,
        kioskId: 'kiosk-a1',
      })
    ).toBe(0);

    const closed = await closeP;
    expect(closed.code).toBe(4001);
    expect(realtimeHub.getLiveBoothState('kiosk-a1')?.online).toBe(false);
    expect(realtimeHub.getLiveBoothState('kiosk-a1')?.screen).toBe('OFFLINE');
  });

  it('11. (Fix #3 & #6) Reconnect booth menggagalkan pending FETCH_LOGS & otomatis mengirim ulang LOG_STREAM_START; 2 tab Owner dengan requestId sama tidak bentrok', async () => {
    const booth1 = track(new WebSocket(`${wsBaseUrl}/api/kiosk/ws`, {
      headers: { 'x-booth-key': 'key-a1', 'x-hardware-id': 'HW-A1' },
    }));
    await waitForMessage(booth1, (m) => m.type === 'WELCOME_ACK');

    const ownerToken = signCustomToken({ sub: 'owner-1', role: 'owner' }).token;
    const ownerTab1 = track(await connectWs(`${wsBaseUrl}/api/portal/ws?ticket=${await issueTicket(ownerToken)}`));
    const ownerTab2 = track(await connectWs(`${wsBaseUrl}/api/portal/ws?ticket=${await issueTicket(ownerToken)}`));

    // Both Owner tabs send FETCH_LOGS with identical client requestId "same-id"
    const boothReqs: any[] = [];
    const twoReqsP = new Promise<void>((resolve) => {
      booth1.on('message', (raw) => {
        const m = JSON.parse(raw.toString('utf8'));
        if (m.type === 'FETCH_LOGS') {
          boothReqs.push(m);
          if (boothReqs.length === 2) resolve();
        }
      });
    });
    const tab1SnapP = waitForMessage(ownerTab1, (m) => m.type === 'BOOTH_LOGS_SNAPSHOT');
    const tab2SnapP = waitForMessage(ownerTab2, (m) => m.type === 'BOOTH_LOGS_SNAPSHOT');

    ownerTab1.send(JSON.stringify({ type: 'FETCH_LOGS', kioskId: 'kiosk-a1', requestId: 'same-id' }));
    ownerTab2.send(JSON.stringify({ type: 'FETCH_LOGS', kioskId: 'kiosk-a1', requestId: 'same-id' }));
    await twoReqsP;
    expect(boothReqs[0].requestId).not.toBe(boothReqs[1].requestId);

    booth1.send(JSON.stringify({ type: 'LOGS_SNAPSHOT', requestId: boothReqs[0].requestId, entries: [{ msg: 'tab1' }] }));
    booth1.send(JSON.stringify({ type: 'LOGS_SNAPSHOT', requestId: boothReqs[1].requestId, entries: [{ msg: 'tab2' }] }));
    const [snap1, snap2] = await Promise.all([tab1SnapP, tab2SnapP]);
    expect(snap1.requestId).toBe('same-id');
    expect(snap2.requestId).toBe('same-id');
    expect(snap1.entries[0].msg).toBe('tab1');
    expect(snap2.entries[0].msg).toBe('tab2');

    // Start live log stream + queue an in-flight FETCH_LOGS before booth reconnects
    const start1P = waitForMessage(booth1, (m) => m.type === 'LOG_STREAM_START');
    ownerTab1.send(JSON.stringify({ type: 'LOG_STREAM_START', kioskId: 'kiosk-a1' }));
    await start1P;

    const failedPendingP = waitForMessage(ownerTab1, (m) => m.type === 'BOOTH_LOGS_SNAPSHOT' && Boolean(m.error));
    ownerTab1.send(JSON.stringify({ type: 'FETCH_LOGS', kioskId: 'kiosk-a1', requestId: 'inflight-reconnect' }));
    await new Promise((r) => setTimeout(r, 30));

    // Booth reconnects -> in-flight FETCH_LOGS fails immediately AND new socket receives LOG_STREAM_START automatically!
    const booth2 = track(new WebSocket(`${wsBaseUrl}/api/kiosk/ws`, {
      headers: { 'x-booth-key': 'key-a1', 'x-hardware-id': 'HW-A1' },
    }));
    const resumedStreamP = waitForMessage(booth2, (m) => m.type === 'LOG_STREAM_START' && m.kioskId === 'kiosk-a1');
    const [failedPending, resumed] = await Promise.all([failedPendingP, resumedStreamP]);
    expect(failedPending.requestId).toBe('inflight-reconnect');
    expect(failedPending.error).toContain('terhubung ulang');
    expect(resumed.kioskId).toBe('kiosk-a1');
  });

  it('12. (Fix #4) broadcastSessionEvent dengan partnerId eksplisit tetap sampai ke Partner walau booth offline', async () => {
    const partnerAToken = signCustomToken({ sub: 'partner-a', role: 'partner', partnerId: 'partner-a' }).token;
    const partnerBToken = signCustomToken({ sub: 'partner-b', role: 'partner', partnerId: 'partner-b' }).token;
    const partnerAWs = track(await connectWs(`${wsBaseUrl}/api/portal/ws?ticket=${await issueTicket(partnerAToken)}`));
    const partnerBWs = track(await connectWs(`${wsBaseUrl}/api/portal/ws?ticket=${await issueTicket(partnerBToken)}`));

    expect(realtimeHub.isBoothConnected('kiosk-a1')).toBe(false);
    let partnerBGotIt = false;
    partnerBWs.on('message', (raw) => {
      if (JSON.parse(raw.toString('utf8')).type === 'SESSION_EVENT') partnerBGotIt = true;
    });

    const pAEventP = waitForMessage(partnerAWs, (m) => m.type === 'SESSION_EVENT' && m.sessionId === 'ses-offline-1');
    realtimeHub.broadcastSessionEvent({
      event: 'PAYMENT_SETTLED',
      kioskId: 'kiosk-a1',
      partnerId: 'partner-a',
      sessionId: 'ses-offline-1',
      amount: 35000,
    });
    const ev = await pAEventP;
    expect(ev.amount).toBe(35000);
    await new Promise((r) => setTimeout(r, 60));
    expect(partnerBGotIt).toBe(false);
  });

  it('13. (Minor #5 & #9) updateVoucher narrowing mengirim DELETE ke scope lama + UPSERT ke scope baru; resolveBoothForRealtime fail-closed jika bind DB gagal', async () => {
    const boothA1 = track(new WebSocket(`${wsBaseUrl}/api/kiosk/ws`, {
      headers: { 'x-booth-key': 'key-a1', 'x-hardware-id': 'HW-A1' },
    }));
    const boothA2 = track(new WebSocket(`${wsBaseUrl}/api/kiosk/ws`, {
      headers: { 'x-booth-key': 'key-a2', 'x-hardware-id': 'HW-A2' },
    }));
    await Promise.all([
      waitForMessage(boothA1, (m) => m.type === 'WELCOME_ACK'),
      waitForMessage(boothA2, (m) => m.type === 'WELCOME_ACK'),
    ]);

    const gotA1: string[] = [];
    const gotA2: string[] = [];
    boothA1.on('message', (r) => {
      const m = JSON.parse(r.toString('utf8'));
      if (m.type === 'VOUCHER_SYNC') gotA1.push(`${m.action}:${m.voucher.code}`);
    });
    boothA2.on('message', (r) => {
      const m = JSON.parse(r.toString('utf8'));
      if (m.type === 'VOUCHER_SYNC') gotA2.push(`${m.action}:${m.voucher.code}`);
    });

    const voucherSvc = new VoucherService(mockDb.prisma);
    await voucherSvc.updateVoucher('v-partner-a', { kioskId: 'kiosk-a1' });
    await new Promise((r) => setTimeout(r, 80));

    expect(gotA1).toEqual(['DELETE:ALPHAPROMO', 'UPSERT:ALPHAPROMO']);
    expect(gotA2).toEqual(['DELETE:ALPHAPROMO']);

    // Fail-closed hardware binding: if prisma.kiosk.update throws during initial bind -> 4503
    const failBindPrisma = {
      kiosk: {
        findUnique: async () => ({
          id: 'k-new',
          code: 'MJA-NEW',
          name: 'New Booth',
          location: 'Test',
          apiKey: 'key-new-bind',
          hardwareId: null,
          isLocked: false,
          lockReason: null,
          paperRemaining: 400,
          paperRollCapacity: 400,
          disabledPackageIds: [],
          printerStatus: null,
          cameraStatus: null,
          appVersion: null,
          ipAddress: null,
          lastHeartbeat: null,
          partnerId: null,
          status: 'OFFLINE',
        }),
        update: async () => {
          throw new Error('DB unavailable');
        },
      },
    } as any;
    const bindRes = await resolveBoothForRealtime(failBindPrisma, 'key-new-bind', 'HW-FIRST');
    expect(bindRes.ok).toBe(false);
    if (!bindRes.ok) {
      expect(bindRes.closeCode).toBe(4503);
      expect(bindRes.code).toBe('SERVICE_UNAVAILABLE');
    }
  });
});
