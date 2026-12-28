// src/schemas/voucher.schema.ts
// Zod schemas untuk Voucher Promosi & Validasi Diskon
// Sesuai API_CONTRACT.md §3.7

import { z } from 'zod';

export const validateVoucherSchema = z.object({
  code: z.string().trim().min(1, 'Kode voucher wajib diisi'),
  packageId: z.string().optional(),
  packagePrice: z.number().nonnegative().optional(),
  subtotal: z.number().nonnegative().default(0),
  kioskId: z.string().optional(),
}).transform((val) => ({
  code: val.code,
  packageId: val.packageId,
  subtotal: val.packagePrice !== undefined ? val.packagePrice : val.subtotal,
  kioskId: val.kioskId,
}));

const baseVoucherSchema = z.object({
  code: z.string().trim().min(2, 'Kode voucher minimal 2 karakter').toUpperCase(),
  name: z.string().trim().optional(),
  discountType: z.enum(['percentage', 'fixed']).default('percentage'),
  discountValue: z.number().int('Nilai diskon harus berupa bilangan bulat').positive('Nilai diskon harus lebih dari 0'),
  minSpend: z.number().int('Minimum belanja harus bilangan bulat').nonnegative().default(0),
  maxDiscount: z.number().int('Maksimum diskon harus bilangan bulat').positive().optional().nullable(),
  validFrom: z.string().optional(),
  validUntil: z.string().min(1, 'Tanggal berlaku wajib diisi'),
  usageLimit: z.number().int().positive().default(100),
  isActive: z.boolean().default(true),
  partnerId: z.string().optional().nullable(),
  kioskId: z.string().optional().nullable(),
});

export const createVoucherSchema = baseVoucherSchema.refine(
  (data) => data.discountType !== 'percentage' || data.discountValue <= 100,
  {
    message: 'Diskon persentase tidak boleh melebihi 100%.',
    path: ['discountValue'],
  }
);

export const updateVoucherSchema = baseVoucherSchema.partial().refine(
  (data) =>
    data.discountType !== 'percentage' ||
    data.discountValue === undefined ||
    data.discountValue <= 100,
  {
    message: 'Diskon persentase tidak boleh melebihi 100%.',
    path: ['discountValue'],
  }
);

export const consumeVoucherSchema = z.object({
  code: z.string().trim().min(1, 'Kode voucher wajib disertakan.'),
  sessionId: z.string().trim().max(80).optional(),
});

export type ValidateVoucherInput = z.infer<typeof validateVoucherSchema>;
export type CreateVoucherInput = z.infer<typeof createVoucherSchema>;
export type UpdateVoucherInput = z.infer<typeof updateVoucherSchema>;
export type ConsumeVoucherInput = z.infer<typeof consumeVoucherSchema>;

