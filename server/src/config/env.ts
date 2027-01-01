// minja-cloud/server/src/config/env.ts
// Environment variable loader & validation for Minja Cloud VPS Platform

import { z } from 'zod';

const envSchema = z.object({
  // Central PostgreSQL Database
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  DIRECT_URL: z.string().optional(),

  // JWT Secret
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),

  // Opsional legacy env vars (autentikasi booth menggunakan per-kiosk Kiosk.apiKey di database)
  CLOUD_MASTER_KEY: z.string().default(''),
  BOOTH_API_KEY: z.string().default(''),

  // Email Delivery (SMTP / Nodemailer)
  SMTP_HOST: z.string().default('smtp.gmail.com'),
  SMTP_PORT: z
    .string()
    .default('587')
    .transform((v) => parseInt(v, 10)),
  SMTP_SECURE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  SMTP_USER: z.string().default(''),
  SMTP_PASS: z.string().default(''),
  SMTP_FROM: z.string().default('Minja Photobooth <noreply@minja.my.id>'),

  // Resend Email REST API
  RESEND_API_KEY: z.string().default(''),
  RESEND_FROM: z.string().default('Minja Photobooth <onboarding@resend.dev>'),

  // Cloudflare R2 / AWS S3 Object Storage (Galeri Publik 48 Jam & Bucket Privat Rilis OTA)
  S3_ENDPOINT: z.string().default(''),
  S3_ACCESS_KEY: z.string().default(''),
  S3_SECRET_KEY: z.string().default(''),
  S3_BUCKET_NAME: z.string().default('minjaphotobooth'),
  R2_RELEASE_BUCKET_NAME: z.string().default(''),
  S3_REGION: z.string().default('auto'),

  // Digital Gallery Public Domain & Private R2 Signed URLs
  GALLERY_BASE_URL: z.string().default('https://gallery.minja.my.id'),
  R2_PUBLIC_DOMAIN: z.string().default(''),
  R2_USE_SIGNED_URLS: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),

  // Payment Gateway: DOKU Dual Mode (Checkout API tanpa Merchant ID/SNAP BI ATAU SNAP BI Direct QRIS)
  DOKU_MODE: z.enum(['auto', 'checkout', 'snap']).default('auto'),
  DOKU_CLIENT_ID: z.string().default(''),
  DOKU_SECRET_KEY: z.string().default(''),
  DOKU_PRIVATE_KEY: z.string().default(''),
  DOKU_PRIVATE_KEY_PATH: z.string().default(''),
  DOKU_MERCHANT_ID: z.string().default(''),
  DOKU_TERMINAL_ID: z.string().default('MJA01'),
  DOKU_CHECKOUT_METHODS: z.string().default('QRIS'),
  DOKU_IS_PRODUCTION: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  DOKU_WEBHOOK_BASE_URL: z.string().default('https://rich.minja.my.id'),
  DOKU_CHECKOUT_PATH: z.string().default('/checkout/v1/payment'),
  DOKU_ORDER_STATUS_PREFIX: z.string().default('/orders/v1/status'),
  DOKU_TOKEN_PATH: z.string().default('/authorization/v1/access-token/b2b'),
  DOKU_QR_GENERATE_PATH: z.string().default('/snap-adapter/b2b/v1.0/qr/qr-mpm-generate'),
  DOKU_QR_QUERY_PATH: z.string().default('/snap-adapter/b2b/v1.0/qr/qr-mpm-query'),

  // App & Server
  NODE_ENV: z
    .enum(['development', 'production', 'test'])
    .default('development'),
  PORT: z
    .string()
    .default('3000')
    .transform((v) => parseInt(v, 10))
    .pipe(z.number().int().min(1).max(65535)),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
});

export type Env = z.infer<typeof envSchema>;

let _env: Env | null = null;

export function loadEnv(): Env {
  if (_env) return _env;

  const result = envSchema.safeParse(process.env);

  if (!result.success) {
    const formatted = result.error.issues
      .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');

    console.error(
      `\n❌ Minja Cloud Environment validation failed:\n${formatted}\n`
    );
    process.exit(1);
  }

  _env = result.data;
  return _env;
}

export function getEnv(): Env {
  if (!_env) {
    throw new Error('Environment not loaded. Call loadEnv() first.');
  }
  return _env;
}

export function reloadEnv(): Env {
  _env = null;
  return loadEnv();
}
