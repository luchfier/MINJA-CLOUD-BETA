// server/src/services/kiosk.service.ts
// Layanan Pengelolaan Armada Multi-Kiosk (Control Tower)
// Mengelola pendaftaran booth, API key unik per mesin, heartbeat telemetri, dan remote lock

import crypto from 'node:crypto';
import { PrismaClient, KioskStatus } from '@prisma/client';
import { AppError, ErrorCode } from '../types/common.types.js';
import { getEnv } from '../config/env.js';
import { humanLogger } from '../utils/humanLogger.js';
import { calculateWibDateRange } from '../utils/date.util.js';
import { extractPaperEpoch, withNewPaperEpoch } from '../utils/kioskConfig.util.js';
import { popRemoteCommands, clearRemoteCommands } from '../utils/remoteCommandQueue.util.js';
import { logAuditEvent } from './audit.service.js';
import {
  invalidateBoothAuthCache,
  invalidateOperatorAuthCache,
  registerBoothCacheInvalidator,
} from '../middleware/auth.middleware.js';
import { TransactionEngineService } from './transactionEngine.service.js';
import { realtimeHub } from './realtimeHub.service.js';

interface CachedHeartbeatKiosk {
  id: string;
  code: string;
  name: string;
  location: string;
  status: KioskStatus;
  hardwareId: string | null;
  isLocked: boolean;
  lockReason: string | null;
  paperRemaining: number;
  paperRollCapacity: number;
  disabledPackageIds: unknown;
  printerStatus: string | null;
  cameraStatus: string | null;
  appVersion: string | null;
  ipAddress: string | null;
  lastHeartbeat: Date | null;
  partnerId?: string | null;
}

const HEARTBEAT_READ_CACHE_TTL_MS = 90_000; // 90 detik: memangkas ~85% query baca Supabase dari polling heartbeat 15s
const INVALID_KEY_CACHE_TTL_MS = 30_000;
const heartbeatKioskCache = new Map<string, { kiosk: CachedHeartbeatKiosk; expiresAt: number }>();
const invalidHeartbeatKeyCache = new Map<string, number>();

export function invalidateKioskHeartbeatCache(filter?: {
  apiKey?: string | null;
  kioskId?: string | null;
  partnerId?: string | null;
}): void {
  if (!filter) {
    heartbeatKioskCache.clear();
    invalidHeartbeatKeyCache.clear();
    return;
  }
  if (filter.apiKey && filter.apiKey.trim()) {
    heartbeatKioskCache.delete(filter.apiKey.trim());
    invalidHeartbeatKeyCache.delete(filter.apiKey.trim());
  }
  if (filter.kioskId || filter.partnerId) {
    for (const [key, entry] of heartbeatKioskCache.entries()) {
      if (
        (filter.kioskId && entry.kiosk.id === filter.kioskId) ||
        (filter.partnerId && entry.kiosk.partnerId === filter.partnerId)
      ) {
        heartbeatKioskCache.delete(key);
      }
    }
  }
}

export type ResolveBoothRealtimeResult =
  | { ok: true; kiosk: CachedHeartbeatKiosk }
  | {
      ok: false;
      closeCode: 4001 | 4003 | 4503;
      code: 'UNAUTHORIZED' | 'HARDWARE_MISMATCH' | 'SERVICE_UNAVAILABLE';
      message: string;
    };

/**
 * Resolusi booth untuk WebSocket handshake (/api/kiosk/ws) menggunakan RAM cache terlebih dahulu
 * dan menegakkan hardwareId binding identik dengan processHeartbeat.
 */
export async function resolveBoothForRealtime(
  prisma: PrismaClient,
  apiKey: string,
  incomingHardwareId?: string
): Promise<ResolveBoothRealtimeResult> {
  const cleanKey = (apiKey || '').trim();
  if (!cleanKey) {
    return {
      ok: false,
      closeCode: 4001,
      code: 'UNAUTHORIZED',
      message: 'Header X-Booth-Key wajib disertakan.',
    };
  }

  const nowMs = Date.now();
  const invalidExp = invalidHeartbeatKeyCache.get(cleanKey);
  if (invalidExp && invalidExp > nowMs) {
    return {
      ok: false,
      closeCode: 4001,
      code: 'UNAUTHORIZED',
      message: 'Kunci otentikasi booth tidak valid atau mesin belum terdaftar.',
    };
  }
  if (invalidExp) {
    invalidHeartbeatKeyCache.delete(cleanKey);
  }

  let kiosk: CachedHeartbeatKiosk | null = null;
  const cachedEntry = heartbeatKioskCache.get(cleanKey);
  if (cachedEntry && cachedEntry.expiresAt > nowMs) {
    kiosk = cachedEntry.kiosk;
  } else {
    if (cachedEntry) heartbeatKioskCache.delete(cleanKey);
    if (typeof (prisma as any)?.kiosk?.findUnique === 'function') {
      const found = await prisma.kiosk.findUnique({
        where: { apiKey: cleanKey },
        select: {
          id: true,
          code: true,
          name: true,
          location: true,
          status: true,
          hardwareId: true,
          isLocked: true,
          lockReason: true,
          paperRemaining: true,
          paperRollCapacity: true,
          disabledPackageIds: true,
          printerStatus: true,
          cameraStatus: true,
          appVersion: true,
          ipAddress: true,
          lastHeartbeat: true,
          partnerId: true,
        },
      });
      if (found) {
        kiosk = found;
        if (heartbeatKioskCache.size >= 500) {
          const oldestKey = heartbeatKioskCache.keys().next().value;
          if (oldestKey !== undefined) heartbeatKioskCache.delete(oldestKey);
        }
        heartbeatKioskCache.set(cleanKey, {
          kiosk: found,
          expiresAt: nowMs + HEARTBEAT_READ_CACHE_TTL_MS,
        });
      }
    }
  }

  if (!kiosk) {
    if (invalidHeartbeatKeyCache.size >= 1000) {
      const oldestKey = invalidHeartbeatKeyCache.keys().next().value;
      if (oldestKey !== undefined) invalidHeartbeatKeyCache.delete(oldestKey);
    }
    invalidHeartbeatKeyCache.set(cleanKey, nowMs + INVALID_KEY_CACHE_TTL_MS);
    return {
      ok: false,
      closeCode: 4001,
      code: 'UNAUTHORIZED',
      message: 'Kunci otentikasi booth tidak valid atau mesin belum terdaftar.',
    };
  }

  const incomingHw = (incomingHardwareId || '').trim();
  if (kiosk.hardwareId) {
    if (!incomingHw || kiosk.hardwareId !== incomingHw) {
      return {
        ok: false,
        closeCode: 4003,
        code: 'HARDWARE_MISMATCH',
        message: `Kunci lisensi ini sudah terikat pada perangkat fisik lain (ID: ${kiosk.hardwareId}).`,
      };
    }
  } else if (incomingHw && typeof (prisma as any)?.kiosk?.update === 'function') {
    try {
      const bound = await prisma.kiosk.update({
        where: { id: kiosk.id },
        data: { hardwareId: incomingHw },
        select: {
          id: true,
          code: true,
          name: true,
          location: true,
          status: true,
          hardwareId: true,
          isLocked: true,
          lockReason: true,
          paperRemaining: true,
          paperRollCapacity: true,
          disabledPackageIds: true,
          printerStatus: true,
          cameraStatus: true,
          appVersion: true,
          ipAddress: true,
          lastHeartbeat: true,
          partnerId: true,
        },
      });
      if (bound) {
        kiosk = bound;
        heartbeatKioskCache.set(cleanKey, {
          kiosk: bound,
          expiresAt: Date.now() + HEARTBEAT_READ_CACHE_TTL_MS,
        });
      }
    } catch {
      return {
        ok: false,
        closeCode: 4503,
        code: 'SERVICE_UNAVAILABLE',
        message: 'Gagal menyimpan ikatan perangkat fisik ke database.',
      };
    }
  }

  return { ok: true, kiosk };
}

registerBoothCacheInvalidator(invalidateKioskHeartbeatCache);

export interface CreateKioskDTO {
  name: string;
  location: string;
  code?: string;
  paperRollCapacity?: number;
  partnerId?: string | null;
  isLocked?: boolean;
  lockReason?: string;
}

export interface UpdateKioskDTO {
  name?: string;
  location?: string;
  paperRollCapacity?: number;
  partnerId?: string | null;
}

export interface HeartbeatPayload {
  status?: KioskStatus;
  paperRemaining?: number;
  paperEpoch?: string;
  printerStatus?: string;
  cameraStatus?: string;
  appVersion?: string;
  activeSessionId?: string;
  hardwareId?: string;
}

export interface PendingPrintCommand {
  id: string;
  sessionId: string;
  copies: number;
  reason: string;
  requestedBy: string;
  createdAt: string;
  layoutImageUrl?: string;
}

export interface KioskItemDto {
  id: string;
  code: string;
  name: string;
  location: string;
  partnerId: string | null;
  apiKey: string;
  hardwareId: string | null;
  status: KioskStatus;
  paperRemaining: number;
  paperRollCapacity: number;
  paperTrackingEnabled?: boolean;
  printerStatus: string | null;
  cameraStatus: string | null;
  isLocked: boolean;
  lockReason: string | null;
  lastHeartbeat: string | null;
  ipAddress: string | null;
  appVersion: string | null;
  createdAt: string;
  updatedAt: string;
  todayRevenue: number;
  todaySessionsCount: number;
}

export class KioskService {
  public static extractPaperEpoch = extractPaperEpoch;
  public static withNewPaperEpoch = withNewPaperEpoch;

  // Antrean perintah cetak jarak jauh per booth (In-Memory per VPS instance dengan TTL 15 menit & batas kapasitas)
  private static readonly PRINT_COMMAND_TTL_MS = 15 * 60 * 1000;
  private static readonly MAX_PRINT_COMMANDS_PER_KIOSK = 20;
  private static readonly MAX_PRINT_QUEUE_KIOSKS = 500;
  private static pendingPrintCommands = new Map<string, PendingPrintCommand[]>();

  private static isPrintCommandFresh(cmd: PendingPrintCommand, nowMs: number): boolean {
    const ts = Date.parse(cmd.createdAt);
    if (Number.isNaN(ts)) return true;
    return nowMs - ts <= KioskService.PRINT_COMMAND_TTL_MS;
  }

  public static enqueuePrintCommandOffline(kioskId: string, cmd: PendingPrintCommand): void {
    if (!kioskId) return;
    const nowMs = Date.now();
    if (KioskService.pendingPrintCommands.size >= KioskService.MAX_PRINT_QUEUE_KIOSKS) {
      for (const [key, list] of KioskService.pendingPrintCommands.entries()) {
        const fresh = list.filter((c) => KioskService.isPrintCommandFresh(c, nowMs));
        if (fresh.length === 0) KioskService.pendingPrintCommands.delete(key);
        else if (fresh.length !== list.length) KioskService.pendingPrintCommands.set(key, fresh);
      }
      if (
        KioskService.pendingPrintCommands.size >= KioskService.MAX_PRINT_QUEUE_KIOSKS &&
        !KioskService.pendingPrintCommands.has(kioskId)
      ) {
        const oldestKey = KioskService.pendingPrintCommands.keys().next().value;
        if (oldestKey !== undefined) KioskService.pendingPrintCommands.delete(oldestKey);
      }
    }

    const existing = (KioskService.pendingPrintCommands.get(kioskId) || []).filter((c) =>
      KioskService.isPrintCommandFresh(c, nowMs)
    );
    existing.push(cmd);
    if (existing.length > KioskService.MAX_PRINT_COMMANDS_PER_KIOSK) {
      existing.splice(0, existing.length - KioskService.MAX_PRINT_COMMANDS_PER_KIOSK);
    }
    KioskService.pendingPrintCommands.set(kioskId, existing);
  }

  public static queuePrintCommand(
    kioskId: string,
    cmd: PendingPrintCommand
  ): { deliveredRealtime: boolean; queuedOffline: boolean } {
    if (!kioskId) return { deliveredRealtime: false, queuedOffline: false };

    // Realtime-first: kirim langsung via WebSocket jika booth sedang terhubung (tanpa duplikasi di antrean heartbeat)
    const push = realtimeHub.sendCommandToBooth(kioskId, {
      id: cmd.id,
      command: 'REPRINT',
      payload: cmd as unknown as Record<string, unknown>,
      requestedBy: cmd.requestedBy,
      createdAt: cmd.createdAt,
    });
    if (push.deliveredRealtime) {
      humanLogger.info(
        'REMOTE_PRINT_WS',
        `Perintah cetak terkirim realtime ke booth ${kioskId}: Sesi ${cmd.sessionId} (${cmd.copies} lembar)`
      );
      return { deliveredRealtime: true, queuedOffline: false };
    }

    KioskService.enqueuePrintCommandOffline(kioskId, cmd);
    humanLogger.info('REMOTE_PRINT_QUEUE', `Perintah cetak didaftarkan untuk booth ${kioskId}: Sesi ${cmd.sessionId} (${cmd.copies} lembar)`);
    return { deliveredRealtime: false, queuedOffline: true };
  }

  public static popPrintCommands(kioskId: string): PendingPrintCommand[] {
    const cmds = KioskService.pendingPrintCommands.get(kioskId) || [];
    if (cmds.length > 0) {
      KioskService.pendingPrintCommands.delete(kioskId);
    }
    const nowMs = Date.now();
    return cmds.filter((c) => KioskService.isPrintCommandFresh(c, nowMs));
  }

  public static clearPrintCommands(kioskId: string): void {
    if (!kioskId) return;
    KioskService.pendingPrintCommands.delete(kioskId);
  }

  constructor(private prisma: PrismaClient) {}

  /**
   * Menghasilkan API Key unik dan aman untuk komputer booth
   * Format: mja_kiosk_live_[32 karakter hex]
   */
  public generateApiKey(): string {
    return `mja_kiosk_live_${crypto.randomBytes(16).toString('hex')}`;
  }

  /**
   * Mengambil daftar seluruh mesin booth beserta telemetri dan omzet hari ini (Batch GroupBy & Presisi WIB UTC+7)
   */
  async listKiosks(): Promise<KioskItemDto[]> {
    const kiosks = await this.prisma.kiosk.findMany({
      orderBy: { code: 'asc' },
    });

    const now = Date.now();
    const { rangeStart: startOfToday } = calculateWibDateRange('today');
    const kioskIds = kiosks.map((k) => k.id);

    // BATCH QUERY AGGREGATION: 1 query tunggal menggantikan N+1 sequential loop
    const todayAggregates = kioskIds.length > 0
      ? await this.prisma.session.groupBy({
          by: ['kioskId'],
          where: {
            kioskId: { in: kioskIds },
            createdAt: { gte: startOfToday },
            totalPrice: { gt: 0 },
            payments: {
              none: {
                paymentType: { in: ['TEST_BYPASS', 'test_bypass', 'BYPASS_PARTNER'] },
              },
            },
            OR: [
              { state: 'COMPLETED' },
              { payments: { some: { transactionStatus: 'settlement' } } },
              { accessCode: { isNot: null } },
            ],
          },
          _count: { id: true },
          _sum: { totalPrice: true },
        })
      : [];

    const aggMap = new Map<string, { count: number; revenue: number }>();
    for (const agg of todayAggregates) {
      if (agg.kioskId) {
        aggMap.set(agg.kioskId, {
          count: agg._count.id || 0,
          revenue: agg._sum.totalPrice || 0,
        });
      }
    }

    const result: KioskItemDto[] = [];

    for (const kiosk of kiosks) {
      // Evaluasi status online dinamis (jika heartbeat > 4 menit, tandai OFFLINE — menyesuaikan throttle DB write 3 menit)
      let effectiveStatus = kiosk.status;
      if (kiosk.isLocked) {
        effectiveStatus = KioskStatus.MAINTENANCE;
      } else if (!kiosk.lastHeartbeat || now - new Date(kiosk.lastHeartbeat).getTime() > 240000) {
        effectiveStatus = KioskStatus.OFFLINE;
      }

      const agg = aggMap.get(kiosk.id) || { count: 0, revenue: 0 };
      const todaySessionsCount = agg.count;
      const todayRevenue = agg.revenue;

      result.push({
        id: kiosk.id,
        code: kiosk.code,
        name: kiosk.name,
        location: kiosk.location,
        partnerId: kiosk.partnerId || null,
        apiKey: kiosk.apiKey,
        hardwareId: kiosk.hardwareId || null,
        status: effectiveStatus,
        paperRemaining: kiosk.paperRemaining,
        paperRollCapacity: kiosk.paperRollCapacity,
        paperTrackingEnabled: Array.isArray(kiosk.disabledPackageIds) && kiosk.disabledPackageIds.includes('__CFG:PAPER_TRACKING_ON__'),
        printerStatus: kiosk.printerStatus,
        cameraStatus: kiosk.cameraStatus,
        isLocked: kiosk.isLocked,
        lockReason: kiosk.lockReason,
        lastHeartbeat: kiosk.lastHeartbeat ? kiosk.lastHeartbeat.toISOString() : null,
        ipAddress: kiosk.ipAddress,
        appVersion: kiosk.appVersion,
        createdAt: kiosk.createdAt.toISOString(),
        updatedAt: kiosk.updatedAt.toISOString(),
        todayRevenue,
        todaySessionsCount,
      });
    }

    return result;
  }

  /**
   * Mengambil detail satu mesin booth berdasarkan ID
   */
  async getKioskById(id: string): Promise<KioskItemDto | null> {
    const kiosk = await this.prisma.kiosk.findUnique({
      where: { id },
    });
    if (!kiosk) return null;

    const { rangeStart: startOfToday } = calculateWibDateRange('today');

    let effectiveStatus = kiosk.status;
    if (kiosk.isLocked) {
      effectiveStatus = KioskStatus.MAINTENANCE;
    } else if (!kiosk.lastHeartbeat || Date.now() - new Date(kiosk.lastHeartbeat).getTime() > 240000) {
      effectiveStatus = KioskStatus.OFFLINE;
    }

    const todaySessionWhere: any = {
      kioskId: kiosk.id,
      createdAt: { gte: startOfToday },
      totalPrice: { gt: 0 },
      payments: {
        none: {
          paymentType: { in: ['TEST_BYPASS', 'test_bypass', 'BYPASS_PARTNER'] },
        },
      },
      OR: [
        { state: 'COMPLETED' },
        { payments: { some: { transactionStatus: 'settlement' } } },
        { accessCode: { isNot: null } },
      ],
    };

    const [todaySessionsCount, todayRevenueAgg] = await Promise.all([
      this.prisma.session.count({
        where: todaySessionWhere,
      }),
      this.prisma.session.aggregate({
        where: todaySessionWhere,
        _sum: {
          totalPrice: true,
        },
      }),
    ]);

    return {
      id: kiosk.id,
      code: kiosk.code,
      name: kiosk.name,
      location: kiosk.location,
      partnerId: kiosk.partnerId || null,
      apiKey: kiosk.apiKey,
      hardwareId: kiosk.hardwareId || null,
      status: effectiveStatus,
      paperRemaining: kiosk.paperRemaining,
      paperRollCapacity: kiosk.paperRollCapacity,
      paperTrackingEnabled: Array.isArray(kiosk.disabledPackageIds) && kiosk.disabledPackageIds.includes('__CFG:PAPER_TRACKING_ON__'),
      printerStatus: kiosk.printerStatus,
      cameraStatus: kiosk.cameraStatus,
      isLocked: kiosk.isLocked,
      lockReason: kiosk.lockReason,
      lastHeartbeat: kiosk.lastHeartbeat ? kiosk.lastHeartbeat.toISOString() : null,
      ipAddress: kiosk.ipAddress,
      appVersion: kiosk.appVersion,
      createdAt: kiosk.createdAt.toISOString(),
      updatedAt: kiosk.updatedAt.toISOString(),
      todayRevenue: todayRevenueAgg._sum.totalPrice || 0,
      todaySessionsCount,
    };
  }

  /**
   * Mendaftarkan komputer booth baru + catat Audit Log KIOSK_CREATED
   */
  async createKiosk(
    dto: CreateKioskDTO,
    meta?: { adminId?: string | null; ipAddress?: string | null }
  ) {
    let finalCode = dto.code ? dto.code.trim().toUpperCase() : '';

    if (!finalCode) {
      const totalCount = await this.prisma.kiosk.count();
      finalCode = `MJA-${String(totalCount + 1).padStart(2, '0')}`;
      let exists = await this.prisma.kiosk.findUnique({ where: { code: finalCode } });
      let counter = totalCount + 2;
      while (exists) {
        finalCode = `MJA-${String(counter).padStart(2, '0')}`;
        exists = await this.prisma.kiosk.findUnique({ where: { code: finalCode } });
        counter++;
      }
    } else {
      const existing = await this.prisma.kiosk.findUnique({ where: { code: finalCode } });
      if (existing) {
        throw new AppError(409, ErrorCode.CONFLICT, `Kode booth "${finalCode}" sudah terdaftar.`);
      }
    }

    if (dto.partnerId) {
      const partner = await this.prisma.partner.findUnique({
        where: { id: dto.partnerId },
        select: { id: true },
      });
      if (!partner) {
        throw new AppError(404, ErrorCode.NOT_FOUND, 'Mitra tujuan tidak ditemukan.');
      }
    }

    const apiKey = this.generateApiKey();
    const capacity = dto.paperRollCapacity && dto.paperRollCapacity > 0 ? dto.paperRollCapacity : 400;
    const initialLocked = Boolean(dto.isLocked);
    const initialLockReason = initialLocked
      ? (dto.lockReason?.trim() || 'Persiapan & instalasi booth baru')
      : null;

    const kiosk = await this.prisma.kiosk.create({
      data: {
        code: finalCode,
        name: dto.name.trim(),
        location: dto.location.trim(),
        apiKey,
        paperRemaining: capacity,
        paperRollCapacity: capacity,
        status: initialLocked ? KioskStatus.MAINTENANCE : KioskStatus.OFFLINE,
        isLocked: initialLocked,
        lockReason: initialLockReason,
        partnerId: dto.partnerId || null,
      },
    });

    await logAuditEvent(this.prisma, {
      action: 'KIOSK_CREATED',
      adminId: meta?.adminId ?? null,
      ipAddress: meta?.ipAddress ?? null,
      details: {
        kioskId: kiosk.id,
        code: kiosk.code,
        name: kiosk.name,
        location: kiosk.location,
        partnerId: kiosk.partnerId ?? null,
        isLocked: kiosk.isLocked,
      },
    });

    humanLogger.success(
      'KIOSK',
      `Booth baru terdaftar: [${kiosk.code}] ${kiosk.name} (${kiosk.location})${initialLocked ? ' [TERKUNCI / PERSIAPAN]' : ''}`
    );
    return kiosk;
  }

  /**
   * Memperbarui informasi mesin booth
   */
  async updateKiosk(id: string, dto: UpdateKioskDTO) {
    const existing = await this.prisma.kiosk.findUnique({ where: { id } });
    if (!existing) {
      throw new AppError(404, ErrorCode.NOT_FOUND, 'Mesin booth tidak ditemukan.');
    }

    if (dto.partnerId) {
      const partner = await this.prisma.partner.findUnique({ where: { id: dto.partnerId } });
      if (!partner) {
        throw new AppError(404, ErrorCode.NOT_FOUND, 'Mitra tujuan tidak ditemukan.');
      }
    }

    const ownerChanged = dto.partnerId !== undefined && dto.partnerId !== existing.partnerId;
    const runUpdate = async (tx: any) => {
      if (ownerChanged) {
        if (tx.operator?.updateMany) {
          await tx.operator.updateMany({
            where: dto.partnerId ? { kioskId: id, partnerId: { not: dto.partnerId } } : { kioskId: id },
            data: { kioskId: null, isActive: false },
          });
        }
        if (tx.accessCode?.updateMany) {
          await tx.accessCode.updateMany({
            where: {
              kioskId: id,
              status: { not: 'USED' },
              usedSessionId: null,
              ...(dto.partnerId ? { partnerId: { not: dto.partnerId } } : {}),
            },
            data: { status: 'REVOKED', kioskId: null },
          });
        }
      }
      return tx.kiosk.update({
        where: { id },
        data: {
          name: dto.name ? dto.name.trim() : undefined,
          location: dto.location ? dto.location.trim() : undefined,
          paperRollCapacity: dto.paperRollCapacity && dto.paperRollCapacity > 0 ? dto.paperRollCapacity : undefined,
          partnerId: dto.partnerId !== undefined ? dto.partnerId : undefined,
        },
      });
    };

    const updated =
      typeof this.prisma.$transaction === 'function'
        ? await this.prisma.$transaction((tx) => runUpdate(tx))
        : await runUpdate(this.prisma);

    invalidateBoothAuthCache({ kioskId: id, apiKey: existing.apiKey });
    if (ownerChanged) {
      realtimeHub.updateBoothPartner(id, updated.partnerId ?? null);
      invalidateOperatorAuthCache();
      TransactionEngineService.invalidateCache();
    }
    realtimeHub.sendCommandToBooth(id, {
      id: `cfg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      command: 'CONFIG_UPDATED',
      payload: {
        code: updated.code,
        name: updated.name,
        location: updated.location,
        paperRollCapacity: updated.paperRollCapacity,
      },
      requestedBy: 'Owner',
    });
    humanLogger.info('KIOSK', `Informasi booth [${updated.code}] berhasil diperbarui.`);
    return updated;
  }

  /**
   * Menghapus registrasi mesin booth beserta pembersihan relasi & pencabutan akses aman
   */
  async deleteKiosk(id: string, meta?: { adminId?: string | null; ipAddress?: string | null }) {
    const existing = await this.prisma.kiosk.findUnique({ where: { id } });
    if (!existing) {
      throw new AppError(404, ErrorCode.NOT_FOUND, 'Mesin booth tidak ditemukan.');
    }

    // Putuskan relasi dengan aman:
    // - Session & USED AccessCode tetap dipertahankan (kioskId = null) demi keutuhan audit finansial
    // - AccessCode aktif/belum dipakai khusus booth ini dibatalkan (REVOKED) agar tidak pindah booth
    // - Operator & Voucher khusus booth ini dinonaktifkan (isActive = false) agar hak akses tidak melebar
    await this.prisma.$transaction(async (tx) => {
      await tx.session.updateMany({
        where: { kioskId: id },
        data: { kioskId: null },
      });
      await tx.accessCode.updateMany({
        where: { kioskId: id, status: { not: 'USED' }, usedSessionId: null },
        data: { status: 'REVOKED', kioskId: null },
      });
      await tx.accessCode.updateMany({
        where: { kioskId: id },
        data: { kioskId: null },
      });
      await tx.operator.updateMany({
        where: { kioskId: id },
        data: { isActive: false, kioskId: null },
      });
      await tx.voucher.updateMany({
        where: { kioskId: id },
        data: { isActive: false, kioskId: null },
      });
      await tx.kiosk.delete({ where: { id } });
    });

    // Bersihkan antrean perintah & cache auth in-memory agar tidak tersisa di RAM VPS
    KioskService.clearPrintCommands(id);
    clearRemoteCommands(id);
    invalidateBoothAuthCache({ kioskId: id, apiKey: existing.apiKey });
    invalidateOperatorAuthCache();
    TransactionEngineService.invalidateCache();
    realtimeHub.sendCommandToBooth(id, {
      id: `revoke_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      command: 'LICENSE_REVOKED',
      payload: { code: existing.code },
      forceNow: true,
      requestedBy: 'Owner',
    });
    realtimeHub.disconnectBooth(id, 4001, 'LICENSE_REVOKED');

    await logAuditEvent(this.prisma, {
      action: 'KIOSK_DELETED',
      adminId: meta?.adminId,
      ipAddress: meta?.ipAddress,
      details: {
        kioskId: id,
        code: existing.code,
        name: existing.name,
        partnerId: existing.partnerId ?? null,
      },
    });

    humanLogger.warn('KIOSK', `Booth [${existing.code}] beserta API Key telah dicabut dan dihapus dari sistem armada.`);
    return { success: true, message: `Booth ${existing.code} berhasil dihapus dan akses API dicabut.` };
  }

  /**
   * Regenerasi API Key baru (Rotasi Kunci)
   */
  async rotateApiKey(id: string) {
    const existing = await this.prisma.kiosk.findUnique({ where: { id } });
    if (!existing) {
      throw new Error('Mesin booth tidak ditemukan.');
    }

    const newApiKey = this.generateApiKey();
    const updated = await this.prisma.kiosk.update({
      where: { id },
      data: { apiKey: newApiKey },
    });

    invalidateBoothAuthCache({ kioskId: id, apiKey: existing.apiKey });
    realtimeHub.sendCommandToBooth(id, {
      id: `keyrot_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      command: 'KEY_ROTATED',
      payload: { code: updated.code },
      forceNow: true,
      requestedBy: 'Owner',
    });
    realtimeHub.disconnectBooth(id, 4001, 'KEY_ROTATED');
    humanLogger.info('KIOSK', `API Key untuk booth [${updated.code}] berhasil dirotasi.`);
    return {
      id: updated.id,
      code: updated.code,
      apiKey: updated.apiKey,
    };
  }

  /**
   * Mengunci atau membuka mesin booth tertentu dari jarak jauh (Remote Lock)
   */
  async toggleLock(id: string, isLocked: boolean, lockReason?: string, forceNow = false) {
    const existing = await this.prisma.kiosk.findUnique({ where: { id } });
    if (!existing) {
      throw new Error('Mesin booth tidak ditemukan.');
    }

    const updated = await this.prisma.kiosk.update({
      where: { id },
      data: {
        isLocked,
        lockReason: isLocked ? (lockReason || 'Pengisian ulang kertas / pemeliharaan berkala') : null,
        status: isLocked ? KioskStatus.MAINTENANCE : (existing.status === KioskStatus.MAINTENANCE ? KioskStatus.ONLINE : existing.status),
      },
    });

    invalidateBoothAuthCache({ kioskId: id, apiKey: existing.apiKey });
    const pushRes = realtimeHub.sendCommandToBooth(id, {
      id: `lock_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      command: isLocked ? 'LOCK' : 'UNLOCK',
      payload: isLocked
        ? { isLocked: true, lockReason: updated.lockReason, forceNow: Boolean(forceNow) }
        : { isLocked: false },
      forceNow: Boolean(forceNow),
      requestedBy: 'Owner',
    });
    humanLogger.info(
      'KIOSK',
      `Booth [${updated.code}] ${isLocked ? 'DIKUNCI' : 'DIBUKA'}: ${updated.lockReason || 'Normal'}`
    );

    return {
      id: updated.id,
      code: updated.code,
      isLocked: updated.isLocked,
      lockReason: updated.lockReason,
      status: updated.status,
      deliveredRealtime: pushRes.deliveredRealtime,
    };
  }

  /**
   * Memproses Heartbeat dari mesin booth fisik
   * Diotentikasi menggunakan Header `X-Booth-Key`
   */
  async processHeartbeat(apiKey: string, payload: HeartbeatPayload, ipAddress?: string) {
    if (!apiKey) {
      throw new AppError(401, ErrorCode.UNAUTHORIZED, 'Header X-Booth-Key wajib disertakan.');
    }

    const nowMs = Date.now();
    const invalidExp = invalidHeartbeatKeyCache.get(apiKey);
    if (invalidExp && invalidExp > nowMs) {
      throw new AppError(401, ErrorCode.UNAUTHORIZED, 'Kunci otentikasi booth tidak valid atau mesin belum terdaftar.');
    }
    if (invalidExp) {
      invalidHeartbeatKeyCache.delete(apiKey);
    }

    // Cek RAM cache terlebih dahulu (0 query DB Supabase saat booth idle dalam jendela 90 detik)
    let kiosk: CachedHeartbeatKiosk | null = null;
    const cachedEntry = heartbeatKioskCache.get(apiKey);
    if (cachedEntry && cachedEntry.expiresAt > nowMs) {
      kiosk = cachedEntry.kiosk;
    } else {
      if (cachedEntry) heartbeatKioskCache.delete(apiKey);
      const found = await this.prisma.kiosk.findUnique({
        where: { apiKey },
        select: {
          id: true,
          code: true,
          name: true,
          location: true,
          status: true,
          hardwareId: true,
          isLocked: true,
          lockReason: true,
          paperRemaining: true,
          paperRollCapacity: true,
          disabledPackageIds: true,
          printerStatus: true,
          cameraStatus: true,
          appVersion: true,
          ipAddress: true,
          lastHeartbeat: true,
          partnerId: true,
        },
      });
      if (found) {
        kiosk = found;
        if (heartbeatKioskCache.size >= 500) {
          const oldestKey = heartbeatKioskCache.keys().next().value;
          if (oldestKey !== undefined) heartbeatKioskCache.delete(oldestKey);
        }
        heartbeatKioskCache.set(apiKey, { kiosk: found, expiresAt: nowMs + HEARTBEAT_READ_CACHE_TTL_MS });
      }
    }

    if (!kiosk) {
      if (invalidHeartbeatKeyCache.size >= 1000) {
        const oldestKey = invalidHeartbeatKeyCache.keys().next().value;
        if (oldestKey !== undefined) invalidHeartbeatKeyCache.delete(oldestKey);
      }
      invalidHeartbeatKeyCache.set(apiKey, nowMs + INVALID_KEY_CACHE_TTL_MS);
      throw new AppError(401, ErrorCode.UNAUTHORIZED, 'Kunci otentikasi booth tidak valid atau mesin belum terdaftar.');
    }

    // HARDWARE BINDING GUARDRAIL (1 Kunci Lisensi = 1 Perangkat Fisik):
    // Jika booth sudah terikat ke hardwareId tertentu, permintaan TANPA hardwareId atau hardwareId berbeda WAJIB ditolak
    const incomingHw = (payload.hardwareId || '').trim();
    if (kiosk.hardwareId) {
      if (!incomingHw || kiosk.hardwareId !== incomingHw) {
        throw new AppError(
          403,
          ErrorCode.FORBIDDEN,
          `Kunci lisensi ini sudah terikat pada perangkat fisik lain (ID: ${kiosk.hardwareId}). 1 Kunci lisensi hanya diizinkan untuk 1 booth fisik.`
        );
      }
    }

    let nextStatus = payload.status || KioskStatus.ONLINE;
    if (kiosk.isLocked) {
      nextStatus = KioskStatus.MAINTENANCE;
    }

    // Throttle penulisan DB ke Supabase: hanya tulis jika ada perubahan state/kertas/hardwareId, atau lastHeartbeat >= 3 menit lalu
    const cloudPaperEpoch = KioskService.extractPaperEpoch(kiosk.disabledPackageIds);
    const hasPendingCloudRefill = Boolean(cloudPaperEpoch && payload.paperEpoch !== cloudPaperEpoch);

    const statusChanged = nextStatus !== kiosk.status;
    const paperChanged =
      !hasPendingCloudRefill &&
      payload.paperRemaining !== undefined &&
      payload.paperRemaining !== kiosk.paperRemaining;
    const hwNeedsBind = Boolean(incomingHw && !kiosk.hardwareId);
    const heartbeatStale =
      !kiosk.lastHeartbeat || Date.now() - new Date(kiosk.lastHeartbeat).getTime() >= 180_000;

    let updated = kiosk;
    if (statusChanged || paperChanged || hwNeedsBind || heartbeatStale) {
      const dataToUpdate: any = {
        lastHeartbeat: new Date(),
        status: nextStatus,
        paperRemaining:
          !hasPendingCloudRefill && payload.paperRemaining !== undefined
            ? payload.paperRemaining
            : kiosk.paperRemaining,
        printerStatus: payload.printerStatus || kiosk.printerStatus,
        cameraStatus: payload.cameraStatus || kiosk.cameraStatus,
        appVersion: payload.appVersion || kiosk.appVersion,
        ipAddress: ipAddress || kiosk.ipAddress,
      };

      // Otomatis bind hardwareId pada heartbeat pertama jika belum terikat
      if (hwNeedsBind) {
        dataToUpdate.hardwareId = incomingHw;
        humanLogger.success('KIOSK', `Perangkat fisik [${kiosk.code}] berhasil terikat ke Hardware ID: ${incomingHw}`);
      }

      updated = await this.prisma.kiosk.update({
        where: { id: kiosk.id },
        data: dataToUpdate,
        select: {
          id: true,
          code: true,
          name: true,
          location: true,
          status: true,
          isLocked: true,
          lockReason: true,
          hardwareId: true,
          paperRemaining: true,
          paperRollCapacity: true,
          disabledPackageIds: true,
          printerStatus: true,
          cameraStatus: true,
          appVersion: true,
          ipAddress: true,
          lastHeartbeat: true,
          partnerId: true,
        },
      });
      // Perbarui RAM cache dengan state terbaru setelah tulis DB
      heartbeatKioskCache.set(apiKey, { kiosk: updated, expiresAt: Date.now() + HEARTBEAT_READ_CACHE_TTL_MS });
    }

    const pendingCommands = KioskService.popPrintCommands(kiosk.id);
    const pendingRemoteCommands = popRemoteCommands(kiosk.id);
    const env = getEnv();
    // Opsi A (Zero Master Secret Broadcast): Jangan pernah menyiarkan S3_ACCESS_KEY / S3_SECRET_KEY ke PC booth!
    // Booth mengunggah berkas melalui endpoint Presigned PUT URL berbatas waktu (`POST /api/kiosk/upload-urls`).
    const r2Config =
      !updated.isLocked && env.S3_ENDPOINT && env.S3_ACCESS_KEY && env.S3_SECRET_KEY
        ? {
            uploadMode: 'presigned' as const,
            r2PublicDomain: env.R2_PUBLIC_DOMAIN || 'https://tampung.minja.my.id',
          }
        : undefined;

    return {
      success: true,
      kioskId: updated.id,
      code: updated.code,
      name: updated.name,
      location: updated.location,
      isLocked: updated.isLocked,
      lockReason: updated.lockReason || (updated.isLocked ? 'Pengisian ulang kertas foto / pemeliharaan berkala' : undefined),
      paperRemaining: updated.paperRemaining,
      paperRollCapacity: updated.paperRollCapacity,
      paperEpoch: cloudPaperEpoch || undefined,
      isPaperTrackingEnabled: Array.isArray(updated.disabledPackageIds) && updated.disabledPackageIds.includes('__CFG:PAPER_TRACKING_ON__'),
      pendingPrintCommands: pendingCommands,
      pendingRemoteCommands,
      r2Config,
      serverTime: new Date().toISOString(),
    };
  }

  /**
   * Super Admin / Partner: Melepas ikatan perangkat fisik (Hardware ID) agar kunci bisa dipindahkan ke PC baru
   */
  async resetHardwareBinding(kioskId: string) {
    const kiosk = await this.prisma.kiosk.findUnique({ where: { id: kioskId } });
    if (!kiosk) {
      throw new AppError(404, ErrorCode.NOT_FOUND, 'Mesin booth tidak ditemukan.');
    }

    await this.prisma.kiosk.update({
      where: { id: kioskId },
      data: { hardwareId: null },
    });
    invalidateBoothAuthCache({ kioskId, apiKey: kiosk.apiKey });

    humanLogger.info('KIOSK', `Ikatan perangkat fisik booth [${kiosk.code}] telah di-reset (unbound). Kunci API siap dipasangkan ke PC baru.`);

    return {
      success: true,
      message: `Ikatan perangkat fisik untuk booth [${kiosk.code}] berhasil dilepas. Kunci API kini dapat digunakan di komputer baru.`,
    };
  }
}

