// src/routes/settings.routes.ts
// Route handler untuk Konfigurasi & Branding Publik Landing Page serta Pembaruan Super Admin

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { SettingsService } from '../services/settings.service.js';
import { requireAdminAuth } from '../middleware/auth.middleware.js';
import { sendSuccess } from '../middleware/error.middleware.js';

function hasSafeJsonDepth(val: unknown, maxDepth = 10, depth = 0): boolean {
  if (depth > maxDepth) return false;
  if (val === null || typeof val !== 'object') return true;
  if (Array.isArray(val)) {
    return val.every((item) => hasSafeJsonDepth(item, maxDepth, depth + 1));
  }
  for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') return false;
    if (!hasSafeJsonDepth(v, maxDepth, depth + 1)) return false;
  }
  return true;
}

function isWithinJsonSizeLimit(val: unknown, maxBytes = 200_000): boolean {
  try {
    return Buffer.byteLength(JSON.stringify(val), 'utf8') <= maxBytes;
  } catch {
    return false;
  }
}

const pageBuilderConfigSchema = z
  .record(z.string().max(100), z.unknown())
  .refine((v) => !Array.isArray(v), { message: 'Konfigurasi Page Builder harus berupa objek JSON.' })
  .refine((v) => hasSafeJsonDepth(v, 10), { message: 'Kedalaman objek Page Builder melebihi batas aman (maks 10).' })
  .refine((v) => isWithinJsonSizeLimit(v, 200_000), { message: 'Ukuran konfigurasi Page Builder melebihi batas 200 KB.' })
  .nullable()
  .optional();

const eventPackagesSchema = z
  .array(z.record(z.string().max(100), z.unknown()))
  .max(30, 'Maksimal 30 paket acara.')
  .refine((v) => hasSafeJsonDepth(v, 8), { message: 'Kedalaman objek eventPackages melebihi batas aman.' })
  .refine((v) => isWithinJsonSizeLimit(v, 100_000), { message: 'Ukuran eventPackages melebihi batas 100 KB.' })
  .nullable()
  .optional();

const updateCloudSettingsSchema = z.object({
  boothName: z.string().min(1).max(120).optional(),
  brandTitle: z.string().min(1).max(120).optional(),
  welcomeText: z.string().max(300).optional(),
  primaryColor: z.string().max(32).optional(),
  secondaryColor: z.string().max(32).optional(),
  logoUrl: z.string().max(5_000_000).nullable().optional(),
  wallpaperUrl: z.string().max(5_000_000).nullable().optional(),
  whatsappNumber: z.string().max(30).nullable().optional(),
  instagramHandle: z.string().max(60).nullable().optional(),
  studioAddress: z.string().max(300).nullable().optional(),
  promoHeadline: z.string().max(300).nullable().optional(),
  promoSubheadline: z.string().max(600).nullable().optional(),
  eventPackages: eventPackagesSchema,
  pageBuilderLanding: pageBuilderConfigSchema,
  pageBuilderGallery: pageBuilderConfigSchema,
  customCss: z.string().max(20000).nullable().optional(),
  emailDeliveryEnabled: z.boolean().optional(),
  galleryEnabled: z.boolean().optional(),
  livePhotoEnabled: z.boolean().optional(),
});

export async function settingsRoutes(app: FastifyInstance): Promise<void> {
  const settingsService = new SettingsService(app.prisma);

  /**
   * GET /api/settings
   * Konfigurasi publik untuk tampilan Landing Page & Galeri Cloud (tidak perlu auth)
   */
  app.get('/api/settings', async (_request, reply) => {
    const publicSettings = await settingsService.getPublicSettings();
    sendSuccess(reply, publicSettings);
  });

  /**
   * GET /api/owner/settings
   * Mengambil konfigurasi branding & page builder untuk Panel Super Admin
   */
  app.get(
    '/api/owner/settings',
    { preHandler: [requireAdminAuth] },
    async (_request, reply) => {
      const publicSettings = await settingsService.getPublicSettings();
      sendSuccess(reply, publicSettings);
    }
  );

  /**
   * PATCH / PUT /api/owner/settings
   * Memperbarui konfigurasi branding, kontak, CSS & Page Builder Cloud oleh Super Admin
   */
  const handleUpdateSettings = async (request: any, reply: any) => {
    const body = updateCloudSettingsSchema.parse(request.body || {});
    const updated = await settingsService.updatePublicSettings(body);
    sendSuccess(reply, updated);
  };

  app.patch('/api/owner/settings', { preHandler: [requireAdminAuth] }, handleUpdateSettings);
  app.put('/api/owner/settings', { preHandler: [requireAdminAuth] }, handleUpdateSettings);
}
