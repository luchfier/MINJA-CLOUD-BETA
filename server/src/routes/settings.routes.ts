// src/routes/settings.routes.ts
// Route handler untuk Konfigurasi & Branding Publik Landing Page serta Pembaruan Super Admin

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { SettingsService } from '../services/settings.service.js';
import { requireAdminAuth } from '../middleware/auth.middleware.js';
import { sendSuccess } from '../middleware/error.middleware.js';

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
  eventPackages: z.any().optional(),
  pageBuilderLanding: z.any().optional(),
  pageBuilderGallery: z.any().optional(),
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
