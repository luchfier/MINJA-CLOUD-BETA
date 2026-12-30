// src/middleware/auth.middleware.ts
// Middleware autentikasi untuk Admin (JWT) dan Booth (X-Booth-Key)
// Sesuai SECURITY.md §2.1

import type { FastifyReply, FastifyRequest } from 'fastify';
import { AppError } from '../types/common.types.js';
import { ErrorCode } from '../types/common.types.js';
import { verifyAdminToken, type AdminJwtPayload } from '../utils/auth.util.js';
import { getEnv } from '../config/env.js';

declare module 'fastify' {
  interface FastifyRequest {
    admin?: AdminJwtPayload;
    partnerId?: string;
    operatorId?: string;
    kioskId?: string;
    kiosk?: {
      id: string;
      code: string;
      name: string;
      partnerId: string | null;
      isLocked?: boolean;
    };
  }
}

function extractBearerPayload(request: FastifyRequest): AdminJwtPayload {
  const authHeader = request.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new AppError(
      401,
      ErrorCode.UNAUTHORIZED,
      'Akses ditolak: Token autentikasi tidak ditemukan'
    );
  }

  const token = authHeader.substring(7).trim();
  const payload = verifyAdminToken(token);

  if (!payload) {
    throw new AppError(
      401,
      ErrorCode.UNAUTHORIZED,
      'Token autentikasi tidak valid atau telah kedaluwarsa'
    );
  }

  return payload;
}

/**
 * Middleware untuk memverifikasi JWT Bearer Token Admin / Super Admin
 * Menegakkan proteksi otoritas tertinggi (Owner / Admin) terhadap eksploitasi token
 */
export async function requireAdminAuth(
  request: FastifyRequest,
  _reply: FastifyReply
): Promise<void> {
  const payload = extractBearerPayload(request);
  if (payload.role !== 'owner' && payload.role !== 'admin') {
    throw new AppError(
      403,
      ErrorCode.FORBIDDEN,
      'Akses ditolak: Memerlukan hak akses otoritas tertinggi Owner / Super Admin'
    );
  }
  request.admin = payload;
}

/**
 * Middleware untuk Super Admin Master (Pemilik Minja / Owner)
 */
export async function requireSuperAdminAuth(
  request: FastifyRequest,
  _reply: FastifyReply
): Promise<void> {
  const payload = extractBearerPayload(request);
  if (payload.role !== 'owner' && payload.role !== 'admin') {
    throw new AppError(
      403,
      ErrorCode.FORBIDDEN,
      'Akses ditolak: Hanya Owner / Pemilik Sistem yang memiliki izin ke area ini'
    );
  }
  request.admin = payload;
}

export const requireOwnerAuth = requireSuperAdminAuth;

// Cache singkat status aktif Partner & Operator (TTL 60 detik) untuk memangkas query auth berulang ke Supabase
const USER_AUTH_CACHE_TTL_MS = 60_000;
const MAX_USER_AUTH_CACHE_SIZE = 500;
const partnerAuthCache = new Map<string, { isActive: boolean; expiresAt: number }>();
const operatorAuthCache = new Map<
  string,
  { isActive: boolean; partnerActive: boolean; partnerId: string; kioskId: string | null; expiresAt: number }
>();

const portalAuthInvalidators = new Set<
  (filter: { userId?: string; partnerId?: string }) => void
>();

export function registerPortalAuthInvalidator(
  fn: (filter: { userId?: string; partnerId?: string }) => void
): void {
  portalAuthInvalidators.add(fn);
}

export function invalidatePartnerAuthCache(partnerId?: string | null): void {
  if (!partnerId) {
    partnerAuthCache.clear();
    operatorAuthCache.clear();
    return;
  }
  partnerAuthCache.delete(partnerId);
  for (const [opId, entry] of operatorAuthCache.entries()) {
    if (entry.partnerId === partnerId) {
      operatorAuthCache.delete(opId);
    }
  }
  for (const invalidator of portalAuthInvalidators) {
    try {
      invalidator({ partnerId });
    } catch {
      // ignore
    }
  }
}

export function invalidateOperatorAuthCache(operatorId?: string | null): void {
  if (!operatorId) {
    operatorAuthCache.clear();
    return;
  }
  operatorAuthCache.delete(operatorId);
  for (const invalidator of portalAuthInvalidators) {
    try {
      invalidator({ userId: operatorId });
    } catch {
      // ignore
    }
  }
}

/**
 * Helper internal: verifikasi status aktif Partner (reuses partnerAuthCache)
 */
async function assertPartnerActive(prisma: any, partnerId: string): Promise<void> {
  if (typeof prisma?.partner?.findUnique !== 'function') return;
  const now = Date.now();
  const cached = partnerAuthCache.get(partnerId);
  let isActive: boolean | null = null;

  if (cached && cached.expiresAt > now) {
    isActive = cached.isActive;
  } else {
    const partner = await prisma.partner.findUnique({
      where: { id: partnerId },
      select: { id: true, isActive: true },
    });
    isActive = Boolean(partner && partner.isActive);
    if (partnerAuthCache.size >= MAX_USER_AUTH_CACHE_SIZE) {
      const oldest = partnerAuthCache.keys().next().value;
      if (oldest !== undefined) partnerAuthCache.delete(oldest);
    }
    partnerAuthCache.set(partnerId, { isActive, expiresAt: now + USER_AUTH_CACHE_TTL_MS });
  }

  if (!isActive) {
    throw new AppError(
      401,
      ErrorCode.UNAUTHORIZED,
      'Akses ditolak: Akun mitra tidak ditemukan atau telah dinonaktifkan.'
    );
  }
}

/**
 * Helper internal: resolusi status aktif Operator (reuses operatorAuthCache)
 */
async function resolveOperatorState(
  prisma: any,
  operatorId: string
): Promise<{ isActive: boolean; partnerActive: boolean; partnerId: string; kioskId: string | null } | null> {
  const now = Date.now();
  const cached = operatorAuthCache.get(operatorId);
  if (cached && cached.expiresAt > now) {
    return cached;
  }

  const operator = await prisma.operator.findUnique({
    where: { id: operatorId },
    select: {
      id: true,
      isActive: true,
      partnerId: true,
      kioskId: true,
      partner: { select: { isActive: true } },
    },
  });
  if (!operator) return null;

  const entry = {
    isActive: operator.isActive,
    partnerActive: operator.partner ? operator.partner.isActive : true,
    partnerId: operator.partnerId,
    kioskId: operator.kioskId || null,
    expiresAt: now + USER_AUTH_CACHE_TTL_MS,
  };
  if (operatorAuthCache.size >= MAX_USER_AUTH_CACHE_SIZE) {
    const oldest = operatorAuthCache.keys().next().value;
    if (oldest !== undefined) operatorAuthCache.delete(oldest);
  }
  operatorAuthCache.set(operatorId, entry);
  return entry;
}

/**
 * Resolusi principal Portal (owner / partner / operator) dari JWT Bearer untuk tiket WebSocket Realtime.
 * Menggunakan kembali partnerAuthCache & operatorAuthCache agar 0 query berulang ke Supabase.
 */
export async function resolvePortalPrincipal(request: FastifyRequest): Promise<{
  userId: string;
  role: 'owner' | 'partner' | 'operator';
  partnerId: string | null;
  kioskId: string | null;
}> {
  const payload = extractBearerPayload(request);
  const prisma = (request.server as any).prisma;

  if (payload.role === 'owner' || payload.role === 'admin') {
    return {
      userId: payload.sub,
      role: 'owner',
      partnerId: null,
      kioskId: null,
    };
  }

  if (payload.role === 'partner') {
    const partnerId = payload.partnerId || payload.sub;
    await assertPartnerActive(prisma, partnerId);
    return {
      userId: payload.sub,
      role: 'partner',
      partnerId,
      kioskId: null,
    };
  }

  if (payload.role === 'operator') {
    if (typeof prisma?.operator?.findUnique === 'function') {
      const opState = await resolveOperatorState(prisma, payload.sub);
      if (!opState || !opState.isActive || !opState.partnerActive) {
        throw new AppError(
          401,
          ErrorCode.UNAUTHORIZED,
          'Akses ditolak: Akun kasir tidak ditemukan atau telah dinonaktifkan.'
        );
      }
      return {
        userId: payload.sub,
        role: 'operator',
        partnerId: opState.partnerId || payload.partnerId || null,
        kioskId: opState.kioskId || null,
      };
    }
    return {
      userId: payload.sub,
      role: 'operator',
      partnerId: payload.partnerId || null,
      kioskId: payload.kioskId || null,
    };
  }

  throw new AppError(403, ErrorCode.FORBIDDEN, 'Akses ditolak: Peran akun tidak dikenali.');
}

/**
 * Middleware untuk Partner (Mitra Franchise / Pemilik Lokasi)
 */
export async function requirePartnerAuth(
  request: FastifyRequest,
  _reply: FastifyReply
): Promise<void> {
  const payload = extractBearerPayload(request);
  if (payload.role !== 'owner' && payload.role !== 'admin' && payload.role !== 'partner') {
    throw new AppError(
      403,
      ErrorCode.FORBIDDEN,
      'Akses ditolak: Memerlukan hak akses Partner / Mitra'
    );
  }
  const partnerId = payload.partnerId || payload.sub;
  if (payload.role === 'partner') {
    const prisma = (request.server as any).prisma;
    await assertPartnerActive(prisma, partnerId);
  }
  request.admin = payload;
  request.partnerId = partnerId;
}

/**
 * Middleware untuk Operator Kasir Lapangan
 */
export async function requireOperatorAuth(
  request: FastifyRequest,
  _reply: FastifyReply
): Promise<void> {
  const payload = extractBearerPayload(request);
  if (payload.role !== 'owner' && payload.role !== 'admin' && payload.role !== 'operator') {
    throw new AppError(
      403,
      ErrorCode.FORBIDDEN,
      'Akses ditolak: Memerlukan hak akses Operator Kasir'
    );
  }
  if (payload.role === 'operator') {
    const prisma = (request.server as any).prisma;
    if (typeof prisma?.operator?.findUnique === 'function') {
      const opState = await resolveOperatorState(prisma, payload.sub);
      if (!opState || !opState.isActive || !opState.partnerActive) {
        throw new AppError(
          401,
          ErrorCode.UNAUTHORIZED,
          'Akses ditolak: Akun kasir tidak ditemukan atau telah dinonaktifkan.'
        );
      }
      request.kioskId = opState.kioskId || undefined;
    } else if (payload.kioskId) {
      request.kioskId = payload.kioskId;
    }
  } else if (payload.kioskId) {
    request.kioskId = payload.kioskId;
  }
  request.admin = payload;
  request.operatorId = payload.sub;
}

interface CachedBoothAuthEntry {
  kiosk: {
    id: string;
    code: string;
    name: string;
    partnerId: string | null;
    isLocked: boolean;
  };
  expiresAt: number;
}

const BOOTH_AUTH_CACHE_TTL_MS = 60_000;
const MAX_BOOTH_AUTH_CACHE_SIZE = 500;
const boothAuthCache = new Map<string, CachedBoothAuthEntry>();
const boothCacheInvalidators = new Set<
  (filter?: { apiKey?: string | null; kioskId?: string | null; partnerId?: string | null }) => void
>();

export function registerBoothCacheInvalidator(
  fn: (filter?: { apiKey?: string | null; kioskId?: string | null; partnerId?: string | null }) => void
): void {
  boothCacheInvalidators.add(fn);
}

/**
 * Menghapus entri cache otentikasi booth (serta cache heartbeat berlangganan) secara instan saat booth dikunci,
 * di-update, dipindahkan mitra, dirotasi API Key-nya, atau dihapus (tanpa menunggu TTL).
 */
export function invalidateBoothAuthCache(filter?: {
  apiKey?: string | null;
  kioskId?: string | null;
  partnerId?: string | null;
}): void {
  if (!filter) {
    boothAuthCache.clear();
  } else {
    if (filter.apiKey && filter.apiKey.trim()) {
      boothAuthCache.delete(filter.apiKey.trim());
    }

    if (filter.kioskId || filter.partnerId) {
      for (const [key, entry] of boothAuthCache.entries()) {
        if (
          (filter.kioskId && entry.kiosk.id === filter.kioskId) ||
          (filter.partnerId && entry.kiosk.partnerId === filter.partnerId)
        ) {
          boothAuthCache.delete(key);
        }
      }
    }
  }

  for (const invalidator of boothCacheInvalidators) {
    try {
      invalidator(filter);
    } catch {
      // ignore
    }
  }
}

/**
 * Middleware untuk memverifikasi X-Booth-Key dari Desktop Client
 * Mengotentikasi mesin booth fisik & memetakan identitas unik Kiosk (kioskId & partnerId)
 * Dilengkapi in-memory TTL cache 60 detik agar polling QRIS DOKU = 0 egress Supabase.
 */
export async function requireBoothAuth(
  request: FastifyRequest,
  _reply: FastifyReply
): Promise<void> {
  const boothKey = request.headers['x-booth-key'];
  const env = getEnv();
  const prisma = (request.server as any).prisma;

  // 1. Jika header x-booth-key diberikan
  if (typeof boothKey === 'string' && boothKey.trim().length > 0) {
    const rawKey = boothKey.trim();

    // A. Cek RAM cache terlebih dahulu (0 query Supabase selama TTL 60 detik)
    const now = Date.now();
    const cached = boothAuthCache.get(rawKey);
    if (cached) {
      if (cached.expiresAt > now) {
        if (cached.kiosk.isLocked) {
          throw new AppError(
            403,
            ErrorCode.FORBIDDEN,
            'Akses ditolak: Mesin booth ini sedang dikunci dari jarak jauh oleh administrator.'
          );
        }
        request.kiosk = cached.kiosk;
        request.kioskId = cached.kiosk.id;
        if (cached.kiosk.partnerId) request.partnerId = cached.kiosk.partnerId;
        return;
      }
      boothAuthCache.delete(rawKey);
    }

    // B. Cache miss -> cari mesin Kiosk spesifik berdasarkan API Key di PostgreSQL
    if (prisma) {
      const kiosk = await prisma.kiosk.findUnique({
        where: { apiKey: rawKey },
        select: {
          id: true,
          code: true,
          name: true,
          partnerId: true,
          isLocked: true,
        },
      });

      if (kiosk) {
        if (boothAuthCache.size >= MAX_BOOTH_AUTH_CACHE_SIZE) {
          for (const [k, v] of boothAuthCache.entries()) {
            if (v.expiresAt <= now) boothAuthCache.delete(k);
          }
          if (boothAuthCache.size >= MAX_BOOTH_AUTH_CACHE_SIZE) {
            const oldestKey = boothAuthCache.keys().next().value;
            if (oldestKey !== undefined) boothAuthCache.delete(oldestKey);
          }
        }
        boothAuthCache.set(rawKey, {
          kiosk,
          expiresAt: now + BOOTH_AUTH_CACHE_TTL_MS,
        });

        if (kiosk.isLocked) {
          throw new AppError(
            403,
            ErrorCode.FORBIDDEN,
            'Akses ditolak: Mesin booth ini sedang dikunci dari jarak jauh oleh administrator.'
          );
        }
        request.kiosk = kiosk;
        request.kioskId = kiosk.id;
        if (kiosk.partnerId) request.partnerId = kiosk.partnerId;
        return;
      }
    }

    // B. Key testing khusus hanya aktif di environment automated test (NODE_ENV=test)
    if (env.NODE_ENV === 'test' && rawKey === 'test-booth-key') {
      if (prisma) {
        const defaultKiosk = await prisma.kiosk.findFirst({
          where: { code: 'MJA-01' },
          select: { id: true, code: true, name: true, partnerId: true, isLocked: true },
        });
        if (defaultKiosk) {
          request.kiosk = defaultKiosk;
          request.kioskId = defaultKiosk.id;
          if (defaultKiosk.partnerId) request.partnerId = defaultKiosk.partnerId;
        }
      }
      return;
    }

    // Key diberikan namun TIDAK TERDAFTAR di database (atau telah dihapus oleh Admin)
    throw new AppError(
      401,
      ErrorCode.UNAUTHORIZED,
      'Akses ditolak: Kunci lisensi booth tidak terdaftar atau telah dinonaktifkan oleh Administrator.'
    );
  }

  // 2. Dalam mode development lokal, HANYA izinkan akses tanpa header bila opt-in eksplisit ALLOW_DEV_BOOTH_BYPASS=true
  if (env.NODE_ENV === 'development' && process.env['ALLOW_DEV_BOOTH_BYPASS'] === 'true') {
    if (prisma) {
      const fallbackKiosk = await prisma.kiosk.findFirst({
        select: { id: true, code: true, name: true, partnerId: true, isLocked: true },
      });
      if (fallbackKiosk) {
        request.kiosk = fallbackKiosk;
        request.kioskId = fallbackKiosk.id;
        if (fallbackKiosk.partnerId) request.partnerId = fallbackKiosk.partnerId;
      }
    }
    return;
  }

  throw new AppError(
    401,
    ErrorCode.UNAUTHORIZED,
    'Akses ditolak: X-Booth-Key tidak valid atau tidak disediakan'
  );
}
