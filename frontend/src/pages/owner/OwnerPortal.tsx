// frontend/src/pages/owner/OwnerPortal.tsx
// SUPER ADMIN & EXECUTIVE NETWORK COMMAND CENTER (MinjaPhotobooth Enterprise)
// Thin orchestrator shell: Auth/JWT watchdog, navigation state, shared data/realtime/action hooks & lazy domain tabs.

import React, { useState, useEffect, useCallback, useRef, Suspense, lazy } from 'react';
import { RefreshCw } from 'lucide-react';
import { cloudApi, isJwtExpired } from '../../services/cloudApi';
import { usePwaInstall } from '../../utils/usePwaInstall';
import type {
  CategorizedTransactionItem,
  KioskItem,
  PartnerItem,
} from '../../types/api';
import {
  type TabKey,
  type DevicePref,
  type DeviceMode,
  type FeedbackMessage,
  getDetectedMode,
  getCategoryBadgeInfo,
  isKioskEffectivelyOnline,
  isKioskEffectivelyOffline,
} from './utils/ownerHelpers';
import { useOwnerData } from './utils/useOwnerData';
import { useOwnerRealtime } from './utils/useOwnerRealtime';
import { useOwnerActions } from './utils/useOwnerActions';
import { OwnerLoginView } from './components/OwnerLoginView';
import {
  OwnerFeedbackToast,
  OwnerDesktopSidebar,
  OwnerMobileHeader,
  OwnerMobileBottomDock,
} from './components/OwnerNavigationChrome';
import { OwnerModalsHost } from './components/OwnerModalsHost';
import { OverviewTab } from './tabs/OverviewTab';
import { PartnersTab } from './tabs/PartnersTab';

const FleetTab = lazy(() =>
  import('./tabs/FleetTab').then((m) => ({ default: m.FleetTab }))
);
const SessionsTab = lazy(() =>
  import('./tabs/SessionsTab').then((m) => ({ default: m.SessionsTab }))
);
const TransactionsTab = lazy(() =>
  import('./tabs/TransactionsTab').then((m) => ({ default: m.TransactionsTab }))
);
const SystemSettingsTab = lazy(() =>
  import('./tabs/SystemSettingsTab').then((m) => ({ default: m.SystemSettingsTab }))
);

export type { TabKey } from './utils/ownerHelpers';

export const OwnerPortal: React.FC = () => {
  // ==========================================
  // AUTENTIKASI & SESI SUPER ADMIN
  // ==========================================
  const [token, setToken] = useState<string | null>(() => {
    const saved = localStorage.getItem('minja_owner_token');
    if (saved && saved.split('.').length === 3 && !isJwtExpired(saved)) {
      return saved;
    }
    localStorage.removeItem('minja_owner_token');
    return null;
  });
  const [loginError, setLoginError] = useState('');

  // ==========================================
  // DEVICE DETECTION & RESPONSIVE ENGINE
  // ==========================================
  const [devicePref, setDevicePref] = useState<DevicePref>(() => {
    return (localStorage.getItem('minja_owner_device_pref') as DevicePref) || 'auto';
  });
  const [deviceMode, setDeviceMode] = useState<DeviceMode>(() => {
    const pref = localStorage.getItem('minja_owner_device_pref');
    if (pref === 'desktop' || pref === 'mobile') return pref;
    return getDetectedMode();
  });

  useEffect(() => {
    const handleResize = () => {
      if (devicePref === 'auto') {
        setDeviceMode(getDetectedMode());
      }
    };
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
    };
  }, [devicePref]);

  const switchDeviceMode = (pref: DevicePref) => {
    setDevicePref(pref);
    localStorage.setItem('minja_owner_device_pref', pref);
    if (pref === 'auto') {
      setDeviceMode(getDetectedMode());
    } else {
      setDeviceMode(pref);
    }
  };

  // ==========================================
  // ACTIVE NAVIGATION TAB & FEEDBACK TOAST
  // ==========================================
  const [activeTab, setActiveTab] = useState<TabKey>('overview');
  const [feedbackMsg, setFeedbackMsg] = useState<FeedbackMessage | null>(null);
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showFeedback = useCallback((type: 'success' | 'info' | 'error', text: string) => {
    if (feedbackTimerRef.current !== null) {
      clearTimeout(feedbackTimerRef.current);
      feedbackTimerRef.current = null;
    }
    setFeedbackMsg({ type, text });
    feedbackTimerRef.current = setTimeout(() => {
      feedbackTimerRef.current = null;
      setFeedbackMsg(null);
    }, 4500);
  }, []);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current !== null) {
        clearTimeout(feedbackTimerRef.current);
        feedbackTimerRef.current = null;
      }
    };
  }, []);

  // ==========================================
  // PWA INSTALL & MODAL POINTER STATES
  // ==========================================
  const { isInstallable, triggerInstall } = usePwaInstall();
  const [isExecutiveModalOpen, setIsExecutiveModalOpen] = useState(false);
  const [executiveModalSource, setExecutiveModalSource] = useState<'overview' | 'transactions'>('overview');

  const [isCreatePartnerModalOpen, setIsCreatePartnerModalOpen] = useState(false);
  const [resetPinTarget, setResetPinTarget] = useState<{ id: string; name: string } | null>(null);
  const [editPartnerPasswordTarget, setEditPartnerPasswordTarget] = useState<PartnerItem | null>(null);
  const [settingPartnerTarget, setSettingPartnerTarget] = useState<PartnerItem | null>(null);
  const [partnerToDelete, setPartnerToDelete] = useState<PartnerItem | null>(null);

  const [isCreateKioskModalOpen, setIsCreateKioskModalOpen] = useState(false);
  const [editingKioskTarget, setEditingKioskTarget] = useState<KioskItem | null>(null);
  const [isLockKioskModalOpen, setIsLockKioskModalOpen] = useState(false);
  const [targetLockKiosk, setTargetLockKiosk] = useState<KioskItem | null>(null);
  const [kioskToDelete, setKioskToDelete] = useState<KioskItem | null>(null);

  const [isChangePasswordOpen, setIsChangePasswordOpen] = useState(false);
  const [resendModalSession, setResendModalSession] = useState<{ id: string; code: string; email?: string } | null>(null);
  const [selectedTxDetail, setSelectedTxDetail] = useState<CategorizedTransactionItem | null>(null);

  // Refs to allow clearOwnerSessionState to stay stable & reset hook state cleanly
  const resetOwnerDataRef = useRef<() => void>(() => {});
  const resetRealtimeRef = useRef<() => void>(() => {});
  const resetDrilldownRef = useRef<() => void>(() => {});

  // Bersihkan seluruh state sensitif di RAM saat logout / 401
  const clearOwnerSessionState = useCallback(() => {
    localStorage.removeItem('minja_owner_token');
    resetOwnerDataRef.current();
    resetRealtimeRef.current();
    resetDrilldownRef.current();
    setToken(null);
    setSelectedTxDetail(null);
    setResetPinTarget(null);
    setEditPartnerPasswordTarget(null);
    setSettingPartnerTarget(null);
    setPartnerToDelete(null);
    setEditingKioskTarget(null);
    setTargetLockKiosk(null);
    setKioskToDelete(null);
    setResendModalSession(null);
    setIsExecutiveModalOpen(false);
    setIsCreatePartnerModalOpen(false);
    setIsCreateKioskModalOpen(false);
    setIsLockKioskModalOpen(false);
    setIsChangePasswordOpen(false);
  }, []);

  const handleUnauthorized = useCallback(() => {
    clearOwnerSessionState();
    setLoginError('Sesi login telah kedaluwarsa. Silakan masukkan kredensial kembali.');
  }, [clearOwnerSessionState]);

  // Tangkap event 401 Unauthorized secara terpusat & watchdog kedaluwarsa JWT proaktif
  useEffect(() => {
    window.addEventListener('minja:unauthorized', handleUnauthorized);
    const checkTokenExpiry = () => {
      const saved = localStorage.getItem('minja_owner_token');
      if (saved && isJwtExpired(saved)) {
        handleUnauthorized();
      }
    };
    const intervalId = setInterval(checkTokenExpiry, 30000);
    window.addEventListener('visibilitychange', checkTokenExpiry);
    return () => {
      window.removeEventListener('minja:unauthorized', handleUnauthorized);
      clearInterval(intervalId);
      window.removeEventListener('visibilitychange', checkTokenExpiry);
    };
  }, [handleUnauthorized]);

  // ==========================================
  // SHARED DATA, REALTIME WS & ACTION HOOKS
  // ==========================================
  const data = useOwnerData({
    token,
    activeTab,
    showFeedback,
    onUnauthorized: handleUnauthorized,
  });

  const realtime = useOwnerRealtime({
    token,
    kiosks: data.kiosks,
    setKiosks: data.setKiosks,
    fetchAllData: data.fetchAllData,
    showFeedback,
  });

  const actions = useOwnerActions({
    token,
    fetchAllData: data.fetchAllData,
    showFeedback,
  });

  useEffect(() => {
    resetOwnerDataRef.current = data.resetOwnerData;
  }, [data.resetOwnerData]);

  useEffect(() => {
    resetRealtimeRef.current = realtime.resetRealtimeSessionState;
  }, [realtime.resetRealtimeSessionState]);

  useEffect(() => {
    resetDrilldownRef.current = () => actions.setSelectedDrilldownPartner(null);
  }, [actions.setSelectedDrilldownPartner]);

  const handleLogout = async () => {
    const activeToken = token;
    clearOwnerSessionState();
    if (activeToken) {
      await cloudApi.logoutAdmin(activeToken);
    }
    showFeedback('success', 'Sesi Master Command Console telah diakhiri.');
  };

  // ==========================================
  // VIEW: LOGIN SCREEN (EXECUTIVE ENTERPRISE COMMAND GATEWAY)
  // ==========================================
  if (!token) {
    return (
      <OwnerLoginView
        loginError={loginError}
        setLoginError={setLoginError}
        onLoginSuccess={(newToken) => setToken(newToken)}
      />
    );
  }

  // ==========================================
  // LIVE STATUS COUNTS & TAB ROUTER
  // ==========================================
  const onlineKiosksCount = data.kiosks.filter((k) =>
    isKioskEffectivelyOnline(k, realtime.liveBoothsById)
  ).length;
  const lockedKiosksCount = data.kiosks.filter(
    (k) => k.isLocked || k.status === 'MAINTENANCE'
  ).length;
  const offlineKiosksCount = data.kiosks.filter((k) =>
    isKioskEffectivelyOffline(k, realtime.liveBoothsById)
  ).length;

  const handleSelectNavTab = (tab: TabKey) => {
    setActiveTab(tab);
    actions.setSelectedDrilldownPartner(null);
  };

  const renderTabContent = () => {
    switch (activeTab) {
      case 'overview':
        return (
          <OverviewTab
            networkAnalytics={data.networkAnalytics}
            isAnalyticsLoading={data.isAnalyticsLoading}
            networkPeriod={data.networkPeriod}
            setNetworkPeriod={data.setNetworkPeriod}
            customStartDate={data.customStartDate}
            setCustomStartDate={data.setCustomStartDate}
            customEndDate={data.customEndDate}
            setCustomEndDate={data.setCustomEndDate}
            kiosks={data.kiosks}
            onlineKiosksCount={onlineKiosksCount}
            lockedKiosksCount={lockedKiosksCount}
            offlineKiosksCount={offlineKiosksCount}
            showFeedback={showFeedback}
            onRefreshData={data.fetchAllData}
            onOpenExecutiveSummary={() => {
              setExecutiveModalSource('overview');
              setIsExecutiveModalOpen(true);
            }}
            onOpenCreatePartnerModal={() => setIsCreatePartnerModalOpen(true)}
            onOpenCreateKioskModal={() => setIsCreateKioskModalOpen(true)}
            onOpenChangePassword={() => setIsChangePasswordOpen(true)}
            onNavigateTab={setActiveTab}
            onSelectKioskFleet={(kioskId) => {
              data.setGlobalKioskFilter(kioskId);
              setActiveTab('fleet');
            }}
            onSelectPartnerDrilldown={(partnerId) => {
              setActiveTab('partners');
              actions.fetchPartnerDrilldown(partnerId);
            }}
          />
        );
      case 'partners':
        return (
          <PartnersTab
            partners={data.partners}
            kiosks={data.kiosks}
            selectedDrilldownPartner={actions.selectedDrilldownPartner}
            isDrilldownLoading={actions.isDrilldownLoading}
            drilldownSubTab={actions.drilldownSubTab}
            setDrilldownSubTab={actions.setDrilldownSubTab}
            onSelectPartnerDrilldown={actions.fetchPartnerDrilldown}
            onCloseDrilldown={() => actions.setSelectedDrilldownPartner(null)}
            onOpenCreatePartnerModal={() => setIsCreatePartnerModalOpen(true)}
            onOpenEditPartner={(p) => setSettingPartnerTarget(p)}
            onTogglePartnerActive={actions.handleTogglePartnerActive}
            onDeletePartner={(p) => setPartnerToDelete(p)}
            onOpenResetPartnerPassword={(p) => setEditPartnerPasswordTarget(p)}
            onRemoteResetKiosk={actions.handleRemoteResetKiosk}
            onDeleteKiosk={(k) => setKioskToDelete(k)}
            onTogglePartnerVoucher={actions.handleTogglePartnerVoucher}
            onDeletePartnerVoucher={actions.handleDeletePartnerVoucher}
            onOpenResetCashierPin={(target) => setResetPinTarget(target)}
          />
        );
      case 'fleet':
        return (
          <Suspense
            fallback={
              <div className="py-20 flex flex-col items-center justify-center gap-3 text-slate-400">
                <RefreshCw className="w-6 h-6 animate-spin text-indigo-400" />
                <span className="text-xs font-semibold">Memuat Armada Booth...</span>
              </div>
            }
          >
            <FleetTab
              kiosks={data.kiosks}
              partners={data.partners}
              globalPartnerFilter={data.globalPartnerFilter}
              globalKioskFilter={data.globalKioskFilter}
              liveBoothsById={realtime.liveBoothsById}
              onOpenLiveLogs={realtime.handleOpenLiveLogs}
              onOpenCreateModal={() => setIsCreateKioskModalOpen(true)}
              onOpenEditModal={(k) => setEditingKioskTarget(k)}
              onCopyApiKey={actions.handleCopyKioskValue}
              onOpenLockModal={(k) => {
                setTargetLockKiosk(k);
                setIsLockKioskModalOpen(true);
              }}
              onUnlockKiosk={actions.handleUnlockKiosk}
              onRemoteReset={actions.handleRemoteResetKiosk}
              onRotateApiKey={actions.handleRotateApiKey}
              onResetHardware={actions.handleResetHardware}
              onDeleteKiosk={(k) => setKioskToDelete(k)}
            />
          </Suspense>
        );
      case 'sessions':
        return (
          <Suspense
            fallback={
              <div className="py-20 flex flex-col items-center justify-center gap-3 text-slate-400">
                <RefreshCw className="w-6 h-6 animate-spin text-indigo-400" />
                <span className="text-xs font-semibold">Memuat Riwayat Sesi...</span>
              </div>
            }
          >
            <SessionsTab
              networkSessions={data.networkSessions}
              sessionTotalCount={data.sessionTotalCount}
              isSessionsLoading={data.isSessionsLoading}
              sessionSearch={data.sessionSearch}
              setSessionSearch={data.setSessionSearch}
              sessionStatus={data.sessionStatus}
              setSessionStatus={data.setSessionStatus}
              sessionPage={data.sessionPage}
              setSessionPage={data.setSessionPage}
              sessionTotalPages={data.sessionTotalPages}
              onResendEmail={(s) => setResendModalSession({ id: s.id, code: s.code, email: s.email })}
              onCopyGalleryLink={(url, code) => actions.handleCopyKioskValue(url, `Link galeri #${code}`)}
            />
          </Suspense>
        );
      case 'transactions':
        return (
          <Suspense
            fallback={
              <div className="py-20 flex flex-col items-center justify-center gap-3 text-slate-400">
                <RefreshCw className="w-6 h-6 animate-spin text-indigo-400" />
                <span className="text-xs font-semibold">Memuat Buku Besar Transaksi...</span>
              </div>
            }
          >
            <TransactionsTab
              transactionTotal={data.transactionTotal}
              isExportingCsv={data.isExportingCsv}
              onExportCsv={data.handleExportTransactionsCsv}
              onOpenExecutiveSummary={() => {
                setExecutiveModalSource('transactions');
                setIsExecutiveModalOpen(true);
              }}
              transactionSummary={data.transactionSummary}
              txDateMode={data.txDateMode}
              setTxDateMode={data.setTxDateMode}
              txSelectedDate={data.txSelectedDate}
              setTxSelectedDate={data.setTxSelectedDate}
              txSelectedMonth={data.txSelectedMonth}
              setTxSelectedMonth={data.setTxSelectedMonth}
              txStartDate={data.txStartDate}
              setTxStartDate={data.setTxStartDate}
              txEndDate={data.txEndDate}
              setTxEndDate={data.setTxEndDate}
              txCategoryFilter={data.txCategoryFilter}
              setTxCategoryFilter={data.setTxCategoryFilter}
              txStatusFilter={data.txStatusFilter}
              setTxStatusFilter={data.setTxStatusFilter}
              txSearchQuery={data.txSearchQuery}
              setTxSearchQuery={data.setTxSearchQuery}
              transactions={data.transactions}
              txTotalPages={data.txTotalPages}
              txPage={data.txPage}
              setTxPage={data.setTxPage}
              onSelectTxDetail={(tx) => setSelectedTxDetail(tx)}
              getCategoryBadgeInfo={getCategoryBadgeInfo}
            />
          </Suspense>
        );
      case 'system':
        return (
          <Suspense
            fallback={
              <div className="py-20 flex flex-col items-center justify-center gap-3 text-slate-400">
                <RefreshCw className="w-6 h-6 animate-spin text-indigo-400" />
                <span className="text-xs font-semibold">Memuat Pengaturan Sistem & Audit Keamanan...</span>
              </div>
            }
          >
            <SystemSettingsTab
              token={token}
              showFeedback={showFeedback}
              onOpenChangePassword={() => setIsChangePasswordOpen(true)}
            />
          </Suspense>
        );
      default:
        return null;
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 font-sans antialiased selection:bg-indigo-500 selection:text-white">
      <OwnerFeedbackToast feedbackMsg={feedbackMsg} />

      {deviceMode === 'desktop' ? (
        <div className="flex min-h-screen">
          <OwnerDesktopSidebar
            wsStatus={realtime.wsStatus}
            activeTab={activeTab}
            onSelectTab={handleSelectNavTab}
            partners={data.partners}
            availableKiosksForFilter={data.availableKiosksForFilter}
            globalPartnerFilter={data.globalPartnerFilter}
            globalKioskFilter={data.globalKioskFilter}
            onPartnerFilterChange={data.handlePartnerFilterChange}
            onKioskFilterChange={data.handleKioskFilterChange}
            onResetGlobalFilters={data.handleResetGlobalFilters}
            onlineKiosksCount={onlineKiosksCount}
            sessionTotalCount={data.sessionTotalCount}
            transactionTotal={data.transactionTotal}
            isInstallable={isInstallable}
            triggerInstall={triggerInstall}
            devicePref={devicePref}
            switchDeviceMode={switchDeviceMode}
            onLogout={handleLogout}
          />
          <main className="flex-1 ml-72 p-6 sm:p-8 max-w-[1700px] w-full min-h-screen overflow-x-hidden space-y-6">
            {renderTabContent()}
          </main>
        </div>
      ) : (
        <div className="min-h-screen pb-28">
          <OwnerMobileHeader
            wsStatus={realtime.wsStatus}
            isInstallable={isInstallable}
            triggerInstall={triggerInstall}
            devicePref={devicePref}
            switchDeviceMode={switchDeviceMode}
            onOpenChangePassword={() => setIsChangePasswordOpen(true)}
            onLogout={handleLogout}
            partners={data.partners}
            kiosks={data.kiosks}
            availableKiosksForFilter={data.availableKiosksForFilter}
            globalPartnerFilter={data.globalPartnerFilter}
            globalKioskFilter={data.globalKioskFilter}
            onPartnerFilterChange={data.handlePartnerFilterChange}
            onKioskFilterChange={data.handleKioskFilterChange}
          />
          <main className="w-full max-w-full px-3 py-4 sm:p-6 space-y-4 overflow-x-hidden">
            {renderTabContent()}
          </main>
          <OwnerMobileBottomDock
            activeTab={activeTab}
            onSelectTab={handleSelectNavTab}
            partnersCount={data.partners.length}
            onlineKiosksCount={onlineKiosksCount}
            sessionTotalCount={data.sessionTotalCount}
            transactionTotal={data.transactionTotal}
          />
        </div>
      )}

      <OwnerModalsHost
        token={token}
        showFeedback={showFeedback}
        fetchAllData={data.fetchAllData}
        partners={data.partners}
        kiosks={data.kiosks}
        globalPartnerFilter={data.globalPartnerFilter}
        globalKioskFilter={data.globalKioskFilter}
        selectedDrilldownPartner={actions.selectedDrilldownPartner}
        setSelectedDrilldownPartner={actions.setSelectedDrilldownPartner}
        fetchPartnerDrilldown={actions.fetchPartnerDrilldown}
        isExecutiveModalOpen={isExecutiveModalOpen}
        setIsExecutiveModalOpen={setIsExecutiveModalOpen}
        executiveModalSource={executiveModalSource}
        networkPeriod={data.networkPeriod}
        customStartDate={data.customStartDate}
        customEndDate={data.customEndDate}
        networkAnalytics={data.networkAnalytics}
        transactionSummary={data.transactionSummary}
        txDateMode={data.txDateMode}
        txSelectedDate={data.txSelectedDate}
        txSelectedMonth={data.txSelectedMonth}
        txStartDate={data.txStartDate}
        txEndDate={data.txEndDate}
        isCreatePartnerModalOpen={isCreatePartnerModalOpen}
        setIsCreatePartnerModalOpen={setIsCreatePartnerModalOpen}
        resetPinTarget={resetPinTarget}
        setResetPinTarget={setResetPinTarget}
        editPartnerPasswordTarget={editPartnerPasswordTarget}
        setEditPartnerPasswordTarget={setEditPartnerPasswordTarget}
        settingPartnerTarget={settingPartnerTarget}
        setSettingPartnerTarget={setSettingPartnerTarget}
        partnerToDelete={partnerToDelete}
        setPartnerToDelete={setPartnerToDelete}
        isCreateKioskModalOpen={isCreateKioskModalOpen}
        setIsCreateKioskModalOpen={setIsCreateKioskModalOpen}
        editingKioskTarget={editingKioskTarget}
        setEditingKioskTarget={setEditingKioskTarget}
        isLockKioskModalOpen={isLockKioskModalOpen}
        setIsLockKioskModalOpen={setIsLockKioskModalOpen}
        targetLockKiosk={targetLockKiosk}
        setTargetLockKiosk={setTargetLockKiosk}
        kioskToDelete={kioskToDelete}
        setKioskToDelete={setKioskToDelete}
        isChangePasswordOpen={isChangePasswordOpen}
        setIsChangePasswordOpen={setIsChangePasswordOpen}
        resendModalSession={resendModalSession}
        setResendModalSession={setResendModalSession}
        selectedTxDetail={selectedTxDetail}
        setSelectedTxDetail={setSelectedTxDetail}
        activeLogKiosk={realtime.activeLogKiosk}
        liveBoothsById={realtime.liveBoothsById}
        wsStatus={realtime.wsStatus}
        logSnapshot={realtime.logSnapshot}
        streamLines={realtime.streamLines}
        isLogStreaming={realtime.isLogStreaming}
        logStreamStopReason={realtime.logStreamStopReason}
        isFetchingLogs={realtime.isFetchingLogs}
        onCloseLiveLogs={realtime.handleCloseLiveLogs}
        onFetchBoothLogs={realtime.handleFetchBoothLogs}
        onStartLogStream={realtime.handleStartLogStream}
        onKeepaliveLogStream={realtime.keepaliveLogStream}
        onStopLogStream={realtime.handleStopLogStream}
      />
    </div>
  );
};
