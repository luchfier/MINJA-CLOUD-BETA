// src/schemas/session.schema.ts
// Zod schemas untuk Sinkronisasi Sesi Selesai & Tiket Cetak dari Booth Kiosk

import { z } from 'zod';

export const createSessionSchema = z.object({
  id: z.string().min(3).max(64).optional(),
  packageId: z.string().optional(),
  packageName: z.string().max(120).optional(),
  additionalPrints: z.number().int().min(0).max(20).default(0),
});

export const settledPaymentSyncSchema = z.object({
  orderId: z.string().min(3).max(80),
  grossAmount: z.number().int().min(0),
  basePrice: z.number().int().min(0).optional(),
  discountAmount: z.number().int().min(0).optional(),
  paymentMethod: z.string().max(40).optional(),
  voucherCode: z.string().max(40).optional(),
  settlementTime: z.string().optional(),
  cashierName: z.string().max(80).optional(),
  cashierNote: z.string().max(200).optional(),
  printCopies: z.number().int().min(1).optional(),
});

export const completeSessionSchema = z.object({
  packageId: z.string().optional(),
  packageName: z.string().max(120).optional(),
  shotsTaken: z.number().int().min(0).default(0),
  photosSelected: z.number().int().min(0).default(0),
  photosPrinted: z.number().int().min(0).default(0),
  templateId: z.string().optional(),
  finalPhotoUrl: z
    .string()
    .trim()
    .max(2048, 'URL foto maksimal 2048 karakter')
    .refine(
      (val) =>
        val === '' ||
        (!val.toLowerCase().startsWith('data:') &&
          (val.startsWith('https://') || val.startsWith('http://') || val.startsWith('/storage/'))),
      'finalPhotoUrl dilarang berupa data URI Base64 dan harus berupa URL HTTP(S) atau path /storage/.'
    )
    .optional(),
  boothPaperRemaining: z.number().int().min(0).optional(),
  boothPaperEpoch: z.string().max(64).optional(),
  settledPayments: z.array(settledPaymentSyncSchema).optional(),
});

export type CreateSessionInput = z.infer<typeof createSessionSchema>;
export type CompleteSessionInput = z.infer<typeof completeSessionSchema>;
