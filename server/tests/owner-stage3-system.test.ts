// tests/owner-stage3-system.test.ts
// Verifikasi Tahap 3 (/gaskanpertahap Owner Portal): Update Profil Owner (username/email), AuditLog API, & RBAC Isolation (100% Offline)

import { describe, it, expect, beforeEach } from 'vitest';
import Fastify from 'fastify';
import { reloadEnv } from '../src/config/env.js';
import { hashPin, signAdminToken, signCustomToken } from '../src/utils/auth.util.js';
import { globalErrorHandler } from '../src/middleware/error.middleware.js';
import { adminAuthRoutes } from '../src/routes/admin-auth.routes.js';
import { ownerRoutes } from '../src/routes/owner.routes.js';

process.env['DATABASE_URL'] = 'postgresql://postgres:postgres@localhost:5432/minjaphotobooth';
process.env['JWT_SECRET'] = 'test-secret-key-that-is-at-least-32-chars-long';
process.env['NODE_ENV'] = 'test';
reloadEnv();

describe('Owner Stage 3 System Governance & Security API (100% Offline)', () => {
  beforeEach(() => {
    reloadEnv();
  });

  it('1. PATCH /api/admin/profile memverifikasi password saat ini, tolak duplikat (409), & update username/email + AuditLog', async () => {
    const passHash = await hashPin('secret123');
    const admins = [
      {
        id: 'adm-1',
        username: 'owner_lama',
        email: 'lama@minja.my.id',
        passwordHash: passHash,
        lastLoginAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        id: 'adm-2',
        username: 'taken_admin',
        email: 'taken@minja.my.id',
        passwordHash: passHash,
        lastLoginAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ];
    const auditLogs: any[] = [];

    const app = Fastify();
    app.setErrorHandler(globalErrorHandler);
    app.decorate('prisma', {
      admin: {
        findUnique: async ({ where }: any) => admins.find((a) => a.id === where.id) || null,
        findFirst: async ({ where }: any) =>
          admins.find(
            (a) =>
              a.id !== where.NOT?.id &&
              ((where.username && a.username === where.username) || (where.email && a.email === where.email))
          ) || null,
        update: async ({ where, data }: any) => {
          const target = admins.find((a) => a.id === where.id)!;
          Object.assign(target, data, { updatedAt: new Date() });
          return {
            id: target.id,
            username: target.username,
            email: target.email,
            lastLoginAt: target.lastLoginAt,
            createdAt: target.createdAt,
            updatedAt: target.updatedAt,
          };
        },
      },
      auditLog: {
        create: async ({ data }: any) => {
          auditLogs.push(data);
          return data;
        },
      },
    } as any);
    await app.register(adminAuthRoutes);

    const { token } = signAdminToken('adm-1', 'owner');

    // Wrong currentPassword -> 401
    const badPass = await app.inject({
      method: 'PATCH',
      url: '/api/admin/profile',
      headers: { Authorization: `Bearer ${token}` },
      payload: { username: 'owner_baru', currentPassword: 'wrongpassword' },
    });
    expect(badPass.statusCode).toBe(401);

    // Duplicate username -> 409
    const dupUser = await app.inject({
      method: 'PATCH',
      url: '/api/admin/profile',
      headers: { Authorization: `Bearer ${token}` },
      payload: { username: 'taken_admin', currentPassword: 'secret123' },
    });
    expect(dupUser.statusCode).toBe(409);

    // Valid update -> 200 & AuditLog recorded
    const ok = await app.inject({
      method: 'PATCH',
      url: '/api/admin/profile',
      headers: { Authorization: `Bearer ${token}` },
      payload: {
        username: 'Owner_Baru',
        email: 'BARU@minja.my.id',
        currentPassword: 'secret123',
      },
    });
    expect(ok.statusCode).toBe(200);
    const body = ok.json();
    expect(body.data.username).toBe('owner_baru');
    expect(body.data.email).toBe('baru@minja.my.id');
    expect(auditLogs.some((l) => l.action === 'ADMIN_PROFILE_UPDATED')).toBe(true);

    await app.close();
  });

  it('2. GET /api/owner/audit-logs menegakkan hak akses Owner (403 untuk Partner) & mendukung filter aksi', async () => {
    const sampleLogs = [
      {
        id: 'log-1',
        adminId: 'adm-1',
        action: 'ADMIN_LOGIN_SUCCESS',
        details: { expiresAt: '2026-11-24T12:00:00Z' },
        ipAddress: '127.0.0.1',
        createdAt: new Date('2026-11-24T09:00:00Z'),
        admin: { id: 'adm-1', username: 'owner_baru', email: 'baru@minja.my.id' },
      },
      {
        id: 'log-2',
        adminId: 'adm-1',
        action: 'PARTNER_DELETED',
        details: { partnerName: 'Mitra Lama' },
        ipAddress: '10.0.0.5',
        createdAt: new Date('2026-11-24T08:00:00Z'),
        admin: { id: 'adm-1', username: 'owner_baru', email: 'baru@minja.my.id' },
      },
    ];

    const app = Fastify();
    app.setErrorHandler(globalErrorHandler);
    app.decorate('prisma', {
      auditLog: {
        count: async ({ where }: any) =>
          sampleLogs.filter((l) => (!where.action || l.action === where.action)).length,
        findMany: async ({ where }: any) =>
          sampleLogs.filter((l) => (!where.action || l.action === where.action)),
      },
    } as any);
    await app.register(ownerRoutes);

    const partnerToken = signCustomToken({
      sub: 'p1',
      partnerId: 'p1',
      role: 'partner',
      expiresIn: '1h',
    }).token;
    const forbidden = await app.inject({
      method: 'GET',
      url: '/api/owner/audit-logs',
      headers: { Authorization: `Bearer ${partnerToken}` },
    });
    expect(forbidden.statusCode).toBe(403);

    const { token: ownerToken } = signAdminToken('adm-1', 'owner');
    const filtered = await app.inject({
      method: 'GET',
      url: '/api/owner/audit-logs?action=PARTNER_DELETED',
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    expect(filtered.statusCode).toBe(200);
    const data = filtered.json().data;
    expect(data.total).toBe(1);
    expect(data.items[0].action).toBe('PARTNER_DELETED');
    expect(data.items[0].adminUsername).toBe('owner_baru');

    await app.close();
  });
});

