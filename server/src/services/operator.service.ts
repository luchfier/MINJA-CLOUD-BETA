// server/src/services/operator.service.ts
// Service Portal Kasir Lapangan (Tier 3 RBAC)
// Menangani login kasir lapangan, pembuatan kode tunai (PASS), pratinjau sesi terakhir, dan reprint darurat

import type { PrismaClient } from '@prisma/client';
import { AppError, ErrorCode } from '../types/common.types.js';
import { verifyPin, signCustomToken, calculateGraduatedLockout } from '../utils/auth.util.js';
import { AccessCodeService } from './accessCode.service.js';
import { KioskService } from './kiosk.service.js';
import { EmailService } from './email.service.js';
import { SettingsService } from './settings.service.js';
import { storageService as defaultStorageService, type StorageService } from './storage.service.js';
import { logAuditEvent } from './audit.service.js';
import { invalidateBoothAuthCache } from '../middleware/auth.middleware.js';
import { calculateWibDateRange } from '../utils/date.util.js';
import { humanLogger } from '../utils/humanLogger.js';
import { extractPaperEpoch, withNewPaperEpoch } from '../utils/kioskConfig.util.js';
import { realtimeHub } from './realtimeHub.service.js';
import { formatSessionCode } from '../utils/session.util.js';
import { getEnv } from '../config/env.js';

const KIOSK_HEARTBEAT_TIMEOUT_MS = 4 * 60 * 1000;

export interface GeneratePassInput {
  packageId?: string;
  amount?: number;
  type?: 'SESSION' | 'EXTRA_PRINT';
  extraPrints?: number;
  customerNote?: string;
  expiresInMinutes?: number;
  kioskId?: string;
}

export class OperatorService {
  private accessCodeService: AccessCodeService;
  private emailService: EmailService;
  private storageService: StorageService;

  constructor(private prisma: PrismaClient, storage: StorageService = defaultStorageService) {
    this.accessCodeService = new AccessCodeService(prisma);
    this.emailService = new EmailService();
    this.storageService = storage;
  }

  /**
   * Mengonversi URL R2 mentah menjadi Presigned GET URL sementara (30 menit)
   * agar pratinjau foto di Portal Kasir & perintah Remote Reprint tetap bekerja saat bucket R2 Privat.
   */
  private async resolveSignedMediaUrl(rawUrl: string | null | undefined): Promise<string | null> {
    if (!rawUrl || typeof rawUrl !== 'string') return null;
    const trimmed = rawUrl.trim();
    if (!trimmed) return null;
    if (!this.storageService.isCloudStorageActive()) {
      return trimmed;
    }

    let extractedKey: string | null = null;
    const publicDomain = this.storageService.getPublicDomain().replace(/\/+$/, '');
    const endpoint = this.storageService.getEndpoint().replace(/\/+$/, '');
    const bucket = this.storageService.getBucketName().replace(/^\/+|\/+$/g, '');

    if (publicDomain && trimmed.startsWith(`${publicDomain}/`)) {
      extractedKey = trimmed.slice(publicDomain.length + 1).split('?')[0];
    } else if (endpoint && bucket && trimmed.startsWith(`${endpoint}/${bucket}/`)) {
      extractedKey = trimmed.slice(`${endpoint}/${bucket}/`.length).split('?')[0];
    } else if (!/^https?:\/\//i.test(trimmed) && !trimmed.startsWith('/') && !trimmed.startsWith('data:')) {
      extractedKey = trimmed.split('?')[0];
    }

    if (!extractedKey) {
      return trimmed;
    }

    const decodedKey = extractedKey
      .split('/')
      .map((seg) => {
        try {
          return decodeURIComponent(seg);
        } catch {
          return seg;
        }
      })
      .join('/');

    if (!decodedKey || decodedKey.includes('..')) {
      return trimmed;
    }

    try {
      return await this.storageService.getPresignedDownloadUrl(decodedKey, 1800);
    } catch {
      return trimmed;
    }
  }

  /**
   * Operator: Login menggunakan username & PIN kasir
   */
  async operatorLogin(username: string, pin: string) {
    const operator = await this.prisma.operator.findUnique({
      where: { username: username.toLowerCase().trim() },
      include: {
        kiosk: {
          select: {
            id: true,
            code: true,
            name: true,
            location: true,
            status: true,
            paperRemaining: true,
          },
        },
        partner: {
          select: {
            id: true,
            name: true,
            isActive: true,
            receiptHeader: true,
            receiptFooter: true,
          },
        },
      },
    });

    if (!operator || !operator.isActive) {
      throw new AppError(401, ErrorCode.UNAUTHORIZED, 'Username atau PIN kasir salah / akun dinonaktifkan.');
    }

    if (operator.partner && !operator.partner.isActive) {
      throw new AppError(403, ErrorCode.FORBIDDEN, 'Akun Mitra pengelola booth ini sedang dinonaktifkan. Hubungi Mitra/Owner.');
    }

    const now = new Date();

    // 1. Cek status lockout bertahap kasir
    if (operator.lockedUntil && operator.lockedUntil > now) {
      const remainingMinutes = Math.ceil((operator.lockedUntil.getTime() - now.getTime()) / (60 * 1000));
      throw new AppError(
        423,
        ErrorCode.ADMIN_LOCKED_OUT,
        `Akun kasir terkunci sementara demi keamanan karena salah PIN berturut-turut. Coba lagi dalam ${remainingMinutes} menit.`,
        { lockedUntil: operator.lockedUntil.toISOString(), remainingMinutes }
      );
    }

    // 2. Verifikasi PIN kasir
    const isValid = await verifyPin(pin.trim(), operator.pinHash);
    if (!isValid) {
      const newAttempts = (operator.failedAttempts || 0) + 1;
      const lockoutTier = calculateGraduatedLockout(newAttempts);
      const lockedUntil = lockoutTier ? lockoutTier.lockedUntil : null;

      await this.prisma.operator.update({
        where: { id: operator.id },
        data: {
          failedAttempts: newAttempts,
          lockedUntil,
        },
      });

      if (lockoutTier && lockedUntil) {
        throw new AppError(
          423,
          ErrorCode.ADMIN_LOCKED_OUT,
          `PIN kasir salah ${newAttempts} kali berturut-turut. Akun dikunci sementara selama ${lockoutTier.minutes} menit demi keamanan.`,
          { lockedUntil: lockedUntil.toISOString(), remainingMinutes: lockoutTier.minutes }
        );
      }

      const remainingAttempts = Math.max(1, 3 - newAttempts);
      throw new AppError(
        401,
        ErrorCode.UNAUTHORIZED,
        `Username atau PIN kasir salah. Percobaan tersisa sebelum akun dikunci: ${remainingAttempts} kali.`
      );
    }

    // Reset status lockout jika login kasir berhasil
    await this.prisma.operator.update({
      where: { id: operator.id },
      data: {
        failedAttempts: 0,
        lockedUntil: null,
        lastLoginAt: new Date(),
      },
    });

    const { token, expiresAt } = signCustomToken({
      sub: operator.id,
      role: 'operator',
      partnerId: operator.partnerId,
      kioskId: operator.kioskId || undefined,
      expiresIn: '16h', // Durasi shift kerja kasir
    });

    humanLogger.success('OPERATOR', `Kasir login sukses: ${operator.name} (@${operator.username})`);

    return {
      token,
      expiresAt,
      operator: {
        id: operator.id,
        name: operator.name,
        username: operator.username,
        partnerName: operator.partner.name,
        receiptHeader: operator.partner.receiptHeader,
        receiptFooter: operator.partner.receiptFooter,
        kiosk: operator.kiosk,
      },
    };
  }

  /**
   * Operator: Mengambil telemetri booth tempat bertugas
   * Mendukung Multi-Booth Switcher bila kasir ditugaskan ke "Semua Booth" (operator.kioskId === null)
   */
  async getKioskStatus(operatorId: string, requestedKioskId?: string) {
    const operator = await this.prisma.operator.findUnique({
      where: { id: operatorId },
      include: {
        kiosk: true,
        partner: {
          select: {
            id: true,
            name: true,
            receiptHeader: true,
            receiptFooter: true,
            receiptPaperWidth: true,
            receiptConfig: true,
            receiptAddress: true,
            receiptSocial: true,
            receiptPolicy: true,
            phone: true,
          },
        },
      },
    });

    if (!operator) {
      throw new AppError(404, ErrorCode.NOT_FOUND, 'Operator tidak ditemukan.');
    }

    let k = operator.kiosk;
    // Anti Cross-Tenant IDOR: jika booth yang terikat sudah dipindahkan ke mitra lain, tolak akses segera
    if (k && operator.partnerId && k.partnerId !== undefined && k.partnerId !== operator.partnerId) {
      throw new AppError(
        403,
        ErrorCode.FORBIDDEN,
        'Booth yang ditugaskan sudah berpindah kepemilikan mitra. Hubungi pengelola cabang Anda.'
      );
    }
    let availableKiosks: Array<{
      id: string;
      code: string;
      name: string;
      location: string;
      status: string;
      paperRemaining: number;
      paperRollCapacity: number;
      isLocked: boolean;
    }> = [];

    if (!k && operator.partnerId) {
      const partnerKiosks = await this.prisma.kiosk.findMany({
        where: { partnerId: operator.partnerId },
        orderBy: { code: 'asc' },
      });
      availableKiosks = partnerKiosks.map((item) => {
        const fresh = Boolean(
          item.lastHeartbeat && Date.now() - item.lastHeartbeat.getTime() <= KIOSK_HEARTBEAT_TIMEOUT_MS
        );
        return {
          id: item.id,
          code: item.code,
          name: item.name,
          location: item.location,
          status: fresh ? item.status || 'ONLINE' : 'OFFLINE',
          paperRemaining: item.paperRemaining,
          paperRollCapacity: item.paperRollCapacity,
          isLocked: item.isLocked,
        };
      });

      if (requestedKioskId) {
        const matched = partnerKiosks.find((item) => item.id === requestedKioskId);
        if (!matched) {
          throw new AppError(403, ErrorCode.FORBIDDEN, 'Booth yang dipilih bukan milik mitra Anda.');
        }
        k = matched;
      } else {
        k = partnerKiosks[0] || null;
      }
    }

    if (!k) {
      throw new AppError(400, ErrorCode.NOT_FOUND, 'Operator belum ditugaskan ke booth tertentu.');
    }

    const isHeartbeatFresh = Boolean(
      k.lastHeartbeat && Date.now() - k.lastHeartbeat.getTime() <= KIOSK_HEARTBEAT_TIMEOUT_MS
    );
    const effectiveStatus = isHeartbeatFresh ? k.status || 'ONLINE' : 'OFFLINE';

    return {
      kioskId: k.id,
      code: k.code,
      name: k.name,
      location: k.location,
      status: effectiveStatus,
      lastHeartbeat: k.lastHeartbeat ? k.lastHeartbeat.toISOString() : null,
      paperRemaining: k.paperRemaining,
      paperRollCapacity: k.paperRollCapacity,
      paperTrackingEnabled: Array.isArray(k.disabledPackageIds) && k.disabledPackageIds.includes('__CFG:PAPER_TRACKING_ON__'),
      printerStatus: k.printerStatus || null,
      cameraStatus: k.cameraStatus || null,
      isLocked: k.isLocked,
      lockReason: k.lockReason,
      canSwitchBooth: !operator.kioskId && availableKiosks.length > 1,
      availableKiosks,
      receiptHeader: operator.partner?.receiptHeader,
      receiptFooter: operator.partner?.receiptFooter,
      partnerReceiptHeader: operator.partner?.receiptHeader,
      partnerReceiptFooter: operator.partner?.receiptFooter,
      receiptPaperWidth: operator.partner?.receiptPaperWidth || 58,
      receiptConfig: (operator.partner as any)?.receiptConfig || null,
      receiptAddress: (operator.partner as any)?.receiptAddress || null,
      receiptSocial: (operator.partner as any)?.receiptSocial || null,
      receiptPolicy: (operator.partner as any)?.receiptPolicy || null,
      partnerPhone: operator.partner?.phone || null,
    };
  }

  /**
   * Operator: Ringkasan uang tunai dan performa shift kasir hari ini
   */
  async getOperatorShiftSummary(operatorId: string) {
    const operator = await this.prisma.operator.findUnique({
      where: { id: operatorId },
    });
    if (!operator) {
      throw new AppError(404, ErrorCode.NOT_FOUND, 'Operator tidak ditemukan.');
    }

    const { rangeStart: todayStart } = calculateWibDateRange('today');

    const passesToday = await this.prisma.accessCode.findMany({
      where: {
        operatorId,
        createdAt: { gte: todayStart },
      },
    });

    const now = new Date();
    const validPasses = passesToday.filter((p) => p.status !== 'REVOKED');
    const revokedList = passesToday.filter((p) => p.status === 'REVOKED');
    const totalCashAmount = validPasses.reduce((sum, p) => sum + (p.amount || 0), 0);
    const sessionCashAmount = validPasses
      .filter((p) => p.type !== 'EXTRA_PRINT')
      .reduce((sum, p) => sum + (p.amount || 0), 0);
    const extraPrintCashAmount = validPasses
      .filter((p) => p.type === 'EXTRA_PRINT')
      .reduce((sum, p) => sum + (p.amount || 0), 0);
    const revokedAmount = revokedList.reduce((sum, p) => sum + (p.amount || 0), 0);
    const totalPasses = validPasses.length;
    const usedPasses = validPasses.filter((p) => p.status === 'USED').length;
    const activePasses = validPasses.filter((p) => p.status === 'ACTIVE' && p.expiresAt > now).length;
    const expiredPasses = validPasses.filter((p) => p.status === 'EXPIRED' || (p.status === 'ACTIVE' && p.expiresAt <= now)).length;
    const extraPrintsCount = validPasses
      .filter((p) => p.type === 'EXTRA_PRINT')
      .reduce((sum, p) => sum + (p.extraPrints || 1), 0);

    return {
      todayDate: todayStart.toISOString(),
      totalCashAmount,
      sessionCashAmount,
      extraPrintCashAmount,
      totalPasses,
      usedPasses,
      activePasses,
      expiredPasses,
      revokedPasses: revokedList.length,
      revokedAmount,
      extraPrintsCount,
    };
  }

  /**
   * Operator: Generate kode sesi tunai (PASS-XXXX)
   * Mendukung Tipe Sesi Foto Baru dan Tipe Tambah Kuota Cetak Ekstra
   */
  async generateCashPass(operatorId: string, input: GeneratePassInput) {
    const operator = await this.prisma.operator.findUnique({
      where: { id: operatorId },
      include: { kiosk: true },
    });
    if (!operator) {
      throw new AppError(404, ErrorCode.NOT_FOUND, 'Operator tidak ditemukan.');
    }

    if (!operator.partnerId && !operator.kioskId) {
      throw new AppError(403, ErrorCode.FORBIDDEN, 'Akun kasir ini tidak terhubung dengan mitra atau booth aktif.');
    }

    let targetKioskId = operator.kioskId;
    if (targetKioskId && operator.kiosk && operator.partnerId && operator.kiosk.partnerId !== undefined && operator.kiosk.partnerId !== operator.partnerId) {
      throw new AppError(
        403,
        ErrorCode.FORBIDDEN,
        'Booth yang ditugaskan sudah berpindah kepemilikan mitra.'
      );
    }
    if (!targetKioskId && operator.partnerId) {
      if (input.kioskId) {
        const requested = await this.prisma.kiosk.findFirst({
          where: { id: input.kioskId, partnerId: operator.partnerId },
          select: { id: true },
        });
        if (!requested) {
          throw new AppError(403, ErrorCode.FORBIDDEN, 'Booth target tidak terdaftar pada mitra Anda.');
        }
        targetKioskId = requested.id;
      } else {
        const partnerKiosk = await this.prisma.kiosk.findFirst({
          where: { partnerId: operator.partnerId },
          orderBy: { code: 'asc' },
        });
        if (partnerKiosk) targetKioskId = partnerKiosk.id;
      }
    }

    if (input.amount !== undefined && input.amount < 0) {
      throw new AppError(400, ErrorCode.VALIDATION_ERROR, 'Nominal pembayaran tunai tidak boleh bernilai negatif.');
    }

    const cleanNote = (input.customerNote || '').trim();
    let finalAmount: number;
    if (input.type === 'EXTRA_PRINT') {
      const count = input.extraPrints && input.extraPrints > 0 ? input.extraPrints : 1;
      finalAmount = input.amount !== undefined ? Math.round(input.amount) : count * 15000;
    } else if (input.packageId) {
      const pkg = await this.prisma.package.findUnique({ where: { id: input.packageId } });
      if (!pkg) {
        throw new AppError(404, ErrorCode.NOT_FOUND, 'Paket foto tidak ditemukan.');
      }
      if (!pkg.isActive) {
        throw new AppError(400, ErrorCode.VALIDATION_ERROR, 'Paket foto sedang tidak aktif.');
      }
      if (operator.partnerId && pkg.partnerId && pkg.partnerId !== operator.partnerId) {
        throw new AppError(403, ErrorCode.FORBIDDEN, 'Paket foto bukan milik mitra Anda.');
      }
      finalAmount = input.amount !== undefined ? Math.round(input.amount) : pkg.price;
      if (finalAmount > 0 && finalAmount < pkg.price && cleanNote.length < 5) {
        throw new AppError(
          400,
          ErrorCode.VALIDATION_ERROR,
          `Nominal di bawah harga paket (Rp ${pkg.price.toLocaleString('id-ID')}) wajib menyertakan alasan pada kolom catatan (minimal 5 karakter).`
        );
      }
    } else {
      if (input.amount === undefined) {
        throw new AppError(400, ErrorCode.VALIDATION_ERROR, 'Pilih paket foto atau masukkan nominal pembayaran tunai.');
      }
      finalAmount = Math.round(input.amount);
    }

    if (finalAmount === 0 && cleanNote.length < 5) {
      throw new AppError(
        400,
        ErrorCode.VALIDATION_ERROR,
        'Tiket gratis / komplimen (Rp 0) wajib menyertakan alasan pada kolom catatan (minimal 5 karakter).'
      );
    }

    const expiresInHours =
      input.expiresInMinutes && input.expiresInMinutes > 0
        ? input.expiresInMinutes / 60
        : 24;

    const created = await this.accessCodeService.createAccessCode({
      packageId: input.type === 'EXTRA_PRINT' ? null : input.packageId,
      amount: finalAmount,
      type: input.type || 'SESSION',
      extraPrints: input.type === 'EXTRA_PRINT' ? (input.extraPrints || 1) : 0,
      customerNote: cleanNote || `Kasir: ${operator.name}`,
      cashierName: operator.name,
      kioskId: targetKioskId || undefined,
      operatorId: operator.id,
      partnerId: operator.partnerId || undefined,
      expiresInHours,
    });

    if (finalAmount === 0) {
      await logAuditEvent(this.prisma, {
        action: 'OPERATOR_COMPLIMENT_PASS',
        details: {
          operatorId: operator.id,
          operatorName: operator.name,
          kioskId: targetKioskId || null,
          code: created.code,
          type: created.type,
          extraPrints: created.extraPrints,
          reason: cleanNote,
        },
      });
    }

    humanLogger.success('OPERATOR', `Kode Tunai diterbitkan oleh ${operator.name}: [${created.code}] (${created.type})`);

    return created;
  }

  /**
   * Operator: Mengambil daftar riwayat kode PASS yang pernah diterbitkan oleh kasir ini
   */
  async getOperatorPasses(operatorId: string, limit = 50) {
    const passes = await this.prisma.accessCode.findMany({
      where: { operatorId },
      orderBy: { createdAt: 'desc' },
      take: Math.min(100, Math.max(1, limit)),
      include: {
        package: { select: { id: true, name: true, price: true } },
        kiosk: { select: { id: true, code: true, name: true } },
      },
    });

    const now = new Date();
    return passes.map((p) => {
      let effectiveStatus = p.status as string;
      if (p.status === 'ACTIVE' && p.expiresAt < now) {
        effectiveStatus = 'EXPIRED';
      }

      return {
        id: p.id,
        code: p.code,
        type: p.type,
        extraPrints: p.extraPrints,
        amount: p.amount,
        status: effectiveStatus,
        customerNote: p.customerNote,
        packageName: p.package?.name || (p.type === 'EXTRA_PRINT' ? `Cetak Tambahan (${p.extraPrints} Lembar)` : 'Custom Nominal'),
        kioskCode: p.kiosk?.code || null,
        kioskName: p.kiosk?.name || null,
        expiresAt: p.expiresAt.toISOString(),
        usedAt: p.usedAt ? p.usedAt.toISOString() : null,
        usedSessionId: p.usedSessionId,
        createdAt: p.createdAt.toISOString(),
      };
    });
  }

  /**
   * Operator: Membatalkan (Revoke) kode PASS ACTIVE milik sendiri jika salah input
   * Wajib disertai alasan dan dicatat di AuditLog agar rekonsiliasi kas shift transparan
   */
  async revokeOperatorPass(operatorId: string, passId: string, reason: string, ipAddress?: string) {
    const cleanReason = reason.trim();
    if (cleanReason.length < 3) {
      throw new AppError(400, ErrorCode.VALIDATION_ERROR, 'Alasan pembatalan minimal 3 karakter.');
    }

    const operator = await this.prisma.operator.findUnique({
      where: { id: operatorId },
      select: { id: true, name: true, username: true },
    });
    if (!operator) {
      throw new AppError(404, ErrorCode.NOT_FOUND, 'Operator tidak ditemukan.');
    }

    const pass = await this.prisma.accessCode.findFirst({
      where: { id: passId, operatorId },
    });
    if (!pass) {
      throw new AppError(404, ErrorCode.NOT_FOUND, 'Kode PASS tidak ditemukan atau bukan milik akun kasir Anda.');
    }

    if (pass.status !== 'ACTIVE') {
      throw new AppError(400, ErrorCode.CONFLICT, `Kode PASS [${pass.code}] sudah berstatus ${pass.status} dan tidak bisa dibatalkan.`);
    }

    const revokeNow = new Date();
    if (pass.expiresAt <= revokeNow) {
      throw new AppError(400, ErrorCode.CONFLICT, `Kode PASS [${pass.code}] sudah kadaluarsa.`);
    }

    const updatedNote = pass.customerNote
      ? `${pass.customerNote} | [BATAL: ${cleanReason}]`
      : `[BATAL: ${cleanReason}]`;

    // Atomic conditional revoke (mencegah race condition jika kode baru saja dipakai di booth pada milidetik yang sama)
    const claimed = await this.prisma.accessCode.updateMany({
      where: {
        id: pass.id,
        operatorId,
        status: 'ACTIVE',
        expiresAt: { gt: revokeNow },
      },
      data: {
        status: 'REVOKED',
        customerNote: updatedNote,
      },
    });

    if (claimed.count !== 1) {
      throw new AppError(
        409,
        ErrorCode.CONFLICT,
        `Kode PASS [${pass.code}] tidak dapat dibatalkan karena baru saja digunakan di booth atau sudah kadaluarsa.`
      );
    }

    await logAuditEvent(this.prisma, {
      action: 'OPERATOR_REVOKE_PASS',
      ipAddress: ipAddress || null,
      details: {
        operatorId: operator.id,
        operatorName: operator.name,
        operatorUsername: operator.username,
        passId: pass.id,
        code: pass.code,
        amount: pass.amount,
        reason: cleanReason,
      },
    });

    humanLogger.warn('OPERATOR', `Kasir ${operator.name} membatalkan kode PASS [${pass.code}] (Rp ${pass.amount.toLocaleString('id-ID')}) — Alasan: ${cleanReason}`);

    return {
      id: pass.id,
      code: pass.code,
      status: 'REVOKED' as const,
      amount: pass.amount,
      reason: cleanReason,
    };
  }

  /**
   * Operator: Menyesuaikan sisa kertas pada booth tempat bertugas
   */
  async updateOperatorPaper(operatorId: string, paperRemaining: number, requestedKioskId?: string) {
    const operator = await this.prisma.operator.findUnique({
      where: { id: operatorId },
      include: { kiosk: true },
    });
    if (!operator) {
      throw new AppError(404, ErrorCode.NOT_FOUND, 'Operator tidak ditemukan.');
    }

    let targetKioskId = operator.kioskId;
    if (targetKioskId && operator.kiosk && operator.partnerId && operator.kiosk.partnerId !== undefined && operator.kiosk.partnerId !== operator.partnerId) {
      throw new AppError(
        403,
        ErrorCode.FORBIDDEN,
        'Booth yang ditugaskan sudah berpindah kepemilikan mitra.'
      );
    }
    if (!targetKioskId && operator.partnerId) {
      if (requestedKioskId) {
        const requested = await this.prisma.kiosk.findFirst({
          where: { id: requestedKioskId, partnerId: operator.partnerId },
          select: { id: true },
        });
        if (!requested) {
          throw new AppError(403, ErrorCode.FORBIDDEN, 'Booth target bukan milik mitra Anda.');
        }
        targetKioskId = requested.id;
      } else {
        const partnerKiosk = await this.prisma.kiosk.findFirst({
          where: { partnerId: operator.partnerId },
          orderBy: { code: 'asc' },
        });
        if (partnerKiosk) {
          targetKioskId = partnerKiosk.id;
        }
      }
    }

    if (!targetKioskId) {
      throw new AppError(400, ErrorCode.NOT_FOUND, 'Operator belum ditugaskan ke booth mana pun.');
    }

    const currentKiosk =
      operator.kiosk && operator.kiosk.id === targetKioskId
        ? operator.kiosk
        : await this.prisma.kiosk.findUnique({ where: { id: targetKioskId } });

    const nextDisabledIds = withNewPaperEpoch(currentKiosk?.disabledPackageIds);
    const updated = await this.prisma.kiosk.update({
      where: { id: targetKioskId },
      data: {
        paperRemaining: Math.max(0, paperRemaining),
        disabledPackageIds: nextDisabledIds,
      },
    });

    // Bersihkan cache heartbeat & auth booth secara instan agar paperEpoch & sisa kertas baru langsung tersinkron ke PC booth
    invalidateBoothAuthCache({ kioskId: targetKioskId });
    realtimeHub.sendCommandToBooth(targetKioskId, {
      id: `refill_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      command: 'REFILL_PAPER',
      payload: {
        paperRemaining: updated.paperRemaining,
        paperEpoch: extractPaperEpoch(updated.disabledPackageIds) || undefined,
        paperRollCapacity: updated.paperRollCapacity,
      },
      requestedBy: operator.name,
    });

    humanLogger.info('PRINTER', `Kasir ${operator.name} memperbarui sisa kertas [${updated.code}] menjadi ${updated.paperRemaining} lembar.`);

    return {
      kioskId: updated.id,
      code: updated.code,
      name: updated.name,
      paperRemaining: updated.paperRemaining,
      paperRollCapacity: updated.paperRollCapacity,
    };
  }

  /**
   * Operator: Pratinjau 20 sesi terakhir untuk memilih sesi yang gagal cetak / galeri 48 jam
   */
  async getRecentSessions(operatorId: string, limit = 10, requestedKioskId?: string) {
    const operator = await this.prisma.operator.findUnique({
      where: { id: operatorId },
      include: { kiosk: { select: { id: true, partnerId: true } } },
    });
    if (!operator) {
      throw new AppError(404, ErrorCode.NOT_FOUND, 'Operator tidak ditemukan.');
    }

    let kioskFilter: any = null;
    if (operator.kioskId) {
      if (operator.kiosk && operator.partnerId && operator.kiosk.partnerId !== undefined && operator.kiosk.partnerId !== operator.partnerId) {
        throw new AppError(
          403,
          ErrorCode.FORBIDDEN,
          'Booth yang ditugaskan sudah berpindah kepemilikan mitra.'
        );
      }
      kioskFilter = operator.kioskId;
    } else if (operator.partnerId) {
      const partnerKiosks = await this.prisma.kiosk.findMany({
        where: { partnerId: operator.partnerId },
        select: { id: true },
      });
      const ids = partnerKiosks.map((k) => k.id);
      if (ids.length === 0) return []; // Aman mutlak: jika mitra belum memiliki booth, jangan pernah query acak
      if (requestedKioskId) {
        if (!ids.includes(requestedKioskId)) {
          throw new AppError(403, ErrorCode.FORBIDDEN, 'Booth target bukan milik mitra Anda.');
        }
        kioskFilter = requestedKioskId;
      } else {
        kioskFilter = { in: ids };
      }
    } else {
      return []; // Operator tidak terhubung ke booth atau mitra mana pun
    }

    const whereClause: any = {
      kioskId: kioskFilter,
      state: { notIn: ['CANCELLED', 'EXPIRED'] },
    };

    const sessions = await this.prisma.session.findMany({
      where: whereClause,
      orderBy: { createdAt: 'desc' },
      take: Math.min(25, Math.max(1, limit)),
      include: {
        kiosk: { select: { id: true, code: true, name: true } },
        package: { select: { id: true, name: true } },
        payments: { select: { id: true, orderId: true, grossAmount: true, transactionStatus: true } },
        accessCode: { select: { id: true, code: true, customerNote: true } },
        photos: { select: { id: true, storageUrl: true }, orderBy: { shotNumber: 'asc' }, take: 1 },
        gallery: { select: { token: true, expiresAt: true } },
        deliveryJobs: { select: { channel: true, email: true, status: true }, take: 5 },
      },
    });

    const galleryBaseUrl = (getEnv().GALLERY_BASE_URL || 'https://gallery.minja.my.id').replace(/\/+$/, '');

    return Promise.all(
      sessions.map(async (s) => {
        const rawPhotoUrl = s.photos[0]?.storageUrl || null;
        const photoUrl = await this.resolveSignedMediaUrl(rawPhotoUrl);
        const payment = s.payments?.[0];
        const totalAmount = s.totalPrice || s.basePrice || payment?.grossAmount || 0;
        const orderId = payment?.orderId || s.id.slice(-8).toUpperCase();
        const customerName = s.accessCode?.customerNote || null;
        const galleryToken = s.gallery?.token || null;
        const galleryUrl = galleryToken
          ? `${galleryBaseUrl}/s/${encodeURIComponent(s.id)}?token=${encodeURIComponent(galleryToken)}`
          : null;
        const customerEmail =
          s.deliveryJobs?.find((j) => j.channel === 'email' && j.email)?.email ||
          s.deliveryJobs?.find((j) => j.email)?.email ||
          null;

        return {
          id: s.id,
          sessionCode: formatSessionCode(s.id),
          orderId,
          customerName,
          customerEmail,
          kioskCode: s.kiosk?.code || null,
          kioskName: s.kiosk?.name || null,
          galleryToken,
          galleryUrl,
          galleryExpiresAt: s.gallery?.expiresAt ? s.gallery.expiresAt.toISOString() : null,
          totalAmount,
          packageName: s.package?.name || (s as any).packageName || 'Sesi Foto Booth',
          templateName: 'Template Standar',
          templateThumbnail: null,
          printPreviewUrl: photoUrl,
          finalPhotoUrl: photoUrl,
          totalPrints: s.totalPrints,
          photosPrinted: s.photosPrinted,
          createdAt: s.createdAt.toISOString(),
        };
      })
    );
  }

  /**
   * Operator: Kirim ulang email galeri 48 jam untuk sesi pelanggan di booth tempat bertugas
   */
  async resendSessionEmail(
    operatorId: string,
    sessionId: string,
    targetEmail?: string,
    ipAddress?: string
  ): Promise<{ sent: boolean; recipientEmail: string; message: string }> {
    const opMeta = await SettingsService.getCachedOperationalMeta(this.prisma);
    if (!opMeta.emailDeliveryEnabled) {
      throw new AppError(
        503,
        ErrorCode.EMAIL_DELIVERY_FAILED,
        'Layanan pengiriman soft file via email sedang dinonaktifkan sementara oleh pengelola studio.'
      );
    }

    const operator = await this.prisma.operator.findUnique({
      where: { id: operatorId },
      select: { id: true, name: true, username: true, partnerId: true, kioskId: true },
    });
    if (!operator) {
      throw new AppError(404, ErrorCode.NOT_FOUND, 'Operator tidak ditemukan.');
    }

    let session = operator.kioskId
      ? await this.prisma.session.findFirst({
          where: {
            id: sessionId,
            kioskId: operator.kioskId,
            ...(operator.partnerId ? { kiosk: { partnerId: operator.partnerId } } : {}),
          },
          include: {
            deliveryJobs: true,
            kiosk: { select: { name: true, partnerId: true } },
            gallery: { select: { token: true, expiresAt: true } },
          },
        })
      : null;

    if (!operator.kioskId && operator.partnerId) {
      session = await this.prisma.session.findFirst({
        where: { id: sessionId, kiosk: { partnerId: operator.partnerId } },
        include: {
          deliveryJobs: true,
          kiosk: { select: { name: true, partnerId: true } },
          gallery: { select: { token: true, expiresAt: true } },
        },
      });
    }

    if (!session) {
      throw new AppError(404, ErrorCode.NOT_FOUND, 'Sesi tidak ditemukan atau bukan milik gerai booth Anda.');
    }

    if (!session.gallery) {
      throw new AppError(400, ErrorCode.GALLERY_NOT_FOUND, 'Galeri foto digital 48 jam belum tersedia untuk sesi ini.');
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
      throw new AppError(400, ErrorCode.EMAIL_INVALID_ADDRESS, 'Masukkan alamat email tujuan pelanggan.');
    }

    const boothName = session.kiosk?.name || 'Minja Photobooth';
    const baseUrl = (getEnv().GALLERY_BASE_URL || 'https://gallery.minja.my.id').replace(/\/+$/, '');
    const tokenQuery = session.gallery.token ? `?token=${encodeURIComponent(session.gallery.token)}` : '';
    const galleryUrl = `${baseUrl}/s/${encodeURIComponent(session.id)}${tokenQuery}`;
    const code = formatSessionCode(session.id);

    const res = await this.emailService.sendGalleryNotification(
      emailToSend,
      galleryUrl,
      boothName,
      code
    );

    if (!res.sent) {
      throw new AppError(
        502,
        ErrorCode.EMAIL_DELIVERY_FAILED,
        'Layanan pengiriman email (Resend / SMTP) belum aktif atau gagal mengirim.'
      );
    }

    await logAuditEvent(this.prisma, {
      action: 'OPERATOR_RESEND_EMAIL',
      ipAddress: ipAddress || null,
      details: {
        operatorId: operator.id,
        operatorName: operator.name,
        sessionId: session.id,
        sessionCode: code,
        recipientEmail: emailToSend,
      },
    });

    humanLogger.email(`Kasir ${operator.name} kirim ulang galeri ke ${emailToSend} (Sesi: ${code})`);

    return {
      sent: true,
      recipientEmail: emailToSend,
      message: `Link galeri 48 jam berhasil dikirim ke ${emailToSend}`,
    };
  }

  /**
   * Operator: Memicu cetak ulang darurat (Reprint) untuk sesi tertentu
   */
  async reprintSession(
    operatorId: string,
    sessionId: string,
    copies = 1,
    reason?: string,
    ipAddress?: string
  ) {
    const operator = await this.prisma.operator.findUnique({
      where: { id: operatorId },
    });
    if (!operator) {
      throw new AppError(404, ErrorCode.NOT_FOUND, 'Operator tidak ditemukan.');
    }

    let targetKioskId = operator.kioskId;
    if (!targetKioskId && operator.partnerId) {
      const partnerKiosk = await this.prisma.kiosk.findFirst({
        where: { partnerId: operator.partnerId },
        orderBy: { code: 'asc' },
      });
      if (partnerKiosk) targetKioskId = partnerKiosk.id;
    }

    let session = targetKioskId
      ? await this.prisma.session.findFirst({
          where: {
            id: sessionId,
            kioskId: targetKioskId,
            ...(operator.partnerId ? { kiosk: { partnerId: operator.partnerId } } : {}),
          },
          include: { photos: { select: { storageUrl: true }, orderBy: { shotNumber: 'asc' }, take: 1 } },
        })
      : null;

    if (!operator.kioskId && !session && operator.partnerId) {
      session = await this.prisma.session.findFirst({
        where: {
          id: sessionId,
          kiosk: { partnerId: operator.partnerId },
        },
        include: { photos: { select: { storageUrl: true }, orderBy: { shotNumber: 'asc' }, take: 1 } },
      });
    }

    if (!session) {
      throw new AppError(404, ErrorCode.NOT_FOUND, 'Sesi tidak ditemukan atau bukan milik gerai booth Anda.');
    }

    humanLogger.warn('REPRINT', `Operator ${operator.name} memicu reprint darurat sesi: ${sessionId} (${copies} lembar)`);

    const finalCopies = Math.max(1, Math.min(4, copies));
    const finalReason = reason?.trim() || `Reprint darurat oleh kasir: ${operator.name}`;
    const kioskToDecrement = session.kioskId || targetKioskId;

    const rawPhotoToPrint = (session as any).photos?.[0]?.storageUrl || undefined;
    const photoToPrint = (await this.resolveSignedMediaUrl(rawPhotoToPrint)) || undefined;

    // Realtime-first: kirim langsung via WS jika booth online, atau fallback ke antrean Heartbeat RAM
    let deliveredRealtime = false;
    if (kioskToDecrement) {
      const dispatch = KioskService.queuePrintCommand(kioskToDecrement, {
        id: `reprint_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        sessionId,
        copies: finalCopies,
        reason: finalReason,
        requestedBy: operator.name,
        layoutImageUrl: photoToPrint,
        createdAt: new Date().toISOString(),
      });
      deliveredRealtime = Boolean(dispatch?.deliveredRealtime);
      humanLogger.success(
        'REPRINT',
        `Perintah cetak ulang sesi ${sessionId} (${finalCopies} lembar) ${deliveredRealtime ? 'terkirim instan via WS ke' : 'berhasil didaftarkan ke antrean'} booth [${kioskToDecrement}].`
      );
    }

    await logAuditEvent(this.prisma, {
      action: 'OPERATOR_REPRINT_SESSION',
      ipAddress: ipAddress || null,
      details: {
        operatorId: operator.id,
        operatorName: operator.name,
        operatorUsername: (operator as any).username || null,
        sessionId,
        kioskId: kioskToDecrement || null,
        copies: finalCopies,
        reason: finalReason,
        deliveredRealtime,
      },
    });

    const result = {
      jobId: `remote_reprint_${sessionId}_${Date.now()}`,
      status: deliveredRealtime ? 'sent' : 'queued',
      deliveredRealtime,
      message: deliveredRealtime
        ? `Perintah cetak ulang sesi ${sessionId} (${finalCopies} lembar) langsung dikirim ke booth.`
        : `Perintah cetak ulang sesi ${sessionId} (${finalCopies} lembar) berhasil didaftarkan ke antrean booth.`,
    };

    // Kurangi estimasi sisa kertas booth jika berhasil dan jika pelacakan kertas diaktifkan (cegah nilai negatif)
    if (kioskToDecrement) {
      try {
        const kiosk = await this.prisma.kiosk.findUnique({
          where: { id: kioskToDecrement },
          select: { id: true, paperRemaining: true, disabledPackageIds: true },
        });
        const isTracking = Boolean(
          kiosk &&
          Array.isArray(kiosk.disabledPackageIds) &&
          kiosk.disabledPackageIds.includes('__CFG:PAPER_TRACKING_ON__')
        );
        if (kiosk && isTracking) {
          const nextPaper = Math.max(0, (kiosk.paperRemaining ?? 0) - finalCopies);
          await this.prisma.kiosk.update({
            where: { id: kioskToDecrement },
            data: {
              paperRemaining: nextPaper,
              disabledPackageIds: withNewPaperEpoch(kiosk.disabledPackageIds),
            },
          });
          invalidateBoothAuthCache({ kioskId: kioskToDecrement });
        }
      } catch { }
    }

    return result;
  }
}
