// server/src/services/partner/partnerDirectory.service.ts
// Domain Service: Direktori Mitra, Autentikasi/Password, Konfigurasi Struk & Logo,
// 7-Step Delete Cascade, Penetapan Kiosk, dan Detail Booth Mitra

import path from 'node:path';
import type { PrismaClient } from '@prisma/client';
import { AppError, ErrorCode } from '../../types/common.types.js';
import { hashPin, verifyPin, signCustomToken, calculateGraduatedLockout } from '../../utils/auth.util.js';
import { humanLogger } from '../../utils/humanLogger.js';
import { persistBrandingFile, cleanupOldBrandingFile, sanitizeJsonPayload } from '../settings.service.js';
import { TransactionEngineService } from '../transactionEngine.service.js';
import { realtimeHub } from '../realtimeHub.service.js';
import { logAuditEvent } from '../audit.service.js';
import {
  invalidateBoothAuthCache,
  invalidatePartnerAuthCache,
  invalidateOperatorAuthCache,
} from '../../middleware/auth.middleware.js';
import {
  calculateWibDateRange,
  buildOwnerLogoPrefix,
  buildSettledSessionOrClause,
  generateCommandId,
  getTestBypassPaymentTypes,
  isPaperTrackingEnabled,
  type CreatePartnerInput,
  type UpdatePartnerInput,
  type PartnerAuditMeta,
  type UpdatePartnerOptions,
  type UpdatePartnerKioskInput,
} from './partnerShared.js';

export class PartnerDirectoryService {
  constructor(private prisma: PrismaClient) {}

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
  async createPartner(input: CreatePartnerInput, meta?: PartnerAuditMeta) {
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
    options: UpdatePartnerOptions = {}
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
    const ownerLogoPrefix = buildOwnerLogoPrefix(partnerId);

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
  async deletePartner(partnerId: string, meta?: PartnerAuditMeta) {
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
    await cleanupOldBrandingFile(prevLogoUrl, null, {
      requiredPrefix: buildOwnerLogoPrefix(partnerId),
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
                paymentType: { in: getTestBypassPaymentTypes() },
              },
            },
            OR: buildSettledSessionOrClause(),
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
        paperTrackingEnabled: isPaperTrackingEnabled(k.disabledPackageIds),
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
   * Partner / Super Admin: Mengedit detail booth (nama, lokasi, kode, kapasitas kertas)
   */
  async updatePartnerKiosk(partnerId: string | null, kioskId: string, input: UpdatePartnerKioskInput) {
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
      id: generateCommandId('cfg'),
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
              paymentType: { in: getTestBypassPaymentTypes() },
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
}
