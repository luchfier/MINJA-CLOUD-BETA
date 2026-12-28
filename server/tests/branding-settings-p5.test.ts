// tests/branding-settings-p5.test.ts
// Verifikasi Tahap 5: Public Settings Branding, File Branding Cleanup & Operator Recent Sessions (100% Offline)

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, afterEach } from 'vitest';
import Fastify from 'fastify';
import { settingsRoutes } from '../src/routes/settings.routes.js';
import {
  SettingsService,
  persistBrandingFile,
  cleanupOldBrandingFile,
} from '../src/services/settings.service.js';
import { OperatorService } from '../src/services/operator.service.js';
import { globalErrorHandler } from '../src/middleware/error.middleware.js';
import { reloadEnv } from '../src/config/env.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const BRANDING_DIR = path.resolve(__dirname, '../storage/branding');

process.env['DATABASE_URL'] = 'postgresql://postgres:postgres@localhost:5432/minjaphotobooth';
process.env['JWT_SECRET'] = 'test-secret-key-that-is-at-least-32-chars-long';
process.env['BOOTH_API_KEY'] = 'test-booth-key';
process.env['NODE_ENV'] = 'test';
process.env['LOG_LEVEL'] = 'silent';
reloadEnv();

const SAMPLE_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

describe('Tahap 5: Settings Public Route, Branding Storage & Schema Cleanup', () => {
  const createdFiles: string[] = [];

  afterEach(async () => {
    SettingsService.clearCache();
    for (const rel of createdFiles.splice(0, createdFiles.length)) {
      const target = path.join(BRANDING_DIR, path.basename(rel));
      if (fs.existsSync(target)) {
        await fs.promises.unlink(target).catch(() => {});
      }
    }
  });

  it('GET /api/settings returns public branding without kiosk hardware/runtime fields', async () => {
    SettingsService.clearCache();
    const app = Fastify();
    app.setErrorHandler(globalErrorHandler);
    app.decorate('prisma', {
      settings: {
        findFirst: async () => ({
          id: 'set-1',
          boothName: 'Minja Studio',
          brandTitle: 'Minja Cloud',
          welcomeText: 'Welcome',
          primaryColor: '#F59E0B',
          secondaryColor: '#38BDF8',
          logoUrl: '/storage/branding/logo.png',
          wallpaperUrl: null,
          emailDeliveryEnabled: true,
          galleryEnabled: true,
          livePhotoEnabled: true,
          whatsappNumber: '6281321699090',
          instagramHandle: '@minjabooth',
          studioAddress: 'Jakarta',
          promoHeadline: 'Headline',
          promoSubheadline: 'Subheadline',
          eventPackages: null,
          pageBuilderLanding: null,
          pageBuilderGallery: null,
          customCss: '{"backgroundBlur":12}',
        }),
      },
    } as any);

    await app.register(settingsRoutes);
    const res = await app.inject({ method: 'GET', url: '/api/settings' });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(body.data.boothName).toBe('Minja Studio');
    expect(body.data.customCss).toBe('');
    expect(body.data.maintenanceMode).toBeUndefined();
    expect(body.data.attractVideoUrl).toBeUndefined();
    expect(body.data.backgroundBlur).toBeUndefined();
    await app.close();
  });

  it('persistBrandingFile saves Base64 image to disk and cleanupOldBrandingFile deletes it', async () => {
    const savedRel = await persistBrandingFile(SAMPLE_PNG, 'logo');
    expect(savedRel).toMatch(/^\/storage\/branding\/logo_.*\.png$/);
    createdFiles.push(savedRel!);

    const physical = path.join(BRANDING_DIR, path.basename(savedRel!));
    expect(fs.existsSync(physical)).toBe(true);

    await cleanupOldBrandingFile(savedRel, null);
    expect(fs.existsSync(physical)).toBe(false);
  });

  it('OperatorService.getRecentSessions works without Template relation or Photo.localFilePath', async () => {
    let capturedInclude: any = null;
    const svc = new OperatorService({
      operator: {
        findUnique: async () => ({ id: 'op-1', kioskId: 'k-1', partnerId: 'p-1' }),
      },
      session: {
        findMany: async ({ include }: any) => {
          capturedInclude = include;
          return [
            {
              id: 'MJA-20261118-0001',
              totalPrice: 35000,
              basePrice: 35000,
              totalPrints: 2,
              photosPrinted: 2,
              createdAt: new Date(),
              package: { id: 'pkg-1', name: 'Studio' },
              payments: [],
              accessCode: null,
              photos: [{ id: 'ph-1', storageUrl: 'https://tampung.minja.my.id/MJA-20261118-0001/design_1.jpg' }],
            },
          ];
        },
      },
    } as any);

    const sessions = await svc.getRecentSessions('op-1', 5);
    expect(capturedInclude.template).toBeUndefined();
    expect(capturedInclude.photos.select.localFilePath).toBeUndefined();
    expect(sessions[0].templateName).toBe('Template Standar');
    expect(sessions[0].templateThumbnail).toBeNull();
  });
});

