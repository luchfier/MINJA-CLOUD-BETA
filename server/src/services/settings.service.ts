// src/services/settings.service.ts
// Service pengelolaan branding publik (Landing Page & Galeri Cloud) + helper penyimpanan logo fisik VPS

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PrismaClient } from '@prisma/client';
import { AppError, ErrorCode } from '../types/common.types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const BRANDING_DIR = path.resolve(__dirname, '../../storage/branding');
const MAX_BRANDING_BYTES = 2 * 1024 * 1024; // Maksimum 2 MB setelah decode base64

function detectSafeRasterImageExt(buffer: Buffer): 'png' | 'jpg' | 'webp' | null {
  if (buffer.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'png';
  }
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'jpg';
  }
  // WEBP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp';
  }
  return null;
}

export function ensureBrandingDir(): void {
  if (!fs.existsSync(BRANDING_DIR)) {
    fs.mkdirSync(BRANDING_DIR, { recursive: true });
  }
}

/**
 * Menyimpan file branding raster (PNG/JPEG/WebP) ke file fisik di disk lokal (server/storage/branding/).
 * - Menolak SVG (anti Stored XSS same-origin) & memvalidasi magic bytes biner asli.
 * - DILARANG fallback mengembalikan Base64 ke database Supabase (GEMINI.md Rule 8).
 */
export async function persistBrandingFile(
  sourceUrl: string | null | undefined,
  type: 'logo' | 'wallpaper' | 'receipt_logo',
  ownerScopeId?: string | null
): Promise<string | null | undefined> {
  if (sourceUrl === null) return null;
  if (!sourceUrl || typeof sourceUrl !== 'string') return sourceUrl;

  const trimmed = sourceUrl.trim();
  if (trimmed === '') return '';

  const lower = trimmed.toLowerCase();

  // Jika bukan Data URL (misal: sudah berupa /storage/branding/... atau https://...), validasi skema aman
  if (!lower.startsWith('data:')) {
    if (
      lower.startsWith('javascript:') ||
      lower.startsWith('vbscript:') ||
      lower.startsWith('file:') ||
      trimmed.startsWith('//')
    ) {
      throw new AppError(400, ErrorCode.VALIDATION_ERROR, 'Skema URL gambar tidak diizinkan.');
    }
    const isAllowedPath =
      trimmed.startsWith('/storage/branding/') ||
      trimmed.startsWith('/icons/') ||
      trimmed.startsWith('/images/') ||
      lower.startsWith('https://');
    if (!isAllowedPath) {
      throw new AppError(
        400,
        ErrorCode.VALIDATION_ERROR,
        'URL gambar harus berupa HTTPS atau path aset internal yang sah.'
      );
    }
    return trimmed;
  }

  const mimeMatch = /^data:image\/(png|jpeg|jpg|webp);base64,/i.exec(trimmed);
  if (!mimeMatch) {
    throw new AppError(
      400,
      ErrorCode.VALIDATION_ERROR,
      'Format gambar tidak didukung. Hanya PNG, JPG, dan WebP yang diizinkan (SVG ditolak demi keamanan).'
    );
  }

  const base64Data = trimmed.slice(mimeMatch[0].length);
  const buffer = Buffer.from(base64Data, 'base64');

  if (buffer.length === 0 || buffer.length > MAX_BRANDING_BYTES) {
    throw new AppError(
      400,
      ErrorCode.VALIDATION_ERROR,
      'Ukuran gambar branding melebihi batas maksimum 2 MB.'
    );
  }

  const detectedExt = detectSafeRasterImageExt(buffer);
  if (!detectedExt) {
    throw new AppError(
      400,
      ErrorCode.VALIDATION_ERROR,
      'Isi file gambar tidak valid atau korup. Pastikan file benar-benar berformat PNG, JPG, atau WebP.'
    );
  }

  try {
    ensureBrandingDir();
    const safeOwner = ownerScopeId
      ? String(ownerScopeId).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48)
      : '';
    const ownerPart = safeOwner ? `_${safeOwner}` : '';
    const fileName = `${type}${ownerPart}_${Date.now()}_${crypto.randomBytes(6).toString('hex')}.${detectedExt}`;
    const filePath = path.join(BRANDING_DIR, fileName);
    await fs.promises.writeFile(filePath, buffer);
    return `/storage/branding/${fileName}`;
  } catch (err) {
    console.warn(`[SettingsService] Gagal menyimpan file branding ${type}:`, err);
    throw new AppError(
      500,
      ErrorCode.INTERNAL_ERROR,
      'Gagal menyimpan file gambar branding ke penyimpanan server. Silakan coba lagi.'
    );
  }
}

/**
 * Menghapus file branding lama dari disk jika diganti atau dihapus
 */
export async function cleanupOldBrandingFile(
  oldUrl: string | null | undefined,
  newUrl: string | null | undefined,
  options?: { requiredPrefix?: string; allowLegacyReceiptLogo?: boolean }
): Promise<void> {
  if (!oldUrl || typeof oldUrl !== 'string') return;
  if (oldUrl === newUrl) return;

  // Hanya bersihkan file di dalam /storage/branding/
  if (!oldUrl.startsWith('/storage/branding/')) return;

  try {
    const fileName = path.basename(oldUrl);
    if (options?.requiredPrefix && !fileName.startsWith(options.requiredPrefix)) {
      const isLegacyOwnReceiptLogo = Boolean(
        options.allowLegacyReceiptLogo &&
          /^receipt_logo_\d{13}_[a-f0-9]{12}\.(png|jpg|webp)$/i.test(fileName)
      );
      if (!isLegacyOwnReceiptLogo) {
        return;
      }
    }
    const filePath = path.join(BRANDING_DIR, fileName);
    if (fs.existsSync(filePath)) {
      await fs.promises.unlink(filePath);
    }
  } catch (err) {
    console.warn('[SettingsService] Gagal menghapus file branding fisik lama:', err);
  }
}

const MAX_JSON_SANITIZE_DEPTH = 10;
const DANGEROUS_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Rekursif membersihkan payload JSON (pageBuilder, eventPackages, receiptConfig, dsb.)
 * Menjamin database Supabase PostgreSQL ZERO binary, zero Base64, dan aman dari prototype pollution / DoS rekursi.
 */
export function sanitizeJsonPayload<T>(input: T, depth = 0): T {
  if (input === null || input === undefined) return input;
  if (depth > MAX_JSON_SANITIZE_DEPTH) return undefined as unknown as T;

  if (typeof input === 'string') {
    const lower = input.trim().toLowerCase();
    if (
      lower.startsWith('data:') ||
      lower.startsWith('javascript:') ||
      lower.startsWith('vbscript:') ||
      input.length > 20000
    ) {
      return '' as unknown as T;
    }
    return input;
  }

  if (Array.isArray(input)) {
    return input
      .slice(0, 200)
      .map((item) => sanitizeJsonPayload(item, depth + 1))
      .filter((item) => item !== undefined) as unknown as T;
  }

  if (typeof input === 'object') {
    const sanitizedObj: Record<string, any> = {};
    for (const [key, val] of Object.entries(input)) {
      if (DANGEROUS_OBJECT_KEYS.has(key)) continue;
      if (typeof val === 'string') {
        const lower = val.trim().toLowerCase();
        if (
          lower.startsWith('data:') ||
          lower.startsWith('javascript:') ||
          lower.startsWith('vbscript:') ||
          val.length > 20000
        ) {
          continue;
        }
      }
      const cleaned = sanitizeJsonPayload(val, depth + 1);
      if (cleaned !== undefined) {
        sanitizedObj[key] = cleaned;
      }
    }
    return sanitizedObj as unknown as T;
  }

  return input;
}

// In-Memory Cache untuk memangkas Egress Database Supabase (5 menit; langsung dibersihkan saat updateSettings)
let cachedPublicSettings: any = null;
let cachedPublicSettingsExpiry = 0;
const CACHE_TTL_MS = 5 * 60 * 1000;

export interface CachedOperationalSettingsMeta {
  boothName: string;
  studioAddress: string;
  galleryEnabled: boolean;
  emailDeliveryEnabled: boolean;
  livePhotoEnabled: boolean;
  retentionHours: number;
}

let cachedOpMeta: CachedOperationalSettingsMeta | null = null;
let cachedOpMetaExpiry = 0;

export interface UpdateCloudSettingsInput {
  boothName?: string;
  brandTitle?: string;
  welcomeText?: string;
  primaryColor?: string;
  secondaryColor?: string;
  logoUrl?: string | null;
  wallpaperUrl?: string | null;
  whatsappNumber?: string | null;
  instagramHandle?: string | null;
  studioAddress?: string | null;
  promoHeadline?: string | null;
  promoSubheadline?: string | null;
  eventPackages?: unknown;
  pageBuilderLanding?: unknown;
  pageBuilderGallery?: unknown;
  customCss?: string | null;
  emailDeliveryEnabled?: boolean;
  galleryEnabled?: boolean;
  livePhotoEnabled?: boolean;
}

export class SettingsService {
  constructor(private prisma: PrismaClient) {}

  public static clearCache() {
    cachedPublicSettings = null;
    cachedPublicSettingsExpiry = 0;
    cachedOpMeta = null;
    cachedOpMetaExpiry = 0;
  }

  /**
   * Cache ringan (5 menit) khusus metadata operasional (boothName, studioAddress, galleryEnabled, emailDeliveryEnabled)
   * agar polling galeri / pengiriman email = 0 egress Supabase.
   */
  public static async getCachedOperationalMeta(prisma: PrismaClient): Promise<CachedOperationalSettingsMeta> {
    const now = Date.now();
    if (cachedOpMeta && now < cachedOpMetaExpiry) {
      return cachedOpMeta;
    }
    try {
      const row = await (prisma as any)?.settings?.findFirst?.({
        select: {
          boothName: true,
          studioAddress: true,
          galleryEnabled: true,
          emailDeliveryEnabled: true,
          livePhotoEnabled: true,
          retentionHours: true,
        },
      });
      const rawRetention = Number(row?.retentionHours);
      const retentionHours =
        Number.isFinite(rawRetention) && rawRetention >= 1
          ? Math.min(168, Math.round(rawRetention))
          : 48;
      const meta: CachedOperationalSettingsMeta = {
        boothName: row?.boothName?.trim() || 'Minja Photobooth',
        studioAddress: row?.studioAddress?.trim() || 'Lokasi Booth Minja Studio',
        galleryEnabled: row?.galleryEnabled !== false,
        emailDeliveryEnabled: row?.emailDeliveryEnabled !== false,
        livePhotoEnabled: row?.livePhotoEnabled !== false,
        retentionHours,
      };
      cachedOpMeta = meta;
      cachedOpMetaExpiry = now + CACHE_TTL_MS;
      return meta;
    } catch {
      return {
        boothName: 'Minja Photobooth',
        studioAddress: 'Lokasi Booth Minja Studio',
        galleryEnabled: true,
        emailDeliveryEnabled: true,
        livePhotoEnabled: true,
        retentionHours: 48,
      };
    }
  }

  /**
   * Otomatis memigrasikan logo & wallpaper lama yang masih berformat Base64 ke disk fisik
   */
  private async migrateLegacyBranding<T extends { id: string; logoUrl?: string | null; wallpaperUrl?: string | null }>(
    settings: T
  ): Promise<T> {
    if (!settings) return settings;

    let needsUpdate = false;
    let newLogoUrl = settings.logoUrl;
    let newWallpaperUrl = settings.wallpaperUrl;

    if (typeof settings.logoUrl === 'string' && settings.logoUrl.startsWith('data:image/')) {
      try {
        newLogoUrl = (await persistBrandingFile(settings.logoUrl, 'logo')) ?? null;
      } catch (err) {
        console.warn('[SettingsService] Base64 logoUrl korup saat migrasi legacy, fallback ke null:', err);
        newLogoUrl = null;
      }
      needsUpdate = true;
    }

    if (typeof settings.wallpaperUrl === 'string' && settings.wallpaperUrl.startsWith('data:image/')) {
      try {
        newWallpaperUrl = (await persistBrandingFile(settings.wallpaperUrl, 'wallpaper')) ?? null;
      } catch (err) {
        console.warn('[SettingsService] Base64 wallpaperUrl korup saat migrasi legacy, fallback ke null:', err);
        newWallpaperUrl = null;
      }
      needsUpdate = true;
    }

    if (needsUpdate) {
      try {
        const updated = await this.prisma.settings.update({
          where: { id: settings.id },
          data: {
            logoUrl: newLogoUrl,
            wallpaperUrl: newWallpaperUrl,
          },
        });
        return updated as unknown as T;
      } catch (err) {
        console.warn('[SettingsService] Gagal memigrasikan branding lama ke disk:', err);
      }
    }

    return settings;
  }

  /**
   * Konfigurasi publik untuk tampilan Landing Page & Galeri Cloud
   * GET /api/settings
   */
  async getPublicSettings() {
    const now = Date.now();
    if (cachedPublicSettings && now < cachedPublicSettingsExpiry) {
      return cachedPublicSettings;
    }

    const publicSelect = {
      id: true,
      boothName: true,
      brandTitle: true,
      welcomeText: true,
      primaryColor: true,
      secondaryColor: true,
      logoUrl: true,
      wallpaperUrl: true,
      emailDeliveryEnabled: true,
      galleryEnabled: true,
      livePhotoEnabled: true,
      whatsappNumber: true,
      instagramHandle: true,
      studioAddress: true,
      promoHeadline: true,
      promoSubheadline: true,
      eventPackages: true,
      pageBuilderLanding: true,
      pageBuilderGallery: true,
      customCss: true,
    } as const;

    let settings = await this.prisma.settings.findFirst({
      select: publicSelect,
    });

    if (!settings) {
      settings = await this.prisma.settings.create({
        data: {
          boothName: 'MinjaPhotobooth',
          brandTitle: 'Minja Photobooth',
          welcomeText: 'Selamat datang!',
          primaryColor: '#6C5CE7',
          secondaryColor: '#A29BFE',
        },
        select: publicSelect,
      });
    }

    const activeSettings = await this.migrateLegacyBranding(settings);

    const result = {
      boothName: activeSettings.boothName,
      brandTitle: activeSettings.brandTitle,
      tagline: activeSettings.brandTitle,
      welcomeText: activeSettings.welcomeText,
      welcomeHeadline: activeSettings.welcomeText,
      primaryColor: activeSettings.primaryColor,
      secondaryColor: activeSettings.secondaryColor,
      accentColor: activeSettings.secondaryColor,
      logoUrl: activeSettings.logoUrl,
      wallpaperUrl: activeSettings.wallpaperUrl,
      emailDeliveryEnabled: activeSettings.emailDeliveryEnabled,
      galleryEnabled: activeSettings.galleryEnabled,
      livePhotoEnabled: activeSettings.livePhotoEnabled,
      whatsappNumber: activeSettings.whatsappNumber,
      instagramHandle: activeSettings.instagramHandle,
      studioAddress: activeSettings.studioAddress,
      promoHeadline: activeSettings.promoHeadline,
      promoSubheadline: activeSettings.promoSubheadline,
      eventPackages: activeSettings.eventPackages,
      pageBuilderLanding: activeSettings.pageBuilderLanding,
      pageBuilderGallery: activeSettings.pageBuilderGallery,
      customCss: activeSettings.customCss && !activeSettings.customCss.trim().startsWith('{')
        ? activeSettings.customCss
        : '',
    };

    cachedPublicSettings = result;
    cachedPublicSettingsExpiry = now + CACHE_TTL_MS;
    return result;
  }

  /**
   * Memperbarui pengaturan branding & page builder Cloud oleh Super Admin.
   * Menjaga aturan Zero-Base64 di PostgreSQL via penyimpanan file fisik /storage/branding/ + sanitasi JSON.
   */
  async updatePublicSettings(input: UpdateCloudSettingsInput) {
    let existing = await this.prisma.settings.findFirst();
    if (!existing) {
      existing = await this.prisma.settings.create({
        data: {
          boothName: 'MinjaPhotobooth',
          brandTitle: 'Minja Photobooth',
          welcomeText: 'Selamat datang!',
          primaryColor: '#6C5CE7',
          secondaryColor: '#A29BFE',
        },
      });
    }

    const data: Record<string, any> = {};

    if (input.boothName !== undefined) data.boothName = input.boothName.trim();
    if (input.brandTitle !== undefined) data.brandTitle = input.brandTitle.trim();
    if (input.welcomeText !== undefined) data.welcomeText = input.welcomeText.trim();
    if (input.primaryColor !== undefined) data.primaryColor = input.primaryColor.trim();
    if (input.secondaryColor !== undefined) data.secondaryColor = input.secondaryColor.trim();
    if (input.whatsappNumber !== undefined) data.whatsappNumber = input.whatsappNumber?.trim() || null;
    if (input.instagramHandle !== undefined) data.instagramHandle = input.instagramHandle?.trim() || null;
    if (input.studioAddress !== undefined) data.studioAddress = input.studioAddress?.trim() || null;
    if (input.promoHeadline !== undefined) data.promoHeadline = input.promoHeadline?.trim() || null;
    if (input.promoSubheadline !== undefined) data.promoSubheadline = input.promoSubheadline?.trim() || null;
    if (input.emailDeliveryEnabled !== undefined) data.emailDeliveryEnabled = input.emailDeliveryEnabled;
    if (input.galleryEnabled !== undefined) data.galleryEnabled = input.galleryEnabled;
    if (input.livePhotoEnabled !== undefined) data.livePhotoEnabled = input.livePhotoEnabled;

    if (input.logoUrl !== undefined) {
      const nextLogoUrl = await persistBrandingFile(input.logoUrl, 'logo');
      data.logoUrl = nextLogoUrl || null;
      await cleanupOldBrandingFile(existing.logoUrl, data.logoUrl);
    }

    if (input.wallpaperUrl !== undefined) {
      const nextWallpaperUrl = await persistBrandingFile(input.wallpaperUrl, 'wallpaper');
      data.wallpaperUrl = nextWallpaperUrl || null;
      await cleanupOldBrandingFile(existing.wallpaperUrl, data.wallpaperUrl);
    }

    if (input.eventPackages !== undefined) {
      data.eventPackages = sanitizeJsonPayload(input.eventPackages);
    }

    if (input.pageBuilderLanding !== undefined) {
      data.pageBuilderLanding = sanitizeJsonPayload(input.pageBuilderLanding);
    }

    if (input.pageBuilderGallery !== undefined) {
      data.pageBuilderGallery = sanitizeJsonPayload(input.pageBuilderGallery);
    }

    if (input.customCss !== undefined) {
      // Custom CSS mentah dinonaktifkan demi mencegah injeksi CSS / eksfiltrasi data pada domain publik
      data.customCss = '';
    }

    if (Object.keys(data).length > 0) {
      await this.prisma.settings.update({
        where: { id: existing.id },
        data,
      });
    }

    SettingsService.clearCache();
    return this.getPublicSettings();
  }
}
