// frontend/src/pages/partner/PartnerPortal.tsx
// Portal Manajemen Mitra Resmi MinjaPhotobooth — Enterprise Franchise Management
// Thin orchestrator shell: Auth/JWT watchdog, navigation state, shared data hooks & VPS realtime WS hub

import React, { useState, useEffect, useCallback, useRef, Suspense, lazy } from 'react';
import { Loader2 } from 'lucide-react';
import { cloudApi, isJwtExpired } from '../../services/cloudApi';
import { usePwaInstall } from '../../utils/usePwaInstall';
import { usePortalRealtime } from '../../hooks/usePortalRealtime';
import {
  formatCommandAckFeedback,
  PortalCommandAckEvent,
  PortalSessionEvent,
} from '../../utils/portalRealtime';
import type { KioskItem, PartnerItem, AccessCodeItem } from '../../types/api';
import {
  type TabKey,
  type DevicePref,
  type DeviceMode,
  getDetectedMode,
} from './utils/partnerHelpers';
import { usePartnerData } from './utils/usePartnerData';
import { PartnerLoginView } from './components/PartnerLoginView';
import { PartnerExecutiveSummaryModal } from './components/PartnerExecutiveSummaryModal';
import {
  PartnerOfflineBanner,
  PartnerPwaGuideModal,
  PartnerChangePasswordModal,
  PartnerToastOverlay,
} from './components/PartnerShellModals';
import {
  PartnerDesktopSidebar,
  PartnerHeaderAndMobileNav,
  PartnerMobileBottomDock,
} from './components/PartnerNavigationChrome';
import {
  CreatedPassResultModal,
  ThermalReceiptPassModal,
} from './components/PartnerPassDetailReceiptModals';
import { PartnerAnalyticsTab } from './tabs/PartnerAnalyticsTab';
import { PartnerVouchersTab } from './tabs/PartnerVouchersTab';
import { PartnerSessionsTab } from './tabs/PartnerSessionsTab';
import { PartnerKiosksTab } from './tabs/PartnerKiosksTab';
import { PartnerOperatorsTab } from './tabs/PartnerOperatorsTab';
import { PartnerPassesTab } from './tabs/PartnerPassesTab';

const ThermalReceiptSettingsTab = lazy(() =>
  import('./components/ThermalReceiptSettingsTab').then((m) => ({ default: m.ThermalReceiptSettingsTab }))
);

export const PartnerPortal: React.FC = () => {
  // Auth state
  const [partnerToken, setPartnerToken] = useState<string | null>(() => {
    const saved = localStorage.getItem('minja_partner_token');
    if (saved && !isJwtExpired(saved)) return saved;
    localStorage.removeItem('minja_partner_token');
    localStorage.removeItem('minja_partner_info');
    return null;
  });
  const [partnerInfo, setPartnerInfo] = useState<PartnerItem | null>(() => {
    try {
      const saved = localStorage.getItem('minja_partner_info');
      return saved ? JSON.parse(saved) : null;
    } catch {
      localStorage.removeItem('minja_partner_info');
      return null;
    }
  });

  // Login form persistent fields & active tab (default to 'analytics')
  const [loginEmail, setLoginEmail] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TabKey>('analytics');

  // Toast feedback state
  const [actionSuccessMsg, setActionSuccessMsg] = useState<string | null>(null);
  const [actionInfoMsg, setActionInfoMsg] = useState<string | null>(null);
  const [actionErrorMsg, setActionErrorMsg] = useState<string | null>(null);

  // Shell-level modals & cross-tab PASS result/receipt modals
  const [isExecutiveModalOpen, setIsExecutiveModalOpen] = useState(false);
  const [showChangePasswordModal, setShowChangePasswordModal] = useState(false);
  const [createdPassResult, setCreatedPassResult] = useState<AccessCodeItem | null>(null);
  const [receiptPassModalTarget, setReceiptPassModalTarget] = useState<AccessCodeItem | null>(null);
  const [partnerReceiptWidth, setPartnerReceiptWidth] = useState<58 | 80>(() =>
    (partnerInfo as any)?.receiptPaperWidth === 80 ? 80 : 58
  );

  // Top-bar contextual create modal triggers for child tabs
  const [createVoucherTrigger, setCreateVoucherTrigger] = useState(0);
  const [createOperatorTrigger, setCreateOperatorTrigger] = useState(0);
  const [createPassTrigger, setCreatePassTrigger] = useState(0);

  // PWA install & offline status
  const { isInstallable, isStandalone, isIos, isOnline, canShowInstall, triggerInstall } = usePwaInstall();
  const [showPwaGuideModal, setShowPwaGuideModal] = useState(false);

  // Refs for realtime callbacks & timers
  const partnerTokenRef = useRef<string | null>(partnerToken);
  const myKiosksRef = useRef<KioskItem[]>([]);
  const activeTabRef = useRef<TabKey>(activeTab);
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sessionRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fetchKiosksAndProfileRef = useRef<() => Promise<void>>(async () => {});
  const fetchFinancialAnalyticsRef = useRef<() => Promise<void>>(async () => {});
  const fetchTransactionsRef = useRef<() => Promise<void>>(async () => {});
  const fetchSessionsRef = useRef<() => Promise<void>>(async () => {});

  // Notification helper (ref-safe so rapid realtime ACKs never get cut off by stale timers)
  const showNotification = useCallback((successMsg?: string, errorMsg?: string, infoMsg?: string) => {
    if (feedbackTimerRef.current !== null) {
      clearTimeout(feedbackTimerRef.current);
      feedbackTimerRef.current = null;
    }
    setActionSuccessMsg(successMsg || null);
    setActionErrorMsg(errorMsg || null);
    setActionInfoMsg(infoMsg || null);
    if (successMsg || errorMsg || infoMsg) {
      const duration = errorMsg ? 5500 : infoMsg ? 5000 : 4000;
      feedbackTimerRef.current = setTimeout(() => {
        feedbackTimerRef.current = null;
        setActionSuccessMsg(null);
        setActionInfoMsg(null);
        setActionErrorMsg(null);
      }, duration);
    }
  }, []);

  // Shared partner data & tab-scoped fetching
  const data = usePartnerData({
    partnerToken,
    activeTab,
    setPartnerInfo,
    showNotification,
  });
  const {
    myKiosks,
    setMyKiosks,
    myOperators,
    myPasses,
    vouchers,
    sessions,
    fetchKiosksAndProfile,
    fetchFinancialAnalytics,
    fetchTransactions,
    fetchVouchers,
    fetchSessions,
    fetchOperatorsAndPasses,
    resetPartnerData,
  } = data;

  // Bersihkan seluruh state sensitif di RAM saat logout / 401
  const clearPartnerSessionState = useCallback(() => {
    if (feedbackTimerRef.current !== null) {
      clearTimeout(feedbackTimerRef.current);
      feedbackTimerRef.current = null;
    }
    if (sessionRefreshTimerRef.current !== null) {
      clearTimeout(sessionRefreshTimerRef.current);
      sessionRefreshTimerRef.current = null;
    }
    localStorage.removeItem('minja_partner_token');
    localStorage.removeItem('minja_partner_info');
    setPartnerToken(null);
    setPartnerInfo(null);
    setActiveTab('analytics');
    resetPartnerData();
    setCreatedPassResult(null);
    setReceiptPassModalTarget(null);
    setShowChangePasswordModal(false);
    setIsExecutiveModalOpen(false);
    setActionSuccessMsg(null);
    setActionInfoMsg(null);
    setActionErrorMsg(null);
  }, [resetPartnerData]);

  // Tangkap event 401 Unauthorized secara terpusat & watchdog kedaluwarsa JWT proaktif
  useEffect(() => {
    const handleUnauthorized = () => {
      clearPartnerSessionState();
      setLoginError('Sesi login telah kedaluwarsa. Silakan masukkan kata sandi kembali.');
    };
    window.addEventListener('minja:unauthorized', handleUnauthorized);

    const checkTokenExpiry = () => {
      const saved = localStorage.getItem('minja_partner_token');
      if (saved && isJwtExpired(saved)) handleUnauthorized();
    };
    const intervalId = setInterval(checkTokenExpiry, 30000);
    window.addEventListener('visibilitychange', checkTokenExpiry);

    return () => {
      window.removeEventListener('minja:unauthorized', handleUnauthorized);
      clearInterval(intervalId);
      window.removeEventListener('visibilitychange', checkTokenExpiry);
    };
  }, [clearPartnerSessionState]);

  // Device & User-Agent Auto Detection Engine
  const [devicePref, setDevicePref] = useState<DevicePref>(
    () => (localStorage.getItem('minja_partner_device_pref') as any) || 'auto'
  );
  const [deviceMode, setDeviceMode] = useState<DeviceMode>(() => {
    const pref = localStorage.getItem('minja_partner_device_pref');
    if (pref === 'desktop' || pref === 'mobile') return pref;
    return getDetectedMode();
  });

  useEffect(() => {
    const handleResize = () => {
      if (devicePref === 'auto') setDeviceMode(getDetectedMode());
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [devicePref]);

  const handleDeviceModeChange = (pref: DevicePref) => {
    setDevicePref(pref);
    localStorage.setItem('minja_partner_device_pref', pref);
    setDeviceMode(pref === 'auto' ? getDetectedMode() : pref);
  };

  // Sync refs for realtime callbacks
  useEffect(() => {
    partnerTokenRef.current = partnerToken;
  }, [partnerToken]);

  useEffect(() => {
    myKiosksRef.current = myKiosks;
  }, [myKiosks]);

  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);

  useEffect(() => {
    fetchKiosksAndProfileRef.current = fetchKiosksAndProfile;
    fetchFinancialAnalyticsRef.current = fetchFinancialAnalytics;
    fetchTransactionsRef.current = fetchTransactions;
    fetchSessionsRef.current = fetchSessions;
  }, [fetchKiosksAndProfile, fetchFinancialAnalytics, fetchTransactions, fetchSessions]);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current !== null) clearTimeout(feedbackTimerRef.current);
      if (sessionRefreshTimerRef.current !== null) clearTimeout(sessionRefreshTimerRef.current);
    };
  }, []);

  // ==========================================
  // VPS-DIRECT REALTIME WEBSOCKET HUB (NO RAW LOGS)
  // ==========================================
  const handleCommandAck = useCallback(
    (ack: PortalCommandAckEvent) => {
      const boothCode = myKiosksRef.current.find((k) => k.id === ack.kioskId)?.code;
      const fb = formatCommandAckFeedback(ack, boothCode);
      if (fb.type === 'success') showNotification(fb.text);
      else if (fb.type === 'error') showNotification(undefined, fb.text);
      else showNotification(undefined, undefined, fb.text);

      const cmd = String(ack.command || '').toUpperCase();
      if (cmd === 'LOCK' || cmd === 'UNLOCK' || cmd === 'REFILL_PAPER') {
        const activeToken = partnerTokenRef.current;
        if (activeToken) {
          void cloudApi.getMyKiosks(activeToken).then((res) => {
            if (res.success && res.data && partnerTokenRef.current === activeToken) {
              setMyKiosks(res.data);
            }
          });
        }
      }
    },
    [showNotification, setMyKiosks]
  );

  const handleSessionEvent = useCallback(
    (ev: PortalSessionEvent) => {
      const boothCode = myKiosksRef.current.find((k) => k.id === ev.kioskId)?.code || 'BOOTH';
      if (ev.event === 'PAYMENT_SETTLED') {
        const amountLabel =
          typeof ev.amount === 'number' && ev.amount > 0 ? ` Rp ${ev.amount.toLocaleString('id-ID')}` : '';
        showNotification(undefined, undefined, `[${boothCode}] Pembayaran masuk${amountLabel}.`);
      } else {
        showNotification(undefined, undefined, `[${boothCode}] Sesi foto selesai.`);
      }

      if (sessionRefreshTimerRef.current !== null) clearTimeout(sessionRefreshTimerRef.current);
      sessionRefreshTimerRef.current = setTimeout(() => {
        sessionRefreshTimerRef.current = null;
        if (!partnerTokenRef.current) return;
        const tab = activeTabRef.current;
        if (tab === 'analytics') {
          void fetchFinancialAnalyticsRef.current();
          void fetchTransactionsRef.current();
        } else if (tab === 'sessions') {
          void fetchSessionsRef.current();
        } else if (tab === 'kiosks') {
          void fetchKiosksAndProfileRef.current();
        }
      }, 1500);
    },
    [showNotification]
  );

  const { wsStatus, liveBoothsById } = usePortalRealtime({
    token: partnerToken,
    enabled: Boolean(partnerToken),
    onCommandAck: handleCommandAck,
    onSessionEvent: handleSessionEvent,
  });

  const onlineKiosksCount = myKiosks.filter((k) => {
    if (k.isLocked) return false;
    const live = liveBoothsById[k.id];
    return live ? Boolean(live.online) : k.status === 'ONLINE' || k.status === 'IN_SESSION' || k.status === 'PRINTING';
  }).length;

  const handlePwaInstallClick = async () => {
    if (isInstallable) {
      const accepted = await triggerInstall();
      if (accepted) showNotification('Aplikasi Minja Partner berhasil dipasang ke perangkat.');
      return;
    }
    setShowPwaGuideModal(true);
  };

  const openPassReceiptModal = useCallback(
    (pass: AccessCodeItem) => {
      setPartnerReceiptWidth((partnerInfo as any)?.receiptPaperWidth === 80 ? 80 : 58);
      setReceiptPassModalTarget(pass);
    },
    [partnerInfo]
  );

  const handleLoginSuccess = (token: string, partner: PartnerItem) => {
    localStorage.setItem('minja_partner_token', token);
    localStorage.setItem('minja_partner_info', JSON.stringify(partner));
    setPartnerToken(token);
    setPartnerInfo(partner);
    showNotification(`Selamat datang kembali, ${partner.name}!`);
  };

  // ==========================================
  // VIEW: LOGIN SCREEN (IF NOT AUTHENTICATED)
  // ==========================================
  if (!partnerToken) {
    return (
      <PartnerLoginView
        loginEmail={loginEmail}
        setLoginEmail={setLoginEmail}
        loginError={loginError}
        setLoginError={setLoginError}
        isOnline={isOnline}
        isStandalone={isStandalone}
        isIos={isIos}
        canShowInstall={canShowInstall}
        showPwaGuideModal={showPwaGuideModal}
        onClosePwaGuideModal={() => setShowPwaGuideModal(false)}
        onPwaInstallClick={handlePwaInstallClick}
        onLoginSuccess={handleLoginSuccess}
      />
    );
  }

  // ==========================================
  // VIEW: MAIN PORTAL DASHBOARD (AUTHENTICATED)
  // ==========================================
  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col relative pb-24 md:pb-10 overflow-x-hidden selection:bg-emerald-500/30">
      <div className="fixed top-0 left-1/4 w-[500px] h-[500px] bg-emerald-500/5 rounded-full blur-3xl pointer-events-none" />
      <div className="fixed bottom-0 right-1/4 w-[500px] h-[500px] bg-indigo-500/5 rounded-full blur-3xl pointer-events-none" />

      <PartnerToastOverlay
        actionSuccessMsg={actionSuccessMsg}
        actionInfoMsg={actionInfoMsg}
        actionErrorMsg={actionErrorMsg}
      />

      {deviceMode === 'desktop' && (
        <PartnerDesktopSidebar
          partnerInfo={partnerInfo}
          myKiosks={myKiosks}
          onlineKiosksCount={onlineKiosksCount}
          vouchersCount={vouchers.length}
          sessionsCount={sessions.length}
          operatorsCount={myOperators.length}
          passesCount={myPasses.length}
          activeTab={activeTab}
          setActiveTab={setActiveTab}
          financialKioskId={data.financialKioskId}
          onGlobalBoothFilterChange={(val) => {
            data.setFinancialKioskId(val);
            data.setSessionKioskFilter(val);
          }}
          isStandalone={isStandalone}
          canShowInstall={canShowInstall}
          onPwaInstallClick={handlePwaInstallClick}
          onDeviceModeChange={handleDeviceModeChange}
          onOpenChangePassword={() => setShowChangePasswordModal(true)}
          onLogout={clearPartnerSessionState}
        />
      )}

      <div className={`${deviceMode === 'desktop' ? 'pl-72' : ''} flex-1 flex flex-col min-h-screen`}>
        <PartnerOfflineBanner isOnline={isOnline} />

        <PartnerHeaderAndMobileNav
          deviceMode={deviceMode}
          devicePref={devicePref}
          activeTab={activeTab}
          setActiveTab={setActiveTab}
          partnerInfo={partnerInfo}
          myKiosksCount={myKiosks.length}
          onlineKiosksCount={onlineKiosksCount}
          operatorsCount={myOperators.length}
          wsStatus={wsStatus}
          isLoading={data.isLoading}
          isExportingCsv={data.isExportingCsv}
          isStandalone={isStandalone}
          canShowInstall={canShowInstall}
          onOpenExecutiveSummary={() => setIsExecutiveModalOpen(true)}
          onExportCsv={data.handleExportCsv}
          onTriggerCreateVoucher={() => setCreateVoucherTrigger((n) => n + 1)}
          onTriggerCreateOperator={() => setCreateOperatorTrigger((n) => n + 1)}
          onTriggerCreatePass={() => setCreatePassTrigger((n) => n + 1)}
          onRefreshActiveTab={data.handleRefreshActiveTab}
          onDeviceModeChange={handleDeviceModeChange}
          onPwaInstallClick={handlePwaInstallClick}
          onOpenChangePassword={() => setShowChangePasswordModal(true)}
          onLogout={clearPartnerSessionState}
        />

        <main className={`flex-1 w-full mx-auto space-y-6 ${deviceMode === 'desktop' ? 'max-w-[1700px] p-6 lg:p-8' : 'max-w-7xl p-4 pb-24'}`}>
          {activeTab === 'analytics' && (
            <PartnerAnalyticsTab
              partnerInfo={partnerInfo}
              myKiosks={myKiosks}
              liveBoothsById={liveBoothsById}
              financialPeriod={data.financialPeriod}
              setFinancialPeriod={data.setFinancialPeriod}
              financialKioskId={data.financialKioskId}
              setFinancialKioskId={data.setFinancialKioskId}
              financialStartDate={data.financialStartDate}
              setFinancialStartDate={data.setFinancialStartDate}
              financialEndDate={data.financialEndDate}
              setFinancialEndDate={data.setFinancialEndDate}
              financialData={data.financialData}
              isLoadingFinancial={data.isLoadingFinancial}
              transactions={data.transactions}
              txSearch={data.txSearch}
              setTxSearch={data.setTxSearch}
              txStatus={data.txStatus}
              setTxStatus={data.setTxStatus}
              txPage={data.txPage}
              setTxPage={data.setTxPage}
              txTotalPages={data.txTotalPages}
              txTotal={data.txTotal}
              isLoadingTx={data.isLoadingTx}
              isExportingCsv={data.isExportingCsv}
              onExportCsv={data.handleExportCsv}
              onRefreshFinancial={fetchFinancialAnalytics}
              onRefreshTransactions={fetchTransactions}
              showNotification={showNotification}
            />
          )}

          {activeTab === 'vouchers' && (
            <PartnerVouchersTab
              partnerToken={partnerToken}
              vouchers={vouchers}
              isLoadingVouchers={data.isLoadingVouchers}
              myKiosks={myKiosks}
              createTrigger={createVoucherTrigger}
              onRefreshVouchers={fetchVouchers}
              showNotification={showNotification}
            />
          )}

          {activeTab === 'sessions' && (
            <PartnerSessionsTab
              partnerToken={partnerToken}
              sessions={sessions}
              isLoadingSessions={data.isLoadingSessions}
              myKiosks={myKiosks}
              sessionKioskFilter={data.sessionKioskFilter}
              setSessionKioskFilter={data.setSessionKioskFilter}
              sessionSearch={data.sessionSearch}
              setSessionSearch={data.setSessionSearch}
              sessionPage={data.sessionPage}
              setSessionPage={data.setSessionPage}
              sessionTotalPages={data.sessionTotalPages}
              onRefreshSessions={fetchSessions}
              showNotification={showNotification}
            />
          )}

          {activeTab === 'kiosks' && (
            <PartnerKiosksTab
              partnerToken={partnerToken}
              myKiosks={myKiosks}
              liveBoothsById={liveBoothsById}
              onRefreshKiosks={fetchKiosksAndProfile}
              onRefreshOperatorsAndPasses={fetchOperatorsAndPasses}
              onPassCreated={setCreatedPassResult}
              showNotification={showNotification}
            />
          )}

          {activeTab === 'operators' && (
            <PartnerOperatorsTab
              partnerToken={partnerToken}
              myOperators={myOperators}
              myKiosks={myKiosks}
              createTrigger={createOperatorTrigger}
              onRefreshOperatorsAndPasses={fetchOperatorsAndPasses}
              showNotification={showNotification}
            />
          )}

          {activeTab === 'passes' && (
            <PartnerPassesTab
              partnerToken={partnerToken}
              partnerInfo={partnerInfo}
              myPasses={myPasses}
              myKiosks={myKiosks}
              createTrigger={createPassTrigger}
              onRefreshOperatorsAndPasses={fetchOperatorsAndPasses}
              onPassCreated={setCreatedPassResult}
              onOpenPassReceipt={openPassReceiptModal}
              showNotification={showNotification}
            />
          )}

          {activeTab === 'receipt' && (
            <Suspense
              fallback={
                <div className="p-12 flex flex-col items-center justify-center gap-3">
                  <Loader2 className="w-8 h-8 text-emerald-400 animate-spin" />
                  <span className="text-xs text-slate-400">Memuat Studio Kustomisasi Struk Thermal...</span>
                </div>
              }
            >
              <ThermalReceiptSettingsTab
                partnerToken={partnerToken}
                partnerInfo={partnerInfo}
                setPartnerInfo={setPartnerInfo}
                myOperators={myOperators}
                myKiosks={myKiosks}
                showNotification={showNotification}
              />
            </Suspense>
          )}
        </main>
      </div>

      {deviceMode === 'mobile' && (
        <PartnerMobileBottomDock activeTab={activeTab} setActiveTab={setActiveTab} />
      )}

      <PartnerExecutiveSummaryModal
        isOpen={isExecutiveModalOpen}
        onClose={() => setIsExecutiveModalOpen(false)}
        financialData={data.financialData}
        financialPeriod={data.financialPeriod}
        financialKioskId={data.financialKioskId}
        myKiosks={myKiosks}
      />

      <CreatedPassResultModal
        createdPassResult={createdPassResult}
        onClose={() => setCreatedPassResult(null)}
        onOpenReceipt={openPassReceiptModal}
        showNotification={showNotification}
      />

      <ThermalReceiptPassModal
        receiptPassModalTarget={receiptPassModalTarget}
        partnerReceiptWidth={partnerReceiptWidth}
        setPartnerReceiptWidth={setPartnerReceiptWidth}
        partnerInfo={partnerInfo}
        onClose={() => setReceiptPassModalTarget(null)}
        showNotification={showNotification}
      />

      <PartnerChangePasswordModal
        isOpen={showChangePasswordModal}
        partnerToken={partnerToken}
        onClose={() => setShowChangePasswordModal(false)}
        showNotification={showNotification}
      />

      <PartnerPwaGuideModal
        isOpen={showPwaGuideModal}
        isIos={isIos}
        onClose={() => setShowPwaGuideModal(false)}
      />
    </div>
  );
};
