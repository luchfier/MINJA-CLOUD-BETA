// frontend/src/pages/partner/components/PartnerExecutiveSummaryModal.tsx
// Lazy-loaded wrapper around ExecutiveSummaryModal for PartnerPortal financial reporting

import React, { Suspense, lazy } from 'react';
import type { KioskItem, PartnerFinancialAnalyticsResponse } from '../../../types/api';

const ExecutiveSummaryModal = lazy(() =>
  import('../../../components/admin/ExecutiveSummaryModal').then((m) => ({ default: m.ExecutiveSummaryModal }))
);

export interface PartnerExecutiveSummaryModalProps {
  isOpen: boolean;
  onClose: () => void;
  financialData: PartnerFinancialAnalyticsResponse | null;
  financialPeriod: string;
  financialKioskId: string;
  myKiosks: KioskItem[];
}

export const PartnerExecutiveSummaryModal: React.FC<PartnerExecutiveSummaryModalProps> = ({
  isOpen,
  onClose,
  financialData,
  financialPeriod,
  financialKioskId,
  myKiosks,
}) => {
  if (!isOpen) return null;

  return (
    <Suspense fallback={null}>
      <ExecutiveSummaryModal
        isOpen={isOpen}
        onClose={onClose}
        periodLabel={
          financialData?.periodLabel ||
          (financialPeriod === 'today'
            ? 'Hari Ini'
            : financialPeriod === 'this_month'
            ? 'Bulan Ini'
            : 'Rentang Pilihan')
        }
        partnerName={financialData?.partner?.name || 'Mitra Photobooth'}
        kioskName={
          financialKioskId === 'ALL'
            ? 'Semua Booth Terdaftar'
            : myKiosks.find((k) => k.id === financialKioskId)?.name || 'Booth'
        }
        grossRevenue={
          (financialData?.summary?.grossRevenue || 0) +
          (financialData?.summary?.totalDiscountGiven || 0)
        }
        totalDiscount={financialData?.summary?.totalDiscountGiven || 0}
        netRevenue={financialData?.summary?.grossRevenue || 0}
        totalSessions={financialData?.summary?.totalSessions || 0}
        channelBreakdown={{
          qris: financialData?.breakdown?.qris?.totalAmount || 0,
          cash: financialData?.breakdown?.cashDesk?.totalAmount || 0,
          accessCode: financialData?.breakdown?.cashPass?.totalAmount || 0,
          extraPrints: financialData?.breakdown?.extraPrints?.totalAmount || 0,
        }}
        kioskList={
          financialData?.kiosksComparison
            ? financialData.kiosksComparison.map((kc: any) => ({
                code: kc.kioskCode,
                name: kc.kioskName,
                sessions: kc.sessionsCount || 0,
                revenue: kc.grossRevenue || 0,
                location: myKiosks.find((k) => k.id === kc.kioskId)?.location,
              }))
            : myKiosks.map((k) => ({
                code: k.code,
                name: k.name,
                sessions: 0,
                revenue: 0,
                location: k.location,
              }))
        }
        defaultPartnerSharePercent={financialData?.partner?.revenueSharePct || 70}
      />
    </Suspense>
  );
};
