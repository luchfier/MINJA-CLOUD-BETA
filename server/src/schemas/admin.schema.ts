// src/schemas/admin.schema.ts
// Zod schemas untuk autentikasi Super Admin Web Portal (Username & Password)

import { z } from 'zod';

export const adminLoginSchema = z.object({
  username: z.string().trim().min(3, 'Username atau email minimal 3 karakter').max(100),
  password: z.string().min(4, 'Password minimal 4 karakter'),
});

export const adminChangePasswordSchema = z.object({
  currentPassword: z.string().min(4, 'Password saat ini minimal 4 karakter'),
  newPassword: z.string().min(6, 'Password baru minimal 6 karakter'),
});

export const adminUpdateProfileSchema = z.object({
  username: z.string().trim().min(3, 'Username minimal 3 karakter').max(60).optional(),
  email: z.string().trim().email('Format email tidak valid').nullable().optional(),
  currentPassword: z.string().min(4, 'Password saat ini wajib diisi untuk verifikasi'),
});
