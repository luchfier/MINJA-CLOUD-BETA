// minja-cloud/server/src/services/doku.service.ts
// Engine Pembayaran QRIS Terpusat — DOKU Dual Mode (Checkout API & SNAP BI Direct API)
// - Mode "checkout": POST /checkout/v1/payment (HMAC-SHA256, hanya Client-Id + Secret-Key, tanpa Merchant ID/SNAP BI)
//   + Webhook HTTP Notification + Auto-Fallback GET /orders/v1/status/:invoiceNumber
// - Mode "snap": B2B OAuth Token (RSA-SHA256) + /snap-adapter/b2b/v1.0/qr/qr-mpm-generate -> raw EMVCo qrContent
// - Hybrid Status Tracking: Webhook Instan + In-Memory RAM Cache (0 egress Supabase saat polling)

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PrismaClient } from '@prisma/client';
import { getEnv } from '../config/env.js';
import { AppError, ErrorCode } from '../types/common.types.js';
import { TransactionEngineService } from './transactionEngine.service.js';
import { realtimeHub } from './realtimeHub.service.js';

const SERVICE_ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const WEBHOOK_TIMESTAMP_WINDOW_MS = 5 * 60 * 1000; // ±5 menit (anti-replay SNAP BI)
const UNKNOWN_ORDER_NEGATIVE_TTL_MS = 15_000; // 15 detik negative cache anti-amplifikasi query DOKU
const MAX_NEGATIVE_CACHE_SIZE = 2000;
let hasWarnedSandboxInProd = false;

export type NormalizedPaymentStatus = 'pending' | 'settlement' | 'expire' | 'cancel';
export type DokuIntegrationMode = 'checkout' | 'snap';

export interface DokuConfigStatus {
  configured: boolean;
  mode: DokuIntegrationMode;
  configuredModeSetting: 'auto' | 'checkout' | 'snap';
  checkoutMethods: string[];
  isProduction: boolean;
  environment: 'production' | 'sandbox';
  baseUrl: string;
  hasClientId: boolean;
  hasSecretKey: boolean;
  hasPrivateKey: boolean;
  hasMerchantId: boolean;
  terminalId: string;
  webhookUrl: string;
  checkoutWebhookUrl: string;
  snapWebhookUrl: string;
  missingFields: string[];
}

export interface CreateDokuQrisParams {
  orderId: string;
  grossAmount: number;
  sessionId?: string;
  kioskId?: string;
  kioskCode?: string;
  partnerId?: string | null;
  itemName?: string;
  validitySeconds?: number;
}

export interface CreateDokuQrisResult {
  success: boolean;
  orderId: string;
  mode?: DokuIntegrationMode;
  referenceNo?: string;
  qrString?: string;
  paymentUrl?: string;
  expiryTime?: string;
  isProduction: boolean;
  error?: string;
}

export interface DokuOrderStatusResult {
  success: boolean;
  orderId: string;
  status: NormalizedPaymentStatus;
  settlementTime?: string;
  grossAmount?: number;
  referenceNo?: string;
  source: 'ram_cache' | 'doku_query' | 'database' | 'expired_local' | 'unconfigured';
  error?: string;
}

export interface DokuWebhookResult {
  httpStatus: number;
  responseCode: string;
  responseMessage: string;
  processed: boolean;
  orderId?: string;
  status?: NormalizedPaymentStatus;
}

interface CachedDokuOrder {
  orderId: string;
  mode?: DokuIntegrationMode;
  referenceNo?: string;
  sessionId?: string;
  kioskId?: string;
  partnerId?: string | null;
  grossAmount: number;
  qrString: string;
  paymentUrl?: string;
  status: NormalizedPaymentStatus;
  expiryTimeMs: number;
  settlementTime?: string;
  createdAtMs: number;
  lastQueryAtMs: number;
  finalExpiryQueryAttempted?: boolean;
}

interface CachedToken {
  accessToken: string;
  expiresAtMs: number;
}

const MAX_ORDER_CACHE_SIZE = 5000;
const ORDER_CACHE_RETENTION_MS = 6 * 3600 * 1000;
const FALLBACK_QUERY_THROTTLE_MS = 6000;

/**
 * Format timestamp ISO-8601 WIB (+07:00) sesuai standar SNAP BI: YYYY-MM-DDTHH:mm:ss+07:00
 */
export function formatSnapWibTimestamp(date: Date = new Date()): string {
  const wibMs = date.getTime() + 7 * 3600 * 1000;
  const wib = new Date(wibMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${wib.getUTCFullYear()}-${pad(wib.getUTCMonth() + 1)}-${pad(wib.getUTCDate())}` +
    `T${pad(wib.getUTCHours())}:${pad(wib.getUTCMinutes())}:${pad(wib.getUTCSeconds())}+07:00`
  );
}

/**
 * Format nominal Rupiah standar SNAP BI ("35000.00")
 */
export function formatSnapAmount(amount: number): string {
  const clean = Math.max(0, Math.round(Number(amount) || 0));
  return `${clean}.00`;
}

/**
 * Asymmetric Signature (SHA256withRSA) untuk request B2B Access Token SNAP BI:
 * stringToSign = `${clientId}|${timestamp}`
 */
export function signSnapAsymmetric(clientId: string, timestamp: string, privateKeyPem: string): string {
  const stringToSign = `${clientId}|${timestamp}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(stringToSign, 'utf8');
  signer.end();
  return signer.sign(privateKeyPem, 'base64');
}

/**
 * Symmetric Signature (HMAC-SHA512) untuk transaksi SNAP BI & verifikasi Webhook:
 * stringToSign = `${HTTPMethod}:${EndpointPath}:${AccessToken}:${Lowercase(Hex(SHA256(minify(Body))))}:${Timestamp}`
 */
export function signSnapSymmetric(params: {
  method: string;
  endpointPath: string;
  accessToken: string;
  body: string | Record<string, unknown>;
  timestamp: string;
  secretKey: string;
}): string {
  const minifiedBody =
    typeof params.body === 'string'
      ? params.body
      : JSON.stringify(params.body);
  const bodyHash = crypto.createHash('sha256').update(minifiedBody, 'utf8').digest('hex').toLowerCase();
  const stringToSign = [
    params.method.toUpperCase(),
    params.endpointPath,
    params.accessToken || '',
    bodyHash,
    params.timestamp,
  ].join(':');

  return crypto
    .createHmac('sha512', params.secretKey)
    .update(stringToSign, 'utf8')
    .digest('base64');
}

export function mapSnapTransactionStatus(code?: string | null): NormalizedPaymentStatus {
  const clean = String(code || '').trim();
  if (clean === '00') return 'settlement';
  if (clean === '05') return 'expire';
  if (clean === '04' || clean === '06' || clean === '07') return 'cancel';
  return 'pending';
}

/**
 * Format timestamp ISO-8601 UTC standar DOKU Checkout API: YYYY-MM-DDTHH:mm:ssZ
 */
export function formatCheckoutUtcTimestamp(date: Date = new Date()): string {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/**
 * Menghitung Digest Base64(SHA-256(body)) sesuai spesifikasi DOKU Checkout Non-SNAP
 */
export function computeCheckoutDigest(body: string): string {
  return crypto.createHash('sha256').update(body, 'utf8').digest('base64');
}

/**
 * Menghasilkan header Signature DOKU Checkout API (`HMACSHA256=...`):
 * - Untuk POST (dengan body): menyertakan baris `Digest:<Base64(SHA256(body))>`
 * - Untuk GET (tanpa body): TANPA baris `Digest:`
 */
export function signCheckoutRequest(params: {
  clientId: string;
  requestId: string;
  requestTimestamp: string;
  requestTarget: string;
  body?: string;
  secretKey: string;
}): string {
  const lines = [
    `Client-Id:${params.clientId}`,
    `Request-Id:${params.requestId}`,
    `Request-Timestamp:${params.requestTimestamp}`,
    `Request-Target:${params.requestTarget}`,
  ];
  if (params.body !== undefined) {
    lines.push(`Digest:${computeCheckoutDigest(params.body)}`);
  }
  const componentSignature = lines.join('\n');
  const hmac = crypto
    .createHmac('sha256', params.secretKey)
    .update(componentSignature, 'utf8')
    .digest('base64');
  return `HMACSHA256=${hmac}`;
}

export function mapCheckoutTransactionStatus(status?: string | null): NormalizedPaymentStatus {
  const clean = String(status || '').trim().toUpperCase();
  if (clean === 'SUCCESS' || clean === 'SETTLEMENT' || clean === 'PAID') return 'settlement';
  if (clean === 'EXPIRED' || clean === 'EXPIRE' || clean === 'ORDER_EXPIRED') return 'expire';
  if (
    clean === 'FAILED' ||
    clean === 'CANCELLED' ||
    clean === 'CANCELED' ||
    clean === 'VOID' ||
    clean === 'REFUNDED'
  ) {
    return 'cancel';
  }
  return 'pending';
}

// Cache bersama tingkat proses agar seluruh instance Fastify/route berbagi RAM cache yang sama
const orderStatusCache = new Map<string, CachedDokuOrder>();
const unknownOrderNegativeCache = new Map<string, number>();
let tokenCache: CachedToken | null = null;
let inFlightTokenRequest: Promise<CachedToken> | null = null;

export class DokuService {
  private readonly fetchImpl: typeof fetch;

  constructor(private prisma?: PrismaClient, customFetch?: typeof fetch) {
    this.fetchImpl = customFetch || globalThis.fetch;
  }

  public static clearCachesForTesting(): void {
    orderStatusCache.clear();
    unknownOrderNegativeCache.clear();
    tokenCache = null;
    inFlightTokenRequest = null;
  }

  public static getCachedOrder(orderId: string): CachedDokuOrder | undefined {
    return orderStatusCache.get(orderId);
  }

  private getBaseUrl(): string {
    const env = getEnv();
    if (env.NODE_ENV === 'production' && !env.DOKU_IS_PRODUCTION && !hasWarnedSandboxInProd) {
      hasWarnedSandboxInProd = true;
      console.warn(
        '[DokuService] PERINGATAN: NODE_ENV=production tetapi DOKU_IS_PRODUCTION=false (masih mengarah ke Sandbox DOKU!).'
      );
    }
    return env.DOKU_IS_PRODUCTION ? 'https://api.doku.com' : 'https://api-sandbox.doku.com';
  }

  private resolvePrivateKeyPem(): string | null {
    const env = getEnv();
    const inlineRaw = (env.DOKU_PRIVATE_KEY || '').trim();
    if (inlineRaw) {
      const normalized = inlineRaw.replace(/\\n/g, '\n').trim();
      if (normalized.includes('BEGIN') && normalized.includes('PRIVATE KEY')) {
        return normalized;
      }
    }

    const keyPathRaw = (env.DOKU_PRIVATE_KEY_PATH || '').trim();
    if (keyPathRaw) {
      const candidatePaths = path.isAbsolute(keyPathRaw)
        ? [keyPathRaw]
        : [
            path.resolve(SERVICE_ROOT_DIR, keyPathRaw),
            path.resolve(process.cwd(), keyPathRaw),
          ];
      for (const resolved of candidatePaths) {
        if (fs.existsSync(resolved)) {
          try {
            const pem = fs.readFileSync(resolved, 'utf8').trim();
            if (pem.includes('BEGIN') && pem.includes('PRIVATE KEY')) {
              return pem;
            }
          } catch {
            // coba kandidat path berikutnya
          }
        }
      }
    }

    return null;
  }

  private parseCheckoutMethods(raw?: string): string[] {
    const cleaned = String(raw || 'QRIS')
      .split(',')
      .map((item) => item.trim().toUpperCase())
      .filter((item) => /^[A-Z0-9_]{2,40}$/.test(item));
    return cleaned.length > 0 ? Array.from(new Set(cleaned)) : ['QRIS'];
  }

  public getConfigStatus(): DokuConfigStatus {
    const env = getEnv();
    const configuredModeSetting = env.DOKU_MODE || 'auto';
    const hasClientId = Boolean((env.DOKU_CLIENT_ID || '').trim());
    const hasSecretKey = Boolean((env.DOKU_SECRET_KEY || '').trim());
    const hasPrivateKey = Boolean(this.resolvePrivateKeyPem());
    const hasMerchantId = Boolean((env.DOKU_MERCHANT_ID || '').trim());
    const terminalId = (env.DOKU_TERMINAL_ID || 'MJA01').trim() || 'MJA01';
    const webhookBase = (env.DOKU_WEBHOOK_BASE_URL || 'https://rich.minja.my.id').trim().replace(/\/+$/, '');
    const checkoutMethods = this.parseCheckoutMethods(env.DOKU_CHECKOUT_METHODS);

    // Resolusi mode aktif:
    // - 'checkout' / 'snap' mengikuti pengaturan eksplisit di .env
    // - 'auto' memilih 'snap' hanya bila Merchant ID & RSA Private Key lengkap, selain itu otomatis 'checkout'
    const mode: DokuIntegrationMode =
      configuredModeSetting === 'checkout'
        ? 'checkout'
        : configuredModeSetting === 'snap'
          ? 'snap'
          : hasMerchantId && hasPrivateKey
            ? 'snap'
            : 'checkout';

    const missingFields: string[] = [];
    if (!hasClientId) missingFields.push('DOKU_CLIENT_ID');
    if (!hasSecretKey) missingFields.push('DOKU_SECRET_KEY');
    if (mode === 'snap') {
      if (!hasPrivateKey) missingFields.push('DOKU_PRIVATE_KEY / DOKU_PRIVATE_KEY_PATH');
      if (!hasMerchantId) missingFields.push('DOKU_MERCHANT_ID');
    }

    const checkoutWebhookUrl = `${webhookBase}/api/payments/doku/checkout-webhook`;
    const snapWebhookUrl = `${webhookBase}/api/payments/doku/webhook`;

    return {
      configured: missingFields.length === 0,
      mode,
      configuredModeSetting,
      checkoutMethods,
      isProduction: Boolean(env.DOKU_IS_PRODUCTION),
      environment: env.DOKU_IS_PRODUCTION ? 'production' : 'sandbox',
      baseUrl: this.getBaseUrl(),
      hasClientId,
      hasSecretKey,
      hasPrivateKey,
      hasMerchantId,
      terminalId,
      webhookUrl: mode === 'checkout' ? checkoutWebhookUrl : snapWebhookUrl,
      checkoutWebhookUrl,
      snapWebhookUrl,
      missingFields,
    };
  }

  private pruneOrderCache(): void {
    if (orderStatusCache.size <= MAX_ORDER_CACHE_SIZE) return;
    const now = Date.now();
    for (const [key, item] of orderStatusCache.entries()) {
      if (now - item.createdAtMs > ORDER_CACHE_RETENTION_MS) {
        orderStatusCache.delete(key);
      }
    }
    if (orderStatusCache.size > MAX_ORDER_CACHE_SIZE) {
      const excess = orderStatusCache.size - MAX_ORDER_CACHE_SIZE;
      let removed = 0;
      for (const key of orderStatusCache.keys()) {
        orderStatusCache.delete(key);
        removed++;
        if (removed >= excess) break;
      }
    }
  }

  private parseSafeDate(raw: unknown): Date {
    if (raw instanceof Date && !Number.isNaN(raw.getTime())) return raw;
    if (typeof raw === 'string' && raw.trim()) {
      const parsed = new Date(raw.trim());
      if (!Number.isNaN(parsed.getTime())) return parsed;
    }
    return new Date();
  }

  /**
   * Mengirim permintaan SNAP BI terautentikasi dengan 1× auto-refresh B2B token bila DOKU membalas HTTP 401
   */
  private async sendSnapAuthenticatedPost(
    endpointPath: string,
    requestBody: Record<string, unknown>,
    timeoutMs: number
  ): Promise<Response> {
    const env = getEnv();
    const clientId = env.DOKU_CLIENT_ID.trim();
    const secretKey = env.DOKU_SECRET_KEY.trim();
    const minifiedBody = JSON.stringify(requestBody);

    const execAttempt = async (forceRefreshToken: boolean): Promise<Response> => {
      const token = await this.getB2BAccessToken(forceRefreshToken);
      const timestamp = formatSnapWibTimestamp();
      const externalId = `${Date.now()}${crypto.randomInt(100000, 999999)}`;
      const signature = signSnapSymmetric({
        method: 'POST',
        endpointPath,
        accessToken: token.accessToken,
        body: minifiedBody,
        timestamp,
        secretKey,
      });

      return this.fetchImpl(`${this.getBaseUrl()}${endpointPath}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${token.accessToken}`,
          'X-PARTNER-ID': clientId,
          'X-EXTERNAL-ID': externalId,
          'X-TIMESTAMP': timestamp,
          'X-SIGNATURE': signature,
          'CHANNEL-ID': 'H2H',
        },
        body: minifiedBody,
        signal: AbortSignal.timeout(timeoutMs),
      });
    };

    let resp = await execAttempt(false);
    if (resp.status === 401) {
      tokenCache = null;
      resp = await execAttempt(true);
    }
    return resp;
  }

  /**
   * Mengambil B2B Access Token SNAP BI (cache otomatis di RAM hingga 60 detik sebelum kedaluwarsa)
   */
  public async getB2BAccessToken(forceRefresh = false): Promise<CachedToken> {
    const now = Date.now();
    if (!forceRefresh && tokenCache && tokenCache.expiresAtMs - 60_000 > now) {
      return tokenCache;
    }

    if (!forceRefresh && inFlightTokenRequest) {
      return inFlightTokenRequest;
    }

    const env = getEnv();
    const clientId = (env.DOKU_CLIENT_ID || '').trim();
    const privateKeyPem = this.resolvePrivateKeyPem();

    if (!clientId || !privateKeyPem) {
      throw new Error('Kredensial DOKU B2B (DOKU_CLIENT_ID / RSA Private Key) belum dikonfigurasi di server VPS.');
    }

    const tokenPath = env.DOKU_TOKEN_PATH || '/authorization/v1/access-token/b2b';
    const timestamp = formatSnapWibTimestamp();
    const signature = signSnapAsymmetric(clientId, timestamp, privateKeyPem);

    const requestPromise = (async (): Promise<CachedToken> => {
      const resp = await this.fetchImpl(`${this.getBaseUrl()}${tokenPath}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-CLIENT-KEY': clientId,
          'X-TIMESTAMP': timestamp,
          'X-SIGNATURE': signature,
        },
        body: JSON.stringify({ grantType: 'client_credentials' }),
        signal: AbortSignal.timeout(10_000),
      });

      const data: any = await resp.json().catch(() => ({}));
      if (!resp.ok || !data?.accessToken) {
        const msg = data?.responseMessage || data?.message || `HTTP ${resp.status}`;
        throw new Error(`DOKU B2B Token gagal: ${msg}`);
      }

      const expiresInSec = Math.max(120, parseInt(String(data.expiresIn || '900'), 10) || 900);
      const cached: CachedToken = {
        accessToken: String(data.accessToken),
        expiresAtMs: Date.now() + expiresInSec * 1000,
      };
      tokenCache = cached;
      return cached;
    })();

    inFlightTokenRequest = requestPromise;
    try {
      return await requestPromise;
    } finally {
      inFlightTokenRequest = null;
    }
  }

  /**
   * Uji koneksi live ke DOKU:
   * - Mode "checkout": verifikasi HMAC-SHA256 via GET /orders/v1/status/MINJA-PING (HTTP 200/404 = kredensial sah, 401/403 = ditolak)
   * - Mode "snap": memaksa handshake RSA B2B Access Token baru
   */
  public async testConnection(): Promise<{
    success: boolean;
    message: string;
    mode?: DokuIntegrationMode;
    isProduction: boolean;
    environment: 'production' | 'sandbox';
    tokenExpiresInSec?: number;
    missingFields?: string[];
  }> {
    const status = this.getConfigStatus();
    if (!status.configured) {
      return {
        success: false,
        message: `Konfigurasi DOKU (${status.mode.toUpperCase()}) di server VPS belum lengkap: ${status.missingFields.join(', ')}.`,
        mode: status.mode,
        isProduction: status.isProduction,
        environment: status.environment,
        missingFields: status.missingFields,
      };
    }

    if (status.mode === 'checkout') {
      try {
        const env = getEnv();
        const clientId = env.DOKU_CLIENT_ID.trim();
        const secretKey = env.DOKU_SECRET_KEY.trim();
        const statusPrefix = (env.DOKU_ORDER_STATUS_PREFIX || '/orders/v1/status').replace(/\/+$/, '');
        const pingInvoice = `MINJA-PING-${Date.now()}`;
        const requestTarget = `${statusPrefix}/${pingInvoice}`;
        const requestId = crypto.randomUUID();
        const requestTimestamp = formatCheckoutUtcTimestamp();
        const signature = signCheckoutRequest({
          clientId,
          requestId,
          requestTimestamp,
          requestTarget,
          secretKey,
        });

        const resp = await this.fetchImpl(`${this.getBaseUrl()}${requestTarget}`, {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            'Client-Id': clientId,
            'Request-Id': requestId,
            'Request-Timestamp': requestTimestamp,
            Signature: signature,
          },
          signal: AbortSignal.timeout(10_000),
        });

        if (resp.status === 401 || resp.status === 403) {
          const errBody: any = await resp.json().catch(() => ({}));
          const detail = errBody?.error?.message || errBody?.message || `HTTP ${resp.status}`;
          return {
            success: false,
            message: `Kredensial DOKU Checkout (${status.isProduction ? 'Production' : 'Sandbox'}) ditolak: ${detail}`,
            mode: 'checkout',
            isProduction: status.isProduction,
            environment: status.environment,
          };
        }

        if (resp.status === 200 || resp.status === 404) {
          const sandboxQrisNote =
            !status.isProduction &&
            status.checkoutMethods.length === 1 &&
            status.checkoutMethods[0] === 'QRIS'
              ? ' (Catatan: QRIS DOKU hanya tersedia di Production; untuk uji Sandbox tambahkan channel VA/e-Wallet atau aktifkan Production.)'
              : '';
          return {
            success: true,
            message: `Koneksi DOKU Checkout (${status.isProduction ? 'Production' : 'Sandbox'}) terverifikasi! Channel aktif: ${status.checkoutMethods.join(', ')}.${sandboxQrisNote}`,
            mode: 'checkout',
            isProduction: status.isProduction,
            environment: status.environment,
          };
        }

        const errBody: any = await resp.json().catch(() => ({}));
        return {
          success: false,
          message: `Server DOKU Checkout membalas status tak terduga (HTTP ${resp.status}): ${errBody?.error?.message || errBody?.message || 'Unknown error'}`,
          mode: 'checkout',
          isProduction: status.isProduction,
          environment: status.environment,
        };
      } catch (err: any) {
        return {
          success: false,
          message: err?.message || 'Gagal menghubungi server DOKU Checkout API.',
          mode: 'checkout',
          isProduction: status.isProduction,
          environment: status.environment,
        };
      }
    }

    try {
      const tok = await this.getB2BAccessToken(true);
      const remainingSec = Math.max(1, Math.round((tok.expiresAtMs - Date.now()) / 1000));
      return {
        success: true,
        message: `Koneksi DOKU SNAP BI (${status.isProduction ? 'Production' : 'Sandbox'}) terverifikasi! Token B2B aktif (${remainingSec} detik).`,
        mode: 'snap',
        isProduction: status.isProduction,
        environment: status.environment,
        tokenExpiresInSec: remainingSec,
      };
    } catch (err: any) {
      return {
        success: false,
        message: err?.message || 'Gagal menghubungi server DOKU SNAP BI.',
        mode: 'snap',
        isProduction: status.isProduction,
        environment: status.environment,
      };
    }
  }

  /**
   * Membuat QRIS Dinamis (EMVCo qrContent) via DOKU SNAP BI `/snap-adapter/b2b/v1.0/qr/qr-mpm-generate`
   */
  public async createQrisCharge(params: CreateDokuQrisParams): Promise<CreateDokuQrisResult> {
    const status = this.getConfigStatus();
    if (!status.configured) {
      return {
        success: false,
        orderId: params.orderId,
        isProduction: status.isProduction,
        error: `Gateway DOKU belum lengkap di VPS (${status.missingFields.join(', ')}).`,
      };
    }

    // Anti Cross-Booth Hijack & Anti Overwrite Settled Order
    const cachedOrder = orderStatusCache.get(params.orderId);
    if (cachedOrder) {
      if (cachedOrder.kioskId && params.kioskId && cachedOrder.kioskId !== params.kioskId) {
        throw new AppError(
          403,
          ErrorCode.FORBIDDEN,
          'Akses ditolak: order pembayaran ini dimiliki oleh unit booth lain.'
        );
      }
      if (cachedOrder.status === 'settlement') {
        return {
          success: false,
          orderId: params.orderId,
          isProduction: status.isProduction,
          error: 'Order pembayaran ini sudah lunas dan tidak dapat ditimpa.',
        };
      }
    }

    if (this.prisma?.payment?.findUnique && params.kioskId) {
      const existingPay = await this.prisma.payment
        .findUnique({
          where: { orderId: params.orderId },
          select: {
            transactionStatus: true,
            session: { select: { kioskId: true } },
          },
        })
        .catch(() => null);
      if (existingPay) {
        const payOwnerKioskId = existingPay.session?.kioskId || undefined;
        if (payOwnerKioskId && params.kioskId && payOwnerKioskId !== params.kioskId) {
          throw new AppError(
            403,
            ErrorCode.FORBIDDEN,
            'Akses ditolak: order pembayaran ini dimiliki oleh unit booth lain.'
          );
        }
        if (existingPay.transactionStatus === 'settlement') {
          return {
            success: false,
            orderId: params.orderId,
            isProduction: status.isProduction,
            error: 'Order pembayaran ini sudah lunas dan tidak dapat ditimpa.',
          };
        }
      }
    }

    if (this.prisma?.session?.findUnique && params.sessionId && params.kioskId) {
      const existingSession = await this.prisma.session
        .findUnique({
          where: { id: params.sessionId },
          select: { id: true, kioskId: true },
        })
        .catch(() => null);
      if (existingSession && existingSession.kioskId && existingSession.kioskId !== params.kioskId) {
        throw new AppError(
          403,
          ErrorCode.FORBIDDEN,
          'Akses ditolak: sesi target dimiliki oleh unit booth lain.'
        );
      }
    }

    // Idempotent pending order re-charge: kembalikan tagihan aktif di RAM agar tidak mengirim invoice_number duplikat ke DOKU
    if (
      cachedOrder &&
      cachedOrder.status === 'pending' &&
      Date.now() < cachedOrder.expiryTimeMs - 15_000 &&
      cachedOrder.grossAmount === Math.round(params.grossAmount) &&
      (Boolean(cachedOrder.qrString?.trim()) || Boolean(cachedOrder.paymentUrl?.trim()))
    ) {
      const cachedMode: DokuIntegrationMode =
        cachedOrder.mode || (cachedOrder.paymentUrl ? 'checkout' : 'snap');
      return {
        success: true,
        orderId: cachedOrder.orderId,
        mode: cachedMode,
        referenceNo: cachedOrder.referenceNo,
        ...(cachedMode === 'snap'
          ? { qrString: cachedOrder.qrString }
          : { paymentUrl: cachedOrder.paymentUrl || cachedOrder.qrString }),
        expiryTime: new Date(cachedOrder.expiryTimeMs).toISOString(),
        isProduction: status.isProduction,
      };
    }

    // Routing otomatis sesuai mode aktif ('checkout' tanpa Merchant ID/SNAP BI, atau 'snap' Direct QRIS)
    if (status.mode === 'checkout') {
      return this.createCheckoutCharge(params, status);
    }

    const env = getEnv();
    const merchantId = env.DOKU_MERCHANT_ID.trim();
    const terminalId = (params.kioskCode || env.DOKU_TERMINAL_ID || 'MJA01')
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 16) || 'MJA01';
    const generatePath = env.DOKU_QR_GENERATE_PATH || '/snap-adapter/b2b/v1.0/qr/qr-mpm-generate';

    // Sinkronkan expiry QRIS dengan timer layar Kiosk + 30 detik grace buffer
    const validitySec = Math.max(60, Math.min(3600, Math.round(params.validitySeconds || 180) + 30));
    const expiryDate = new Date(Date.now() + validitySec * 1000);
    const validityPeriod = formatSnapWibTimestamp(expiryDate);

    const requestBody: Record<string, unknown> = {
      partnerReferenceNo: params.orderId,
      amount: {
        value: formatSnapAmount(params.grossAmount),
        currency: 'IDR',
      },
      merchantId,
      terminalId,
      validityPeriod,
      additionalInfo: {
        postalCode: '12190',
        feeType: '1',
      },
    };

    try {
      const resp = await this.sendSnapAuthenticatedPost(generatePath, requestBody, 12_000);

      const data: any = await resp.json().catch(() => ({}));
      const qrContent = String(data?.qrContent || '').trim();
      const referenceNo = String(data?.referenceNo || '').trim() || undefined;
      const isOkCode = String(data?.responseCode || '').startsWith('200');

      if (!resp.ok || (!isOkCode && !qrContent) || !qrContent) {
        return {
          success: false,
          orderId: params.orderId,
          mode: 'snap',
          isProduction: status.isProduction,
          error: data?.responseMessage || `DOKU QRIS Generate gagal (HTTP ${resp.status})`,
        };
      }

      this.pruneOrderCache();
      unknownOrderNegativeCache.delete(params.orderId);
      const nowMs = Date.now();
      const existingCached = orderStatusCache.get(params.orderId);
      // Jangan pernah menurunkan status order yang sudah settled kembali ke 'pending'
      if (!existingCached || existingCached.status !== 'settlement') {
        orderStatusCache.set(params.orderId, {
          orderId: params.orderId,
          mode: 'snap',
          referenceNo,
          sessionId: params.sessionId,
          kioskId: params.kioskId,
          partnerId: params.partnerId ?? null,
          grossAmount: Math.round(params.grossAmount),
          qrString: qrContent,
          status: 'pending',
          expiryTimeMs: expiryDate.getTime(),
          createdAtMs: nowMs,
          lastQueryAtMs: 0,
        });
      }

      // Await penyimpanan pending ke DB (best-effort) agar tidak balapan dengan webhook yang datang 1 detik kemudian
      if (this.prisma && params.sessionId) {
        const latestStatus = orderStatusCache.get(params.orderId)?.status || 'pending';
        await this.persistPaymentBestEffort({
          orderId: params.orderId,
          sessionId: params.sessionId,
          grossAmount: Math.round(params.grossAmount),
          qrString: qrContent,
          referenceNo,
          status: latestStatus,
          expiryTime: expiryDate,
        }).catch(() => {});
      }

      return {
        success: true,
        orderId: params.orderId,
        mode: 'snap',
        referenceNo,
        qrString: qrContent,
        expiryTime: expiryDate.toISOString(),
        isProduction: status.isProduction,
      };
    } catch (err: any) {
      return {
        success: false,
        orderId: params.orderId,
        mode: 'snap',
        isProduction: status.isProduction,
        error: err?.message || 'Gagal menghubungi DOKU QRIS API.',
      };
    }
  }

  /**
   * Membuat transaksi QRIS Dinamis via DOKU Checkout API (`POST /checkout/v1/payment`):
   * - Hanya membutuhkan Client-Id + Secret-Key (HMAC-SHA256), TANPA Merchant ID / RSA / ASPI SNAP BI
   * - Mengirim payment_method_types: ["QRIS"] agar halaman Checkout langsung menampilkan QRIS dinamis
   */
  private async createCheckoutCharge(
    params: CreateDokuQrisParams,
    status: DokuConfigStatus
  ): Promise<CreateDokuQrisResult> {
    const env = getEnv();
    const clientId = env.DOKU_CLIENT_ID.trim();
    const secretKey = env.DOKU_SECRET_KEY.trim();
    const checkoutPath = env.DOKU_CHECKOUT_PATH || '/checkout/v1/payment';
    const amountInt = Math.round(Number(params.grossAmount) || 0);
    if (!Number.isFinite(amountInt) || amountInt < 100) {
      return {
        success: false,
        orderId: params.orderId,
        mode: 'checkout',
        isProduction: status.isProduction,
        error: 'Nominal minimal pembayaran DOKU Checkout adalah Rp 100.',
      };
    }

    // DOKU Checkout payment_due_date memakai satuan menit (min 5 menit agar sinkron dengan timer layar kiosk & batas DOKU)
    const validitySec = Math.max(60, Math.min(3600, Math.round(params.validitySeconds || 180) + 30));
    const dueMinutes = Math.max(5, Math.min(60, Math.ceil(validitySec / 60)));
    let expiryDate = new Date(Date.now() + dueMinutes * 60 * 1000);
    const itemLabel = (params.itemName || 'Sesi Foto MinjaBooth').trim().slice(0, 80) || 'Sesi Foto MinjaBooth';

    const requestBody = {
      order: {
        amount: amountInt,
        invoice_number: params.orderId,
        currency: 'IDR',
        language: 'ID',
        auto_redirect: false,
        line_items: [
          {
            name: itemLabel,
            price: amountInt,
            quantity: 1,
          },
        ],
      },
      payment: {
        payment_due_date: dueMinutes,
        payment_method_types: status.checkoutMethods,
      },
      customer: {
        id: (params.sessionId?.trim() || params.orderId).slice(0, 50),
        name: 'Pelanggan MinjaBooth',
        email: 'booth@minja.my.id',
      },
    };

    const minifiedBody = JSON.stringify(requestBody);
    const requestId = crypto.randomUUID();
    const requestTimestamp = formatCheckoutUtcTimestamp();
    const signature = signCheckoutRequest({
      clientId,
      requestId,
      requestTimestamp,
      requestTarget: checkoutPath,
      body: minifiedBody,
      secretKey,
    });

    try {
      const resp = await this.fetchImpl(`${this.getBaseUrl()}${checkoutPath}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'Client-Id': clientId,
          'Request-Id': requestId,
          'Request-Timestamp': requestTimestamp,
          Signature: signature,
        },
        body: minifiedBody,
        signal: AbortSignal.timeout(12_000),
      });

      const data: any = await resp.json().catch(() => ({}));
      const paymentObj = data?.response?.payment || data?.payment || {};
      const paymentUrl = String(paymentObj?.url || '').trim();
      const referenceNo = String(paymentObj?.token_id || paymentObj?.token || requestId).trim() || undefined;

      if (!resp.ok || !paymentUrl) {
        const errMsg =
          data?.error?.message ||
          (Array.isArray(data?.message) ? data.message[0] : data?.message) ||
          `DOKU Checkout gagal membuat tagihan (HTTP ${resp.status})`;
        const sandboxQrisHint =
          !status.isProduction && status.checkoutMethods.includes('QRIS')
            ? ' (DOKU Sandbox tidak mendukung channel QRIS — gunakan Production untuk QRIS atau channel VA/e-Wallet di Sandbox.)'
            : '';
        return {
          success: false,
          orderId: params.orderId,
          mode: 'checkout',
          isProduction: status.isProduction,
          error: `${String(errMsg)}${sandboxQrisHint}`,
        };
      }

      const nowMs = Date.now();
      const maxAllowedMs = nowMs + (dueMinutes + 5) * 60 * 1000;
      for (const rawExpired of [paymentObj?.expired_datetime, paymentObj?.expired_date]) {
        if (typeof rawExpired !== 'string' || !rawExpired.trim()) continue;
        const parsedMs = new Date(rawExpired.trim()).getTime();
        if (!Number.isNaN(parsedMs)) {
          if (parsedMs > nowMs + 60_000) {
            expiryDate = new Date(Math.min(parsedMs, maxAllowedMs));
          }
          break;
        }
      }

      this.pruneOrderCache();
      unknownOrderNegativeCache.delete(params.orderId);
      const existingCached = orderStatusCache.get(params.orderId);
      if (!existingCached || existingCached.status !== 'settlement') {
        orderStatusCache.set(params.orderId, {
          orderId: params.orderId,
          mode: 'checkout',
          referenceNo,
          sessionId: params.sessionId,
          kioskId: params.kioskId,
          partnerId: params.partnerId ?? null,
          grossAmount: amountInt,
          qrString: paymentUrl,
          paymentUrl,
          status: 'pending',
          expiryTimeMs: expiryDate.getTime(),
          createdAtMs: nowMs,
          lastQueryAtMs: 0,
        });
      }

      if (this.prisma && params.sessionId) {
        const latestStatus = orderStatusCache.get(params.orderId)?.status || 'pending';
        await this.persistPaymentBestEffort({
          orderId: params.orderId,
          sessionId: params.sessionId,
          grossAmount: amountInt,
          qrString: paymentUrl,
          referenceNo,
          status: latestStatus,
          expiryTime: expiryDate,
        }).catch(() => {});
      }

      return {
        success: true,
        orderId: params.orderId,
        mode: 'checkout',
        referenceNo,
        paymentUrl,
        expiryTime: expiryDate.toISOString(),
        isProduction: status.isProduction,
      };
    } catch (err: any) {
      return {
        success: false,
        orderId: params.orderId,
        mode: 'checkout',
        isProduction: status.isProduction,
        error: err?.message || 'Gagal menghubungi DOKU Checkout API.',
      };
    }
  }

  /**
   * Memeriksa status pembayaran dengan 0 egress Supabase selama status ada di RAM Cache.
   * Jika masih pending >= 6 detik dan webhook belum datang, otomatis melakukan throttled fallback `qr-mpm-query`.
   */
  public async getOrderStatus(orderId: string, callerKioskId?: string): Promise<DokuOrderStatusResult> {
    const cleanId = (orderId || '').trim();
    if (!cleanId) {
      return { success: false, orderId: '', status: 'pending', source: 'ram_cache', error: 'orderId kosong' };
    }

    const nowMs = Date.now();
    let cached = orderStatusCache.get(cleanId);

    // Isolasi lintas-tenant: booth tidak boleh mengintip status pembayaran milik booth lain
    if (cached && callerKioskId && cached.kioskId && cached.kioskId !== callerKioskId) {
      throw new AppError(403, ErrorCode.FORBIDDEN, 'Akses ditolak: order pembayaran ini dimiliki oleh unit booth lain.');
    }

    // 1. Jika status final sudah ada di RAM -> langsung balas (0 query DB & 0 hit DOKU)
    if (cached && cached.status !== 'pending') {
      return {
        success: true,
        orderId: cleanId,
        status: cached.status,
        settlementTime: cached.settlementTime,
        grossAmount: cached.grossAmount,
        referenceNo: cached.referenceNo,
        source: 'ram_cache',
      };
    }

    // 2. Cek apakah QR sudah kedaluwarsa secara lokal -> lakukan 1× verifikasi final ke DOKU sebelum menetapkan 'expire'
    if (cached && nowMs > cached.expiryTimeMs) {
      if (!cached.finalExpiryQueryAttempted && this.getConfigStatus().configured) {
        cached.finalExpiryQueryAttempted = true;
        const finalCheck = await this.queryDokuTransactionStatus(cleanId, cached.referenceNo, cached);
        if (finalCheck.status === 'settlement') {
          return finalCheck;
        }
      }
      cached.status = 'expire';
      return {
        success: true,
        orderId: cleanId,
        status: 'expire',
        grossAmount: cached.grossAmount,
        referenceNo: cached.referenceNo,
        source: 'expired_local',
      };
    }

    // 3. Jika belum ada di RAM (mis. VPS baru restart di tengah transaksi), coba muat dari DB 1 kali
    // Gunakan negative cache 15 detik agar orderId palsu/tidak dikenal tidak membanjiri DB & API DOKU
    if (!cached) {
      const negExp = unknownOrderNegativeCache.get(cleanId);
      if (negExp && negExp > nowMs) {
        return {
          success: true,
          orderId: cleanId,
          status: 'pending',
          source: 'ram_cache',
        };
      }
      if (negExp) unknownOrderNegativeCache.delete(cleanId);
    }

    if (!cached && this.prisma) {
      try {
        const dbPay = await this.prisma.payment.findUnique({
          where: { orderId: cleanId },
          select: {
            orderId: true,
            sessionId: true,
            grossAmount: true,
            transactionStatus: true,
            settlementTime: true,
            expiryTime: true,
            qrString: true,
            gatewayReferenceNo: true,
            session: {
              select: { kioskId: true, kiosk: { select: { partnerId: true } } },
            },
          },
        });
        if (dbPay) {
          const ownerKioskId = dbPay.session?.kioskId || undefined;
          const ownerPartnerId = dbPay.session?.kiosk?.partnerId ?? null;
          if (callerKioskId && ownerKioskId && ownerKioskId !== callerKioskId) {
            throw new AppError(403, ErrorCode.FORBIDDEN, 'Akses ditolak: order pembayaran ini dimiliki oleh unit booth lain.');
          }
          const normalized: NormalizedPaymentStatus =
            dbPay.transactionStatus === 'settlement'
              ? 'settlement'
              : dbPay.transactionStatus === 'expire'
              ? 'expire'
              : dbPay.transactionStatus === 'cancel' || dbPay.transactionStatus === 'deny'
              ? 'cancel'
              : 'pending';

          const inferredMode: DokuIntegrationMode = (dbPay.qrString || '').startsWith('http')
            ? 'checkout'
            : 'snap';
          cached = {
            orderId: dbPay.orderId,
            mode: inferredMode,
            sessionId: dbPay.sessionId,
            kioskId: ownerKioskId,
            partnerId: ownerPartnerId,
            grossAmount: dbPay.grossAmount,
            qrString: dbPay.qrString || '',
            paymentUrl: inferredMode === 'checkout' ? dbPay.qrString || undefined : undefined,
            referenceNo: dbPay.gatewayReferenceNo || undefined,
            status: normalized,
            expiryTimeMs: dbPay.expiryTime.getTime(),
            settlementTime: dbPay.settlementTime?.toISOString(),
            createdAtMs: nowMs,
            lastQueryAtMs: 0,
          };
          orderStatusCache.set(cleanId, cached);

          if (normalized !== 'pending') {
            return {
              success: true,
              orderId: cleanId,
              status: normalized,
              settlementTime: cached.settlementTime,
              grossAmount: cached.grossAmount,
              referenceNo: cached.referenceNo,
              source: 'database',
            };
          }
        }
      } catch (err) {
        if (err instanceof AppError) throw err;
        // Lanjut ke fallback query bila DB sementara gagal
      }
    }

    // 4. Masih pending di RAM -> tunggu webhook, atau lakukan fallback active query tiap >= 6 detik
    if (cached) {
      const baselineMs = Math.max(cached.createdAtMs, cached.lastQueryAtMs);
      if (nowMs - baselineMs < FALLBACK_QUERY_THROTTLE_MS) {
        return {
          success: true,
          orderId: cleanId,
          status: 'pending',
          grossAmount: cached.grossAmount,
          referenceNo: cached.referenceNo,
          source: 'ram_cache',
        };
      }
    }

    // 5. Fallback Active Query ke DOKU SNAP BI `/snap-adapter/b2b/v1.0/qr/qr-mpm-query`
    const cfg = this.getConfigStatus();
    if (!cfg.configured) {
      return {
        success: false,
        orderId: cleanId,
        status: cached?.status || 'pending',
        source: 'unconfigured',
        error: 'DOKU belum dikonfigurasi di server VPS.',
      };
    }

    if (cached) {
      cached.lastQueryAtMs = nowMs;
    }

    const queryResult = await this.queryDokuTransactionStatus(cleanId, cached?.referenceNo, cached);
    if (!cached && queryResult.status !== 'settlement') {
      if (unknownOrderNegativeCache.size >= MAX_NEGATIVE_CACHE_SIZE) {
        const oldestKey = unknownOrderNegativeCache.keys().next().value;
        if (oldestKey !== undefined) unknownOrderNegativeCache.delete(oldestKey);
      }
      unknownOrderNegativeCache.set(cleanId, Date.now() + UNKNOWN_ORDER_NEGATIVE_TTL_MS);
    }
    return queryResult;
  }

  private async queryDokuTransactionStatus(
    orderId: string,
    referenceNo?: string,
    cached?: CachedDokuOrder
  ): Promise<DokuOrderStatusResult> {
    const resolvedMode: DokuIntegrationMode =
      cached?.mode ||
      (cached?.qrString?.startsWith('http') ? 'checkout' : this.getConfigStatus().mode);

    if (resolvedMode === 'checkout') {
      return this.queryCheckoutOrderStatus(orderId, referenceNo, cached);
    }

    const env = getEnv();
    const merchantId = env.DOKU_MERCHANT_ID.trim();
    const queryPath = env.DOKU_QR_QUERY_PATH || '/snap-adapter/b2b/v1.0/qr/qr-mpm-query';

    const bodyObj: Record<string, unknown> = {
      originalPartnerReferenceNo: orderId,
      merchantId,
      serviceCode: '47',
      ...(referenceNo ? { originalReferenceNo: referenceNo } : {}),
    };

    try {
      const resp = await this.sendSnapAuthenticatedPost(queryPath, bodyObj, 8000);

      const data: any = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        return {
          success: false,
          orderId,
          status: cached?.status || 'pending',
          source: 'doku_query',
          error: data?.responseMessage || `HTTP ${resp.status}`,
        };
      }

      const mappedStatus = mapSnapTransactionStatus(data?.latestTransactionStatus);
      const paidTime = data?.paidTime || data?.additionalInfo?.paidTime || data?.transactionDate;
      const resolvedRef = data?.originalReferenceNo || data?.referenceNo || referenceNo;

      // Validasi mata uang & nominal settlement dari DOKU Query agar nominal kurang/non-IDR tidak pernah lolos
      if (mappedStatus === 'settlement') {
        const rawCurrency = data?.amount?.currency;
        if (rawCurrency !== undefined && String(rawCurrency).toUpperCase() !== 'IDR') {
          console.warn(`[DokuService] Tolak settlement query mata uang non-IDR (${rawCurrency}) untuk ${orderId}`);
          return {
            success: false,
            orderId,
            status: cached?.status || 'pending',
            source: 'doku_query',
            error: `Mata uang settlement DOKU tidak valid (${rawCurrency}).`,
          };
        }
        const rawAmountValue = data?.amount?.value;
        if (rawAmountValue !== undefined && cached && cached.grossAmount > 0) {
          const paidAmt = Number(rawAmountValue);
          if (!Number.isFinite(paidAmt) || Math.round(paidAmt) !== Math.round(cached.grossAmount)) {
            console.warn(
              `[DokuService] Tolak settlement query nominal tidak cocok untuk ${orderId}: expected=${cached.grossAmount}, got=${rawAmountValue}`
            );
            return {
              success: false,
              orderId,
              status: cached.status || 'pending',
              source: 'doku_query',
              error: 'Nominal pembayaran DOKU tidak sesuai dengan tagihan order.',
            };
          }
        }
      }

      // Jangan pernah menurunkan status order yang sudah settled kembali ke status non-settled
      const wasAlreadySettled = cached?.status === 'settlement';
      const effectiveStatus: NormalizedPaymentStatus =
        wasAlreadySettled ? 'settlement' : mappedStatus;
      const safeSettlementDate = this.parseSafeDate(paidTime);

      if (cached) {
        cached.status = effectiveStatus;
        if (resolvedRef) cached.referenceNo = String(resolvedRef);
        if (effectiveStatus === 'settlement' && !cached.settlementTime) {
          cached.settlementTime = safeSettlementDate.toISOString();
        }
      }

      if (effectiveStatus === 'settlement' && this.prisma) {
        await this.markPaymentSettledInDb(orderId, {
          referenceNo: resolvedRef ? String(resolvedRef) : undefined,
          settlementTime: safeSettlementDate,
        });
      }
      if (!wasAlreadySettled && effectiveStatus === 'settlement' && cached?.kioskId) {
        realtimeHub.broadcastSessionEvent({
          event: 'PAYMENT_SETTLED',
          kioskId: cached.kioskId,
          partnerId: cached.partnerId,
          sessionId: cached.sessionId,
          amount: cached.grossAmount,
        });
      }

      return {
        success: true,
        orderId,
        status: effectiveStatus,
        settlementTime: cached?.settlementTime || (effectiveStatus === 'settlement' ? safeSettlementDate.toISOString() : undefined),
        grossAmount: cached?.grossAmount,
        referenceNo: resolvedRef ? String(resolvedRef) : undefined,
        source: 'doku_query',
      };
    } catch (err: any) {
      return {
        success: false,
        orderId,
        status: cached?.status || 'pending',
        source: 'doku_query',
        error: err?.message || 'DOKU Query Network Error',
      };
    }
  }

  /**
   * Auto-fallback Check Status API untuk mode DOKU Checkout (`GET /orders/v1/status/{invoice_number}`)
   */
  private async queryCheckoutOrderStatus(
    orderId: string,
    referenceNo?: string,
    cached?: CachedDokuOrder
  ): Promise<DokuOrderStatusResult> {
    const env = getEnv();
    const clientId = env.DOKU_CLIENT_ID.trim();
    const secretKey = env.DOKU_SECRET_KEY.trim();
    const statusPrefix = (env.DOKU_ORDER_STATUS_PREFIX || '/orders/v1/status').replace(/\/+$/, '');
    const requestTarget = `${statusPrefix}/${encodeURIComponent(orderId)}`;
    const requestId = crypto.randomUUID();
    const requestTimestamp = formatCheckoutUtcTimestamp();
    const signature = signCheckoutRequest({
      clientId,
      requestId,
      requestTimestamp,
      requestTarget,
      secretKey,
    });

    try {
      const resp = await this.fetchImpl(`${this.getBaseUrl()}${requestTarget}`, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'Client-Id': clientId,
          'Request-Id': requestId,
          'Request-Timestamp': requestTimestamp,
          Signature: signature,
        },
        signal: AbortSignal.timeout(8000),
      });

      const data: any = await resp.json().catch(() => ({}));
      if (resp.status === 404) {
        return {
          success: true,
          orderId,
          status: cached?.status || 'pending',
          grossAmount: cached?.grossAmount,
          referenceNo: cached?.referenceNo || referenceNo,
          source: 'doku_query',
        };
      }
      if (!resp.ok) {
        return {
          success: false,
          orderId,
          status: cached?.status || 'pending',
          source: 'doku_query',
          error: data?.error?.message || data?.message || `HTTP ${resp.status}`,
        };
      }

      const txObj = data?.transaction || {};
      const orderObj = data?.order || {};
      const mappedStatus = mapCheckoutTransactionStatus(txObj?.status || orderObj?.status);
      const paidTime = txObj?.date || orderObj?.date;
      const resolvedRef = txObj?.original_request_id || referenceNo;

      if (mappedStatus === 'settlement') {
        if (orderObj?.currency !== undefined && String(orderObj.currency).toUpperCase() !== 'IDR') {
          return {
            success: false,
            orderId,
            status: cached?.status || 'pending',
            source: 'doku_query',
            error: `Mata uang settlement DOKU tidak valid (${orderObj.currency}).`,
          };
        }
        if (orderObj?.amount !== undefined && cached && cached.grossAmount > 0) {
          const paidAmt = Number(orderObj.amount);
          if (!Number.isFinite(paidAmt) || Math.round(paidAmt) !== Math.round(cached.grossAmount)) {
            return {
              success: false,
              orderId,
              status: cached.status || 'pending',
              source: 'doku_query',
              error: 'Nominal pembayaran DOKU Checkout tidak sesuai dengan tagihan order.',
            };
          }
        }
      }

      const wasAlreadySettled = cached?.status === 'settlement';
      const effectiveStatus: NormalizedPaymentStatus =
        wasAlreadySettled ? 'settlement' : mappedStatus;
      const safeSettlementDate = this.parseSafeDate(paidTime);

      if (cached) {
        cached.status = effectiveStatus;
        if (resolvedRef) cached.referenceNo = String(resolvedRef);
        if (effectiveStatus === 'settlement' && !cached.settlementTime) {
          cached.settlementTime = safeSettlementDate.toISOString();
        }
      }

      if (effectiveStatus === 'settlement' && this.prisma) {
        await this.markPaymentSettledInDb(orderId, {
          referenceNo: resolvedRef ? String(resolvedRef) : undefined,
          settlementTime: safeSettlementDate,
        });
      }
      if (!wasAlreadySettled && effectiveStatus === 'settlement' && cached?.kioskId) {
        realtimeHub.broadcastSessionEvent({
          event: 'PAYMENT_SETTLED',
          kioskId: cached.kioskId,
          partnerId: cached.partnerId,
          sessionId: cached.sessionId,
          amount: cached.grossAmount,
        });
      }

      return {
        success: true,
        orderId,
        status: effectiveStatus,
        settlementTime:
          cached?.settlementTime ||
          (effectiveStatus === 'settlement' ? safeSettlementDate.toISOString() : undefined),
        grossAmount: cached?.grossAmount,
        referenceNo: resolvedRef ? String(resolvedRef) : undefined,
        source: 'doku_query',
      };
    } catch (err: any) {
      return {
        success: false,
        orderId,
        status: cached?.status || 'pending',
        source: 'doku_query',
        error: err?.message || 'DOKU Checkout Query Network Error',
      };
    }
  }

  /**
   * Verifikasi timing-safe signature HTTP Notification Webhook DOKU Checkout (`HMACSHA256=...`)
   */
  public verifyCheckoutWebhookSignature(params: {
    endpointPath: string;
    rawBody: string;
    parsedBody: Record<string, unknown>;
    clientIdHeader?: string;
    requestIdHeader?: string;
    timestampHeader?: string;
    signatureHeader?: string;
  }): boolean {
    const env = getEnv();
    const expectedClientId = (env.DOKU_CLIENT_ID || '').trim();
    const secretKey = (env.DOKU_SECRET_KEY || '').trim();
    const providedClientId = (params.clientIdHeader || '').trim();
    const requestId = (params.requestIdHeader || '').trim();
    const timestamp = (params.timestampHeader || '').trim();
    const providedSig = (params.signatureHeader || '').trim();

    if (!expectedClientId || !secretKey || !providedClientId || !requestId || !timestamp || !providedSig) {
      return false;
    }

    const clientA = Buffer.from(providedClientId, 'utf8');
    const clientB = Buffer.from(expectedClientId, 'utf8');
    if (clientA.length !== clientB.length || !crypto.timingSafeEqual(clientA, clientB)) {
      return false;
    }

    const parsedTsMs = Date.parse(timestamp);
    if (Number.isNaN(parsedTsMs) || Math.abs(Date.now() - parsedTsMs) > WEBHOOK_TIMESTAMP_WINDOW_MS) {
      return false;
    }

    const candidateBodies = new Set<string>([params.rawBody, JSON.stringify(params.parsedBody)]);
    const sigA = Buffer.from(providedSig, 'utf8');

    for (const bodyStr of candidateBodies) {
      const expectedSig = signCheckoutRequest({
        clientId: expectedClientId,
        requestId,
        requestTimestamp: timestamp,
        requestTarget: params.endpointPath,
        body: bodyStr,
        secretKey,
      });
      const sigB = Buffer.from(expectedSig, 'utf8');
      if (sigA.length === sigB.length && crypto.timingSafeEqual(sigA, sigB)) {
        return true;
      }
    }

    return false;
  }

  /**
   * Memproses HTTP Notification Webhook dari DOKU Checkout (`POST /api/payments/doku/checkout-webhook`):
   * - Validasi Client-Id, anti-replay timestamp ±5 menit, Digest SHA-256 & HMACSHA256 timing-safe
   * - Validasi mata uang IDR, nominal, anti-downgrade settlement, & idempoten
   * - Balas HTTP 200 OK sesuai spesifikasi DOKU Checkout Notification
   */
  public async handleCheckoutWebhookNotification(params: {
    endpointPath: string;
    rawBody: string;
    body: Record<string, any>;
    headers: Record<string, string | string[] | undefined>;
  }): Promise<DokuWebhookResult> {
    const getHeader = (name: string): string => {
      const v = params.headers[name.toLowerCase()];
      return Array.isArray(v) ? String(v[0] || '') : String(v || '');
    };

    const isSignatureValid = this.verifyCheckoutWebhookSignature({
      endpointPath: params.endpointPath,
      rawBody: params.rawBody,
      parsedBody: params.body || {},
      clientIdHeader: getHeader('client-id'),
      requestIdHeader: getHeader('request-id'),
      timestampHeader: getHeader('request-timestamp'),
      signatureHeader: getHeader('signature'),
    });

    if (!isSignatureValid) {
      return {
        httpStatus: 401,
        responseCode: 'UNAUTHORIZED_SIGNATURE',
        responseMessage: 'Invalid DOKU Checkout signature',
        processed: false,
      };
    }

    const body = params.body || {};
    const orderId = String(body.order?.invoice_number || '').trim();
    const referenceNo =
      String(body.transaction?.original_request_id || body.service?.id || '').trim() || undefined;
    const txStatus = mapCheckoutTransactionStatus(body.transaction?.status || body.order?.status);
    const amountRaw = body.order?.amount;
    const parsedAmountNum =
      amountRaw !== undefined && amountRaw !== null && String(amountRaw).trim() !== ''
        ? Number(amountRaw)
        : NaN;
    const paidAmount = Number.isFinite(parsedAmountNum) ? Math.round(parsedAmountNum) : null;
    const currencyRaw = body.order?.currency;

    if (!orderId) {
      return {
        httpStatus: 400,
        responseCode: 'INVALID_INVOICE',
        responseMessage: 'Missing order.invoice_number',
        processed: false,
      };
    }

    if (currencyRaw !== undefined && String(currencyRaw).trim().toUpperCase() !== 'IDR') {
      return {
        httpStatus: 400,
        responseCode: 'INVALID_CURRENCY',
        responseMessage: `Invalid currency: expected IDR, received ${String(currencyRaw)}`,
        processed: false,
        orderId,
      };
    }

    if (txStatus === 'settlement' && (paidAmount === null || paidAmount <= 0)) {
      return {
        httpStatus: 400,
        responseCode: 'INVALID_AMOUNT',
        responseMessage: 'Invalid or missing settlement amount',
        processed: false,
        orderId,
      };
    }

    const cached = orderStatusCache.get(orderId);
    let alreadySettled = cached?.status === 'settlement';
    let expectedAmount: number | null = cached ? cached.grossAmount : null;
    let resolvedKioskId: string | undefined = cached?.kioskId;
    let resolvedPartnerId: string | null | undefined = cached?.partnerId;

    if (this.prisma?.payment?.findUnique && (expectedAmount === null || !alreadySettled || !resolvedKioskId || resolvedPartnerId === undefined)) {
      try {
        const dbPay = await this.prisma.payment.findUnique({
          where: { orderId },
          select: {
            grossAmount: true,
            transactionStatus: true,
            session: { select: { kioskId: true, kiosk: { select: { partnerId: true } } } },
          },
        });
        if (dbPay) {
          if (expectedAmount === null) expectedAmount = dbPay.grossAmount;
          if (dbPay.transactionStatus === 'settlement') alreadySettled = true;
          if (!resolvedKioskId && dbPay.session?.kioskId) resolvedKioskId = dbPay.session.kioskId;
          if (resolvedPartnerId === undefined && dbPay.session?.kiosk) {
            resolvedPartnerId = dbPay.session.kiosk.partnerId ?? null;
          }
        }
      } catch {
        // Non-fatal untuk Lazy Cloud Sync
      }
    }

    if (alreadySettled) {
      if (cached) cached.status = 'settlement';
      return {
        httpStatus: 200,
        responseCode: 'OK',
        responseMessage: 'Already settled',
        processed: true,
        orderId,
        status: 'settlement',
      };
    }

    if (expectedAmount !== null && paidAmount !== null && paidAmount !== expectedAmount) {
      return {
        httpStatus: 400,
        responseCode: 'AMOUNT_MISMATCH',
        responseMessage: `Amount mismatch: expected ${expectedAmount}, received ${paidAmount}`,
        processed: false,
        orderId,
      };
    }

    const paidTimeStr = body.transaction?.date || body.order?.date;
    const settlementDate = this.parseSafeDate(paidTimeStr);
    const settlementIso = settlementDate.toISOString();

    unknownOrderNegativeCache.delete(orderId);
    if (cached) {
      cached.mode = 'checkout';
      cached.status = txStatus;
      if (referenceNo) cached.referenceNo = referenceNo;
      if (!cached.kioskId && resolvedKioskId) cached.kioskId = resolvedKioskId;
      if (cached.partnerId === undefined && resolvedPartnerId !== undefined) cached.partnerId = resolvedPartnerId;
      if (txStatus === 'settlement') {
        cached.settlementTime = settlementIso;
      }
    } else {
      this.pruneOrderCache();
      orderStatusCache.set(orderId, {
        orderId,
        mode: 'checkout',
        referenceNo,
        kioskId: resolvedKioskId,
        partnerId: resolvedPartnerId,
        grossAmount: paidAmount ?? 0,
        qrString: '',
        status: txStatus,
        expiryTimeMs: Date.now() + 3600 * 1000,
        settlementTime: txStatus === 'settlement' ? settlementIso : undefined,
        createdAtMs: Date.now(),
        lastQueryAtMs: Date.now(),
      });
    }

    if (this.prisma && txStatus === 'settlement') {
      try {
        await this.markPaymentSettledInDb(orderId, {
          referenceNo,
          settlementTime: settlementDate,
          rethrowOnDbError: true,
        });
      } catch (dbErr: any) {
        console.error(`[DokuService] Gagal menulis checkout settlement webhook ke DB (${orderId}):`, dbErr?.message || dbErr);
        return {
          httpStatus: 503,
          responseCode: 'TEMPORARY_DB_ERROR',
          responseMessage: 'Temporary Database Error',
          processed: false,
          orderId,
        };
      }
    }

    if (txStatus === 'settlement' && resolvedKioskId) {
      realtimeHub.broadcastSessionEvent({
        event: 'PAYMENT_SETTLED',
        kioskId: resolvedKioskId,
        partnerId: resolvedPartnerId,
        sessionId: cached?.sessionId,
        amount: paidAmount ?? cached?.grossAmount,
      });
    }

    return {
      httpStatus: 200,
      responseCode: 'OK',
      responseMessage: 'Notification processed',
      processed: true,
      orderId,
      status: txStatus,
    };
  }

  /**
   * Verifikasi timing-safe signature Webhook SNAP BI DOKU (`X-SIGNATURE`)
   */
  public verifyWebhookSignature(params: {
    method: string;
    endpointPath: string;
    rawBody: string;
    parsedBody: Record<string, unknown>;
    signatureHeader?: string;
    timestampHeader?: string;
    authorizationHeader?: string;
  }): boolean {
    const env = getEnv();
    const secretKey = (env.DOKU_SECRET_KEY || '').trim();
    const providedSig = (params.signatureHeader || '').trim();
    const timestamp = (params.timestampHeader || '').trim();

    if (!secretKey || !providedSig || !timestamp) {
      return false;
    }

    // Anti-Replay Window SNAP BI: tolak X-TIMESTAMP yang tidak valid atau melampaui jendela ±5 menit
    const parsedTsMs = Date.parse(timestamp);
    if (Number.isNaN(parsedTsMs) || Math.abs(Date.now() - parsedTsMs) > WEBHOOK_TIMESTAMP_WINDOW_MS) {
      return false;
    }

    const authHeader = (params.authorizationHeader || '').trim();
    const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : '';

    const candidateBodies = new Set<string>([
      params.rawBody,
      JSON.stringify(params.parsedBody),
    ]);
    const candidateTokens = bearerToken ? [bearerToken, ''] : [''];

    for (const bodyStr of candidateBodies) {
      for (const tok of candidateTokens) {
        const expected = signSnapSymmetric({
          method: params.method,
          endpointPath: params.endpointPath,
          accessToken: tok,
          body: bodyStr,
          timestamp,
          secretKey,
        });

        const bufA = Buffer.from(providedSig, 'utf8');
        const bufB = Buffer.from(expected, 'utf8');
        if (bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB)) {
          return true;
        }
      }
    }

    return false;
  }

  /**
   * Memproses notifikasi Webhook pembayaran QRIS SNAP BI dari DOKU:
   * - Validasi X-SIGNATURE (HMAC-SHA512 timing-safe)
   * - Validasi kecocokan nominal (anti spoofing)
   * - Idempoten (aman jika DOKU melakukan retry webhook)
   * - Update RAM cache + DB Payment -> respon standar SNAP BI `2005600`
   */
  public async handleWebhookNotification(params: {
    method: string;
    endpointPath: string;
    rawBody: string;
    body: Record<string, any>;
    headers: Record<string, string | string[] | undefined>;
  }): Promise<DokuWebhookResult> {
    const getHeader = (name: string): string => {
      const v = params.headers[name.toLowerCase()];
      return Array.isArray(v) ? String(v[0] || '') : String(v || '');
    };

    const isSignatureValid = this.verifyWebhookSignature({
      method: params.method,
      endpointPath: params.endpointPath,
      rawBody: params.rawBody,
      parsedBody: params.body || {},
      signatureHeader: getHeader('x-signature'),
      timestampHeader: getHeader('x-timestamp'),
      authorizationHeader: getHeader('authorization'),
    });

    if (!isSignatureValid) {
      return {
        httpStatus: 401,
        responseCode: '4015600',
        responseMessage: 'Unauthorized Signature',
        processed: false,
      };
    }

    const body = params.body || {};
    const orderId = String(body.originalPartnerReferenceNo || body.partnerReferenceNo || '').trim();
    const referenceNo = String(body.originalReferenceNo || body.referenceNo || '').trim() || undefined;
    const txStatus = mapSnapTransactionStatus(body.latestTransactionStatus);
    const amountRaw = body.amount?.value;
    const parsedAmountNum = amountRaw !== undefined && amountRaw !== null && String(amountRaw).trim() !== ''
      ? Number(amountRaw)
      : NaN;
    const paidAmount = Number.isFinite(parsedAmountNum) ? Math.round(parsedAmountNum) : null;
    const currencyRaw = body.amount?.currency;

    if (!orderId) {
      return {
        httpStatus: 400,
        responseCode: '4005602',
        responseMessage: 'Invalid Mandatory Field partnerReferenceNo',
        processed: false,
      };
    }

    // Validasi mata uang: hanya IDR yang sah untuk transaksi domestik QRIS Indonesia
    if (currencyRaw !== undefined && String(currencyRaw).trim().toUpperCase() !== 'IDR') {
      return {
        httpStatus: 400,
        responseCode: '4005601',
        responseMessage: `Invalid currency: expected IDR, received ${String(currencyRaw)}`,
        processed: false,
        orderId,
      };
    }

    // Untuk notifikasi settlement, nominal wajib valid dan > 0 (cegah bypass null amount)
    if (txStatus === 'settlement' && (paidAmount === null || paidAmount <= 0)) {
      return {
        httpStatus: 400,
        responseCode: '4005601',
        responseMessage: 'Invalid or missing settlement amount',
        processed: false,
        orderId,
      };
    }

    const cached = orderStatusCache.get(orderId);
    let alreadySettled = cached?.status === 'settlement';

    // Anti-Spoofing Nominal & proteksi status settlement + isolasi kepemilikan kiosk di DB
    let expectedAmount: number | null = cached ? cached.grossAmount : null;
    let resolvedKioskId: string | undefined = cached?.kioskId;
    let resolvedPartnerId: string | null | undefined = cached?.partnerId;
    if (this.prisma?.payment?.findUnique && (expectedAmount === null || !alreadySettled || !resolvedKioskId || resolvedPartnerId === undefined)) {
      try {
        const dbPay = await this.prisma.payment.findUnique({
          where: { orderId },
          select: {
            grossAmount: true,
            transactionStatus: true,
            session: { select: { kioskId: true, kiosk: { select: { partnerId: true } } } },
          },
        });
        if (dbPay) {
          if (expectedAmount === null) {
            expectedAmount = dbPay.grossAmount;
          }
          if (dbPay.transactionStatus === 'settlement') {
            alreadySettled = true;
          }
          if (!resolvedKioskId && dbPay.session?.kioskId) {
            resolvedKioskId = dbPay.session.kioskId;
          }
          if (resolvedPartnerId === undefined && dbPay.session?.kiosk) {
            resolvedPartnerId = dbPay.session.kiosk.partnerId ?? null;
          }
        }
      } catch {
        // Abaikan jika DB belum menyimpan record pending (Lazy Cloud Sync)
      }
    }

    // Anti-Downgrade State Machine: order yang sudah settled TIDAK BOLEH turun kembali ke pending/expire/cancel
    if (alreadySettled) {
      if (cached) {
        cached.status = 'settlement';
      }
      return {
        httpStatus: 200,
        responseCode: '2005600',
        responseMessage: 'Successful',
        processed: true,
        orderId,
        status: 'settlement',
      };
    }

    if (expectedAmount !== null && paidAmount !== null && paidAmount !== expectedAmount) {
      return {
        httpStatus: 400,
        responseCode: '4005601',
        responseMessage: `Amount mismatch: expected ${expectedAmount}, received ${paidAmount}`,
        processed: false,
        orderId,
      };
    }

    const paidTimeStr = body.paidTime || body.additionalInfo?.paidTime || body.transactionDate;
    const settlementDate = paidTimeStr ? new Date(paidTimeStr) : new Date();
    const settlementIso = Number.isNaN(settlementDate.getTime())
      ? new Date().toISOString()
      : settlementDate.toISOString();

    unknownOrderNegativeCache.delete(orderId);
    if (cached) {
      cached.status = txStatus;
      if (referenceNo) cached.referenceNo = referenceNo;
      if (!cached.kioskId && resolvedKioskId) cached.kioskId = resolvedKioskId;
      if (cached.partnerId === undefined && resolvedPartnerId !== undefined) cached.partnerId = resolvedPartnerId;
      if (txStatus === 'settlement') {
        cached.settlementTime = settlementIso;
      }
    } else {
      this.pruneOrderCache();
      orderStatusCache.set(orderId, {
        orderId,
        referenceNo,
        kioskId: resolvedKioskId,
        partnerId: resolvedPartnerId,
        grossAmount: paidAmount ?? 0,
        qrString: String(body.additionalInfo?.qrContent || ''),
        status: txStatus,
        expiryTimeMs: Date.now() + 3600 * 1000,
        settlementTime: txStatus === 'settlement' ? settlementIso : undefined,
        createdAtMs: Date.now(),
        lastQueryAtMs: Date.now(),
      });
    }

    if (this.prisma && txStatus === 'settlement') {
      try {
        await this.markPaymentSettledInDb(orderId, {
          referenceNo,
          settlementTime: new Date(settlementIso),
          rethrowOnDbError: true,
        });
      } catch (dbErr: any) {
        console.error(`[DokuService] Gagal menulis settlement webhook ke DB (${orderId}):`, dbErr?.message || dbErr);
        return {
          httpStatus: 503,
          responseCode: '5005600',
          responseMessage: 'Temporary Database Error',
          processed: false,
          orderId,
        };
      }
    }

    if (txStatus === 'settlement' && resolvedKioskId) {
      realtimeHub.broadcastSessionEvent({
        event: 'PAYMENT_SETTLED',
        kioskId: resolvedKioskId,
        partnerId: resolvedPartnerId,
        sessionId: cached?.sessionId,
        amount: paidAmount ?? cached?.grossAmount,
      });
    }

    return {
      httpStatus: 200,
      responseCode: '2005600',
      responseMessage: 'Successful',
      processed: true,
      orderId,
      status: txStatus,
    };
  }

  private async persistPaymentBestEffort(params: {
    orderId: string;
    sessionId: string;
    grossAmount: number;
    qrString: string;
    referenceNo?: string;
    status: NormalizedPaymentStatus;
    expiryTime: Date;
  }): Promise<void> {
    if (!this.prisma) return;
    const sessionExists = await this.prisma.session.findUnique({
      where: { id: params.sessionId },
      select: { id: true },
    });
    if (!sessionExists) return;

    await this.prisma.payment.upsert({
      where: { orderId: params.orderId },
      update: {
        qrString: params.qrString,
        gatewayReferenceNo: params.referenceNo || undefined,
        expiryTime: params.expiryTime,
      },
      create: {
        sessionId: params.sessionId,
        orderId: params.orderId,
        grossAmount: params.grossAmount,
        paymentType: 'qris',
        transactionStatus: params.status,
        qrString: params.qrString,
        gatewayReferenceNo: params.referenceNo || null,
        isVerified: params.status === 'settlement',
        expiryTime: params.expiryTime,
      },
    });
  }

  private async markPaymentSettledInDb(
    orderId: string,
    meta: { referenceNo?: string; settlementTime: Date; rethrowOnDbError?: boolean }
  ): Promise<void> {
    if (!this.prisma?.payment?.findUnique || !this.prisma?.payment?.update) return;
    try {
      const existing = await this.prisma.payment.findUnique({
        where: { orderId },
        select: { id: true, transactionStatus: true },
      });
      // Record sesi belum disinkronkan oleh Kiosk (Lazy Cloud Sync) -> aman di-skip tanpa retry
      if (!existing || existing.transactionStatus === 'settlement') return;

      await this.prisma.payment.update({
        where: { orderId },
        data: {
          transactionStatus: 'settlement',
          isVerified: true,
          settlementTime: meta.settlementTime,
          ...(meta.referenceNo ? { gatewayReferenceNo: meta.referenceNo } : {}),
        },
      });
      TransactionEngineService.invalidateCache();
    } catch (err: any) {
      if (meta.rethrowOnDbError) {
        throw err;
      }
      // Fallback query polling: jangan gagalkan respons polling klien hanya karena glitch DB sesaat
      console.warn(`[DokuService] markPaymentSettledInDb non-fatal error (${orderId}):`, err?.message || err);
    }
  }
}

