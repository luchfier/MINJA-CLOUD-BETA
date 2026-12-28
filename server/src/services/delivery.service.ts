// src/services/delivery.service.ts
// Service Orkestrasi Distribusi Digital (Galeri Berbatas Waktu 48 Jam & Email Delivery API)

import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import type { Archiver } from 'archiver';
import type { PrismaClient } from '@prisma/client';
import { StorageService, type SessionGalleryItem } from './storage.service.js';
import { EmailService } from './email.service.js';
import { AppError, ErrorCode } from '../types/common.types.js';
import { getEnv } from '../config/env.js';
import { SettingsService } from './settings.service.js';
import { formatSessionCode, formatSessionDigits } from '../utils/session.util.js';
import { GalleryProgressEngine, GalleryProgressReport } from './galleryProgressEngine.service.js';

const require = createRequire(import.meta.url);
const rawArchiver = require('archiver');

function createZipArchive(options?: any): Archiver {
  if (typeof (rawArchiver as any)?.ZipArchive === 'function') {
    return new (rawArchiver as any).ZipArchive(options);
  }
  if (typeof (rawArchiver as any)?.default?.ZipArchive === 'function') {
    return new (rawArchiver as any).default.ZipArchive(options);
  }
  if (typeof (rawArchiver as any)?.create === 'function') {
    return (rawArchiver as any).create('zip', options);
  }
  if (typeof rawArchiver === 'function') {
    return (rawArchiver as any)('zip', options);
  }
  if (typeof (rawArchiver as any)?.default?.create === 'function') {
    return (rawArchiver as any).default.create('zip', options);
  }
  if (typeof (rawArchiver as any)?.default === 'function') {
    return (rawArchiver as any).default('zip', options);
  }
  throw new Error('Tidak dapat menginisialisasi archiver engine.');
}

export interface GalleryDetails {
  galleryId: string;
  sessionId: string;
  qrString: string;
  galleryUrl: string;
  token: string;
  shortSessionNumber: string;
  pin: string;
  expiresAt: string;
  accessCount: number;
}

export class DeliveryService {
  private progressEngine: GalleryProgressEngine;

  constructor(
    private prisma: PrismaClient,
    public storageService: StorageService = new StorageService(),
    private emailService: EmailService = new EmailService(),
    progressEngine?: GalleryProgressEngine
  ) {
    this.progressEngine = progressEngine || new GalleryProgressEngine(this.storageService);
  }

  /**
   * Menentukan base URL galeri Cloud resmi (default: https://gallery.minja.my.id)
   */
  public getBaseUrl(): string {
    const env = getEnv();
    if (env.GALLERY_BASE_URL && env.GALLERY_BASE_URL.trim().length > 0) {
      return env.GALLERY_BASE_URL.replace(/\/+$/, '');
    }
    return 'https://gallery.minja.my.id';
  }

  /**
   * Membuat atau mengambil galeri privat berbatas waktu (48 jam) untuk sebuah sesi
   * Mendukung preferredPin / preferredToken agar sinkronisasi booth offline tetap cocok 1:1
   */
  async getOrCreateGallery(
    sessionId: string,
    options?: { preferredPin?: string; preferredToken?: string; callerKioskId?: string }
  ): Promise<GalleryDetails> {
    const existing = await this.prisma.gallery.findUnique({
      where: { sessionId },
      select: {
        id: true,
        sessionId: true,
        token: true,
        expiresAt: true,
        accessCount: true,
        session: {
          select: { kioskId: true },
        },
      },
    });

    const opMeta = await SettingsService.getCachedOperationalMeta(this.prisma);
    const boothName = opMeta.boothName;
    const retentionHours = Math.max(1, Math.min(168, opMeta.retentionHours || 48));
    const retentionMs = retentionHours * 3600 * 1000;
    const shortSessionNumber = formatSessionDigits(sessionId);

    if (existing) {
      if (options?.callerKioskId && existing.session?.kioskId && existing.session.kioskId !== options.callerKioskId) {
        throw new AppError(403, ErrorCode.FORBIDDEN, 'Akses ditolak: galeri sesi ini dimiliki oleh unit booth lain.');
      }
      if (this.storageService.isCloudStorageActive() && new Date() <= existing.expiresAt) {
        this.storageService.publishCloudGallery(
          sessionId,
          formatSessionCode(sessionId),
          existing.expiresAt.toISOString(),
          boothName,
          existing.token
        ).catch((e) => console.warn('[DeliveryService] Cloud gallery publish failed:', e));
      }

      const galleryUrl = `${this.getBaseUrl()}/s/${sessionId}?token=${existing.token}`;
      const existingPin = existing.token.includes('-')
        ? existing.token.split('-')[0]
        : existing.token.slice(0, 4);

      return {
        galleryId: existing.id,
        sessionId: existing.sessionId,
        qrString: galleryUrl,
        galleryUrl,
        token: existing.token,
        shortSessionNumber,
        pin: existingPin,
        expiresAt: existing.expiresAt.toISOString(),
        accessCount: existing.accessCount,
      };
    }

    const sessionExists = await this.prisma.session.findUnique({
      where: { id: sessionId },
      select: { id: true, kioskId: true, expiresAt: true },
    });

    if (sessionExists && options?.callerKioskId && sessionExists.kioskId && sessionExists.kioskId !== options.callerKioskId) {
      throw new AppError(403, ErrorCode.FORBIDDEN, 'Akses ditolak: sesi ini dimiliki oleh unit booth lain.');
    }

    if (sessionExists && sessionExists.expiresAt && new Date() > new Date(sessionExists.expiresAt)) {
      throw new AppError(
        410,
        ErrorCode.GALLERY_EXPIRED,
        'Masa aktif sesi galeri ini telah berakhir sehingga galeri tidak dapat dibuat ulang.'
      );
    }

    if (!sessionExists) {
      await this.prisma.session.create({
        data: {
          id: sessionId,
          packageId: null,
          packageName: 'Galeri Foto Sesi',
          kioskId: options?.callerKioskId || null,
          basePrice: 0,
          totalPrice: 0,
          maxShots: 6,
          maxSelections: 3,
          totalPrints: 1,
          durationSeconds: 180,
          expiresAt: new Date(Date.now() + retentionMs),
        },
      });
    }

    const rawPreferredToken = options?.preferredToken?.trim();
    const rawPreferredPin = options?.preferredPin?.trim();
    let pin: string;
    let token: string;

    if (rawPreferredToken && /^\d{4,6}-[a-f0-9]{16,40}$/i.test(rawPreferredToken)) {
      token = rawPreferredToken;
      pin = rawPreferredToken.split('-')[0];
    } else if (rawPreferredPin && /^\d{4,6}$/.test(rawPreferredPin)) {
      pin = rawPreferredPin;
      token = `${pin}-${crypto.randomBytes(12).toString('hex')}`;
    } else {
      pin = crypto.randomInt(1000, 10000).toString();
      token = `${pin}-${crypto.randomBytes(12).toString('hex')}`;
    }
    const expiresAt = new Date(Date.now() + retentionMs);

    const created = await this.prisma.gallery.create({
      data: {
        sessionId,
        token,
        expiresAt,
      },
    });

    if (this.storageService.isCloudStorageActive()) {
      this.storageService.publishCloudGallery(
        sessionId,
        formatSessionCode(sessionId),
        created.expiresAt.toISOString(),
        boothName,
        created.token
      ).catch((e) => console.warn('[DeliveryService] Cloud gallery publish failed:', e));
    }

    const galleryUrl = `${this.getBaseUrl()}/s/${sessionId}?token=${token}`;

    return {
      galleryId: created.id,
      sessionId: created.sessionId,
      qrString: galleryUrl,
      galleryUrl,
      token: created.token,
      shortSessionNumber,
      pin,
      expiresAt: created.expiresAt.toISOString(),
      accessCount: created.accessCount,
    };
  }

  /**
   * Mengirimkan notifikasi tautan unduhan galeri foto via Email
   */
  async sendEmailNotification(
    sessionId: string,
    email: string,
    callerKioskId?: string
  ): Promise<{ sent: boolean; messageId: string }> {
    const opMeta = await SettingsService.getCachedOperationalMeta(this.prisma);
    if (!opMeta.emailDeliveryEnabled) {
      throw new AppError(
        503,
        ErrorCode.EMAIL_DELIVERY_FAILED,
        'Layanan pengiriman soft file via email sedang dinonaktifkan sementara oleh pengelola studio.'
      );
    }

    const gallery = await this.getOrCreateGallery(sessionId, { callerKioskId });
    if (gallery.expiresAt && new Date() > new Date(gallery.expiresAt)) {
      throw new AppError(
        410,
        ErrorCode.GALLERY_EXPIRED,
        'Masa aktif galeri foto telah berakhir sehingga tautan tidak dapat dikirim ke email.'
      );
    }
    const boothName = opMeta.boothName;

    const sessionCode = formatSessionCode(sessionId);
    const sendRes = await this.emailService.sendGalleryNotification(
      email,
      gallery.galleryUrl,
      boothName,
      sessionCode
    );

    try {
      await this.prisma.deliveryJob.create({
        data: {
          sessionId,
          galleryId: gallery.galleryId,
          channel: 'email',
          email: sendRes.recipientEmail,
          status: sendRes.sent ? 'sent' : 'failed',
          messageId: sendRes.sent ? sendRes.messageId : null,
          errorMessage: sendRes.sent
            ? null
            : 'Layanan pengiriman email (Resend / SMTP) belum dikonfigurasi atau gagal mengirim.',
          sentAt: sendRes.sent ? new Date() : null,
        },
      });
    } catch (err) {
      console.warn('[DeliveryService] Gagal menyimpan DeliveryJob ke Prisma:', err);
    }

    if (!sendRes.sent) {
      throw new AppError(
        502,
        ErrorCode.EMAIL_DELIVERY_FAILED,
        'Gagal mengirim email soft file. Pastikan konfigurasi Resend / SMTP aktif di server.'
      );
    }

    return {
      sent: true,
      messageId: sendRes.messageId,
    };
  }

  /**
   * Akses publik untuk smartphone pelanggan mengunduh foto dari galeri
   */
  async getPublicGallery(
    sessionId: string,
    token: string
  ): Promise<{
    sessionCode: string;
    expiresAt: string;
    isExpired: boolean;
    files: string[];
    accessCount: number;
  }> {
    await this.assertGalleryFeatureEnabled();

    const gallery = await this.prisma.gallery.findUnique({
      where: { sessionId },
      select: {
        id: true,
        sessionId: true,
        token: true,
        expiresAt: true,
        accessCount: true,
      },
    });

    if (!gallery || !this.isTokenOrPinMatch(gallery.token, token)) {
      throw new AppError(
        404,
        ErrorCode.GALLERY_TOKEN_INVALID,
        'Tautan galeri tidak valid atau token verifikasi salah.'
      );
    }

    const isExpired = new Date() > gallery.expiresAt;
    if (isExpired) {
      throw new AppError(
        410,
        ErrorCode.GALLERY_EXPIRED,
        'Masa aktif tautan galeri foto telah berakhir (maksimal 48 jam).'
      );
    }

    await this.prisma.gallery.update({
      where: { id: gallery.id },
      data: { accessCount: { increment: 1 } },
      select: { id: true },
    });

    const files = await this.storageService.listSessionFiles(sessionId);

    return {
      sessionCode: formatSessionDigits(gallery.sessionId),
      expiresAt: gallery.expiresAt.toISOString(),
      isExpired: false,
      files,
      accessCount: gallery.accessCount + 1,
    };
  }

  /**
   * Perbandingan string constant-time berbasis SHA-256 digest untuk mencegah timing attack
   */
  private constantTimeEqual(a: string, b: string): boolean {
    const hashA = crypto.createHash('sha256').update(a).digest();
    const hashB = crypto.createHash('sha256').update(b).digest();
    return crypto.timingSafeEqual(hashA, hashB);
  }

  /**
   * Verifikasi token galeri (full secret token) atau PIN 4-digit eksak.
   * Mencegah bypass via substring prefix pendek (misal `?token=1`) & timing leak.
   */
  private isTokenOrPinMatch(storedToken: string, provided: string): boolean {
    const cleanProvided = (provided || '').trim();
    if (cleanProvided.length < 4) return false;
    if (this.constantTimeEqual(storedToken, cleanProvided)) return true;
    const gPin = storedToken.includes('-') ? storedToken.split('-')[0] : storedToken.slice(0, 4);
    return gPin.length >= 4 && this.constantTimeEqual(gPin, cleanProvided);
  }

  /**
   * Memastikan fitur Galeri 48 Jam tidak sedang dinonaktifkan dari Pengaturan Owner
   */
  private async assertGalleryFeatureEnabled(): Promise<void> {
    const opMeta = await SettingsService.getCachedOperationalMeta(this.prisma);
    if (!opMeta.galleryEnabled) {
      throw new AppError(
        503,
        ErrorCode.INTERNAL_ERROR,
        'Layanan galeri foto digital sedang dinonaktifkan sementara oleh pengelola studio.'
      );
    }
  }

  /**
   * Memverifikasi kepemilikan token & masa berlaku 48 jam sebelum mengizinkan unduhan file.
   */
  async verifyGalleryAccess(sessionId: string, token: string): Promise<void> {
    await this.assertGalleryFeatureEnabled();

    if (!token || token.trim().length < 4) {
      throw new AppError(401, ErrorCode.UNAUTHORIZED, 'Token verifikasi galeri wajib disertakan.');
    }

    const gallery = await this.prisma.gallery.findUnique({
      where: { sessionId },
      select: {
        id: true,
        token: true,
        expiresAt: true,
      },
    });

    if (!gallery) {
      if (typeof (this.prisma as any)?.session?.findUnique === 'function') {
        const expiredSession = await (this.prisma as any).session.findUnique({
          where: { id: sessionId },
          select: { id: true, expiresAt: true },
        });
        if (expiredSession && expiredSession.expiresAt && new Date() > new Date(expiredSession.expiresAt)) {
          throw new AppError(
            410,
            ErrorCode.GALLERY_EXPIRED,
            'Masa aktif galeri foto telah berakhir dan berkas telah dibersihkan secara otomatis.'
          );
        }
      }
      throw new AppError(404, ErrorCode.GALLERY_NOT_FOUND, 'Galeri tidak ditemukan.');
    }

    if (!this.isTokenOrPinMatch(gallery.token, token)) {
      throw new AppError(403, ErrorCode.GALLERY_TOKEN_INVALID, 'Token verifikasi galeri tidak cocok.');
    }

    if (new Date() > gallery.expiresAt) {
      throw new AppError(
        410,
        ErrorCode.GALLERY_EXPIRED,
        'Masa aktif galeri foto telah berakhir (maksimal 48 jam).'
      );
    }
  }

  /**
   * Mengambil alamat lokasi booth dari kiosk sesi atau fallback ke Settings.studioAddress
   */
  private async resolveStudioAddress(sessionLocation?: string | null): Promise<string> {
    if (sessionLocation && sessionLocation.trim().length > 0) {
      return sessionLocation.trim();
    }
    const opMeta = await SettingsService.getCachedOperationalMeta(this.prisma);
    return opMeta.studioAddress;
  }

  /**
   * Melakukan pencarian galeri berdasarkan nomor sesi (4 digit urut atau full ID) & PIN 4-digit
   */
  async lookupGallery(sessionInput: string, pinInput: string): Promise<{
    status: 'ready' | 'processing' | 'expired';
    sessionId: string;
    sessionCode: string;
    token: string;
    expiresAt: string;
    createdAt?: string;
    studioAddress?: string;
    message?: string;
    progress?: number;
    totalFilesReceived?: number;
    currentPhaseLabel?: string;
    steps?: GalleryProgressReport['steps'];
    items?: SessionGalleryItem[];
  }> {
    await this.assertGalleryFeatureEnabled();

    const cleanSession = sessionInput.trim();
    const cleanPin = pinInput.trim();

    if (!cleanSession || !cleanPin) {
      throw new AppError(400, ErrorCode.VALIDATION_ERROR, 'Nomor sesi dan PIN wajib diisi.');
    }

    if (cleanPin.length < 4) {
      throw new AppError(400, ErrorCode.GALLERY_TOKEN_INVALID, 'PIN galeri minimal 4 karakter.');
    }

    // Jika pelanggan menempelkan full session ID (mis. MJA-20261124-0018), ambil suffix digit akhirnya juga
    const tailSegment = cleanSession.includes('-')
      ? cleanSession.split('-').pop() || cleanSession
      : cleanSession;
    const sessionDigits = tailSegment.replace(/\D/g, '');
    const numericSeq = sessionDigits ? String(parseInt(sessionDigits, 10)) : '';
    const padded4 = sessionDigits ? sessionDigits.padStart(4, '0').slice(-4) : '';

    // Cari kandidat berdasarkan nomor sesi / sessionId secara ketat (anti-collision multi-booth)
    const orConditions: any[] = [
      { sessionId: cleanSession },
      { sessionId: cleanSession.toUpperCase() },
      { sessionId: { endsWith: `-${cleanSession}` } },
    ];

    if (padded4) {
      orConditions.push(
        { sessionId: { endsWith: `-${padded4}` } },
        { sessionId: { endsWith: padded4 } }
      );
    }
    if (numericSeq && numericSeq !== padded4) {
      orConditions.push({ sessionId: { endsWith: `-${numericSeq}` } });
    }

    const galleries = await this.prisma.gallery.findMany({
      where: {
        OR: orConditions,
      },
      select: {
        id: true,
        sessionId: true,
        token: true,
        expiresAt: true,
        createdAt: true,
        session: {
          select: {
            kiosk: {
              select: { location: true },
            },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });

    const now = new Date();
    const pinMatched = galleries.filter((g) => this.isTokenOrPinMatch(g.token, cleanPin));
    // Prioritaskan galeri yang masih aktif (< 48 jam) jika ada nomor urut + PIN sama dari hari berbeda
    const matchedGallery = pinMatched.find((g) => g.expiresAt > now) || pinMatched[0];

    if (!matchedGallery) {
      throw new AppError(404, ErrorCode.GALLERY_TOKEN_INVALID, 'Nomor sesi atau PIN tidak ditemukan.');
    }

    const studioAddress = await this.resolveStudioAddress((matchedGallery as any).session?.kiosk?.location);
    const createdAtIso = matchedGallery.createdAt.toISOString();

    if (new Date() > matchedGallery.expiresAt) {
      return {
        status: 'expired',
        sessionId: matchedGallery.sessionId,
        sessionCode: formatSessionDigits(matchedGallery.sessionId),
        token: matchedGallery.token,
        expiresAt: matchedGallery.expiresAt.toISOString(),
        createdAt: createdAtIso,
        studioAddress,
        message: 'Masa aktif galeri foto telah berakhir (maksimal 48 jam).',
      };
    }

    const opMeta = await SettingsService.getCachedOperationalMeta(this.prisma);
    const progressReport = await this.progressEngine.computeSessionProgress(
      matchedGallery.sessionId,
      matchedGallery.createdAt,
      { expectLiveVideo: opMeta.livePhotoEnabled }
    );

    if (progressReport.status === 'processing') {
      return {
        status: 'processing',
        sessionId: matchedGallery.sessionId,
        sessionCode: formatSessionDigits(matchedGallery.sessionId),
        token: matchedGallery.token,
        expiresAt: matchedGallery.expiresAt.toISOString(),
        createdAt: createdAtIso,
        studioAddress,
        progress: progressReport.progressPercent,
        totalFilesReceived: progressReport.totalFilesReceived,
        currentPhaseLabel: progressReport.currentPhaseLabel,
        message: progressReport.message,
        steps: progressReport.steps,
        ...(progressReport.items.length > 0 ? { items: progressReport.items } : {}),
      };
    }

    await this.prisma.gallery.update({
      where: { id: matchedGallery.id },
      data: { accessCount: { increment: 1 } },
    });

    return {
      status: 'ready',
      sessionId: matchedGallery.sessionId,
      sessionCode: formatSessionDigits(matchedGallery.sessionId),
      token: matchedGallery.token,
      expiresAt: matchedGallery.expiresAt.toISOString(),
      createdAt: createdAtIso,
      studioAddress,
      items: progressReport.items,
    };
  }

  /**
   * Mengecek status ketersediaan galeri secara instan (untuk auto-polling & QR direct scan)
   */
  async getGalleryStatus(
    sessionId: string,
    token: string,
    options?: { trackAccess?: boolean }
  ): Promise<{
    status: 'ready' | 'processing' | 'expired';
    sessionId: string;
    sessionCode: string;
    token: string;
    expiresAt: string;
    createdAt?: string;
    studioAddress?: string;
    message?: string;
    progress?: number;
    totalFilesReceived?: number;
    currentPhaseLabel?: string;
    steps?: GalleryProgressReport['steps'];
    items?: SessionGalleryItem[];
  }> {
    await this.assertGalleryFeatureEnabled();

    const gallery = await this.prisma.gallery.findUnique({
      where: { sessionId },
      select: {
        id: true,
        sessionId: true,
        token: true,
        expiresAt: true,
        createdAt: true,
        session: {
          select: {
            kiosk: {
              select: { location: true },
            },
          },
        },
      },
    });

    if (!gallery) {
      // Bila worker pembersihan sudah menghapus baris Gallery yang kadaluarsa (> retentionHours),
      // cek apakah Session aslinya memang sudah melewati expiresAt agar pelanggan melihat layar
      // "Galeri Kedaluwarsa" yang ramah alih-alih 404 broken link.
      const cleanToken = (token || '').trim();
      if (cleanToken.length >= 4 && typeof (this.prisma as any)?.session?.findUnique === 'function') {
        const expiredSession = await (this.prisma as any).session.findUnique({
          where: { id: sessionId },
          select: {
            id: true,
            expiresAt: true,
            createdAt: true,
            kiosk: { select: { location: true } },
          },
        });
        if (expiredSession && expiredSession.expiresAt && new Date() > new Date(expiredSession.expiresAt)) {
          const studioAddress = await this.resolveStudioAddress(expiredSession.kiosk?.location);
          return {
            status: 'expired',
            sessionId: expiredSession.id,
            sessionCode: formatSessionDigits(expiredSession.id),
            token: '',
            expiresAt: new Date(expiredSession.expiresAt).toISOString(),
            createdAt: expiredSession.createdAt ? new Date(expiredSession.createdAt).toISOString() : undefined,
            studioAddress,
            message: 'Masa aktif galeri foto telah berakhir dan berkas telah dibersihkan secara otomatis.',
          };
        }
      }
      throw new AppError(404, ErrorCode.GALLERY_NOT_FOUND, 'Galeri tidak ditemukan.');
    }

    if (!this.isTokenOrPinMatch(gallery.token, token)) {
      throw new AppError(403, ErrorCode.GALLERY_TOKEN_INVALID, 'Token verifikasi galeri tidak cocok.');
    }

    const studioAddress = await this.resolveStudioAddress((gallery as any).session?.kiosk?.location);
    const createdAtIso = gallery.createdAt.toISOString();

    if (new Date() > gallery.expiresAt) {
      return {
        status: 'expired',
        sessionId: gallery.sessionId,
        sessionCode: formatSessionDigits(gallery.sessionId),
        token: gallery.token,
        expiresAt: gallery.expiresAt.toISOString(),
        createdAt: createdAtIso,
        studioAddress,
        message: 'Masa aktif galeri telah berakhir.',
      };
    }

    const opMeta = await SettingsService.getCachedOperationalMeta(this.prisma);
    const progressReport = await this.progressEngine.computeSessionProgress(
      sessionId,
      gallery.createdAt,
      { expectLiveVideo: opMeta.livePhotoEnabled }
    );

    if (progressReport.status === 'processing') {
      return {
        status: 'processing',
        sessionId: gallery.sessionId,
        sessionCode: formatSessionDigits(gallery.sessionId),
        token: gallery.token,
        expiresAt: gallery.expiresAt.toISOString(),
        createdAt: createdAtIso,
        studioAddress,
        progress: progressReport.progressPercent,
        totalFilesReceived: progressReport.totalFilesReceived,
        currentPhaseLabel: progressReport.currentPhaseLabel,
        message: progressReport.message,
        steps: progressReport.steps,
        ...(progressReport.items.length > 0 ? { items: progressReport.items } : {}),
      };
    }

    if (options?.trackAccess) {
      try {
        await this.prisma.gallery.update({
          where: { id: gallery.id },
          data: { accessCount: { increment: 1 } },
        });
      } catch {
        // Non-fatal bila gagal catat counter
      }
    }

    return {
      status: 'ready',
      sessionId: gallery.sessionId,
      sessionCode: formatSessionDigits(gallery.sessionId),
      token: gallery.token,
      expiresAt: gallery.expiresAt.toISOString(),
      createdAt: createdAtIso,
      studioAddress,
      items: progressReport.items,
    };
  }

  private static activeZipStreams = 0;
  private static readonly MAX_CONCURRENT_ZIP_STREAMS = 3;
  private static readonly MAX_ZIP_TOTAL_BYTES = 150 * 1024 * 1024; // 150 MB per ZIP

  /**
   * Mengemas dan melakukan streaming file ZIP galeri langsung dari Cloudflare R2 (RAM-friendly)
   * Dilengkapi pembatas konkurensi, batas total ukuran 150 MB, dan pembatalan bersih saat klien memutus koneksi.
   */
  async streamGalleryZip(
    sessionId: string,
    token: string
  ): Promise<{
    archive: Archiver;
    zipFileName: string;
    totalFiles: number;
    cancel: () => void;
  }> {
    await this.assertGalleryFeatureEnabled();

    const gallery = await this.prisma.gallery.findUnique({
      where: { sessionId },
      select: {
        id: true,
        sessionId: true,
        token: true,
        expiresAt: true,
      },
    });

    const isTokenMatch = Boolean(gallery && this.isTokenOrPinMatch(gallery.token, token));

    if (!gallery || !isTokenMatch) {
      throw new AppError(
        404,
        ErrorCode.GALLERY_TOKEN_INVALID,
        'Tautan galeri tidak valid atau token verifikasi salah.'
      );
    }

    if (new Date() > gallery.expiresAt) {
      throw new AppError(
        410,
        ErrorCode.GALLERY_EXPIRED,
        'Masa aktif galeri foto telah berakhir (maksimal 48 jam).'
      );
    }

    if (DeliveryService.activeZipStreams >= DeliveryService.MAX_CONCURRENT_ZIP_STREAMS) {
      throw new AppError(
        503,
        ErrorCode.INTERNAL_ERROR,
        'Server sedang memproses beberapa unduhan ZIP sekaligus. Silakan coba lagi dalam beberapa detik.'
      );
    }

    const cloudItems = await this.storageService.listSessionGalleryItems(sessionId);

    if (cloudItems.length === 0) {
      throw new AppError(
        404,
        ErrorCode.NOT_FOUND,
        'Belum ada berkas foto atau video yang siap diunduh pada sesi ini.'
      );
    }

    const totalEstimatedBytes = cloudItems.reduce((sum, item) => sum + (item.sizeBytes || 0), 0);
    if (totalEstimatedBytes > DeliveryService.MAX_ZIP_TOTAL_BYTES) {
      throw new AppError(
        413,
        ErrorCode.VALIDATION_ERROR,
        'Total ukuran berkas sesi melebihi batas maksimal ZIP (150 MB). Silakan unduh berkas secara individual.'
      );
    }

    await this.prisma.gallery.update({
      where: { id: gallery.id },
      data: { accessCount: { increment: 1 } },
      select: { id: true },
    });

    const sessionCode = formatSessionCode(gallery.sessionId).replace(/[^a-zA-Z0-9_-]/g, '_');
    const zipFileName = `Minja_Foto_${sessionCode}.zip`;

    // Media JPG/MP4 sudah terkompresi -> gunakan store:true (0% waste CPU VPS & streaming instan)
    const archive = createZipArchive({
      store: true,
    });

    DeliveryService.activeZipStreams++;
    let slotReleased = false;
    let aborted = false;
    let currentStream: import('node:stream').Readable | null = null;

    const releaseSlot = () => {
      if (!slotReleased) {
        slotReleased = true;
        DeliveryService.activeZipStreams = Math.max(0, DeliveryService.activeZipStreams - 1);
      }
    };

    const cancel = () => {
      if (aborted) return;
      aborted = true;
      try {
        currentStream?.destroy();
      } catch {
        // ignore
      }
      currentStream = null;
      try {
        archive.abort();
      } catch {
        // ignore
      }
      releaseSlot();
    };

    archive.once('end', releaseSlot);
    archive.once('close', releaseSlot);

    archive.on('warning', (warnErr: any) => {
      if (warnErr?.code !== 'ENOENT') {
        console.warn(`[DeliveryService:ZIP] Archiver warning (${sessionId}):`, warnErr?.message || warnErr);
      }
    });

    archive.on('error', (archErr: any) => {
      console.warn(`[DeliveryService:ZIP] Archiver error (${sessionId}):`, archErr?.message || archErr);
      aborted = true;
      releaseSlot();
    });

    // Stream file dari Cloudflare R2 SECARA BERURUTAN (1 socket aktif pada satu waktu — hemat RAM & anti socket timeout)
    const feedSequentially = async () => {
      try {
        const usedNames = new Set<string>();
        let streamedBytes = 0;

        for (const item of cloudItems) {
          if (aborted) break;

          const itemSize = item.sizeBytes || 0;
          if (streamedBytes + itemSize > DeliveryService.MAX_ZIP_TOTAL_BYTES) {
            break;
          }

          let entryName = item.fileName;
          if (usedNames.has(entryName)) {
            const dotIdx = entryName.lastIndexOf('.');
            const base = dotIdx > 0 ? entryName.slice(0, dotIdx) : entryName;
            const ext = dotIdx > 0 ? entryName.slice(dotIdx) : '';
            let suffix = 2;
            while (usedNames.has(`${base}_${suffix}${ext}`)) suffix++;
            entryName = `${base}_${suffix}${ext}`;
          }
          usedNames.add(entryName);

          const stream = await this.storageService.getObjectStream(item.key);
          if (aborted) {
            stream?.destroy();
            break;
          }

          if (stream) {
            currentStream = stream;
            await new Promise<void>((resolve) => {
              let settled = false;
              const done = () => {
                if (!settled) {
                  settled = true;
                  if (currentStream === stream) currentStream = null;
                  resolve();
                }
              };
              stream.on('data', (chunk: Buffer) => {
                streamedBytes += chunk.length;
                if (streamedBytes > DeliveryService.MAX_ZIP_TOTAL_BYTES) {
                  aborted = true;
                  stream.destroy();
                }
              });
              stream.once('end', done);
              stream.once('close', done);
              stream.once('error', (streamErr: any) => {
                if (!aborted) {
                  console.warn(`[DeliveryService:ZIP] Stream error untuk ${item.key}:`, streamErr?.message || streamErr);
                }
                done();
              });
              archive.append(stream, { name: entryName });
            });
          } else {
            const buf = await this.storageService.getObjectBuffer(item.key);
            if (aborted) break;
            if (buf && buf.length > 0 && streamedBytes + buf.length <= DeliveryService.MAX_ZIP_TOTAL_BYTES) {
              streamedBytes += buf.length;
              archive.append(buf, { name: entryName });
            }
          }
        }

        if (!aborted) {
          await archive.finalize();
        }
      } catch (err: any) {
        if (!aborted) {
          console.warn(`[DeliveryService:ZIP] Gagal menyelesaikan stream ZIP (${sessionId}):`, err?.message || err);
        }
        cancel();
      }
    };

    void feedSequentially();

    return {
      archive,
      zipFileName,
      totalFiles: cloudItems.length,
      cancel,
    };
  }

  /**
   * Membersihkan seluruh backlog galeri kedaluwarsa (> 48 jam) secara bertahap agar tidak menumpuk di R2
   */
  async cleanupAllExpiredGalleries(batchSize = 50, maxBatches = 10): Promise<{
    expiredCount: number;
    r2DeletedObjects: number;
  }> {
    let totalExpired = 0;
    let totalR2 = 0;
    for (let i = 0; i < maxBatches; i++) {
      const res = await this.cleanupExpiredGalleries(batchSize);
      totalExpired += res.expiredCount;
      totalR2 += res.r2DeletedObjects;
      if (res.expiredCount < batchSize) break;
    }
    return { expiredCount: totalExpired, r2DeletedObjects: totalR2 };
  }

  /**
   * Membersihkan galeri kedaluwarsa (> 48 jam) beserta objek medianya di Cloudflare R2.
   * Dirancang hemat egress Supabase: memproses maksimal `batchSize` per siklus terjadwal.
   */
  async cleanupExpiredGalleries(batchSize = 25): Promise<{
    expiredCount: number;
    r2DeletedObjects: number;
  }> {
    const expired = await this.prisma.gallery.findMany({
      where: {
        expiresAt: { lt: new Date() },
      },
      select: {
        id: true,
        sessionId: true,
      },
      take: batchSize,
      orderBy: { expiresAt: 'asc' },
    });

    if (expired.length === 0) {
      return { expiredCount: 0, r2DeletedObjects: 0 };
    }

    let r2DeletedObjects = 0;
    let cleaned = 0;

    for (const gal of expired) {
      try {
        if (this.storageService.isCloudStorageActive()) {
          r2DeletedObjects += await this.storageService.deleteSessionObjects(gal.sessionId);
        }
        await this.prisma.deliveryJob.updateMany({
          where: { galleryId: gal.id },
          data: { galleryId: null },
        });
        await this.prisma.gallery.delete({
          where: { id: gal.id },
        });
        cleaned++;
      } catch (err) {
        console.warn(`[DeliveryService] Gagal membersihkan galeri kedaluwarsa ${gal.sessionId}:`, err);
      }
    }

    return {
      expiredCount: cleaned,
      r2DeletedObjects,
    };
  }
}
