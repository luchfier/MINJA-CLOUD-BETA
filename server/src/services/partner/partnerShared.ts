// server/src/services/partner/partnerShared.ts
// Tipe input, konstanta domain, dan helper murni bersama untuk modul layanan Partner (Tier 2 RBAC)

import type { Prisma } from '@prisma/client';
import { calculateWibDateRange, formatWibDateYmd } from '../../utils/date.util.js';
import { escapeCsvCell } from '../../utils/csv.util.js';
import { formatSessionCode } from '../../utils/session.util.js';

export { calculateWibDateRange, formatWibDateYmd, escapeCsvCell, formatSessionCode };

export interface CreatePartnerInput {
  name: string;
  email: string;
  password: string;
  phone?: string;
  revenueSharePct?: number;
}

export interface UpdatePartnerInput {
  name?: string;
  email?: string;
  password?: string;
  phone?: string | null;
  revenueSharePct?: number;
  receiptHeader?: string | null;
  receiptFooter?: string | null;
  receiptAddress?: string | null;
  receiptSocial?: string | null;
  receiptPolicy?: string | null;
  receiptPaperWidth?: number | null;
  receiptConfig?: any;
  isActive?: boolean;
}

export interface CreateOperatorInput {
  name: string;
  username: string;
  pin: string;
  kioskId?: string;
}

export interface UpdateOperatorInput {
  name?: string;
  pin?: string;
  kioskId?: string | null;
  isActive?: boolean;
}

export interface PartnerAuditMeta {
  adminId?: string | null;
  ipAddress?: string | null;
}

export interface UpdatePartnerOptions {
  allowAdminFields?: boolean;
}

export interface PartnerAnalyticsOptions {
  startDate?: Date;
  endDate?: Date;
}

export interface PartnerFinancialAnalyticsOptions {
  period?: string;
  startDate?: string;
  endDate?: string;
  kioskId?: string;
}

export interface PartnerTransactionsOptions {
  kioskId?: string;
  startDate?: string;
  endDate?: string;
  period?: string;
  status?: string;
  search?: string;
  page?: number;
  limit?: number;
  allowExportLimit?: boolean;
}

export interface PartnerTransactionsExportOptions {
  kioskId?: string;
  startDate?: string;
  endDate?: string;
  period?: string;
  status?: string;
  search?: string;
}

export interface PartnerSessionsOptions {
  kioskId?: string;
  startDate?: string;
  endDate?: string;
  search?: string;
  page?: number;
  limit?: number;
}

export interface CreatePartnerPassInput {
  packageId?: string | null;
  type?: string;
  extraPrints?: number;
  kioskId?: string | null;
  amount?: number;
  customerNote?: string;
  cashierName?: string;
  expiresInHours?: number;
}

export interface UpdateKioskPaperInput {
  paperRemaining?: number;
  paperTrackingEnabled?: boolean;
}

export interface UpdatePartnerKioskInput {
  name?: string;
  location?: string;
  code?: string;
  paperRollCapacity?: number;
}

export const PAPER_TRACKING_CONFIG_KEY = '__CFG:PAPER_TRACKING_ON__';

export const TEST_BYPASS_PAYMENT_TYPES = ['TEST_BYPASS', 'test_bypass', 'BYPASS_PARTNER'] as const;

export function getTestBypassPaymentTypes(): string[] {
  return [...TEST_BYPASS_PAYMENT_TYPES];
}

export function buildSettledSessionOrClause(): Prisma.SessionWhereInput[] {
  return [
    { state: 'COMPLETED' },
    { payments: { some: { transactionStatus: 'settlement' } } },
    { accessCode: { isNot: null } },
  ];
}

export function buildOwnerLogoPrefix(partnerId: string): string {
  const safeOwnerTag = partnerId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
  return `receipt_logo_${safeOwnerTag}_`;
}

export function isPaperTrackingEnabled(disabledPackageIds: unknown): boolean {
  return Array.isArray(disabledPackageIds) && disabledPackageIds.includes(PAPER_TRACKING_CONFIG_KEY);
}

export function calculatePartnerShare(grossAmount: number, revenueSharePct: number): number {
  return Math.round((grossAmount * revenueSharePct) / 100);
}

export function generateCommandId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}
