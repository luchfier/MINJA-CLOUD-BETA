// src/services/session.service.ts
// Service manajemen Sesi Pelanggan (Sessions)
// Sesuai ARCHITECTURE.md §6.3 & API_CONTRACT.md §3.5

import type { PrismaClient, SessionState } from '@prisma/client';
import { AppError, ErrorCode } from '../types/common.types.js';
import { formatSessionCode } from '../utils/session.util.js';
import { humanLogger } from '../utils/humanLogger.js';
import { TransactionEngineService } from './transactionEngine.service.js';
import { SettingsService } from './settings.service.js';
import { extractPaperEpoch } from '../utils/kioskConfig.util.js';
import { realtimeHub } from './realtimeHub.service.js';
import type {
  CreateSessionInput,
  CompleteSessionInput,
} from '../schemas/session.schema.js';

export interface SessionDto {
  id: string;
  sessionCode: string;
  packageId: string | null;
  packageName: string;
  state: SessionState;
  basePrice: number;
  additionalPrints: number;
  additionalPrintCost: number;
  totalPrice: number;
  maxShots: number;
  maxSelections: number;
  totalPrints: number;
  durationSeconds: number;
  shotsTaken: number;
  photosSelected: number;
  photosPrinted: number;
  createdAt: string;
  expiresAt: string;
  payment?: {
    orderId: string;
    grossAmount: number;
    transactionStatus: string;
    qrString?: string | null;
  } | null;
}

import { getSessionNameEngine, SessionNameEngine } from './sessionNameEngine.service.js';

export class SessionService {
  private sessionNameEngine: SessionNameEngine;

  constructor(
    private prisma: PrismaClient,
    sessionNameEngine?: SessionNameEngine
  ) {
    this.sessionNameEngine = sessionNameEngine || getSessionNameEngine(prisma);
  }

  private mapToDto(session: any): SessionDto {
    return {
      id: session.id,
      sessionCode: formatSessionCode(session.id),
      packageId: session.packageId || null,
      packageName: session.package?.name || session.packageName || 'Sesi Foto Booth',
      state: session.state,
      basePrice: session.basePrice,
      additionalPrints: session.additionalPrints,
      additionalPrintCost: session.additionalPrintCost,
      totalPrice: session.totalPrice,
      maxShots: session.maxShots,
      maxSelections: session.maxSelections,
      totalPrints: session.totalPrints,
      durationSeconds: session.durationSeconds,
      shotsTaken: session.shotsTaken,
      photosSelected: session.photosSelected,
      photosPrinted: session.photosPrinted,
      createdAt: session.createdAt.toISOString(),
      expiresAt: session.expiresAt.toISOString(),
      payment: Array.isArray(session.payments) && session.payments.length > 0
        ? {
            orderId: session.payments[session.payments.length - 1].orderId,
            grossAmount: session.payments[session.payments.length - 1].grossAmount,
            transactionStatus: session.payments[session.payments.length - 1].transactionStatus,
            qrString: session.payments[session.payments.length - 1].qrString,
          }
        : session.payment
        ? {
            orderId: session.payment.orderId,
            grossAmount: session.payment.grossAmount,
            transactionStatus: session.payment.transactionStatus,
            qrString: session.payment.qrString,
          }
        : null,
    };
  }

  /**
   * Registrasi sesi baru untuk sinkronisasi kode akses PASS / Cloud sync
   */
  async createSession(input: CreateSessionInput, callerKioskId?: string): Promise<SessionDto> {
    const pkg = input.packageId
      ? await this.prisma.package.findUnique({ where: { id: input.packageId } }).catch(() => null)
      : null;

    if (pkg && !pkg.isActive) {
      throw new AppError(400, ErrorCode.PACKAGE_INACTIVE, 'Paket foto sedang tidak aktif');
    }

    const additionalPrints = input.additionalPrints || 0;
    const additionalPrintCost = pkg ? additionalPrints * pkg.additionalPrintPrice : 0;
    const totalPrice = (pkg?.price ?? 0) + additionalPrintCost;
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000); // 15 menit
    const resolvedPackageName = input.packageName?.trim() || pkg?.name || 'Sesi Foto Booth';

    // Gunakan ID sesi dari Kiosk jika dikirim (Local-First), atau hasilkan via SessionNameEngine
    let sessionId = input.id ? input.id.trim().replace(/[^a-zA-Z0-9_-]/g, '_') : '';
    if (sessionId) {
      const existingSession = await this.prisma.session.findUnique({
        where: { id: sessionId },
        include: {
          package: true,
          payments: true,
        },
      });
      if (existingSession) {
        if (callerKioskId && existingSession.kioskId && existingSession.kioskId !== callerKioskId) {
          throw new AppError(403, ErrorCode.FORBIDDEN, 'Akses ditolak: sesi ini dimiliki oleh unit booth lain.');
        }
        return this.mapToDto(existingSession);
      }
    } else {
      sessionId = await this.sessionNameEngine.generateNextSessionId({ prefix: 'MJA' });
    }

    // Isolasi multi-tenant murni: hanya kaitkan ke Kiosk pengirim (jangan tebak dari env/kiosk acak)
    const matchedKioskId: string | null = callerKioskId || null;

    const session = await this.prisma.session.create({
      data: {
        id: sessionId,
        packageId: pkg?.id ?? null,
        packageName: resolvedPackageName,
        kioskId: matchedKioskId,
        state: 'AWAITING_PAYMENT',
        basePrice: pkg?.price ?? 0,
        additionalPrints,
        additionalPrintCost,
        totalPrice,
        maxShots: pkg?.maxShots ?? 6,
        maxSelections: pkg?.maxSelections ?? 3,
        totalPrints: (pkg?.defaultPrints ?? 1) + additionalPrints,
        durationSeconds: pkg?.durationSeconds ?? 180,
        expiresAt,
      },
      include: {
        package: true,
        payments: true,
      },
    });

    humanLogger.session(`Sesi baru dimulai: ${formatSessionCode(session.id)} - Paket "${resolvedPackageName}" (Rp ${totalPrice.toLocaleString('id-ID')})`);

    return this.mapToDto(session);
  }

  private isExtraPrintOrderId(orderId: string): boolean {
    const upper = String(orderId || '').toUpperCase();
    return upper.includes('-EXT-') || upper.includes('-EXTPASS-');
  }

  /**
   * Menyelesaikan sesi foto (mendukung Lazy Cloud Sync jika sesi belum terdaftar di Supabase)
   */
  async completeSession(id: string, input: CompleteSessionInput, callerKioskId?: string): Promise<SessionDto> {
    let existing = await this.prisma.session.findUnique({
      where: { id },
      include: { payments: true },
    });

    if (existing && callerKioskId && existing.kioskId && existing.kioskId !== callerKioskId) {
      throw new AppError(403, ErrorCode.FORBIDDEN, 'Akses ditolak: sesi ini dimiliki oleh unit booth lain.');
    }

    const wasAlreadyCompleted = existing?.state === 'COMPLETED';

    const existingPayments: any[] = Array.isArray((existing as any)?.payments) ? (existing as any).payments : [];
    const existingSettledPayments = existingPayments.filter((p) => p.transactionStatus === 'settlement');
    const hasCloudSessionPass = existingSettledPayments.some(
      (p) => p.paymentType === 'cash_access_code' && !this.isExtraPrintOrderId(p.orderId)
    );
    // Pool 1-to-1 untuk payment cetak ekstra Cloud (CASH-EXT-) agar 1 duplikat tidak menelan extra-print offline lainnya
    const unmatchedCloudExtraPool = existingSettledPayments
      .filter((p) => p.paymentType === 'cash_access_code' && this.isExtraPrintOrderId(p.orderId))
      .map((p) => ({ orderId: String(p.orderId), grossAmount: Math.max(0, Number(p.grossAmount) || 0) }));

    // Filter duplikasi transaksi ACCESS_CODE dari client bila Cloud sebelumnya sudah mencatat CASH-CODE- / CASH-EXT-
    const incomingPayments = Array.isArray(input.settledPayments)
      ? input.settledPayments.filter((sp) => {
          if (!sp?.orderId) return false;
          const oid = String(sp.orderId);
          const method = String(sp.paymentMethod || '').toUpperCase();
          if (method === 'ACCESS_CODE') {
            if (this.isExtraPrintOrderId(oid)) {
              if (existingSettledPayments.some((ep) => ep.orderId === oid)) {
                return true;
              }
              // Cocokkan 1-to-1 terhadap pool CASH-EXT- berdasarkan nominal untuk ORDER-EXTPASS-* dari client
              if (oid.toUpperCase().startsWith('ORDER-EXTPASS-')) {
                const amt = Math.max(0, Number(sp.grossAmount) || 0);
                const poolIdx = unmatchedCloudExtraPool.findIndex((cp) => cp.grossAmount === amt);
                if (poolIdx >= 0) {
                  unmatchedCloudExtraPool.splice(poolIdx, 1);
                  return false;
                }
              }
              return true;
            }
            if (!this.isExtraPrintOrderId(oid) && hasCloudSessionPass && oid.startsWith('ORDER-PASS-')) {
              return false;
            }
          }
          return true;
        })
      : [];

    const existingOrderIds = new Set(existingSettledPayments.map((ep) => String(ep.orderId)));
    const parseSafeTxDate = (raw?: string): Date => {
      if (!raw) return new Date();
      const d = new Date(raw);
      if (isNaN(d.getTime())) return new Date();
      const maxAllowed = Date.now() + 5 * 60 * 1000;
      return d.getTime() > maxAllowed ? new Date() : d;
    };

    // Gabungkan payment Cloud yang sudah settled + incoming settledPayments agar totalPrice, basePrice, & extraPrints tetap utuh
    let syncedTotalPrice: number | undefined;
    let syncedBasePrice: number | undefined;
    let syncedAdditionalPrints: number | undefined;
    let syncedAdditionalPrintCost: number | undefined;
    let earliestSettledAt: Date | undefined;

    if (incomingPayments.length > 0) {
      const incomingOrderIds = new Set(incomingPayments.map((sp) => sp.orderId));
      let totalPaid = 0;
      let extraPrints = 0;
      let extraCost = 0;

      for (const ep of existingSettledPayments) {
        if (incomingOrderIds.has(ep.orderId)) continue;
        const amt = Math.max(0, Number(ep.grossAmount) || 0);
        totalPaid += amt;
        if (this.isExtraPrintOrderId(ep.orderId)) {
          extraCost += amt;
        }
      }

      for (const sp of incomingPayments) {
        const amt = Math.max(0, Number(sp.grossAmount) || 0);
        totalPaid += amt;
        const isAlreadySettled = existingOrderIds.has(sp.orderId);

        if (sp.settlementTime) {
          const dt = parseSafeTxDate(sp.settlementTime);
          if (!earliestSettledAt || dt.getTime() < earliestSettledAt.getTime()) {
            earliestSettledAt = dt;
          }
        }

        if (this.isExtraPrintOrderId(sp.orderId)) {
          extraCost += amt;
          if (!isAlreadySettled) {
            extraPrints += Math.max(1, Number(sp.printCopies) || 1);
          }
        } else if (syncedBasePrice === undefined) {
          const candidateBase = Math.max(
            0,
            Number(sp.basePrice) || amt + Math.max(0, Number(sp.discountAmount) || 0)
          );
          if (candidateBase > 0) {
            syncedBasePrice = candidateBase;
          }
        }
      }

      syncedTotalPrice = totalPaid;
      if (extraPrints > 0 || extraCost > 0 || (existing?.additionalPrints || 0) > 0) {
        syncedAdditionalPrints = (existing?.additionalPrints || 0) + extraPrints;
        syncedAdditionalPrintCost = Math.max(extraCost, existing?.additionalPrintCost || 0);
      }
    }

    const opMetaForExpiry = await SettingsService.getCachedOperationalMeta(this.prisma);
    const retentionHoursForExpiry = Math.max(1, Math.min(168, opMetaForExpiry.retentionHours || 48));
    const galleryTargetExpiresAt = new Date(Date.now() + retentionHoursForExpiry * 3600 * 1000);

    let updated: any;

    if (!existing) {
      const pkg = input.packageId
        ? await this.prisma.package.findUnique({ where: { id: input.packageId } }).catch(() => null)
        : null;

      let matchedKioskId: string | null = callerKioskId || null;
      if (!matchedKioskId && id.includes('-')) {
        const prefix = id.split('-')[0];
        if (prefix && prefix.length >= 2) {
          const foundKiosk = await this.prisma.kiosk
            .findFirst({
              where: {
                OR: [
                  { code: { equals: prefix, mode: 'insensitive' } },
                  { code: { startsWith: prefix, mode: 'insensitive' } },
                ],
              },
              select: { id: true },
            })
            .catch(() => null);
          if (foundKiosk) matchedKioskId = foundKiosk.id;
        }
      }

      const resolvedPackageName = input.packageName?.trim() || pkg?.name || 'Sesi Foto Booth';

      updated = await this.prisma.session.create({
        data: {
          id,
          packageId: pkg?.id ?? null,
          packageName: resolvedPackageName,
          kioskId: matchedKioskId,
          state: 'COMPLETED',
          completedAt: earliestSettledAt || new Date(),
          ...(earliestSettledAt ? { createdAt: earliestSettledAt } : {}),
          basePrice: syncedBasePrice ?? pkg?.price ?? 0,
          additionalPrints: syncedAdditionalPrints ?? 0,
          additionalPrintCost: syncedAdditionalPrintCost ?? 0,
          totalPrice: syncedTotalPrice ?? pkg?.price ?? 0,
          maxShots: pkg?.maxShots ?? 6,
          maxSelections: pkg?.maxSelections ?? 3,
          totalPrints: (pkg?.defaultPrints ?? 1) + (syncedAdditionalPrints ?? 0),
          durationSeconds: pkg?.durationSeconds ?? 180,
          shotsTaken: input.shotsTaken,
          photosSelected: input.photosSelected,
          photosPrinted: input.photosPrinted,
          expiresAt: galleryTargetExpiresAt,
        },
        include: {
          package: true,
          payments: true,
        },
      });
      existing = updated;
    } else {
      let validPackageId: string | undefined;
      let validPackageBasePrice: number | undefined;
      let foundPkgName: string | undefined;
      if (input.packageId && (input.packageId !== existing.packageId || existing.basePrice === 0)) {
        const foundPkg = await this.prisma.package
          .findUnique({
            where: { id: input.packageId },
            select: { id: true, name: true, price: true },
          })
          .catch(() => null);
        if (foundPkg) {
          validPackageId = foundPkg.id;
          foundPkgName = foundPkg.name;
          if (existing.basePrice === 0) {
            validPackageBasePrice = foundPkg.price;
          }
        }
      }
      const finalBasePriceUpdate =
        validPackageBasePrice !== undefined
          ? validPackageBasePrice
          : existing.basePrice === 0 && syncedBasePrice !== undefined && syncedBasePrice > 0
          ? syncedBasePrice
          : undefined;
      const shouldBackdatePlaceholder =
        Boolean(earliestSettledAt) &&
        existing.basePrice === 0 &&
        existing.totalPrice === 0 &&
        existingSettledPayments.length === 0;
      const resolvedPackageName = input.packageName?.trim() || foundPkgName;

      updated = await this.prisma.session.update({
        where: { id },
        data: {
          state: 'COMPLETED',
          completedAt: earliestSettledAt || new Date(),
          shotsTaken: input.shotsTaken,
          photosSelected: input.photosSelected,
          photosPrinted: input.photosPrinted,
          // Perpanjang Session.expiresAt dari 15 mnt awal ke masa retensi galeri agar pembuatan/cek galeri tidak 410
          ...(!existing.expiresAt || new Date(existing.expiresAt) < galleryTargetExpiresAt
            ? { expiresAt: galleryTargetExpiresAt }
            : {}),
          ...(validPackageId ? { packageId: validPackageId } : {}),
          ...(resolvedPackageName ? { packageName: resolvedPackageName } : {}),
          ...(finalBasePriceUpdate !== undefined ? { basePrice: finalBasePriceUpdate } : {}),
          ...(shouldBackdatePlaceholder ? { createdAt: earliestSettledAt } : {}),
          ...(callerKioskId && !existing.kioskId ? { kioskId: callerKioskId } : {}),
          ...(syncedTotalPrice !== undefined ? { totalPrice: syncedTotalPrice } : {}),
          ...(syncedAdditionalPrints !== undefined ? { additionalPrints: syncedAdditionalPrints } : {}),
          ...(syncedAdditionalPrintCost !== undefined ? { additionalPrintCost: syncedAdditionalPrintCost } : {}),
        },
        include: {
          package: true,
          payments: true,
        },
      });
    }

    // Sinkronkan bukti transaksi lunas (settledPayments) dari Kiosk (offline/PROMO_FREE/Cash/Extra Prints)
    if (incomingPayments.length > 0) {
      for (const sp of incomingPayments) {
        if (!sp?.orderId) continue;
        const wasAlreadySettled = existingOrderIds.has(sp.orderId);
        const mRaw = String(sp.paymentMethod || '').toUpperCase();
        const paymentType =
          mRaw === 'CASH'
            ? 'cash'
            : mRaw === 'ACCESS_CODE'
            ? 'cash_access_code'
            : mRaw === 'PROMO_FREE'
            ? 'promo_free'
            : mRaw === 'TEST_BYPASS'
            ? 'TEST_BYPASS'
            : 'qris';
        const validSettledAt = parseSafeTxDate(sp.settlementTime);

        // Proteksi lintas-tenant: tolak menimpa orderId yang sudah dimiliki oleh sesi lain
        const conflictingPayment = await this.prisma.payment.findUnique({
          where: { orderId: sp.orderId },
          select: { sessionId: true },
        });
        if (conflictingPayment && conflictingPayment.sessionId !== id) {
          humanLogger.warn(
            'SESSION',
            `Menolak overwrite Payment lintas sesi untuk orderId=${sp.orderId} (milik ${conflictingPayment.sessionId}, diklaim oleh ${id})`
          );
          continue;
        }

        await this.prisma.payment.upsert({
          where: { orderId: sp.orderId },
          create: {
            sessionId: id,
            orderId: sp.orderId,
            grossAmount: Math.max(0, Number(sp.grossAmount) || 0),
            paymentType,
            transactionStatus: 'settlement',
            isVerified: true,
            expiryTime: new Date(validSettledAt.getTime() + 15 * 60 * 1000),
            settlementTime: validSettledAt,
            createdAt: validSettledAt,
          },
          update: {
            grossAmount: Math.max(0, Number(sp.grossAmount) || 0),
            paymentType,
            transactionStatus: 'settlement',
            isVerified: true,
            settlementTime: validSettledAt,
          },
        }).catch((e) => console.warn('[SessionService] Gagal upsert settled payment:', e));

        if (
          (this.prisma as any).auditLog?.create &&
          !wasAlreadySettled &&
          paymentType !== 'TEST_BYPASS' &&
          (sp.voucherCode || sp.cashierName || sp.cashierNote || paymentType === 'cash')
        ) {
          await (this.prisma as any).auditLog
            .create({
              data: {
                action: sp.voucherCode ? 'VOUCHER_APPLIED' : 'CASH_PAYMENT_CONFIRMED',
                details: {
                  orderId: sp.orderId,
                  sessionId: id,
                  voucherCode: sp.voucherCode || undefined,
                  discountAmount: Math.max(0, Number(sp.discountAmount) || 0),
                  cashierName: sp.cashierName || undefined,
                  operatorId: sp.cashierName || undefined,
                  note: sp.cashierNote || undefined,
                },
              },
            })
            .catch(() => {});
        }
      }
      TransactionEngineService.invalidateCache();
    }

    if (input.finalPhotoUrl) {
      await this.prisma.photo.upsert({
        where: {
          sessionId_shotNumber: {
            sessionId: id,
            shotNumber: 1,
          },
        },
        create: {
          sessionId: id,
          shotNumber: 1,
          localFilePath: '',
          originalFilename: 'design_1.jpg',
          fileSizeBytes: 0,
          width: 1200,
          height: 1800,
          mimeType: 'image/jpeg',
          storageUrl: input.finalPhotoUrl,
          isSelected: true,
        },
        update: {
          storageUrl: input.finalPhotoUrl,
        },
      }).catch((e) => console.warn('[SessionService] Gagal upsert photo record:', e));
    }

    // Kurangi sisa kertas di booth HANYA JIKA pelacakan kertas diaktifkan oleh Mitra (Default: OFF)
    let resolvedPartnerId: string | null | undefined = undefined;
    if (existing.kioskId) {
      try {
        const kiosk = await this.prisma.kiosk.findUnique({
          where: { id: existing.kioskId },
          select: { id: true, disabledPackageIds: true, paperRemaining: true, partnerId: true },
        });
        resolvedPartnerId = kiosk?.partnerId ?? null;

        const isPaperTrackingEnabled = Boolean(
          kiosk &&
          Array.isArray(kiosk.disabledPackageIds) &&
          kiosk.disabledPackageIds.includes('__CFG:PAPER_TRACKING_ON__')
        );

        if (isPaperTrackingEnabled) {
          if (typeof input.boothPaperRemaining === 'number') {
            // Sinkronisasi langsung counter aktual PC booth (hindari double-decrement saat offline outbox replay),
            // kecuali jika di Cloud ada refill baru yang belum diakui oleh booth
            const cloudEpoch = extractPaperEpoch(kiosk?.disabledPackageIds);
            const hasPendingRefill = Boolean(cloudEpoch && input.boothPaperEpoch !== cloudEpoch);
            if (!hasPendingRefill) {
              await this.prisma.kiosk.update({
                where: { id: existing.kioskId },
                data: {
                  paperRemaining: Math.max(0, input.boothPaperRemaining),
                },
              });
            }
          } else if (!wasAlreadyCompleted) {
            // Hanya kurangi sisa kertas pada penyelesaian pertama (mencegah double-decrement saat retry outbox)
            const printsToDeduct = (input.photosPrinted !== undefined && input.photosPrinted > 0)
              ? input.photosPrinted
              : (existing.totalPrints || 1);

            const nextPaper = Math.max(0, (kiosk?.paperRemaining ?? 0) - printsToDeduct);
            await this.prisma.kiosk.update({
              where: { id: existing.kioskId },
              data: {
                paperRemaining: nextPaper,
              },
            });
          }
        }
      } catch {}
    }

    if (updated?.kioskId) {
      realtimeHub.broadcastSessionEvent({
        event: 'SESSION_COMPLETED',
        kioskId: updated.kioskId,
        partnerId: resolvedPartnerId,
        sessionId: updated.id,
        amount: updated.totalPrice,
      });
    }

    return this.mapToDto(updated);
  }
}
