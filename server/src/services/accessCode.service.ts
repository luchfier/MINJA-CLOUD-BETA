// server/src/services/accessCode.service.ts
// Layanan Kode Akses Tunai Sesi & Otentikasi Pembayaran Booth Kiosk
// Sesuai PRD_VOUCHER_AND_ACCESS_CODE.md v2.1

import crypto from 'node:crypto';
import { PrismaClient, AccessCodeStatus } from '@prisma/client';
import { humanLogger } from '../utils/humanLogger.js';
import { AppError, ErrorCode } from '../types/common.types.js';
import { TransactionEngineService } from './transactionEngine.service.js';
import { realtimeHub } from './realtimeHub.service.js';

export interface CreateAccessCodeDTO {
  packageId?: string | null;
  amount?: number;
  type?: string;
  extraPrints?: number;
  customerNote?: string | null;
  cashierName?: string;
  expiresInHours?: number;
  kioskId?: string | null;
  operatorId?: string | null;
  partnerId?: string | null;
}

export class AccessCodeService {
  constructor(private prisma: PrismaClient) {}

  /**
   * Menghasilkan string kode akses unik yang mudah dibaca (tanpa karakter ambigu O/0, I/1)
   * Contoh: PASS-4921, PASS-8A7C
   */
  private generateRandomCode(): string {
    const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
    let suffix = '';
    for (let i = 0; i < 4; i++) {
      suffix += chars.charAt(crypto.randomInt(0, chars.length));
    }
    return `PASS-${suffix}`;
  }

  /**
   * Membuat Kode Akses Tunai baru dari Owner Portal
   */
  async createAccessCode(dto: CreateAccessCodeDTO) {
    let finalAmount = dto.amount || 0;
    let packageName = dto.type === 'EXTRA_PRINT' ? `Cetak Tambahan (${dto.extraPrints || 1} Lembar)` : 'Custom Nominal';

    // Jika packageId diberikan, gunakan harga resmi dari database (Server-Side Price Authority + Isolasi Mitra)
    if (dto.packageId) {
      const pkg = await this.prisma.package.findUnique({
        where: { id: dto.packageId },
      });
      if (!pkg) {
        throw new AppError(404, ErrorCode.NOT_FOUND, 'Paket foto tidak ditemukan.');
      }
      if (!pkg.isActive) {
        throw new AppError(400, ErrorCode.VALIDATION_ERROR, 'Paket foto sedang tidak aktif.');
      }
      if (dto.partnerId && pkg.partnerId && pkg.partnerId !== dto.partnerId) {
        throw new AppError(403, ErrorCode.FORBIDDEN, 'Paket foto bukan milik mitra Anda.');
      }
      finalAmount = pkg.price;
      packageName = pkg.name;
    }

    // Generate kode unik dengan retry jika tabrakan (collision)
    let code = this.generateRandomCode();
    let attempts = 0;
    while (attempts < 10) {
      const existing = await this.prisma.accessCode.findUnique({ where: { code } });
      if (!existing) break;
      code = this.generateRandomCode();
      attempts++;
    }

    const hours = dto.expiresInHours && dto.expiresInHours > 0 ? dto.expiresInHours : 24;
    const expiresAt = new Date(Date.now() + hours * 3600 * 1000);

    const accessCode = await this.prisma.accessCode.create({
      data: {
        code,
        packageId: dto.packageId || null,
        kioskId: dto.kioskId || null,
        operatorId: dto.operatorId || null,
        partnerId: dto.partnerId || null,
        amount: finalAmount,
        type: dto.type || 'SESSION',
        extraPrints: dto.extraPrints || 0,
        status: AccessCodeStatus.ACTIVE,
        customerNote: dto.customerNote || null,
        cashierName: dto.cashierName || 'Owner Remote',
        expiresAt,
      } as any,
      include: {
        package: true,
      },
    });

    humanLogger.cash(
      `Kode akses tunai dibuat: ${code} - Paket "${packageName}" (Rp ${finalAmount.toLocaleString('id-ID')})`
    );

    return accessCode;
  }

  /**
   * Menukarkan kode akses di Kiosk Pelanggan (Atomic Redemption)
   * Menegakkan isolasi Kiosk & Partner agar kode tidak bisa dibobol antar-booth
   */
  async redeemAccessCode(
    sessionId: string,
    rawCode: string,
    callerKiosk?: { id?: string; code?: string; name?: string; partnerId?: string | null }
  ) {
    const code = rawCode.trim().toUpperCase();

    return this.prisma.$transaction(async (tx) => {
      // 1. Validasi Kode Akses
      const accessCode = await tx.accessCode.findUnique({
        where: { code },
        include: { package: true, kiosk: true, partner: true },
      });

      if (!accessCode) {
        throw new AppError(404, ErrorCode.NOT_FOUND, 'Kode akses tidak valid atau tidak terdaftar');
      }

      if (accessCode.status === AccessCodeStatus.USED) {
        throw new AppError(400, ErrorCode.VALIDATION_ERROR, 'Kode akses ini sudah pernah digunakan sebelumnya');
      }

      if (accessCode.status === AccessCodeStatus.REVOKED) {
        throw new AppError(400, ErrorCode.VALIDATION_ERROR, 'Kode akses ini telah dibatalkan oleh kasir');
      }

      const now = new Date();
      if (accessCode.expiresAt <= now || accessCode.status === AccessCodeStatus.EXPIRED) {
        if (accessCode.status !== AccessCodeStatus.EXPIRED) {
          // Jalankan di luar transaksi yang akan rollback agar status EXPIRED benar-benar tersimpan
          void this.prisma.accessCode
            .updateMany({
              where: { id: accessCode.id, status: AccessCodeStatus.ACTIVE },
              data: { status: AccessCodeStatus.EXPIRED },
            })
            .catch(() => {});
        }
        throw new AppError(400, ErrorCode.VALIDATION_ERROR, 'Kode akses ini telah kedaluwarsa');
      }

      if (accessCode.type === 'EXTRA_PRINT') {
        throw new AppError(
          400,
          ErrorCode.VALIDATION_ERROR,
          `Kode ${code} adalah tiket Cetak Tambahan (${accessCode.extraPrints || 1} lembar), bukan untuk sesi foto baru. Gunakan kode ini pada layar Tambah Cetak.`
        );
      }

      // ==============================================================
      // 2. ISOLASI MULTI-KIOSK & MULTI-TENANT (CROSS-BOOTH LOCKOUT)
      // ==============================================================
      // A. Jika kode akses diterbitkan khusus untuk Kiosk fisik tertentu
      if (accessCode.kioskId) {
        if (!callerKiosk?.id || callerKiosk.id !== accessCode.kioskId) {
          const targetKioskName = accessCode.kiosk?.name || accessCode.kiosk?.code || 'booth lain';
          throw new AppError(
            403,
            ErrorCode.FORBIDDEN,
            `Kode akses ini hanya berlaku untuk ${targetKioskName} dan tidak dapat digunakan pada unit booth ini.`
          );
        }
      }

      // B. Jika kode akses diterbitkan untuk Mitra/Partner tertentu
      if (accessCode.partnerId) {
        if (!callerKiosk?.partnerId || callerKiosk.partnerId !== accessCode.partnerId) {
          const targetPartnerName = accessCode.partner?.name || 'mitra tertentu';
          throw new AppError(
            403,
            ErrorCode.FORBIDDEN,
            `Kode akses ini diterbitkan khusus gerai [${targetPartnerName}] dan tidak berlaku di booth ini.`
          );
        }
      }

      // 3. Validasi Sesi Kiosk
      const session = await tx.session.findUnique({
        where: { id: sessionId },
        include: { package: true },
      });

      if (!session) {
        throw new AppError(404, ErrorCode.NOT_FOUND, 'Sesi foto tidak ditemukan');
      }

      if (callerKiosk?.id && session.kioskId && session.kioskId !== callerKiosk.id) {
        throw new AppError(403, ErrorCode.FORBIDDEN, 'Akses ditolak: sesi foto ini dimiliki oleh unit booth lain.');
      }

      if (session.state !== 'AWAITING_PAYMENT') {
        throw new AppError(
          400,
          ErrorCode.VALIDATION_ERROR,
          `Sesi foto ini tidak sedang menunggu pembayaran (status saat ini: ${session.state}).`
        );
      }

      // Update paket sesi & seluruh kuotanya secara konsisten jika kode akses terikat ke paket tertentu
      let finalPackageId = session.packageId;
      const packageChanged = Boolean(accessCode.packageId && accessCode.packageId !== session.packageId);
      if (packageChanged) {
        finalPackageId = accessCode.packageId;
      }
      const pkg = accessCode.package;
      const packageSyncFields: Record<string, unknown> =
        packageChanged && pkg
          ? {
              ...(pkg.name ? { packageName: pkg.name } : {}),
              ...(typeof pkg.maxShots === 'number' ? { maxShots: pkg.maxShots } : {}),
              ...(typeof pkg.maxSelections === 'number' ? { maxSelections: pkg.maxSelections } : {}),
              ...(typeof pkg.defaultPrints === 'number' ? { totalPrints: pkg.defaultPrints } : {}),
              ...(typeof pkg.durationSeconds === 'number' ? { durationSeconds: pkg.durationSeconds } : {}),
            }
          : {};

      // 3. Ubah status kode akses menjadi USED secara ATOMIC (cegah 2 request paralel menebus 1 PASS)
      const claimed = await tx.accessCode.updateMany({
        where: {
          id: accessCode.id,
          status: AccessCodeStatus.ACTIVE,
          expiresAt: { gt: now },
        },
        data: {
          status: AccessCodeStatus.USED,
          usedAt: now,
          usedSessionId: sessionId,
        },
      });

      if (claimed.count !== 1) {
        throw new AppError(
          409,
          ErrorCode.CONFLICT,
          'Kode akses ini sudah digunakan, dibatalkan, atau kedaluwarsa.'
        );
      }

      // 4. Catat transaksi pembayaran tunai yang lunas
      const orderId = `CASH-CODE-${Date.now().toString().slice(-6)}-${crypto.randomInt(1000, 10000)}`;
      await tx.payment.create({
        data: {
          sessionId,
          orderId,
          grossAmount: accessCode.amount,
          paymentType: 'cash_access_code',
          transactionStatus: 'settlement',
          isVerified: true,
          expiryTime: new Date(Date.now() + 300000),
          settlementTime: now,
        },
      });

      // 5. Update status Sesi Kiosk menjadi PAYMENT_CONFIRMED & LUNAS (selaraskan kuota paket PASS)
      const resolvedBasePrice =
        packageChanged && pkg && typeof pkg.price === 'number' && pkg.price > 0
          ? pkg.price
          : session.basePrice > 0
            ? session.basePrice
            : accessCode.amount;

      const updatedSession = await tx.session.update({
        where: { id: sessionId },
        data: {
          packageId: finalPackageId,
          ...packageSyncFields,
          state: 'PAYMENT_CONFIRMED',
          basePrice: resolvedBasePrice,
          totalPrice: accessCode.amount,
        },
        include: {
          package: true,
        },
      });

      // 6. Catat audit log
      await tx.auditLog.create({
        data: {
          action: 'ACCESS_CODE_REDEEMED',
          details: {
            code,
            orderId,
            sessionId,
            amount: accessCode.amount,
            cashierName: accessCode.cashierName || undefined,
            note: accessCode.customerNote || undefined,
            packageName: accessCode.package?.name || updatedSession.package?.name || (updatedSession as any).packageName || 'Sesi Kode Akses',
          },
        },
      });

      humanLogger.payment(
        `Kode akses ${code} BERHASIL ditebus di booth! Sesi ${session.id} lunas (Rp ${accessCode.amount.toLocaleString('id-ID')})`
      );

      TransactionEngineService.invalidateCache();

      const eventKioskId = callerKiosk?.id || accessCode.kioskId || updatedSession.kioskId;
      if (eventKioskId) {
        realtimeHub.broadcastSessionEvent({
          event: 'PAYMENT_SETTLED',
          kioskId: eventKioskId,
          partnerId: callerKiosk?.partnerId ?? accessCode.partnerId ?? accessCode.kiosk?.partnerId ?? null,
          sessionId,
          amount: accessCode.amount,
        });
      }

      return {
        success: true,
        session: updatedSession,
        accessCode,
        paymentOrderId: orderId,
      };
    });
  }

  /**
   * Menukarkan kode akses CETAK TAMBAHAN (EXTRA_PRINT) di Kiosk Pelanggan
   * Menegakkan isolasi Kiosk & Partner agar kode tidak bisa dibobol antar-booth
   */
  async redeemExtraPrintAccessCode(
    sessionId: string,
    rawCode: string,
    requiredPrints?: number,
    callerKiosk?: { id?: string; code?: string; name?: string; partnerId?: string | null },
    fallbackPackageId?: string
  ) {
    const code = rawCode.trim().toUpperCase();

    return this.prisma.$transaction(async (tx) => {
      // 1. Validasi Kode Akses
      const accessCode = await tx.accessCode.findUnique({
        where: { code },
        include: { package: true, kiosk: true, partner: true },
      });

      if (!accessCode) {
        throw new AppError(404, ErrorCode.NOT_FOUND, 'Kode tiket tidak valid atau tidak terdaftar');
      }

      if (accessCode.status === AccessCodeStatus.USED) {
        throw new AppError(400, ErrorCode.VALIDATION_ERROR, 'Kode tiket ini sudah pernah digunakan sebelumnya');
      }

      if (accessCode.status === AccessCodeStatus.REVOKED) {
        throw new AppError(400, ErrorCode.VALIDATION_ERROR, 'Kode tiket ini telah dibatalkan oleh kasir');
      }

      const now = new Date();
      if (accessCode.expiresAt <= now || accessCode.status === AccessCodeStatus.EXPIRED) {
        if (accessCode.status !== AccessCodeStatus.EXPIRED) {
          void this.prisma.accessCode
            .updateMany({
              where: { id: accessCode.id, status: AccessCodeStatus.ACTIVE },
              data: { status: AccessCodeStatus.EXPIRED },
            })
            .catch(() => {});
        }
        throw new AppError(400, ErrorCode.VALIDATION_ERROR, 'Kode tiket ini telah kedaluwarsa');
      }

      if (accessCode.type === 'SESSION') {
        throw new AppError(
          400,
          ErrorCode.VALIDATION_ERROR,
          `Kode ${code} adalah tiket Sesi Foto Baru, bukan untuk cetak tambahan.`
        );
      }

      // ==============================================================
      // 2. ISOLASI MULTI-KIOSK & MULTI-TENANT (CROSS-BOOTH LOCKOUT)
      // ==============================================================
      if (accessCode.kioskId) {
        if (!callerKiosk?.id || callerKiosk.id !== accessCode.kioskId) {
          const targetKioskName = accessCode.kiosk?.name || accessCode.kiosk?.code || 'booth lain';
          throw new AppError(
            403,
            ErrorCode.FORBIDDEN,
            `Kode tiket cetak ini hanya berlaku untuk ${targetKioskName} dan tidak dapat digunakan pada unit booth ini.`
          );
        }
      }

      if (accessCode.partnerId) {
        if (!callerKiosk?.partnerId || callerKiosk.partnerId !== accessCode.partnerId) {
          const targetPartnerName = accessCode.partner?.name || 'mitra tertentu';
          throw new AppError(
            403,
            ErrorCode.FORBIDDEN,
            `Kode tiket cetak ini diterbitkan khusus gerai [${targetPartnerName}] dan tidak berlaku di booth ini.`
          );
        }
      }

      const grantedPrints = accessCode.extraPrints > 0 ? accessCode.extraPrints : 1;
      if (requiredPrints && grantedPrints < requiredPrints) {
        throw new AppError(
          400,
          ErrorCode.VALIDATION_ERROR,
          `Kode ${code} hanya mencakup ${grantedPrints} lembar cetak tambahan, sedangkan Anda memilih ${requiredPrints} lembar.`
        );
      }

      // 2. Validasi / Auto-register Sesi Kiosk (mendukung Lazy Cloud Sync saat sesi QRIS/Cash belum sempat dibuat di Cloud)
      let session = await tx.session.findUnique({
        where: { id: sessionId },
        include: { package: true },
      });

      if (session && callerKiosk?.id && session.kioskId && session.kioskId !== callerKiosk.id) {
        throw new AppError(403, ErrorCode.FORBIDDEN, 'Akses ditolak: sesi foto ini dimiliki oleh unit booth lain.');
      }

      if (!session) {
        let pkg = fallbackPackageId && tx.package?.findUnique
          ? await tx.package.findUnique({ where: { id: fallbackPackageId } }).catch(() => null)
          : null;
        if (!pkg && accessCode.packageId && tx.package?.findUnique) {
          pkg = await tx.package.findUnique({ where: { id: accessCode.packageId } }).catch(() => null);
        }

        session = await tx.session.create({
          data: {
            id: sessionId,
            packageId: pkg?.id ?? null,
            packageName: pkg?.name || 'Sesi Cetak Tambahan',
            kioskId: callerKiosk?.id || accessCode.kioskId || null,
            state: 'PAYMENT_CONFIRMED',
            basePrice: pkg?.price ?? 0,
            additionalPrints: 0,
            additionalPrintCost: 0,
            totalPrice: pkg?.price ?? 0,
            maxShots: pkg?.maxShots ?? 6,
            maxSelections: pkg?.maxSelections ?? 3,
            totalPrints: pkg?.defaultPrints ?? 1,
            durationSeconds: pkg?.durationSeconds ?? 180,
            expiresAt: new Date(Date.now() + 48 * 3600 * 1000),
          },
          include: { package: true },
        });
      }

      // Jangan mengikat kolom unique 1:1 `usedSessionId` pada tiket EXTRA_PRINT agar:
      // 1) Dua penebusan cetak tambahan paralel pada sesi yang sama tidak memicu error P2002,
      // 2) Sesi QRIS yang menebus extra print tidak salah diklasifikasikan sebagai sesi CASH_PASS.
      // Tautan sesi tetap tercatat penuh pada tabel Payment.sessionId & AuditLog.details.sessionId.
      const claimedExtra = await tx.accessCode.updateMany({
        where: {
          id: accessCode.id,
          status: AccessCodeStatus.ACTIVE,
          expiresAt: { gt: now },
        },
        data: {
          status: AccessCodeStatus.USED,
          usedAt: now,
          usedSessionId: null,
        },
      });

      if (claimedExtra.count !== 1) {
        throw new AppError(
          409,
          ErrorCode.CONFLICT,
          'Kode tiket cetak ini sudah digunakan, dibatalkan, atau kedaluwarsa.'
        );
      }

      // 4. Catat transaksi pembayaran cetak ekstra tunai yang lunas
      const orderId = `CASH-EXT-${Date.now().toString().slice(-6)}-${crypto.randomInt(1000, 10000)}`;
      await tx.payment.create({
        data: {
          sessionId,
          orderId,
          grossAmount: accessCode.amount,
          paymentType: 'cash_access_code',
          transactionStatus: 'settlement',
          isVerified: true,
          expiryTime: new Date(Date.now() + 300000),
          settlementTime: now,
        },
      });

      // 5. Update kuota & biaya lembar cetak tambahan sesi secara ATOMIC ({ increment } — anti lost-update)
      const updatedSession = await tx.session.update({
        where: { id: sessionId },
        data: {
          additionalPrints: { increment: grantedPrints },
          additionalPrintCost: { increment: accessCode.amount },
          totalPrice: { increment: accessCode.amount },
        },
        include: {
          package: true,
        },
      });

      // 6. Catat audit log
      await tx.auditLog.create({
        data: {
          action: 'EXTRA_PRINT_CODE_REDEEMED',
          details: {
            code,
            orderId,
            sessionId,
            amount: accessCode.amount,
            grantedPrints,
            cashierName: accessCode.cashierName || undefined,
            note: accessCode.customerNote || undefined,
          },
        },
      });

      humanLogger.payment(
        `Tiket Cetak Tambahan ${code} (+${grantedPrints} lembar) BERHASIL ditebus di booth! Sesi ${session.id}`
      );

      TransactionEngineService.invalidateCache();

      const eventKioskId = callerKiosk?.id || accessCode.kioskId || updatedSession.kioskId;
      if (eventKioskId) {
        realtimeHub.broadcastSessionEvent({
          event: 'PAYMENT_SETTLED',
          kioskId: eventKioskId,
          partnerId: callerKiosk?.partnerId ?? accessCode.partnerId ?? accessCode.kiosk?.partnerId ?? null,
          sessionId,
          amount: accessCode.amount,
        });
      }

      return {
        success: true,
        session: updatedSession,
        accessCode,
        extraPrints: grantedPrints,
        paymentOrderId: orderId,
      };
    });
  }
}

