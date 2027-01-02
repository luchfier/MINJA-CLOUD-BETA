// server/src/services/partner/partnerAnalytics.service.ts
// Domain Service: Analitik Finansial Mitra, Tren Harian WIB, Breakdown Multi-Channel,
// Ledger Transaksi Terfilter, dan Ekspor CSV

import type { PrismaClient } from '@prisma/client';
import { AppError, ErrorCode } from '../../types/common.types.js';
import {
  calculateWibDateRange,
  escapeCsvCell,
  formatSessionCode,
  buildSettledSessionOrClause,
  calculatePartnerShare,
  getTestBypassPaymentTypes,
  type PartnerAnalyticsOptions,
  type PartnerFinancialAnalyticsOptions,
  type PartnerTransactionsOptions,
  type PartnerTransactionsExportOptions,
} from './partnerShared.js';

export class PartnerAnalyticsService {
  constructor(private prisma: PrismaClient) {}

  /**
   * Partner: Laporan omzet & performa booth milik partner
   */
  async getPartnerAnalytics(partnerId: string, options?: PartnerAnalyticsOptions) {
    const partner = await this.prisma.partner.findUnique({
      where: { id: partnerId },
      include: { kiosks: { select: { id: true, code: true, name: true } } },
    });
    if (!partner) {
      throw new AppError(404, ErrorCode.NOT_FOUND, 'Partner tidak ditemukan.');
    }

    const kioskIds = partner.kiosks.map((k) => k.id);
    const dateFilter: any = {};
    if (options?.startDate) dateFilter.gte = options.startDate;
    if (options?.endDate) dateFilter.lte = options.endDate;

    const eligibleSessions = await this.prisma.session.findMany({
      where: {
        kioskId: { in: kioskIds },
        totalPrice: { gt: 0 },
        payments: {
          none: {
            OR: [
              { paymentType: { in: getTestBypassPaymentTypes() } },
              { orderId: { startsWith: 'TEST-' } },
            ],
          },
        },
        OR: buildSettledSessionOrClause(),
        ...(Object.keys(dateFilter).length > 0 ? { createdAt: dateFilter } : {}),
      },
      select: {
        id: true,
        kioskId: true,
        totalPrice: true,
        photosPrinted: true,
        createdAt: true,
      },
    });

    const { rangeStart: startOfToday } = calculateWibDateRange('today');
    const { rangeStart: startOfMonth } = calculateWibDateRange('this_month');

    const todaySessions = eligibleSessions.filter((s) => s.createdAt >= startOfToday);
    const todayRevenue = todaySessions.reduce((acc, s) => acc + s.totalPrice, 0);

    const monthSessions = eligibleSessions.filter((s) => s.createdAt >= startOfMonth);
    const monthRevenue = monthSessions.reduce((acc, s) => acc + s.totalPrice, 0);

    const totalGrossRevenue = eligibleSessions.reduce((acc, s) => acc + s.totalPrice, 0);
    const totalPrints = eligibleSessions.reduce((acc, s) => acc + s.photosPrinted, 0);
    const partnerShare = calculatePartnerShare(totalGrossRevenue, partner.revenueSharePct);
    const minjaShare = totalGrossRevenue - partnerShare;
    const shareAmount = calculatePartnerShare(monthRevenue, partner.revenueSharePct);

    return {
      partner: {
        id: partner.id,
        name: partner.name,
        revenueSharePct: partner.revenueSharePct,
      },
      todayRevenue,
      monthRevenue,
      shareAmount,
      summary: {
        totalGrossRevenue,
        todayRevenue,
        monthRevenue,
        partnerShare,
        minjaShare,
        shareAmount,
        totalSessions: eligibleSessions.length,
        totalPrints,
      },
      kiosks: partner.kiosks,
    };
  }

  /**
   * Partner: Analisis Finansial Komprehensif Berdasarkan Periode & Booth
   * Mendukung filter: today, yesterday, 7d, 30d, this_month, last_month, custom, serta filter per booth
   */
  async getPartnerFinancialAnalytics(partnerId: string, options: PartnerFinancialAnalyticsOptions) {
    const partner = await this.prisma.partner.findUnique({
      where: { id: partnerId },
      include: {
        kiosks: {
          select: {
            id: true,
            code: true,
            name: true,
            status: true,
            paperRemaining: true,
            paperRollCapacity: true,
          },
        },
      },
    });

    if (!partner) {
      throw new AppError(404, ErrorCode.NOT_FOUND, 'Mitra tidak ditemukan.');
    }

    let targetKiosks = partner.kiosks;
    let selectedKiosk: any = null;

    if (options.kioskId && options.kioskId !== 'ALL') {
      selectedKiosk = partner.kiosks.find((k) => k.id === options.kioskId);
      if (!selectedKiosk) {
        throw new AppError(403, ErrorCode.FORBIDDEN, 'Booth tidak terdaftar di akun mitra Anda.');
      }
      targetKiosks = [selectedKiosk];
    }

    const kioskIds = targetKiosks.map((k) => k.id);
    const period = options.period || 'today';
    const { rangeStart, rangeEnd, periodLabel } = calculateWibDateRange(period, options.startDate, options.endDate);
    const { rangeStart: startOfTodayWib, rangeEnd: endOfTodayWib } = calculateWibDateRange('today');
    const { rangeStart: startOfMonthWib } = calculateWibDateRange('this_month');

    if (kioskIds.length === 0) {
      return {
        period,
        periodLabel,
        dateRange: {
          start: rangeStart.toISOString(),
          end: rangeEnd.toISOString(),
        },
        partner: {
          id: partner.id,
          name: partner.name,
          revenueSharePct: partner.revenueSharePct,
        },
        todayRevenue: 0,
        monthRevenue: 0,
        shareAmount: 0,
        kiosks: [],
        selectedKioskId: null,
        selectedKioskCode: null,
        selectedKioskName: null,
        summary: {
          totalGrossRevenue: 0,
          grossRevenue: 0,
          todayRevenue: 0,
          monthRevenue: 0,
          shareAmount: 0,
          partnerShare: 0,
          netPartnerShare: 0,
          minjaShare: 0,
          minjaRoyalty: 0,
          totalSessions: 0,
          aov: 0,
          totalPaperUsed: 0,
          totalPrints: 0,
          totalExtraPrints: 0,
          totalDiscountGiven: 0,
        },
        breakdown: {
          qris: { count: 0, totalAmount: 0, percentage: 0 },
          cashDesk: { count: 0, totalAmount: 0, percentage: 0 },
          cashPass: { count: 0, totalAmount: 0, percentage: 0 },
          extraPrints: { count: 0, totalAmount: 0, percentage: 0 },
          voucherPromo: { count: 0, discountSavings: 0 },
        },
        kiosksComparison: [],
        dailyTrend: [],
      };
    }

    // Ambil sesi berstatus lunas / selesai dalam rentang waktu terpilih
    const eligibleSessions = await this.prisma.session.findMany({
      where: {
        kioskId: { in: kioskIds },
        createdAt: { gte: rangeStart, lte: rangeEnd },
        OR: buildSettledSessionOrClause(),
      },
      include: {
        package: { select: { id: true, name: true, price: true } },
        kiosk: { select: { id: true, code: true, name: true } },
        accessCode: { select: { id: true, code: true, type: true, cashierName: true } },
        payments: {
          where: { transactionStatus: 'settlement' },
          select: { id: true, paymentType: true, grossAmount: true, orderId: true, transactionStatus: true },
        },
      },
      orderBy: { createdAt: 'asc' },
    });

    // Filter keluar sesi Mode Test / Bypass dari kalkulasi omzet & keuangan (tetap sertakan promo_free untuk catatan diskon voucher & cetak)
    const commercialSessions = eligibleSessions.filter((s) => {
      const hasExplicitBypass = s.payments.some(
        (p) =>
          p.paymentType === 'TEST_BYPASS' ||
          p.paymentType === 'test_bypass' ||
          p.paymentType === 'BYPASS_PARTNER' ||
          p.orderId?.startsWith('TEST-')
      );
      if (hasExplicitBypass) return false;
      const isPromoFree = s.payments.some((p) => p.paymentType === 'promo_free');
      return s.totalPrice > 0 || isPromoFree;
    });

    const paidSessions = commercialSessions.filter((s) => s.totalPrice > 0);
    const grossRevenue = paidSessions.reduce((acc, s) => acc + s.totalPrice, 0);
    const totalSessions = paidSessions.length;
    const netPartnerShare = calculatePartnerShare(grossRevenue, partner.revenueSharePct);
    const minjaRoyalty = grossRevenue - netPartnerShare;
    const aov = totalSessions > 0 ? Math.round(grossRevenue / totalSessions) : 0;
    const totalPaperUsed = commercialSessions.reduce((acc, s) => acc + s.photosPrinted, 0);
    const totalExtraPrints = commercialSessions.reduce((acc, s) => acc + s.additionalPrints, 0);

    // Payment Method Breakdown (Hanya transaksi komersial riil, tanpa double-counting cetak ekstra & mendukung multi-payment per sesi)
    let qrisAmount = 0;
    let qrisCount = 0;
    let cashDeskAmount = 0;
    let cashDeskCount = 0;
    let cashPassAmount = 0;
    let cashPassCount = 0;
    let extraPrintsAmount = 0;
    let extraPrintsCount = 0;
    let voucherCount = 0;
    let totalDiscountGiven = 0;

    const isExtraOrderId = (orderId?: string | null) =>
      Boolean(orderId && (orderId.includes('-EXT-') || orderId.includes('-EXTPASS-')));

    for (const s of commercialSessions) {
      const extraCost = s.additionalPrints > 0 && s.additionalPrintCost > 0 ? Math.min(s.totalPrice, s.additionalPrintCost) : 0;
      const inferredBase = s.basePrice || s.package?.price || 0;
      const normalBase = inferredBase > 0 ? inferredBase + extraCost : 0;
      if (normalBase > s.totalPrice) {
        voucherCount += 1;
        totalDiscountGiven += normalBase - s.totalPrice;
      }

      if (s.totalPrice <= 0) continue;

      const hasSplitPayments =
        s.payments.length > 1 ||
        s.payments.some((p) => isExtraOrderId(p.orderId) || p.paymentType === 'promo_free');

      if (hasSplitPayments) {
        let extraSheetAccounted = false;
        for (const p of s.payments) {
          if (p.paymentType === 'promo_free' || p.grossAmount <= 0) continue;
          if (isExtraOrderId(p.orderId)) {
            extraPrintsAmount += p.grossAmount;
            extraPrintsCount += extraSheetAccounted ? 0 : s.additionalPrints || 1;
            extraSheetAccounted = true;
          } else if (
            p.paymentType === 'cash_access_code' ||
            p.paymentType === 'access_code' ||
            p.orderId?.startsWith('CASH-CODE-')
          ) {
            cashPassAmount += p.grossAmount;
            cashPassCount += 1;
          } else if (p.paymentType === 'cash' || p.paymentType === 'CASH_DESK') {
            cashDeskAmount += p.grossAmount;
            cashDeskCount += 1;
          } else {
            qrisAmount += p.grossAmount;
            qrisCount += 1;
          }
        }
      } else {
        if (extraCost > 0) {
          extraPrintsAmount += extraCost;
          extraPrintsCount += s.additionalPrints;
        }
        const mainPackageNet = Math.max(0, s.totalPrice - extraCost);
        const singleP = s.payments[0];
        if (
          s.accessCode &&
          (!singleP ||
            singleP.paymentType === 'cash_access_code' ||
            singleP.paymentType === 'access_code' ||
            singleP.orderId?.startsWith('CASH-CODE-'))
        ) {
          cashPassAmount += mainPackageNet;
          cashPassCount += 1;
        } else if (singleP?.paymentType === 'cash' || singleP?.paymentType === 'CASH_DESK') {
          cashDeskAmount += mainPackageNet;
          cashDeskCount += 1;
        } else {
          // Default to QRIS (DOKU)
          qrisAmount += mainPackageNet;
          qrisCount += 1;
        }
      }
    }

    const breakdown = {
      qris: {
        count: qrisCount,
        totalAmount: qrisAmount,
        percentage: grossRevenue > 0 ? Math.round((qrisAmount / grossRevenue) * 100) : 0,
      },
      cashDesk: {
        count: cashDeskCount,
        totalAmount: cashDeskAmount,
        percentage: grossRevenue > 0 ? Math.round((cashDeskAmount / grossRevenue) * 100) : 0,
      },
      cashPass: {
        count: cashPassCount,
        totalAmount: cashPassAmount,
        percentage: grossRevenue > 0 ? Math.round((cashPassAmount / grossRevenue) * 100) : 0,
      },
      extraPrints: {
        count: extraPrintsCount,
        totalAmount: extraPrintsAmount,
        percentage: grossRevenue > 0 ? Math.round((extraPrintsAmount / grossRevenue) * 100) : 0,
      },
      voucherPromo: {
        count: voucherCount,
        discountSavings: totalDiscountGiven,
      },
    };

    // Kiosks Comparison
    const kiosksComparison = partner.kiosks.map((k) => {
      const kPaidSessions = paidSessions.filter((s) => s.kioskId === k.id);
      const kRev = kPaidSessions.reduce((acc, s) => acc + s.totalPrice, 0);
      const kShare = calculatePartnerShare(kRev, partner.revenueSharePct);
      const kPrints = kPaidSessions.reduce((acc, s) => acc + s.photosPrinted, 0);

      return {
        kioskId: k.id,
        kioskCode: k.code,
        kioskName: k.name,
        status: k.status,
        paperRemaining: k.paperRemaining,
        paperRollCapacity: k.paperRollCapacity,
        grossRevenue: kRev,
        partnerShare: kShare,
        sessionsCount: kPaidSessions.length,
        paperUsed: kPrints,
      };
    });

    // Daily Trend (WIB Normalized)
    const dailyMap = new Map<string, { revenue: number; sessions: number }>();
    for (const s of paidSessions) {
      const wibDate = new Date(s.createdAt.getTime() + 7 * 3600 * 1000);
      const dStr = wibDate.toISOString().slice(0, 10);
      const curr = dailyMap.get(dStr) || { revenue: 0, sessions: 0 };
      curr.revenue += s.totalPrice;
      curr.sessions += 1;
      dailyMap.set(dStr, curr);
    }

    const dailyTrend = Array.from(dailyMap.entries())
      .map(([date, data]) => {
        const dateObj = new Date(`${date}T12:00:00+07:00`);
        const label = dateObj.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', timeZone: 'Asia/Jakarta' });
        const pShare = calculatePartnerShare(data.revenue, partner.revenueSharePct);
        return {
          date,
          label,
          revenue: data.revenue,
          partnerShare: pShare,
          sessionsCount: data.sessions,
        };
      })
      .sort((a, b) => a.date.localeCompare(b.date));

    // Query Omzet Hari Ini & Bulan Ini (WIB) secara independen agar kartu ringkasan selalu akurat
    const [todayAgg, monthAgg] = await Promise.all([
      this.prisma.session.aggregate({
        where: {
          kioskId: { in: kioskIds },
          createdAt: { gte: startOfTodayWib, lte: endOfTodayWib },
          totalPrice: { gt: 0 },
          payments: {
            none: {
              OR: [
                { paymentType: { in: getTestBypassPaymentTypes() } },
                { orderId: { startsWith: 'TEST-' } },
              ],
            },
          },
          OR: buildSettledSessionOrClause(),
        },
        _sum: { totalPrice: true },
      }),
      this.prisma.session.aggregate({
        where: {
          kioskId: { in: kioskIds },
          createdAt: { gte: startOfMonthWib, lte: endOfTodayWib },
          totalPrice: { gt: 0 },
          payments: {
            none: {
              OR: [
                { paymentType: { in: getTestBypassPaymentTypes() } },
                { orderId: { startsWith: 'TEST-' } },
              ],
            },
          },
          OR: buildSettledSessionOrClause(),
        },
        _sum: { totalPrice: true },
      }),
    ]);

    const todayRevenue = todayAgg._sum.totalPrice || 0;
    const monthRevenue = monthAgg._sum.totalPrice || 0;
    const shareAmount = calculatePartnerShare(monthRevenue, partner.revenueSharePct);

    return {
      period,
      periodLabel,
      dateRange: {
        start: rangeStart.toISOString(),
        end: rangeEnd.toISOString(),
      },
      partner: {
        id: partner.id,
        name: partner.name,
        revenueSharePct: partner.revenueSharePct,
      },
      todayRevenue,
      monthRevenue,
      shareAmount,
      kiosks: partner.kiosks,
      selectedKioskId: selectedKiosk?.id || null,
      selectedKioskCode: selectedKiosk?.code || null,
      selectedKioskName: selectedKiosk?.name || null,
      summary: {
        totalGrossRevenue: grossRevenue,
        grossRevenue,
        todayRevenue,
        monthRevenue,
        shareAmount,
        partnerShare: netPartnerShare,
        netPartnerShare,
        minjaShare: minjaRoyalty,
        minjaRoyalty,
        totalSessions,
        aov,
        totalPaperUsed,
        totalPrints: totalPaperUsed,
        totalExtraPrints,
        totalDiscountGiven,
      },
      breakdown,
      kiosksComparison,
      dailyTrend,
    };
  }

  /**
   * Partner: Mengambil daftar transaksi terperinci dengan filter booth, status, pencarian & pagination
   */
  async getPartnerTransactions(partnerId: string, options: PartnerTransactionsOptions) {
    const partner = await this.prisma.partner.findUnique({
      where: { id: partnerId },
      include: { kiosks: { select: { id: true, code: true, name: true } } },
    });

    if (!partner) {
      throw new AppError(404, ErrorCode.NOT_FOUND, 'Mitra tidak ditemukan.');
    }

    let kioskIds = partner.kiosks.map((k) => k.id);
    if (options.kioskId && options.kioskId !== 'ALL') {
      const found = partner.kiosks.find((k) => k.id === options.kioskId);
      if (!found) throw new AppError(403, ErrorCode.FORBIDDEN, 'Booth tidak valid.');
      kioskIds = [found.id];
    }

    if (kioskIds.length === 0) {
      return {
        items: [],
        pagination: { total: 0, page: 1, limit: options.limit || 20, totalPages: 1 },
      };
    }

    const page = Math.max(1, options.page || 1);
    const maxCap = options.allowExportLimit ? 5000 : 100;
    const limit = Math.min(maxCap, Math.max(1, options.limit || 20));
    const skip = (page - 1) * limit;

    const whereClause: any = {
      kioskId: { in: kioskIds },
    };

    if (options.period && options.period !== 'all') {
      const { rangeStart, rangeEnd } = calculateWibDateRange(options.period, options.startDate, options.endDate);
      whereClause.createdAt = {
        gte: rangeStart,
        lte: rangeEnd,
      };
    } else if (options.startDate || options.endDate) {
      const { rangeStart, rangeEnd } = calculateWibDateRange('custom', options.startDate, options.endDate);
      whereClause.createdAt = {
        gte: rangeStart,
        lte: rangeEnd,
      };
    }

    const andConditions: any[] = [];

    if (options.status && options.status !== 'ALL') {
      if (options.status === 'SETTLED' || options.status === 'SETTLEMENT' || options.status === 'COMPLETED' || options.status === 'LUNAS') {
        andConditions.push({
          OR: buildSettledSessionOrClause(),
        });
      } else {
        whereClause.state = options.status;
      }
    }

    if (options.search && options.search.trim()) {
      const q = options.search.trim();
      andConditions.push({
        OR: [
          { id: { contains: q, mode: 'insensitive' } },
          { packageName: { contains: q, mode: 'insensitive' } },
          { package: { name: { contains: q, mode: 'insensitive' } } },
          { accessCode: { code: { contains: q, mode: 'insensitive' } } },
          { payments: { some: { orderId: { contains: q, mode: 'insensitive' } } } },
        ],
      });
    }

    if (andConditions.length > 0) {
      whereClause.AND = andConditions;
    }

    const [total, sessions] = await Promise.all([
      this.prisma.session.count({ where: whereClause }),
      this.prisma.session.findMany({
        where: whereClause,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
        include: {
          package: { select: { id: true, name: true } },
          kiosk: { select: { id: true, code: true, name: true } },
          accessCode: { select: { id: true, code: true, type: true, cashierName: true, customerNote: true } },
          payments: {
            orderBy: { createdAt: 'desc' },
            select: { id: true, orderId: true, paymentType: true, transactionStatus: true, grossAmount: true },
          },
        },
      }),
    ]);

    const items = sessions.map((s) => {
      const p = s.payments[0];
      const hasExplicitBypass = s.payments.some(
        (pm) => pm.paymentType === 'TEST_BYPASS' || pm.paymentType === 'test_bypass' || pm.paymentType === 'BYPASS_PARTNER'
      );
      const isPromoFree = !hasExplicitBypass && s.payments.some((pm) => pm.paymentType === 'promo_free');
      const isTestBypass = hasExplicitBypass || (s.totalPrice === 0 && !isPromoFree && !s.accessCode);

      const isSettled =
        s.state === 'COMPLETED' ||
        s.payments.some((pm) => pm.transactionStatus === 'settlement') ||
        !!s.accessCode;

      let method = 'QRIS';
      if (isTestBypass) {
        method = 'Bypass (Mode Test)';
      } else if (isPromoFree) {
        method = 'Voucher Promo (100%)';
      } else if (s.accessCode) {
        method = 'Kode PASS';
      } else if (p?.paymentType === 'cash' || p?.paymentType === 'CASH_DESK') {
        method = 'Tunai Kasir';
      }

      const grossAmount = isTestBypass ? 0 : s.totalPrice;
      const partnerShare = isTestBypass ? 0 : calculatePartnerShare(grossAmount, partner.revenueSharePct);
      const minjaRoyalty = isTestBypass ? 0 : grossAmount - partnerShare;

      return {
        id: s.id,
        sessionId: s.id,
        sessionCode: formatSessionCode(s.id),
        orderId: p?.orderId || `MJA-${s.id.slice(-6).toUpperCase()}`,
        kioskId: s.kioskId,
        kioskCode: s.kiosk?.code || '-',
        kioskName: s.kiosk?.name || '-',
        packageName: isTestBypass
          ? `${s.package?.name || (s as any).packageName || 'Sesi Foto Booth'} (Test)`
          : (s.package?.name || (s as any).packageName || 'Sesi Foto Booth'),
        additionalPrints: s.additionalPrints,
        grossAmount,
        partnerShare,
        minjaRoyalty,
        paymentMethod: method,
        isTest: isTestBypass,
        state: isTestBypass ? 'MODE_TEST' : s.state,
        statusLabel: isTestBypass
          ? 'Mode Test (Rp 0)'
          : isPromoFree
          ? 'Lunas (Gratis 100%)'
          : isSettled
          ? 'Lunas'
          : s.state === 'CANCELLED'
          ? 'Dibatalkan'
          : 'Menunggu',
        photosPrinted: s.photosPrinted,
        cashierName: s.accessCode?.cashierName || '-',
        customerNote: s.accessCode?.customerNote || '-',
        createdAt: s.createdAt.toISOString(),
      };
    });

    return {
      items,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit) || 1,
      },
    };
  }

  /**
   * Partner: Ekspor data transaksi terfilter ke format CSV
   */
  async exportPartnerTransactionsCsv(partnerId: string, options: PartnerTransactionsExportOptions) {
    const result = await this.getPartnerTransactions(partnerId, {
      ...options,
      page: 1,
      limit: 5000,
      allowExportLimit: true,
    });

    const headers = [
      'No',
      'Waktu',
      'Booth',
      'Kode Sesi',
      'Nomor Order',
      'Paket',
      'Cetak Ekstra',
      'Metode Pembayaran',
      'Total Kotor (Rp)',
      'Bagi Hasil Mitra (Rp)',
      'Royalti Minja (Rp)',
      'Status',
      'Kasir / Catatan',
    ];

    const rows = result.items.map((item, index) => {
      const d = new Date(item.createdAt);
      const timeStr = d.toLocaleString('id-ID', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'Asia/Jakarta',
      });
      return [
        index + 1,
        escapeCsvCell(timeStr),
        escapeCsvCell(`[${item.kioskCode}] ${item.kioskName}`),
        escapeCsvCell(item.sessionCode),
        escapeCsvCell(item.orderId),
        escapeCsvCell(item.packageName),
        item.additionalPrints,
        escapeCsvCell(item.paymentMethod),
        item.grossAmount,
        item.partnerShare,
        item.minjaRoyalty,
        escapeCsvCell(item.statusLabel),
        escapeCsvCell(item.cashierName !== '-' ? item.cashierName : item.customerNote),
      ].join(',');
    });

    return [headers.join(','), ...rows].join('\r\n');
  }
}
