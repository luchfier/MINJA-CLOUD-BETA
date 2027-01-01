import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import Fastify from 'fastify';
import { globalErrorHandler } from '../src/middleware/error.middleware.js';
import { invalidateBoothAuthCache } from '../src/middleware/auth.middleware.js';
import { reloadEnv } from '../src/config/env.js';
import { signAdminToken } from '../src/utils/auth.util.js';
import { kioskRoutes } from '../src/routes/kiosk.routes.js';
import { ownerRoutes } from '../src/routes/owner.routes.js';
import { ReleaseService, releaseService, type KioskReleaseManifest } from '../src/services/release.service.js';

process.env['DATABASE_URL'] = 'postgresql://postgres:postgres@localhost:5432/minjaphotobooth';
process.env['JWT_SECRET'] = 'test-secret-key-that-is-at-least-32-chars-long';
process.env['S3_BUCKET_NAME'] = 'minjaphotobooth';
process.env['R2_RELEASE_BUCKET_NAME'] = 'minja-releases';
process.env['NODE_ENV'] = 'test';
process.env['LOG_LEVEL'] = 'silent';
reloadEnv();

const SAMPLE_MANIFEST: KioskReleaseManifest = {
  schemaVersion: 1,
  channel: 'stable',
  version: '0.8.0-beta.2',
  releasedAt: '2027-01-02T00:00:00.000Z',
  mandatory: false,
  minCloudVersion: '0.8.0-beta.1',
  fileName: 'Minja Photobooth Setup 0.8.0-beta.2.exe',
  r2Key: 'releases/stable/Minja-Photobooth-Setup-0.8.0-beta.2.exe',
  sizeBytes: 108172340,
  sha512: 'a'.repeat(128),
  changelog: ['Fix Canon Live Photo', 'Optimasi slideshow 0.35s'],
  signature: 'fakeBase64SignatureForRouteTest==',
};

describe('Kiosk OTA Release Endpoints (Zero-Egress RAM Cache + Private R2 Bucket)', () => {
  beforeEach(() => {
    invalidateBoothAuthCache();
    releaseService.invalidateCache();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    releaseService.resetProviderForTesting();
    invalidateBoothAuthCache();
  });

  it('resolves R2_RELEASE_BUCKET_NAME first and falls back to S3_BUCKET_NAME when unset', () => {
    process.env['R2_RELEASE_BUCKET_NAME'] = 'minja-releases';
    reloadEnv();
    const svcCustom = new ReleaseService();
    expect(svcCustom.getReleaseBucketName()).toBe('minja-releases');

    process.env['R2_RELEASE_BUCKET_NAME'] = '';
    reloadEnv();
    const svcFallback = new ReleaseService();
    expect(svcFallback.getReleaseBucketName()).toBe('minjaphotobooth');

    process.env['R2_RELEASE_BUCKET_NAME'] = 'minja-releases';
    reloadEnv();
  });

  it('caches R2 latest.json in RAM (60s TTL, 0 Prisma queries on cache hit), enforces auth/channel, signs 10m R2 URL, and invalidates on owner notify', async () => {
    let r2GetManifestCalls = 0;
    let r2PresignCalls = 0;
    let prismaKioskLookups = 0;

    releaseService.setProviderForTesting({
      async fetchManifestJson(bucket, key) {
        r2GetManifestCalls += 1;
        expect(bucket).toBe('minja-releases');
        expect(key).toBe('releases/stable/latest.json');
        return JSON.stringify(SAMPLE_MANIFEST);
      },
      async createPresignedDownloadUrl(bucket, key, expiresInSeconds) {
        r2PresignCalls += 1;
        expect(bucket).toBe('minja-releases');
        expect(key).toBe(SAMPLE_MANIFEST.r2Key);
        expect(expiresInSeconds).toBe(600);
        return `https://r2.example.com/${bucket}/${key}?X-Amz-Expires=600`;
      },
    });

    const app = Fastify();
    app.setErrorHandler(globalErrorHandler);
    app.decorate('prisma', {
      kiosk: {
        findUnique: async ({ where }: any) => {
          prismaKioskLookups += 1;
          if (where?.apiKey === 'mja_kiosk_valid_key_123') {
            return {
              id: 'kiosk-1',
              code: 'MJA01',
              name: 'Booth Utama',
              partnerId: 'partner-1',
              isLocked: false,
            };
          }
          return null;
        },
      },
    } as any);

    await app.register(kioskRoutes);
    await app.register(ownerRoutes);

    // 1. Missing x-booth-key -> 401
    const unauth = await app.inject({
      method: 'GET',
      url: '/api/kiosk/release/latest?channel=stable',
    });
    expect(unauth.statusCode).toBe(401);

    // 2. Invalid channel -> 400
    const badChannel = await app.inject({
      method: 'GET',
      url: '/api/kiosk/release/latest?channel=nightly',
      headers: { 'x-booth-key': 'mja_kiosk_valid_key_123' },
    });
    expect(badChannel.statusCode).toBe(400);

    // 3. First valid request -> hits R2 once
    const first = await app.inject({
      method: 'GET',
      url: '/api/kiosk/release/latest?channel=stable',
      headers: { 'x-booth-key': 'mja_kiosk_valid_key_123' },
    });
    expect(first.statusCode).toBe(200);
    const firstBody = first.json();
    expect(firstBody.success).toBe(true);
    expect(firstBody.data.manifest.version).toBe('0.8.0-beta.2');
    expect(firstBody.data.cloudVersion).toMatch(/^\d+\.\d+\.\d+/);
    expect(r2GetManifestCalls).toBe(1);
    const lookupsAfterFirst = prismaKioskLookups;

    // 4. Second valid request within 60s -> hits RAM cache (0 extra R2 reads, 0 extra Prisma queries!)
    const second = await app.inject({
      method: 'GET',
      url: '/api/kiosk/release/latest?channel=stable',
      headers: { 'x-booth-key': 'mja_kiosk_valid_key_123' },
    });
    expect(second.statusCode).toBe(200);
    expect(r2GetManifestCalls).toBe(1);
    expect(prismaKioskLookups).toBe(lookupsAfterFirst);

    // 5. download-url rejects version mismatch -> 409
    const mismatch = await app.inject({
      method: 'POST',
      url: '/api/kiosk/release/download-url',
      headers: { 'x-booth-key': 'mja_kiosk_valid_key_123' },
      payload: { channel: 'stable', version: '0.9.9' },
    });
    expect(mismatch.statusCode).toBe(409);
    expect(r2PresignCalls).toBe(0);

    // 6. download-url returns 10m R2 presigned URL on version match (0 extra Prisma queries)
    const dlOk = await app.inject({
      method: 'POST',
      url: '/api/kiosk/release/download-url',
      headers: { 'x-booth-key': 'mja_kiosk_valid_key_123' },
      payload: { channel: 'stable', version: '0.8.0-beta.2' },
    });
    expect(dlOk.statusCode).toBe(200);
    expect(dlOk.json().data.downloadUrl).toContain('minja-releases/releases/stable/');
    expect(dlOk.json().data.expiresInSeconds).toBe(600);
    expect(r2PresignCalls).toBe(1);
    expect(prismaKioskLookups).toBe(lookupsAfterFirst);

    // 7. Owner notify without JWT -> 401
    const notifyUnauth = await app.inject({
      method: 'POST',
      url: '/api/owner/releases/notify',
      payload: { channel: 'stable', version: '0.8.0-beta.2' },
    });
    expect(notifyUnauth.statusCode).toBe(401);

    // 8. Owner notify with valid JWT -> clears RAM cache so next GET /latest reads R2 again
    const { token: ownerJwt } = signAdminToken('owner-1', 'owner');
    const notifyOk = await app.inject({
      method: 'POST',
      url: '/api/owner/releases/notify',
      headers: { authorization: `Bearer ${ownerJwt}` },
      payload: { channel: 'stable', version: '0.8.0-beta.2' },
    });
    expect(notifyOk.statusCode).toBe(200);
    expect(notifyOk.json().success).toBe(true);

    const third = await app.inject({
      method: 'GET',
      url: '/api/kiosk/release/latest?channel=stable',
      headers: { 'x-booth-key': 'mja_kiosk_valid_key_123' },
    });
    expect(third.statusCode).toBe(200);
    expect(r2GetManifestCalls).toBe(2);

    await app.close();
  });

  it('coalesces concurrent R2 cache-miss reads into 1 R2 GET and rejects unsafe r2Key traversal', async () => {
    let r2Calls = 0;
    const svc = new ReleaseService();
    svc.setProviderForTesting({
      async fetchManifestJson() {
        r2Calls += 1;
        await new Promise((r) => setTimeout(r, 40));
        return JSON.stringify(SAMPLE_MANIFEST);
      },
      async createPresignedDownloadUrl() {
        return 'https://r2.example.com/signed';
      },
    });

    const [a, b, c] = await Promise.all([
      svc.getLatestRelease('stable'),
      svc.getLatestRelease('stable'),
      svc.getLatestRelease('stable'),
    ]);
    expect(r2Calls).toBe(1);
    expect(a.manifest?.version).toBe('0.8.0-beta.2');
    expect(b.manifest?.version).toBe('0.8.0-beta.2');
    expect(c.manifest?.version).toBe('0.8.0-beta.2');

    // Reject path traversal in r2Key
    svc.setProviderForTesting({
      async fetchManifestJson() {
        return JSON.stringify({ ...SAMPLE_MANIFEST, r2Key: 'releases/stable/../evil.exe' });
      },
      async createPresignedDownloadUrl() {
        return 'https://r2.example.com/signed';
      },
    });
    await expect(svc.getLatestRelease('stable')).rejects.toThrow(/tidak valid/i);
  });
});
