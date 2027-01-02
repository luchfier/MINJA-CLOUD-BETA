// frontend/src/pages/owner/components/OwnerExecutiveSummaryModal.tsx
// Lazy-loaded wrapper around ExecutiveSummaryModal for OwnerPortal financial reporting

import React, { Suspense, lazy } from 'react';
import type {
  KioskItem,
  PartnerItem,
  NetworkFinancialAnalyticsResponse,
  TransactionSummaryDto,
} from '../../../types/api';
import type { NetworkPeriod, TxDateMode } from '../utils/ownerHelpers';

const ExecutiveSummaryModal = lazy(() =>
  import('../../../components/admin/ExecutiveSummaryModal').then((m) => ({
    default: m.ExecutiveSummaryModal,
  }))
);

export interface OwnerExecutiveSummaryModalProps {
  isOpen: boolean;
  onClose: () => void;
  source: 'overview' | 'transactions';
  globalPartnerFilter: string;
  globalKioskFilter: string;
  partners: PartnerItem[];
  kiosks: KioskItem[];
  networkPeriod: NetworkPeriod;
  customStartDate: string;
  customEndDate: string;
  networkAnalytics: NetworkFinancialAnalyticsResponse | null;
  transactionSummary: TransactionSummaryDto | null;
  txDateMode: TxDateMode;
  txSelectedDate: string;
  txSelectedMonth: string;
  txStartDate: string;
  txEndDate: string;
}

export const OwnerExecutiveSummaryModal: React.FC<OwnerExecutiveSummaryModalProps> = ({
  isOpen,
  onClose,
  source,
  globalPartnerFilter,
  globalKioskFilter,
  partners,
  kiosks,
  networkPeriod,
  customStartDate,
  customEndDate,
  networkAnalytics,
  transactionSummary,
  txDateMode,
  txSelectedDate,
  txSelectedMonth,
  txStartDate,
  txEndDate,
}) => {
  if (!isOpen) return null;

  const selectedPartnerObj =
    globalPartnerFilter !== 'ALL' ? partners.find((p) => p.id === globalPartnerFilter) : undefined;
  const isTxExecutive = source === 'transactions' && Boolean(transactionSummary);
  const txNetRevenue = transactionSummary?.periodGrossRevenue ?? transactionSummary?.totalGrossRevenue ?? 0;
  const txTotalDiscount = transactionSummary?.breakdown?.voucherPromo?.totalDiscountGiven ?? 0;

  return (
    <Suspense fallback={null}>
      <ExecutiveSummaryModal
        isOpen={isOpen}
        onClose={onClose}
        defaultPartnerSharePercent={selectedPartnerObj?.revenueSharePct ?? 70}
        periodLabel={
          isTxExecutive
            ? transactionSummary?.periodLabel ||
              (txDateMode === 'today'
                ? `Tanggal ${txSelectedDate}`
                : txDateMode === 'monthly'
                ? `Bulan ${txSelectedMonth}`
                : txDateMode === 'custom'
                ? `${txStartDate} s/d ${txEndDate}`
                : 'Semua Waktu')
            : networkPeriod === 'today'
            ? 'Hari Ini'
            : networkPeriod === 'yesterday'
            ? 'Kemarin'
            : networkPeriod === '7d'
            ? '7 Hari Terakhir'
            : networkPeriod === '30d'
            ? '30 Hari Terakhir'
            : networkPeriod === 'this_month'
            ? 'Bulan Ini'
            : networkPeriod === 'last_month'
            ? 'Bulan Lalu'
            : `${customStartDate} s/d ${customEndDate}`
        }
        partnerName={
          globalPartnerFilter === 'ALL'
            ? 'Seluruh Jaringan Mitra'
            : selectedPartnerObj?.name || 'Mitra'
        }
        kioskName={
          globalKioskFilter === 'ALL'
            ? 'Seluruh Photobooth'
            : kiosks.find((k) => k.id === globalKioskFilter)?.name || 'Booth'
        }
        grossRevenue={
          isTxExecutive
            ? txNetRevenue + txTotalDiscount
            : (networkAnalytics?.summary?.grossRevenue || 0) +
              (networkAnalytics?.summary?.voucherDiscountsTotal || 0)
        }
        totalDiscount={
          isTxExecutive
            ? txTotalDiscount
            : networkAnalytics?.summary?.voucherDiscountsTotal || 0
        }
        netRevenue={
          isTxExecutive
            ? txNetRevenue
            : networkAnalytics?.summary?.grossRevenue || 0
        }
        totalSessions={
          isTxExecutive
            ? transactionSummary?.periodTransactionsCount ?? transactionSummary?.totalTransactions ?? 0
            : networkAnalytics?.summary?.totalSessions || 0
        }
        channelBreakdown={
          isTxExecutive
            ? {
                qris: transactionSummary?.breakdown?.qris?.totalRevenue || 0,
                cash: transactionSummary?.breakdown?.cashDesk?.totalRevenue || 0,
                accessCode: transactionSummary?.breakdown?.cashPasscode?.totalRevenue || 0,
                extraPrints: transactionSummary?.breakdown?.extraPrints?.totalRevenue || 0,
              }
            : {
                qris: networkAnalytics?.breakdownByChannel?.qris?.total || 0,
                cash: networkAnalytics?.breakdownByChannel?.cashDesk?.total || 0,
                accessCode: networkAnalytics?.breakdownByChannel?.cashPass?.total || 0,
                extraPrints: networkAnalytics?.breakdownByChannel?.extraPrints?.total || 0,
              }
        }
        kioskList={
          networkAnalytics?.kiosksBreakdown
            ? networkAnalytics.kiosksBreakdown.map((kb: any) => ({
                code: kb.kioskCode,
                name: kb.kioskName,
                sessions: kb.transactionsCount || 0,
                revenue: kb.grossRevenue || 0,
                location: kiosks.find((k) => k.id === kb.kioskId)?.location,
              }))
            : kiosks.map((k) => ({
                code: k.code,
                name: k.name,
                sessions: 0,
                revenue: 0,
                location: k.location,
              }))
        }
      />
    </Suspense>
  );
};
