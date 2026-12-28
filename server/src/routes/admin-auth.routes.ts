// src/routes/admin-auth.routes.ts
// Route handler untuk Autentikasi Super Admin Portal (Username & Password)

import type { FastifyInstance } from 'fastify';
import { AdminAuthService } from '../services/admin-auth.service.js';
import { adminLoginSchema, adminChangePasswordSchema, adminUpdateProfileSchema } from '../schemas/admin.schema.js';
import { requireAdminAuth } from '../middleware/auth.middleware.js';
import { createRateLimiter } from '../middleware/rateLimit.middleware.js';
import { sendSuccess } from '../middleware/error.middleware.js';
import { logAuditEvent } from '../services/audit.service.js';

export async function adminAuthRoutes(app: FastifyInstance): Promise<void> {
  const authService = new AdminAuthService(app.prisma);
  const adminLoginRateLimiter = createRateLimiter({
    max: 15,
    timeWindowMs: 60 * 1000,
    keyPrefix: 'admin-login',
    message: 'Terlalu banyak percobaan login Admin. Silakan tunggu 1 menit.',
  });

  /**
   * POST /api/admin/login
   * Verifikasi Username & Password Super Admin, terbitkan JWT
   */
  app.post('/api/admin/login', { preHandler: [adminLoginRateLimiter] }, async (request, reply) => {
    const body = adminLoginSchema.parse(request.body);
    const result = await authService.login(
      {
        username: body.username,
        password: body.password,
      },
      request.ip,
      request.headers['user-agent']
    );
    sendSuccess(reply, result);
  });

  /**
   * POST /api/admin/logout
   * Logout admin & catat audit log
   */
  app.post(
    '/api/admin/logout',
    { preHandler: [requireAdminAuth] },
    async (request, reply) => {
      const adminId = request.admin?.sub;
      await logAuditEvent(app.prisma, {
        action: 'ADMIN_LOGOUT',
        adminId,
        ipAddress: request.ip,
        userAgent: request.headers['user-agent'],
      });

      sendSuccess(reply, { message: 'Logout berhasil' });
    }
  );

  /**
   * GET /api/admin/me
   * Profil admin yang sedang login
   */
  app.get(
    '/api/admin/me',
    { preHandler: [requireAdminAuth] },
    async (request, reply) => {
      const adminId = request.admin!.sub;
      const profile = await authService.getMe(adminId);
      sendSuccess(reply, profile);
    }
  );

  /**
   * PATCH /api/admin/profile
   * Ubah Username / Email login Super Admin
   */
  app.patch('/api/admin/profile', { preHandler: [requireAdminAuth] }, async (request, reply) => {
    const body = adminUpdateProfileSchema.parse(request.body);
    const adminId = request.admin!.sub;
    const updated = await authService.updateProfile(adminId, body, request.ip);
    sendSuccess(reply, updated);
  });

  /**
   * PUT /api/admin/password
   * Ubah Password Super Admin
   */
  app.put('/api/admin/password', { preHandler: [requireAdminAuth] }, async (request, reply) => {
    const body = adminChangePasswordSchema.parse(request.body);
    const adminId = request.admin!.sub;

    const result = await authService.changePassword(
      adminId,
      body.currentPassword,
      body.newPassword,
      request.ip
    );
    sendSuccess(reply, result);
  });
}
