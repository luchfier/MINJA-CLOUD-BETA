// src/services/voucher.service.ts
// Service Manajemen & Validasi Voucher Diskon
// Sesuai API_CONTRACT.md §3.7

import type { PrismaClient } from '@prisma/client';
import { AppError, ErrorCode } from '../types/common.types.js';
import { humanLogger } from '../utils/humanLogger.js';
import { mapPrismaVoucherToSyncItem, realtimeHub } from './realtimeHub.service.js';
import type {
  ValidateVoucherInput,
  CreateVoucherInput,
  UpdateVoucherInput,
} from '../schemas/voucher.schema.js';

export interface VoucherCallerContext {
  id?: string;
  code?: string;
  name?: string;
  partnerId?: string | null;
}

export class VoucherService {
  constructor(private prisma: PrismaClient) {}

  private checkBoothEligibility(
    voucher: { kioskId?: string | null; partnerId?: string | null },
    callerKiosk?: VoucherCallerContext,
    fallbackKioskId?: string
  ): { errorCode: string; message: string } | null {
    const effectiveKioskId = callerKiosk?.id || fallbackKioskId;
    if (voucher.kioskId && (!effectiveKioskId || voucher.kioskId !== effectiveKioskId)) {
      return {
        errorCode: 'VOUCHER_BOOTH_INELIGIBLE',
        message: 'Kode voucher ini hanya berlaku di unit booth tertentu.',
      };
    }

    if (voucher.partnerId && (!callerKiosk?.partnerId || voucher.partnerId !== callerKiosk.partnerId)) {
      return {
        errorCode: 'VOUCHER_PARTNER_INELIGIBLE',
        message: 'Kode voucher ini hanya berlaku di jaringan gerai mitra penerbit.',
      };
    }

    return null;
  }

  /**
   * Validasi kode voucher dan kalkulasi nominal potongan harga
   */
  async validateVoucher(
    input: ValidateVoucherInput,
    callerKiosk?: VoucherCallerContext
  ): Promise<{
    isValid: boolean;
    valid: boolean;
    discountAmount: number;
    finalPrice: number;
    message: string;
    voucher?: {
      code: string;
      name: string;
      type: 'percentage' | 'fixed';
      discountValue: number;
      discountAmount: number;
    };
    errorMessage?: string;
    errorCode?: string;
  }> {
    const code = input.code.trim().toUpperCase();

    const voucher = await this.prisma.voucher.findUnique({
      where: { code },
    });

    if (!voucher) {
      return {
        isValid: false,
        valid: false,
        discountAmount: 0,
        finalPrice: input.subtotal,
        message: 'Kode voucher tidak ditemukan atau salah ketik.',
        errorCode: 'VOUCHER_NOT_FOUND',
        errorMessage: 'Kode voucher tidak ditemukan atau salah ketik.',
      };
    }

    if (!voucher.isActive) {
      return {
        isValid: false,
        valid: false,
        discountAmount: 0,
        finalPrice: input.subtotal,
        message: 'Voucher promosi ini sedang dinonaktifkan.',
        errorCode: 'VOUCHER_INACTIVE',
        errorMessage: 'Voucher promosi ini sedang dinonaktifkan.',
      };
    }

    const now = new Date();
    if (voucher.validFrom && now < voucher.validFrom) {
      return {
        isValid: false,
        valid: false,
        discountAmount: 0,
        finalPrice: input.subtotal,
        message: 'Voucher belum memasuki periode aktif.',
        errorCode: 'VOUCHER_NOT_YET_ACTIVE',
        errorMessage: 'Voucher belum memasuki periode aktif.',
      };
    }

    if (now > voucher.validUntil) {
      return {
        isValid: false,
        valid: false,
        discountAmount: 0,
        finalPrice: input.subtotal,
        message: 'Masa berlaku voucher telah berakhir.',
        errorCode: 'VOUCHER_EXPIRED',
        errorMessage: 'Masa berlaku voucher telah berakhir.',
      };
    }

    if (voucher.usedCount >= voucher.usageLimit) {
      return {
        isValid: false,
        valid: false,
        discountAmount: 0,
        finalPrice: input.subtotal,
        message: 'Kuota pemakaian voucher promo telah habis.',
        errorCode: 'VOUCHER_QUOTA_EXCEEDED',
        errorMessage: 'Kuota pemakaian voucher promo telah habis.',
      };
    }

    // Validasi isolasi booth & mitra penerbit (multi-tenant isolation)
    const scopeError = this.checkBoothEligibility(voucher, callerKiosk, input.kioskId);
    if (scopeError) {
      return {
        isValid: false,
        valid: false,
        discountAmount: 0,
        finalPrice: input.subtotal,
        message: scopeError.message,
        errorCode: scopeError.errorCode,
        errorMessage: scopeError.message,
      };
    }

    if (input.subtotal < voucher.minSpend) {
      const msg = `Minimum transaksi untuk voucher ini adalah Rp ${voucher.minSpend.toLocaleString('id-ID')}.`;
      return {
        isValid: false,
        valid: false,
        discountAmount: 0,
        finalPrice: input.subtotal,
        message: msg,
        errorCode: 'VOUCHER_MIN_NOT_MET',
        errorMessage: msg,
      };
    }

    // Kalkulasi diskon (selalu dibatasi maksimal sebesar subtotal)
    let discountAmount = 0;
    if (voucher.discountType === 'percentage') {
      const clampedPct = Math.max(0, Math.min(100, voucher.discountValue));
      discountAmount = Math.round((input.subtotal * clampedPct) / 100);
      if (voucher.maxDiscount && voucher.maxDiscount > 0) {
        discountAmount = Math.min(discountAmount, voucher.maxDiscount);
      }
      discountAmount = Math.min(input.subtotal, discountAmount);
    } else {
      discountAmount = Math.min(input.subtotal, voucher.discountValue);
    }

    const finalPrice = Math.max(0, input.subtotal - discountAmount);

    return {
      isValid: true,
      valid: true,
      discountAmount,
      finalPrice,
      message: `Voucher ${voucher.code} berhasil digunakan. Hemat Rp ${discountAmount.toLocaleString('id-ID')}!`,
      voucher: {
        code: voucher.code,
        name: voucher.code,
        type: voucher.discountType as 'percentage' | 'fixed',
        discountValue: voucher.discountValue,
        discountAmount,
      },
    };
  }

  /**
   * Mencatat penggunaan voucher dan memotong kuota secara atomic (row-locked conditional UPDATE) di PostgreSQL Supabase
   */
  async recordVoucherUsage(
    code: string,
    sessionId?: string,
    callerKiosk?: VoucherCallerContext
  ): Promise<{ success: boolean; usedCount: number; remainingQuota: number }> {
    const cleanCode = code.trim().toUpperCase();
    return this.prisma.$transaction(async (tx) => {
      const voucher = await tx.voucher.findUnique({
        where: { code: cleanCode },
      });

      if (!voucher) {
        throw new AppError(404, ErrorCode.NOT_FOUND, `Voucher '${cleanCode}' tidak ditemukan.`);
      }

      if (!voucher.isActive) {
        throw new AppError(400, ErrorCode.VALIDATION_ERROR, `Voucher '${cleanCode}' sedang dinonaktifkan.`);
      }

      const scopeError = this.checkBoothEligibility(voucher, callerKiosk);
      if (scopeError) {
        throw new AppError(403, ErrorCode.FORBIDDEN, scopeError.message);
      }

      const now = new Date();
      if (voucher.validFrom && now < voucher.validFrom) {
        throw new AppError(400, ErrorCode.VALIDATION_ERROR, `Voucher '${cleanCode}' belum memasuki periode aktif.`);
      }

      if (now > voucher.validUntil) {
        throw new AppError(400, ErrorCode.VALIDATION_ERROR, `Masa berlaku voucher '${cleanCode}' telah berakhir.`);
      }

      if (voucher.usedCount >= voucher.usageLimit) {
        throw new AppError(400, ErrorCode.VALIDATION_ERROR, `Kuota pemakaian voucher '${cleanCode}' telah habis.`);
      }

      // Atomic conditional increment: dijamin row-locked oleh PostgreSQL agar 2 request paralel tidak menembus usageLimit
      const claimed = await tx.voucher.updateMany({
        where: {
          id: voucher.id,
          isActive: true,
          usedCount: { lt: voucher.usageLimit },
          validFrom: { lte: now },
          validUntil: { gte: now },
        },
        data: {
          usedCount: { increment: 1 },
        },
      });

      if (claimed.count !== 1) {
        throw new AppError(
          409,
          ErrorCode.CONFLICT,
          `Kuota pemakaian voucher '${cleanCode}' sudah habis atau tidak lagi berlaku.`
        );
      }

      const refreshed = await tx.voucher.findUnique({
        where: { id: voucher.id },
        select: { usedCount: true, usageLimit: true },
      });
      const finalUsed = refreshed?.usedCount ?? voucher.usedCount + 1;
      const finalLimit = refreshed?.usageLimit ?? voucher.usageLimit;

      humanLogger.success('VOUCHER', `Voucher [${cleanCode}] terpakai untuk sesi ${sessionId || '-'} (${finalUsed}/${finalLimit})`);

      return {
        success: true,
        usedCount: finalUsed,
        remainingQuota: Math.max(0, finalLimit - finalUsed),
      };
    });
  }

  /**
   * Mengambil voucher milik partner tertentu
   */
  async getPartnerVouchers(partnerId: string): Promise<any[]> {
    const list = await this.prisma.voucher.findMany({
      where: { partnerId },
      orderBy: { createdAt: 'desc' },
      include: {
        kiosk: { select: { id: true, code: true, name: true } },
      },
    });

    return list.map((v) => ({
      id: v.id,
      code: v.code,
      name: v.name || v.code,
      type: v.discountType,
      discountValue: v.discountValue,
      maxDiscount: v.maxDiscount || undefined,
      minTransaction: v.minSpend,
      quota: v.usageLimit,
      usedCount: v.usedCount,
      validFrom: v.validFrom.toISOString(),
      validUntil: v.validUntil.toISOString(),
      isActive: v.isActive,
      kioskId: v.kioskId,
      kioskCode: v.kiosk?.code,
      kioskName: v.kiosk?.name,
      createdAt: v.createdAt.toISOString(),
    }));
  }

  /**
   * Parse tanggal voucher dengan presisi WIB (UTC+7):
   * - "YYYY-MM-DD" untuk validFrom -> 00:00:00.000+07:00
   * - "YYYY-MM-DD" untuk validUntil -> 23:59:59.999+07:00 (agar promo tidak mati 17 jam lebih awal di 07:00 WIB)
   */
  private parseVoucherDateWib(raw: string, boundary: 'start' | 'end'): Date {
    const trimmed = String(raw || '').trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      const iso = boundary === 'start' ? `${trimmed}T00:00:00.000+07:00` : `${trimmed}T23:59:59.999+07:00`;
      const d = new Date(iso);
      if (!Number.isNaN(d.getTime())) return d;
    }
    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) {
      throw new AppError(400, ErrorCode.VALIDATION_ERROR, `Format tanggal voucher '${raw}' tidak valid.`);
    }
    return parsed;
  }

  /**
   * Membuat voucher baru (admin atau partner)
   */
  async createVoucher(input: CreateVoucherInput): Promise<any> {
    if (input.kioskId && input.partnerId) {
      const ownedKiosk = await this.prisma.kiosk.findFirst({
        where: { id: input.kioskId, partnerId: input.partnerId },
        select: { id: true },
      });
      if (!ownedKiosk) {
        throw new AppError(403, ErrorCode.FORBIDDEN, 'Booth tujuan tidak ditemukan di akun mitra Anda.');
      }
    }

    const existing = await this.prisma.voucher.findUnique({
      where: { code: input.code },
    });

    if (existing) {
      throw new AppError(400, ErrorCode.VALIDATION_ERROR, `Voucher dengan kode '${input.code}' sudah terdaftar.`);
    }

    const validFromDate = input.validFrom ? this.parseVoucherDateWib(input.validFrom, 'start') : new Date();
    const validUntilDate = this.parseVoucherDateWib(input.validUntil, 'end');
    if (validUntilDate < validFromDate) {
      throw new AppError(
        400,
        ErrorCode.VALIDATION_ERROR,
        'Tanggal akhir berlaku voucher tidak boleh lebih awal dari tanggal mulai berlaku.'
      );
    }

    const created = await this.prisma.voucher.create({
      data: {
        code: input.code,
        name: input.name || input.code,
        discountType: input.discountType,
        discountValue: input.discountValue,
        minSpend: input.minSpend || 0,
        maxDiscount: input.maxDiscount || null,
        validFrom: validFromDate,
        validUntil: validUntilDate,
        usageLimit: input.usageLimit || 100,
        isActive: input.isActive ?? true,
        partnerId: input.partnerId || null,
        kioskId: input.kioskId || null,
      },
      include: {
        kiosk: { select: { id: true, code: true, name: true } },
      },
    });

    realtimeHub.broadcastVoucherSync('UPSERT', mapPrismaVoucherToSyncItem(created));

    return {
      id: created.id,
      code: created.code,
      name: created.name || created.code,
      type: created.discountType,
      discountValue: created.discountValue,
      maxDiscount: created.maxDiscount || undefined,
      minTransaction: created.minSpend,
      quota: created.usageLimit,
      usedCount: created.usedCount,
      validFrom: created.validFrom.toISOString(),
      validUntil: created.validUntil.toISOString(),
      isActive: created.isActive,
      partnerId: created.partnerId,
      kioskId: created.kioskId,
      kioskCode: created.kiosk?.code,
      kioskName: created.kiosk?.name,
      createdAt: created.createdAt.toISOString(),
    };
  }

  /**
   * Toggle status aktif voucher
   */
  async toggleVoucher(id: string, partnerId?: string): Promise<any> {
    const voucher = await this.prisma.voucher.findUnique({
      where: { id },
    });

    if (!voucher) {
      throw new AppError(404, ErrorCode.NOT_FOUND, 'Voucher tidak ditemukan.');
    }

    if (partnerId && voucher.partnerId !== partnerId) {
      throw new AppError(403, ErrorCode.FORBIDDEN, 'Anda tidak memiliki hak akses untuk voucher ini.');
    }

    const updated = await this.prisma.voucher.update({
      where: { id },
      data: { isActive: !voucher.isActive },
    });

    realtimeHub.broadcastVoucherSync(
      'UPSERT',
      mapPrismaVoucherToSyncItem({
        ...voucher,
        isActive: updated.isActive,
      })
    );

    return {
      id: updated.id,
      code: updated.code,
      name: updated.name || updated.code,
      isActive: updated.isActive,
    };
  }

  /**
   * Memperbarui voucher
   */
  async updateVoucher(id: string, input: UpdateVoucherInput, partnerId?: string): Promise<any> {
    const existing = await this.prisma.voucher.findUnique({
      where: { id },
    });

    if (!existing) {
      throw new AppError(404, ErrorCode.NOT_FOUND, 'Voucher tidak ditemukan.');
    }

    if (partnerId && existing.partnerId !== partnerId) {
      throw new AppError(403, ErrorCode.FORBIDDEN, 'Anda tidak memiliki hak akses untuk voucher ini.');
    }

    if (input.code && input.code !== existing.code) {
      const duplicate = await this.prisma.voucher.findUnique({
        where: { code: input.code },
      });
      if (duplicate) {
        throw new AppError(400, ErrorCode.VALIDATION_ERROR, `Voucher dengan kode '${input.code}' sudah terdaftar.`);
      }
    }

    if (partnerId && input.kioskId) {
      const ownedKiosk = await this.prisma.kiosk.findFirst({
        where: { id: input.kioskId, partnerId },
      });
      if (!ownedKiosk) {
        throw new AppError(403, ErrorCode.FORBIDDEN, 'Booth target tidak terdaftar di akun mitra Anda.');
      }
    }

    const effectiveType = input.discountType ?? existing.discountType;
    const effectiveValue = input.discountValue ?? existing.discountValue;
    if (effectiveType === 'percentage' && effectiveValue > 100) {
      throw new AppError(400, ErrorCode.VALIDATION_ERROR, 'Diskon persentase tidak boleh melebihi 100%.');
    }

    const nextValidFrom = input.validFrom
      ? this.parseVoucherDateWib(input.validFrom, 'start')
      : existing.validFrom;
    const nextValidUntil = input.validUntil
      ? this.parseVoucherDateWib(input.validUntil, 'end')
      : existing.validUntil;
    if (nextValidUntil < nextValidFrom) {
      throw new AppError(
        400,
        ErrorCode.VALIDATION_ERROR,
        'Tanggal akhir berlaku voucher tidak boleh lebih awal dari tanggal mulai berlaku.'
      );
    }

    const data: any = {};
    if (input.code) data.code = input.code;
    if (input.name !== undefined) data.name = input.name || input.code || existing.code;
    if (input.discountType) data.discountType = input.discountType;
    if (input.discountValue !== undefined) data.discountValue = input.discountValue;
    if (input.minSpend !== undefined) data.minSpend = input.minSpend;
    if (input.maxDiscount !== undefined) data.maxDiscount = input.maxDiscount;
    if (input.validFrom) data.validFrom = nextValidFrom;
    if (input.validUntil) data.validUntil = nextValidUntil;
    if (input.usageLimit !== undefined) data.usageLimit = input.usageLimit;
    if (input.isActive !== undefined) data.isActive = input.isActive;
    if (input.kioskId !== undefined) data.kioskId = input.kioskId;

    const updated = await this.prisma.voucher.update({
      where: { id },
      data,
      include: {
        kiosk: { select: { id: true, code: true, name: true } },
      },
    });

    const scopeChanged =
      (existing.kioskId ?? null) !== (updated.kioskId ?? null) ||
      (existing.partnerId ?? null) !== (updated.partnerId ?? null);
    if (scopeChanged) {
      realtimeHub.broadcastVoucherSync('DELETE', mapPrismaVoucherToSyncItem(existing));
    }
    realtimeHub.broadcastVoucherSync('UPSERT', mapPrismaVoucherToSyncItem(updated));

    return {
      id: updated.id,
      code: updated.code,
      name: updated.name || updated.code,
      type: updated.discountType,
      discountValue: updated.discountValue,
      maxDiscount: updated.maxDiscount || undefined,
      minTransaction: updated.minSpend,
      quota: updated.usageLimit,
      usedCount: updated.usedCount,
      validFrom: updated.validFrom.toISOString(),
      validUntil: updated.validUntil.toISOString(),
      isActive: updated.isActive,
      partnerId: updated.partnerId,
      kioskId: updated.kioskId,
      kioskCode: updated.kiosk?.code,
      kioskName: updated.kiosk?.name,
      createdAt: updated.createdAt.toISOString(),
    };
  }

  /**
   * Menghapus voucher
   */
  async deleteVoucher(id: string, partnerId?: string): Promise<{ success: boolean; message: string }> {
    const voucher = await this.prisma.voucher.findUnique({
      where: { id },
    });

    if (!voucher) {
      throw new AppError(404, ErrorCode.NOT_FOUND, 'Voucher tidak ditemukan.');
    }

    if (partnerId && voucher.partnerId !== partnerId) {
      throw new AppError(403, ErrorCode.FORBIDDEN, 'Anda tidak memiliki hak akses untuk voucher ini.');
    }

    await this.prisma.voucher.delete({
      where: { id },
    });

    realtimeHub.broadcastVoucherSync('DELETE', mapPrismaVoucherToSyncItem(voucher));

    return { success: true, message: 'Voucher berhasil dihapus.' };
  }
}

