// server/src/services/partner.service.ts
// Service Manajemen Mitra Franchise / Pemilik Lokasi (Tier 2 RBAC)
// Menangani pendaftaran partner, penetapan booth, omzet cabang, dan manajemen akun operator kasir

import path from 'node:path';
import type { PrismaClient } from '@prisma/client';
import { AppError, ErrorCode } from '../types/common.types.js';
import { hashPin, verifyPin, signCustomToken, calculateGraduatedLockout } from '../utils/auth.util.js';
import { humanLogger } from '../utils/humanLogger.js';
import { formatSessionCode } from '../utils/session.util.js';
import { AccessCodeService } from './accessCode.service.js';
import { emailService } from './email.service.js';
import { getEnv } from '../config/env.js';
import { persistBrandingFile, cleanupOldBrandingFile, sanitizeJsonPayload } from './settings.service.js';
import { TransactionEngineService } from './transactionEngine.service.js';
import { invalidateKioskHeartbeatCache } from './kiosk.service.js';
import { extractPaperEpoch, withNewPaperEpoch } from '../utils/kioskConfig.util.js';
import { dispatchRemoteCommand } from '../utils/remoteCommandQueue.util.js';
import { realtimeHub } from './realtimeHub.service.js';
import { logAuditEvent } from './audit.service.js';
import {
  invalidateBoothAuthCache,
  invalidatePartnerAuthCache,
  invalidateOperatorAuthCache,
} from '../middleware/auth.middleware.js';

export interface CreatePartnerInput {
  name: string;
  email: string;
  password: string;
  phone?: string;
  revenueSharePct?: number;
}

export interface UpdatePartnerInput {
  name?: string;
  email?: string;
  password?: string;
  phone?: string | null;
  revenueSharePct?: number;
  receiptHeader?: string | null;
  receiptFooter?: string | null;
  receiptAddress?: string | null;
  receiptSocial?: string | null;
  receiptPolicy?: string | null;
  receiptPaperWidth?: number | null;
  receiptConfig?: any;
  isActive?: boolean;
}

export interface CreateOperatorInput {
  name: string;
  username: string;
  pin: string;
  kioskId?: string;
}

export interface UpdateOperatorInput {
  name?: string;
  pin?: string;
  kioskId?: string | null;
  isActive?: boolean;
}

/**
 * Menghitung rentang tanggal presisi berbasis Waktu Indonesia Barat (WIB / UTC+7).
 * Berfungsi stabil di server mana pun (UTC VPS, Cloud, Local).
 */
import { calculateWibDateRange, formatWibDateYmd } from '../utils/date.util.js';
import { escapeCsvCell } from '../utils/csv.util.js';
export { calculateWibDateRange, formatWibDateYmd };

export class PartnerService {
  constructor(private prisma: PrismaClient) { }

  /**
   * Super Admin: Mengambil daftar seluruh partner & statistik performa
   */
  async listPartners() {
    const partners = await this.prisma.partner.findMany({
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        revenueSharePct: true,
        receiptHeader: true,
        receiptFooter: true,
        receiptAddress: true,
        receiptSocial: true,
        receiptPolicy: true,
        receiptPaperWidth: true,
        receiptConfig: true,
        isActive: true,
        lastLoginAt: true,
        createdAt: true,
        kiosks: {
          select: {
            id: true,
            code: true,
            name: true,
            status: true,
            paperRemaining: true,
          },
        },
        operators: {
          select: {
            id: true,
            name: true,
            username: true,
            isActive: true,
            kioskId: true,
          },
        },
      },
    });

    return partners.map((p) => ({
      id: p.id,
      name: p.name,
      email: p.email,
      phone: p.phone,
      revenueSharePct: p.revenueSharePct,
      receiptHeader: p.receiptHeader,
      receiptFooter: p.receiptFooter,
      receiptAddress: (p as any).receiptAddress || null,
      receiptSocial: (p as any).receiptSocial || null,
      receiptPolicy: (p as any).receiptPolicy || null,
      receiptPaperWidth: (p as any).receiptPaperWidth || 58,
      receiptConfig: (p as any).receiptConfig || null,
      isActive: p.isActive,
      kiosksCount: p.kiosks.length,
      operatorsCount: p.operators.length,
      kiosks: p.kiosks,
      operators: p.operators,
      createdAt: p.createdAt.toISOString(),
    }));
  }

  /**
   * Super Admin: Membuat partner baru + catat Audit Log PARTNER_CREATED
   */
  async createPartner(
    input: CreatePartnerInput,
    meta?: { adminId?: string | null; ipAddress?: string | null }
  ) {
    const normalizedEmail = input.email.toLowerCase().trim();
    const existing = await this.prisma.partner.findUnique({
      where: { email: normalizedEmail },
    });
    if (existing) {
      throw new AppError(400, ErrorCode.CONFLICT, 'Email partner sudah terdaftar.');
    }

    const passwordHash = await hashPin(input.password);
    const created = await this.prisma.partner.create({
      data: {
        name: input.name.trim(),
        email: normalizedEmail,
        passwordHash,
        phone: input.phone?.trim() || null,
        revenueSharePct: input.revenueSharePct ?? 70,
        isActive: true,
      },
    });

    await logAuditEvent(this.prisma, {
      action: 'PARTNER_CREATED',
      adminId: meta?.adminId ?? null,
      ipAddress: meta?.ipAddress ?? null,
      details: {
        partnerId: created.id,
        name: created.name,
        email: created.email,
        revenueSharePct: created.revenueSharePct,
      },
    });

    humanLogger.success('PARTNER', `Mitra baru berhasil didaftarkan: [${created.name}] (${created.email})`);

    return {
      id: created.id,
      name: created.name,
      email: created.email,
      phone: created.phone,
      revenueSharePct: created.revenueSharePct,
      isActive: created.isActive,
      createdAt: created.createdAt.toISOString(),
    };
  }

  /**
   * Super Admin / Mitra: Memperbarui profil mitra (nama, kontak, struk thermal; bidang admin hanya jika allowAdminFields=true)
   */
  async updatePartner(
    partnerId: string,
    input: UpdatePartnerInput,
    options: { allowAdminFields?: boolean } = {}
  ) {
    const allowAdminFields = options.allowAdminFields === true;
    const partner = await this.prisma.partner.findUnique({ where: { id: partnerId } });
    if (!partner) {
      throw new AppError(404, ErrorCode.NOT_FOUND, 'Mitra tidak ditemukan.');
    }

    const data: any = {};
    if (input.name) data.name = input.name.trim();
    if (input.phone !== undefined) data.phone = input.phone?.trim() || null;
    if (allowAdminFields && input.email) {
      const email = input.email.toLowerCase().trim();
      if (email !== partner.email) {
        const exist = await this.prisma.partner.findUnique({ where: { email } });
        if (exist) throw new AppError(400, ErrorCode.CONFLICT, 'Email sudah digunakan oleh mitra lain.');
        data.email = email;
      }
    }
    if (allowAdminFields && input.password) {
      data.passwordHash = await hashPin(input.password);
    }
    if (allowAdminFields && input.revenueSharePct !== undefined) {
      data.revenueSharePct = input.revenueSharePct;
    }
    if (input.receiptHeader !== undefined) {
      data.receiptHeader = input.receiptHeader;
    }
    if (input.receiptFooter !== undefined) {
      data.receiptFooter = input.receiptFooter;
    }
    if (input.receiptAddress !== undefined) {
      data.receiptAddress = input.receiptAddress;
    }
    if (input.receiptSocial !== undefined) {
      data.receiptSocial = input.receiptSocial;
    }
    if (input.receiptPolicy !== undefined) {
      data.receiptPolicy = input.receiptPolicy;
    }
    if (input.receiptPaperWidth !== undefined) {
      data.receiptPaperWidth = input.receiptPaperWidth;
    }
    let pendingLogoCleanup: { prevUrl: string | null | undefined; nextUrl: string | null; requiredPrefix: string } | null = null;
    const safeOwnerTag = partnerId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
    const ownerLogoPrefix = `receipt_logo_${safeOwnerTag}_`;

    if (input.receiptConfig !== undefined) {
      const prevLogoUrl = (partner as any).receiptConfig?.logoUrl as string | null | undefined;
      if (input.receiptConfig && typeof input.receiptConfig === 'object') {
        const cleanConfig: Record<string, unknown> = { ...input.receiptConfig };
        // HARD GUARDRAIL (Rule 8 + Anti Cross-Tenant File Delete):
        // Logo struk mitra wajib berupa Data URL raster valid (disimpan ber-prefix partnerId) atau path miliknya sendiri.
        if (cleanConfig.logoUrl !== undefined && cleanConfig.logoUrl !== null && cleanConfig.logoUrl !== '') {
          if (typeof cleanConfig.logoUrl !== 'string') {
            throw new AppError(400, ErrorCode.VALIDATION_ERROR, 'Format logoUrl tidak valid.');
          }
          const trimmedLogo = cleanConfig.logoUrl.trim();
          const lowerLogo = trimmedLogo.toLowerCase();
          if (lowerLogo.startsWith('data:')) {
            cleanConfig.logoUrl = (await persistBrandingFile(trimmedLogo, 'receipt_logo', partnerId)) || null;
          } else if (trimmedLogo.startsWith('/storage/branding/')) {
            const base = path.basename(trimmedLogo);
            const isOwnScopedLogo = base.startsWith(ownerLogoPrefix);
            const isUnchangedLegacyLogo = trimmedLogo === prevLogoUrl && base.startsWith('receipt_logo_');
            if (!isOwnScopedLogo && !isUnchangedLegacyLogo) {
              throw new AppError(
                400,
                ErrorCode.VALIDATION_ERROR,
                'URL logo struk tidak valid atau bukan milik akun mitra ini.'
              );
            }
            cleanConfig.logoUrl = `/storage/branding/${base}`;
          } else {
            throw new AppError(
              400,
              ErrorCode.VALIDATION_ERROR,
              'Logo struk wajib diunggah sebagai gambar PNG/JPG/WebP yang sah.'
            );
          }
        } else if (cleanConfig.logoUrl === '') {
          cleanConfig.logoUrl = null;
        }

        const sanitizedConfig = sanitizeJsonPayload(cleanConfig) as Record<string, unknown>;
        if (cleanConfig.logoUrl !== undefined) {
          sanitizedConfig.logoUrl = cleanConfig.logoUrl;
        }
        data.receiptConfig = sanitizedConfig;
        pendingLogoCleanup = {
          prevUrl: prevLogoUrl,
          nextUrl: (sanitizedConfig.logoUrl as string | null) ?? null,
          requiredPrefix: ownerLogoPrefix,
        };
      } else {
        data.receiptConfig = input.receiptConfig;
        pendingLogoCleanup = {
          prevUrl: prevLogoUrl,
          nextUrl: null,
          requiredPrefix: ownerLogoPrefix,
        };
      }
    }
    if (allowAdminFields && input.isActive !== undefined) {
      data.isActive = input.isActive;
    }

    const updated = await this.prisma.partner.update({
      where: { id: partnerId },
      data,
    });

    // Hapus file logo lama HANYA SETELAH transaksi DB berhasil & terikat prefix partnerId
    if (pendingLogoCleanup) {
      await cleanupOldBrandingFile(pendingLogoCleanup.prevUrl, pendingLogoCleanup.nextUrl, {
        requiredPrefix: pendingLogoCleanup.requiredPrefix,
      });
    }

    if (allowAdminFields && input.isActive !== undefined) {
      invalidatePartnerAuthCache(partnerId);
    }
    if (allowAdminFields && input.revenueSharePct !== undefined) {
      TransactionEngineService.invalidateCache();
    }

    humanLogger.success('PARTNER', `Profil mitra diperbarui: [${updated.name}]`);

    return {
      id: updated.id,
      name: updated.name,
      email: updated.email,
      phone: updated.phone,
      revenueSharePct: updated.revenueSharePct,
      receiptHeader: updated.receiptHeader,
      receiptFooter: updated.receiptFooter,
      receiptAddress: (updated as any).receiptAddress || null,
      receiptSocial: (updated as any).receiptSocial || null,
      receiptPolicy: (updated as any).receiptPolicy || null,
      receiptPaperWidth: (updated as any).receiptPaperWidth || 58,
      receiptConfig: (updated as any).receiptConfig || null,
      isActive: updated.isActive,
    };
  }

  /**
   * Super Admin: Menghapus mitra franchise dan melepaskan seluruh booth terkait kembali ke Pusat
   */
  async deletePartner(partnerId: string, meta?: { adminId?: string | null; ipAddress?: string | null }) {
    const partner = await this.prisma.partner.findUnique({ where: { id: partnerId } });
    if (!partner) {
      throw new AppError(404, ErrorCode.NOT_FOUND, 'Mitra tidak ditemukan.');
    }

    const prevLogoUrl = (partner as any).receiptConfig?.logoUrl as string | null | undefined;
    let deletedVouchersCount = 0;
    let deletedOperatorsCount = 0;
    let detachedKiosksCount = 0;
    let deletedUnusedPassCount = 0;

    await this.prisma.$transaction(async (tx) => {
      // 1. Lepaskan seluruh kiosk/booth milik partner ini kembali ke Pusat Minja (partnerId = null)
      const kRes = await tx.kiosk.updateMany({
        where: { partnerId },
        data: { partnerId: null },
      });
      detachedKiosksCount = kRes?.count ?? 0;

      // 2. Hapus AccessCode yang BELUM dipakai agar kode tunai partner nonaktif tidak bisa ditebus
      if (tx.accessCode?.deleteMany) {
        const acDel = await tx.accessCode.deleteMany({
          where: {
            OR: [{ partnerId }, { operator: { partnerId } }],
            status: { not: 'USED' },
            usedSessionId: null,
          },
        });
        deletedUnusedPassCount = acDel?.count ?? 0;
      }

      // 3. Putuskan FK operatorId & partnerId pada AccessCode historis (USED) BEFORE menghapus operator/partner
      //    Mencegah error FK access_codes_operator_id_fkey sekaligus menjaga histori transaksi Pusat tetap utuh
      if (tx.accessCode?.updateMany) {
        await tx.accessCode.updateMany({
          where: { OR: [{ partnerId }, { operator: { partnerId } }] },
          data: { operatorId: null, partnerId: null },
        });
      }

      // 4. Hapus voucher milik partner
      const vRes = await tx.voucher.deleteMany({
        where: { partnerId },
      });
      deletedVouchersCount = vRes?.count ?? 0;

      // 5. Hapus operator kasir milik partner
      const oRes = await tx.operator.deleteMany({
        where: { partnerId },
      });
      deletedOperatorsCount = oRes?.count ?? 0;

      // 6. Hapus entitas partner
      await tx.partner.delete({
        where: { id: partnerId },
      });
    });

    // 7. Bersihkan file logo struk milik partner dari disk VPS (ketat sesuai prefix partnerId / format legacy receipt_logo)
    const safeOwnerTag = partnerId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
    await cleanupOldBrandingFile(prevLogoUrl, null, {
      requiredPrefix: `receipt_logo_${safeOwnerTag}_`,
      allowLegacyReceiptLogo: true,
    });

    await logAuditEvent(this.prisma, {
      action: 'PARTNER_DELETED',
      adminId: meta?.adminId,
      ipAddress: meta?.ipAddress,
      details: {
        partnerId,
        partnerName: partner.name,
        email: partner.email,
        detachedKiosksCount,
        deletedUnusedPassCount,
        deletedVouchersCount,
        deletedOperatorsCount,
      },
    });

    invalidateBoothAuthCache({ partnerId });
    realtimeHub.detachPartnerBooths(partnerId);
    realtimeHub.disconnectPortalPrincipals({ partnerId });
    invalidatePartnerAuthCache(partnerId);
    humanLogger.success('PARTNER', `Mitra [${partner.name}] berhasil dihapus & seluruh booth dikembalikan ke Pusat.`);
    return { success: true, message: `Mitra ${partner.name} berhasil dihapus.` };
  }

  /**
   * Super Admin: Menugaskan kiosk ke partner
   */
  async assignKiosk(kioskId: string, partnerId: string | null) {
    const kiosk = await this.prisma.kiosk.findUnique({ where: { id: kioskId } });
    if (!kiosk) {
      throw new AppError(404, ErrorCode.NOT_FOUND, 'Kiosk tidak ditemukan.');
    }

    if (partnerId !== null) {
      const targetPartner = await this.prisma.partner.findUnique({
        where: { id: partnerId },
        select: { id: true },
      });
      if (!targetPartner) {
        throw new AppError(404, ErrorCode.NOT_FOUND, 'Mitra tujuan tidak ditemukan.');
      }
    }

    const ownerChanged = kiosk.partnerId !== partnerId;
    const runReassign = async (tx: any) => {
      if (ownerChanged) {
        // Putuskan & nonaktifkan operator mitra lama yang terikat ke booth ini agar nol IDOR lintas-mitra
        if (tx.operator?.updateMany) {
          await tx.operator.updateMany({
            where: partnerId ? { kioskId, partnerId: { not: partnerId } } : { kioskId },
            data: { kioskId: null, isActive: false },
          });
        }
        // Cabut kode PASS aktif milik mitra lama yang terikat pada booth ini
        if (tx.accessCode?.updateMany) {
          await tx.accessCode.updateMany({
            where: {
              kioskId,
              status: { not: 'USED' },
              usedSessionId: null,
              ...(partnerId ? { partnerId: { not: partnerId } } : {}),
            },
            data: { status: 'REVOKED', kioskId: null },
          });
        }
      }
      return tx.kiosk.update({
        where: { id: kioskId },
        data: { partnerId },
        include: { partner: { select: { id: true, name: true, email: true } } },
      });
    };

    const updated =
      typeof this.prisma.$transaction === 'function'
        ? await this.prisma.$transaction((tx) => runReassign(tx))
        : await runReassign(this.prisma);

    invalidateBoothAuthCache({ kioskId, apiKey: kiosk.apiKey });
    if (ownerChanged) {
      realtimeHub.updateBoothPartner(kioskId, partnerId);
      invalidateOperatorAuthCache();
      TransactionEngineService.invalidateCache();
    }

    return {
      id: updated.id,
      code: updated.code,
      name: updated.name,
      partnerId: updated.partnerId,
      partner: updated.partner,
    };
  }

  /**
   * Partner: Login mandiri mitra dengan proteksi lockout bertahap
   */
  async partnerLogin(email: string, pass: string) {
    const partner = await this.prisma.partner.findUnique({
      where: { email: email.toLowerCase().trim() },
    });

    if (!partner || !partner.isActive) {
      throw new AppError(401, ErrorCode.UNAUTHORIZED, 'Email atau kata sandi mitra salah / akun dinonaktifkan.');
    }

    const now = new Date();

    // 1. Cek status lockout bertahap
    if (partner.lockedUntil && partner.lockedUntil > now) {
      const remainingMinutes = Math.ceil((partner.lockedUntil.getTime() - now.getTime()) / (60 * 1000));
      throw new AppError(
        423,
        ErrorCode.ADMIN_LOCKED_OUT,
        `Akun mitra terkunci sementara demi keamanan karena salah kata sandi. Coba lagi dalam ${remainingMinutes} menit.`,
        { lockedUntil: partner.lockedUntil.toISOString(), remainingMinutes }
      );
    }

    // 2. Verifikasi kata sandi
    const isValid = await verifyPin(pass, partner.passwordHash);
    if (!isValid) {
      const newAttempts = (partner.failedAttempts || 0) + 1;
      const lockoutTier = calculateGraduatedLockout(newAttempts);
      const lockedUntil = lockoutTier ? lockoutTier.lockedUntil : null;

      await this.prisma.partner.update({
        where: { id: partner.id },
        data: {
          failedAttempts: newAttempts,
          lockedUntil,
        },
      });

      if (lockoutTier && lockedUntil) {
        throw new AppError(
          423,
          ErrorCode.ADMIN_LOCKED_OUT,
          `Kata sandi salah ${newAttempts} kali berturut-turut. Akun dikunci sementara selama ${lockoutTier.minutes} menit demi keamanan.`,
          { lockedUntil: lockedUntil.toISOString(), remainingMinutes: lockoutTier.minutes }
        );
      }

      const remainingAttempts = Math.max(1, 3 - newAttempts);
      throw new AppError(
        401,
        ErrorCode.UNAUTHORIZED,
        `Email atau kata sandi salah. Percobaan tersisa sebelum akun dikunci: ${remainingAttempts} kali.`
      );
    }

    // Reset status lockout jika login berhasil
    await this.prisma.partner.update({
      where: { id: partner.id },
      data: {
        failedAttempts: 0,
        lockedUntil: null,
        lastLoginAt: new Date(),
      },
    });

    const { token, expiresAt } = signCustomToken({
      sub: partner.id,
      role: 'partner',
      partnerId: partner.id,
      expiresIn: '24h',
    });

    return {
      token,
      expiresAt,
      partner: {
        id: partner.id,
        name: partner.name,
        email: partner.email,
        phone: partner.phone,
        revenueSharePct: partner.revenueSharePct,
        receiptHeader: partner.receiptHeader,
        receiptFooter: partner.receiptFooter,
        receiptAddress: (partner as any).receiptAddress || null,
        receiptSocial: (partner as any).receiptSocial || null,
        receiptPolicy: (partner as any).receiptPolicy || null,
        receiptPaperWidth: (partner as any).receiptPaperWidth || 58,
        receiptConfig: (partner as any).receiptConfig || null,
      },
    };
  }

  /**
   * Partner: Ganti kata sandi mandiri
   */
  async changePassword(partnerId: string, currentPass: string, newPass: string) {
    const partner = await this.prisma.partner.findUnique({
      where: { id: partnerId },
    });
    if (!partner) {
      throw new AppError(404, ErrorCode.NOT_FOUND, 'Akun mitra tidak ditemukan.');
    }

    const isMatch = await verifyPin(currentPass, partner.passwordHash);
    if (!isMatch) {
      throw new AppError(401, ErrorCode.UNAUTHORIZED, 'Kata sandi saat ini yang Anda masukkan salah.');
    }

    if (!newPass || newPass.trim().length < 6) {
      throw new AppError(400, ErrorCode.VALIDATION_ERROR, 'Kata sandi baru minimal harus 6 karakter.');
    }

    const newHash = await hashPin(newPass.trim());
    await this.prisma.partner.update({
      where: { id: partnerId },
      data: {
        passwordHash: newHash,
      },
    });

    humanLogger.success('PARTNER', `Mitra [${partner.name}] berhasil memperbarui kata sandi secara mandiri.`);
    return {
      success: true,
      message: 'Kata sandi berhasil diperbarui. Silakan gunakan kata sandi baru untuk login berikutnya.',
    };
  }

  /**
   * Partner: Mengambil booth milik partner sendiri
   */
  async getMyKiosks(partnerId: string) {
    const kiosks = await this.prisma.kiosk.findMany({
      where: { partnerId },
      orderBy: { code: 'asc' },
    });

    const { rangeStart: startOfTodayWib } = calculateWibDateRange('today');
    const now = Date.now();
    const kioskIds = kiosks.map((k) => k.id);

    // BATCH QUERY AGGREGATION: 1 query tunggal menggantikan N loop aggregate
    const todayAggregates = kioskIds.length > 0
      ? await this.prisma.session.groupBy({
          by: ['kioskId'],
          where: {
            kioskId: { in: kioskIds },
            createdAt: { gte: startOfTodayWib },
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
          _sum: { totalPrice: true, photosPrinted: true },
          _count: { id: true },
        })
      : [];

    const aggMap = new Map<string, { revenue: number; count: number; prints: number }>();
    for (const agg of todayAggregates) {
      if (agg.kioskId) {
        aggMap.set(agg.kioskId, {
          revenue: agg._sum.totalPrice || 0,
          count: agg._count.id || 0,
          prints: agg._sum.photosPrinted || 0,
        });
      }
    }

    return kiosks.map((k) => {
      // Dynamic status check (>4m = OFFLINE — menyesuaikan throttle DB write 3 menit)
      let dynamicStatus = k.status;
      if (k.lastHeartbeat) {
        const diffMs = now - k.lastHeartbeat.getTime();
        if (diffMs > 240000 && k.status !== 'MAINTENANCE') {
          dynamicStatus = 'OFFLINE';
        }
      }

      const agg = aggMap.get(k.id) || { revenue: 0, count: 0, prints: 0 };

      return {
        id: k.id,
        code: k.code,
        name: k.name,
        location: k.location,
        status: dynamicStatus,
        paperRemaining: k.paperRemaining,
        paperRollCapacity: k.paperRollCapacity,
        paperTrackingEnabled: Array.isArray(k.disabledPackageIds) && k.disabledPackageIds.includes('__CFG:PAPER_TRACKING_ON__'),
        printerStatus: k.printerStatus || 'UNKNOWN',
        cameraStatus: k.cameraStatus || 'UNKNOWN',
        isLocked: k.isLocked,
        lockReason: k.lockReason,
        lastHeartbeat: k.lastHeartbeat?.toISOString() || null,
        todayRevenue: agg.revenue,
        todaySessionsCount: agg.count,
        todayPrintsCount: agg.prints,
      };
    });
  }

  /**
   * Partner: Mengambil daftar operator milik partner
   */
  async getPartnerOperators(partnerId: string) {
    const operators = await this.prisma.operator.findMany({
      where: { partnerId },
      orderBy: { createdAt: 'desc' },
      include: {
        kiosk: {
          select: { id: true, code: true, name: true },
        },
      },
    });

    return operators.map((op) => ({
      id: op.id,
      name: op.name,
      username: op.username,
      isActive: op.isActive,
      kioskId: op.kioskId,
      kiosk: op.kiosk,
      lastLoginAt: op.lastLoginAt?.toISOString() || null,
      createdAt: op.createdAt.toISOString(),
    }));
  }

  /**
   * Partner: Menambahkan operator kasir lapangan baru
   */
  async createOperator(partnerId: string, input: CreateOperatorInput) {
    const existing = await this.prisma.operator.findUnique({
      where: { username: input.username.toLowerCase().trim() },
    });
    if (existing) {
      throw new AppError(400, ErrorCode.CONFLICT, 'Username kasir sudah digunakan.');
    }

    if (input.kioskId) {
      const kiosk = await this.prisma.kiosk.findFirst({
        where: { id: input.kioskId, partnerId },
      });
      if (!kiosk) {
        throw new AppError(403, ErrorCode.FORBIDDEN, 'Kiosk tidak terdaftar di akun mitra Anda.');
      }
    }

    const pinHash = await hashPin(input.pin.trim());
    const op = await this.prisma.operator.create({
      data: {
        partnerId,
        kioskId: input.kioskId || null,
        name: input.name.trim(),
        username: input.username.toLowerCase().trim(),
        pinHash,
        isActive: true,
      },
      include: {
        kiosk: { select: { id: true, code: true, name: true } },
      },
    });

    humanLogger.success('OPERATOR', `Kasir baru ditambahkan: ${op.name} (@${op.username}) untuk Partner ${partnerId}`);

    return {
      id: op.id,
      name: op.name,
      username: op.username,
      isActive: op.isActive,
      kioskId: op.kioskId,
      kiosk: op.kiosk,
      createdAt: op.createdAt.toISOString(),
    };
  }

  /**
   * Partner: Update kasir (ubah PIN / aktif-nonaktif)
   */
  async updateOperator(operatorId: string, partnerId: string, input: UpdateOperatorInput) {
    const op = await this.prisma.operator.findFirst({
      where: { id: operatorId, partnerId },
    });
    if (!op) {
      throw new AppError(404, ErrorCode.NOT_FOUND, 'Kasir tidak ditemukan.');
    }

    const data: any = {};
    if (input.name) data.name = input.name.trim();
    if (input.pin) data.pinHash = await hashPin(input.pin.trim());
    if (input.isActive !== undefined) data.isActive = input.isActive;
    if (input.kioskId !== undefined) {
      if (input.kioskId) {
        const kiosk = await this.prisma.kiosk.findFirst({
          where: { id: input.kioskId, partnerId },
        });
        if (!kiosk) throw new AppError(403, ErrorCode.FORBIDDEN, 'Kiosk tidak valid.');
        data.kioskId = input.kioskId;
      } else {
        data.kioskId = null;
      }
    }

    const updated = await this.prisma.operator.update({
      where: { id: operatorId },
      data,
      include: { kiosk: { select: { id: true, code: true, name: true } } },
    });

    invalidateOperatorAuthCache(operatorId);

    return {
      id: updated.id,
      name: updated.name,
      username: updated.username,
      isActive: updated.isActive,
      kioskId: updated.kioskId,
      kiosk: updated.kiosk,
    };
  }

  /**
   * Partner: Menghapus atau menonaktifkan akun kasir lapangan
   */
  async deleteOperator(operatorId: string, partnerId: string) {
    const op = await this.prisma.operator.findFirst({
      where: { id: operatorId, partnerId },
      include: { _count: { select: { accessCodes: true } } },
    });
    if (!op) {
      throw new AppError(404, ErrorCode.NOT_FOUND, 'Kasir tidak ditemukan.');
    }

    // Jika kasir pernah menerbitkan kode PASS, nonaktifkan akun demi integritas transaksi finansial
    if (op._count.accessCodes > 0) {
      await this.prisma.operator.update({
        where: { id: operatorId },
        data: { isActive: false },
      });
      invalidateOperatorAuthCache(operatorId);
      humanLogger.info('OPERATOR', `Kasir dinonaktifkan: ${op.name} (@${op.username}) karena memiliki ${op._count.accessCodes} riwayat PASS.`);
      return {
        success: true,
        action: 'deactivated',
        isSoftDeleted: true,
        message: `Akun kasir @${op.username} dinonaktifkan karena memiliki ${op._count.accessCodes} riwayat tiket transaksi.`,
      };
    }

    // Jika bersih dari riwayat transaksi, hapus permanen
    await this.prisma.operator.delete({
      where: { id: operatorId },
    });
    invalidateOperatorAuthCache(operatorId);
    humanLogger.success('OPERATOR', `Kasir dihapus permanen: ${op.name} (@${op.username})`);
    return {
      success: true,
      action: 'deleted',
      isSoftDeleted: false,
      message: `Akun kasir @${op.username} berhasil dihapus permanen.`,
    };
  }

  /**
   * Partner: Laporan omzet & performa booth milik partner
   */
  async getPartnerAnalytics(partnerId: string, options?: { startDate?: Date; endDate?: Date }) {
    const partner = await this.prisma.partner.findUnique({
      where: { id: partnerId },
      include: { kiosks: { select: { id: true, code: true, name: true } } },
    });
    if (!partner) {
      throw new AppError(404, ErrorCode.NOT_FOUND, 'Partner tidak ditemukan.');
    }

    const kioskIds = partner.kiosks.map((k) => k.id);
    const dateFilter: any = {};
    if (options?.startDate) dateFilter.gte = options.startDate;
    if (options?.endDate) dateFilter.lte = options.endDate;

    const eligibleSessions = await this.prisma.session.findMany({
      where: {
        kioskId: { in: kioskIds },
        totalPrice: { gt: 0 },
        payments: {
          none: {
            OR: [
              { paymentType: { in: ['TEST_BYPASS', 'test_bypass', 'BYPASS_PARTNER'] } },
              { orderId: { startsWith: 'TEST-' } },
            ],
          },
        },
        OR: [
          { state: 'COMPLETED' },
          { payments: { some: { transactionStatus: 'settlement' } } },
          { accessCode: { isNot: null } },
        ],
        ...(Object.keys(dateFilter).length > 0 ? { createdAt: dateFilter } : {}),
      },
      select: {
        id: true,
        kioskId: true,
        totalPrice: true,
        photosPrinted: true,
        createdAt: true,
      },
    });

    const { rangeStart: startOfToday } = calculateWibDateRange('today');
    const { rangeStart: startOfMonth } = calculateWibDateRange('this_month');

    const todaySessions = eligibleSessions.filter((s) => s.createdAt >= startOfToday);
    const todayRevenue = todaySessions.reduce((acc, s) => acc + s.totalPrice, 0);

    const monthSessions = eligibleSessions.filter((s) => s.createdAt >= startOfMonth);
    const monthRevenue = monthSessions.reduce((acc, s) => acc + s.totalPrice, 0);

    const totalGrossRevenue = eligibleSessions.reduce((acc, s) => acc + s.totalPrice, 0);
    const totalPrints = eligibleSessions.reduce((acc, s) => acc + s.photosPrinted, 0);
    const partnerShare = Math.round((totalGrossRevenue * partner.revenueSharePct) / 100);
    const minjaShare = totalGrossRevenue - partnerShare;
    const shareAmount = Math.round((monthRevenue * partner.revenueSharePct) / 100);

    return {
      partner: {
        id: partner.id,
        name: partner.name,
        revenueSharePct: partner.revenueSharePct,
      },
      todayRevenue,
      monthRevenue,
      shareAmount,
      summary: {
        totalGrossRevenue,
        todayRevenue,
        monthRevenue,
        partnerShare,
        minjaShare,
        shareAmount,
        totalSessions: eligibleSessions.length,
        totalPrints,
      },
      kiosks: partner.kiosks,
    };
  }

  /**
   * Partner: Menerbitkan Kode PASS tunai baru langsung dari Portal Mitra
   */
  async createPartnerPass(
    partnerId: string,
    input: {
      packageId?: string | null;
      type?: string;
      extraPrints?: number;
      kioskId?: string | null;
      amount?: number;
      customerNote?: string;
      cashierName?: string;
      expiresInHours?: number;
    }
  ) {
    const partner = await this.prisma.partner.findUnique({ where: { id: partnerId } });
    if (!partner) throw new AppError(404, ErrorCode.NOT_FOUND, 'Mitra tidak ditemukan.');

    if (input.kioskId) {
      const kiosk = await this.prisma.kiosk.findFirst({
        where: { id: input.kioskId, partnerId },
      });
      if (!kiosk) {
        throw new AppError(403, ErrorCode.FORBIDDEN, 'Booth tidak terdaftar di akun mitra Anda.');
      }
    }

    const accessCodeService = new AccessCodeService(this.prisma);
    const created = await accessCodeService.createAccessCode({
      packageId: input.packageId || null,
      type: input.type || 'SESSION',
      extraPrints: input.extraPrints || 0,
      kioskId: input.kioskId || null,
      amount: input.amount,
      customerNote: input.customerNote || null,
      cashierName: input.cashierName || `Mitra (${partner.name})`,
      expiresInHours: input.expiresInHours || 24,
      partnerId,
    });

    humanLogger.success('PASS', `Mitra [${partner.name}] menerbitkan Kode PASS [${created.code}]`);
    return created;
  }

  /**
   * Partner: Mengambil seluruh log kode PASS yang diterbitkan oleh mitra & kasir-kasir di bawah mitra ini
   * (1 query relasional langsung tanpa 2 pre-query operator/kiosk tambahan)
   */
  async getPartnerPasses(partnerId: string, limit = 100) {
    const passes = await (this.prisma.accessCode as any).findMany({
      where: {
        OR: [
          { partnerId },
          { operator: { partnerId } },
        ],
      },
      orderBy: { createdAt: 'desc' },
      take: Math.min(200, Math.max(1, limit)),
      include: {
        package: { select: { id: true, name: true, price: true } },
        kiosk: { select: { id: true, code: true, name: true } },
        operator: { select: { id: true, name: true, username: true } },
      },
    });

    const now = new Date();
    return passes.map((p: any) => {
      let effectiveStatus = p.status as string;
      const expiresDate = new Date(p.expiresAt);
      const isExpired = expiresDate < now;
      if (p.status === 'ACTIVE' && isExpired) {
        effectiveStatus = 'EXPIRED';
      }

      const remainingMs = Math.max(0, expiresDate.getTime() - now.getTime());
      const remainingMinutes = Math.floor(remainingMs / (1000 * 60));
      const remainingHours = Math.floor(remainingMinutes / 60);

      return {
        id: p.id,
        code: p.code,
        type: p.type,
        extraPrints: p.extraPrints,
        amount: p.amount,
        status: effectiveStatus,
        customerNote: p.customerNote,
        cashierName: p.cashierName,
        operatorName: p.operator?.name || p.cashierName || 'Portal Mitra',
        operatorUsername: p.operator?.username || null,
        packageName: p.package?.name || (p.type === 'EXTRA_PRINT' ? `Cetak Tambahan (${p.extraPrints} Lembar)` : 'Custom Nominal'),
        packageId: p.packageId || null,
        kioskId: p.kioskId || null,
        kioskCode: p.kiosk?.code || null,
        kioskName: p.kiosk?.name || null,
        expiresAt: p.expiresAt instanceof Date ? p.expiresAt.toISOString() : new Date(p.expiresAt).toISOString(),
        usedAt: p.usedAt ? (p.usedAt instanceof Date ? p.usedAt.toISOString() : new Date(p.usedAt).toISOString()) : null,
        usedSessionId: p.usedSessionId || null,
        createdAt: p.createdAt instanceof Date ? p.createdAt.toISOString() : new Date(p.createdAt).toISOString(),
        remainingMinutes,
        remainingHours,
        isExpired,
      };
    });
  }

  /**
   * Helper: Validasi kepemilikan kode PASS oleh Mitra (1 query relasional langsung)
   */
  private async findPartnerPass(partnerId: string, passId: string) {
    const pass = await (this.prisma.accessCode as any).findFirst({
      where: {
        id: passId,
        OR: [
          { partnerId },
          { operator: { partnerId } },
        ],
      },
      include: {
        package: true,
        kiosk: true,
        operator: true,
      },
    });

    if (!pass) {
      throw new AppError(404, ErrorCode.NOT_FOUND, 'Kode PASS tidak ditemukan atau tidak berada di bawah kepemilikan Anda.');
    }

    return pass;
  }

  /**
   * Partner: Menghapus kode PASS (hanya untuk yang belum terpakai / non-USED secara ATOMIC)
   */
  async deletePartnerPass(partnerId: string, passId: string) {
    const pass = await this.findPartnerPass(partnerId, passId);

    if (pass.status === 'USED' || pass.usedAt || pass.usedSessionId) {
      throw new AppError(
        400,
        ErrorCode.VALIDATION_ERROR,
        'Kode PASS yang sudah digunakan (USED) tidak dapat dihapus untuk menjaga keabsahan audit finansial transaksi.'
      );
    }

    if (typeof (this.prisma.accessCode as any).deleteMany === 'function') {
      const deleted = await (this.prisma.accessCode as any).deleteMany({
        where: {
          id: passId,
          status: { not: 'USED' },
          usedAt: null,
          usedSessionId: null,
        },
      });
      if (deleted.count !== 1) {
        throw new AppError(
          409,
          ErrorCode.CONFLICT,
          `Kode PASS [${pass.code}] tidak dapat dihapus karena baru saja digunakan di booth atau sudah terhapus.`
        );
      }
    } else {
      await (this.prisma.accessCode as any).delete({
        where: { id: passId },
      });
    }

    await logAuditEvent(this.prisma, {
      action: 'PARTNER_DELETE_PASS',
      details: {
        partnerId,
        passId,
        code: pass.code,
        previousStatus: pass.status,
        amount: pass.amount,
      },
    });

    humanLogger.warn('PASS', `Mitra menghapus Kode PASS [${pass.code}] (Status awal: ${pass.status})`);

    return {
      success: true,
      passId,
      code: pass.code,
      message: `Kode PASS ${pass.code} berhasil dihapus dari sistem.`,
    };
  }

  /**
   * Partner: Membatalkan / me-revoke kode PASS yang masih aktif secara ATOMIC
   */
  async revokePartnerPass(partnerId: string, passId: string, reason?: string) {
    const pass = await this.findPartnerPass(partnerId, passId);

    if (pass.status === 'USED' || pass.usedAt || pass.usedSessionId) {
      throw new AppError(
        400,
        ErrorCode.VALIDATION_ERROR,
        'Kode PASS yang sudah terpakai tidak dapat dibatalkan.'
      );
    }

    if (pass.status === 'REVOKED') {
      return {
        success: true,
        passId,
        code: pass.code,
        status: 'REVOKED',
        message: `Kode PASS ${pass.code} sudah berstatus dibatalkan sebelumnya.`,
      };
    }

    const cleanReason = reason?.trim() || 'Dibatalkan oleh Mitra';
    const nextNote = pass.customerNote
      ? `${pass.customerNote} | [REVOKED: ${cleanReason}]`
      : `[REVOKED: ${cleanReason}]`;

    if (typeof (this.prisma.accessCode as any).updateMany === 'function') {
      const updated = await (this.prisma.accessCode as any).updateMany({
        where: {
          id: passId,
          status: { notIn: ['USED', 'REVOKED'] },
          usedAt: null,
          usedSessionId: null,
        },
        data: {
          status: 'REVOKED',
          customerNote: nextNote,
        },
      });
      if (updated.count !== 1) {
        throw new AppError(
          409,
          ErrorCode.CONFLICT,
          `Kode PASS [${pass.code}] gagal dibatalkan karena baru saja digunakan di booth.`
        );
      }
    } else {
      await (this.prisma.accessCode as any).update({
        where: { id: passId },
        data: {
          status: 'REVOKED',
          customerNote: nextNote,
        },
      });
    }

    await logAuditEvent(this.prisma, {
      action: 'PARTNER_REVOKE_PASS',
      details: {
        partnerId,
        passId,
        code: pass.code,
        amount: pass.amount,
        reason: cleanReason,
      },
    });

    humanLogger.warn(
      'PASS',
      `Mitra membatalkan Kode PASS [${pass.code}] - Alasan: ${cleanReason}`
    );

    return {
      success: true,
      passId,
      code: pass.code,
      status: 'REVOKED',
      message: `Kode PASS ${pass.code} berhasil dibatalkan. Kode tidak dapat digunakan lagi di booth.`,
    };
  }

  /**
   * Partner: Memperpanjang masa kedaluwarsa kode PASS secara ATOMIC (dilarang menghidupkan kembali PASS USED/REVOKED)
   */
  async extendPartnerPass(partnerId: string, passId: string, hours = 24) {
    const pass = await this.findPartnerPass(partnerId, passId);

    if (pass.status === 'USED' || pass.usedAt || pass.usedSessionId) {
      throw new AppError(
        400,
        ErrorCode.VALIDATION_ERROR,
        'Kode PASS yang sudah digunakan tidak dapat diperpanjang.'
      );
    }

    if (pass.status === 'REVOKED') {
      throw new AppError(
        400,
        ErrorCode.VALIDATION_ERROR,
        'Kode PASS yang sudah dibatalkan (REVOKED) tidak dapat diaktifkan kembali. Terbitkan kode PASS baru bila diperlukan.'
      );
    }

    const safeHours = Math.max(1, Math.min(168, Math.round(hours || 24)));
    const now = new Date();
    const currentExpires = new Date(pass.expiresAt);
    const baseTime = currentExpires > now ? currentExpires.getTime() : now.getTime();
    const newExpiresAt = new Date(baseTime + safeHours * 3600 * 1000);

    if (typeof (this.prisma.accessCode as any).updateMany === 'function') {
      const updated = await (this.prisma.accessCode as any).updateMany({
        where: {
          id: passId,
          status: { in: ['ACTIVE', 'EXPIRED'] },
          usedAt: null,
          usedSessionId: null,
        },
        data: {
          expiresAt: newExpiresAt,
          status: 'ACTIVE',
        },
      });
      if (updated.count !== 1) {
        throw new AppError(
          409,
          ErrorCode.CONFLICT,
          `Kode PASS [${pass.code}] tidak dapat diperpanjang karena statusnya baru saja berubah (terpakai/dibatalkan).`
        );
      }
    } else {
      await (this.prisma.accessCode as any).update({
        where: { id: passId },
        data: {
          expiresAt: newExpiresAt,
          status: 'ACTIVE',
        },
      });
    }

    await logAuditEvent(this.prisma, {
      action: 'PARTNER_EXTEND_PASS',
      details: {
        partnerId,
        passId,
        code: pass.code,
        addedHours: safeHours,
        newExpiresAt: newExpiresAt.toISOString(),
      },
    });

    humanLogger.info(
      'PASS',
      `Mitra memperpanjang masa berlaku Kode PASS [${pass.code}] sebesar +${safeHours} jam (Hingga ${newExpiresAt.toISOString()})`
    );

    return {
      success: true,
      passId,
      code: pass.code,
      status: 'ACTIVE',
      expiresAt: newExpiresAt.toISOString(),
      message: `Masa berlaku Kode PASS ${pass.code} berhasil diperpanjang +${safeHours} jam.`,
    };
  }

  /**
   * Partner: Penyesuaian manual sisa lembar kertas pada booth milik mitra & toggle opsi pelacakan kertas
   */
  async updateKioskPaper(
    partnerId: string,
    kioskId: string,
    rawInput: { paperRemaining?: number; paperTrackingEnabled?: boolean } | number
  ) {
    const input = typeof rawInput === 'number' ? { paperRemaining: rawInput } : rawInput;

    const kiosk = await this.prisma.kiosk.findFirst({
      where: { id: kioskId, partnerId },
    });
    if (!kiosk) {
      throw new AppError(404, ErrorCode.NOT_FOUND, 'Booth tidak ditemukan atau tidak berada di bawah kepemilikan Anda.');
    }

    const CONFIG_KEY = '__CFG:PAPER_TRACKING_ON__';
    let currentDisabled = Array.isArray(kiosk.disabledPackageIds)
      ? (kiosk.disabledPackageIds as string[])
      : [];

    const updateData: any = {};

    if (input.paperTrackingEnabled !== undefined) {
      if (input.paperTrackingEnabled) {
        if (!currentDisabled.includes(CONFIG_KEY)) {
          currentDisabled = [...currentDisabled, CONFIG_KEY];
        }
      } else {
        currentDisabled = currentDisabled.filter((id) => id !== CONFIG_KEY);
      }
      updateData.disabledPackageIds = currentDisabled;
    }

    if (input.paperRemaining !== undefined) {
      updateData.paperRemaining = Math.max(0, input.paperRemaining);
      // Stempel epoch refill Cloud agar heartbeat berikutnya tidak menimpa balik nilai refill ini
      currentDisabled = withNewPaperEpoch(currentDisabled);
      updateData.disabledPackageIds = currentDisabled;
    }

    const updated = Object.keys(updateData).length > 0
      ? await this.prisma.kiosk.update({
        where: { id: kioskId },
        data: updateData,
      })
      : kiosk;

    // Invalidasi cache heartbeat & auth booth secara instan agar refill kertas tidak ditimpa balik oleh heartbeat lama
    let deliveredRealtime: boolean | undefined;
    if (Object.keys(updateData).length > 0) {
      invalidateBoothAuthCache({ kioskId, apiKey: kiosk.apiKey });
      invalidateKioskHeartbeatCache({ kioskId, apiKey: kiosk.apiKey });
      if (input.paperRemaining !== undefined) {
        const pushRes = realtimeHub.sendCommandToBooth(kioskId, {
          id: `refill_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          command: 'REFILL_PAPER',
          payload: {
            paperRemaining: updated.paperRemaining,
            paperEpoch: extractPaperEpoch(updated.disabledPackageIds) || undefined,
            paperRollCapacity: updated.paperRollCapacity,
          },
          requestedBy: 'Mitra',
        });
        deliveredRealtime = pushRes.deliveredRealtime;
      }
    }

    const isTrackingEnabled = Array.isArray(updated.disabledPackageIds) &&
      updated.disabledPackageIds.includes(CONFIG_KEY);

    humanLogger.info(
      'PRINTER',
      `Mitra memperbarui konfigurasi kertas booth [${updated.code}]: sisa ${updated.paperRemaining} lbr, tracking=${isTrackingEnabled ? 'AKTIF' : 'NONAKTIF'}.`
    );

    return {
      kioskId: updated.id,
      code: updated.code,
      name: updated.name,
      paperRemaining: updated.paperRemaining,
      paperRollCapacity: updated.paperRollCapacity,
      paperTrackingEnabled: isTrackingEnabled,
      ...(deliveredRealtime !== undefined ? { deliveredRealtime } : {}),
    };
  }

  /**
   * Partner / Super Admin: Mengedit detail booth (nama, lokasi, kode, kapasitas kertas)
   */
  async updatePartnerKiosk(partnerId: string | null, kioskId: string, input: { name?: string; location?: string; code?: string; paperRollCapacity?: number }) {
    const whereClause: any = { id: kioskId };
    if (partnerId) {
      whereClause.partnerId = partnerId;
    }

    const kiosk = await this.prisma.kiosk.findFirst({ where: whereClause });
    if (!kiosk) {
      throw new AppError(404, ErrorCode.NOT_FOUND, 'Booth tidak ditemukan.');
    }

    const data: any = {};
    if (input.name) data.name = input.name.trim();
    if (input.location) data.location = input.location.trim();
    // Hanya Super Admin (partnerId === null) yang boleh mengubah kode booth unik
    if (partnerId === null && input.code) {
      const normalizedCode = input.code.trim().toUpperCase();
      if (!/^[A-Z0-9][A-Z0-9_-]{2,23}$/.test(normalizedCode)) {
        throw new AppError(400, ErrorCode.VALIDATION_ERROR, 'Kode booth harus 3-24 karakter alfanumerik.');
      }
      data.code = normalizedCode;
    }
    if (input.paperRollCapacity) data.paperRollCapacity = input.paperRollCapacity;

    const updated = await this.prisma.kiosk.update({
      where: { id: kioskId },
      data,
      select: {
        id: true,
        code: true,
        name: true,
        location: true,
        status: true,
        paperRemaining: true,
        paperRollCapacity: true,
        printerStatus: true,
        cameraStatus: true,
        isLocked: true,
        lockReason: true,
        disabledPackageIds: true,
        lastHeartbeat: true,
        appVersion: true,
        partnerId: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    if (kiosk.apiKey) {
      invalidateBoothAuthCache({ apiKey: kiosk.apiKey, kioskId: kiosk.id });
    }
    realtimeHub.sendCommandToBooth(kioskId, {
      id: `cfg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      command: 'CONFIG_UPDATED',
      payload: {
        code: updated.code,
        name: updated.name,
        location: updated.location,
        paperRollCapacity: updated.paperRollCapacity,
      },
      requestedBy: partnerId ? 'Mitra' : 'Owner',
    });

    return updated;
  }

  /**
   * Partner / Super Admin: Mengambil drill-down rincian booth (telemetri, statistik, operator, sesi terkini)
   */
  async getPartnerKioskDetails(partnerId: string | null, kioskId: string) {
    const whereClause: any = { id: kioskId };
    if (partnerId) {
      whereClause.partnerId = partnerId;
    }

    const kiosk = await this.prisma.kiosk.findFirst({
      where: whereClause,
      include: {
        operators: {
          select: { id: true, name: true, username: true, isActive: true },
        },
      },
    });
    if (!kiosk) {
      throw new AppError(404, ErrorCode.NOT_FOUND, 'Booth tidak ditemukan.');
    }

    const { rangeStart: startOfToday } = calculateWibDateRange('today');

    const [todaySessions, recentSessions, transactionsCount, packages] = await Promise.all([
      this.prisma.session.findMany({
        where: {
          kioskId,
          createdAt: { gte: startOfToday },
          state: 'COMPLETED',
          totalPrice: { gt: 0 },
          payments: {
            none: {
              paymentType: { in: ['TEST_BYPASS', 'test_bypass', 'BYPASS_PARTNER'] },
            },
          },
        },
        select: { id: true, totalPrice: true, photosPrinted: true, createdAt: true },
      }),
      this.prisma.session.findMany({
        where: { kioskId },
        orderBy: { createdAt: 'desc' },
        take: 10,
        include: { package: { select: { id: true, name: true } } },
      }),
      this.prisma.payment.count({ where: { session: { kioskId } } }),
      Promise.resolve([]),
    ]);

    const todayGross = todaySessions.reduce((acc, s) => acc + s.totalPrice, 0);
    const todayPrints = todaySessions.reduce((acc, s) => acc + s.photosPrinted, 0);

    return {
      kiosk: {
        id: kiosk.id,
        code: kiosk.code,
        name: kiosk.name,
        location: kiosk.location,
        status: kiosk.status,
        paperRemaining: kiosk.paperRemaining,
        paperRollCapacity: kiosk.paperRollCapacity,
        printerStatus: kiosk.printerStatus || 'READY',
        cameraStatus: kiosk.cameraStatus || 'READY',
        isLocked: kiosk.isLocked,
        lockReason: kiosk.lockReason,
        lastHeartbeat: kiosk.lastHeartbeat ? kiosk.lastHeartbeat.toISOString() : null,
      },
      stats: {
        todayGross,
        todayPrints,
        todaySessionsCount: todaySessions.length,
        totalTransactionsCount: transactionsCount,
      },
      operators: kiosk.operators,
      packages,
      recentSessions: recentSessions.map((s) => ({
        id: s.id,
        sessionCode: s.id.slice(-6).toUpperCase(),
        packageName: s.package?.name || (s as any).packageName || 'Sesi Foto Booth',
        totalPrice: s.totalPrice,
        state: s.state,
        photosPrinted: s.photosPrinted,
        createdAt: s.createdAt.toISOString(),
      })),
    };
  }

  /**
   * Partner: Analisis Finansial Komprehensif Berdasarkan Periode & Booth
   * Mendukung filter: today, yesterday, 7d, 30d, this_month, last_month, custom, serta filter per booth
   */
  async getPartnerFinancialAnalytics(
    partnerId: string,
    options: {
      period?: string;
      startDate?: string;
      endDate?: string;
      kioskId?: string;
    }
  ) {
    const partner = await this.prisma.partner.findUnique({
      where: { id: partnerId },
      include: {
        kiosks: {
          select: {
            id: true,
            code: true,
            name: true,
            status: true,
            paperRemaining: true,
            paperRollCapacity: true,
          },
        },
      },
    });

    if (!partner) {
      throw new AppError(404, ErrorCode.NOT_FOUND, 'Mitra tidak ditemukan.');
    }

    let targetKiosks = partner.kiosks;
    let selectedKiosk: any = null;

    if (options.kioskId && options.kioskId !== 'ALL') {
      selectedKiosk = partner.kiosks.find((k) => k.id === options.kioskId);
      if (!selectedKiosk) {
        throw new AppError(403, ErrorCode.FORBIDDEN, 'Booth tidak terdaftar di akun mitra Anda.');
      }
      targetKiosks = [selectedKiosk];
    }

    const kioskIds = targetKiosks.map((k) => k.id);
    const period = options.period || 'today';
    const { rangeStart, rangeEnd, periodLabel } = calculateWibDateRange(period, options.startDate, options.endDate);
    const { rangeStart: startOfTodayWib, rangeEnd: endOfTodayWib } = calculateWibDateRange('today');
    const { rangeStart: startOfMonthWib } = calculateWibDateRange('this_month');

    if (kioskIds.length === 0) {
      return {
        period,
        periodLabel,
        dateRange: {
          start: rangeStart.toISOString(),
          end: rangeEnd.toISOString(),
        },
        partner: {
          id: partner.id,
          name: partner.name,
          revenueSharePct: partner.revenueSharePct,
        },
        todayRevenue: 0,
        monthRevenue: 0,
        shareAmount: 0,
        kiosks: [],
        selectedKioskId: null,
        selectedKioskCode: null,
        selectedKioskName: null,
        summary: {
          totalGrossRevenue: 0,
          grossRevenue: 0,
          todayRevenue: 0,
          monthRevenue: 0,
          shareAmount: 0,
          partnerShare: 0,
          netPartnerShare: 0,
          minjaShare: 0,
          minjaRoyalty: 0,
          totalSessions: 0,
          aov: 0,
          totalPaperUsed: 0,
          totalPrints: 0,
          totalExtraPrints: 0,
          totalDiscountGiven: 0,
        },
        breakdown: {
          qris: { count: 0, totalAmount: 0, percentage: 0 },
          cashDesk: { count: 0, totalAmount: 0, percentage: 0 },
          cashPass: { count: 0, totalAmount: 0, percentage: 0 },
          extraPrints: { count: 0, totalAmount: 0, percentage: 0 },
          voucherPromo: { count: 0, discountSavings: 0 },
        },
        kiosksComparison: [],
        dailyTrend: [],
      };
    }

    // Ambil sesi berstatus lunas / selesai dalam rentang waktu terpilih
    const eligibleSessions = await this.prisma.session.findMany({
      where: {
        kioskId: { in: kioskIds },
        createdAt: { gte: rangeStart, lte: rangeEnd },
        OR: [
          { state: 'COMPLETED' },
          { payments: { some: { transactionStatus: 'settlement' } } },
          { accessCode: { isNot: null } },
        ],
      },
      include: {
        package: { select: { id: true, name: true, price: true } },
        kiosk: { select: { id: true, code: true, name: true } },
        accessCode: { select: { id: true, code: true, type: true, cashierName: true } },
        payments: {
          where: { transactionStatus: 'settlement' },
          select: { id: true, paymentType: true, grossAmount: true, orderId: true, transactionStatus: true },
        },
      },
      orderBy: { createdAt: 'asc' },
    });

    // Filter keluar sesi Mode Test / Bypass dari kalkulasi omzet & keuangan (tetap sertakan promo_free untuk catatan diskon voucher & cetak)
    const commercialSessions = eligibleSessions.filter((s) => {
      const hasExplicitBypass = s.payments.some(
        (p) =>
          p.paymentType === 'TEST_BYPASS' ||
          p.paymentType === 'test_bypass' ||
          p.paymentType === 'BYPASS_PARTNER' ||
          p.orderId?.startsWith('TEST-')
      );
      if (hasExplicitBypass) return false;
      const isPromoFree = s.payments.some((p) => p.paymentType === 'promo_free');
      return s.totalPrice > 0 || isPromoFree;
    });

    const paidSessions = commercialSessions.filter((s) => s.totalPrice > 0);
    const grossRevenue = paidSessions.reduce((acc, s) => acc + s.totalPrice, 0);
    const totalSessions = paidSessions.length;
    const netPartnerShare = Math.round((grossRevenue * partner.revenueSharePct) / 100);
    const minjaRoyalty = grossRevenue - netPartnerShare;
    const aov = totalSessions > 0 ? Math.round(grossRevenue / totalSessions) : 0;
    const totalPaperUsed = commercialSessions.reduce((acc, s) => acc + s.photosPrinted, 0);
    const totalExtraPrints = commercialSessions.reduce((acc, s) => acc + s.additionalPrints, 0);

    // Payment Method Breakdown (Hanya transaksi komersial riil, tanpa double-counting cetak ekstra & mendukung multi-payment per sesi)
    let qrisAmount = 0;
    let qrisCount = 0;
    let cashDeskAmount = 0;
    let cashDeskCount = 0;
    let cashPassAmount = 0;
    let cashPassCount = 0;
    let extraPrintsAmount = 0;
    let extraPrintsCount = 0;
    let voucherCount = 0;
    let totalDiscountGiven = 0;

    const isExtraOrderId = (orderId?: string | null) =>
      Boolean(orderId && (orderId.includes('-EXT-') || orderId.includes('-EXTPASS-')));

    for (const s of commercialSessions) {
      const extraCost = s.additionalPrints > 0 && s.additionalPrintCost > 0 ? Math.min(s.totalPrice, s.additionalPrintCost) : 0;
      const inferredBase = s.basePrice || s.package?.price || 0;
      const normalBase = inferredBase > 0 ? inferredBase + extraCost : 0;
      if (normalBase > s.totalPrice) {
        voucherCount += 1;
        totalDiscountGiven += normalBase - s.totalPrice;
      }

      if (s.totalPrice <= 0) continue;

      const hasSplitPayments =
        s.payments.length > 1 ||
        s.payments.some((p) => isExtraOrderId(p.orderId) || p.paymentType === 'promo_free');

      if (hasSplitPayments) {
        let extraSheetAccounted = false;
        for (const p of s.payments) {
          if (p.paymentType === 'promo_free' || p.grossAmount <= 0) continue;
          if (isExtraOrderId(p.orderId)) {
            extraPrintsAmount += p.grossAmount;
            extraPrintsCount += extraSheetAccounted ? 0 : s.additionalPrints || 1;
            extraSheetAccounted = true;
          } else if (
            p.paymentType === 'cash_access_code' ||
            p.paymentType === 'access_code' ||
            p.orderId?.startsWith('CASH-CODE-')
          ) {
            cashPassAmount += p.grossAmount;
            cashPassCount += 1;
          } else if (p.paymentType === 'cash' || p.paymentType === 'CASH_DESK') {
            cashDeskAmount += p.grossAmount;
            cashDeskCount += 1;
          } else {
            qrisAmount += p.grossAmount;
            qrisCount += 1;
          }
        }
      } else {
        if (extraCost > 0) {
          extraPrintsAmount += extraCost;
          extraPrintsCount += s.additionalPrints;
        }
        const mainPackageNet = Math.max(0, s.totalPrice - extraCost);
        const singleP = s.payments[0];
        if (
          s.accessCode &&
          (!singleP ||
            singleP.paymentType === 'cash_access_code' ||
            singleP.paymentType === 'access_code' ||
            singleP.orderId?.startsWith('CASH-CODE-'))
        ) {
          cashPassAmount += mainPackageNet;
          cashPassCount += 1;
        } else if (singleP?.paymentType === 'cash' || singleP?.paymentType === 'CASH_DESK') {
          cashDeskAmount += mainPackageNet;
          cashDeskCount += 1;
        } else {
          // Default to QRIS (DOKU)
          qrisAmount += mainPackageNet;
          qrisCount += 1;
        }
      }
    }

    const breakdown = {
      qris: {
        count: qrisCount,
        totalAmount: qrisAmount,
        percentage: grossRevenue > 0 ? Math.round((qrisAmount / grossRevenue) * 100) : 0,
      },
      cashDesk: {
        count: cashDeskCount,
        totalAmount: cashDeskAmount,
        percentage: grossRevenue > 0 ? Math.round((cashDeskAmount / grossRevenue) * 100) : 0,
      },
      cashPass: {
        count: cashPassCount,
        totalAmount: cashPassAmount,
        percentage: grossRevenue > 0 ? Math.round((cashPassAmount / grossRevenue) * 100) : 0,
      },
      extraPrints: {
        count: extraPrintsCount,
        totalAmount: extraPrintsAmount,
        percentage: grossRevenue > 0 ? Math.round((extraPrintsAmount / grossRevenue) * 100) : 0,
      },
      voucherPromo: {
        count: voucherCount,
        discountSavings: totalDiscountGiven,
      },
    };

    // Kiosks Comparison
    const kiosksComparison = partner.kiosks.map((k) => {
      const kPaidSessions = paidSessions.filter((s) => s.kioskId === k.id);
      const kRev = kPaidSessions.reduce((acc, s) => acc + s.totalPrice, 0);
      const kShare = Math.round((kRev * partner.revenueSharePct) / 100);
      const kPrints = kPaidSessions.reduce((acc, s) => acc + s.photosPrinted, 0);

      return {
        kioskId: k.id,
        kioskCode: k.code,
        kioskName: k.name,
        status: k.status,
        paperRemaining: k.paperRemaining,
        paperRollCapacity: k.paperRollCapacity,
        grossRevenue: kRev,
        partnerShare: kShare,
        sessionsCount: kPaidSessions.length,
        paperUsed: kPrints,
      };
    });

    // Daily Trend (WIB Normalized)
    const dailyMap = new Map<string, { revenue: number; sessions: number }>();
    for (const s of paidSessions) {
      const wibDate = new Date(s.createdAt.getTime() + 7 * 3600 * 1000);
      const dStr = wibDate.toISOString().slice(0, 10);
      const curr = dailyMap.get(dStr) || { revenue: 0, sessions: 0 };
      curr.revenue += s.totalPrice;
      curr.sessions += 1;
      dailyMap.set(dStr, curr);
    }

    const dailyTrend = Array.from(dailyMap.entries())
      .map(([date, data]) => {
        const dateObj = new Date(`${date}T12:00:00+07:00`);
        const label = dateObj.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', timeZone: 'Asia/Jakarta' });
        const pShare = Math.round((data.revenue * partner.revenueSharePct) / 100);
        return {
          date,
          label,
          revenue: data.revenue,
          partnerShare: pShare,
          sessionsCount: data.sessions,
        };
      })
      .sort((a, b) => a.date.localeCompare(b.date));

    // Query Omzet Hari Ini & Bulan Ini (WIB) secara independen agar kartu ringkasan selalu akurat
    const [todayAgg, monthAgg] = await Promise.all([
      this.prisma.session.aggregate({
        where: {
          kioskId: { in: kioskIds },
          createdAt: { gte: startOfTodayWib, lte: endOfTodayWib },
          totalPrice: { gt: 0 },
          payments: {
            none: {
              OR: [
                { paymentType: { in: ['TEST_BYPASS', 'test_bypass', 'BYPASS_PARTNER'] } },
                { orderId: { startsWith: 'TEST-' } },
              ],
            },
          },
          OR: [
            { state: 'COMPLETED' },
            { payments: { some: { transactionStatus: 'settlement' } } },
            { accessCode: { isNot: null } },
          ],
        },
        _sum: { totalPrice: true },
      }),
      this.prisma.session.aggregate({
        where: {
          kioskId: { in: kioskIds },
          createdAt: { gte: startOfMonthWib, lte: endOfTodayWib },
          totalPrice: { gt: 0 },
          payments: {
            none: {
              OR: [
                { paymentType: { in: ['TEST_BYPASS', 'test_bypass', 'BYPASS_PARTNER'] } },
                { orderId: { startsWith: 'TEST-' } },
              ],
            },
          },
          OR: [
            { state: 'COMPLETED' },
            { payments: { some: { transactionStatus: 'settlement' } } },
            { accessCode: { isNot: null } },
          ],
        },
        _sum: { totalPrice: true },
      }),
    ]);

    const todayRevenue = todayAgg._sum.totalPrice || 0;
    const monthRevenue = monthAgg._sum.totalPrice || 0;
    const shareAmount = Math.round((monthRevenue * partner.revenueSharePct) / 100);

    return {
      period,
      periodLabel,
      dateRange: {
        start: rangeStart.toISOString(),
        end: rangeEnd.toISOString(),
      },
      partner: {
        id: partner.id,
        name: partner.name,
        revenueSharePct: partner.revenueSharePct,
      },
      todayRevenue,
      monthRevenue,
      shareAmount,
      kiosks: partner.kiosks,
      selectedKioskId: selectedKiosk?.id || null,
      selectedKioskCode: selectedKiosk?.code || null,
      selectedKioskName: selectedKiosk?.name || null,
      summary: {
        totalGrossRevenue: grossRevenue,
        grossRevenue,
        todayRevenue,
        monthRevenue,
        shareAmount,
        partnerShare: netPartnerShare,
        netPartnerShare,
        minjaShare: minjaRoyalty,
        minjaRoyalty,
        totalSessions,
        aov,
        totalPaperUsed,
        totalPrints: totalPaperUsed,
        totalExtraPrints,
        totalDiscountGiven,
      },
      breakdown,
      kiosksComparison,
      dailyTrend,
    };
  }

  /**
   * Partner: Mengambil daftar transaksi terperinci dengan filter booth, status, pencarian & pagination
   */
  async getPartnerTransactions(
    partnerId: string,
    options: {
      kioskId?: string;
      startDate?: string;
      endDate?: string;
      period?: string;
      status?: string;
      search?: string;
      page?: number;
      limit?: number;
      allowExportLimit?: boolean;
    }
  ) {
    const partner = await this.prisma.partner.findUnique({
      where: { id: partnerId },
      include: { kiosks: { select: { id: true, code: true, name: true } } },
    });

    if (!partner) {
      throw new AppError(404, ErrorCode.NOT_FOUND, 'Mitra tidak ditemukan.');
    }

    let kioskIds = partner.kiosks.map((k) => k.id);
    if (options.kioskId && options.kioskId !== 'ALL') {
      const found = partner.kiosks.find((k) => k.id === options.kioskId);
      if (!found) throw new AppError(403, ErrorCode.FORBIDDEN, 'Booth tidak valid.');
      kioskIds = [found.id];
    }

    if (kioskIds.length === 0) {
      return {
        items: [],
        pagination: { total: 0, page: 1, limit: options.limit || 20, totalPages: 1 },
      };
    }

    const page = Math.max(1, options.page || 1);
    const maxCap = options.allowExportLimit ? 5000 : 100;
    const limit = Math.min(maxCap, Math.max(1, options.limit || 20));
    const skip = (page - 1) * limit;

    const whereClause: any = {
      kioskId: { in: kioskIds },
    };

    if (options.period && options.period !== 'all') {
      const { rangeStart, rangeEnd } = calculateWibDateRange(options.period, options.startDate, options.endDate);
      whereClause.createdAt = {
        gte: rangeStart,
        lte: rangeEnd,
      };
    } else if (options.startDate || options.endDate) {
      const { rangeStart, rangeEnd } = calculateWibDateRange('custom', options.startDate, options.endDate);
      whereClause.createdAt = {
        gte: rangeStart,
        lte: rangeEnd,
      };
    }

    const andConditions: any[] = [];

    if (options.status && options.status !== 'ALL') {
      if (options.status === 'SETTLED' || options.status === 'SETTLEMENT' || options.status === 'COMPLETED' || options.status === 'LUNAS') {
        andConditions.push({
          OR: [
            { state: 'COMPLETED' },
            { payments: { some: { transactionStatus: 'settlement' } } },
            { accessCode: { isNot: null } },
          ],
        });
      } else {
        whereClause.state = options.status;
      }
    }

    if (options.search && options.search.trim()) {
      const q = options.search.trim();
      andConditions.push({
        OR: [
          { id: { contains: q, mode: 'insensitive' } },
          { packageName: { contains: q, mode: 'insensitive' } },
          { package: { name: { contains: q, mode: 'insensitive' } } },
          { accessCode: { code: { contains: q, mode: 'insensitive' } } },
          { payments: { some: { orderId: { contains: q, mode: 'insensitive' } } } },
        ],
      });
    }

    if (andConditions.length > 0) {
      whereClause.AND = andConditions;
    }

    const [total, sessions] = await Promise.all([
      this.prisma.session.count({ where: whereClause }),
      this.prisma.session.findMany({
        where: whereClause,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
        include: {
          package: { select: { id: true, name: true } },
          kiosk: { select: { id: true, code: true, name: true } },
          accessCode: { select: { id: true, code: true, type: true, cashierName: true, customerNote: true } },
          payments: {
            orderBy: { createdAt: 'desc' },
            select: { id: true, orderId: true, paymentType: true, transactionStatus: true, grossAmount: true },
          },
        },
      }),
    ]);

    const items = sessions.map((s) => {
      const p = s.payments[0];
      const hasExplicitBypass = s.payments.some(
        (pm) => pm.paymentType === 'TEST_BYPASS' || pm.paymentType === 'test_bypass' || pm.paymentType === 'BYPASS_PARTNER'
      );
      const isPromoFree = !hasExplicitBypass && s.payments.some((pm) => pm.paymentType === 'promo_free');
      const isTestBypass = hasExplicitBypass || (s.totalPrice === 0 && !isPromoFree && !s.accessCode);

      const isSettled =
        s.state === 'COMPLETED' ||
        s.payments.some((pm) => pm.transactionStatus === 'settlement') ||
        !!s.accessCode;

      let method = 'QRIS';
      if (isTestBypass) {
        method = 'Bypass (Mode Test)';
      } else if (isPromoFree) {
        method = 'Voucher Promo (100%)';
      } else if (s.accessCode) {
        method = 'Kode PASS';
      } else if (p?.paymentType === 'cash' || p?.paymentType === 'CASH_DESK') {
        method = 'Tunai Kasir';
      }

      const grossAmount = isTestBypass ? 0 : s.totalPrice;
      const partnerShare = isTestBypass ? 0 : Math.round((grossAmount * partner.revenueSharePct) / 100);
      const minjaRoyalty = isTestBypass ? 0 : grossAmount - partnerShare;

      return {
        id: s.id,
        sessionId: s.id,
        sessionCode: formatSessionCode(s.id),
        orderId: p?.orderId || `MJA-${s.id.slice(-6).toUpperCase()}`,
        kioskId: s.kioskId,
        kioskCode: s.kiosk?.code || '-',
        kioskName: s.kiosk?.name || '-',
        packageName: isTestBypass
          ? `${s.package?.name || (s as any).packageName || 'Sesi Foto Booth'} (Test)`
          : (s.package?.name || (s as any).packageName || 'Sesi Foto Booth'),
        additionalPrints: s.additionalPrints,
        grossAmount,
        partnerShare,
        minjaRoyalty,
        paymentMethod: method,
        isTest: isTestBypass,
        state: isTestBypass ? 'MODE_TEST' : s.state,
        statusLabel: isTestBypass
          ? 'Mode Test (Rp 0)'
          : isPromoFree
          ? 'Lunas (Gratis 100%)'
          : isSettled
          ? 'Lunas'
          : s.state === 'CANCELLED'
          ? 'Dibatalkan'
          : 'Menunggu',
        photosPrinted: s.photosPrinted,
        cashierName: s.accessCode?.cashierName || '-',
        customerNote: s.accessCode?.customerNote || '-',
        createdAt: s.createdAt.toISOString(),
      };
    });

    return {
      items,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit) || 1,
      },
    };
  }

  /**
   * Partner: Ekspor data transaksi terfilter ke format CSV
   */
  async exportPartnerTransactionsCsv(
    partnerId: string,
    options: {
      kioskId?: string;
      startDate?: string;
      endDate?: string;
      period?: string;
      status?: string;
      search?: string;
    }
  ) {
    const result = await this.getPartnerTransactions(partnerId, {
      ...options,
      page: 1,
      limit: 5000,
      allowExportLimit: true,
    });

    const headers = [
      'No',
      'Waktu',
      'Booth',
      'Kode Sesi',
      'Nomor Order',
      'Paket',
      'Cetak Ekstra',
      'Metode Pembayaran',
      'Total Kotor (Rp)',
      'Bagi Hasil Mitra (Rp)',
      'Royalti Minja (Rp)',
      'Status',
      'Kasir / Catatan',
    ];

    const rows = result.items.map((item, index) => {
      const d = new Date(item.createdAt);
      const timeStr = d.toLocaleString('id-ID', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'Asia/Jakarta',
      });
      return [
        index + 1,
        escapeCsvCell(timeStr),
        escapeCsvCell(`[${item.kioskCode}] ${item.kioskName}`),
        escapeCsvCell(item.sessionCode),
        escapeCsvCell(item.orderId),
        escapeCsvCell(item.packageName),
        item.additionalPrints,
        escapeCsvCell(item.paymentMethod),
        item.grossAmount,
        item.partnerShare,
        item.minjaRoyalty,
        escapeCsvCell(item.statusLabel),
        escapeCsvCell(item.cashierName !== '-' ? item.cashierName : item.customerNote),
      ].join(',');
    });

    return [headers.join(','), ...rows].join('\r\n');
  }

  /**
   * Partner: Mengambil daftar sesi pelanggan per booth
   */
  async getPartnerSessions(
    partnerId: string,
    options: {
      kioskId?: string;
      startDate?: string;
      endDate?: string;
      search?: string;
      page?: number;
      limit?: number;
    }
  ) {
    const partner = await this.prisma.partner.findUnique({
      where: { id: partnerId },
      include: { kiosks: { select: { id: true, code: true, name: true } } },
    });

    if (!partner) throw new AppError(404, ErrorCode.NOT_FOUND, 'Mitra tidak ditemukan.');

    let kioskIds = partner.kiosks.map((k) => k.id);
    if (options.kioskId && options.kioskId !== 'ALL') {
      const found = partner.kiosks.find((k) => k.id === options.kioskId);
      if (!found) throw new AppError(403, ErrorCode.FORBIDDEN, 'Booth tidak valid.');
      kioskIds = [found.id];
    }

    const page = Math.max(1, options.page || 1);
    const limit = Math.min(100, Math.max(1, options.limit || 20));
    const skip = (page - 1) * limit;

    const whereClause: any = {
      kioskId: { in: kioskIds },
    };

    if (options.startDate || options.endDate) {
      const { rangeStart, rangeEnd } = calculateWibDateRange('custom', options.startDate, options.endDate);
      whereClause.createdAt = {
        gte: rangeStart,
        lte: rangeEnd,
      };
    }

    if (options.search) {
      const q = options.search.trim();
      whereClause.OR = [
        { id: { contains: q, mode: 'insensitive' } },
        { packageName: { contains: q, mode: 'insensitive' } },
        { package: { name: { contains: q, mode: 'insensitive' } } },
      ];
    }

    const [total, sessions] = await Promise.all([
      this.prisma.session.count({ where: whereClause }),
      this.prisma.session.findMany({
        where: whereClause,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
        include: {
          package: { select: { id: true, name: true, price: true } },
          kiosk: { select: { id: true, code: true, name: true } },
          gallery: { select: { id: true, token: true, expiresAt: true } },
          deliveryJobs: { select: { id: true, email: true, status: true, channel: true } },
        },
      }),
    ]);

    const items = sessions.map((s) => ({
      id: s.id,
      sessionCode: formatSessionCode(s.id),
      kioskId: s.kioskId,
      kioskCode: s.kiosk?.code || '-',
      kioskName: s.kiosk?.name || '-',
      packageName: s.package?.name || (s as any).packageName || 'Sesi Foto Booth',
      totalPrice: s.totalPrice,
      photosPrinted: s.photosPrinted,
      totalPrints: s.totalPrints,
      additionalPrints: s.additionalPrints,
      shotsTaken: s.shotsTaken,
      state: s.state,
      hasGallery: !!s.gallery,
      galleryToken: s.gallery?.token || null,
      emailDeliveryStatus: s.deliveryJobs.find((d) => d.channel === 'email')?.status || null,
      customerEmail: s.deliveryJobs.find((d) => d.channel === 'email')?.email || null,
      createdAt: s.createdAt.toISOString(),
      completedAt: s.completedAt ? s.completedAt.toISOString() : null,
    }));

    return {
      items,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit) || 1,
      },
    };
  }

  /**
   * Partner: Mengirim ulang link galeri 48 jam via email untuk sesi di booth milik mitra
   */
  async resendSessionEmail(
    partnerId: string,
    sessionId: string,
    targetEmail?: string
  ): Promise<{ sent: boolean; recipientEmail: string; message: string }> {
    const session = await this.prisma.session.findUnique({
      where: { id: sessionId },
      include: {
        kiosk: { select: { partnerId: true, name: true } },
        gallery: { select: { token: true, expiresAt: true } },
        deliveryJobs: { select: { email: true, channel: true } },
      },
    });

    if (!session || session.kiosk?.partnerId !== partnerId) {
      throw new AppError(404, ErrorCode.NOT_FOUND, 'Sesi tidak ditemukan di booth cabang Anda.');
    }

    if (!session.gallery) {
      throw new AppError(400, ErrorCode.NOT_FOUND, 'Galeri digital belum tersedia untuk sesi ini.');
    }

    if (session.gallery.expiresAt && new Date() > session.gallery.expiresAt) {
      throw new AppError(
        410,
        ErrorCode.GALLERY_EXPIRED,
        'Masa aktif galeri foto 48 jam telah berakhir sehingga tautan tidak dapat dikirim ulang.'
      );
    }

    const emailToSend =
      targetEmail?.trim() ||
      session.deliveryJobs.find((j) => j.channel === 'email' && j.email)?.email ||
      session.deliveryJobs.find((j) => j.email)?.email;

    if (!emailToSend) {
      throw new AppError(400, ErrorCode.EMAIL_INVALID_ADDRESS, 'Alamat email tujuan wajib diisi.');
    }

    const baseUrl = (getEnv().GALLERY_BASE_URL || 'https://gallery.minja.my.id').replace(/\/+$/, '');
    const tokenQuery = session.gallery.token ? `?token=${encodeURIComponent(session.gallery.token)}` : '';
    const galleryUrl = `${baseUrl}/s/${encodeURIComponent(session.id)}${tokenQuery}`;
    const boothName = session.kiosk?.name || 'Minja Photobooth';
    const sessionCode = formatSessionCode(session.id);

    const mailRes = await emailService.sendGalleryNotification(emailToSend, galleryUrl, boothName, sessionCode);
    if (!mailRes.sent) {
      throw new AppError(
        502,
        ErrorCode.EMAIL_DELIVERY_FAILED,
        'Layanan pengiriman email (Resend / SMTP) belum dikonfigurasi atau gagal mengirim.'
      );
    }

    humanLogger.email(`Partner resend email galeri berhasil ke: ${emailToSend} (Sesi: ${sessionCode})`);
    return {
      sent: true,
      recipientEmail: emailToSend,
      message: `Link galeri 48 jam berhasil dikirim ke ${emailToSend}`,
    };
  }

  /**
   * Partner: Reset darurat booth & batalkan sesi yang macet
   */
  async remoteResetKiosk(partnerId: string, kioskId: string) {
    const kiosk = await this.prisma.kiosk.findFirst({
      where: { id: kioskId, partnerId },
    });

    if (!kiosk) throw new AppError(404, ErrorCode.NOT_FOUND, 'Booth tidak ditemukan di akun Anda.');

    // Batalkan sesi yang sedang aktif
    const activeSession = await this.prisma.session.findFirst({
      where: {
        kioskId,
        state: {
          in: [
            'AWAITING_PAYMENT',
            'PAYMENT_CONFIRMED',
            'CAPTURE_ACTIVE',
            'PHOTO_REVIEW',
            'PHOTO_EDITING',
            'RENDERING',
            'PRINTING',
            'SHARING',
          ],
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    if (activeSession) {
      await this.prisma.session.update({
        where: { id: activeSession.id },
        data: {
          state: 'CANCELLED',
          cancelReason: 'Direset dari jarak jauh oleh Mitra',
        },
      });
    }

    const updated = await this.prisma.kiosk.update({
      where: { id: kioskId },
      data: {
        status: 'ONLINE',
      },
    });

    const dispatch = dispatchRemoteCommand(kioskId, {
      id: `cmd_reset_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type: 'RESET_SESSION',
      reason: 'Direset dari jarak jauh oleh Mitra',
      requestedBy: 'Mitra',
      createdAt: new Date().toISOString(),
    });

    humanLogger.info('KIOSK', `Mitra melakukan reset darurat pada booth [${updated.code}]`);

    return {
      success: true,
      kioskId: updated.id,
      code: updated.code,
      deliveredRealtime: dispatch.deliveredRealtime,
      message: `Booth [${updated.code}] berhasil direset ke mode standby.`,
    };
  }

  /**
   * Partner: Bypass jarak jauh booth pilihan mitra
   * Meloloskan pembayaran sesi aktif langsung ke kamera atau membuatkan PASS bypass instan khusus booth ini
   */
  async remoteBypassKiosk(partnerId: string, kioskId: string) {
    const kiosk = await this.prisma.kiosk.findFirst({
      where: { id: kioskId, partnerId },
      include: { partner: true },
    });

    if (!kiosk) throw new AppError(404, ErrorCode.NOT_FOUND, 'Booth tidak ditemukan di akun mitra Anda.');

    // 1. Periksa apakah ada sesi aktif yang sedang menunggu pembayaran di booth ini
    // Cek berdasarkan kioskId, dan fallback berdasarkan prefix ID sesi (contoh MJA01-)
    const cleanCode = (kiosk.code || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
    let activeSession = await this.prisma.session.findFirst({
      where: {
        kioskId,
        state: 'AWAITING_PAYMENT',
      },
      orderBy: { createdAt: 'desc' },
      include: {
        payments: { orderBy: { createdAt: 'desc' } },
      },
    });

    // Fallback hanya boleh mencocokkan sesi yatim (kioskId: null) dengan prefix persis "<CODE>-" agar tidak pernah membajak sesi booth mitra lain
    if (!activeSession && cleanCode.length >= 3) {
      activeSession = await this.prisma.session.findFirst({
        where: {
          kioskId: null,
          id: { startsWith: `${cleanCode}-` },
          state: 'AWAITING_PAYMENT',
        },
        orderBy: { createdAt: 'desc' },
        include: {
          payments: { orderBy: { createdAt: 'desc' } },
        },
      });
    }

    if (activeSession) {
      // Jangan pernah menimpa transaksi yang sudah lunas (settlement) menjadi TEST_BYPASS Rp 0
      const alreadySettled =
        Array.isArray(activeSession.payments) &&
        activeSession.payments.some((p: any) => p.transactionStatus === 'settlement');
      if (alreadySettled) {
        throw new AppError(
          409,
          ErrorCode.CONFLICT,
          'Sesi aktif ini sudah memiliki pembayaran lunas (settlement) dan tidak dapat di-bypass menjadi Rp 0.'
        );
      }

      const now = new Date();
      const hasPendingPayment =
        Array.isArray(activeSession.payments) &&
        activeSession.payments.some((p: any) => p.transactionStatus === 'pending');

      if (hasPendingPayment) {
        await this.prisma.payment.updateMany({
          where: {
            sessionId: activeSession.id,
            transactionStatus: 'pending',
          },
          data: {
            transactionStatus: 'settlement',
            paymentType: 'TEST_BYPASS',
            grossAmount: 0,
            settlementTime: now,
            isVerified: true,
          },
        });
      } else {
        await this.prisma.payment.create({
          data: {
            sessionId: activeSession.id,
            orderId: `BYPASS-${activeSession.id.slice(-8).toUpperCase()}-${Date.now().toString().slice(-4)}`,
            grossAmount: 0,
            paymentType: 'TEST_BYPASS',
            transactionStatus: 'settlement',
            isVerified: true,
            expiryTime: new Date(now.getTime() + 3600000),
            settlementTime: now,
          },
        });
      }

      await this.prisma.session.update({
        where: { id: activeSession.id },
        data: {
          kioskId: kiosk.id,
          state: 'PAYMENT_CONFIRMED',
          totalPrice: 0,
          basePrice: 0,
          additionalPrintCost: 0,
        },
      });

      const dispatch = dispatchRemoteCommand(kiosk.id, {
        id: `cmd_bypass_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        type: 'BYPASS_PAYMENT',
        reason: 'Bypass pembayaran jarak jauh oleh Mitra (Mode Test)',
        requestedBy: kiosk.partner.name,
        createdAt: new Date().toISOString(),
      });

      await logAuditEvent(this.prisma, {
        action: 'PARTNER_REMOTE_BYPASS',
        details: {
          partnerId,
          partnerName: kiosk.partner.name,
          kioskId: kiosk.id,
          kioskCode: kiosk.code,
          mode: 'SESSION_BYPASS',
          sessionId: activeSession.id,
          deliveredRealtime: dispatch.deliveredRealtime,
        },
      });
      TransactionEngineService.invalidateCache();

      humanLogger.success('KIOSK', `Mitra [${kiosk.partner.name}] meloloskan pembayaran (Bypass Mode Test) sesi aktif [${activeSession.id.slice(-6).toUpperCase()}] di booth [${kiosk.code}] (Gross Rp 0)`);

      return {
        success: true,
        mode: 'SESSION_BYPASS',
        sessionCode: activeSession.id.slice(-6).toUpperCase(),
        deliveredRealtime: dispatch.deliveredRealtime,
        message: `Sesi aktif di booth [${kiosk.code}] berhasil diloloskan langsung ke kamera! (Mode Test: Rp 0, tidak masuk catatan pemasukan).`,
      };
    }

    // 2. Jika tidak ada sesi pending di DB Cloud, terbitkan HANYA 1 kode PASS bypass sekali pakai (jangan kirim BYPASS_PAYMENT sekaligus agar tidak double-dispense 2 sesi gratis!)
    const accessCodeService = new AccessCodeService(this.prisma);

    const createdPass = await accessCodeService.createAccessCode({
      packageId: null,
      type: 'SESSION',
      extraPrints: 0,
      kioskId: kiosk.id,
      amount: 0,
      customerNote: 'Bypass Mandiri Mitra (Mode Test)',
      cashierName: `Mitra (${kiosk.partner.name})`,
      expiresInHours: 24,
      partnerId,
    });

    await logAuditEvent(this.prisma, {
      action: 'PARTNER_REMOTE_BYPASS',
      details: {
        partnerId,
        partnerName: kiosk.partner.name,
        kioskId: kiosk.id,
        kioskCode: kiosk.code,
        mode: 'PASS_CODE_GENERATED',
        passCode: createdPass.code,
      },
    });

    humanLogger.success('PASS', `Mitra [${kiosk.partner.name}] menerbitkan Kode PASS Bypass [${createdPass.code}] khusus booth [${kiosk.code}] (Mode Test Rp 0)`);

    return {
      success: true,
      mode: 'PASS_CODE_GENERATED',
      passCode: createdPass.code,
      message: `Kode PASS Bypass [${createdPass.code}] berhasil diterbitkan khusus booth [${kiosk.code}] (Mode Test: Rp 0).`,
    };
  }

  /**
   * Partner: Mengunci / Membuka booth (Maintenance Mode)
   */
  async remoteLockKiosk(partnerId: string, kioskId: string, isLocked: boolean, reason?: string, forceNow = false) {
    const kiosk = await this.prisma.kiosk.findFirst({
      where: { id: kioskId, partnerId },
    });

    if (!kiosk) throw new AppError(404, ErrorCode.NOT_FOUND, 'Booth tidak ditemukan di akun Anda.');

    const updated = await this.prisma.kiosk.update({
      where: { id: kioskId },
      data: {
        isLocked,
        lockReason: isLocked ? (reason || 'Pemeliharaan berkala oleh Mitra') : null,
        status: isLocked ? 'MAINTENANCE' : 'ONLINE',
      },
    });

    invalidateBoothAuthCache({ kioskId, apiKey: kiosk.apiKey });
    const pushRes = realtimeHub.sendCommandToBooth(kioskId, {
      id: `lock_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      command: isLocked ? 'LOCK' : 'UNLOCK',
      payload: isLocked
        ? { isLocked: true, lockReason: updated.lockReason, forceNow: Boolean(forceNow) }
        : { isLocked: false },
      forceNow: Boolean(forceNow),
      requestedBy: 'Mitra',
    });
    humanLogger.info('KIOSK', `Mitra ${isLocked ? 'MENGUNCI' : 'MEMBUKA'} booth [${updated.code}]`);

    return {
      success: true,
      kioskId: updated.id,
      code: updated.code,
      isLocked: updated.isLocked,
      lockReason: updated.lockReason,
      status: updated.status,
      deliveredRealtime: pushRes.deliveredRealtime,
    };
  }
}

