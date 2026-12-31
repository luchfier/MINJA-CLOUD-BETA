// frontend/src/pages/operator/OperatorPortal.tsx
// Operator Session Portal: Antarmuka kasir lapangan Ultra-Modern Liquid Glassmorphism
// Fitur Lengkap:
// 1. Dual-Mode Generate PASS Tunai: [Sesi Foto Baru] vs [Tambah Lembar Cetak Ekstra]
// 2. Catatan Kasir (Customer Note) tersimpan secara akuntabel di audit log
// 3. Riwayat Kode PASS Operator dengan status badge (Aktif / Digunakan / Kadaluarsa)
// 4. Cetak Struk Kasir Thermal (58mm / 80mm) via browser system print (window.print())
// 5. Pemantauan & Update Manual Sisa Kertas Booth
// 6. Emergency Reprint Tool: Melihat 10 sesi terakhir dengan thumbnail foto & trigger cetak ulang

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Printer,
  KeyRound,
  RefreshCw,
  LogOut,
  Receipt,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Copy,
  Clock,
  RotateCcw,
  Check,
  FileImage,
  PlusCircle,
  Sparkles,
  X,
  Search,
  Lock,
  Coins,
  Smartphone,
  Eye,
  EyeOff,
  Ban,
  Mail,
  ExternalLink,
  Calculator,
  Minus,
  Plus,
  Link2,
  ClipboardCheck,
  Wifi,
  WifiOff,
  Camera,
  Building2,
  PackagePlus,
  Activity,
} from 'lucide-react';
import { cloudApi, isJwtExpired } from '../../services/cloudApi';
import { copyToClipboard } from '../../utils/clipboard';
import { RecentSessionItem, AccessCodeItem } from '../../types/api';
import { ThermalReceiptDocument } from '../../components/common/ThermalReceiptDocument';
import { printThermalReceiptElement, formatPassValidityLabel } from '../../utils/thermalPrint';
import { usePortalRealtime } from '../../hooks/usePortalRealtime';
import {
  formatCommandAckFeedback,
  formatKioskScreenLabel,
  PortalCommandAckEvent,
  PortalSessionEvent,
} from '../../utils/portalRealtime';

function formatRelativeHeartbeat(iso: string | null | undefined): string {
  if (!iso) return 'Belum pernah terhubung';
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return 'Baru saja';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} mnt lalu`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} jam lalu`;
  return `${Math.floor(diffHour / 24)} hari lalu`;
}

const WIB_DATE_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Jakarta',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function getWibDateKey(dateInput: Date | string): string {
  const d = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  if (Number.isNaN(d.getTime())) return '';
  return WIB_DATE_FORMATTER.format(d);
}

function getEffectivePassStatus(pass: AccessCodeItem): 'ACTIVE' | 'USED' | 'EXPIRED' | 'REVOKED' {
  if (pass.status === 'ACTIVE' && pass.expiresAt && new Date(pass.expiresAt).getTime() <= Date.now()) {
    return 'EXPIRED';
  }
  return (pass.status as any) || 'ACTIVE';
}

function formatWibDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleString('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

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

  // Login states
  const [username, setUsername] = useState('');
  const [pin, setPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  // Kiosk & Session states
  const [kioskStatus, setKioskStatus] = useState<any | null>(null);
  const [recentSessions, setRecentSessions] = useState<RecentSessionItem[]>([]);
  const [myPasses, setMyPasses] = useState<AccessCodeItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [statusMessage, setStatusMessageRaw] = useState<{ type: 'success' | 'info' | 'error'; text: string } | null>(null);
  const statusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sessionRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const operatorTokenRef = useRef<string | null>(operatorToken);
  const kioskStatusRef = useRef<any | null>(null);

  const clearStatusTimer = useCallback(() => {
    if (statusTimerRef.current !== null) {
      clearTimeout(statusTimerRef.current);
      statusTimerRef.current = null;
    }
  }, []);

  const setStatusMessage = useCallback(
    (msg: { type: 'success' | 'info' | 'error'; text: string } | null) => {
      clearStatusTimer();
      setStatusMessageRaw(msg);
    },
    [clearStatusTimer]
  );

  const showTransientStatusMessage = useCallback(
    (msg: { type: 'success' | 'info' | 'error'; text: string }) => {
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

  // Bersihkan seluruh state sensitif kasir di RAM (PASS aktif, riwayat sesi, shift summary, PIN) saat logout / 401
  const clearOperatorSessionState = useCallback(() => {
    clearStatusTimer();
    if (sessionRefreshTimerRef.current !== null) {
      clearTimeout(sessionRefreshTimerRef.current);
      sessionRefreshTimerRef.current = null;
    }
    localStorage.removeItem('minja_operator_token');
    localStorage.removeItem('minja_operator_info');
    sessionStorage.removeItem('minja_operator_kiosk_id');
    setOperatorToken(null);
    setOperatorInfo(null);
    setPin('');
    sessionStorage.removeItem('minja_operator_kiosk_id');
    selectedKioskIdRef.current = '';
    setSelectedKioskId('');
    setKioskStatus(null);
    setRecentSessions([]);
    setMyPasses([]);
    setShiftSummary(null);
    setGeneratedPassResult(null);
    setReceiptPassData(null);
    setPassToRevoke(null);
    setShowClosingShiftModal(false);
    setShowPaperModal(false);
    setSelectedSessionForReprint(null);
    setSessionToEmail(null);
    setStatusMessageRaw(null);
  }, [clearStatusTimer]);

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

  // Shift summary state
  const [shiftSummary, setShiftSummary] = useState<{
    todayDate: string;
    totalCashAmount: number;
    sessionCashAmount?: number;
    extraPrintCashAmount?: number;
    totalPasses: number;
    usedPasses: number;
    activePasses: number;
    expiredPasses: number;
    revokedPasses?: number;
    revokedAmount?: number;
    extraPrintsCount: number;
  } | null>(null);

  // History search and filter state
  const [historySearchQuery, setHistorySearchQuery] = useState('');
  const [historyStatusFilter, setHistoryStatusFilter] = useState<'ALL' | 'ACTIVE' | 'USED' | 'EXPIRED' | 'REVOKED'>('ALL');
  const [shiftDateFilter, setShiftDateFilter] = useState<'TODAY' | 'ALL'>('TODAY');
  const [visiblePassesLimit, setVisiblePassesLimit] = useState(25);

  // Thermal Receipt Format
  const [receiptWidth, setReceiptWidth] = useState<'58mm' | '80mm'>('58mm');
  const hasInitializedReceiptWidthRef = useRef(false);
  const pendingAutoPrintRef = useRef(false);

  // Reset pagination when search/filter changes
  useEffect(() => {
    setVisiblePassesLimit(25);
  }, [historySearchQuery, historyStatusFilter, shiftDateFilter]);

  // Ringkasan fallback hari ini (WIB) tanpa PASS berstatus REVOKED (selaras backend getOperatorShiftSummary)
  const validTodayPasses = useMemo(() => {
    const todayWibKey = getWibDateKey(new Date());
    return myPasses.filter(
      (pass) => getWibDateKey(pass.createdAt) === todayWibKey && getEffectivePassStatus(pass) !== 'REVOKED'
    );
  }, [myPasses]);

  // Filtered passes (WIB + dynamic EXPIRED check)
  const filteredPasses = useMemo(() => {
    const todayWibKey = getWibDateKey(new Date());
    return myPasses.filter((pass) => {
      const effectiveStatus = getEffectivePassStatus(pass);
      const matchDate =
        shiftDateFilter === 'ALL' ||
        getWibDateKey(pass.createdAt) === todayWibKey;
      const matchStatus = historyStatusFilter === 'ALL' || effectiveStatus === historyStatusFilter;
      const q = historySearchQuery.toLowerCase().trim();
      const matchSearch =
        !q ||
        pass.code.toLowerCase().includes(q) ||
        (pass.customerNote && pass.customerNote.toLowerCase().includes(q)) ||
        (pass.packageName && pass.packageName.toLowerCase().includes(q));
      return matchDate && matchStatus && matchSearch;
    });
  }, [myPasses, shiftDateFilter, historyStatusFilter, historySearchQuery]);

  // Generate PASS State
  const [passType, setPassType] = useState<'SESSION' | 'EXTRA_PRINT'>('SESSION');
  const [passAmount, setPassAmount] = useState('35000');
  const [extraPrints, setExtraPrints] = useState(1);
  const [passNote, setPassNote] = useState('');
  const [passValidityMinutes, setPassValidityMinutes] = useState<60 | 360 | 1440>(1440);
  const [cashReceived, setCashReceived] = useState('');
  const [isGeneratingPass, setIsGeneratingPass] = useState(false);
  const [generatedPassResult, setGeneratedPassResult] = useState<any | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedPassId, setCopiedPassId] = useState<string | null>(null);
  const [copiedSessionId, setCopiedSessionId] = useState<string | null>(null);

  // Revoke PASS Modal
  const [passToRevoke, setPassToRevoke] = useState<AccessCodeItem | null>(null);
  const [revokeReason, setRevokeReason] = useState('');
  const [isRevokingPass, setIsRevokingPass] = useState(false);

  // Recent Sessions Search & Resend Email Modal
  const [sessionSearchQuery, setSessionSearchQuery] = useState('');
  const [sessionToEmail, setSessionToEmail] = useState<RecentSessionItem | null>(null);
  const [resendEmailInput, setResendEmailInput] = useState('');
  const [isSendingEmail, setIsSendingEmail] = useState(false);

  const filteredRecentSessions = useMemo(() => {
    const q = sessionSearchQuery.toLowerCase().trim();
    if (!q) return recentSessions;
    return recentSessions.filter(
      (s) =>
        s.sessionCode?.toLowerCase().includes(q) ||
        s.orderId?.toLowerCase().includes(q) ||
        s.customerName?.toLowerCase().includes(q) ||
        s.customerEmail?.toLowerCase().includes(q) ||
        s.packageName?.toLowerCase().includes(q) ||
        s.id.toLowerCase().includes(q)
    );
  }, [recentSessions, sessionSearchQuery]);

  const numericPassAmount = useMemo(() => {
    const parsed = parseInt(passAmount, 10);
    return Number.isNaN(parsed) ? 0 : Math.max(0, parsed);
  }, [passAmount]);

  const cashChange = useMemo(() => {
    if (!cashReceived.trim()) return null;
    const received = parseInt(cashReceived, 10);
    if (Number.isNaN(received) || received < 0) return null;
    return received - numericPassAmount;
  }, [cashReceived, numericPassAmount]);

  // Auto-Print Preference
  const [autoPrintOnGenerate, setAutoPrintOnGenerate] = useState<boolean>(() => {
    return localStorage.getItem('minja_operator_autoprint') === 'true';
  });

  const toggleAutoPrint = (val: boolean) => {
    setAutoPrintOnGenerate(val);
    localStorage.setItem('minja_operator_autoprint', String(val));
  };

  // Helper: Buka WhatsApp langsung tanpa API (100% Client-side Direct URL)
  const sharePassToCustomer = (passItem: AccessCodeItem) => {
    const storeName =
      kioskStatus?.partnerReceiptHeader ||
      kioskStatus?.receiptHeader ||
      operatorInfo?.partnerName ||
      'MinjaPhotobooth';
    const passBoothCode = passItem.kioskCode || kioskStatus?.code || 'BOOTH';
    const passBoothTitle = passItem.kioskName || kioskStatus?.name || 'Kiosk';
    const boothName = `[${passBoothCode}] ${passBoothTitle}`;
    const serviceName =
      passItem.type === 'EXTRA_PRINT'
        ? `Tambah Cetak (${passItem.extraPrints || 1} Lembar)`
        : passItem.packageName || 'Sesi Foto Lengkap';

    const text =
      `Halo Kak! Terima kasih sudah bertransaksi di ${storeName}.\n\n` +
      `📸 *KODE AKSES TIKET FOTO:* *${passItem.code}*\n` +
      `🎫 Layanan: ${serviceName}\n` +
      `💰 Nominal: ${formatRupiah(passItem.amount)}\n` +
      `📍 Booth: ${boothName}\n\n` +
      `*Cara Penggunaan:*\n` +
      `1. Sentuh layar booth foto untuk mulai\n` +
      `2. Pilih paket dan tekan "Punya Kode Akses / Tiket Tunai"\n` +
      `3. Masukkan kode: *${passItem.code}*\n` +
      `4. Selamat menikmati sesi foto! ✨`;

    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
  };

  // Thermal Receipt Modal
  const [receiptPassData, setReceiptPassData] = useState<AccessCodeItem | null>(null);
  const receiptPrintRef = useRef<HTMLDivElement | null>(null);

  // Closing Shift Thermal Receipt Modal
  const [showClosingShiftModal, setShowClosingShiftModal] = useState(false);
  const closingShiftPrintRef = useRef<HTMLDivElement | null>(null);

  // Multi-Booth Switcher State (untuk operator dengan penugasan "Semua Booth")
  const [selectedKioskId, setSelectedKioskId] = useState<string>(() => {
    return sessionStorage.getItem('minja_operator_kiosk_id') || '';
  });
  const selectedKioskIdRef = useRef<string>(selectedKioskId);
  selectedKioskIdRef.current = selectedKioskId;

  // Manual Paper Adjustment Modal
  const [showPaperModal, setShowPaperModal] = useState(false);
  const [manualPaperInput, setManualPaperInput] = useState('400');
  const [isUpdatingPaper, setIsUpdatingPaper] = useState(false);

  // Emergency Reprint Modal
  const [selectedSessionForReprint, setSelectedSessionForReprint] = useState<RecentSessionItem | null>(null);
  const [reprintCopies, setReprintCopies] = useState(1);
  const [reprintReason, setReprintReason] = useState('Kertas macet / Paper Jam');
  const [isReprinting, setIsReprinting] = useState(false);

  // Active view tab: 'generator' | 'history' | 'reprint'
  const [activeTab, setActiveTab] = useState<'generator' | 'history' | 'reprint'>('generator');
  const activeTabRef = useRef<'generator' | 'history' | 'reprint'>('generator');
  activeTabRef.current = activeTab;
  const isFetchingOperatorRef = useRef(false);
  const operatorFetchSeqRef = useRef(0);
  const lastOperatorFetchAtRef = useRef(0);

  // Load Kiosk Status, Recent Sessions, Operator Passes & Shift Summary
  // Memakai sequence counter agar pergantian multi-booth & refresh pasca-mutasi TIDAK pernah ter-drop oleh background poll,
  // dan respons lama tidak menimpa state booth terbaru.
  const fetchAllOperatorData = useCallback(async (
    silent = false,
    overrideKioskId?: string,
    hasRetriedStaleKiosk = false,
    force = false
  ): Promise<void> => {
    if (!operatorToken) return;
    if (silent && !force && isFetchingOperatorRef.current) return;
    const reqSeq = ++operatorFetchSeqRef.current;
    isFetchingOperatorRef.current = true;
    lastOperatorFetchAtRef.current = Date.now();
    if (!silent) setIsLoading(true);
    const activeKioskId =
      overrideKioskId !== undefined
        ? overrideKioskId || undefined
        : selectedKioskIdRef.current || undefined;
    const currentTab = activeTabRef.current;
    const fetchAll = !silent || force;
    let didDelegateRetry = false;
    try {
      const [kioskRes, sessionsRes, passesRes, shiftRes] = await Promise.all([
        cloudApi.getOperatorKioskStatus(operatorToken, activeKioskId),
        fetchAll || currentTab === 'reprint'
          ? cloudApi.getOperatorRecentSessions(operatorToken, 20, activeKioskId)
          : Promise.resolve(null),
        fetchAll || currentTab === 'history' || currentTab === 'generator'
          ? cloudApi.getOperatorPasses(operatorToken)
          : Promise.resolve(null),
        fetchAll || currentTab === 'generator' || currentTab === 'history'
          ? cloudApi.getOperatorShiftSummary(operatorToken)
          : Promise.resolve(null),
      ]);

      // Abaikan hasil request yang sudah kedaluwarsa (tertimpa switch booth / refresh yang lebih baru)
      if (reqSeq !== operatorFetchSeqRef.current) return;

      if (kioskRes.success && kioskRes.data) {
        const kioskObj = kioskRes.data.kiosk || kioskRes.data;
        setKioskStatus(kioskObj);
        if (kioskObj.canSwitchBooth && kioskObj.kioskId && !activeKioskId) {
          selectedKioskIdRef.current = kioskObj.kioskId;
          setSelectedKioskId(kioskObj.kioskId);
          sessionStorage.setItem('minja_operator_kiosk_id', kioskObj.kioskId);
        }
        if (!hasInitializedReceiptWidthRef.current) {
          setReceiptWidth(kioskObj.receiptPaperWidth === 80 ? '80mm' : '58mm');
          hasInitializedReceiptWidthRef.current = true;
        }
      } else if (!kioskRes.success) {
        // Auto-recovery bila kioskId tersimpan di sessionStorage sudah dihapus atau dipindahkan ke mitra lain
        const errCode = kioskRes.error?.code;
        const errMsg = kioskRes.error?.message || '';
        const isStaleKioskError =
          Boolean(activeKioskId) &&
          !hasRetriedStaleKiosk &&
          (errCode === 'FORBIDDEN' ||
            errCode === 'NOT_FOUND' ||
            /bukan milik|tidak ditemukan|belum ditugaskan/i.test(errMsg));

        if (isStaleKioskError) {
          sessionStorage.removeItem('minja_operator_kiosk_id');
          selectedKioskIdRef.current = '';
          setSelectedKioskId('');
          didDelegateRetry = true;
          isFetchingOperatorRef.current = false;
          await fetchAllOperatorData(silent, '', true, true);
          return;
        }

        if (!silent) {
          setStatusMessage({
            type: 'error',
            text: errMsg || 'Gagal memuat status booth.',
          });
        }
      }
      if (sessionsRes && sessionsRes.success && sessionsRes.data) {
        setRecentSessions(sessionsRes.data);
      }
      if (passesRes && passesRes.success && passesRes.data) {
        setMyPasses(passesRes.data);
      }
      if (shiftRes && shiftRes.success && shiftRes.data) {
        setShiftSummary(shiftRes.data);
      }
    } catch (err: any) {
      if (reqSeq === operatorFetchSeqRef.current && !silent) {
        setStatusMessage({
          type: 'error',
          text: err?.message || 'Koneksi ke server terganggu. Coba segarkan kembali.',
        });
      }
    } finally {
      if (!didDelegateRetry && reqSeq === operatorFetchSeqRef.current) {
        isFetchingOperatorRef.current = false;
        if (!silent) setIsLoading(false);
      }
    }
  }, [operatorToken]);

  useEffect(() => {
    operatorTokenRef.current = operatorToken;
  }, [operatorToken]);

  useEffect(() => {
    kioskStatusRef.current = kioskStatus;
  }, [kioskStatus]);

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
    [showTransientStatusMessage]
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
    [showTransientStatusMessage]
  );

  const { wsStatus, liveBoothsById } = usePortalRealtime({
    token: operatorToken,
    enabled: Boolean(operatorToken),
    onCommandAck: handleCommandAck,
    onSessionEvent: handleSessionEvent,
  });

  useEffect(() => {
    if (operatorToken) {
      fetchAllOperatorData(false);
      const interval = setInterval(() => {
        if (typeof document !== 'undefined' && document.hidden) return;
        fetchAllOperatorData(true);
      }, 45000);

      const handleVisibilityChange = () => {
        if (typeof document !== 'undefined' && !document.hidden) {
          if (Date.now() - lastOperatorFetchAtRef.current >= 15000) {
            fetchAllOperatorData(true);
          }
        }
      };
      document.addEventListener('visibilitychange', handleVisibilityChange);

      return () => {
        clearInterval(interval);
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      };
    }
  }, [operatorToken, fetchAllOperatorData]);

  // Segarkan data relevan secara instan saat kasir berpindah tab (terutama tab Reprint / Riwayat PASS)
  const hasMountedTabRef = useRef(false);
  useEffect(() => {
    if (!operatorToken) {
      hasMountedTabRef.current = false;
      return;
    }
    if (!hasMountedTabRef.current) {
      hasMountedTabRef.current = true;
      return;
    }
    if (activeTab === 'reprint' || activeTab === 'history') {
      void fetchAllOperatorData(true);
    }
  }, [activeTab, operatorToken, fetchAllOperatorData]);

  // Pintasan keyboard Escape untuk menutup modal kasir yang sedang terbuka secara aman
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (showPaperModal && !isUpdatingPaper) {
        setShowPaperModal(false);
      } else if (selectedSessionForReprint && !isReprinting) {
        setSelectedSessionForReprint(null);
      } else if (passToRevoke && !isRevokingPass) {
        setPassToRevoke(null);
        setRevokeReason('');
      } else if (sessionToEmail && !isSendingEmail) {
        setSessionToEmail(null);
        setResendEmailInput('');
      } else if (receiptPassData) {
        setReceiptPassData(null);
      } else if (showClosingShiftModal) {
        setShowClosingShiftModal(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    showPaperModal,
    isUpdatingPaper,
    selectedSessionForReprint,
    isReprinting,
    passToRevoke,
    isRevokingPass,
    sessionToEmail,
    isSendingEmail,
    receiptPassData,
    showClosingShiftModal,
  ]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoggingIn(true);
    setLoginError(null);

    try {
      const res = await cloudApi.operatorLogin(username.trim(), pin.trim());
      if (res.success) {
        const { token, operator } = res.data;
        setOperatorToken(token);
        setOperatorInfo(operator);
        localStorage.setItem('minja_operator_token', token);
        localStorage.setItem('minja_operator_info', JSON.stringify(operator));
      } else {
        setLoginError(res.error.message || 'Username atau PIN salah.');
      }
    } catch (err: any) {
      setLoginError(err?.message || 'Gagal menghubungi server.');
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleLogout = () => {
    clearOperatorSessionState();
  };

  const handleSwitchBooth = (nextKioskId: string) => {
    selectedKioskIdRef.current = nextKioskId;
    setSelectedKioskId(nextKioskId);
    sessionStorage.setItem('minja_operator_kiosk_id', nextKioskId);
    void fetchAllOperatorData(false, nextKioskId, false, true);
  };

  const handleExtraPrintsChange = (prints: number) => {
    const clamped = Math.max(1, Math.min(10, prints));
    setExtraPrints(clamped);
    const calculatedPrice = clamped * 15000;
    setPassAmount(String(calculatedPrice));
    setCashReceived('');
  };

  const handleGeneratePass = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!operatorToken) return;
    if (kioskStatus?.isLocked) {
      const proceed = window.confirm(
        `Booth sedang DIKUNCI (${kioskStatus.lockReason || 'Maintenance'}). Pelanggan mungkin tidak bisa langsung foto. Tetap terbitkan kode PASS?`
      );
      if (!proceed) return;
    }

    const parsedRaw = passAmount.trim() === '' ? NaN : parseInt(passAmount, 10);
    if (!Number.isNaN(parsedRaw) && parsedRaw < 0) {
      setStatusMessage({ type: 'error', text: 'Nominal tunai tidak boleh bernilai negatif.' });
      return;
    }
    if (!Number.isNaN(parsedRaw) && parsedRaw > 10_000_000) {
      setStatusMessage({ type: 'error', text: 'Nominal tunai maksimal Rp 10.000.000 per tiket.' });
      return;
    }
    const finalAmount = Number.isNaN(parsedRaw)
      ? passType === 'SESSION'
        ? 35000
        : extraPrints * 15000
      : Math.max(0, parsedRaw);

    if (finalAmount === 0 && passNote.trim().length < 5) {
      setStatusMessage({
        type: 'error',
        text: 'Tiket gratis / komplimen (Rp 0) wajib menyertakan alasan di kolom catatan (minimal 5 karakter).',
      });
      return;
    }

    setIsGeneratingPass(true);
    try {
      const res = await cloudApi.operatorGeneratePass(operatorToken, {
        amount: finalAmount,
        type: passType,
        extraPrints: passType === 'EXTRA_PRINT' ? extraPrints : 0,
        customerNote: passNote.trim() || undefined,
        expiresInMinutes: passValidityMinutes,
        kioskId: kioskStatus?.canSwitchBooth && selectedKioskId ? selectedKioskId : undefined,
      });

      if (res.success) {
        setGeneratedPassResult(res.data);
        setPassNote('');
        setCashReceived('');
        setStatusMessage({
          type: 'success',
          text: `Kode akses tunai ${res.data.code} berhasil digenerate!`,
        });
        void fetchAllOperatorData(true, undefined, false, true);
        if (autoPrintOnGenerate) {
          pendingAutoPrintRef.current = true;
          setReceiptPassData(res.data);
        }
      } else {
        setStatusMessage({
          type: 'error',
          text: res.error.message || 'Gagal membuat kode akses.',
        });
      }
    } catch (err: any) {
      setStatusMessage({
        type: 'error',
        text: err?.message || 'Terjadi kesalahan sistem.',
      });
    } finally {
      setIsGeneratingPass(false);
    }
  };

  const handleCopyPass = async (code: string) => {
    const ok = await copyToClipboard(code);
    if (ok) {
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2500);
    }
  };

  const handleCopyRowPass = async (item: AccessCodeItem) => {
    const ok = await copyToClipboard(item.code);
    if (ok) {
      setCopiedPassId(item.id);
      setTimeout(() => setCopiedPassId((prev) => (prev === item.id ? null : prev)), 2000);
    }
  };

  const handleCopyGalleryLink = async (session: RecentSessionItem) => {
    if (!session.galleryUrl) return;
    const ok = await copyToClipboard(session.galleryUrl);
    if (ok) {
      setCopiedSessionId(session.id);
      setStatusMessage({
        type: 'success',
        text: `Link galeri 48 jam sesi ${session.sessionCode} berhasil disalin!`,
      });
      setTimeout(() => setCopiedSessionId((prev) => (prev === session.id ? null : prev)), 2500);
    }
  };

  const handleConfirmRevokePass = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passToRevoke || !operatorToken) return;
    const cleanReason = revokeReason.trim();
    if (cleanReason.length < 3) {
      setStatusMessage({ type: 'error', text: 'Masukkan alasan pembatalan minimal 3 karakter.' });
      return;
    }
    setIsRevokingPass(true);
    try {
      const res = await cloudApi.operatorRevokePass(operatorToken, passToRevoke.id, cleanReason);
      if (res.success) {
        setStatusMessage({
          type: 'success',
          text: `Kode PASS ${passToRevoke.code} berhasil dibatalkan dan dikeluarkan dari hitungan kas shift.`,
        });
        setPassToRevoke(null);
        setRevokeReason('');
        fetchAllOperatorData(true);
      } else {
        setStatusMessage({
          type: 'error',
          text: res.error.message || 'Gagal membatalkan kode PASS.',
        });
      }
    } catch (err: any) {
      setStatusMessage({
        type: 'error',
        text: err?.message || 'Gagal membatalkan kode PASS.',
      });
    } finally {
      setIsRevokingPass(false);
    }
  };

  const handleConfirmResendEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sessionToEmail || !operatorToken) return;
    const cleanEmail = resendEmailInput.trim();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setStatusMessage({ type: 'error', text: 'Masukkan alamat email pelanggan yang valid.' });
      return;
    }
    setIsSendingEmail(true);
    try {
      const res = await cloudApi.operatorResendSessionEmail(operatorToken, sessionToEmail.id, cleanEmail);
      if (res.success) {
        setStatusMessage({
          type: 'success',
          text: res.data.message || `Link galeri 48 jam berhasil dikirim ke ${cleanEmail}`,
        });
        setSessionToEmail(null);
        setResendEmailInput('');
      } else {
        setStatusMessage({
          type: 'error',
          text: res.error.message || 'Gagal mengirim ulang email galeri.',
        });
      }
    } catch (err: any) {
      setStatusMessage({
        type: 'error',
        text: err?.message || 'Gagal mengirim ulang email galeri.',
      });
    } finally {
      setIsSendingEmail(false);
    }
  };

  const handleUpdatePaper = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!operatorToken) return;
    const rawCount = parseInt(manualPaperInput, 10);
    if (Number.isNaN(rawCount) || rawCount < 0 || rawCount > 2000) {
      setStatusMessage({
        type: 'error',
        text: 'Jumlah sisa kertas harus antara 0 hingga 2000 lembar.',
      });
      return;
    }
    const count = Math.max(0, Math.min(2000, rawCount));
    setIsUpdatingPaper(true);
    try {
      const res = await cloudApi.updateOperatorPaper(
        operatorToken,
        count,
        kioskStatus?.canSwitchBooth && selectedKioskId ? selectedKioskId : undefined
      );
      if (res.success) {
        setStatusMessage({
          type: 'success',
          text: `Jumlah sisa kertas berhasil diperbarui menjadi ${count} lembar!`,
        });
        setShowPaperModal(false);
        fetchAllOperatorData(true);
      } else {
        setStatusMessage({
          type: 'error',
          text: res.error.message || 'Gagal memperbarui data kertas.',
        });
      }
    } catch (err: any) {
      setStatusMessage({
        type: 'error',
        text: err?.message || 'Gagal memperbarui data kertas.',
      });
    } finally {
      setIsUpdatingPaper(false);
    }
  };

  const handleExecuteReprint = async () => {
    if (!selectedSessionForReprint || !operatorToken) return;
    if (kioskStatus?.isLocked) {
      const proceed = window.confirm(
        `Booth sedang DIKUNCI (${kioskStatus.lockReason || 'Maintenance'}). Tetap kirim perintah cetak ulang ke antrean booth?`
      );
      if (!proceed) return;
    }
    setIsReprinting(true);
    try {
      const res = await cloudApi.operatorReprintSession(
        operatorToken,
        selectedSessionForReprint.id,
        reprintCopies,
        reprintReason
      );

      if (res.success) {
        const deliveredRealtime = res.data?.deliveredRealtime;
        if (deliveredRealtime === true) {
          showTransientStatusMessage({
            type: 'success',
            text: `Perintah cetak ulang langsung dikirim ke booth — menunggu konfirmasi printer... (${selectedSessionForReprint.customerName || selectedSessionForReprint.sessionCode || 'Sesi'}, ${reprintCopies} lbr)`,
          });
        } else if (deliveredRealtime === false) {
          showTransientStatusMessage({
            type: 'info',
            text: `Booth sedang offline — perintah cetak masuk antrean RAM 15 menit (${selectedSessionForReprint.customerName || selectedSessionForReprint.sessionCode || 'Sesi'}, ${reprintCopies} lbr).`,
          });
        } else {
          setStatusMessage({
            type: 'success',
            text: `Perintah cetak ulang untuk ${selectedSessionForReprint.customerName || selectedSessionForReprint.sessionCode || 'Sesi'} (${reprintCopies} lembar) berhasil dikirim ke printer booth!`,
          });
        }
        setSelectedSessionForReprint(null);
        fetchAllOperatorData(true);
      } else {
        setStatusMessage({
          type: 'error',
          text: res.error.message || 'Gagal memicu cetak ulang.',
        });
      }
    } catch (err: any) {
      setStatusMessage({
        type: 'error',
        text: err?.message || 'Gagal memicu cetak ulang.',
      });
    } finally {
      setIsReprinting(false);
    }
  };

  const handlePrintReceipt = (passItem: AccessCodeItem) => {
    pendingAutoPrintRef.current = false;
    setReceiptPassData(passItem);
  };

  const triggerBrowserPrint = useCallback(async () => {
    const widthMm = receiptWidth === '80mm' ? 80 : 58;
    const res = await printThermalReceiptElement(
      receiptPrintRef.current,
      widthMm,
      `Struk-${receiptPassData?.code || 'PASS'}`
    );
    if (!res.ok && res.error) {
      setStatusMessage({ type: 'error', text: res.error });
    }
  }, [receiptWidth, receiptPassData?.code]);

  const triggerClosingShiftPrint = useCallback(async () => {
    const widthMm = receiptWidth === '80mm' ? 80 : 58;
    const todayKey = getWibDateKey(new Date()) || 'HARI-INI';
    const res = await printThermalReceiptElement(
      closingShiftPrintRef.current,
      widthMm,
      `Tutup-Shift-${operatorInfo?.username || 'Kasir'}-${todayKey}`
    );
    if (!res.ok && res.error) {
      setStatusMessage({ type: 'error', text: res.error });
    }
  }, [receiptWidth, operatorInfo?.username]);

  useEffect(() => {
    if (!receiptPassData || !pendingAutoPrintRef.current) return;
    const timer = window.setTimeout(() => {
      if (pendingAutoPrintRef.current && receiptPrintRef.current) {
        pendingAutoPrintRef.current = false;
        void triggerBrowserPrint();
      }
    }, 150);
    return () => window.clearTimeout(timer);
  }, [receiptPassData, triggerBrowserPrint]);

  const formatRupiah = (val: number) => {
    return new Intl.NumberFormat('id-ID', {
      style: 'currency',
      currency: 'IDR',
      maximumFractionDigits: 0,
    }).format(val || 0);
  };

  // Login Screen if not authenticated
  if (!operatorToken) {
    return (
      <div className="w-full min-h-[100dvh] bg-[#070A10] text-slate-100 flex flex-col items-center justify-center p-6 font-sans relative overflow-hidden">
        {/* Glow ambient background */}
        <div className="absolute w-[600px] h-[600px] bg-amber-500/10 rounded-full blur-[140px] pointer-events-none" />
        <div className="absolute -bottom-32 -right-32 w-[500px] h-[500px] bg-sky-500/10 rounded-full blur-[140px] pointer-events-none" />

        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 15 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          className="relative z-10 w-full max-w-sm p-8 rounded-3xl bg-white/[0.04] border border-white/10 backdrop-blur-2xl shadow-2xl"
        >
          <div className="flex flex-col items-center text-center mb-6">
            <div className="w-16 h-16 rounded-2xl bg-gradient-to-tr from-amber-500 to-amber-300 flex items-center justify-center text-slate-950 font-black mb-3 shadow-glow-primary">
              <Receipt className="w-8 h-8" />
            </div>
            <h1 className="text-2xl font-black text-white tracking-tight">Portal Operator Booth</h1>
            <p className="text-xs text-slate-400 mt-1">
              Kasir Tunai • Cetak Struk • Cetak Ulang Darurat
            </p>
          </div>

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Username Kasir
              </label>
              <input
                type="text"
                required
                autoFocus
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Masukkan Username Kasir"
                className="w-full px-4 py-3 rounded-xl bg-white/[0.06] border border-white/15 text-white font-mono text-sm placeholder:text-slate-600 focus:outline-none focus:border-amber-400 transition"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                PIN Kasir (4–12 Karakter)
              </label>
              <div className="relative">
                <input
                  type={showPin ? 'text' : 'password'}
                  inputMode="numeric"
                  required
                  minLength={4}
                  maxLength={12}
                  value={pin}
                  onChange={(e) => setPin(e.target.value)}
                  placeholder="••••••"
                  className="w-full pl-4 pr-11 py-3 rounded-xl bg-white/[0.06] border border-white/15 text-white font-mono text-sm placeholder:text-slate-600 focus:outline-none focus:border-amber-400 transition"
                />
                <button
                  type="button"
                  onClick={() => setShowPin((prev) => !prev)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white transition"
                  title={showPin ? 'Sembunyikan PIN' : 'Tampilkan PIN'}
                >
                  {showPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {loginError && (
              <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-300 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{loginError}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={isLoggingIn}
              className="w-full py-3.5 rounded-xl bg-gradient-to-r from-amber-500 to-amber-400 text-slate-950 font-bold text-sm shadow-lg shadow-amber-500/20 hover:brightness-110 active:scale-[0.98] transition flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {isLoggingIn ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Memverifikasi...</span>
                </>
              ) : (
                <span>Masuk Sekarang</span>
              )}
            </button>
          </form>

          <p className="text-[11px] text-slate-500 text-center mt-6">
            Akun kasir dibuat dan dikelola oleh Mitra Pengelola Booth. Seluruh aktivitas tercatat dan dilindungi sesuai kebijakan keamanan serta hukum yang berlaku.
          </p>
        </motion.div>
      </div>
    );
  }

  const activeKioskIdForLive = kioskStatus?.kioskId || selectedKioskId || '';
  const liveBooth = activeKioskIdForLive ? liveBoothsById[activeKioskIdForLive] : undefined;
  const paperRemaining = Math.max(
    0,
    liveBooth && liveBooth.online && typeof liveBooth.paperRemaining === 'number'
      ? liveBooth.paperRemaining
      : kioskStatus?.paperRemaining ?? 400
  );
  const paperRollCapacity =
    kioskStatus?.paperRollCapacity && kioskStatus.paperRollCapacity > 0
      ? kioskStatus.paperRollCapacity
      : 400;
  const paperPct = Math.min(100, Math.max(0, Math.round((paperRemaining / paperRollCapacity) * 100)));
  const isLowPaper = paperRemaining <= 50;
  const isBoothOnline = liveBooth
    ? Boolean(liveBooth.online)
    : Boolean(kioskStatus && kioskStatus.status !== 'OFFLINE');
  const effectivePrinterStatus =
    liveBooth && liveBooth.online && liveBooth.printerStatus
      ? liveBooth.printerStatus
      : kioskStatus?.printerStatus;
  const effectiveCameraStatus =
    liveBooth && liveBooth.online && liveBooth.cameraStatus
      ? liveBooth.cameraStatus
      : kioskStatus?.cameraStatus;
  const screenMeta = formatKioskScreenLabel(
    liveBooth ? liveBooth.screen : isBoothOnline ? 'WELCOME' : 'OFFLINE'
  );
  const wsBadgeMeta =
    wsStatus === 'connected'
      ? {
          label: 'LIVE · WS',
          wrapper: 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300',
          dot: 'bg-emerald-400 animate-ping',
        }
      : wsStatus === 'connecting'
      ? {
          label: 'Menyambung...',
          wrapper: 'bg-amber-500/10 border-amber-500/30 text-amber-300',
          dot: 'bg-amber-400 animate-pulse',
        }
      : {
          label: 'Offline',
          wrapper: 'bg-slate-800 border-slate-700 text-slate-400',
          dot: 'bg-slate-500',
        };
  const sessionCashToday =
    shiftSummary?.sessionCashAmount ??
    validTodayPasses
      .filter((p) => p.type !== 'EXTRA_PRINT')
      .reduce((sum, p) => sum + (p.amount || 0), 0);
  const extraPrintCashToday =
    shiftSummary?.extraPrintCashAmount ??
    validTodayPasses
      .filter((p) => p.type === 'EXTRA_PRINT')
      .reduce((sum, p) => sum + (p.amount || 0), 0);
  const shiftCashTotal = shiftSummary?.totalCashAmount ?? validTodayPasses.reduce((sum, p) => sum + (p.amount || 0), 0);
  const shiftTotalPasses = shiftSummary?.totalPasses ?? validTodayPasses.length;
  const shiftUsedPasses = shiftSummary?.usedPasses ?? validTodayPasses.filter((p) => getEffectivePassStatus(p) === 'USED').length;
  const shiftActivePasses = shiftSummary?.activePasses ?? validTodayPasses.filter((p) => getEffectivePassStatus(p) === 'ACTIVE').length;
  const shiftExpiredPasses = shiftSummary?.expiredPasses ?? validTodayPasses.filter((p) => getEffectivePassStatus(p) === 'EXPIRED').length;
  const shiftRevokedPasses = shiftSummary?.revokedPasses ?? myPasses.filter((p) => getWibDateKey(p.createdAt) === getWibDateKey(new Date()) && p.status === 'REVOKED').length;
  const shiftRevokedAmount = shiftSummary?.revokedAmount ?? myPasses.filter((p) => getWibDateKey(p.createdAt) === getWibDateKey(new Date()) && p.status === 'REVOKED').reduce((sum, p) => sum + (p.amount || 0), 0);
  const shiftExtraPrintsCount = shiftSummary?.extraPrintsCount ?? validTodayPasses.filter((p) => p.type === 'EXTRA_PRINT').reduce((sum, p) => sum + (p.extraPrints || 1), 0);

  return (
    <div className="w-full h-[100dvh] bg-[#070A10] text-slate-100 flex flex-col font-sans overflow-hidden relative">
      {/* Glow Ambients */}
      <div className="absolute top-0 right-1/4 w-[500px] h-[500px] bg-amber-500/5 rounded-full blur-[140px] pointer-events-none" />
      <div className="absolute bottom-0 left-1/4 w-[500px] h-[500px] bg-sky-500/5 rounded-full blur-[140px] pointer-events-none" />

      {/* Top Header Bar */}
      <header className="min-h-16 py-2 px-4 md:px-6 bg-[#0E131F]/90 backdrop-blur-md border-b border-white/10 flex flex-wrap items-center justify-between gap-2 z-30 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-amber-500 to-amber-300 flex items-center justify-center text-slate-950 font-black shadow-glow-primary shrink-0">
            <Receipt className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center flex-wrap gap-2">
              <h1 className="text-sm md:text-base font-bold text-white tracking-wide truncate">
                Kasir: <span className="text-amber-400">{operatorInfo?.name || 'Petugas'}</span>
              </h1>
              {kioskStatus && (
                kioskStatus.canSwitchBooth && Array.isArray(kioskStatus.availableKiosks) && kioskStatus.availableKiosks.length > 1 ? (
                  <div className="flex items-center gap-1 bg-amber-500/15 border border-amber-500/30 rounded-lg px-2 py-0.5">
                    <Building2 className="w-3 h-3 text-amber-300 shrink-0" />
                    <select
                      value={selectedKioskId || kioskStatus.kioskId}
                      onChange={(e) => handleSwitchBooth(e.target.value)}
                      className="bg-transparent text-[11px] font-mono font-bold text-amber-200 focus:outline-none cursor-pointer"
                      title="Pindah Booth Aktif"
                    >
                      {kioskStatus.availableKiosks.map((bk: any) => {
                        const bkLive = liveBoothsById[bk.id];
                        const bkOnline = bkLive ? Boolean(bkLive.online) : bk.status !== 'OFFLINE';
                        return (
                          <option key={bk.id} value={bk.id} className="bg-[#0E131F] text-white">
                            [{bk.code}] {bk.name} ({bkOnline ? 'Online' : 'Offline'})
                          </option>
                        );
                      })}
                    </select>
                  </div>
                ) : (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30">
                    [{kioskStatus.code}] {kioskStatus.name}
                  </span>
                )
              )}
            </div>

            {/* Live Telemetry Sub-line */}
            {kioskStatus && (
              <div className="flex items-center flex-wrap gap-2 mt-0.5 text-[10px]">
                <span
                  className={`inline-flex items-center gap-1 font-bold ${isBoothOnline ? 'text-emerald-400' : 'text-rose-400'}`}
                  title={`Heartbeat terakhir: ${formatRelativeHeartbeat(liveBooth?.lastSeenAt || kioskStatus.lastHeartbeat)}`}
                >
                  {liveBooth?.online ? (
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  ) : isBoothOnline ? (
                    <Wifi className="w-3 h-3" />
                  ) : (
                    <WifiOff className="w-3 h-3" />
                  )}
                  <span>{liveBooth?.online ? 'LIVE · WS' : isBoothOnline ? 'ONLINE' : 'OFFLINE'}</span>
                  <span className="text-slate-500 font-normal hidden sm:inline">
                    • {liveBooth?.online ? 'Realtime' : formatRelativeHeartbeat(kioskStatus.lastHeartbeat)}
                  </span>
                </span>
                <span
                  className={`px-1.5 py-0.5 rounded-full font-semibold border ${
                    screenMeta.tone === 'active'
                      ? 'bg-cyan-500/10 text-cyan-300 border-cyan-500/30'
                      : screenMeta.tone === 'idle'
                      ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/20'
                      : 'bg-slate-800/80 text-slate-400 border-slate-700'
                  }`}
                >
                  {screenMeta.label}
                </span>
                {effectivePrinterStatus && (
                  <span className="hidden lg:inline-flex items-center gap-1 text-slate-400">
                    <Printer className="w-3 h-3 text-sky-400" />
                    <span>{effectivePrinterStatus}</span>
                  </span>
                )}
                {effectiveCameraStatus && (
                  <span className="hidden lg:inline-flex items-center gap-1 text-slate-400">
                    <Camera className="w-3 h-3 text-purple-400" />
                    <span>{effectiveCameraStatus}</span>
                  </span>
                )}
                {liveBooth?.errorSummary && liveBooth.errorSummary.trim() && (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-200 max-w-[220px] truncate" title={liveBooth.errorSummary}>
                    <AlertCircle className="w-2.5 h-2.5 text-amber-400 shrink-0" />
                    <span className="truncate">{liveBooth.errorSummary}</span>
                  </span>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 md:gap-2.5">
          {/* Compact Realtime WS Status Pill */}
          <div
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-[10px] font-bold tracking-wide shrink-0 ${wsBadgeMeta.wrapper}`}
            title="Status koneksi WebSocket realtime VPS"
          >
            <span className={`inline-flex h-1.5 w-1.5 rounded-full ${wsBadgeMeta.dot}`} />
            <span className="hidden sm:inline">{wsBadgeMeta.label}</span>
            <span className="sm:hidden">{wsStatus === 'connected' ? 'LIVE' : wsStatus === 'connecting' ? '...' : 'OFF'}</span>
          </div>
          {/* Paper Remaining Indicator with Quick Adjust */}
          {kioskStatus?.paperTrackingEnabled ? (
            <button
              onClick={() => {
                setManualPaperInput(String(paperRemaining));
                setShowPaperModal(true);
              }}
              className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-xs transition"
              title="Klik untuk update jumlah fisik sisa kertas"
            >
              <Printer className="w-3.5 h-3.5 text-sky-400" />
              <span className="text-slate-400 hidden sm:inline">Kertas:</span>
              <span className={`font-mono font-bold ${isLowPaper ? 'text-rose-400 animate-pulse' : 'text-emerald-400'}`}>
                {paperRemaining} lbr ({paperPct}%)
              </span>
            </button>
          ) : (
            <div
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.03] border border-white/5 text-xs text-slate-400"
              title="Pelacakan sisa kertas dinonaktifkan oleh Mitra"
            >
              <Printer className="w-3.5 h-3.5 text-slate-500" />
              <span className="hidden sm:inline text-slate-500">Kertas:</span>
              <span className="font-medium text-slate-400">Bebas Cetak</span>
            </div>
          )}

          <button
            onClick={() => setShowClosingShiftModal(true)}
            className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 text-xs font-bold transition"
            title="Cetak Struk Laporan Tutup Shift (58/80mm)"
          >
            <ClipboardCheck className="w-3.5 h-3.5" />
            <span>Tutup Shift</span>
          </button>

          <button
            onClick={() => fetchAllOperatorData(false)}
            disabled={isLoading}
            className="p-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] text-slate-300 border border-white/10 transition"
            title="Refresh Data"
          >
            <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
          </button>

          <button
            onClick={handleLogout}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 text-xs font-semibold transition"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Keluar</span>
          </button>
        </div>
      </header>

      {/* Main Tab Navigation (Desktop / Tablet) */}
      <div className="hidden md:flex bg-[#0E131F]/60 backdrop-blur-md border-b border-white/10 px-4 md:px-6 py-2.5 items-center justify-between z-20 shrink-0">
        <div className="flex items-center gap-2">
          <button
            onClick={() => setActiveTab('generator')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 ${activeTab === 'generator'
              ? 'bg-amber-500 text-slate-950 shadow-md shadow-amber-500/25'
              : 'text-slate-400 hover:text-white hover:bg-white/[0.05]'
              }`}
          >
            <KeyRound className="w-3.5 h-3.5" />
            <span>Generate PASS</span>
          </button>

          <button
            onClick={() => setActiveTab('history')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 ${activeTab === 'history'
              ? 'bg-amber-500 text-slate-950 shadow-md shadow-amber-500/25'
              : 'text-slate-400 hover:text-white hover:bg-white/[0.05]'
              }`}
          >
            <Receipt className="w-3.5 h-3.5" />
            <span>Riwayat PASS ({myPasses.length})</span>
          </button>

          <button
            onClick={() => setActiveTab('reprint')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 ${activeTab === 'reprint'
              ? 'bg-amber-500 text-slate-950 shadow-md shadow-amber-500/25'
              : 'text-slate-400 hover:text-white hover:bg-white/[0.05]'
              }`}
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Sesi & Cetak Ulang ({recentSessions.length})</span>
          </button>
        </div>

        <div className="hidden md:flex items-center gap-2 text-[11px] text-slate-400">
          <span>Struk:</span>
          <span className="font-semibold text-slate-200 truncate max-w-[200px]">
            {kioskStatus?.partnerReceiptHeader || kioskStatus?.receiptHeader || operatorInfo?.receiptHeader || 'MINJA PHOTOBOOTH'}
          </span>
        </div>
      </div>

      {/* Main Content Area */}
      <main className="flex-1 overflow-y-auto p-4 md:p-6 pb-24 md:pb-6 custom-scrollbar max-w-5xl mx-auto w-full space-y-6">
        {/* Status Message */}
        {statusMessage && (
          <div
            className={`p-4 rounded-2xl text-xs font-semibold flex items-center justify-between shadow-lg ${statusMessage.type === 'success'
              ? 'bg-emerald-500/15 border border-emerald-500/30 text-emerald-300'
              : statusMessage.type === 'info'
              ? 'bg-cyan-500/15 border border-cyan-500/30 text-cyan-200'
              : 'bg-rose-500/15 border border-rose-500/30 text-rose-300'
              }`}
          >
            <div className="flex items-center gap-2.5">
              {statusMessage.type === 'success' ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
              ) : statusMessage.type === 'info' ? (
                <Activity className="w-5 h-5 text-cyan-400 shrink-0" />
              ) : (
                <AlertCircle className="w-5 h-5 text-rose-400 shrink-0" />
              )}
              <span>{statusMessage.text}</span>
            </div>
            <button onClick={() => setStatusMessage(null)} className="underline text-[11px] shrink-0 ml-3">
              Tutup
            </button>
          </div>
        )}

        {/* Concise Booth Hardware Error Summary Banner (No Raw Logs) */}
        {liveBooth?.errorSummary && liveBooth.errorSummary.trim() && (
          <div className="p-3.5 rounded-2xl bg-amber-500/15 border border-amber-500/30 text-amber-200 text-xs flex items-center gap-2.5 shadow-lg">
            <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
            <div>
              <span className="font-bold">Kendala Booth:</span>{' '}
              <span className="text-amber-100">{liveBooth.errorSummary}</span>
            </div>
          </div>
        )}

        {/* Warning Banners */}
        {kioskStatus?.isLocked && (
          <div className="p-4 rounded-2xl bg-amber-500/15 border border-amber-500/30 text-amber-200 text-xs flex items-center justify-between shadow-lg">
            <div className="flex items-center gap-2.5">
              <Lock className="w-5 h-5 text-amber-400 shrink-0" />
              <div>
                <span className="font-bold">BOOTH DIKUNCI OLEH MITRA / OWNER:</span>
                <span className="ml-1 text-slate-300">
                  {kioskStatus.lockReason || 'Sesi foto di booth dinonaktifkan sementara untuk maintenance.'}
                </span>
              </div>
            </div>
          </div>
        )}

        {Boolean(kioskStatus?.paperTrackingEnabled && paperRemaining <= 30) && (
          <div className="p-4 rounded-2xl bg-rose-500/15 border border-rose-500/30 text-rose-200 text-xs flex items-center justify-between shadow-lg">
            <div className="flex items-center gap-2.5">
              <AlertCircle className="w-5 h-5 text-rose-400 shrink-0" />
              <div>
                <span className="font-bold">PERINGATAN SISA KERTAS KRITIS:</span>
                <span className="ml-1 text-slate-300">
                  Sisa kertas {paperRemaining} lembar! Segera isi ulang roll kertas printer booth agar tidak terjadi kendala cetak.
                </span>
              </div>
            </div>
            <button
              onClick={() => {
                setManualPaperInput(String(paperRemaining));
                setShowPaperModal(true);
              }}
              className="px-3 py-1 rounded-xl bg-rose-500/30 hover:bg-rose-500/40 text-rose-200 font-bold transition text-[11px]"
            >
              Update Kertas
            </button>
          </div>
        )}

        {/* Shift Cash Summary Widget */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
          <div className="p-4 rounded-2xl bg-white/[0.04] border border-white/10 backdrop-blur-xl">
            <div className="flex items-center justify-between text-slate-400 text-[11px] mb-1">
              <span>Uang Tunai Shift Hari Ini</span>
              <Coins className="w-3.5 h-3.5 text-emerald-400" />
            </div>
            <div className="text-lg md:text-xl font-black font-mono text-emerald-400">
              {formatRupiah(shiftSummary?.totalCashAmount ?? validTodayPasses.reduce((sum, p) => sum + (p.amount || 0), 0))}
            </div>
            <span className="text-[10px] text-slate-500">Penerimaan fisik kasir</span>
          </div>

          <div className="p-4 rounded-2xl bg-white/[0.04] border border-white/10 backdrop-blur-xl">
            <div className="flex items-center justify-between text-slate-400 text-[11px] mb-1">
              <span>Total PASS Diterbitkan</span>
              <KeyRound className="w-3.5 h-3.5 text-amber-400" />
            </div>
            <div className="text-lg md:text-xl font-black font-mono text-amber-300">
              {shiftSummary?.totalPasses ?? validTodayPasses.length} <span className="text-xs font-normal text-slate-400">Tiket</span>
            </div>
            <span className="text-[10px] text-slate-500">
              {shiftSummary?.extraPrintsCount ??
                validTodayPasses
                  .filter((p) => p.type === 'EXTRA_PRINT')
                  .reduce((sum, p) => sum + (p.extraPrints || 1), 0)}{' '}
              cetak ekstra
            </span>
          </div>

          <div className="p-4 rounded-2xl bg-white/[0.04] border border-white/10 backdrop-blur-xl">
            <div className="flex items-center justify-between text-slate-400 text-[11px] mb-1">
              <span>Selesai Digunakan</span>
              <CheckCircle2 className="w-3.5 h-3.5 text-sky-400" />
            </div>
            <div className="text-lg md:text-xl font-black font-mono text-sky-300">
              {shiftSummary?.usedPasses ?? validTodayPasses.filter((p) => p.status === 'USED').length}{' '}
              <span className="text-xs font-normal text-slate-400">Sesi</span>
            </div>
            <span className="text-[10px] text-slate-500">Sudah foto di booth</span>
          </div>

          <div className="p-4 rounded-2xl bg-white/[0.04] border border-white/10 backdrop-blur-xl">
            <div className="flex items-center justify-between text-slate-400 text-[11px] mb-1">
              <span>Menunggu Digunakan</span>
              <Clock className="w-3.5 h-3.5 text-purple-400" />
            </div>
            <div className="text-lg md:text-xl font-black font-mono text-purple-300">
              {shiftActivePasses}{' '}
              <span className="text-xs font-normal text-slate-400">Aktif</span>
            </div>
            <span className="text-[10px] text-slate-500">Belum diinput ke booth</span>
          </div>
        </div>

        {/* TAB 1: GENERATE PASS TUNAI */}
        {activeTab === 'generator' && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {/* Form Column */}
            <div className="md:col-span-2 p-6 rounded-3xl bg-white/[0.04] border border-white/10 backdrop-blur-2xl shadow-xl space-y-5">
              <div>
                <div className="flex items-center gap-2.5 mb-1.5">
                  <div className="w-10 h-10 rounded-xl bg-amber-500/20 text-amber-300 flex items-center justify-center font-bold">
                    <KeyRound className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="text-base font-bold text-white">Generate Kode Sesi Tunai (PASS)</h2>
                    <p className="text-xs text-slate-400">Pilih tipe sesi tunai yang diinginkan pelanggan</p>
                  </div>
                </div>
              </div>

              {/* Segmented Control: [Sesi Foto Baru] vs [Tambah Lembar Cetak Ekstra] */}
              <div className="grid grid-cols-2 p-1 rounded-2xl bg-slate-950/60 border border-white/10">
                <button
                  type="button"
                  onClick={() => {
                    setPassType('SESSION');
                    if (!passAmount || passAmount === String(extraPrints * 15000)) {
                      setPassAmount('35000');
                    }
                  }}
                  className={`py-2.5 px-3 rounded-xl text-xs font-bold transition flex items-center justify-center gap-2 ${passType === 'SESSION'
                    ? 'bg-amber-500 text-slate-950 shadow-md shadow-amber-500/20'
                    : 'text-slate-400 hover:text-white'
                    }`}
                >
                  <Sparkles className="w-4 h-4" />
                  <span>Sesi Foto Baru</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setPassType('EXTRA_PRINT');
                    setPassAmount(String(extraPrints * 15000));
                  }}
                  className={`py-2.5 px-3 rounded-xl text-xs font-bold transition flex items-center justify-center gap-2 ${passType === 'EXTRA_PRINT'
                    ? 'bg-amber-500 text-slate-950 shadow-md shadow-amber-500/20'
                    : 'text-slate-400 hover:text-white'
                    }`}
                >
                  <Printer className="w-4 h-4" />
                  <span>Tambah Lembar Cetak</span>
                </button>
              </div>

              <form onSubmit={handleGeneratePass} className="space-y-4">
                {/* Tipe: Sesi Foto Baru — Preset nominal cepat (paket tetap dipilih langsung di layar kiosk) */}
                {passType === 'SESSION' && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-2">
                      Preset Nominal Tunai (Opsional — bisa ubah bebas di bawah)
                    </label>
                    <div className="grid grid-cols-3 gap-2.5">
                      {[25000, 35000, 50000].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setPassAmount(String(preset))}
                          className={`p-3 rounded-2xl border cursor-pointer transition text-center ${Number(passAmount) === preset
                            ? 'bg-amber-500/15 border-amber-500 text-white shadow-glow-primary/10'
                            : 'bg-white/[0.03] border-white/10 text-slate-300 hover:border-white/20'
                            }`}
                        >
                          <span className="text-xs font-black font-mono text-amber-300 block">
                            {formatRupiah(preset)}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Tipe: Tambah Lembar Cetak Ekstra */}
                {passType === 'EXTRA_PRINT' && (
                  <div className="space-y-2.5">
                    <label className="block text-xs font-semibold text-slate-300">
                      Pilih Jumlah Lembar Cetak Tambahan (1–10 Lembar)
                    </label>
                    <div className="grid grid-cols-3 gap-2.5">
                      {[1, 2, 3].map((num) => (
                        <div
                          key={num}
                          onClick={() => handleExtraPrintsChange(num)}
                          className={`p-3 rounded-2xl border cursor-pointer transition text-center ${extraPrints === num
                            ? 'bg-amber-500/15 border-amber-500 text-white shadow-glow-primary/10'
                            : 'bg-white/[0.03] border-white/10 text-slate-300 hover:border-white/20'
                            }`}
                        >
                          <span className="text-base font-black font-mono block">{num} Lembar</span>
                          <span className="text-xs font-bold font-mono text-amber-300 mt-1 block">
                            {formatRupiah(num * 15000)}
                          </span>
                        </div>
                      ))}
                    </div>
                    <div className="flex items-center justify-between px-3.5 py-2 rounded-xl bg-white/[0.03] border border-white/10 text-xs">
                      <span className="text-slate-400">Butuh lebih dari 3 lembar?</span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleExtraPrintsChange(extraPrints - 1)}
                          disabled={extraPrints <= 1}
                          className="w-7 h-7 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] disabled:opacity-40 flex items-center justify-center text-white transition"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="font-mono font-bold text-amber-300 w-16 text-center">
                          {extraPrints} lbr
                        </span>
                        <button
                          type="button"
                          onClick={() => handleExtraPrintsChange(extraPrints + 1)}
                          disabled={extraPrints >= 10}
                          className="w-7 h-7 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] disabled:opacity-40 flex items-center justify-center text-white transition"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* Nominal Input & Catatan Kasir */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                      Nominal Harga / Tagihan (Rp)
                    </label>
                    <input
                      type="number"
                      min={0}
                      required
                      value={passAmount}
                      onChange={(e) => setPassAmount(e.target.value)}
                      className="w-full px-4 py-2.5 rounded-xl bg-white/[0.06] border border-white/10 text-white font-mono text-sm focus:outline-none focus:border-amber-400 transition"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                      Catatan Kasir / Meja (Opsional)
                    </label>
                    <input
                      type="text"
                      placeholder="Contoh: Meja 4 / Baju Biru"
                      value={passNote}
                      onChange={(e) => setPassNote(e.target.value)}
                      className="w-full px-4 py-2.5 rounded-xl bg-white/[0.06] border border-white/10 text-white text-xs focus:outline-none focus:border-amber-400 transition"
                    />
                  </div>
                </div>

                {/* Masa Berlaku PASS + Kalkulator Kembalian Tunai */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="p-3 rounded-2xl bg-white/[0.03] border border-white/10 space-y-2">
                    <div className="flex items-center justify-between text-[11px] text-slate-400">
                      <span className="font-semibold text-slate-300 flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-amber-400" />
                        Masa Berlaku Kode
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {([
                        { mins: 60 as const, label: '1 Jam' },
                        { mins: 360 as const, label: '6 Jam' },
                        { mins: 1440 as const, label: '24 Jam' },
                      ]).map((opt) => (
                        <button
                          key={opt.mins}
                          type="button"
                          onClick={() => setPassValidityMinutes(opt.mins)}
                          className={`py-1.5 rounded-xl text-[11px] font-bold transition ${passValidityMinutes === opt.mins
                            ? 'bg-amber-500 text-slate-950 shadow-sm'
                            : 'bg-white/[0.05] text-slate-300 hover:bg-white/[0.1]'
                            }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="p-3 rounded-2xl bg-white/[0.03] border border-white/10 space-y-2">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-slate-300 flex items-center gap-1.5">
                        <Calculator className="w-3.5 h-3.5 text-emerald-400" />
                        Hitung Kembalian
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setCashReceived(String(numericPassAmount))}
                          className="px-1.5 py-0.5 rounded-md bg-white/[0.07] hover:bg-white/[0.12] text-[10px] text-slate-300 font-semibold"
                        >
                          Pas
                        </button>
                        <button
                          type="button"
                          onClick={() => setCashReceived('50000')}
                          className="px-1.5 py-0.5 rounded-md bg-white/[0.07] hover:bg-white/[0.12] text-[10px] text-slate-300 font-mono"
                        >
                          50rb
                        </button>
                        <button
                          type="button"
                          onClick={() => setCashReceived('100000')}
                          className="px-1.5 py-0.5 rounded-md bg-white/[0.07] hover:bg-white/[0.12] text-[10px] text-slate-300 font-mono"
                        >
                          100rb
                        </button>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min={0}
                        placeholder="Uang diterima..."
                        value={cashReceived}
                        onChange={(e) => setCashReceived(e.target.value)}
                        className="w-full px-3 py-1.5 rounded-xl bg-white/[0.06] border border-white/10 text-white font-mono text-xs focus:outline-none focus:border-emerald-400 transition"
                      />
                      {cashChange !== null && (
                        <span
                          className={`shrink-0 px-2.5 py-1.5 rounded-xl font-mono text-[11px] font-bold ${cashChange >= 0
                            ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                            : 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                            }`}
                        >
                          {cashChange >= 0 ? `Kembali ${formatRupiah(cashChange)}` : `Kurang ${formatRupiah(Math.abs(cashChange))}`}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isGeneratingPass}
                  className="w-full py-3.5 px-4 rounded-2xl bg-gradient-to-r from-amber-500 to-amber-400 text-slate-950 font-bold text-sm shadow-lg shadow-amber-500/20 hover:brightness-110 active:scale-[0.98] transition flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {isGeneratingPass ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Memproses Kode...</span>
                    </>
                  ) : (
                    <>
                      <PlusCircle className="w-4 h-4" />
                      <span>Buat Kode Akses Tunai Sekarang</span>
                    </>
                  )}
                </button>
              </form>
            </div>

            {/* Result Column / Quick Stats */}
            <div className="space-y-4">
              {generatedPassResult ? (
                <div className="p-6 rounded-3xl bg-amber-500/10 border-2 border-amber-500/40 backdrop-blur-2xl shadow-xl flex flex-col items-center text-center">
                  <div className="w-12 h-12 rounded-2xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center mb-2">
                    <CheckCircle2 className="w-6 h-6" />
                  </div>
                  <span className="text-xs text-amber-300 font-bold uppercase tracking-wider">
                    Kode Sesi Baru Siap!
                  </span>
                  <div className="w-full my-3 p-4 rounded-2xl bg-slate-950/80 border border-amber-500/30">
                    <span className="text-3xl font-black font-mono tracking-widest text-amber-300 block">
                      {generatedPassResult.code}
                    </span>
                    <span className="text-[11px] text-slate-400 block mt-1">
                      {formatRupiah(generatedPassResult.amount)} •{' '}
                      {formatPassValidityLabel(generatedPassResult.createdAt, generatedPassResult.expiresAt)}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2 w-full">
                    <button
                      onClick={() => handleCopyPass(generatedPassResult.code)}
                      className="py-2.5 px-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.12] active:scale-95 text-slate-200 text-xs font-bold transition flex items-center justify-center gap-1"
                    >
                      {copiedCode ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedCode ? 'Disalin' : 'Salin'}</span>
                    </button>

                    <button
                      onClick={() => sharePassToCustomer(generatedPassResult)}
                      className="py-2.5 px-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition flex items-center justify-center gap-1 shadow-md shadow-emerald-600/20"
                      title="Kirim detail kode PASS ke WhatsApp Pelanggan (Tanpa API)"
                    >
                      <Smartphone className="w-3.5 h-3.5 text-emerald-200" />
                      <span>Kirim WA</span>
                    </button>

                    <button
                      onClick={() => handlePrintReceipt(generatedPassResult)}
                      className="py-2.5 px-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold transition flex items-center justify-center gap-1 shadow-md shadow-amber-500/20"
                    >
                      <Receipt className="w-3.5 h-3.5" />
                      <span>Cetak Struk</span>
                    </button>
                  </div>

                  {/* Auto-print toggle switch */}
                  <div className="flex items-center justify-between w-full mt-3 pt-3 border-t border-amber-500/20 text-[11px] text-slate-300">
                    <span className="flex items-center gap-1.5">
                      <Printer className="w-3.5 h-3.5 text-amber-400" />
                      <span>Auto-buka dialog cetak</span>
                    </span>
                    <input
                      type="checkbox"
                      checked={autoPrintOnGenerate}
                      onChange={(e) => toggleAutoPrint(e.target.checked)}
                      className="rounded bg-slate-900 border-slate-700 text-amber-500 focus:ring-0 cursor-pointer"
                    />
                  </div>
                </div>
              ) : (
                <div className="p-6 rounded-3xl bg-white/[0.04] border border-white/10 backdrop-blur-2xl shadow-xl flex flex-col justify-between">
                  <div>
                    <div className="flex items-center gap-2 mb-3">
                      <Sparkles className="w-5 h-5 text-amber-400" />
                      <h3 className="text-sm font-bold text-white">Panduan Kasir Tunai</h3>
                    </div>
                    <p className="text-xs text-slate-300 leading-relaxed">
                      1. Terima pembayaran tunai dari pelanggan di booth.<br />
                      2. Tekan <strong className="text-amber-300">Buat Kode Akses</strong>.<br />
                      3. Berikan kode <span className="font-mono text-amber-400">PASS-XXXX</span> atau cetak struk thermal kasir.<br />
                      4. Pelanggan mengetik kode ini di layar booth untuk mulai foto!
                    </p>
                  </div>

                  <div className="mt-4 pt-4 border-t border-white/5 text-[11px] text-slate-400">
                    Sisa Kertas: <strong className="text-white">{paperRemaining} lembar</strong>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: RIWAYAT KODE PASS */}
        {activeTab === 'history' && (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-white">Riwayat Kode Akses Operator</h2>
                <p className="text-xs text-slate-400">Daftar kode sesi tunai dan cetak ekstra yang Anda terbitkan</p>
              </div>
              <span className="text-xs text-slate-400 font-mono">
                Menampilkan {filteredPasses.length} dari {myPasses.length} tiket
              </span>
            </div>

            {/* Search and Filters */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2 flex-1 max-w-md">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={historySearchQuery}
                    onChange={(e) => setHistorySearchQuery(e.target.value)}
                    placeholder="Cari kode PASS atau catatan..."
                    className="w-full pl-9 pr-4 py-2 rounded-xl bg-white/[0.04] border border-white/10 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400 transition"
                  />
                </div>

                {/* Date Filter Pills */}
                <div className="flex items-center p-0.5 rounded-xl bg-white/[0.05] border border-white/10 shrink-0">
                  <button
                    type="button"
                    onClick={() => setShiftDateFilter('TODAY')}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition ${shiftDateFilter === 'TODAY'
                      ? 'bg-amber-500 text-slate-950 shadow-sm'
                      : 'text-slate-400 hover:text-white'
                      }`}
                  >
                    Hari Ini
                  </button>
                  <button
                    type="button"
                    onClick={() => setShiftDateFilter('ALL')}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition ${shiftDateFilter === 'ALL'
                      ? 'bg-amber-500 text-slate-950 shadow-sm'
                      : 'text-slate-400 hover:text-white'
                      }`}
                  >
                    Semua
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
                {(['ALL', 'ACTIVE', 'USED', 'EXPIRED', 'REVOKED'] as const).map((st) => (
                  <button
                    key={st}
                    onClick={() => setHistoryStatusFilter(st)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition ${historyStatusFilter === st
                      ? 'bg-amber-500 text-slate-950 font-bold shadow-md shadow-amber-500/20'
                      : 'bg-white/[0.04] hover:bg-white/[0.08] text-slate-400 hover:text-white'
                      }`}
                  >
                    {st === 'ALL' && 'Semua'}
                    {st === 'ACTIVE' && 'Aktif'}
                    {st === 'USED' && 'Digunakan'}
                    {st === 'EXPIRED' && 'Kadaluarsa'}
                    {st === 'REVOKED' && 'Dibatalkan'}
                  </button>
                ))}
              </div>
            </div>

            {filteredPasses.length === 0 ? (
              <div className="p-8 text-center rounded-2xl bg-white/[0.02] border border-white/10 text-slate-400 text-xs">
                {myPasses.length === 0
                  ? 'Belum ada kode akses yang digenerate oleh akun operator Anda.'
                  : 'Tidak ada kode akses yang sesuai dengan filter pencarian.'}
              </div>
            ) : (
              <>
                {/* Mobile Card View (< md) */}
                <div className="md:hidden space-y-3">
                  {filteredPasses.slice(0, visiblePassesLimit).map((item) => {
                    const effectiveStatus = getEffectivePassStatus(item);
                    return (
                      <div
                        key={item.id}
                        className="p-4 rounded-2xl bg-[#0E131F]/90 border border-white/10 shadow-lg space-y-3"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-mono font-black text-amber-300 text-lg select-all">
                            {item.code}
                          </span>
                          <div>
                            {effectiveStatus === 'ACTIVE' && (
                              <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[10px] font-bold">
                                Aktif
                              </span>
                            )}
                            {effectiveStatus === 'USED' && (
                              <span className="px-2 py-0.5 rounded-full bg-slate-500/20 text-slate-400 border border-slate-500/30 text-[10px] font-bold">
                                Digunakan
                              </span>
                            )}
                            {effectiveStatus === 'EXPIRED' && (
                              <span className="px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/30 text-[10px] font-bold">
                                Kadaluarsa
                              </span>
                            )}
                            {effectiveStatus === 'REVOKED' && (
                              <span className="px-2 py-0.5 rounded-full bg-slate-700/40 text-slate-400 border border-slate-600/40 text-[10px] font-bold">
                                Dibatalkan
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2 text-xs text-slate-300 pt-1 border-t border-white/5">
                          <div>
                            <span className="text-[10px] text-slate-500 block">Layanan</span>
                            <span className="font-semibold">
                              {item.type === 'EXTRA_PRINT'
                                ? `Cetak Ekstra (${item.extraPrints || 1} lbr)`
                                : item.packageName || 'Sesi Foto'}
                            </span>
                          </div>
                          <div>
                            <span className="text-[10px] text-slate-500 block">Nominal Tunai</span>
                            <span className="font-mono font-bold text-emerald-400">
                              {formatRupiah(item.amount)}
                            </span>
                          </div>
                        </div>

                        {item.customerNote && (
                          <div className="text-[11px] text-slate-400 bg-white/[0.02] p-2 rounded-xl">
                            <span className="text-slate-500">Catatan: </span>
                            {item.customerNote}
                          </div>
                        )}

                        <div className="flex items-center justify-between pt-2 border-t border-white/5 text-[11px] text-slate-500">
                          <span>{formatWibDateTime(item.createdAt)}</span>
                          <div className="flex items-center gap-1.5">
                            <button
                              onClick={() => handleCopyRowPass(item)}
                              className="p-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-slate-200 border border-white/10 transition"
                              title="Salin Kode PASS"
                            >
                              {copiedPassId === item.id ? (
                                <Check className="w-3.5 h-3.5 text-emerald-400" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </button>
                            <button
                              onClick={() => sharePassToCustomer(item)}
                              className="px-2.5 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 font-bold transition flex items-center gap-1"
                              title="Kirim ke WhatsApp Pelanggan (Tanpa API)"
                            >
                              <Smartphone className="w-3.5 h-3.5" />
                              <span>WA</span>
                            </button>
                            <button
                              onClick={() => handlePrintReceipt(item)}
                              className="px-2.5 py-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 font-bold transition flex items-center gap-1"
                            >
                              <Receipt className="w-3.5 h-3.5" />
                              <span>Struk</span>
                            </button>
                            {effectiveStatus === 'ACTIVE' && (
                              <button
                                onClick={() => {
                                  setPassToRevoke(item);
                                  setRevokeReason('');
                                }}
                                className="p-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 transition"
                                title="Batalkan Kode PASS"
                              >
                                <Ban className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Desktop Table View (>= md) */}
                <div className="hidden md:block rounded-2xl bg-[#0E131F]/90 border border-white/10 overflow-hidden shadow-xl">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-white/[0.03] border-b border-white/10 text-slate-400 uppercase tracking-wider text-[10px]">
                      <tr>
                        <th className="py-3 px-4">Kode Akses</th>
                        <th className="py-3 px-4">Tipe</th>
                        <th className="py-3 px-4">Nominal</th>
                        <th className="py-3 px-4">Catatan Kasir</th>
                        <th className="py-3 px-4">Waktu Dibuat</th>
                        <th className="py-3 px-4">Status</th>
                        <th className="py-3 px-4 text-right">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5 text-slate-300">
                      {filteredPasses.slice(0, visiblePassesLimit).map((item) => {
                        const effectiveStatus = getEffectivePassStatus(item);
                        return (
                          <tr key={item.id} className="hover:bg-white/[0.02] transition">
                            <td className="py-3 px-4 font-mono font-bold text-amber-300 text-sm select-all">
                              {item.code}
                            </td>
                            <td className="py-3 px-4">
                              {item.type === 'EXTRA_PRINT' ? (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-500/20 text-sky-300 border border-sky-500/30">
                                  Cetak Ekstra ({item.extraPrints || 1} lbr)
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30">
                                  Sesi Foto {item.packageName ? `(${item.packageName})` : ''}
                                </span>
                              )}
                            </td>
                            <td className="py-3 px-4 font-mono font-bold text-emerald-400">
                              {formatRupiah(item.amount)}
                            </td>
                            <td className="py-3 px-4 text-slate-400 max-w-[150px] truncate">
                              {item.customerNote || '-'}
                            </td>
                            <td className="py-3 px-4 text-slate-400 text-[11px] whitespace-nowrap">
                              {formatWibDateTime(item.createdAt)}
                            </td>
                            <td className="py-3 px-4">
                              {effectiveStatus === 'ACTIVE' && (
                                <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[10px] font-bold">
                                  Aktif
                                </span>
                              )}
                              {effectiveStatus === 'USED' && (
                                <span className="px-2 py-0.5 rounded-full bg-slate-500/20 text-slate-400 border border-slate-500/30 text-[10px] font-bold">
                                  Digunakan
                                </span>
                              )}
                              {effectiveStatus === 'EXPIRED' && (
                                <span className="px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/30 text-[10px] font-bold">
                                  Kadaluarsa
                                </span>
                              )}
                              {effectiveStatus === 'REVOKED' && (
                                <span className="px-2 py-0.5 rounded-full bg-slate-700/40 text-slate-400 border border-slate-600/40 text-[10px] font-bold">
                                  Dibatalkan
                                </span>
                              )}
                            </td>
                            <td className="py-3 px-4 text-right">
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  onClick={() => handleCopyRowPass(item)}
                                  className="p-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-slate-200 transition"
                                  title="Salin Kode PASS"
                                >
                                  {copiedPassId === item.id ? (
                                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                                  ) : (
                                    <Copy className="w-3.5 h-3.5" />
                                  )}
                                </button>
                                <button
                                  onClick={() => sharePassToCustomer(item)}
                                  className="p-1.5 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 transition"
                                  title="Kirim ke WhatsApp Pelanggan (Tanpa API)"
                                >
                                  <Smartphone className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  onClick={() => handlePrintReceipt(item)}
                                  className="p-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-amber-300 transition"
                                  title="Cetak Struk Thermal"
                                >
                                  <Receipt className="w-3.5 h-3.5" />
                                </button>
                                {effectiveStatus === 'ACTIVE' && (
                                  <button
                                    onClick={() => {
                                      setPassToRevoke(item);
                                      setRevokeReason('');
                                    }}
                                    className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/30 transition"
                                    title="Batalkan Kode PASS (Salah Input)"
                                  >
                                    <Ban className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Tombol Tampilkan Lebih Banyak Jika Riwayat > 25 */}
                {filteredPasses.length > visiblePassesLimit && (
                  <div className="pt-2 text-center">
                    <button
                      type="button"
                      onClick={() => setVisiblePassesLimit((prev) => prev + 25)}
                      className="px-5 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] text-amber-300 border border-white/10 text-xs font-bold transition active:scale-95 shadow-sm"
                    >
                      Tampilkan Lebih Banyak ({filteredPasses.length - visiblePassesLimit} riwayat tersisa)
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* TAB 3: EMERGENCY REPRINT & GALERI 48 JAM */}
        {activeTab === 'reprint' && (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-white flex items-center gap-2">
                  <RotateCcw className="w-5 h-5 text-amber-400" />
                  <span>Sesi Terakhir, Galeri 48 Jam & Cetak Ulang Darurat</span>
                </h2>
                <p className="text-xs text-slate-400">
                  Bantu pelanggan cetak ulang saat kertas macet atau kirim ulang link galeri 48 jam
                </p>
              </div>
              <div className="flex items-center gap-2 w-full sm:w-auto">
                <div className="relative flex-1 sm:w-64">
                  <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={sessionSearchQuery}
                    onChange={(e) => setSessionSearchQuery(e.target.value)}
                    placeholder="Cari sesi, paket, catatan, email..."
                    className="w-full pl-9 pr-3 py-2 rounded-xl bg-white/[0.04] border border-white/10 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400 transition"
                  />
                </div>
                <span className="text-xs text-slate-400 font-mono shrink-0">
                  {filteredRecentSessions.length}/{recentSessions.length}
                </span>
              </div>
            </div>

            {filteredRecentSessions.length === 0 ? (
              <div className="p-8 text-center rounded-2xl bg-white/[0.02] border border-white/10 text-slate-400 text-xs">
                {recentSessions.length === 0
                  ? 'Belum ada data sesi foto tersimpan di booth ini.'
                  : 'Tidak ada sesi yang cocok dengan kata kunci pencarian.'}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {filteredRecentSessions.map((session) => (
                  <div
                    key={session.id}
                    className="p-4 rounded-2xl bg-[#0E131F]/90 border border-white/10 shadow-lg flex flex-col justify-between hover:border-amber-500/30 transition group"
                  >
                    <div>
                      {/* Thumbnail Preview */}
                      <div className="w-full h-44 rounded-xl bg-slate-900 overflow-hidden relative border border-white/5 flex items-center justify-center mb-3">
                        {session.finalPhotoUrl || session.printPreviewUrl || session.templateThumbnail ? (
                          <img
                            src={(session.finalPhotoUrl || session.printPreviewUrl || session.templateThumbnail) as string}
                            alt="Hasil Sesi"
                            className="w-full h-full object-contain"
                            loading="lazy"
                            onError={(e) => {
                              const target = e.currentTarget;
                              if (session.templateThumbnail && target.src !== session.templateThumbnail) {
                                target.src = session.templateThumbnail;
                              } else {
                                target.style.display = 'none';
                                const fallbackEl = target.parentElement?.querySelector('.fallback-placeholder');
                                if (fallbackEl) (fallbackEl as HTMLElement).style.display = 'flex';
                              }
                            }}
                          />
                        ) : null}
                        <div
                          className="fallback-placeholder flex-col items-center text-slate-500 text-xs gap-1"
                          style={{ display: (session.finalPhotoUrl || session.printPreviewUrl || session.templateThumbnail) ? 'none' : 'flex' }}
                        >
                          <FileImage className="w-8 h-8 opacity-40" />
                          <span>Soft file di server</span>
                        </div>
                        <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-slate-950/80 backdrop-blur-md text-[10px] font-mono text-amber-300 font-bold border border-white/10">
                          {session.packageName || 'Paket Foto'}
                        </span>
                        {session.galleryUrl && (
                          <span className="absolute top-2 right-2 px-2 py-0.5 rounded-md bg-emerald-500/20 backdrop-blur-md text-[10px] font-bold text-emerald-300 border border-emerald-500/30">
                            Galeri 48j
                          </span>
                        )}
                      </div>

                      {/* Session Details */}
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-mono text-slate-300 text-[11px] font-bold select-all">
                            {session.sessionCode || (session.orderId || session.id).slice(-8)}
                          </span>
                          <span className="text-[10px] text-slate-400 flex items-center gap-1 font-mono">
                            <Clock className="w-3 h-3 text-slate-400" />
                            {formatWibDateTime(session.createdAt)}
                          </span>
                        </div>

                        <div className="flex items-center justify-between text-xs pt-1">
                          <span className="text-slate-300 font-semibold truncate max-w-[150px]">
                            {session.customerName || 'Pelanggan Booth'}
                          </span>
                          <span className="text-emerald-400 font-bold font-mono">
                            {formatRupiah(session.totalAmount || 0)}
                          </span>
                        </div>

                        {session.customerEmail && (
                          <div className="text-[11px] text-sky-300/90 truncate flex items-center gap-1 pt-0.5">
                            <Mail className="w-3 h-3 shrink-0" />
                            <span className="truncate">{session.customerEmail}</span>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="mt-3 space-y-2">
                      {/* Galeri 48 Jam Quick Actions */}
                      {session.galleryUrl && (
                        <div className="grid grid-cols-3 gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleCopyGalleryLink(session)}
                            className="py-1.5 px-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-slate-200 border border-white/10 text-[11px] font-semibold transition flex items-center justify-center gap-1"
                            title="Salin Link Galeri 48 Jam"
                          >
                            {copiedSessionId === session.id ? (
                              <Check className="w-3 h-3 text-emerald-400" />
                            ) : (
                              <Link2 className="w-3 h-3 text-sky-400" />
                            )}
                            <span>{copiedSessionId === session.id ? 'Disalin' : 'Link'}</span>
                          </button>
                          <a
                            href={session.galleryUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="py-1.5 px-2 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border border-sky-500/30 text-[11px] font-semibold transition flex items-center justify-center gap-1"
                            title="Buka Galeri 48 Jam"
                          >
                            <ExternalLink className="w-3 h-3" />
                            <span>Buka</span>
                          </a>
                          <button
                            type="button"
                            onClick={() => {
                              setSessionToEmail(session);
                              setResendEmailInput(session.customerEmail || '');
                            }}
                            className="py-1.5 px-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 text-[11px] font-semibold transition flex items-center justify-center gap-1"
                            title="Kirim Ulang Link Galeri ke Email Pelanggan"
                          >
                            <Mail className="w-3 h-3" />
                            <span>Email</span>
                          </button>
                        </div>
                      )}

                      <button
                        onClick={() => {
                          setSelectedSessionForReprint(session);
                          setReprintCopies(Math.max(1, Math.min(4, session.copies || session.totalPrints || 1)));
                        }}
                        className="w-full py-2 px-3 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 active:scale-95 text-amber-300 border border-amber-500/30 text-xs font-bold transition flex items-center justify-center gap-1.5 shadow-sm"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Cetak Ulang Sesi Ini</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </main>

      {/* MODAL: CETAK STRUK THERMAL KASIR (58mm / 80mm) */}
      <AnimatePresence>
        {receiptPassData && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="w-full max-w-sm p-6 rounded-3xl bg-[#0E131F] border border-white/15 shadow-2xl text-left"
            >
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <Receipt className="w-5 h-5 text-amber-400" />
                  <h3 className="text-sm font-bold text-white">Struk Kasir Thermal</h3>
                </div>
                <button
                  onClick={() => setReceiptPassData(null)}
                  className="p-1 rounded-lg text-slate-400 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Paper Width Switcher */}
              <div className="grid grid-cols-2 gap-1 p-1 mb-3 rounded-xl bg-white/[0.04] border border-white/10">
                <button
                  type="button"
                  onClick={() => setReceiptWidth('58mm')}
                  className={`py-1 text-center text-[11px] font-bold rounded-lg transition ${receiptWidth === '58mm'
                    ? 'bg-amber-500 text-slate-950 shadow-sm'
                    : 'text-slate-400 hover:text-white'
                    }`}
                >
                  Lebar 58mm (Mini)
                </button>
                <button
                  type="button"
                  onClick={() => setReceiptWidth('80mm')}
                  className={`py-1 text-center text-[11px] font-bold rounded-lg transition ${receiptWidth === '80mm'
                    ? 'bg-amber-500 text-slate-950 shadow-sm'
                    : 'text-slate-400 hover:text-white'
                    }`}
                >
                  Lebar 80mm (POS Kasir)
                </button>
              </div>

              {/* Printable Receipt Paper Preview */}
              <div className="max-h-[60vh] overflow-y-auto py-1">
                <ThermalReceiptDocument
                  ref={receiptPrintRef}
                  paperWidth={receiptWidth === '80mm' ? 80 : 58}
                  config={kioskStatus?.receiptConfig}
                  store={{
                    header:
                      kioskStatus?.receiptConfig?.header ||
                      kioskStatus?.partnerReceiptHeader ||
                      kioskStatus?.receiptHeader ||
                      operatorInfo?.receiptHeader ||
                      'MINJA PHOTOBOOTH',
                    branchName: `[${receiptPassData.kioskCode || kioskStatus?.code || 'BOOTH-1'}] ${receiptPassData.kioskName || kioskStatus?.name || 'Kiosk'}`,
                    address: kioskStatus?.receiptAddress || kioskStatus?.receiptConfig?.address,
                    phone: kioskStatus?.partnerPhone || kioskStatus?.receiptConfig?.phone,
                    social: kioskStatus?.receiptSocial || kioskStatus?.receiptConfig?.social,
                    footer:
                      kioskStatus?.receiptConfig?.footer ||
                      kioskStatus?.partnerReceiptFooter ||
                      kioskStatus?.receiptFooter ||
                      operatorInfo?.receiptFooter ||
                      'Terima kasih atas kunjungan Anda! Simpan struk ini sebagai bukti pembayaran.',
                    policy: kioskStatus?.receiptPolicy || kioskStatus?.receiptConfig?.policy,
                  }}
                  transaction={{
                    orderLabel: 'NO. TIKET:',
                    ticketCode: receiptPassData.code,
                    createdAtText: new Date(receiptPassData.createdAt).toLocaleString('id-ID'),
                    cashierName: operatorInfo?.name || receiptPassData.cashierName || 'Petugas',
                    kioskLabel: `[${receiptPassData.kioskCode || kioskStatus?.code || 'BOOTH-1'}] ${receiptPassData.kioskName || kioskStatus?.name || 'Kiosk'}`,
                    note: receiptPassData.customerNote,
                    items: [
                      {
                        label:
                          receiptPassData.type === 'EXTRA_PRINT'
                            ? `Tambah Cetak (${receiptPassData.extraPrints || 1} lbr)`
                            : `Sesi Foto (${receiptPassData.packageName || 'Tunai Kasir'})`,
                        amountText: formatRupiah(receiptPassData.amount),
                        tone: 'primary',
                      },
                    ],
                    totalText: formatRupiah(receiptPassData.amount),
                    paymentMethodText: 'TUNAI (KASIR)',
                    passCode: receiptPassData.code,
                    passValidityText: formatPassValidityLabel(
                      receiptPassData.createdAt,
                      receiptPassData.expiresAt
                    ),
                    qrValue: receiptPassData.code,
                  }}
                />
              </div>

              {/* Action Buttons */}
              <div className="flex flex-wrap items-center gap-2 mt-4">
                <button
                  type="button"
                  onClick={() => setReceiptPassData(null)}
                  className="flex-1 py-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] text-slate-300 text-xs font-semibold transition"
                >
                  Tutup
                </button>
                <button
                  type="button"
                  onClick={() => sharePassToCustomer(receiptPassData)}
                  className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition flex items-center justify-center gap-1.5 shadow-md shadow-emerald-600/20"
                  title="Kirim detail kode PASS ke WhatsApp Pelanggan (Tanpa API)"
                >
                  <Smartphone className="w-4 h-4 text-emerald-200" />
                  <span>Kirim WA</span>
                </button>
                <button
                  type="button"
                  onClick={triggerBrowserPrint}
                  className="flex-1 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold transition flex items-center justify-center gap-1.5 shadow-md shadow-amber-500/20"
                >
                  <Printer className="w-4 h-4" />
                  <span>Cetak Struk</span>
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* MODAL: MANUAL PAPER COUNT ADJUSTMENT */}
      <AnimatePresence>
        {showPaperModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="w-full max-w-sm p-6 rounded-3xl bg-[#0E131F] border border-white/15 shadow-2xl text-left"
            >
              <div className="w-10 h-10 rounded-xl bg-sky-500/20 text-sky-400 flex items-center justify-center mb-3">
                <Printer className="w-5 h-5" />
              </div>
              <h3 className="text-base font-bold text-white mb-1">Update Sisa Kertas Fisik</h3>
              <p className="text-xs text-slate-400 mb-4">
                Ketik jumlah lembar kertas nyata yang saat ini ada di baki printer booth.
              </p>

              <form onSubmit={handleUpdatePaper} className="space-y-4">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-semibold text-slate-300">
                      Sisa Lembar Kertas Saat Ini
                    </label>
                    <button
                      type="button"
                      onClick={() => setManualPaperInput(String(paperRollCapacity))}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 text-[11px] font-bold transition"
                    >
                      <PackagePlus className="w-3 h-3" />
                      <span>Isi Penuh Roll ({paperRollCapacity} lbr)</span>
                    </button>
                  </div>
                  <input
                    type="number"
                    min={0}
                    max={2000}
                    required
                    value={manualPaperInput}
                    onChange={(e) => setManualPaperInput(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-white/[0.06] border border-white/10 text-white font-mono text-sm focus:outline-none focus:border-sky-400 transition"
                  />
                  <p className="text-[11px] text-slate-500 mt-1">
                    Sistem akan otomatis mengurangi hitungan ini setiap ada sesi foto tercetak.
                  </p>
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowPaperModal(false)}
                    className="flex-1 py-2.5 rounded-xl bg-white/[0.06] text-slate-300 text-xs font-semibold"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={isUpdatingPaper}
                    className="flex-1 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-bold transition disabled:opacity-50 flex items-center justify-center gap-1.5"
                  >
                    {isUpdatingPaper ? <Loader2 className="w-4 h-4 animate-spin" /> : <span>Simpan Jumlah</span>}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* MODAL: KONFIRMASI CETAK ULANG (EMERGENCY REPRINT) */}
      <AnimatePresence>
        {selectedSessionForReprint && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="w-full max-w-sm p-6 rounded-3xl bg-[#0E131F] border border-white/15 shadow-2xl text-left"
            >
              <div className="flex items-center gap-2.5 mb-3">
                <div className="w-10 h-10 rounded-xl bg-amber-500/20 text-amber-300 flex items-center justify-center">
                  <RotateCcw className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">Cetak Ulang Sesi Foto</h3>
                  <p className="text-xs text-slate-400">Kirim ulang lembar cetak ke printer fisik</p>
                </div>
              </div>

              {/* Photo Preview Mini */}
              {(selectedSessionForReprint.finalPhotoUrl || selectedSessionForReprint.printPreviewUrl || selectedSessionForReprint.templateThumbnail) && (
                <div className="w-full h-36 rounded-xl bg-slate-900 border border-white/10 overflow-hidden mb-3 flex items-center justify-center">
                  <img
                    src={(selectedSessionForReprint.finalPhotoUrl || selectedSessionForReprint.printPreviewUrl || selectedSessionForReprint.templateThumbnail) as string}
                    alt="Preview"
                    className="w-full h-full object-contain"
                    onError={(e) => {
                      const target = e.currentTarget;
                      if (selectedSessionForReprint.templateThumbnail && target.src !== selectedSessionForReprint.templateThumbnail) {
                        target.src = selectedSessionForReprint.templateThumbnail;
                      } else {
                        target.style.display = 'none';
                      }
                    }}
                  />
                </div>
              )}

              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">Jumlah Lembar Cetak</label>
                  <select
                    value={reprintCopies}
                    onChange={(e) => setReprintCopies(parseInt(e.target.value, 10))}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-900 border border-white/10 text-white text-xs focus:outline-none focus:border-amber-400 transition"
                  >
                    <option value={1}>1 Lembar Cetak</option>
                    <option value={2}>2 Lembar Cetak</option>
                    <option value={3}>3 Lembar Cetak</option>
                    <option value={4}>4 Lembar Cetak</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">Alasan Cetak Ulang</label>
                  <select
                    value={reprintReason}
                    onChange={(e) => setReprintReason(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-900 border border-white/10 text-white text-xs focus:outline-none focus:border-amber-400 transition"
                  >
                    <option value="Kertas macet / Paper Jam">Kertas macet / Paper Jam</option>
                    <option value="Hasil cetak bergaris / pudar">Hasil cetak bergaris / pudar</option>
                    <option value="Kertas habis di tengah sesi">Kertas habis di tengah sesi</option>
                    <option value="Permintaan pelanggan langsung">Permintaan pelanggan langsung</option>
                  </select>
                </div>

                <div className="flex items-center gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setSelectedSessionForReprint(null)}
                    className="flex-1 py-2.5 rounded-xl bg-white/[0.06] text-slate-300 text-xs font-semibold"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    disabled={isReprinting}
                    onClick={handleExecuteReprint}
                    className="flex-1 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold transition disabled:opacity-50 flex items-center justify-center gap-1.5"
                  >
                    {isReprinting ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <span>Cetak Sekarang</span>
                    )}
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* MODAL: BATALKAN KODE PASS (REVOKE) */}
      <AnimatePresence>
        {passToRevoke && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="w-full max-w-sm p-6 rounded-3xl bg-[#0E131F] border border-rose-500/30 shadow-2xl text-left"
            >
              <div className="flex items-center gap-2.5 mb-3">
                <div className="w-10 h-10 rounded-xl bg-rose-500/20 text-rose-400 flex items-center justify-center">
                  <Ban className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">Batalkan Kode PASS</h3>
                  <p className="text-xs text-slate-400 font-mono">
                    {passToRevoke.code} • {formatRupiah(passToRevoke.amount)}
                  </p>
                </div>
              </div>

              <p className="text-xs text-slate-400 mb-3 leading-relaxed">
                Kode yang dibatalkan tidak bisa dipakai di booth dan otomatis dikeluarkan dari total kas tunai shift Anda. Aktivitas ini dicatat di Audit Log.
              </p>

              <form onSubmit={handleConfirmRevokePass} className="space-y-3">
                <div className="flex flex-wrap gap-1.5">
                  {['Salah input nominal', 'Pelanggan batal transaksi', 'Salah pilih tipe layanan'].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setRevokeReason(preset)}
                      className="px-2.5 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-[11px] text-slate-300 transition"
                    >
                      {preset}
                    </button>
                  ))}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">
                    Alasan Pembatalan (Wajib)
                  </label>
                  <input
                    type="text"
                    required
                    minLength={3}
                    maxLength={200}
                    placeholder="Tuliskan alasan pembatalan..."
                    value={revokeReason}
                    onChange={(e) => setRevokeReason(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-white/[0.06] border border-white/10 text-white text-xs focus:outline-none focus:border-rose-400 transition"
                  />
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setPassToRevoke(null)}
                    className="flex-1 py-2.5 rounded-xl bg-white/[0.06] text-slate-300 text-xs font-semibold"
                  >
                    Tutup
                  </button>
                  <button
                    type="submit"
                    disabled={isRevokingPass}
                    className="flex-1 py-2.5 rounded-xl bg-rose-500 hover:bg-rose-400 text-white text-xs font-bold transition disabled:opacity-50 flex items-center justify-center gap-1.5"
                  >
                    {isRevokingPass ? <Loader2 className="w-4 h-4 animate-spin" /> : <span>Ya, Batalkan</span>}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* MODAL: KIRIM ULANG EMAIL GALERI 48 JAM */}
      <AnimatePresence>
        {sessionToEmail && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="w-full max-w-sm p-6 rounded-3xl bg-[#0E131F] border border-emerald-500/30 shadow-2xl text-left"
            >
              <div className="flex items-center gap-2.5 mb-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center">
                  <Mail className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">Kirim Ulang Galeri 48 Jam</h3>
                  <p className="text-xs text-slate-400 font-mono">Sesi {sessionToEmail.sessionCode}</p>
                </div>
              </div>

              <form onSubmit={handleConfirmResendEmail} className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">
                    Email Tujuan Pelanggan
                  </label>
                  <input
                    type="email"
                    required
                    placeholder="contoh@email.com"
                    value={resendEmailInput}
                    onChange={(e) => setResendEmailInput(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-white/[0.06] border border-white/10 text-white text-xs focus:outline-none focus:border-emerald-400 transition"
                  />
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setSessionToEmail(null)}
                    className="flex-1 py-2.5 rounded-xl bg-white/[0.06] text-slate-300 text-xs font-semibold"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={isSendingEmail}
                    className="flex-1 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold transition disabled:opacity-50 flex items-center justify-center gap-1.5"
                  >
                    {isSendingEmail ? <Loader2 className="w-4 h-4 animate-spin" /> : <span>Kirim Email</span>}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* MODAL: LAPORAN TUTUP SHIFT THERMAL (58mm / 80mm) */}
      <AnimatePresence>
        {showClosingShiftModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="w-full max-w-sm p-6 rounded-3xl bg-[#0E131F] border border-emerald-500/30 shadow-2xl text-left"
            >
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <ClipboardCheck className="w-5 h-5 text-emerald-400" />
                  <h3 className="text-sm font-bold text-white">Struk Tutup Shift Kasir</h3>
                </div>
                <button
                  onClick={() => setShowClosingShiftModal(false)}
                  className="p-1 rounded-lg text-slate-400 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Paper Width Switcher */}
              <div className="grid grid-cols-2 gap-1 p-1 mb-3 rounded-xl bg-white/[0.04] border border-white/10">
                <button
                  type="button"
                  onClick={() => setReceiptWidth('58mm')}
                  className={`py-1 text-center text-[11px] font-bold rounded-lg transition ${receiptWidth === '58mm'
                    ? 'bg-emerald-500 text-slate-950 shadow-sm'
                    : 'text-slate-400 hover:text-white'
                    }`}
                >
                  Lebar 58mm
                </button>
                <button
                  type="button"
                  onClick={() => setReceiptWidth('80mm')}
                  className={`py-1 text-center text-[11px] font-bold rounded-lg transition ${receiptWidth === '80mm'
                    ? 'bg-emerald-500 text-slate-950 shadow-sm'
                    : 'text-slate-400 hover:text-white'
                    }`}
                >
                  Lebar 80mm
                </button>
              </div>

              {/* Printable Monochrome Closing Shift Thermal Slip */}
              <div className="max-h-[58vh] overflow-y-auto py-1 flex justify-center">
                <div
                  ref={closingShiftPrintRef}
                  style={{
                    width: receiptWidth === '80mm' ? '72mm' : '48mm',
                    backgroundColor: '#ffffff',
                    color: '#000000',
                    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
                    fontSize: receiptWidth === '80mm' ? '11px' : '10px',
                    lineHeight: 1.4,
                    padding: '10px 8px',
                  }}
                  className="rounded-xl shadow-lg"
                >
                  <div style={{ textAlign: 'center', borderBottom: '1px dashed #000', paddingBottom: '6px', marginBottom: '6px' }}>
                    <div style={{ fontWeight: 900, fontSize: receiptWidth === '80mm' ? '13px' : '11px', letterSpacing: '0.5px' }}>
                      {kioskStatus?.receiptConfig?.header ||
                        kioskStatus?.partnerReceiptHeader ||
                        kioskStatus?.receiptHeader ||
                        operatorInfo?.receiptHeader ||
                        'MINJA PHOTOBOOTH'}
                    </div>
                    <div style={{ fontWeight: 700, marginTop: '2px' }}>LAPORAN TUTUP SHIFT KASIR</div>
                    <div>[{kioskStatus?.code || 'BOOTH'}] {kioskStatus?.name || 'Kiosk'}</div>
                  </div>

                  <div style={{ borderBottom: '1px dashed #000', paddingBottom: '6px', marginBottom: '6px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span>Tanggal:</span>
                      <span style={{ fontWeight: 700 }}>{getWibDateKey(new Date())}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span>Cetak:</span>
                      <span>{formatWibDateTime(new Date().toISOString())} WIB</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span>Kasir:</span>
                      <span style={{ fontWeight: 700 }}>{operatorInfo?.name || 'Petugas'}</span>
                    </div>
                  </div>

                  <div style={{ borderBottom: '1px dashed #000', paddingBottom: '6px', marginBottom: '6px' }}>
                    <div style={{ fontWeight: 800, marginBottom: '3px' }}>REKAP TIKET SHIFT HARI INI</div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span>Total PASS Sah:</span>
                      <span style={{ fontWeight: 700 }}>{shiftTotalPasses} tiket</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span>- Selesai Foto:</span>
                      <span>{shiftUsedPasses}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span>- Masih Aktif:</span>
                      <span>{shiftActivePasses}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span>- Kadaluarsa:</span>
                      <span>{shiftExpiredPasses}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span>Cetak Ekstra:</span>
                      <span>{shiftExtraPrintsCount} lbr</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span>Dibatalkan (Revoke):</span>
                      <span>{shiftRevokedPasses} ({formatRupiah(shiftRevokedAmount)})</span>
                    </div>
                  </div>

                  <div style={{ borderBottom: '1px dashed #000', paddingBottom: '6px', marginBottom: '6px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span>Tunai Sesi Foto:</span>
                      <span>{formatRupiah(sessionCashToday)}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span>Tunai Cetak Ekstra:</span>
                      <span>{formatRupiah(extraPrintCashToday)}</span>
                    </div>
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        fontWeight: 900,
                        fontSize: receiptWidth === '80mm' ? '13px' : '11px',
                        borderTop: '1px solid #000',
                        borderBottom: '1px solid #000',
                        padding: '4px 0',
                        marginTop: '4px',
                      }}
                    >
                      <span>SETORAN TUNAI:</span>
                      <span>{formatRupiah(shiftCashTotal)}</span>
                    </div>
                  </div>

                  {kioskStatus?.paperTrackingEnabled && (
                    <div style={{ borderBottom: '1px dashed #000', paddingBottom: '6px', marginBottom: '6px' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span>Sisa Kertas Booth:</span>
                        <span style={{ fontWeight: 700 }}>{paperRemaining} / {paperRollCapacity} lbr</span>
                      </div>
                    </div>
                  )}

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', textAlign: 'center', marginTop: '10px' }}>
                    <div>
                      <div>Diserahkan,</div>
                      <div style={{ height: '28px' }} />
                      <div style={{ borderTop: '1px solid #000', paddingTop: '2px', fontWeight: 700 }}>
                        {operatorInfo?.name || 'Kasir'}
                      </div>
                    </div>
                    <div>
                      <div>Diterima,</div>
                      <div style={{ height: '28px' }} />
                      <div style={{ borderTop: '1px solid #000', paddingTop: '2px', fontWeight: 700 }}>
                        Mitra / PIC
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 mt-4">
                <button
                  type="button"
                  onClick={() => setShowClosingShiftModal(false)}
                  className="flex-1 py-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] text-slate-300 text-xs font-semibold transition"
                >
                  Tutup
                </button>
                <button
                  type="button"
                  onClick={triggerClosingShiftPrint}
                  className="flex-1 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold transition flex items-center justify-center gap-1.5 shadow-md shadow-emerald-500/20"
                >
                  <Printer className="w-4 h-4" />
                  <span>Cetak Tutup Shift</span>
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* MOBILE BOTTOM NAVIGATION BAR (< md) */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-30 bg-[#0E131F]/95 backdrop-blur-xl border-t border-white/10 px-2 py-1.5 grid grid-cols-4 gap-1">
        <button
          type="button"
          onClick={() => setActiveTab('generator')}
          className={`flex flex-col items-center justify-center py-1.5 rounded-xl text-[10px] font-bold transition ${activeTab === 'generator' ? 'bg-amber-500/20 text-amber-300' : 'text-slate-400'}`}
        >
          <KeyRound className="w-4 h-4 mb-0.5" />
          <span>PASS</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('history')}
          className={`flex flex-col items-center justify-center py-1.5 rounded-xl text-[10px] font-bold transition ${activeTab === 'history' ? 'bg-amber-500/20 text-amber-300' : 'text-slate-400'}`}
        >
          <Receipt className="w-4 h-4 mb-0.5" />
          <span>Riwayat</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('reprint')}
          className={`flex flex-col items-center justify-center py-1.5 rounded-xl text-[10px] font-bold transition ${activeTab === 'reprint' ? 'bg-amber-500/20 text-amber-300' : 'text-slate-400'}`}
        >
          <RotateCcw className="w-4 h-4 mb-0.5" />
          <span>Sesi</span>
        </button>
        <button
          type="button"
          onClick={() => setShowClosingShiftModal(true)}
          className="flex flex-col items-center justify-center py-1.5 rounded-xl text-[10px] font-bold text-emerald-300 bg-emerald-500/10"
        >
          <ClipboardCheck className="w-4 h-4 mb-0.5" />
          <span>Tutup Shift</span>
        </button>
      </nav>
    </div>
  );
};

export default OperatorPortal;
