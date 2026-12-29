// src/services/delivery.service.ts
// Service Orkestrasi Distribusi Digital (Galeri Berbatas Waktu 48 Jam & Email Delivery API)

import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { Transform, type Readable } from 'node:stream';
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

    let created: any;
    try {
      created = await this.prisma.gallery.create({
        data: {
          sessionId,
          token,
          expiresAt,
        },
      });
    } catch (createErr: any) {
      if (createErr?.code === 'P2002') {
        const raced = await this.prisma.gallery.findUnique({ where: { sessionId } });
        if (raced) {
          created = raced;
          token = raced.token;
          pin = raced.token.includes('-') ? raced.token.split('-')[0] : raced.token.slice(0, 4);
        } else {
          throw createErr;
        }
      } else {
        throw createErr;
      }
    }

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
            : sendRes.errorMessage ||
              'Layanan pengiriman email (Resend / SMTP) belum dikonfigurasi atau gagal mengirim.',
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

    if (!gallery || !this.isFullTokenMatch(gallery.token, token)) {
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

  private static readonly PIN_LOCKOUT_MAX_ATTEMPTS = 8;
  private static readonly PIN_LOCKOUT_WINDOW_MS = 15 * 60 * 1000;
  private static readonly PIN_LOCKOUT_MAX_ENTRIES = 5000;
  private static pinFailureTracker = new Map<string, { attempts: number; lockedUntilMs: number; updatedAtMs: number }>();

  public static clearSecurityCachesForTesting(): void {
    DeliveryService.pinFailureTracker.clear();
  }

  private assertNotPinLocked(lockKey: string): void {
    const rec = DeliveryService.pinFailureTracker.get(lockKey);
    if (!rec) return;
    const now = Date.now();
    if (rec.lockedUntilMs > now) {
      const waitMin = Math.max(1, Math.ceil((rec.lockedUntilMs - now) / 60_000));
      throw new AppError(
        429,
        ErrorCode.RATE_LIMITED,
        `Terlalu banyak percobaan PIN salah untuk sesi ini. Coba lagi dalam ${waitMin} menit.`
      );
    }
    if (now - rec.updatedAtMs > DeliveryService.PIN_LOCKOUT_WINDOW_MS) {
      DeliveryService.pinFailureTracker.delete(lockKey);
    }
  }

  private recordPinFailure(lockKey: string): void {
    const now = Date.now();
    if (DeliveryService.pinFailureTracker.size >= DeliveryService.PIN_LOCKOUT_MAX_ENTRIES) {
      for (const [k, v] of DeliveryService.pinFailureTracker.entries()) {
        if (v.lockedUntilMs <= now && now - v.updatedAtMs > DeliveryService.PIN_LOCKOUT_WINDOW_MS) {
          DeliveryService.pinFailureTracker.delete(k);
        }
      }
      if (DeliveryService.pinFailureTracker.size >= DeliveryService.PIN_LOCKOUT_MAX_ENTRIES) {
        const oldest = DeliveryService.pinFailureTracker.keys().next().value;
        if (oldest !== undefined) DeliveryService.pinFailureTracker.delete(oldest);
      }
    }
    const prev = DeliveryService.pinFailureTracker.get(lockKey);
    const attempts =
      prev && now - prev.updatedAtMs <= DeliveryService.PIN_LOCKOUT_WINDOW_MS
        ? prev.attempts + 1
        : 1;
    const lockedUntilMs =
      attempts >= DeliveryService.PIN_LOCKOUT_MAX_ATTEMPTS
        ? now + DeliveryService.PIN_LOCKOUT_WINDOW_MS
        : 0;
    DeliveryService.pinFailureTracker.set(lockKey, { attempts, lockedUntilMs, updatedAtMs: now });
  }

  /**
   * Verifikasi ketat token kriptografis PENUH untuk seluruh endpoint langsung (QR / post-lookup).
   * Mencegah brute-force PIN 4-digit pada /status, /:sessionId, /download, dan /download-zip.
   */
  private isFullTokenMatch(storedToken: string, provided: string): boolean {
    const cleanProvided = (provided || '').trim();
    if (cleanProvided.length < 4) return false;
    return this.constantTimeEqual(storedToken, cleanProvided);
  }

  /**
   * Verifikasi token galeri penuh atau PIN 4-digit eksak (KHUSUS untuk POST /api/public/gallery/lookup
   * yang dilengkapi per-session lockout anti brute-force).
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

    if (!this.isFullTokenMatch(gallery.token, token)) {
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
    livePhotoEnabled?: boolean;
    retentionHours?: number;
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

    const lockKey = cleanSession.toUpperCase().slice(0, 64);
    this.assertNotPinLocked(lockKey);

    // Jika pelanggan menempelkan full session ID (mis. MJA-20261124-0018), gunakan lookup indeks unik langsung (0 full-table scan)
    const isFullSessionIdInput = /^[A-Za-z0-9]+-\d{6,8}-\d{1,8}$/.test(cleanSession);
    const tailSegment = cleanSession.includes('-')
      ? cleanSession.split('-').pop() || cleanSession
      : cleanSession;
    const sessionDigits = tailSegment.replace(/\D/g, '');
    const numericSeq = sessionDigits ? String(parseInt(sessionDigits, 10)) : '';
    const padded4 = sessionDigits ? sessionDigits.padStart(4, '0').slice(-4) : '';

    let whereClause: any;
    if (isFullSessionIdInput) {
      const exactVariants = Array.from(new Set([cleanSession, cleanSession.toUpperCase()]));
      whereClause = {
        sessionId: exactVariants.length === 1 ? exactVariants[0] : { in: exactVariants },
      };
    } else {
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
      const recentWindowCutoff = new Date(Date.now() - 7 * 24 * 3600 * 1000);
      whereClause = {
        OR: orConditions,
        expiresAt: { gt: recentWindowCutoff },
      };
    }

    const galleries = await this.prisma.gallery.findMany({
      where: whereClause,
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
    // Prioritaskan kecocokan sessionId eksak terlebih dahulu, lalu galeri aktif (< 48 jam)
    const exactMatch = pinMatched.find((g) => g.sessionId.toUpperCase() === cleanSession.toUpperCase());
    const matchedGallery = exactMatch || pinMatched.find((g) => g.expiresAt > now) || pinMatched[0];

    if (!matchedGallery) {
      this.recordPinFailure(lockKey);
      throw new AppError(404, ErrorCode.GALLERY_TOKEN_INVALID, 'Nomor sesi atau PIN tidak ditemukan.');
    }

    DeliveryService.pinFailureTracker.delete(lockKey);

    const opMeta = await SettingsService.getCachedOperationalMeta(this.prisma);
    const retentionHours = Math.max(1, Math.min(168, opMeta.retentionHours || 48));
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
        livePhotoEnabled: opMeta.livePhotoEnabled,
        retentionHours,
        message: `Masa aktif galeri foto telah berakhir (maksimal ${retentionHours} jam).`,
      };
    }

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
        livePhotoEnabled: opMeta.livePhotoEnabled,
        retentionHours,
        progress: progressReport.progressPercent,
        totalFilesReceived: progressReport.totalFilesReceived,
        currentPhaseLabel: progressReport.currentPhaseLabel,
        message: progressReport.message,
        steps: progressReport.steps,
        ...(progressReport.items.length > 0 ? { items: progressReport.items } : {}),
      };
    }

    try {
      await this.prisma.gallery.update({
        where: { id: matchedGallery.id },
        data: { accessCount: { increment: 1 } },
      });
    } catch {
      // Non-fatal bila gagal catat counter
    }

    return {
      status: 'ready',
      sessionId: matchedGallery.sessionId,
      sessionCode: formatSessionDigits(matchedGallery.sessionId),
      token: matchedGallery.token,
      expiresAt: matchedGallery.expiresAt.toISOString(),
      createdAt: createdAtIso,
      studioAddress,
      livePhotoEnabled: opMeta.livePhotoEnabled,
      retentionHours,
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
    livePhotoEnabled?: boolean;
    retentionHours?: number;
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
          const opMetaExp = await SettingsService.getCachedOperationalMeta(this.prisma);
          const retentionHoursExp = Math.max(1, Math.min(168, opMetaExp.retentionHours || 48));
          const studioAddress = await this.resolveStudioAddress(expiredSession.kiosk?.location);
          return {
            status: 'expired',
            sessionId: expiredSession.id,
            sessionCode: formatSessionDigits(expiredSession.id),
            token: '',
            expiresAt: new Date(expiredSession.expiresAt).toISOString(),
            createdAt: expiredSession.createdAt ? new Date(expiredSession.createdAt).toISOString() : undefined,
            studioAddress,
            livePhotoEnabled: opMetaExp.livePhotoEnabled,
            retentionHours: retentionHoursExp,
            message: 'Masa aktif galeri foto telah berakhir dan berkas telah dibersihkan secara otomatis.',
          };
        }
      }
      throw new AppError(404, ErrorCode.GALLERY_NOT_FOUND, 'Galeri tidak ditemukan.');
    }

    if (!this.isFullTokenMatch(gallery.token, token)) {
      throw new AppError(403, ErrorCode.GALLERY_TOKEN_INVALID, 'Token verifikasi galeri tidak cocok.');
    }

    const opMeta = await SettingsService.getCachedOperationalMeta(this.prisma);
    const retentionHours = Math.max(1, Math.min(168, opMeta.retentionHours || 48));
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
        livePhotoEnabled: opMeta.livePhotoEnabled,
        retentionHours,
        message: `Masa aktif galeri telah berakhir (maksimal ${retentionHours} jam).`,
      };
    }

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
        livePhotoEnabled: opMeta.livePhotoEnabled,
        retentionHours,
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
      livePhotoEnabled: opMeta.livePhotoEnabled,
      retentionHours,
      items: progressReport.items,
    };
  }

  private static activeZipStreams = 0;
  private static readonly MAX_CONCURRENT_ZIP_STREAMS = 3;
  private static MAX_ZIP_TOTAL_BYTES = 150 * 1024 * 1024; // 150 MB per ZIP
  private static readonly MAX_ZIP_DURATION_MS = 3 * 60 * 1000; // 3 menit watchdog total
  private static readonly MAX_ZIP_FILE_INACTIVITY_MS = 30 * 1000; // 30 detik inactivity per file
  private static readonly CLEANUP_BACKOFF_MS = 60 * 60 * 1000; // 60 menit backoff untuk baris gagal R2
  private static readonly CLEANUP_BACKOFF_MAX_ENTRIES = 500;
  private static failedCleanupBackoff = new Map<string, number>();

  public static getActiveZipStreamsForTesting(): number {
    return DeliveryService.activeZipStreams;
  }

  public static setMaxZipBytesForTesting(bytes: number): void {
    DeliveryService.MAX_ZIP_TOTAL_BYTES = bytes;
  }

  public static clearCleanupBackoffForTesting(): void {
    DeliveryService.failedCleanupBackoff.clear();
  }

  /**
   * Preflight ringan sebelum memulai unduhan ZIP (mencegah false-success & navigasi ke JSON error di iOS Safari)
   */
  async checkGalleryZipAvailability(
    sessionId: string,
    token: string
  ): Promise<{
    ready: true;
    totalFiles: number;
    estimatedBytes: number;
    zipFileName: string;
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

    if (!gallery || !this.isFullTokenMatch(gallery.token, token)) {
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
        'Masa aktif galeri foto telah berakhir.'
      );
    }

    if (DeliveryService.activeZipStreams >= DeliveryService.MAX_CONCURRENT_ZIP_STREAMS) {
      throw new AppError(
        503,
        ErrorCode.INTERNAL_ERROR,
        'Server sedang memproses beberapa unduhan ZIP sekaligus. Silakan coba lagi dalam beberapa detik.'
      );
    }

    const cloudItems = await this.storageService.listSessionGalleryItems(sessionId, { skipSigning: true });
    if (cloudItems.length === 0) {
      throw new AppError(
        404,
        ErrorCode.NOT_FOUND,
        'Belum ada berkas foto atau video yang siap diunduh pada sesi ini.'
      );
    }

    const estimatedBytes = cloudItems.reduce((sum, item) => sum + (item.sizeBytes || 0), 0);
    if (estimatedBytes > DeliveryService.MAX_ZIP_TOTAL_BYTES) {
      throw new AppError(
        413,
        ErrorCode.VALIDATION_ERROR,
        'Total ukuran berkas sesi melebihi batas maksimal ZIP (150 MB). Silakan unduh berkas secara individual.'
      );
    }

    const sessionCode = formatSessionCode(gallery.sessionId).replace(/[^a-zA-Z0-9_-]/g, '_');
    return {
      ready: true,
      totalFiles: cloudItems.length,
      estimatedBytes,
      zipFileName: `Minja_Foto_${sessionCode}.zip`,
    };
  }

  /**
   * Mengemas dan melakukan streaming file ZIP galeri langsung dari Cloudflare R2 (RAM-friendly)
   * Memakai Transform byte-counter (menjaga backpressure penuh), jaminan pelepasan slot pada error/size-cap,
   * serta watchdog durasi & inactivity per berkas agar slot global tidak pernah bocor permanen.
   */
  async streamGalleryZip(
    sessionId: string,
    token: string,
    options?: {
      maxDurationMs?: number;
      fileInactivityMs?: number;
      onFatalError?: (err: Error) => void;
    }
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

    const isTokenMatch = Boolean(gallery && this.isFullTokenMatch(gallery.token, token));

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
        'Masa aktif galeri foto telah berakhir.'
      );
    }

    // Reservasi slot secara sinkron SEBELUM await I/O R2/DB agar bebas TOCTOU concurrency > 3
    if (DeliveryService.activeZipStreams >= DeliveryService.MAX_CONCURRENT_ZIP_STREAMS) {
      throw new AppError(
        503,
        ErrorCode.INTERNAL_ERROR,
        'Server sedang memproses beberapa unduhan ZIP sekaligus. Silakan coba lagi dalam beberapa detik.'
      );
    }
    DeliveryService.activeZipStreams++;
    let slotReleased = false;
    let watchdogTimer: ReturnType<typeof setTimeout> | null = null;
    const releaseSlot = () => {
      if (watchdogTimer) {
        clearTimeout(watchdogTimer);
        watchdogTimer = null;
      }
      if (!slotReleased) {
        slotReleased = true;
        DeliveryService.activeZipStreams = Math.max(0, DeliveryService.activeZipStreams - 1);
      }
    };

    let cloudItems: SessionGalleryItem[];
    try {
      cloudItems = await this.storageService.listSessionGalleryItems(sessionId, { skipSigning: true });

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

      try {
        await this.prisma.gallery.update({
          where: { id: gallery.id },
          data: { accessCount: { increment: 1 } },
          select: { id: true },
        });
      } catch {
        // Non-fatal
      }
    } catch (preErr) {
      releaseSlot();
      throw preErr;
    }

    const sessionCode = formatSessionCode(gallery.sessionId).replace(/[^a-zA-Z0-9_-]/g, '_');
    const zipFileName = `Minja_Foto_${sessionCode}.zip`;

    // Media JPG/MP4 sudah terkompresi -> gunakan store:true (0% waste CPU VPS & streaming instan)
    const archive = createZipArchive({
      store: true,
    });

    let aborted = false;
    let currentStream: Readable | null = null;
    let currentCounter: Transform | null = null;

    const abortWithFatal = (reasonErr?: Error) => {
      if (aborted) {
        releaseSlot();
        return;
      }
      aborted = true;
      try {
        currentStream?.destroy();
      } catch {
        // ignore
      }
      currentStream = null;
      try {
        currentCounter?.destroy();
      } catch {
        // ignore
      }
      currentCounter = null;
      try {
        // Hancurkan archive (bukan sekadar archive.abort()) agar archiver@8 TIDAK menggantung HTTP
        // maupun mengeluarkan EOF HTTP 200 korup!
        if (typeof (archive as any).destroy === 'function') {
          (archive as any).destroy(reasonErr);
        } else {
          archive.abort();
        }
      } catch {
        // ignore
      }
      releaseSlot();
      if (reasonErr && options?.onFatalError) {
        try {
          options.onFatalError(reasonErr);
        } catch {
          // ignore
        }
      }
    };

    const cancel = () => abortWithFatal(undefined);

    const maxDurationMs = Math.max(100, options?.maxDurationMs ?? DeliveryService.MAX_ZIP_DURATION_MS);
    const fileInactivityMs = Math.max(100, options?.fileInactivityMs ?? DeliveryService.MAX_ZIP_FILE_INACTIVITY_MS);
    watchdogTimer = setTimeout(() => {
      if (!aborted && !slotReleased) {
        console.warn(`[DeliveryService:ZIP] Watchdog timeout (${maxDurationMs}ms) untuk sesi ${sessionId}. Membatalkan stream.`);
        abortWithFatal(new Error('ZIP stream watchdog timeout'));
      }
    }, maxDurationMs);
    if (typeof watchdogTimer.unref === 'function') {
      watchdogTimer.unref();
    }

    archive.once('end', releaseSlot);
    archive.once('close', releaseSlot);

    archive.on('warning', (warnErr: any) => {
      if (warnErr?.code !== 'ENOENT') {
        console.warn(`[DeliveryService:ZIP] Archiver warning (${sessionId}):`, warnErr?.message || warnErr);
      }
    });

    archive.on('error', (archErr: any) => {
      console.warn(`[DeliveryService:ZIP] Archiver error (${sessionId}):`, archErr?.message || archErr);
      abortWithFatal(archErr instanceof Error ? archErr : new Error(String(archErr || 'Archiver error')));
    });

    // Stream file dari Cloudflare R2 SECARA BERURUTAN (1 socket aktif pada satu waktu — hemat RAM, tanpa fallback RAM buffer)
    const feedSequentially = async () => {
      try {
        const usedNames = new Set<string>();
        let streamedBytes = 0;
        let appendedCount = 0;

        for (const item of cloudItems) {
          if (aborted) break;

          const itemSize = item.sizeBytes || 0;
          if (streamedBytes + itemSize > DeliveryService.MAX_ZIP_TOTAL_BYTES) {
            console.warn(`[DeliveryService:ZIP] Estimasi ukuran melebihi batas 150 MB (${sessionId}). Membatalkan stream.`);
            abortWithFatal(new Error('ZIP size limit exceeded'));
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

          let stream = await this.storageService.getObjectStream(item.key);
          if (!stream && !aborted) {
            // 1x retry ringan untuk gangguan sementara R2 (JANGAN fallback ke RAM buffer penuh)
            stream = await this.storageService.getObjectStream(item.key);
          }
          if (aborted) {
            stream?.destroy();
            break;
          }

          if (!stream) {
            console.warn(`[DeliveryService:ZIP] Gagal membuka stream R2 untuk ${item.key}. Membatalkan ZIP agar tidak menghasilkan arsip parsial.`);
            abortWithFatal(new Error(`Gagal membaca berkas ${item.fileName} dari R2.`));
            break;
          }

          currentStream = stream;
          appendedCount++;
          await new Promise<void>((resolve) => {
            let settled = false;
            let inactivityTimer: ReturnType<typeof setTimeout> | null = null;

            const clearInactivity = () => {
              if (inactivityTimer) {
                clearTimeout(inactivityTimer);
                inactivityTimer = null;
              }
            };

            const done = () => {
              clearInactivity();
              if (!settled) {
                settled = true;
                if (currentStream === stream) currentStream = null;
                if (currentCounter === counter) currentCounter = null;
                resolve();
              }
            };

            const resetInactivity = () => {
              clearInactivity();
              inactivityTimer = setTimeout(() => {
                if (!aborted) {
                  console.warn(`[DeliveryService:ZIP] Stream R2 macet >${fileInactivityMs}ms untuk ${item.key}. Membatalkan ZIP.`);
                  abortWithFatal(new Error('R2 file stream inactivity timeout'));
                }
                done();
              }, fileInactivityMs);
              if (typeof inactivityTimer.unref === 'function') {
                inactivityTimer.unref();
              }
            };

            const counter = new Transform({
              transform(chunk, _encoding, callback) {
                resetInactivity();
                const chunkLen = Buffer.isBuffer(chunk) ? chunk.length : Buffer.byteLength(chunk);
                streamedBytes += chunkLen;
                if (streamedBytes > DeliveryService.MAX_ZIP_TOTAL_BYTES) {
                  const capErr = new Error('Ukuran aktual stream ZIP melebihi batas maksimal 150 MB.');
                  callback(capErr);
                  return;
                }
                callback(null, chunk);
              },
            });
            currentCounter = counter;
            resetInactivity();

            stream.once('error', (streamErr: any) => {
              if (!aborted) {
                console.warn(`[DeliveryService:ZIP] Stream error untuk ${item.key}:`, streamErr?.message || streamErr);
              }
              counter.destroy(streamErr);
              abortWithFatal(streamErr instanceof Error ? streamErr : new Error('R2 stream error'));
              done();
            });

            counter.once('error', (counterErr: any) => {
              if (!aborted) {
                console.warn(`[DeliveryService:ZIP] Batas/error counter stream ${item.key}:`, counterErr?.message || counterErr);
              }
              try {
                stream.unpipe(counter);
                stream.destroy();
              } catch {
                // ignore
              }
              abortWithFatal(counterErr instanceof Error ? counterErr : new Error('ZIP counter error'));
              done();
            });

            counter.once('end', done);
            counter.once('close', done);

            // Pipe menjaga backpressure penuh dari archiver -> counter -> R2 stream
            stream.pipe(counter);
            archive.append(counter, { name: entryName });
          });
        }

        if (aborted) {
          cancel();
        } else if (appendedCount === 0) {
          abortWithFatal(new Error('Tidak ada berkas valid yang dapat dikemas ke ZIP.'));
        } else {
          await archive.finalize();
        }
      } catch (err: any) {
        if (!aborted) {
          console.warn(`[DeliveryService:ZIP] Gagal menyelesaikan stream ZIP (${sessionId}):`, err?.message || err);
        }
        abortWithFatal(err instanceof Error ? err : new Error(String(err || 'ZIP finalize error')));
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

  private getActiveCleanupBackoffIds(extraExcludeIds: string[] = []): string[] {
    const now = Date.now();
    const excluded = new Set<string>(extraExcludeIds);
    for (const [id, retryAfterMs] of DeliveryService.failedCleanupBackoff.entries()) {
      if (retryAfterMs <= now) {
        DeliveryService.failedCleanupBackoff.delete(id);
      } else {
        excluded.add(id);
      }
    }
    return Array.from(excluded);
  }

  private markCleanupFailureBackoff(galleryId: string): void {
    const now = Date.now();
    if (DeliveryService.failedCleanupBackoff.size >= DeliveryService.CLEANUP_BACKOFF_MAX_ENTRIES) {
      for (const [id, retryAfterMs] of DeliveryService.failedCleanupBackoff.entries()) {
        if (retryAfterMs <= now) DeliveryService.failedCleanupBackoff.delete(id);
      }
      if (DeliveryService.failedCleanupBackoff.size >= DeliveryService.CLEANUP_BACKOFF_MAX_ENTRIES) {
        const oldest = DeliveryService.failedCleanupBackoff.keys().next().value;
        if (oldest !== undefined) DeliveryService.failedCleanupBackoff.delete(oldest);
      }
    }
    DeliveryService.failedCleanupBackoff.set(galleryId, now + DeliveryService.CLEANUP_BACKOFF_MS);
  }

  /**
   * Membersihkan seluruh backlog galeri kedaluwarsa (> 48 jam) secara bertahap agar tidak menumpuk di R2.
   * Melompati baris yang sedang gagal R2 (anti-starvation) sehingga galeri kedaluwarsa berikutnya tetap dibersihkan.
   */
  async cleanupAllExpiredGalleries(batchSize = 50, maxBatches = 10): Promise<{
    expiredCount: number;
    r2DeletedObjects: number;
  }> {
    let totalExpired = 0;
    let totalR2 = 0;
    const failedIdsInRun: string[] = [];

    for (let i = 0; i < maxBatches; i++) {
      const res = await this.cleanupExpiredGalleries(batchSize, {
        excludeIds: failedIdsInRun,
      });
      totalExpired += res.expiredCount;
      totalR2 += res.r2DeletedObjects;
      if (res.failedIds.length > 0) {
        failedIdsInRun.push(...res.failedIds);
      }
      if (res.scannedCount < batchSize) break;
    }
    return { expiredCount: totalExpired, r2DeletedObjects: totalR2 };
  }

  /**
   * Membersihkan galeri kedaluwarsa (> 48 jam) beserta objek medianya di Cloudflare R2.
   * Dirancang hemat egress Supabase: batch DB delete & anti-starvation backoff untuk baris gagal R2.
   */
  async cleanupExpiredGalleries(
    batchSize = 25,
    options?: { excludeIds?: string[] }
  ): Promise<{
    expiredCount: number;
    r2DeletedObjects: number;
    scannedCount: number;
    failedIds: string[];
  }> {
    const excludedIds = this.getActiveCleanupBackoffIds(options?.excludeIds || []);
    const whereClause: any = {
      expiresAt: { lt: new Date() },
      ...(excludedIds.length > 0 ? { id: { notIn: excludedIds } } : {}),
    };

    const expired = await this.prisma.gallery.findMany({
      where: whereClause,
      select: {
        id: true,
        sessionId: true,
      },
      take: batchSize,
      orderBy: { expiresAt: 'asc' },
    });

    if (expired.length === 0) {
      return { expiredCount: 0, r2DeletedObjects: 0, scannedCount: 0, failedIds: [] };
    }

    let r2DeletedObjects = 0;
    const cleanedIds: string[] = [];
    const failedIds: string[] = [];

    for (const gal of expired) {
      try {
        if (this.storageService.isCloudStorageActive()) {
          r2DeletedObjects += await this.storageService.deleteSessionObjects(gal.sessionId);
        }
        cleanedIds.push(gal.id);
        DeliveryService.failedCleanupBackoff.delete(gal.id);
      } catch (err) {
        failedIds.push(gal.id);
        this.markCleanupFailureBackoff(gal.id);
        console.warn(`[DeliveryService] Gagal membersihkan objek R2 galeri kedaluwarsa ${gal.sessionId}:`, err);
      }
    }

    let cleaned = 0;
    if (cleanedIds.length > 0) {
      const hasDeleteMany = typeof (this.prisma.gallery as any).deleteMany === 'function';
      if (hasDeleteMany) {
        try {
          await this.prisma.deliveryJob.updateMany({
            where: { galleryId: { in: cleanedIds } },
            data: { galleryId: null },
          });
          await (this.prisma.gallery as any).deleteMany({
            where: { id: { in: cleanedIds } },
          });
          cleaned = cleanedIds.length;
        } catch (batchErr) {
          console.warn('[DeliveryService] Batch delete galeri gagal, fallback hapus satu per satu:', batchErr);
          for (const id of cleanedIds) {
            try {
              await this.prisma.deliveryJob.updateMany({
                where: { galleryId: id },
                data: { galleryId: null },
              });
              await this.prisma.gallery.delete({ where: { id } });
              cleaned++;
            } catch (singleErr) {
              failedIds.push(id);
              this.markCleanupFailureBackoff(id);
              console.warn(`[DeliveryService] Gagal menghapus record galeri ${id}:`, singleErr);
            }
          }
        }
      } else {
        for (const id of cleanedIds) {
          try {
            await this.prisma.deliveryJob.updateMany({
              where: { galleryId: id },
              data: { galleryId: null },
            });
            await this.prisma.gallery.delete({ where: { id } });
            cleaned++;
          } catch (singleErr) {
            failedIds.push(id);
            this.markCleanupFailureBackoff(id);
            console.warn(`[DeliveryService] Gagal menghapus record galeri ${id}:`, singleErr);
          }
        }
      }
    }

    return {
      expiredCount: cleaned,
      r2DeletedObjects,
      scannedCount: expired.length,
      failedIds,
    };
  }
}
