// frontend/src/pages/operator/OperatorPortal.tsx
// Operator Session Portal: Antarmuka kasir lapangan Ultra-Modern Liquid Glassmorphism
// Thin orchestrator shell: Auth/JWT watchdog, navigation state, shared data hook & VPS realtime WS hub
// Fitur Lengkap:
// 1. Dual-Mode Generate PASS Tunai: [Sesi Foto Baru] vs [Tambah Lembar Cetak Ekstra]
// 2. Catatan Kasir (Customer Note) tersimpan secara akuntabel di audit log
// 3. Riwayat Kode PASS Operator dengan status badge (Aktif / Digunakan / Kadaluarsa)
// 4. Cetak Struk Kasir Thermal (58mm / 80mm) via browser system print (window.print())
// 5. Pemantauan & Update Manual Sisa Kertas Booth
// 6. Emergency Reprint Tool: Melihat 10 sesi terakhir dengan thumbnail foto & trigger cetak ulang

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { cloudApi, isJwtExpired } from '../../services/cloudApi';
import type { AccessCodeItem } from '../../types/api';
import { usePortalRealtime } from '../../hooks/usePortalRealtime';
import {
  formatCommandAckFeedback,
  type PortalCommandAckEvent,
  type PortalSessionEvent,
} from '../../utils/portalRealtime';
import {
  computeOperatorShiftMetrics,
  deriveLiveBoothTelemetry,
  type OperatorStatusMessage,
  type OperatorTabKey,
  type ReceiptWidthOption,
} from './utils/operatorHelpers';
import { useOperatorData } from './utils/useOperatorData';
import { OperatorLoginView } from './components/OperatorLoginView';
import {
  OperatorHeaderBar,
  OperatorDesktopTabs,
  OperatorStatusAndSummary,
  OperatorMobileBottomNav,
} from './components/OperatorNavigationChrome';
import { OperatorShellModals } from './components/OperatorShellModals';
import { ShiftClosingModal } from './components/ShiftClosingModal';
import { PassGeneratorTab } from './tabs/PassGeneratorTab';
import { PassHistoryTab } from './tabs/PassHistoryTab';
import { OperatorReprintTab } from './tabs/OperatorReprintTab';

export const OperatorPortal: React.FC = () => {
  // Auth states
  const [operatorToken, setOperatorToken] = useState<string | null>(() => {
    const saved = localStorage.getItem('minja_operator_token');
    if (saved && !isJwtExpired(saved)) {
      return saved;
    }
    localStorage.removeItem('minja_operator_token');
    localStorage.removeItem('minja_operator_info');
    return null;
  });
  const [operatorInfo, setOperatorInfo] = useState<any | null>(() => {
    try {
      const saved = localStorage.getItem('minja_operator_info');
      return saved ? JSON.parse(saved) : null;
    } catch {
      localStorage.removeItem('minja_operator_info');
      return null;
    }
  });

  // Login persistent fields & active tab
  const [username, setUsername] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<OperatorTabKey>('generator');

  // Shared cross-tab & shell modal states
  const [statusMessage, setStatusMessageRaw] = useState<OperatorStatusMessage | null>(null);
  const [receiptWidth, setReceiptWidth] = useState<ReceiptWidthOption>('58mm');
  const [generatedPassResult, setGeneratedPassResult] = useState<any | null>(null);
  const [receiptPassData, setReceiptPassData] = useState<AccessCodeItem | null>(null);
  const [showClosingShiftModal, setShowClosingShiftModal] = useState(false);
  const [showPaperModal, setShowPaperModal] = useState(false);
  const [paperModalSeed, setPaperModalSeed] = useState('400');

  // Refs for timers, realtime callbacks & auto-print
  const statusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sessionRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const operatorTokenRef = useRef<string | null>(operatorToken);
  const pendingAutoPrintRef = useRef(false);

  const clearStatusTimer = useCallback(() => {
    if (statusTimerRef.current !== null) {
      clearTimeout(statusTimerRef.current);
      statusTimerRef.current = null;
    }
  }, []);

  const setStatusMessage = useCallback(
    (msg: OperatorStatusMessage | null) => {
      clearStatusTimer();
      setStatusMessageRaw(msg);
    },
    [clearStatusTimer]
  );

  const showTransientStatusMessage = useCallback(
    (msg: OperatorStatusMessage) => {
      clearStatusTimer();
      setStatusMessageRaw(msg);
      const duration = msg.type === 'error' ? 7000 : msg.type === 'info' ? 5500 : 5000;
      statusTimerRef.current = setTimeout(() => {
        statusTimerRef.current = null;
        setStatusMessageRaw(null);
      }, duration);
    },
    [clearStatusTimer]
  );

  // Shared operator data, multi-booth switcher & tab-scoped polling
  const {
    kioskStatus,
    setKioskStatus,
    kioskStatusRef,
    recentSessions,
    setRecentSessions,
    myPasses,
    shiftSummary,
    setShiftSummary,
    isLoading,
    selectedKioskId,
    selectedKioskIdRef,
    validTodayPasses,
    fetchAllOperatorData,
    handleSwitchBooth,
    handleRefreshData,
    resetOperatorData,
  } = useOperatorData({
    operatorToken,
    activeTab,
    setReceiptWidth,
    setStatusMessage,
  });

  // Bersihkan seluruh state sensitif kasir di RAM (PASS aktif, riwayat sesi, shift summary, PIN) saat logout / 401
  const clearOperatorSessionState = useCallback(() => {
    clearStatusTimer();
    if (sessionRefreshTimerRef.current !== null) {
      clearTimeout(sessionRefreshTimerRef.current);
      sessionRefreshTimerRef.current = null;
    }
    localStorage.removeItem('minja_operator_token');
    localStorage.removeItem('minja_operator_info');
    setOperatorToken(null);
    setOperatorInfo(null);
    resetOperatorData();
    setGeneratedPassResult(null);
    setReceiptPassData(null);
    setShowClosingShiftModal(false);
    setShowPaperModal(false);
    setStatusMessageRaw(null);
  }, [clearStatusTimer, resetOperatorData]);

  // Tangkap event 401 Unauthorized secara terpusat & watchdog kedaluwarsa JWT proaktif
  useEffect(() => {
    const handleUnauthorized = () => {
      clearOperatorSessionState();
      setLoginError('Sesi kasir telah kedaluwarsa. Silakan login kembali.');
    };

    window.addEventListener('minja:unauthorized', handleUnauthorized);

    const checkTokenExpiry = () => {
      const saved = localStorage.getItem('minja_operator_token');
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
  }, [clearOperatorSessionState]);

  useEffect(() => {
    operatorTokenRef.current = operatorToken;
  }, [operatorToken]);

  useEffect(() => {
    return () => {
      clearStatusTimer();
      if (sessionRefreshTimerRef.current !== null) clearTimeout(sessionRefreshTimerRef.current);
    };
  }, [clearStatusTimer]);

  // ==========================================
  // VPS-DIRECT REALTIME WEBSOCKET HUB (NO LOCK/CONFIG/LOGS)
  // ==========================================
  const handleCommandAck = useCallback(
    (ack: PortalCommandAckEvent) => {
      const current = kioskStatusRef.current;
      const boothCode =
        ack.kioskId === current?.kioskId
          ? current?.code
          : Array.isArray(current?.availableKiosks)
          ? current.availableKiosks.find((b: any) => b.id === ack.kioskId)?.code
          : undefined;
      const fb = formatCommandAckFeedback(ack, boothCode);
      showTransientStatusMessage(fb);

      const cmd = String(ack.command || '').toUpperCase();
      if (cmd === 'REFILL_PAPER' || cmd === 'LOCK' || cmd === 'UNLOCK') {
        const activeToken = operatorTokenRef.current;
        if (activeToken) {
          const activeKioskId = selectedKioskIdRef.current || undefined;
          void cloudApi.getOperatorKioskStatus(activeToken, activeKioskId).then((res) => {
            if (res.success && res.data && operatorTokenRef.current === activeToken) {
              setKioskStatus(res.data.kiosk || res.data);
            }
          });
        }
      }
    },
    [showTransientStatusMessage, kioskStatusRef, selectedKioskIdRef, setKioskStatus]
  );

  const handleSessionEvent = useCallback(
    (ev: PortalSessionEvent) => {
      const current = kioskStatusRef.current;
      const boothCode =
        ev.kioskId === current?.kioskId
          ? current?.code
          : Array.isArray(current?.availableKiosks)
          ? current.availableKiosks.find((b: any) => b.id === ev.kioskId)?.code
          : 'BOOTH';
      if (ev.event === 'PAYMENT_SETTLED') {
        const amountLabel =
          typeof ev.amount === 'number' && ev.amount > 0
            ? ` Rp ${ev.amount.toLocaleString('id-ID')}`
            : '';
        showTransientStatusMessage({
          type: 'info',
          text: `[${boothCode || 'BOOTH'}] Pembayaran masuk${amountLabel}.`,
        });
      } else {
        showTransientStatusMessage({
          type: 'info',
          text: `[${boothCode || 'BOOTH'}] Sesi foto selesai — daftar cetak ulang diperbarui.`,
        });
      }

      if (sessionRefreshTimerRef.current !== null) {
        clearTimeout(sessionRefreshTimerRef.current);
      }
      sessionRefreshTimerRef.current = setTimeout(() => {
        sessionRefreshTimerRef.current = null;
        const activeToken = operatorTokenRef.current;
        if (!activeToken) return;
        const activeKioskId = selectedKioskIdRef.current || undefined;
        void Promise.all([
          cloudApi.getOperatorRecentSessions(activeToken, 20, activeKioskId),
          cloudApi.getOperatorShiftSummary(activeToken),
        ]).then(([sessionsRes, shiftRes]) => {
          if (operatorTokenRef.current !== activeToken) return;
          if ((selectedKioskIdRef.current || undefined) !== activeKioskId) return;
          if (sessionsRes.success && sessionsRes.data) {
            setRecentSessions(sessionsRes.data);
          }
          if (shiftRes.success && shiftRes.data) {
            setShiftSummary(shiftRes.data);
          }
        });
      }, 1500);
    },
    [showTransientStatusMessage, kioskStatusRef, selectedKioskIdRef, setRecentSessions, setShiftSummary]
  );

  const { wsStatus, liveBoothsById } = usePortalRealtime({
    token: operatorToken,
    enabled: Boolean(operatorToken),
    onCommandAck: handleCommandAck,
    onSessionEvent: handleSessionEvent,
  });

  const handleLoginSuccess = useCallback((token: string, operator: any) => {
    setOperatorToken(token);
    setOperatorInfo(operator);
    localStorage.setItem('minja_operator_token', token);
    localStorage.setItem('minja_operator_info', JSON.stringify(operator));
  }, []);

  const handlePassGenerated = useCallback((passData: any, autoPrint: boolean) => {
    setGeneratedPassResult(passData);
    if (autoPrint) {
      pendingAutoPrintRef.current = true;
      setReceiptPassData(passData);
    }
  }, []);

  const handlePrintReceipt = useCallback((passItem: AccessCodeItem) => {
    pendingAutoPrintRef.current = false;
    setReceiptPassData(passItem);
  }, []);

  // Login Screen if not authenticated
  if (!operatorToken) {
    return (
      <OperatorLoginView
        username={username}
        setUsername={setUsername}
        loginError={loginError}
        setLoginError={setLoginError}
        onLoginSuccess={handleLoginSuccess}
      />
    );
  }

  const activeKioskIdForLive = kioskStatus?.kioskId || selectedKioskId || '';
  const liveBooth = activeKioskIdForLive ? liveBoothsById[activeKioskIdForLive] : undefined;
  const telemetry = deriveLiveBoothTelemetry(kioskStatus, liveBooth, wsStatus);
  const shiftMetrics = computeOperatorShiftMetrics(shiftSummary, myPasses, validTodayPasses);

  const handleOpenPaperModal = () => {
    setPaperModalSeed(String(telemetry.paperRemaining));
    setShowPaperModal(true);
  };

  return (
    <div className="w-full h-[100dvh] bg-[#070A10] text-slate-100 flex flex-col font-sans overflow-hidden relative">
      {/* Glow Ambients */}
      <div className="absolute top-0 right-1/4 w-[500px] h-[500px] bg-amber-500/5 rounded-full blur-[140px] pointer-events-none" />
      <div className="absolute bottom-0 left-1/4 w-[500px] h-[500px] bg-sky-500/5 rounded-full blur-[140px] pointer-events-none" />

      {/* Top Header Bar */}
      <OperatorHeaderBar
        operatorInfo={operatorInfo}
        kioskStatus={kioskStatus}
        selectedKioskId={selectedKioskId}
        liveBooth={liveBooth}
        liveBoothsById={liveBoothsById}
        wsStatus={wsStatus}
        telemetry={telemetry}
        isLoading={isLoading}
        onSwitchBooth={handleSwitchBooth}
        onOpenPaperModal={handleOpenPaperModal}
        onOpenClosingShiftModal={() => setShowClosingShiftModal(true)}
        onRefresh={() => fetchAllOperatorData(false)}
        onLogout={clearOperatorSessionState}
      />

      {/* Main Tab Navigation (Desktop / Tablet) */}
      <OperatorDesktopTabs
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        passesCount={myPasses.length}
        recentSessionsCount={recentSessions.length}
        kioskStatus={kioskStatus}
        operatorInfo={operatorInfo}
      />

      {/* Main Content Area */}
      <main className="flex-1 overflow-y-auto p-4 md:p-6 pb-24 md:pb-6 custom-scrollbar max-w-5xl mx-auto w-full space-y-6">
        <OperatorStatusAndSummary
          statusMessage={statusMessage}
          onDismissStatusMessage={() => setStatusMessage(null)}
          liveBooth={liveBooth}
          kioskStatus={kioskStatus}
          paperRemaining={telemetry.paperRemaining}
          shiftMetrics={shiftMetrics}
          onOpenPaperModal={handleOpenPaperModal}
        />

        {/* TAB 1: GENERATE PASS TUNAI */}
        {activeTab === 'generator' && (
          <PassGeneratorTab
            operatorToken={operatorToken}
            operatorInfo={operatorInfo}
            kioskStatus={kioskStatus}
            selectedKioskId={selectedKioskId}
            paperRemaining={telemetry.paperRemaining}
            generatedPassResult={generatedPassResult}
            onPassGenerated={handlePassGenerated}
            onOpenReceipt={handlePrintReceipt}
            onStatusMessage={setStatusMessage}
            onRefreshData={handleRefreshData}
          />
        )}

        {/* TAB 2: RIWAYAT KODE PASS */}
        {activeTab === 'history' && (
          <PassHistoryTab
            operatorToken={operatorToken}
            operatorInfo={operatorInfo}
            kioskStatus={kioskStatus}
            myPasses={myPasses}
            onOpenReceipt={handlePrintReceipt}
            onStatusMessage={setStatusMessage}
            onRefreshData={handleRefreshData}
          />
        )}

        {/* TAB 3: EMERGENCY REPRINT & GALERI 48 JAM */}
        {activeTab === 'reprint' && (
          <OperatorReprintTab
            operatorToken={operatorToken}
            kioskStatus={kioskStatus}
            recentSessions={recentSessions}
            onStatusMessage={setStatusMessage}
            onTransientStatusMessage={showTransientStatusMessage}
            onRefreshData={handleRefreshData}
          />
        )}
      </main>

      {/* Shell-Level Modals (Thermal Receipt + Paper Adjustment) */}
      <OperatorShellModals
        operatorToken={operatorToken}
        operatorInfo={operatorInfo}
        kioskStatus={kioskStatus}
        selectedKioskId={selectedKioskId}
        receiptWidth={receiptWidth}
        setReceiptWidth={setReceiptWidth}
        receiptPassData={receiptPassData}
        pendingAutoPrintRef={pendingAutoPrintRef}
        onCloseReceipt={() => setReceiptPassData(null)}
        showPaperModal={showPaperModal}
        initialPaperInput={paperModalSeed}
        paperRollCapacity={telemetry.paperRollCapacity}
        onClosePaperModal={() => setShowPaperModal(false)}
        onStatusMessage={setStatusMessage}
        onRefreshData={handleRefreshData}
      />

      {/* MODAL: LAPORAN TUTUP SHIFT THERMAL (58mm / 80mm) */}
      <ShiftClosingModal
        isOpen={showClosingShiftModal}
        onClose={() => setShowClosingShiftModal(false)}
        receiptWidth={receiptWidth}
        setReceiptWidth={setReceiptWidth}
        kioskStatus={kioskStatus}
        operatorInfo={operatorInfo}
        shiftMetrics={shiftMetrics}
        paperRemaining={telemetry.paperRemaining}
        paperRollCapacity={telemetry.paperRollCapacity}
        onStatusMessage={setStatusMessage}
      />

      {/* MOBILE BOTTOM NAVIGATION BAR (< md) */}
      <OperatorMobileBottomNav
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        onOpenClosingShiftModal={() => setShowClosingShiftModal(true)}
      />
    </div>
  );
};

export default OperatorPortal;
