// server/src/services/partner/partnerPasses.service.ts
// Domain Service: Siklus Hidup Kode PASS (AccessCode) Mitra — Penerbitan, Daftar,
// Validasi Kepemilikan, Hapus Atomik, Revoke Atomik, dan Perpanjangan Masa Aktif

import type { PrismaClient } from '@prisma/client';
import { AppError, ErrorCode } from '../../types/common.types.js';
import { humanLogger } from '../../utils/humanLogger.js';
import { AccessCodeService } from '../accessCode.service.js';
import { logAuditEvent } from '../audit.service.js';
import type { CreatePartnerPassInput } from './partnerShared.js';

export class PartnerPassesService {
  constructor(private prisma: PrismaClient) {}

  /**
   * Partner: Menerbitkan Kode PASS tunai baru langsung dari Portal Mitra
   */
  async createPartnerPass(partnerId: string, input: CreatePartnerPassInput) {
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
}
