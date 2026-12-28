// src/services/admin-auth.service.ts
// Service autentikasi Super Admin Portal: login, ubah password, proteksi lockout bertahap

import type { PrismaClient } from '@prisma/client';
import { AppError, ErrorCode } from '../types/common.types.js';
import { hashPin, verifyPin, signAdminToken, calculateGraduatedLockout } from '../utils/auth.util.js';
import { logAuditEvent } from './audit.service.js';

export class AdminAuthService {
  constructor(private prisma: PrismaClient) {}

  /**
   * Login Super Admin dengan validasi Username/Email + Password & proteksi lockout bertahap
   */
  async login(
    input: { username: string; password: string },
    ipAddress?: string,
    userAgent?: string
  ) {
    const normalizedUsername = input.username.trim().toLowerCase();
    const password = input.password.trim();

    const admin = await this.prisma.admin.findFirst({
      where: {
        OR: [
          { username: normalizedUsername },
          { email: normalizedUsername },
        ],
      },
    });

    if (!admin) {
      throw new AppError(
        401,
        ErrorCode.UNAUTHORIZED,
        'Username atau password Super Admin salah.'
      );
    }

    const now = new Date();

    // 1. Cek status lockout
    if (admin.lockedUntil && admin.lockedUntil > now) {
      const remainingMinutes = Math.ceil(
        (admin.lockedUntil.getTime() - now.getTime()) / (60 * 1000)
      );

      await logAuditEvent(this.prisma, {
        action: 'ADMIN_LOGIN_REJECTED_LOCKED',
        adminId: admin.id,
        ipAddress,
        userAgent,
        details: { remainingMinutes, lockedUntil: admin.lockedUntil.toISOString() },
      });

      throw new AppError(
        423,
        ErrorCode.ADMIN_LOCKED_OUT,
        `Akun admin terkunci karena terlalu banyak percobaan salah. Coba lagi dalam ${remainingMinutes} menit.`,
        { lockedUntil: admin.lockedUntil.toISOString(), remainingMinutes }
      );
    }

    // 2. Verifikasi Password menggunakan Argon2id
    const isValid = await verifyPin(password, admin.passwordHash);

    if (!isValid) {
      const newAttempts = admin.failedAttempts + 1;
      const lockoutTier = calculateGraduatedLockout(newAttempts);
      const lockedUntil = lockoutTier ? lockoutTier.lockedUntil : null;

      await this.prisma.admin.update({
        where: { id: admin.id },
        data: {
          failedAttempts: newAttempts,
          lockedUntil,
        },
      });

      if (lockoutTier && lockedUntil) {
        await logAuditEvent(this.prisma, {
          action: 'ADMIN_LOCKED_OUT',
          adminId: admin.id,
          ipAddress,
          userAgent,
          details: { failedAttempts: newAttempts, lockedUntil: lockedUntil.toISOString(), minutes: lockoutTier.minutes },
        });

        throw new AppError(
          423,
          ErrorCode.ADMIN_LOCKED_OUT,
          `Password salah ${newAttempts} kali berturut-turut. Akun dikunci sementara selama ${lockoutTier.minutes} menit demi keamanan.`,
          { lockedUntil: lockedUntil.toISOString(), remainingMinutes: lockoutTier.minutes }
        );
      }

      const remainingAttempts = Math.max(1, 3 - newAttempts);

      await logAuditEvent(this.prisma, {
        action: 'ADMIN_LOGIN_FAILED',
        adminId: admin.id,
        ipAddress,
        userAgent,
        details: { failedAttempts: newAttempts, remainingAttempts },
      });

      throw new AppError(
        401,
        ErrorCode.UNAUTHORIZED,
        `Password salah. Sisa percobaan: ${remainingAttempts} kali sebelum dikunci.`,
        { remainingAttempts }
      );
    }

    // 3. Login berhasil — reset percobaan gagal & update waktu login
    await this.prisma.admin.update({
      where: { id: admin.id },
      data: {
        failedAttempts: 0,
        lockedUntil: null,
        lastLoginAt: now,
      },
    });

    const { token, expiresAt } = signAdminToken(admin.id);

    await logAuditEvent(this.prisma, {
      action: 'ADMIN_LOGIN_SUCCESS',
      adminId: admin.id,
      ipAddress,
      userAgent,
      details: { expiresAt },
    });

    return {
      token,
      expiresAt,
      admin: {
        id: admin.id,
        username: admin.username,
        email: admin.email,
      },
    };
  }

  /**
   * Mengubah Password Super Admin
   */
  async changePassword(adminId: string, currentPassword: string, newPassword: string, ipAddress?: string) {
    const admin = await this.prisma.admin.findUnique({
      where: { id: adminId },
    });

    if (!admin) {
      throw new AppError(404, ErrorCode.NOT_FOUND, 'Admin tidak ditemukan');
    }

    const isCurrentValid = await verifyPin(currentPassword, admin.passwordHash);
    if (!isCurrentValid) {
      throw new AppError(
        400,
        ErrorCode.UNAUTHORIZED,
        'Password saat ini tidak valid. Verifikasi gagal.'
      );
    }

    if (!newPassword || newPassword.length < 6) {
      throw new AppError(
        400,
        ErrorCode.VALIDATION_ERROR,
        'Password baru minimal harus 6 karakter.'
      );
    }

    const newHash = await hashPin(newPassword);

    await this.prisma.admin.update({
      where: { id: admin.id },
      data: {
        passwordHash: newHash,
        failedAttempts: 0,
        lockedUntil: null,
      },
    });

    await logAuditEvent(this.prisma, {
      action: 'ADMIN_PASSWORD_CHANGED',
      adminId: admin.id,
      ipAddress,
      details: { timestamp: new Date().toISOString() },
    });

    return { message: 'Password Super Admin berhasil diperbarui' };
  }

  /**
   * Dapatkan profil admin saat ini
   */
  async getMe(adminId: string) {
    const admin = await this.prisma.admin.findUnique({
      where: { id: adminId },
      select: {
        id: true,
        username: true,
        email: true,
        lastLoginAt: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    if (!admin) {
      throw new AppError(404, ErrorCode.NOT_FOUND, 'Admin tidak ditemukan');
    }

    return admin;
  }

  /**
   * Memperbarui username / email login Super Admin dengan verifikasi password saat ini
   */
  async updateProfile(
    adminId: string,
    input: { username?: string; email?: string | null; currentPassword: string },
    ipAddress?: string
  ) {
    const admin = await this.prisma.admin.findUnique({ where: { id: adminId } });
    if (!admin) {
      throw new AppError(404, ErrorCode.NOT_FOUND, 'Admin tidak ditemukan');
    }

    const isPasswordValid = await verifyPin(input.currentPassword, admin.passwordHash);
    if (!isPasswordValid) {
      throw new AppError(
        401,
        ErrorCode.UNAUTHORIZED,
        'Password saat ini tidak valid. Verifikasi perubahan kredensial gagal.'
      );
    }

    const data: Record<string, any> = {};
    if (input.username !== undefined) {
      const nextUsername = input.username.trim().toLowerCase();
      if (nextUsername.length < 3) {
        throw new AppError(400, ErrorCode.VALIDATION_ERROR, 'Username minimal 3 karakter.');
      }
      if (nextUsername !== admin.username) {
        const conflict = await this.prisma.admin.findFirst({
          where: { username: nextUsername, NOT: { id: admin.id } },
        });
        if (conflict) {
          throw new AppError(409, ErrorCode.CONFLICT, 'Username sudah digunakan akun lain.');
        }
        data.username = nextUsername;
      }
    }

    if (input.email !== undefined) {
      const nextEmail = input.email ? input.email.trim().toLowerCase() : null;
      if (nextEmail !== admin.email) {
        if (nextEmail) {
          const emailConflict = await this.prisma.admin.findFirst({
            where: { email: nextEmail, NOT: { id: admin.id } },
          });
          if (emailConflict) {
            throw new AppError(409, ErrorCode.CONFLICT, 'Email sudah digunakan akun lain.');
          }
        }
        data.email = nextEmail;
      }
    }

    const updated =
      Object.keys(data).length > 0
        ? await this.prisma.admin.update({
            where: { id: admin.id },
            data,
            select: {
              id: true,
              username: true,
              email: true,
              lastLoginAt: true,
              createdAt: true,
              updatedAt: true,
            },
          })
        : {
            id: admin.id,
            username: admin.username,
            email: admin.email,
            lastLoginAt: admin.lastLoginAt,
            createdAt: admin.createdAt,
            updatedAt: admin.updatedAt,
          };

    await logAuditEvent(this.prisma, {
      action: 'ADMIN_PROFILE_UPDATED',
      adminId: admin.id,
      ipAddress,
      details: {
        usernameChanged: Boolean(data.username),
        emailChanged: data.email !== undefined,
      },
    });

    return updated;
  }
}
