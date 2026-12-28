// src/middleware/rateLimit.middleware.ts
// In-Memory Sliding Window Rate Limiter untuk melindungi endpoint publik dari brute force

import type { FastifyRequest, FastifyReply } from 'fastify';
import { sendError, ErrorCode } from './error.middleware.js';

interface RateLimitRecord {
  timestamps: number[];
}

interface RateLimiterOptions {
  max: number;          // Maksimum jumlah request
  timeWindowMs: number; // Jendela waktu (ms), contoh: 60_000 (1 menit)
  message?: string;     // Pesan error kustom
  keyPrefix?: string;   // Prefix isolasi endpoint
  keySuffix?: (request: FastifyRequest) => string; // Isolasi tambahan (mis. per sessionId pada Wi-Fi publik)
  maxKeys?: number;     // Batas entri Map untuk mencegah memory DoS
}

const activeCleanupTimers = new Set<ReturnType<typeof setInterval>>();

/**
 * Membersihkan seluruh interval rate limiter saat Fastify app.close() (anti timer leak).
 */
export function clearAllRateLimitTimers(): void {
  for (const timer of activeCleanupTimers) {
    clearInterval(timer);
  }
  activeCleanupTimers.clear();
}

function resolveClientIp(request: FastifyRequest): string {
  // Hanya percayai CF-Connecting-IP jika reverse proxy benar-benar berada di belakang Cloudflare (opt-in eksplisit)
  if (process.env['TRUST_CLOUDFLARE_PROXY'] === 'true') {
    const cfIp = request.headers['cf-connecting-ip'];
    if (typeof cfIp === 'string' && cfIp.trim().length > 0 && cfIp.trim().length <= 64) {
      return cfIp.trim();
    }
  }
  // Gunakan request.ip yang sudah divalidasi oleh Fastify trustProxy (anti spoofing X-Forwarded-For mentah)
  return request.ip || request.socket?.remoteAddress || 'unknown';
}

export function createRateLimiter(options: RateLimiterOptions) {
  const {
    max,
    timeWindowMs,
    message = 'Terlalu banyak percobaan akses. Silakan tunggu beberapa saat sebelum mencoba kembali.',
    keyPrefix = 'rl',
    keySuffix,
    maxKeys = 10_000,
  } = options;

  const hits = new Map<string, RateLimitRecord>();

  // Interval pembersihan otomatis IP kedaluwarsa setiap 5 menit (mencegah memory leak)
  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [key, record] of hits.entries()) {
      record.timestamps = record.timestamps.filter((ts) => now - ts < timeWindowMs);
      if (record.timestamps.length === 0) {
        hits.delete(key);
      }
    }
  }, 5 * 60 * 1000);

  // Jangan blokir process shutdown
  if (cleanupTimer.unref) {
    cleanupTimer.unref();
  }
  activeCleanupTimers.add(cleanupTimer);

  return async function rateLimitPreHandler(request: FastifyRequest, reply: FastifyReply): Promise<void> {
    const rawIp = resolveClientIp(request);
    const suffix = keySuffix ? keySuffix(request) : '';
    const key = suffix ? `${keyPrefix}:${rawIp}:${suffix}` : `${keyPrefix}:${rawIp}`;

    const now = Date.now();
    let record = hits.get(key);

    if (!record) {
      // Proteksi batas memori: bersihkan entri kedaluwarsa/tertua bila mencapai maxKeys
      if (hits.size >= maxKeys) {
        for (const [existingKey, existingRecord] of hits.entries()) {
          if (existingRecord.timestamps.every((ts) => now - ts >= timeWindowMs)) {
            hits.delete(existingKey);
          }
          if (hits.size < maxKeys) break;
        }
        if (hits.size >= maxKeys) {
          const oldestKey = hits.keys().next().value;
          if (oldestKey !== undefined) hits.delete(oldestKey);
        }
      }
      record = { timestamps: [] };
      hits.set(key, record);
    }

    // Buang timestamp yang sudah lewat jendela waktu
    record.timestamps = record.timestamps.filter((ts) => now - ts < timeWindowMs);

    const currentCount = record.timestamps.length;
    const remaining = Math.max(0, max - currentCount);

    reply.header('X-RateLimit-Limit', max);
    reply.header('X-RateLimit-Remaining', Math.max(0, remaining - 1));

    if (currentCount >= max) {
      const oldestTs = record.timestamps[0] || now;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldestTs + timeWindowMs - now) / 1000));

      reply.header('Retry-After', retryAfterSeconds);
      reply.header('X-RateLimit-Reset', Math.ceil((oldestTs + timeWindowMs) / 1000));

      sendError(reply, 429, ErrorCode.RATE_LIMITED, message, {
        retryAfterSeconds,
      });
      return reply;
    }

    // Catat request baru
    record.timestamps.push(now);
  };
}

