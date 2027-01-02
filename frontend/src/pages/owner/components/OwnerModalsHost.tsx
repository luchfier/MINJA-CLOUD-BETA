// frontend/src/pages/owner/components/OwnerModalsHost.tsx
// Aggregates all OwnerPortal operational modals & lazy-loaded BoothLiveLogDrawer

import React, { Suspense, lazy } from 'react';
import type {
  CategorizedTransactionItem,
  KioskItem,
  PartnerItem,
  NetworkFinancialAnalyticsResponse,
  TransactionSummaryDto,
  PartnerDrilldownDetails,
} from '../../../types/api';
import type {
  LiveBoothState,
  BoothLogsSnapshotEvent,
  RemoteBoothLogEntry,
  FetchBoothLogsParams,
} from '../../../utils/portalRealtime';
import type { NetworkPeriod, TxDateMode, ShowFeedbackFn } from '../utils/ownerHelpers';
import { OwnerExecutiveSummaryModal } from './OwnerExecutiveSummaryModal';
import { CreatePartnerModal } from './CreatePartnerModal';
import {
  ResetCashierPinModal,
  EditPartnerPasswordModal,
  PartnerSettingsModal,
  DeletePartnerModal,
} from './OwnerPartnerModals';
import { CreateKioskModal } from './CreateKioskModal';
import {
  EditKioskModal,
  LockKioskModal,
  DeleteKioskModal,
} from './OwnerKioskModals';
import {
  ChangePasswordModal,
  ResendEmailModal,
  TransactionDetailModal,
} from './OwnerUtilityModals';

const BoothLiveLogDrawer = lazy(() =>
  import('../../../components/owner/BoothLiveLogDrawer').then((m) => ({
    default: m.BoothLiveLogDrawer,
  }))
);

export interface OwnerModalsHostProps {
  token: string;
  showFeedback: ShowFeedbackFn;
  fetchAllData: () => Promise<void>;
  partners: PartnerItem[];
  kiosks: KioskItem[];
  globalPartnerFilter: string;
  globalKioskFilter: string;
  // Drilldown sync
  selectedDrilldownPartner: PartnerDrilldownDetails | null;
  setSelectedDrilldownPartner: React.Dispatch<React.SetStateAction<PartnerDrilldownDetails | null>>;
  fetchPartnerDrilldown: (partnerId: string) => Promise<void>;
  // Executive modal
  isExecutiveModalOpen: boolean;
  setIsExecutiveModalOpen: (open: boolean) => void;
  executiveModalSource: 'overview' | 'transactions';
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
  // Partner modals
  isCreatePartnerModalOpen: boolean;
  setIsCreatePartnerModalOpen: (open: boolean) => void;
  resetPinTarget: { id: string; name: string } | null;
  setResetPinTarget: (t: { id: string; name: string } | null) => void;
  editPartnerPasswordTarget: PartnerItem | null;
  setEditPartnerPasswordTarget: (p: PartnerItem | null) => void;
  settingPartnerTarget: PartnerItem | null;
  setSettingPartnerTarget: (p: PartnerItem | null) => void;
  partnerToDelete: PartnerItem | null;
  setPartnerToDelete: (p: PartnerItem | null) => void;
  // Kiosk modals
  isCreateKioskModalOpen: boolean;
  setIsCreateKioskModalOpen: (open: boolean) => void;
  editingKioskTarget: KioskItem | null;
  setEditingKioskTarget: (k: KioskItem | null) => void;
  isLockKioskModalOpen: boolean;
  setIsLockKioskModalOpen: (open: boolean) => void;
  targetLockKiosk: KioskItem | null;
  setTargetLockKiosk: (k: KioskItem | null) => void;
  kioskToDelete: KioskItem | null;
  setKioskToDelete: (k: KioskItem | null) => void;
  // Utility modals
  isChangePasswordOpen: boolean;
  setIsChangePasswordOpen: (open: boolean) => void;
  resendModalSession: { id: string; code: string; email?: string } | null;
  setResendModalSession: (s: { id: string; code: string; email?: string } | null) => void;
  selectedTxDetail: CategorizedTransactionItem | null;
  setSelectedTxDetail: (tx: CategorizedTransactionItem | null) => void;
  // Live log drawer
  activeLogKiosk: KioskItem | null;
  liveBoothsById: Record<string, LiveBoothState>;
  wsStatus: string;
  logSnapshot: BoothLogsSnapshotEvent | null;
  streamLines: RemoteBoothLogEntry[];
  isLogStreaming: boolean;
  logStreamStopReason: string | null;
  isFetchingLogs: boolean;
  onCloseLiveLogs: () => void;
  onFetchBoothLogs: (params: FetchBoothLogsParams) => boolean;
  onStartLogStream: (kioskId: string) => boolean;
  onKeepaliveLogStream: (kioskId: string) => boolean;
  onStopLogStream: (kioskId: string) => boolean;
}

export const OwnerModalsHost: React.FC<OwnerModalsHostProps> = ({
  token,
  showFeedback,
  fetchAllData,
  partners,
  kiosks,
  globalPartnerFilter,
  globalKioskFilter,
  selectedDrilldownPartner,
  setSelectedDrilldownPartner,
  fetchPartnerDrilldown,
  isExecutiveModalOpen,
  setIsExecutiveModalOpen,
  executiveModalSource,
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
  isCreatePartnerModalOpen,
  setIsCreatePartnerModalOpen,
  resetPinTarget,
  setResetPinTarget,
  editPartnerPasswordTarget,
  setEditPartnerPasswordTarget,
  settingPartnerTarget,
  setSettingPartnerTarget,
  partnerToDelete,
  setPartnerToDelete,
  isCreateKioskModalOpen,
  setIsCreateKioskModalOpen,
  editingKioskTarget,
  setEditingKioskTarget,
  isLockKioskModalOpen,
  setIsLockKioskModalOpen,
  targetLockKiosk,
  setTargetLockKiosk,
  kioskToDelete,
  setKioskToDelete,
  isChangePasswordOpen,
  setIsChangePasswordOpen,
  resendModalSession,
  setResendModalSession,
  selectedTxDetail,
  setSelectedTxDetail,
  activeLogKiosk,
  liveBoothsById,
  wsStatus,
  logSnapshot,
  streamLines,
  isLogStreaming,
  logStreamStopReason,
  isFetchingLogs,
  onCloseLiveLogs,
  onFetchBoothLogs,
  onStartLogStream,
  onKeepaliveLogStream,
  onStopLogStream,
}) => {
  return (
    <>
      <OwnerExecutiveSummaryModal
        isOpen={isExecutiveModalOpen}
        onClose={() => setIsExecutiveModalOpen(false)}
        source={executiveModalSource}
        globalPartnerFilter={globalPartnerFilter}
        globalKioskFilter={globalKioskFilter}
        partners={partners}
        kiosks={kiosks}
        networkPeriod={networkPeriod}
        customStartDate={customStartDate}
        customEndDate={customEndDate}
        networkAnalytics={networkAnalytics}
        transactionSummary={transactionSummary}
        txDateMode={txDateMode}
        txSelectedDate={txSelectedDate}
        txSelectedMonth={txSelectedMonth}
        txStartDate={txStartDate}
        txEndDate={txEndDate}
      />

      <ResetCashierPinModal
        token={token}
        target={resetPinTarget}
        onClose={() => setResetPinTarget(null)}
        showFeedback={showFeedback}
        onSuccess={() => {
          if (selectedDrilldownPartner) {
            fetchPartnerDrilldown(selectedDrilldownPartner.partner.id);
          }
        }}
      />

      <CreatePartnerModal
        token={token}
        isOpen={isCreatePartnerModalOpen}
        onClose={() => setIsCreatePartnerModalOpen(false)}
        showFeedback={showFeedback}
        onCreated={fetchAllData}
      />

      <EditPartnerPasswordModal
        token={token}
        target={editPartnerPasswordTarget}
        onClose={() => setEditPartnerPasswordTarget(null)}
        showFeedback={showFeedback}
        onSuccess={() => {
          fetchAllData();
          if (selectedDrilldownPartner) {
            fetchPartnerDrilldown(selectedDrilldownPartner.partner.id);
          }
        }}
      />

      <PartnerSettingsModal
        token={token}
        target={settingPartnerTarget}
        onClose={() => setSettingPartnerTarget(null)}
        showFeedback={showFeedback}
        onSaved={(partnerId) => {
          fetchAllData();
          if (selectedDrilldownPartner && selectedDrilldownPartner.partner.id === partnerId) {
            fetchPartnerDrilldown(partnerId);
          }
        }}
      />

      <DeletePartnerModal
        token={token}
        target={partnerToDelete}
        onClose={() => setPartnerToDelete(null)}
        showFeedback={showFeedback}
        onDeleted={(deletedId) => {
          if (selectedDrilldownPartner && selectedDrilldownPartner.partner.id === deletedId) {
            setSelectedDrilldownPartner(null);
          }
          fetchAllData();
        }}
      />

      <CreateKioskModal
        token={token}
        isOpen={isCreateKioskModalOpen}
        onClose={() => setIsCreateKioskModalOpen(false)}
        kiosks={kiosks}
        partners={partners}
        globalPartnerFilter={globalPartnerFilter}
        showFeedback={showFeedback}
        onCreated={fetchAllData}
      />

      <EditKioskModal
        token={token}
        target={editingKioskTarget}
        partners={partners}
        onClose={() => setEditingKioskTarget(null)}
        showFeedback={showFeedback}
        onSaved={fetchAllData}
      />

      <LockKioskModal
        token={token}
        isOpen={isLockKioskModalOpen}
        target={targetLockKiosk}
        onClose={() => {
          setIsLockKioskModalOpen(false);
          setTargetLockKiosk(null);
        }}
        showFeedback={showFeedback}
        onLocked={fetchAllData}
      />

      <DeleteKioskModal
        token={token}
        target={kioskToDelete}
        onClose={() => setKioskToDelete(null)}
        showFeedback={showFeedback}
        onDeleted={() => {
          fetchAllData();
          if (selectedDrilldownPartner) {
            fetchPartnerDrilldown(selectedDrilldownPartner.partner.id);
          }
        }}
      />

      <ChangePasswordModal
        token={token}
        isOpen={isChangePasswordOpen}
        onClose={() => setIsChangePasswordOpen(false)}
        showFeedback={showFeedback}
      />

      <ResendEmailModal
        token={token}
        session={resendModalSession}
        onClose={() => setResendModalSession(null)}
        showFeedback={showFeedback}
      />

      <TransactionDetailModal
        transaction={selectedTxDetail}
        onClose={() => setSelectedTxDetail(null)}
      />

      {/* ON-DEMAND BOOTH LIVE LOG DRAWER (Lazy-loaded, VPS RAM WS only) */}
      {activeLogKiosk && (
        <Suspense fallback={null}>
          <BoothLiveLogDrawer
            isOpen={Boolean(activeLogKiosk)}
            onClose={onCloseLiveLogs}
            kiosk={activeLogKiosk}
            liveState={liveBoothsById[activeLogKiosk.id]}
            wsConnected={wsStatus === 'connected'}
            onFetchLogs={onFetchBoothLogs}
            onStartStream={onStartLogStream}
            onKeepaliveStream={onKeepaliveLogStream}
            onStopStream={onStopLogStream}
            snapshot={logSnapshot}
            streamLines={streamLines}
            isStreaming={isLogStreaming}
            streamStopReason={logStreamStopReason}
            isFetching={isFetchingLogs}
          />
        </Suspense>
      )}
    </>
  );
};
