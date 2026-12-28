// tests/auth.test.ts
// Unit tests untuk Autentikasi Argon2id, JWT, Schema Portal Web & Pemblokiran Legacy PIN Routes

import { describe, it, expect } from 'vitest';
import Fastify from 'fastify';
import { hashPin, verifyPin, signAdminToken, verifyAdminToken } from '../src/utils/auth.util.js';
import { adminLoginSchema, adminChangePasswordSchema } from '../src/schemas/admin.schema.js';
import { adminAuthRoutes } from '../src/routes/admin-auth.routes.js';
import { globalErrorHandler } from '../src/middleware/error.middleware.js';
import { loadEnv } from '../src/config/env.js';

process.env['DATABASE_URL'] = process.env['DATABASE_URL'] || 'postgresql://localhost:5432/minjaphotobooth_test';
process.env['JWT_SECRET'] = 'test-secret-key-that-is-at-least-32-chars-long';
process.env['BOOTH_API_KEY'] = 'test-booth-key';
process.env['NODE_ENV'] = 'test';
process.env['LOG_LEVEL'] = 'silent';

loadEnv();

describe('Auth Utilities (Argon2id & JWT)', () => {
  it('should hash password/PIN with Argon2id and verify correctly', async () => {
    const secret = 'SuperSecretPass123!';
    const hash = await hashPin(secret);

    expect(hash).toBeDefined();
    expect(hash.startsWith('$argon2id$')).toBe(true);

    expect(await verifyPin(secret, hash)).toBe(true);
    expect(await verifyPin('WrongPass', hash)).toBe(false);
  });

  it('should sign and verify admin JWT token', () => {
    const adminId = 'admin_test_123';
    const { token, expiresAt } = signAdminToken(adminId);

    expect(token).toBeDefined();
    expect(typeof token).toBe('string');
    expect(expiresAt).toBeDefined();

    const decoded = verifyAdminToken(token);
    expect(decoded).not.toBeNull();
    expect(decoded?.sub).toBe(adminId);
    expect(['owner', 'admin']).toContain(decoded?.role);
    expect(decoded?.iss).toBe('minjaphotobooth');
  });

  it('should reject invalid JWT token', () => {
    const decoded = verifyAdminToken('invalid-token-string');
    expect(decoded).toBeNull();
  });
});

describe('Portal Admin Auth Schema & Route Cleanup', () => {
  it('requires username & password and rejects legacy kiosk PIN-only login', () => {
    expect(() =>
      adminLoginSchema.parse({ username: 'owner', password: 'password123' })
    ).not.toThrow();

    expect(() => adminLoginSchema.parse({ pin: '123456' })).toThrow();
    expect(() => adminLoginSchema.parse({ username: 'ab', password: 'password123' })).toThrow();
    expect(() => adminLoginSchema.parse({ username: 'owner', password: '123' })).toThrow();
  });

  it('validates adminChangePasswordSchema without legacy PIN fields', () => {
    expect(() =>
      adminChangePasswordSchema.parse({ currentPassword: 'oldPass', newPassword: 'newStrongPassword' })
    ).not.toThrow();

    expect(() =>
      adminChangePasswordSchema.parse({ currentPin: '123456', newPin: '654321' })
    ).toThrow();
    expect(() =>
      adminChangePasswordSchema.parse({ currentPassword: 'oldPass', newPassword: '123' })
    ).toThrow();
  });

  it('returns 404 for removed legacy /api/admin/pin and /api/admin/change-pin routes', async () => {
    const app = Fastify();
    app.setErrorHandler(globalErrorHandler);
    app.decorate('prisma', {} as any);
    await app.register(adminAuthRoutes);

    const putPin = await app.inject({ method: 'PUT', url: '/api/admin/pin', payload: {} });
    const postChangePin = await app.inject({ method: 'POST', url: '/api/admin/change-pin', payload: {} });

    expect(putPin.statusCode).toBe(404);
    expect(postChangePin.statusCode).toBe(404);

    await app.close();
  });
});
