// src/utils/auth.util.ts
// Utility autentikasi: Argon2id hashing & JWT token management
// Sesuai SECURITY.md §2.2 & §2.4

import argon2 from 'argon2';
import jwt from 'jsonwebtoken';
import { getEnv } from '../config/env.js';

/**
 * Parameter Argon2id sesuai rekomendasi OWASP & SECURITY.md §2.2
 */
const ARGON2_CONFIG: argon2.HashOptions & { raw?: false } = {
  type: argon2.argon2id,
  memoryCost: 65536, // 64 MB
  timeCost: 3,       // 3 iterasi
  parallelism: 4,
  hashLength: 32,
  raw: false,
};

/**
 * Hash PIN menggunakan Argon2id
 */
export async function hashPin(pin: string): Promise<string> {
  return argon2.hash(pin, ARGON2_CONFIG);
}

/**
 * Verifikasi PIN input dengan hash yang tersimpan
 */
export async function verifyPin(pin: string, hash: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, pin);
  } catch {
    return false;
  }
}

/**
 * Menghitung status lockout bertahap sesuai standar keamanan bertingkat:
 * - 3x salah: Kunci 1 Menit (Tier 1)
 * - 5x salah: Kunci 5 Menit (Tier 2)
 * - 6x salah ke atas: Kunci 60 Menit (Tier 3)
 */
export function calculateGraduatedLockout(attempts: number): { minutes: number; lockedUntil: Date } | null {
  const now = Date.now();
  if (attempts >= 6) {
    return { minutes: 60, lockedUntil: new Date(now + 60 * 60 * 1000) };
  }
  if (attempts >= 5) {
    return { minutes: 5, lockedUntil: new Date(now + 5 * 60 * 1000) };
  }
  if (attempts >= 3) {
    return { minutes: 1, lockedUntil: new Date(now + 1 * 60 * 1000) };
  }
  return null;
}

export type UserRole = 'admin' | 'owner' | 'partner' | 'operator';

export interface AdminJwtPayload {
  sub: string;
  role: UserRole;
  iss: string;
  partnerId?: string;
  kioskId?: string;
}

/**
 * Terbitkan JWT untuk sesi admin/owner (otoritas tertinggi Owner)
 */
export function signAdminToken(adminId: string, role: UserRole = 'owner'): { token: string; expiresAt: string } {
  return signCustomToken({
    sub: adminId,
    role,
    expiresIn: '4h',
  });
}

export interface SignTokenOptions {
  sub: string;
  role: UserRole;
  partnerId?: string;
  kioskId?: string;
  expiresIn?: string;
}

/**
 * Terbitkan JWT untuk sesi beraneka peran (Admin, Owner, Partner, Operator)
 */
export function signCustomToken(options: SignTokenOptions): { token: string; expiresAt: string } {
  const env = getEnv();
  const expiresIn = options.expiresIn || '8h';

  // Estimasi expiresAt
  const hoursMatch = expiresIn.match(/^(\d+)h$/);
  const hours = hoursMatch && hoursMatch[1] ? parseInt(hoursMatch[1], 10) : 8;
  const expiresAt = new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();

  const token = jwt.sign(
    {
      sub: options.sub,
      role: options.role,
      ...(options.partnerId ? { partnerId: options.partnerId } : {}),
      ...(options.kioskId ? { kioskId: options.kioskId } : {}),
    },
    env.JWT_SECRET,
    {
      algorithm: 'HS256',
      expiresIn: (options.expiresIn || '8h') as any,
      issuer: 'minjaphotobooth',
    }
  );

  return { token, expiresAt };
}

/**
 * Verifikasi JWT token admin / user RBAC
 */
export function verifyAdminToken(token: string): AdminJwtPayload | null {
  try {
    const env = getEnv();
    const decoded = jwt.verify(token, env.JWT_SECRET, {
      algorithms: ['HS256'],
      issuer: 'minjaphotobooth',
    }) as AdminJwtPayload;

    return decoded;
  } catch {
    return null;
  }
}

