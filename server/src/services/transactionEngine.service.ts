// server/src/services/transactionEngine.service.ts
// Engine Khusus Pengolahan & Kategorisasi Transaksi Finansial MinjaPhotobooth
// Mengklasifikasikan transaksi: QRIS, Tunai Kasir, Kode Akses (PASS), Cetak Ekstra, dan Voucher Promo

import type { PrismaClient } from '@prisma/client';
import { formatSessionCode } from '../utils/session.util.js';
import { calculateWibDateRange } from '../utils/date.util.js';
import { escapeCsvCell } from '../utils/csv.util.js';

export type TransactionCategory =
  | 'QRIS'
  | 'CASH_DESK'
  | 'CASH_PASSCODE'
  | 'EXTRA_PRINTS'
  | 'VOUCHER_PROMO';

export type TransactionStatus =
  | 'SETTLEMENT'
  | 'PENDING'
  | 'EXPIRED'
  | 'CANCELLED';

export interface CategorizedTransactionItem {
  id: string;
  orderId: string;
  category: TransactionCategory;
  categoryLabel: string;
  categoryBadgeColor: 'indigo' | 'emerald' | 'amber' | 'cyan' | 'rose';
  
  // Finansial
  grossAmount: number;
  baseAmount: number;
  discountAmount: number;
  voucherCode?: string | null;
  hasVoucher: boolean;

  // Status
  status: TransactionStatus;
  statusLabel: string;
  isSettled: boolean;
  paymentType: string;

  // Konteks Sesi & Item
  sessionId: string;
  sessionCode: string;
  packageName: string;
  itemType: 'PACKAGE' | 'EXTRA_PRINT';
  extraPrintsCount: number;

  // Kasir / Operator / Token
  cashierName?: string;
  accessCode?: string;
  customerNote?: string;

  // Mitra & Booth Context
  partnerId?: string | null;
  partnerName?: string | null;
  kioskId?: string | null;
  kioskCode?: string | null;
  kioskName?: string | null;

  // Waktu
  createdAt: string;
  settlementTime?: string | null;
  isToday: boolean;
}

export interface TransactionSummaryDto {
  totalGrossRevenue: number;
  totalTransactions: number;
  todayGrossRevenue: number;
  todayTransactionsCount: number;
  monthlyGrossRevenue: number;
  monthlyTransactionsCount: number;
  periodGrossRevenue: number;
  periodTransactionsCount: number;
  periodLabel: string;

  breakdown: {
    qris: {
      count: number;
      totalRevenue: number;
      percentage: number;
    };
    cashDesk: {
      count: number;
      totalRevenue: number;
      percentage: number;
    };
    cashPasscode: {
      count: number;
      totalRevenue: number;
      percentage: number;
    };
    extraPrints: {
      count: number;
      totalRevenue: number;
      totalPrints: number;
    };
    voucherPromo: {
      count: number;
      totalDiscountGiven: number;
    };
  };

  // Shorthand helpers for direct access
  qris?: { count: number; totalAmount: number };
  cashDesk?: { count: number; totalAmount: number };
  cashPasscode?: { count: number; totalAmount: number };
  extraPrints?: { count: number; totalAmount: number; totalPrints: number };
  voucherPromo?: { voucherUsageCount: number; discountSavings: number };
}

export interface TransactionQueryFilters {
  category?: string;
  status?: string;
  isTodayOnly?: boolean;
  dateMode?: 'today' | 'monthly' | 'custom' | 'all';
  selectedDate?: string;   // YYYY-MM-DD
  selectedMonth?: string;  // YYYY-MM
  startDate?: string;      // YYYY-MM-DD or ISO
  endDate?: string;        // YYYY-MM-DD or ISO
  partnerId?: string;
  kioskId?: string;
  search?: string;
  limit?: number;
  offset?: number;
  page?: number;
}

// Cache terindeks per kunci filter (lintas instance service & lintas tab portal) untuk menekan egress Supabase
const SUMMARY_CACHE_TTL_MS = 60_000;
const AUDIT_CACHE_TTL_MS = 45_000;
const MAX_SUMMARY_CACHE_ENTRIES = 60;

const summaryCache = new Map<string, { expiresAt: number; promise: Promise<TransactionSummaryDto> }>();
const auditCache = new Map<string, { expiresAt: number; promise: Promise<Map<string, any>> }>();
const cacheInvalidationListeners = new Set<() => void>();

export function registerFinancialCacheInvalidator(listener: () => void): void {
  cacheInvalidationListeners.add(listener);
}

export class TransactionEngineService {
  constructor(private prisma: PrismaClient) {}

  /** Paksa refresh cache (dipanggil setelah ada pembayaran baru / mutasi finansial) */
  public static invalidateCache(): void {
    summaryCache.clear();
    auditCache.clear();
    for (const listener of cacheInvalidationListeners) {
      try {
        listener();
      } catch {
        // ignore listener failure
      }
    }
  }

  /**
   * Menghitung rentang waktu WIB (UTC+7) dari parameter filter tanggal.
   */
  private resolveFilterDateBounds(filters?: TransactionQueryFilters): {
    start?: Date;
    end?: Date;
    periodLabel: string;
  } {
    const now = new Date();
    const explicitMode = filters?.dateMode;

    const resolveToday = () => {
      const { rangeStart: start, rangeEnd: end } = filters?.selectedDate
        ? calculateWibDateRange('custom', filters.selectedDate, filters.selectedDate)
        : calculateWibDateRange('today');
      const labelDate = filters?.selectedDate ? new Date(`${filters.selectedDate}T12:00:00+07:00`) : now;
      return {
        start,
        end,
        periodLabel: `Harian (${labelDate.toLocaleDateString('id-ID', {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
          timeZone: 'Asia/Jakarta',
        })})`,
      };
    };

    const resolveMonthly = () => {
      const wibNow = new Date(Date.now() + 7 * 3600 * 1000);
      const defaultMonth = `${wibNow.getUTCFullYear()}-${String(wibNow.getUTCMonth() + 1).padStart(2, '0')}`;
      const monthStr = filters?.selectedMonth || defaultMonth;
      const parts = monthStr.split('-').map(Number);
      const y = parts[0] ?? wibNow.getUTCFullYear();
      const m = parts[1] ?? wibNow.getUTCMonth() + 1;
      const start = new Date(Date.UTC(y, m - 1, 1, 0, 0, 0, 0) - 7 * 3600 * 1000);
      const end = new Date(Date.UTC(y, m, 0, 23, 59, 59, 999) - 7 * 3600 * 1000);
      const monthName = start.toLocaleDateString('id-ID', {
        month: 'long',
        year: 'numeric',
        timeZone: 'Asia/Jakarta',
      });
      return { start, end, periodLabel: `Bulan ${monthName}` };
    };

    const resolveCustom = () => {
      let start: Date | undefined;
      let end: Date | undefined;
      if (filters?.startDate && filters?.endDate) {
        const range = calculateWibDateRange('custom', filters.startDate, filters.endDate);
        start = range.rangeStart;
        end = range.rangeEnd;
      } else {
        if (filters?.startDate) {
          start = calculateWibDateRange('custom', filters.startDate, filters.startDate).rangeStart;
        }
        if (filters?.endDate) {
          end = calculateWibDateRange('custom', filters.endDate, filters.endDate).rangeEnd;
        }
      }
      const s = filters?.startDate
        ? new Date(`${filters.startDate}T12:00:00+07:00`).toLocaleDateString('id-ID', {
            day: 'numeric',
            month: 'short',
            timeZone: 'Asia/Jakarta',
          })
        : 'Awal';
      const e = filters?.endDate
        ? new Date(`${filters.endDate}T12:00:00+07:00`).toLocaleDateString('id-ID', {
            day: 'numeric',
            month: 'short',
            year: 'numeric',
            timeZone: 'Asia/Jakarta',
          })
        : 'Hari Ini';
      return { start, end, periodLabel: `Rentang (${s} - ${e})` };
    };

    // Mode eksplisit selalu menang penuh (mencegah selectedMonth membajak mode 'custom' atau 'all')
    if (explicitMode) {
      switch (explicitMode) {
        case 'today':
          return resolveToday();
        case 'monthly':
          return resolveMonthly();
        case 'custom':
          return resolveCustom();
        case 'all':
          return { periodLabel: 'Semua Waktu' };
      }
    }

    if (filters?.isTodayOnly) return resolveToday();
    if (filters?.selectedMonth) return resolveMonthly();
    if (filters?.startDate || filters?.endDate) return resolveCustom();

    return { periodLabel: 'Semua Waktu' };
  }

  /**
   * Membangun Prisma WHERE clause komersial langsung di PostgreSQL agar tidak pernah menarik 10.000 baris mentah ke RAM.
   */
  private buildCommercialWhere(
    filters?: TransactionQueryFilters,
    overrideRange?: { start?: Date; end?: Date; settledOnly?: boolean }
  ): any {
    const andClauses: any[] = [
      { paymentType: { notIn: ['TEST_BYPASS', 'test_bypass', 'BYPASS_PARTNER'] } },
      { OR: [{ grossAmount: { gt: 0 } }, { paymentType: 'promo_free' }] },
      { orderId: { not: { startsWith: 'TEST-' } } },
    ];

    if (overrideRange?.settledOnly) {
      andClauses.push({ transactionStatus: 'settlement' });
    } else if (filters?.status && filters.status !== 'ALL') {
      const normalizedStatus = ['SETTLED', 'LUNAS', 'COMPLETED'].includes(filters.status.toUpperCase())
        ? 'SETTLEMENT'
        : filters.status.toUpperCase();
      if (normalizedStatus === 'SETTLEMENT') {
        andClauses.push({ transactionStatus: 'settlement' });
      } else if (normalizedStatus === 'PENDING') {
        andClauses.push({ transactionStatus: 'pending' });
      } else if (normalizedStatus === 'EXPIRED') {
        andClauses.push({ transactionStatus: 'expire' });
      } else if (normalizedStatus === 'CANCELLED') {
        andClauses.push({ transactionStatus: { in: ['cancel', 'deny', 'refund'] } });
      }
    }

    // Filter Mitra & Booth langsung di relasi SQL
    const sessionFilter: Record<string, any> = {};
    if (filters?.kioskId && filters.kioskId !== 'ALL') {
      sessionFilter.kioskId = filters.kioskId;
    }
    if (filters?.partnerId && filters.partnerId !== 'ALL') {
      sessionFilter.kiosk = { partnerId: filters.partnerId };
    }
    if (Object.keys(sessionFilter).length > 0) {
      andClauses.push({ session: sessionFilter });
    }

    const start = overrideRange ? overrideRange.start : this.resolveFilterDateBounds(filters).start;
    const end = overrideRange ? overrideRange.end : this.resolveFilterDateBounds(filters).end;
    if (start || end) {
      const timeCond: Record<string, Date> = {};
      if (start) timeCond.gte = start;
      if (end) timeCond.lte = end;
      andClauses.push({
        OR: [
          { settlementTime: timeCond },
          { settlementTime: null, createdAt: timeCond },
        ],
      });
    }

    return { AND: andClauses };
  }

  private getPaymentSelect() {
    return {
      id: true,
      orderId: true,
      grossAmount: true,
      paymentType: true,
      transactionStatus: true,
      sessionId: true,
      createdAt: true,
      settlementTime: true,
      session: {
        select: {
          basePrice: true,
          additionalPrints: true,
          kioskId: true,
          packageName: true,
          package: { select: { name: true } },
          accessCode: { select: { code: true, customerNote: true, cashierName: true } },
          kiosk: { select: { partnerId: true, code: true, name: true, partner: { select: { name: true } } } },
        },
      },
    } as const;
  }

  /**
   * Memuat metadata audit log tunai/voucher secara terikat ke rentang waktu (bukan 2.500 baris all-time).
   */
  private loadScopedAuditMap(start?: Date, end?: Date): Promise<Map<string, any>> {
    const cacheKey = `${start ? start.toISOString().slice(0, 13) : 'all'}|${end ? end.toISOString().slice(0, 13) : 'all'}`;
    const now = Date.now();
    const cached = auditCache.get(cacheKey);
    if (cached && now < cached.expiresAt) {
      return cached.promise;
    }

    const promise = (async () => {
      const where: any = {
        action: {
          in: ['CASH_PAYMENT_CONFIRMED', 'ACCESS_CODE_REDEEMED', 'VOUCHER_APPLIED'],
        },
      };
      if (start || end) {
        const createdAt: Record<string, Date> = {};
        // Beri buffer 1 hari untuk toleransi settlement tertunda
        if (start) createdAt.gte = new Date(start.getTime() - 24 * 3600 * 1000);
        if (end) createdAt.lte = new Date(end.getTime() + 24 * 3600 * 1000);
        where.createdAt = createdAt;
      }

      const auditLogs = await this.prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: start || end ? 500 : 1000,
        select: { details: true },
      });

      const auditMap = new Map<string, any>();
      for (const log of auditLogs) {
        if (log.details && typeof log.details === 'object') {
          const d = log.details as any;
          if (d.orderId) auditMap.set(d.orderId, { ...d, ...(auditMap.get(d.orderId) || {}) });
          if (d.sessionId) auditMap.set(d.sessionId, { ...d, ...(auditMap.get(d.sessionId) || {}) });
          if (d.code) auditMap.set(d.code, { ...d, ...(auditMap.get(d.code) || {}) });
        }
      }
      return auditMap;
    })();

    if (auditCache.size >= 24) {
      const firstKey = auditCache.keys().next().value;
      if (firstKey !== undefined) auditCache.delete(firstKey);
    }
    auditCache.set(cacheKey, { expiresAt: now + AUDIT_CACHE_TTL_MS, promise });
    promise.catch(() => {
      auditCache.delete(cacheKey);
    });
    return promise;
  }

  private mapPaymentToCategorized(
    p: any,
    auditMap: Map<string, any>,
    todayStart: Date,
    todayEnd: Date
  ): CategorizedTransactionItem {
    const isExtra = p.orderId.includes('-EXT-') || p.orderId.includes('-EXTPASS-');
    const isPromoFree = p.paymentType === 'promo_free';
    const isCashCode =
      !isPromoFree &&
      (p.paymentType === 'cash_access_code' ||
        p.paymentType === 'access_code' ||
        p.orderId.startsWith('CASH-CODE-') ||
        (Boolean(p.session?.accessCode) && !isExtra && p.paymentType !== 'cash' && p.paymentType !== 'qris'));
    const isCashDesk = p.paymentType === 'cash' && !isCashCode && !isPromoFree;

    const audit = auditMap.get(p.orderId) || auditMap.get(p.sessionId);
    const voucherCode: string | null = audit?.voucherCode ? String(audit.voucherCode) : null;
    let basePrice = p.session?.basePrice || (isPromoFree ? 0 : p.grossAmount);
    let discountAmount = 0;

    if (!isExtra && audit?.discountAmount) {
      discountAmount = Number(audit.discountAmount);
      if (basePrice <= p.grossAmount) {
        basePrice = p.grossAmount + discountAmount;
      }
    } else if (!isExtra && basePrice > p.grossAmount) {
      discountAmount = basePrice - p.grossAmount;
    }

    const hasVoucher = discountAmount > 0 || isPromoFree;

    let category: TransactionCategory = 'QRIS';
    let categoryLabel = 'QRIS (DOKU)';
    let categoryBadgeColor: 'indigo' | 'emerald' | 'amber' | 'cyan' | 'rose' = 'indigo';

    if (isExtra) {
      category = 'EXTRA_PRINTS';
      categoryLabel = 'Cetak Tambahan';
      categoryBadgeColor = 'cyan';
    } else if (isPromoFree) {
      category = 'VOUCHER_PROMO';
      categoryLabel = 'Voucher Promo 100%';
      categoryBadgeColor = 'rose';
    } else if (isCashCode) {
      category = 'CASH_PASSCODE';
      categoryLabel = 'Kode Akses (PASS)';
      categoryBadgeColor = 'amber';
    } else if (isCashDesk) {
      category = 'CASH_DESK';
      categoryLabel = 'Tunai Kasir Desk';
      categoryBadgeColor = 'emerald';
    }

    let status: TransactionStatus = 'PENDING';
    let statusLabel = 'Menunggu Pembayaran';
    if (p.transactionStatus === 'settlement') {
      status = 'SETTLEMENT';
      statusLabel = 'Lunas / Berhasil';
    } else if (p.transactionStatus === 'expire') {
      status = 'EXPIRED';
      statusLabel = 'Kedaluwarsa';
    } else if (['cancel', 'deny', 'refund'].includes(p.transactionStatus)) {
      status = 'CANCELLED';
      statusLabel = 'Dibatalkan';
    }

    let cashierName = isCashDesk ? audit?.cashierName || audit?.operatorId || 'Petugas Kasir Booth' : undefined;
    let accessCode = p.session?.accessCode?.code;
    const customerNote = p.session?.accessCode?.customerNote || audit?.note || undefined;

    if (isCashCode) {
      accessCode = p.session?.accessCode?.code || (audit?.code ? String(audit.code) : undefined);
      cashierName = p.session?.accessCode?.cashierName || audit?.cashierName || 'Owner Remote';
    }

    const pkgName = isExtra
      ? `Tambahan Cetak (${p.session?.additionalPrints || 1} Lembar)`
      : p.session?.package?.name || (p.session as any)?.packageName || 'Sesi Foto Booth';

    const effectiveDate = p.settlementTime ? new Date(p.settlementTime) : new Date(p.createdAt);
    const isToday = effectiveDate >= todayStart && effectiveDate <= todayEnd;

    return {
      id: p.id,
      orderId: p.orderId,
      category,
      categoryLabel,
      categoryBadgeColor,
      grossAmount: p.grossAmount,
      baseAmount: basePrice,
      discountAmount,
      voucherCode,
      hasVoucher,
      status,
      statusLabel,
      isSettled: status === 'SETTLEMENT',
      paymentType: p.paymentType,
      sessionId: p.sessionId,
      sessionCode: formatSessionCode(p.sessionId),
      packageName: pkgName,
      itemType: isExtra ? 'EXTRA_PRINT' : 'PACKAGE',
      extraPrintsCount: p.session?.additionalPrints || (isExtra ? 1 : 0),
      cashierName,
      accessCode,
      customerNote,
      partnerId: p.session?.kiosk?.partnerId || null,
      partnerName: p.session?.kiosk?.partner?.name || (p.session?.kiosk ? 'Minja Pusat' : null),
      kioskId: p.session?.kioskId || null,
      kioskCode: p.session?.kiosk?.code || null,
      kioskName: p.session?.kiosk?.name || null,
      createdAt: effectiveDate.toISOString(),
      settlementTime: p.settlementTime ? p.settlementTime.toISOString() : null,
      isToday,
    };
  }

  /**
   * Memfilter transaksi terklasifikasi dengan predicate SQL yang ketat (bukan tarik 10.000 baris all-time).
   */
  private async getFilteredCategorized(
    filters?: TransactionQueryFilters,
    maxRows = 3000
  ): Promise<CategorizedTransactionItem[]> {
    const { start, end } = this.resolveFilterDateBounds(filters);
    const where = this.buildCommercialWhere(filters, { start, end });

    const [payments, auditMap] = await Promise.all([
      this.prisma.payment.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: maxRows,
        select: this.getPaymentSelect(),
      }),
      this.loadScopedAuditMap(start, end),
    ]);

    const { rangeStart: todayStart, rangeEnd: todayEnd } = calculateWibDateRange('today');
    let filtered = payments.map((p) => this.mapPaymentToCategorized(p, auditMap, todayStart, todayEnd));

    if (filters?.category && filters.category !== 'ALL') {
      if (filters.category === 'VOUCHER_PROMO') {
        filtered = filtered.filter((t) => t.hasVoucher || t.category === 'VOUCHER_PROMO');
      } else {
        filtered = filtered.filter((t) => t.category === filters.category);
      }
    }

    if (filters?.search && filters.search.trim()) {
      const q = filters.search.trim().toLowerCase();
      filtered = filtered.filter((t) => {
        return (
          t.orderId.toLowerCase().includes(q) ||
          t.sessionCode.toLowerCase().includes(q) ||
          t.packageName.toLowerCase().includes(q) ||
          (t.accessCode && t.accessCode.toLowerCase().includes(q)) ||
          (t.voucherCode && t.voucherCode.toLowerCase().includes(q)) ||
          (t.cashierName && t.cashierName.toLowerCase().includes(q)) ||
          (t.customerNote && t.customerNote.toLowerCase().includes(q))
        );
      });
    }

    return filtered;
  }

  /**
   * Mengambil daftar transaksi terklasifikasi dengan pagination langsung di PostgreSQL (fast path) untuk menekan egress.
   */
  async getCategorizedTransactions(filters?: TransactionQueryFilters): Promise<{
    items: CategorizedTransactionItem[];
    total: number;
    limit: number;
    offset: number;
    page: number;
    totalPages: number;
  }> {
    const limit = filters?.limit && filters.limit > 0 ? Math.min(200, filters.limit) : 50;
    const page = filters?.page && filters.page > 0 ? filters.page : 1;
    const offset = filters?.offset !== undefined && filters.offset >= 0 ? filters.offset : (page - 1) * limit;

    const needsInMemoryFilter = Boolean(
      (filters?.category && filters.category !== 'ALL') || (filters?.search && filters.search.trim())
    );

    // Fast path SQL pagination: hanya tarik tepat `limit` baris (mis. 20–50 baris) dari Supabase!
    if (!needsInMemoryFilter && typeof this.prisma.payment.count === 'function') {
      const { start, end } = this.resolveFilterDateBounds(filters);
      const where = this.buildCommercialWhere(filters, { start, end });
      const [total, payments, auditMap] = await Promise.all([
        this.prisma.payment.count({ where }),
        this.prisma.payment.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip: offset,
          take: limit,
          select: this.getPaymentSelect(),
        }),
        this.loadScopedAuditMap(start, end),
      ]);
      const { rangeStart: todayStart, rangeEnd: todayEnd } = calculateWibDateRange('today');
      const items = payments.map((p) => this.mapPaymentToCategorized(p, auditMap, todayStart, todayEnd));
      return {
        items,
        total,
        limit,
        offset,
        page,
        totalPages: Math.ceil(total / limit) || 1,
      };
    }

    const filtered = await this.getFilteredCategorized(filters, 3000);
    const total = filtered.length;
    const paginated = filtered.slice(offset, offset + limit);
    const totalPages = Math.ceil(total / limit) || 1;

    return {
      items: paginated,
      total,
      limit,
      offset,
      page,
      totalPages,
    };
  }

  /**
   * Menghasilkan ringkasan metrik finansial via SQL aggregate + cache 60 detik per kunci filter (hemat egress ~95%).
   */
  async getTransactionSummary(filters?: TransactionQueryFilters): Promise<TransactionSummaryDto> {
    const cacheKey = JSON.stringify({
      partnerId: filters?.partnerId || 'ALL',
      kioskId: filters?.kioskId || 'ALL',
      dateMode: filters?.dateMode || (filters?.isTodayOnly ? 'today' : 'all'),
      selectedDate: filters?.selectedDate || '',
      selectedMonth: filters?.selectedMonth || '',
      startDate: filters?.startDate || '',
      endDate: filters?.endDate || '',
    });

    const now = Date.now();
    const cached = summaryCache.get(cacheKey);
    if (cached && now < cached.expiresAt) {
      return cached.promise;
    }

    const promise = this.computeTransactionSummary(filters);
    if (summaryCache.size >= MAX_SUMMARY_CACHE_ENTRIES) {
      const oldestKey = summaryCache.keys().next().value;
      if (oldestKey !== undefined) summaryCache.delete(oldestKey);
    }
    summaryCache.set(cacheKey, { expiresAt: now + SUMMARY_CACHE_TTL_MS, promise });
    promise.catch(() => {
      summaryCache.delete(cacheKey);
    });
    return promise;
  }

  private async computeTransactionSummary(filters?: TransactionQueryFilters): Promise<TransactionSummaryDto> {
    const baseScope: TransactionQueryFilters = {
      partnerId: filters?.partnerId,
      kioskId: filters?.kioskId,
    };
    const { rangeStart: todayStart, rangeEnd: todayEnd } = calculateWibDateRange('today');
    const { rangeStart: monthStart, rangeEnd: monthEnd } = calculateWibDateRange('this_month');
    const { start: periodStart, end: periodEnd, periodLabel } = this.resolveFilterDateBounds(filters);

    const whereAllSettled = this.buildCommercialWhere(baseScope, { settledOnly: true });
    const whereAllPaid = { AND: [whereAllSettled, { grossAmount: { gt: 0 } }] };
    const whereTodayPaid = {
      AND: [this.buildCommercialWhere(baseScope, { start: todayStart, end: todayEnd, settledOnly: true }), { grossAmount: { gt: 0 } }],
    };
    const whereMonthPaid = {
      AND: [this.buildCommercialWhere(baseScope, { start: monthStart, end: monthEnd, settledOnly: true }), { grossAmount: { gt: 0 } }],
    };
    const wherePeriodSettled = this.buildCommercialWhere(baseScope, {
      start: periodStart,
      end: periodEnd,
      settledOnly: true,
    });

    // 1. Hitung total All-Time, Hari Ini, & Bulan Ini via SQL AGGREGATE (~100 bytes alih-alih menarik 10.000 baris!)
    const [allAgg, todayAgg, monthAgg, periodPaymentsRaw, auditMap] = await Promise.all([
      this.prisma.payment.aggregate({
        where: whereAllPaid,
        _sum: { grossAmount: true },
        _count: { id: true },
      }),
      this.prisma.payment.aggregate({
        where: whereTodayPaid,
        _sum: { grossAmount: true },
        _count: { id: true },
      }),
      this.prisma.payment.aggregate({
        where: whereMonthPaid,
        _sum: { grossAmount: true },
        _count: { id: true },
      }),
      // 2. Hanya tarik baris minimal untuk periode aktif (hari ini / bulan terpilih / rentang kustom)
      this.prisma.payment.findMany({
        where: wherePeriodSettled,
        orderBy: { createdAt: 'desc' },
        take: periodStart || periodEnd ? 5000 : 3000,
        select: {
          id: true,
          orderId: true,
          grossAmount: true,
          paymentType: true,
          transactionStatus: true,
          sessionId: true,
          createdAt: true,
          settlementTime: true,
          session: {
            select: {
              basePrice: true,
              additionalPrints: true,
              accessCode: { select: { code: true } },
            },
          },
        },
      }),
      this.loadScopedAuditMap(periodStart, periodEnd),
    ]);

    const totalGrossRevenue = Number(allAgg._sum.grossAmount || 0);
    const totalTransactions = Number(allAgg._count.id || 0);
    const todayGrossRevenue = Number(todayAgg._sum.grossAmount || 0);
    const todayTransactionsCount = Number(todayAgg._count.id || 0);
    const monthlyGrossRevenue = Number(monthAgg._sum.grossAmount || 0);
    const monthlyTransactionsCount = Number(monthAgg._count.id || 0);

    const periodSettled = periodPaymentsRaw.map((p) =>
      this.mapPaymentToCategorized(p, auditMap, todayStart, todayEnd)
    );

    const periodGrossRevenue = periodSettled.reduce((acc, curr) => acc + curr.grossAmount, 0);
    const periodTransactionsCount = periodSettled.filter((t) => t.grossAmount > 0).length;

    let qrisCount = 0;
    let qrisRevenue = 0;
    let cashDeskCount = 0;
    let cashDeskRevenue = 0;
    let cashPasscodeCount = 0;
    let cashPasscodeRevenue = 0;
    let extraPrintsCount = 0;
    let extraPrintsRevenue = 0;
    let totalExtraPrintsSheets = 0;
    let voucherPromoCount = 0;
    let totalDiscountGiven = 0;

    for (const t of periodSettled) {
      if (t.category === 'QRIS') {
        qrisCount++;
        qrisRevenue += t.grossAmount;
      } else if (t.category === 'CASH_DESK') {
        cashDeskCount++;
        cashDeskRevenue += t.grossAmount;
      } else if (t.category === 'CASH_PASSCODE') {
        cashPasscodeCount++;
        cashPasscodeRevenue += t.grossAmount;
      } else if (t.category === 'EXTRA_PRINTS') {
        extraPrintsCount++;
        extraPrintsRevenue += t.grossAmount;
        totalExtraPrintsSheets += t.extraPrintsCount || 1;
      }

      if (t.hasVoucher) {
        voucherPromoCount++;
        totalDiscountGiven += t.discountAmount;
      }
    }

    const calcPct = (val: number) => (periodGrossRevenue > 0 ? Math.round((val / periodGrossRevenue) * 100) : 0);

    return {
      totalGrossRevenue,
      totalTransactions,
      todayGrossRevenue,
      todayTransactionsCount,
      monthlyGrossRevenue,
      monthlyTransactionsCount,
      periodGrossRevenue,
      periodTransactionsCount,
      periodLabel,
      breakdown: {
        qris: {
          count: qrisCount,
          totalRevenue: qrisRevenue,
          percentage: calcPct(qrisRevenue),
        },
        cashDesk: {
          count: cashDeskCount,
          totalRevenue: cashDeskRevenue,
          percentage: calcPct(cashDeskRevenue),
        },
        cashPasscode: {
          count: cashPasscodeCount,
          totalRevenue: cashPasscodeRevenue,
          percentage: calcPct(cashPasscodeRevenue),
        },
        extraPrints: {
          count: extraPrintsCount,
          totalRevenue: extraPrintsRevenue,
          totalPrints: totalExtraPrintsSheets,
        },
        voucherPromo: {
          count: voucherPromoCount,
          totalDiscountGiven,
        },
      },
      // Shorthand helpers for direct access
      qris: { count: qrisCount, totalAmount: qrisRevenue },
      cashDesk: { count: cashDeskCount, totalAmount: cashDeskRevenue },
      cashPasscode: { count: cashPasscodeCount, totalAmount: cashPasscodeRevenue },
      extraPrints: { count: extraPrintsCount, totalAmount: extraPrintsRevenue, totalPrints: totalExtraPrintsSheets },
      voucherPromo: { voucherUsageCount: voucherPromoCount, discountSavings: totalDiscountGiven },
    };
  }

  /**
   * Ekspor data transaksi terklasifikasi ke format CSV komprehensif
   */
  async exportTransactionsCsv(filters?: TransactionQueryFilters): Promise<string> {
    const items = await this.getFilteredCategorized(filters);

    const header = [
      'Waktu Transaksi',
      'Nomor Order ID',
      'Mitra',
      'Booth / Lokasi',
      'Kode Sesi',
      'Kategori',
      'Metode Pembayaran',
      'Paket / Item',
      'Harga Normal (Rp)',
      'Diskon Voucher (Rp)',
      'Total Bayar (Rp)',
      'Status',
      'Kasir / Petugas',
      'Kode Akses',
      'Kode Voucher',
      'Catatan',
    ];

    const rows = items.map((t) => [
      t.createdAt,
      t.orderId,
      t.partnerName || 'Minja Pusat',
      t.kioskName ? `${t.kioskCode} - ${t.kioskName}` : 'Lokal',
      t.sessionCode,
      t.categoryLabel,
      t.paymentType,
      t.packageName,
      t.baseAmount,
      t.discountAmount,
      t.grossAmount,
      t.statusLabel,
      t.cashierName || '-',
      t.accessCode || '-',
      t.voucherCode || '-',
      t.customerNote || '-',
    ]);

    const csvContent = [
      header.map(escapeCsvCell).join(','),
      ...rows.map((row) => row.map(escapeCsvCell).join(',')),
    ].join('\r\n');

    return csvContent;
  }
}
