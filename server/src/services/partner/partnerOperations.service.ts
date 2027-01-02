// server/src/services/partner/partnerOperations.service.ts
// Domain Service: Manajemen Operator Kasir, Sesi Pelanggan & Kirim Ulang Galeri,
// Serta Kontrol Jarak Jauh Booth Mitra (Kertas, Reset, Bypass, Lock)

import type { PrismaClient } from '@prisma/client';
import { AppError, ErrorCode } from '../../types/common.types.js';
import { hashPin } from '../../utils/auth.util.js';
import { humanLogger } from '../../utils/humanLogger.js';
import { AccessCodeService } from '../accessCode.service.js';
import { emailService } from '../email.service.js';
import { getEnv } from '../../config/env.js';
import { TransactionEngineService } from '../transactionEngine.service.js';
import { invalidateKioskHeartbeatCache } from '../kiosk.service.js';
import { extractPaperEpoch, withNewPaperEpoch } from '../../utils/kioskConfig.util.js';
import { dispatchRemoteCommand } from '../../utils/remoteCommandQueue.util.js';
import { realtimeHub } from '../realtimeHub.service.js';
import { logAuditEvent } from '../audit.service.js';
import {
  invalidateBoothAuthCache,
  invalidateOperatorAuthCache,
} from '../../middleware/auth.middleware.js';
import {
  PAPER_TRACKING_CONFIG_KEY,
  calculateWibDateRange,
  formatSessionCode,
  generateCommandId,
  isPaperTrackingEnabled,
  type CreateOperatorInput,
  type UpdateOperatorInput,
  type PartnerSessionsOptions,
  type UpdateKioskPaperInput,
} from './partnerShared.js';

export class PartnerOperationsService {
  constructor(private prisma: PrismaClient) {}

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
   * Partner: Penyesuaian manual sisa lembar kertas pada booth milik mitra & toggle opsi pelacakan kertas
   */
  async updateKioskPaper(
    partnerId: string,
    kioskId: string,
    rawInput: UpdateKioskPaperInput | number
  ) {
    const input = typeof rawInput === 'number' ? { paperRemaining: rawInput } : rawInput;

    const kiosk = await this.prisma.kiosk.findFirst({
      where: { id: kioskId, partnerId },
    });
    if (!kiosk) {
      throw new AppError(404, ErrorCode.NOT_FOUND, 'Booth tidak ditemukan atau tidak berada di bawah kepemilikan Anda.');
    }

    let currentDisabled = Array.isArray(kiosk.disabledPackageIds)
      ? (kiosk.disabledPackageIds as string[])
      : [];

    const updateData: any = {};

    if (input.paperTrackingEnabled !== undefined) {
      if (input.paperTrackingEnabled) {
        if (!currentDisabled.includes(PAPER_TRACKING_CONFIG_KEY)) {
          currentDisabled = [...currentDisabled, PAPER_TRACKING_CONFIG_KEY];
        }
      } else {
        currentDisabled = currentDisabled.filter((id) => id !== PAPER_TRACKING_CONFIG_KEY);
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
          id: generateCommandId('refill'),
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

    const isTrackingEnabled = isPaperTrackingEnabled(updated.disabledPackageIds);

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
   * Partner: Mengambil daftar sesi pelanggan per booth
   */
  async getPartnerSessions(partnerId: string, options: PartnerSessionsOptions) {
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
      id: generateCommandId('cmd_reset'),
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
        id: generateCommandId('cmd_bypass'),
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
      id: generateCommandId('lock'),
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
