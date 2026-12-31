// frontend/src/pages/owner/OwnerPortal.tsx
// SUPER ADMIN & EXECUTIVE NETWORK COMMAND CENTER (MinjaPhotobooth Enterprise)
// Mendukung Tampilan Desktop Widescreen (1700px) & Mobile Smartphone via Cloudflare Tunnel

import React, { useState, useEffect, useCallback, useMemo, useRef, Suspense, lazy } from 'react';
import { copyToClipboard } from '../../utils/clipboard';
import {
  ShieldCheck,
  KeyRound,
  Lock,
  Unlock,
  MessageCircle,
  Printer,
  Smartphone,
  Copy,
  Mail,
  Clock,
  Layers,
  AlertTriangle,
  ChevronRight,
  Ticket,
  Plus,
  Receipt,
  Banknote,
  CheckCircle2,
  Monitor,
  Building2,
  ArrowLeft,
  TrendingUp,
  Wallet,
  Percent,
  Users,
  User,
  RotateCcw,
  Key,
  DollarSign,
  Activity,
  Filter,
  Eye,
  EyeOff,
  LogOut,
  Trash2,
  RefreshCw,
  Settings,
  Power,
  FileText,
  Edit3,
  Search,
} from 'lucide-react';
import { cloudApi, isJwtExpired } from '../../services/cloudApi';
import { LiveWibClock } from '../../components/common/LiveWibClock';
import { getWibDateString, getWibMonthString, getWibDateOffsetString } from '../../utils/formatters';
import { usePwaInstall } from '../../utils/usePwaInstall';
import { usePortalRealtime } from '../../hooks/usePortalRealtime';
import {
  formatCommandAckFeedback,
  PortalCommandAckEvent,
  PortalSessionEvent,
  BoothLogsSnapshotEvent,
  BoothLogLineEvent,
  BoothLogStreamStoppedEvent,
  RemoteBoothLogEntry,
  FetchBoothLogsParams,
} from '../../utils/portalRealtime';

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
const ExecutiveSummaryModal = lazy(() =>
  import('../../components/admin/ExecutiveSummaryModal').then((m) => ({ default: m.ExecutiveSummaryModal }))
);
const BoothLiveLogDrawer = lazy(() =>
  import('../../components/owner/BoothLiveLogDrawer').then((m) => ({ default: m.BoothLiveLogDrawer }))
);
import {
  CategorizedTransactionItem,
  TransactionSummaryDto,
  TransactionCategory,
  TransactionStatus,
  KioskItem,
  PartnerItem,
  NetworkFinancialAnalyticsResponse,
  PartnerDrilldownDetails,
  NetworkSessionItem,
} from '../../types/api';

export type TabKey = 'overview' | 'partners' | 'fleet' | 'sessions' | 'transactions' | 'system';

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
  const [usernameInput, setUsernameInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [loginError, setLoginError] = useState('');
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  // ==========================================
  // DEVICE DETECTION & RESPONSIVE ENGINE
  // ==========================================
  const getDetectedMode = (): 'desktop' | 'mobile' => {
    if (typeof window === 'undefined') return 'desktop';
    const ua = navigator.userAgent || '';
    const isMobileUA = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile|mobile|CriOS/i.test(ua);
    const isNarrow = window.innerWidth < 1024;
    return isMobileUA || isNarrow ? 'mobile' : 'desktop';
  };

  const [devicePref, setDevicePref] = useState<'auto' | 'desktop' | 'mobile'>(() => {
    return (localStorage.getItem('minja_owner_device_pref') as any) || 'auto';
  });
  const [deviceMode, setDeviceMode] = useState<'desktop' | 'mobile'>(() => {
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

  const switchDeviceMode = (pref: 'auto' | 'desktop' | 'mobile') => {
    setDevicePref(pref);
    localStorage.setItem('minja_owner_device_pref', pref);
    if (pref === 'auto') {
      setDeviceMode(getDetectedMode());
    } else {
      setDeviceMode(pref);
    }
  };

  // ==========================================
  // ACTIVE NAVIGATION TAB
  // ==========================================
  const [activeTab, setActiveTab] = useState<TabKey>('overview');

  // ==========================================
  // DATA STATES
  // ==========================================
  const [kiosks, setKiosks] = useState<KioskItem[]>([]);
  const [partners, setPartners] = useState<PartnerItem[]>([]);

  // Feedback Notification (supports success / info / error with timeout ref cleanup)
  const [feedbackMsg, setFeedbackMsg] = useState<{ type: 'success' | 'info' | 'error'; text: string } | null>(null);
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

  // On-demand Booth Live Log Drawer states (max 300 streamed entries in browser RAM)
  const [activeLogKiosk, setActiveLogKiosk] = useState<KioskItem | null>(null);
  const [logSnapshot, setLogSnapshot] = useState<BoothLogsSnapshotEvent | null>(null);
  const [streamLines, setStreamLines] = useState<RemoteBoothLogEntry[]>([]);
  const [isLogStreaming, setIsLogStreaming] = useState(false);
  const [logStreamStopReason, setLogStreamStopReason] = useState<string | null>(null);
  const [isFetchingLogs, setIsFetchingLogs] = useState(false);
  const activeLogKioskIdRef = useRef<string | null>(null);
  const activeLogRequestIdRef = useRef<string | null>(null);
  const isLogStreamingRef = useRef(false);
  const stopLogStreamRef = useRef<(kioskId: string) => boolean>(() => false);
  const sessionRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const kiosksRef = useRef<KioskItem[]>([]);
  const tokenRef = useRef<string | null>(token);
  const fetchAllDataRef = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    isLogStreamingRef.current = isLogStreaming;
  }, [isLogStreaming]);

  useEffect(() => {
    kiosksRef.current = kiosks;
  }, [kiosks]);

  useEffect(() => {
    tokenRef.current = token;
  }, [token]);

  // PWA Install & Executive Report States
  const { isInstallable, triggerInstall } = usePwaInstall();
  const [isExecutiveModalOpen, setIsExecutiveModalOpen] = useState(false);
  const [executiveModalSource, setExecutiveModalSource] = useState<'overview' | 'transactions'>('overview');

  // Bersihkan seluruh state sensitif di RAM (API key booth, password partner baru, transaksi, modal, log) saat logout / 401
  const clearOwnerSessionState = useCallback(() => {
    localStorage.removeItem('minja_owner_token');
    hasInitializedMasterRef.current = false;
    if (sessionRefreshTimerRef.current !== null) {
      clearTimeout(sessionRefreshTimerRef.current);
      sessionRefreshTimerRef.current = null;
    }
    if (activeLogKioskIdRef.current && isLogStreamingRef.current) {
      isLogStreamingRef.current = false;
      stopLogStreamRef.current(activeLogKioskIdRef.current);
    }
    activeLogKioskIdRef.current = null;
    activeLogRequestIdRef.current = null;
    setActiveLogKiosk(null);
    setLogSnapshot(null);
    setStreamLines([]);
    setIsLogStreaming(false);
    setLogStreamStopReason(null);
    setIsFetchingLogs(false);
    setToken(null);
    setPasswordInput('');
    setKiosks([]);
    setPartners([]);
    setNetworkAnalytics(null);
    setSelectedDrilldownPartner(null);
    setNetworkSessions([]);
    setTransactions([]);
    setTransactionSummary(null);
    setSelectedTxDetail(null);
    setCreatedPartnerResult(null);
    setCreatedKioskResult(null);
    setPartnerPassInput('');
    setCurrentPassword('');
    setNewPasswordInput('');
    setConfirmPasswordInput('');
    setNewCashierPin('');
    setResetPinTarget(null);
    setEditingKioskTarget(null);
    setTargetLockKiosk(null);
    setLockForceNow(false);
    setResendModalSession(null);
    setIsExecutiveModalOpen(false);
    setIsCreatePartnerModalOpen(false);
    setIsCreateKioskModalOpen(false);
    setIsLockKioskModalOpen(false);
    setIsChangePasswordOpen(false);
  }, []);

  // Tangkap event 401 Unauthorized secara terpusat & watchdog kedaluwarsa JWT proaktif
  useEffect(() => {
    const handleUnauthorized = () => {
      clearOwnerSessionState();
      setLoginError('Sesi login telah kedaluwarsa. Silakan masukkan kredensial kembali.');
    };

    window.addEventListener('minja:unauthorized', handleUnauthorized);

    // Watchdog proaktif: periksa token setiap 30 detik atau saat tab dibuka kembali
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
  }, [clearOwnerSessionState]);

  // ==========================================
  // GLOBAL FILTER JARINGAN (MULTI-TIER)
  // ==========================================
  const [globalPartnerFilter, setGlobalPartnerFilter] = useState<string>('ALL');
  const [globalKioskFilter, setGlobalKioskFilter] = useState<string>('ALL');

  // Kiosk options filtered by selected partner
  const availableKiosksForFilter = useMemo(() => {
    if (globalPartnerFilter === 'ALL') return kiosks;
    return kiosks.filter((k) => k.partnerId === globalPartnerFilter);
  }, [kiosks, globalPartnerFilter]);

  // Handle partner filter change
  const handlePartnerFilterChange = (pId: string) => {
    setGlobalPartnerFilter(pId);
    setGlobalKioskFilter('ALL');
    setSessionPage(1);
    setTxPage(1);
  };

  // ==========================================
  // 1. EXECUTIVE NETWORK ANALYTICS STATE
  // ==========================================
  const [networkPeriod, setNetworkPeriod] = useState<
    'today' | 'yesterday' | '7d' | '30d' | 'this_month' | 'last_month' | 'custom'
  >('today');
  const [customStartDate, setCustomStartDate] = useState<string>(() => getWibDateOffsetString(-7));
  const [customEndDate, setCustomEndDate] = useState<string>(() => getWibDateString());
  const [networkAnalytics, setNetworkAnalytics] = useState<NetworkFinancialAnalyticsResponse | null>(null);
  const [isAnalyticsLoading, setIsAnalyticsLoading] = useState(false);
  const [networkTrendMetric, setNetworkTrendMetric] = useState<'revenue' | 'minjaRoyalty' | 'partnerShare'>('revenue');

  // Partner search & status filter
  const [partnerSearch, setPartnerSearch] = useState('');
  const [partnerStatusFilter, setPartnerStatusFilter] = useState<'ALL' | 'ACTIVE' | 'SUSPENDED'>('ALL');

  const fetchNetworkAnalytics = useCallback(async () => {
    if (!token) return;
    if (networkPeriod === 'custom' && (!customStartDate || !customEndDate || customStartDate > customEndDate)) {
      return;
    }
    setIsAnalyticsLoading(true);
    try {
      const res = await cloudApi.getNetworkFinancialAnalytics(
        {
          period: networkPeriod,
          startDate: networkPeriod === 'custom' ? customStartDate : undefined,
          endDate: networkPeriod === 'custom' ? customEndDate : undefined,
          partnerId: globalPartnerFilter !== 'ALL' ? globalPartnerFilter : undefined,
          kioskId: globalKioskFilter !== 'ALL' ? globalKioskFilter : undefined,
        },
        token
      );
      if (res.success && res.data) {
        setNetworkAnalytics(res.data);
      }
    } catch (e) {
      console.warn('Gagal memuat network analytics:', e);
    } finally {
      setIsAnalyticsLoading(false);
    }
  }, [token, networkPeriod, customStartDate, customEndDate, globalPartnerFilter, globalKioskFilter]);

  // ==========================================
  // 2. MASTER MANAGEMENT HUB (MITRA DRILLDOWN)
  // ==========================================
  const [selectedDrilldownPartner, setSelectedDrilldownPartner] = useState<PartnerDrilldownDetails | null>(null);
  const [isDrilldownLoading, setIsDrilldownLoading] = useState(false);
  const [drilldownSubTab, setDrilldownSubTab] = useState<'booths' | 'vouchers' | 'cashiers' | 'financials' | 'passes'>('booths');

  // Hapus Booth Modal State (Putus Akses API)
  const [kioskToDelete, setKioskToDelete] = useState<KioskItem | null>(null);
  const [isDeletingKiosk, setIsDeletingKiosk] = useState(false);

  // Ubah Password Mitra Modal State
  const [editPartnerPasswordTarget, setEditPartnerPasswordTarget] = useState<PartnerItem | null>(null);
  const [newPartnerPasswordInput, setNewPartnerPasswordInput] = useState('');
  const [isUpdatingPartnerPassword, setIsUpdatingPartnerPassword] = useState(false);

  // Setting / Edit Data & Profil Mitra Modal State
  const [settingPartnerTarget, setSettingPartnerTarget] = useState<PartnerItem | null>(null);
  const [editPartnerName, setEditPartnerName] = useState('');
  const [editPartnerEmail, setEditPartnerEmail] = useState('');
  const [editPartnerPhone, setEditPartnerPhone] = useState('');
  const [editPartnerSharePct, setEditPartnerSharePct] = useState(70);
  const [editPartnerHeader, setEditPartnerHeader] = useState('');
  const [editPartnerFooter, setEditPartnerFooter] = useState('');
  const [editPartnerIsActive, setEditPartnerIsActive] = useState(true);
  const [isSavingPartnerSettings, setIsSavingPartnerSettings] = useState(false);

  // Hapus Kemitraan Mitra Modal State
  const [partnerToDelete, setPartnerToDelete] = useState<PartnerItem | null>(null);
  const [isDeletingPartner, setIsDeletingPartner] = useState(false);


  // Reset PIN Kasir Modal State
  const [resetPinTarget, setResetPinTarget] = useState<{ id: string; name: string } | null>(null);
  const [newCashierPin, setNewCashierPin] = useState('');
  const [isResettingPin, setIsResettingPin] = useState(false);

  const fetchPartnerDrilldown = async (partnerId: string) => {
    if (!token) return;
    setIsDrilldownLoading(true);
    try {
      const res = await cloudApi.getPartnerDrilldown(partnerId, token);
      if (res.success && res.data) {
        setSelectedDrilldownPartner(res.data);
      } else {
        showFeedback('error', 'Gagal memuat detail mitra');
      }
    } catch {
      showFeedback('error', 'Gagal menghubungi server');
    } finally {
      setIsDrilldownLoading(false);
    }
  };

  const handleConfirmResetPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !resetPinTarget) return;
    if (newCashierPin.length < 4) {
      showFeedback('error', 'PIN minimal 4 digit angka');
      return;
    }
    setIsResettingPin(true);
    try {
      const res = await cloudApi.resetOperatorPin(resetPinTarget.id, newCashierPin, token);
      if (res.success) {
        showFeedback('success', `PIN Kasir [${resetPinTarget.name}] berhasil diperbarui!`);
        setResetPinTarget(null);
        setNewCashierPin('');
        if (selectedDrilldownPartner) {
          fetchPartnerDrilldown(selectedDrilldownPartner.partner.id);
        }
      } else {
        showFeedback('error', res.error?.message || 'Gagal mereset PIN');
      }
    } catch {
      showFeedback('error', 'Gagal mereset PIN kasir');
    } finally {
      setIsResettingPin(false);
    }
  };

  // Toggle Voucher Mitra
  const handleTogglePartnerVoucher = async (voucherId: string, currentActive: boolean) => {
    if (!token) return;
    try {
      const res = await cloudApi.toggleOwnerVoucher(voucherId, !currentActive, token);
      if (res.success) {
        showFeedback('success', `Status voucher berhasil ${!currentActive ? 'diaktifkan' : 'dinonaktifkan'}`);
        if (selectedDrilldownPartner) {
          fetchPartnerDrilldown(selectedDrilldownPartner.partner.id);
        }
      } else {
        showFeedback('error', res.error?.message || 'Gagal mengubah status voucher');
      }
    } catch {
      showFeedback('error', 'Gagal mengubah status voucher');
    }
  };

  // Hapus Voucher Mitra
  const handleDeletePartnerVoucher = async (voucherId: string) => {
    if (!token || !window.confirm('Yakin ingin menghapus voucher ini?')) return;
    try {
      const res = await cloudApi.deleteOwnerVoucher(voucherId, token);
      if (res.success) {
        showFeedback('success', 'Voucher berhasil dihapus');
        if (selectedDrilldownPartner) {
          fetchPartnerDrilldown(selectedDrilldownPartner.partner.id);
        }
      } else {
        showFeedback('error', res.error?.message || 'Gagal menghapus voucher');
      }
    } catch {
      showFeedback('error', 'Gagal menghapus voucher');
    }
  };

  // Konfirmasi Hapus Booth & Putus Akses API
  const handleDeleteKioskConfirm = async () => {
    if (!token || !kioskToDelete) return;
    setIsDeletingKiosk(true);
    try {
      const res = await cloudApi.deleteOwnerKiosk(token, kioskToDelete.id);
      if (res.success) {
        showFeedback('success', `Booth [${kioskToDelete.code}] berhasil dihapus & akses API dicabut!`);
        setKioskToDelete(null);
        fetchAllData();
        if (selectedDrilldownPartner) {
          fetchPartnerDrilldown(selectedDrilldownPartner.partner.id);
        }
      } else {
        showFeedback('error', res.error?.message || 'Gagal menghapus booth');
      }
    } catch {
      showFeedback('error', 'Gagal menghubungi server');
    } finally {
      setIsDeletingKiosk(false);
    }
  };

  // Ubah Password Mitra
  const handleUpdatePartnerPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !editPartnerPasswordTarget) return;
    if (newPartnerPasswordInput.length < 4) {
      showFeedback('error', 'Password minimal 4 karakter');
      return;
    }
    setIsUpdatingPartnerPassword(true);
    try {
      const res = await cloudApi.updateAdminPartner(token, editPartnerPasswordTarget.id, {
        password: newPartnerPasswordInput,
      });
      if (res.success) {
        showFeedback('success', `Password mitra [${editPartnerPasswordTarget.name}] berhasil diubah!`);
        setEditPartnerPasswordTarget(null);
        setNewPartnerPasswordInput('');
        fetchAllData();
        if (selectedDrilldownPartner) {
          fetchPartnerDrilldown(selectedDrilldownPartner.partner.id);
        }
      } else {
        showFeedback('error', res.error?.message || 'Gagal mengubah password');
      }
    } catch {
      showFeedback('error', 'Gagal menghubungi server');
    } finally {
      setIsUpdatingPartnerPassword(false);
    }
  };

  // Buka Modal Setting Mitra
  const handleOpenEditPartner = (p: PartnerItem) => {
    setSettingPartnerTarget(p);
    setEditPartnerName(p.name || '');
    setEditPartnerEmail(p.email || '');
    setEditPartnerPhone(p.phone || '');
    setEditPartnerSharePct(p.revenueSharePct ?? 70);
    setEditPartnerHeader(p.receiptHeader || '');
    setEditPartnerFooter(p.receiptFooter || '');
    setEditPartnerIsActive(p.isActive !== false);
  };

  // Simpan Pengaturan Mitra
  const handleSavePartnerSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !settingPartnerTarget) return;
    if (!editPartnerName.trim()) {
      showFeedback('error', 'Nama mitra tidak boleh kosong');
      return;
    }
    if (!editPartnerEmail.trim()) {
      showFeedback('error', 'Email mitra tidak boleh kosong');
      return;
    }
    setIsSavingPartnerSettings(true);
    try {
      const res = await cloudApi.updateAdminPartner(token, settingPartnerTarget.id, {
        name: editPartnerName.trim(),
        email: editPartnerEmail.trim(),
        phone: editPartnerPhone.trim() || null,
        revenueSharePct: editPartnerSharePct,
        receiptHeader: editPartnerHeader.trim() || null,
        receiptFooter: editPartnerFooter.trim() || null,
        isActive: editPartnerIsActive,
      });
      if (res.success) {
        showFeedback('success', `Pengaturan mitra [${editPartnerName}] berhasil disimpan!`);
        setSettingPartnerTarget(null);
        fetchAllData();
        if (selectedDrilldownPartner && selectedDrilldownPartner.partner.id === settingPartnerTarget.id) {
          fetchPartnerDrilldown(settingPartnerTarget.id);
        }
      } else {
        showFeedback('error', res.error?.message || 'Gagal menyimpan pengaturan mitra');
      }
    } catch {
      showFeedback('error', 'Gagal menghubungi server');
    } finally {
      setIsSavingPartnerSettings(false);
    }
  };

  // Toggle Status Aktif / Nonaktif Mitra
  const handleTogglePartnerActive = async (partner: PartnerItem) => {
    if (!token) return;
    const newStatus = partner.isActive === false;
    try {
      const res = await cloudApi.updateAdminPartner(token, partner.id, {
        isActive: newStatus,
      });
      if (res.success) {
        showFeedback(
          'success',
          `Mitra [${partner.name}] berhasil ${newStatus ? 'diaktifkan kembali' : 'dinonaktifkan (akses login & transaksi dibekukan)'}!`
        );
        fetchAllData();
        if (selectedDrilldownPartner && selectedDrilldownPartner.partner.id === partner.id) {
          fetchPartnerDrilldown(partner.id);
        }
      } else {
        showFeedback('error', res.error?.message || 'Gagal mengubah status aktif mitra');
      }
    } catch {
      showFeedback('error', 'Gagal menghubungi server');
    }
  };

  // Konfirmasi Hapus Mitra & Kembalikan Seluruh Booth ke Pusat
  const handleDeletePartnerConfirm = async () => {
    if (!token || !partnerToDelete) return;
    setIsDeletingPartner(true);
    try {
      const res = await cloudApi.deleteAdminPartner(token, partnerToDelete.id);
      if (res.success) {
        showFeedback(
          'success',
          `Kemitraan mitra [${partnerToDelete.name}] berhasil dihapus & seluruh booth otomatis dikembalikan ke Minja Pusat!`
        );
        const deletedId = partnerToDelete.id;
        setPartnerToDelete(null);
        if (selectedDrilldownPartner && selectedDrilldownPartner.partner.id === deletedId) {
          setSelectedDrilldownPartner(null);
        }
        fetchAllData();
      } else {
        showFeedback('error', res.error?.message || 'Gagal menghapus mitra');
      }
    } catch {
      showFeedback('error', 'Gagal menghubungi server');
    } finally {
      setIsDeletingPartner(false);
    }
  };


  // ==========================================
  // 3. SESSIONS FEED WITH FULL IDENTITY
  // ==========================================
  const [networkSessions, setNetworkSessions] = useState<NetworkSessionItem[]>([]);
  const [sessionSearch, setSessionSearch] = useState('');
  const [debouncedSessionSearch, setDebouncedSessionSearch] = useState('');
  const [sessionStatus, setSessionStatus] = useState<string>('ALL');
  const [sessionPage, setSessionPage] = useState(1);
  const [sessionTotalPages, setSessionTotalPages] = useState(1);
  const [sessionTotalCount, setSessionTotalCount] = useState(0);
  const [isSessionsLoading, setIsSessionsLoading] = useState(false);

  // Debounce pencarian sesi 400ms agar tidak menembak Supabase pada setiap ketikan huruf
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSessionSearch(sessionSearch), 400);
    return () => clearTimeout(t);
  }, [sessionSearch]);

  const fetchNetworkSessions = useCallback(async () => {
    if (!token) return;
    setIsSessionsLoading(true);
    try {
      const res = await cloudApi.getNetworkSessions(
        {
          partnerId: globalPartnerFilter !== 'ALL' ? globalPartnerFilter : undefined,
          kioskId: globalKioskFilter !== 'ALL' ? globalKioskFilter : undefined,
          search: debouncedSessionSearch.trim() || undefined,
          status: sessionStatus !== 'ALL' ? sessionStatus : undefined,
          page: sessionPage,
          limit: 20,
        },
        token
      );
      if (res.success && res.data) {
        setNetworkSessions(res.data.items);
        setSessionTotalCount(res.data.total);
        setSessionTotalPages(res.data.totalPages);
      }
    } catch (e) {
      console.warn('Gagal memuat network sessions:', e);
    } finally {
      setIsSessionsLoading(false);
    }
  }, [token, globalPartnerFilter, globalKioskFilter, debouncedSessionSearch, sessionStatus, sessionPage]);

  // ==========================================
  // 4. TRANSACTIONS LEDGER (MULTI-TIER)
  // ==========================================
  const [transactions, setTransactions] = useState<CategorizedTransactionItem[]>([]);
  const [transactionTotal, setTransactionTotal] = useState<number>(0);
  const [transactionSummary, setTransactionSummary] = useState<TransactionSummaryDto | null>(null);
  const [txCategoryFilter, setTxCategoryFilter] = useState<TransactionCategory | 'ALL'>('ALL');
  const [txStatusFilter, setTxStatusFilter] = useState<TransactionStatus | 'ALL'>('ALL');
  const [txDateMode, setTxDateMode] = useState<'today' | 'monthly' | 'custom' | 'all'>('today');
  const [txSelectedDate, setTxSelectedDate] = useState<string>(() => getWibDateString());
  const [txSelectedMonth, setTxSelectedMonth] = useState<string>(() => getWibMonthString());
  const [txStartDate, setTxStartDate] = useState<string>(() => getWibDateOffsetString(-7));
  const [txEndDate, setTxEndDate] = useState<string>(() => getWibDateString());
  const [txSearchQuery, setTxSearchQuery] = useState<string>('');
  const [debouncedTxSearchQuery, setDebouncedTxSearchQuery] = useState<string>('');
  const [txPage, setTxPage] = useState<number>(1);
  const [txLimit] = useState<number>(15);
  const [txTotalPages, setTxTotalPages] = useState<number>(1);
  const [selectedTxDetail, setSelectedTxDetail] = useState<CategorizedTransactionItem | null>(null);
  const [isExportingCsv, setIsExportingCsv] = useState(false);

  // Debounce pencarian transaksi 400ms agar tidak menembak Supabase pada setiap ketikan huruf
  useEffect(() => {
    const t = setTimeout(() => setDebouncedTxSearchQuery(txSearchQuery), 400);
    return () => clearTimeout(t);
  }, [txSearchQuery]);

  const fetchTransactions = useCallback(async () => {
    if (!token) return;
    if (txDateMode === 'custom' && (!txStartDate || !txEndDate || txStartDate > txEndDate)) {
      return;
    }
    try {
      const txDateParams = {
        dateMode: txDateMode,
        selectedDate: txDateMode === 'today' ? txSelectedDate : undefined,
        selectedMonth: txDateMode === 'monthly' ? txSelectedMonth : undefined,
        startDate: txDateMode === 'custom' ? txStartDate : undefined,
        endDate: txDateMode === 'custom' ? txEndDate : undefined,
      };
      const [txRes, sumRes] = await Promise.all([
        cloudApi.getOwnerTransactions(
          {
            category: txCategoryFilter,
            status: txStatusFilter,
            ...txDateParams,
            partnerId: globalPartnerFilter !== 'ALL' ? globalPartnerFilter : undefined,
            kioskId: globalKioskFilter !== 'ALL' ? globalKioskFilter : undefined,
            search: debouncedTxSearchQuery.trim() || undefined,
            page: txPage,
            limit: txLimit,
          },
          token
        ),
        cloudApi.getOwnerTransactionSummary(
          {
            ...txDateParams,
            partnerId: globalPartnerFilter !== 'ALL' ? globalPartnerFilter : undefined,
            kioskId: globalKioskFilter !== 'ALL' ? globalKioskFilter : undefined,
          },
          token
        ),
      ]);

      if (txRes.success && txRes.data) {
        setTransactions(txRes.data.items);
        setTransactionTotal(txRes.data.total);
        setTxTotalPages(txRes.data.totalPages || Math.ceil(txRes.data.total / txLimit) || 1);
      }
      if (sumRes.success && sumRes.data) {
        setTransactionSummary(sumRes.data);
      }
    } catch (e) {
      console.warn('Gagal memuat transaksi:', e);
    }
  }, [
    token,
    txCategoryFilter,
    txStatusFilter,
    txDateMode,
    txSelectedDate,
    txSelectedMonth,
    txStartDate,
    txEndDate,
    debouncedTxSearchQuery,
    txPage,
    txLimit,
    globalPartnerFilter,
    globalKioskFilter,
  ]);

  const handleExportTransactionsCsv = async () => {
    if (txDateMode === 'custom' && (!txStartDate || !txEndDate || txStartDate > txEndDate)) {
      showFeedback('error', 'Rentang tanggal kustom tidak valid untuk ekspor CSV.');
      return;
    }
    setIsExportingCsv(true);
    try {
      const csvContent = await cloudApi.exportOwnerTransactionsCsv(
        {
          category: txCategoryFilter,
          status: txStatusFilter,
          dateMode: txDateMode,
          selectedDate: txDateMode === 'today' ? txSelectedDate : undefined,
          selectedMonth: txDateMode === 'monthly' ? txSelectedMonth : undefined,
          startDate: txDateMode === 'custom' ? txStartDate : undefined,
          endDate: txDateMode === 'custom' ? txEndDate : undefined,
          partnerId: globalPartnerFilter !== 'ALL' ? globalPartnerFilter : undefined,
          kioskId: globalKioskFilter !== 'ALL' ? globalKioskFilter : undefined,
          search: txSearchQuery.trim() || undefined,
        },
        token || undefined
      );
      if (!csvContent) {
        showFeedback('error', 'Gagal mengunduh file CSV dari server');
        return;
      }
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', `laporan_transaksi_minja_${getWibDateString()}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showFeedback('success', 'File CSV berhasil diunduh!');
    } catch {
      showFeedback('error', 'Gagal mengekspor laporan CSV');
    } finally {
      setIsExportingCsv(false);
    }
  };

  // ==========================================
  // 5. MASTER DATA FETCHING (ACTIVE-TAB AWARE, ANTI DOUBLE-FETCH & IN-FLIGHT GUARD)
  // ==========================================
  const hasInitializedMasterRef = React.useRef(false);
  const isFetchingMasterRef = React.useRef(false);
  const lastMasterFetchAtRef = React.useRef(0);

  useEffect(() => {
    if (!token) {
      hasInitializedMasterRef.current = false;
    }
  }, [token]);

  const fetchAllData = useCallback(async () => {
    if (!token || isFetchingMasterRef.current) return;
    isFetchingMasterRef.current = true;
    lastMasterFetchAtRef.current = Date.now();

    try {
      const needMasterInit = !hasInitializedMasterRef.current;
      const shouldFetchKiosks =
        needMasterInit || activeTab === 'overview' || activeTab === 'fleet' || activeTab === 'partners';
      const shouldFetchPartners =
        needMasterInit || activeTab === 'overview' || activeTab === 'partners';

      const [kiosksRes, partnersRes] = await Promise.all([
        shouldFetchKiosks ? cloudApi.getOwnerKiosks(token) : Promise.resolve(null),
        shouldFetchPartners ? cloudApi.getAdminPartners(token) : Promise.resolve(null),
      ]);

      if ((kiosksRes && !kiosksRes.success && kiosksRes.error?.code === 'UNAUTHORIZED') ||
          (partnersRes && !partnersRes.success && partnersRes.error?.code === 'UNAUTHORIZED')) {
        clearOwnerSessionState();
        setLoginError('Sesi login telah kedaluwarsa. Silakan masukkan kredensial kembali.');
        return;
      }

      if (kiosksRes && kiosksRes.success && kiosksRes.data) {
        setKiosks(kiosksRes.data);
        hasInitializedMasterRef.current = true;
      }
      if (partnersRes && partnersRes.success && partnersRes.data) {
        setPartners(partnersRes.data);
        hasInitializedMasterRef.current = true;
      }

      if (activeTab === 'overview') {
        await fetchNetworkAnalytics();
      } else if (activeTab === 'transactions') {
        await fetchTransactions();
      } else if (activeTab === 'sessions') {
        await fetchNetworkSessions();
      }
    } catch (e) {
      console.warn('Gagal memuat master data owner:', e);
    } finally {
      isFetchingMasterRef.current = false;
    }
  }, [
    token,
    activeTab,
    fetchNetworkAnalytics,
    fetchTransactions,
    fetchNetworkSessions,
  ]);

  // Polling efisien: 60 detik hanya untuk tab aktif, jeda saat tab browser tersembunyi, throttle visibilitychange >= 15s
  useEffect(() => {
    if (token) {
      fetchAllData();
      const interval = setInterval(() => {
        if (typeof document !== 'undefined' && document.hidden) return;
        fetchAllData();
      }, 60000);

      const handleVisibilityChange = () => {
        if (typeof document !== 'undefined' && !document.hidden) {
          if (Date.now() - lastMasterFetchAtRef.current >= 15000) {
            fetchAllData();
          }
        }
      };
      document.addEventListener('visibilitychange', handleVisibilityChange);

      return () => {
        clearInterval(interval);
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      };
    }
    return undefined;
  }, [token, fetchAllData]);

  useEffect(() => {
    fetchAllDataRef.current = fetchAllData;
  }, [fetchAllData]);

  // ==========================================
  // VPS-DIRECT REALTIME WEBSOCKET HUB
  // ==========================================
  const handleCommandAck = useCallback(
    (ack: PortalCommandAckEvent) => {
      const boothCode = kiosksRef.current.find((k) => k.id === ack.kioskId)?.code;
      const fb = formatCommandAckFeedback(ack, boothCode);
      showFeedback(fb.type, fb.text);

      const cmd = String(ack.command || '').toUpperCase();
      if (cmd === 'LOCK' || cmd === 'UNLOCK' || cmd === 'REFILL_PAPER') {
        const activeToken = tokenRef.current;
        if (activeToken) {
          void cloudApi.getOwnerKiosks(activeToken).then((res) => {
            if (res.success && res.data && tokenRef.current === activeToken) {
              setKiosks(res.data);
            }
          });
        }
      }
    },
    [showFeedback]
  );

  const handleSessionEvent = useCallback(
    (ev: PortalSessionEvent) => {
      const boothCode = kiosksRef.current.find((k) => k.id === ev.kioskId)?.code || 'BOOTH';
      if (ev.event === 'PAYMENT_SETTLED') {
        const amountLabel =
          typeof ev.amount === 'number' && ev.amount > 0
            ? ` Rp ${ev.amount.toLocaleString('id-ID')}`
            : '';
        showFeedback('info', `[${boothCode}] Pembayaran masuk${amountLabel}.`);
      } else {
        showFeedback('info', `[${boothCode}] Sesi foto selesai.`);
      }

      if (sessionRefreshTimerRef.current !== null) {
        clearTimeout(sessionRefreshTimerRef.current);
      }
      sessionRefreshTimerRef.current = setTimeout(() => {
        sessionRefreshTimerRef.current = null;
        if (tokenRef.current) {
          void fetchAllDataRef.current();
        }
      }, 1500);
    },
    [showFeedback]
  );

  const handleLogsSnapshot = useCallback((snap: BoothLogsSnapshotEvent) => {
    if (!activeLogKioskIdRef.current || snap.kioskId !== activeLogKioskIdRef.current) return;
    if (activeLogRequestIdRef.current && snap.requestId !== activeLogRequestIdRef.current) return;
    setLogSnapshot(snap);
    setIsFetchingLogs(false);
  }, []);

  const handleLogLine = useCallback((line: BoothLogLineEvent) => {
    if (!activeLogKioskIdRef.current || line.kioskId !== activeLogKioskIdRef.current) return;
    if (!line.entry) return;
    setStreamLines((prev) => {
      const next = [...prev, line.entry as RemoteBoothLogEntry];
      return next.length > 300 ? next.slice(next.length - 300) : next;
    });
  }, []);

  const handleLogStreamStopped = useCallback((ev: BoothLogStreamStoppedEvent) => {
    if (!activeLogKioskIdRef.current || ev.kioskId !== activeLogKioskIdRef.current) return;
    setIsLogStreaming(false);
    setLogStreamStopReason(ev.reason || 'STOPPED');
  }, []);

  const handleRealtimeError = useCallback(
    (err: { code: string; message: string }) => {
      if (err?.message) {
        showFeedback('error', err.message);
      }
    },
    [showFeedback]
  );

  const {
    wsStatus,
    liveBoothsById,
    fetchBoothLogs,
    startLogStream,
    keepaliveLogStream,
    stopLogStream,
  } = usePortalRealtime({
    token,
    enabled: Boolean(token),
    onCommandAck: handleCommandAck,
    onSessionEvent: handleSessionEvent,
    onLogsSnapshot: handleLogsSnapshot,
    onLogLine: handleLogLine,
    onLogStreamStopped: handleLogStreamStopped,
    onError: handleRealtimeError,
  });

  useEffect(() => {
    stopLogStreamRef.current = stopLogStream;
  }, [stopLogStream]);

  useEffect(() => {
    if (wsStatus !== 'connected') {
      setIsFetchingLogs(false);
      if (isLogStreamingRef.current) {
        setIsLogStreaming(false);
        setLogStreamStopReason('WS_DISCONNECTED');
      }
    }
  }, [wsStatus]);

  useEffect(() => {
    return () => {
      if (sessionRefreshTimerRef.current !== null) {
        clearTimeout(sessionRefreshTimerRef.current);
        sessionRefreshTimerRef.current = null;
      }
    };
  }, []);

  const handleOpenLiveLogs = useCallback(
    (kiosk: KioskItem) => {
      if (
        activeLogKioskIdRef.current &&
        activeLogKioskIdRef.current !== kiosk.id &&
        isLogStreamingRef.current
      ) {
        isLogStreamingRef.current = false;
        stopLogStream(activeLogKioskIdRef.current);
      }
      activeLogKioskIdRef.current = kiosk.id;
      activeLogRequestIdRef.current = null;
      setActiveLogKiosk(kiosk);
      setLogSnapshot(null);
      setStreamLines([]);
      setIsLogStreaming(false);
      setLogStreamStopReason(null);
      setIsFetchingLogs(false);
    },
    [stopLogStream]
  );

  const handleCloseLiveLogs = useCallback(() => {
    if (activeLogKioskIdRef.current && isLogStreamingRef.current) {
      isLogStreamingRef.current = false;
      stopLogStream(activeLogKioskIdRef.current);
    }
    activeLogKioskIdRef.current = null;
    activeLogRequestIdRef.current = null;
    setActiveLogKiosk(null);
    setLogSnapshot(null);
    setStreamLines([]);
    setIsLogStreaming(false);
    setLogStreamStopReason(null);
    setIsFetchingLogs(false);
  }, [stopLogStream]);

  const handleFetchBoothLogs = useCallback(
    (params: FetchBoothLogsParams): boolean => {
      activeLogRequestIdRef.current = params.requestId;
      const sent = fetchBoothLogs(params);
      if (sent) {
        setIsFetchingLogs(true);
      } else {
        setIsFetchingLogs(false);
        showFeedback('error', 'WebSocket portal belum terhubung untuk menarik log booth.');
      }
      return sent;
    },
    [fetchBoothLogs, showFeedback]
  );

  const handleStartLogStream = useCallback(
    (kioskId: string): boolean => {
      const sent = startLogStream(kioskId);
      if (sent) {
        isLogStreamingRef.current = true;
        setIsLogStreaming(true);
        setLogStreamStopReason(null);
      } else {
        showFeedback('error', 'Gagal memulai live stream — WebSocket belum terhubung.');
      }
      return sent;
    },
    [startLogStream, showFeedback]
  );

  const handleStopLogStream = useCallback(
    (kioskId: string): boolean => {
      isLogStreamingRef.current = false;
      const sent = stopLogStream(kioskId);
      setIsLogStreaming(false);
      setLogStreamStopReason('OWNER_STOPPED');
      return sent;
    },
    [stopLogStream]
  );

  // ==========================================
  // OPERATIONAL ACTION MODALS
  // ==========================================
  // Modal: Tambah Mitra
  const [isCreatePartnerModalOpen, setIsCreatePartnerModalOpen] = useState(false);
  const [partnerNameInput, setPartnerNameInput] = useState('');
  const [partnerEmailInput, setPartnerEmailInput] = useState('');
  const [partnerPassInput, setPartnerPassInput] = useState('');
  const [showCreatePartnerPass, setShowCreatePartnerPass] = useState(false);
  const [partnerPhoneInput, setPartnerPhoneInput] = useState('');
  const [partnerSharePctInput, setPartnerSharePctInput] = useState<number>(70);
  const [createPartnerError, setCreatePartnerError] = useState('');
  const [isCreatingPartner, setIsCreatingPartner] = useState(false);
  const [createdPartnerResult, setCreatedPartnerResult] = useState<{
    id: string;
    name: string;
    email: string;
    password: string;
    phone?: string | null;
    revenueSharePct: number;
  } | null>(null);

  const openCreatePartnerModal = () => {
    setPartnerNameInput('');
    setPartnerEmailInput('');
    setPartnerPassInput('');
    setShowCreatePartnerPass(false);
    setPartnerPhoneInput('');
    setPartnerSharePctInput(70);
    setCreatePartnerError('');
    setCreatedPartnerResult(null);
    setIsCreatePartnerModalOpen(true);
  };

  const closeCreatePartnerModal = () => {
    setIsCreatePartnerModalOpen(false);
    setCreatedPartnerResult(null);
    setPartnerPassInput('');
    setShowCreatePartnerPass(false);
    setCreatePartnerError('');
  };

  const formatWhatsAppNumber = (raw?: string | null): string => {
    const digits = String(raw || '').replace(/\D/g, '');
    if (!digits) return '';
    if (digits.startsWith('0')) return `62${digits.slice(1)}`;
    if (digits.startsWith('8')) return `62${digits}`;
    return digits;
  };

  const buildPartnerHandoverText = (p: {
    name: string;
    email: string;
    password: string;
    revenueSharePct: number;
  }) => {
    const royaltyPct = 100 - p.revenueSharePct;
    return [
      `Halo *${p.name}*,`,
      `Akun Portal Mitra MinjaPhotobooth Anda telah aktif!`,
      ``,
      `🔗 *Portal Mitra:* https://rich.minja.my.id/partner`,
      `📧 *Email Login:* ${p.email}`,
      `🔑 *Password Awal:* ${p.password}`,
      `📊 *Bagi Hasil:* Mitra ${p.revenueSharePct}% • Royalty Minja ${royaltyPct}%`,
      ``,
      `Demi keamanan, silakan segera ubah password setelah login pertama di menu Pengaturan Akun.`,
    ].join('\n');
  };

  const handleCreatePartner = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setCreatePartnerError('');

    const cleanName = partnerNameInput.trim();
    const cleanEmail = partnerEmailInput.trim().toLowerCase();
    const cleanPass = partnerPassInput;
    const cleanPhone = partnerPhoneInput.trim();
    const safeShare = Math.max(0, Math.min(100, Math.round(Number(partnerSharePctInput) || 0)));

    if (cleanName.length < 2) {
      setCreatePartnerError('Nama mitra minimal 2 karakter.');
      return;
    }
    if (cleanPass.length < 6) {
      setCreatePartnerError('Password login minimal 6 karakter.');
      return;
    }

    setIsCreatingPartner(true);
    try {
      const res = await cloudApi.createAdminPartner(token, {
        name: cleanName,
        email: cleanEmail,
        password: cleanPass,
        phone: cleanPhone || undefined,
        revenueSharePct: safeShare,
      });
      if (res.success && res.data) {
        setCreatedPartnerResult({
          id: res.data.id,
          name: res.data.name || cleanName,
          email: res.data.email || cleanEmail,
          password: cleanPass,
          phone: res.data.phone ?? (cleanPhone || null),
          revenueSharePct: res.data.revenueSharePct ?? safeShare,
        });
        showFeedback('success', `Mitra [${cleanName}] berhasil didaftarkan!`);
        setPartnerNameInput('');
        setPartnerEmailInput('');
        setPartnerPassInput('');
        setPartnerPhoneInput('');
        setPartnerSharePctInput(70);
        fetchAllData();
      } else {
        const msg = (!res.success && res.error?.message) || 'Gagal mendaftarkan mitra';
        setCreatePartnerError(msg);
        showFeedback('error', msg);
      }
    } catch {
      setCreatePartnerError('Gagal menghubungi server. Coba lagi beberapa saat.');
      showFeedback('error', 'Gagal menghubungi server');
    } finally {
      setIsCreatingPartner(false);
    }
  };

  // Modal: Tambah Booth Baru
  const [isCreateKioskModalOpen, setIsCreateKioskModalOpen] = useState(false);
  const [kioskNameInput, setKioskNameInput] = useState('');
  const [kioskLocationInput, setKioskLocationInput] = useState('');
  const [kioskCodeInput, setKioskCodeInput] = useState('');
  const kioskCapacityInput = 400;
  const [kioskPartnerIdInput, setKioskPartnerIdInput] = useState<string>('');
  const [kioskInitialLocked, setKioskInitialLocked] = useState(false);
  const [kioskInitialLockReason, setKioskInitialLockReason] = useState('Persiapan & instalasi booth baru');
  const [createKioskError, setCreateKioskError] = useState('');
  const [isCreatingKiosk, setIsCreatingKiosk] = useState(false);
  const [createdKioskResult, setCreatedKioskResult] = useState<KioskItem | null>(null);

  const nextAutoKioskCode = useMemo(() => {
    const existingCodes = new Set(kiosks.map((k) => k.code.trim().toUpperCase()));
    let seq = kiosks.length + 1;
    let candidate = `MJA-${String(seq).padStart(2, '0')}`;
    while (existingCodes.has(candidate)) {
      seq++;
      candidate = `MJA-${String(seq).padStart(2, '0')}`;
    }
    return candidate;
  }, [kiosks]);

  const normalizedKioskCodeInput = kioskCodeInput.trim().toUpperCase();
  const isDuplicateKioskCode = useMemo(() => {
    if (!normalizedKioskCodeInput) return false;
    return kiosks.some((k) => k.code.trim().toUpperCase() === normalizedKioskCodeInput);
  }, [kiosks, normalizedKioskCodeInput]);

  const openCreateKioskModal = (preservePartnerId?: string) => {
    setCreatedKioskResult(null);
    setCreateKioskError('');
    setKioskNameInput('');
    setKioskLocationInput('');
    setKioskCodeInput('');
    setKioskInitialLocked(false);
    setKioskInitialLockReason('Persiapan & instalasi booth baru');
    if (preservePartnerId !== undefined) {
      setKioskPartnerIdInput(preservePartnerId);
    } else {
      setKioskPartnerIdInput(globalPartnerFilter !== 'ALL' ? globalPartnerFilter : '');
    }
    setIsCreateKioskModalOpen(true);
  };

  const buildBoothActivationGuideText = (k: KioskItem) => {
    const partnerName = partners.find((p) => p.id === k.partnerId)?.name || 'Pusat Minja (Direct)';
    const lines = [
      `🖥️ *Panduan Aktivasi Booth MinjaPhotobooth*`,
      ``,
      `• *Kode Booth:* ${k.code}`,
      `• *Nama Booth:* ${k.name}`,
      `• *Lokasi:* ${k.location}`,
      `• *Mitra:* ${partnerName}`,
      `• *Status Awal:* ${k.isLocked ? 'Terkunci / Persiapan' : 'Aktif / Siap Pakai'}`,
      ``,
      `🔑 *BOOTH API KEY (1 Key = 1 PC Fisik):*`,
      `${k.apiKey}`,
      ``,
      `📋 *Langkah Aktivasi di PC Booth:*`,
      `1. Buka aplikasi desktop *Minja Photobooth* (minja-app).`,
      `2. Tempel API Key di atas pada *Layar Aktivasi* (atau Admin → Integrasi API).`,
      `3. Identitas booth, penyimpanan galeri R2, & QRIS DOKU otomatis terhubung.`,
    ];
    if (k.isLocked) {
      lines.push(``, `⚠️ _Catatan: Booth disetel Terkunci (Persiapan). Hubungi Owner untuk membuka kunci saat siap beroperasi._`);
    }
    return lines.join('\n');
  };

  // Modal: Edit Booth & Re-assign Mitra
  const [editingKioskTarget, setEditingKioskTarget] = useState<KioskItem | null>(null);
  const [editKioskName, setEditKioskName] = useState('');
  const [editKioskLocation, setEditKioskLocation] = useState('');
  const [editKioskCapacity, setEditKioskCapacity] = useState(400);
  const [editKioskPartnerId, setEditKioskPartnerId] = useState('');
  const [isUpdatingKiosk, setIsUpdatingKiosk] = useState(false);

  const handleOpenEditKiosk = (k: KioskItem) => {
    setEditingKioskTarget(k);
    setEditKioskName(k.name);
    setEditKioskLocation(k.location);
    setEditKioskCapacity(k.paperRollCapacity || 400);
    setEditKioskPartnerId(k.partnerId || '');
  };

  const handleSaveEditKiosk = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !editingKioskTarget) return;
    setIsUpdatingKiosk(true);
    try {
      const res = await cloudApi.updateOwnerKiosk(token, editingKioskTarget.id, {
        name: editKioskName.trim(),
        location: editKioskLocation.trim(),
        paperRollCapacity: editKioskCapacity,
        partnerId: editKioskPartnerId || null,
      });
      if (res.success) {
        showFeedback('success', `Booth [${editingKioskTarget.code}] berhasil diperbarui.`);
        setEditingKioskTarget(null);
        fetchAllData();
      } else {
        showFeedback('error', res.error?.message || 'Gagal memperbarui booth');
      }
    } catch {
      showFeedback('error', 'Gagal menghubungi server');
    } finally {
      setIsUpdatingKiosk(false);
    }
  };

  const handleCopyKioskValue = async (val: string, label: string) => {
    const ok = await copyToClipboard(val);
    showFeedback(ok ? 'success' : 'error', ok ? `${label} disalin ke clipboard!` : `Gagal menyalin ${label}.`);
  };

  const handleCreateKiosk = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setCreateKioskError('');

    if (isDuplicateKioskCode) {
      setCreateKioskError(`Kode booth "${normalizedKioskCodeInput}" sudah terdaftar. Gunakan kode lain atau kosongkan untuk kode otomatis.`);
      return;
    }

    setIsCreatingKiosk(true);
    try {
      const res = await cloudApi.createOwnerKiosk(token, {
        name: kioskNameInput.trim(),
        location: kioskLocationInput.trim(),
        code: normalizedKioskCodeInput || undefined,
        paperRollCapacity: kioskCapacityInput,
        partnerId: kioskPartnerIdInput || null,
        isLocked: kioskInitialLocked,
        lockReason: kioskInitialLocked ? kioskInitialLockReason.trim() || undefined : undefined,
      });
      if (res.success && res.data) {
        setCreatedKioskResult(res.data);
        showFeedback('success', `Booth [${res.data.code}] ${res.data.name} berhasil didaftarkan!`);
        setKioskNameInput('');
        setKioskLocationInput('');
        setKioskCodeInput('');
        fetchAllData();
      } else {
        const errMsg = (!res.success && res.error?.message) || 'Gagal mendaftarkan booth';
        setCreateKioskError(errMsg);
        showFeedback('error', errMsg);
      }
    } catch {
      setCreateKioskError('Gagal menghubungi server. Coba lagi beberapa saat.');
      showFeedback('error', 'Gagal mendaftarkan booth');
    } finally {
      setIsCreatingKiosk(false);
    }
  };



  // Modal: Lock / Unlock Booth
  const [isLockKioskModalOpen, setIsLockKioskModalOpen] = useState(false);
  const [targetLockKiosk, setTargetLockKiosk] = useState<KioskItem | null>(null);
  const [lockReasonInput, setLockReasonInput] = useState('Pengisian ulang kertas / pemeliharaan');
  const [lockForceNow, setLockForceNow] = useState(false);
  const [isSubmittingLock, setIsSubmittingLock] = useState(false);

  const handleConfirmLockKiosk = async () => {
    if (!token || !targetLockKiosk) return;
    setIsSubmittingLock(true);
    try {
      const res = await cloudApi.toggleOwnerKioskLock(
        token,
        targetLockKiosk.id,
        true,
        lockReasonInput,
        lockForceNow
      );
      if (res.success) {
        const deliveryHint = res.data?.deliveredRealtime
          ? ' Perintah dikirim realtime via WS.'
          : ' Booth offline — diterapkan saat online kembali.';
        showFeedback('success', `Booth [${targetLockKiosk.code}] berhasil dikunci.${deliveryHint}`);
        setIsLockKioskModalOpen(false);
        setTargetLockKiosk(null);
        setLockForceNow(false);
        fetchAllData();
      } else {
        showFeedback('error', res.error?.message || 'Gagal mengunci booth');
      }
    } catch {
      showFeedback('error', 'Gagal mengunci booth');
    } finally {
      setIsSubmittingLock(false);
    }
  };

  const handleUnlockKiosk = async (kioskId: string, kioskCode: string) => {
    if (!token) return;
    try {
      const res = await cloudApi.toggleOwnerKioskLock(token, kioskId, false);
      if (res.success) {
        const deliveryHint = res.data?.deliveredRealtime
          ? ' Perintah dikirim realtime via WS.'
          : ' Booth offline — disinkronkan saat online kembali.';
        showFeedback('success', `Booth [${kioskCode}] berhasil dibuka kembali.${deliveryHint}`);
        fetchAllData();
      } else {
        showFeedback('error', res.error?.message || 'Gagal membuka kunci booth');
      }
    } catch {
      showFeedback('error', 'Gagal membuka kunci booth');
    }
  };

  // Reset Status Cloud Booth
  const handleRemoteResetKiosk = async (kioskId: string, kioskCode: string) => {
    if (!token || !window.confirm(`Reset catatan status Cloud untuk booth [${kioskCode}] ke ONLINE standby?\n\nCatatan: Aksi ini membersihkan catatan sesi macet di database Cloud (tidak me-restart layar booth fisik).`)) return;
    try {
      const res = await cloudApi.remoteResetKioskSession(kioskId, token);
      if (res.success) {
        showFeedback('success', `Status Cloud booth [${kioskCode}] berhasil disinkronkan ke standby.`);
        fetchAllData();
      } else {
        showFeedback('error', res.error?.message || 'Gagal mereset status Cloud booth');
      }
    } catch {
      showFeedback('error', 'Gagal mereset status Cloud booth');
    }
  };

  // Rotasi API Key
  const handleRotateApiKey = async (kioskId: string, kioskCode: string) => {
    if (!token || !window.confirm(`Rotasi API Key untuk booth [${kioskCode}]? Komputer booth harus diupdate dengan key baru.`)) return;
    try {
      const res = await cloudApi.rotateOwnerKioskApiKey(token, kioskId);
      if (res.success && res.data) {
        const copied = await copyToClipboard(res.data.apiKey);
        showFeedback(
          'success',
          copied
            ? `API Key [${kioskCode}] berhasil dirotasi & disalin ke clipboard!`
            : `API Key [${kioskCode}] berhasil dirotasi: ${res.data.apiKey}`
        );
        fetchAllData();
      } else {
        showFeedback('error', !res.success ? res.error?.message || 'Gagal rotasi API Key' : 'Gagal rotasi API Key');
      }
    } catch {
      showFeedback('error', 'Gagal rotasi API Key');
    }
  };

  const handleResetHardware = async (kioskId: string, kioskCode: string) => {
    if (!token || !window.confirm(`Lepas ikatan perangkat fisik (Hardware ID) untuk booth [${kioskCode}]?\n\nKunci API booth ini nantinya bisa diaktivasi pada komputer booth baru.`)) return;
    try {
      const res = await cloudApi.resetOwnerKioskHardware(token, kioskId);
      if (res.success) {
        showFeedback('success', `Ikatan perangkat fisik booth [${kioskCode}] berhasil dilepas!`);
        fetchAllData();
      } else {
        showFeedback('error', res.error?.message || 'Gagal melepas ikatan hardware');
      }
    } catch {
      showFeedback('error', 'Koneksi ke backend gagal');
    }
  };

  // Modal Ubah Password Super Admin
  const [isChangePasswordOpen, setIsChangePasswordOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPasswordInput, setNewPasswordInput] = useState('');
  const [confirmPasswordInput, setConfirmPasswordInput] = useState('');
  const [changePasswordError, setChangePasswordError] = useState('');
  const [isChangingPassword, setIsChangingPassword] = useState(false);

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    if (newPasswordInput.length < 6) {
      setChangePasswordError('Password baru minimal harus 6 karakter.');
      return;
    }
    if (newPasswordInput !== confirmPasswordInput) {
      setChangePasswordError('Konfirmasi password baru tidak cocok.');
      return;
    }
    setIsChangingPassword(true);
    setChangePasswordError('');
    try {
      const res = await cloudApi.changePassword(token, currentPassword, newPasswordInput);
      if (res.success) {
        showFeedback('success', 'Password Super Admin berhasil diubah!');
        setIsChangePasswordOpen(false);
        setCurrentPassword('');
        setNewPasswordInput('');
        setConfirmPasswordInput('');
      } else {
        setChangePasswordError(res.error?.message || 'Gagal mengubah password');
      }
    } catch {
      setChangePasswordError('Gagal menghubungi server');
    } finally {
      setIsChangingPassword(false);
    }
  };

  // Resend Soft File Email
  const [resendModalSession, setResendModalSession] = useState<{ id: string; code: string } | null>(null);
  const [targetEmail, setTargetEmail] = useState('');
  const [isResendingEmail, setIsResendingEmail] = useState(false);

  const handleResendEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !resendModalSession) return;
    setIsResendingEmail(true);
    try {
      const res = await cloudApi.ownerResendEmail(resendModalSession.id, targetEmail, token);
      if (res.success) {
        showFeedback('success', `Soft file berhasil dikirim ke ${targetEmail}`);
        setResendModalSession(null);
        setTargetEmail('');
      } else {
        showFeedback('error', res.error?.message || 'Gagal mengirim email');
      }
    } catch {
      showFeedback('error', 'Gagal mengirim email');
    } finally {
      setIsResendingEmail(false);
    }
  };

  // Login Super Admin Handler (Username & Password)
  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!usernameInput.trim()) {
      setLoginError('Masukkan Username atau Email Super Admin.');
      return;
    }
    if (!passwordInput || passwordInput.trim().length < 4) {
      setLoginError('Masukkan Password Super Admin (minimal 4 karakter).');
      return;
    }
    setIsLoggingIn(true);
    setLoginError('');
    try {
      const res = await cloudApi.loginAdmin(usernameInput.trim(), passwordInput.trim());
      if (res.success && res.data) {
        localStorage.setItem('minja_owner_token', res.data.token);
        setToken(res.data.token);
        setUsernameInput('');
        setPasswordInput('');
      } else {
        const errMsg = !res.success ? res.error?.message : 'Username atau password tidak valid.';
        setLoginError(errMsg || 'Username atau password tidak valid.');
      }
    } catch {
      setLoginError('Gagal menghubungi node server booth.');
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    const activeToken = token;
    clearOwnerSessionState();
    if (activeToken) {
      await cloudApi.logoutAdmin(activeToken);
    }
    showFeedback('success', 'Sesi Master Command Console telah diakhiri.');
  };

  // Helper Warna Kategori Transaksi
  const getCategoryBadgeInfo = (cat: TransactionCategory) => {
    switch (cat) {
      case 'QRIS':
        return { label: 'QRIS (DOKU)', icon: Smartphone, bg: 'bg-violet-500/15 text-violet-300 border-violet-500/30' };
      case 'CASH_DESK':
        return { label: 'Tunai Kasir', icon: Banknote, bg: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' };
      case 'CASH_PASSCODE':
        return { label: 'Kode Akses (PASS)', icon: KeyRound, bg: 'bg-amber-500/15 text-amber-300 border-amber-500/30' };
      case 'EXTRA_PRINTS':
        return { label: 'Cetak Tambahan', icon: Printer, bg: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30' };
      case 'VOUCHER_PROMO':
        return { label: 'Diskon Voucher', icon: Ticket, bg: 'bg-rose-500/15 text-rose-300 border-rose-500/30' };
      default:
        return { label: 'Lainnya', icon: Layers, bg: 'bg-slate-500/15 text-slate-300 border-slate-500/30' };
    }
  };

  // ==========================================
  // VIEW: LOGIN SCREEN (EXECUTIVE ENTERPRISE COMMAND GATEWAY)
  // ==========================================
  if (!token) {
    return (
      <div className="min-h-screen bg-slate-950 flex flex-col justify-center items-center p-4 relative overflow-hidden selection:bg-indigo-500 selection:text-white">
        {/* Subtle Ambient Radial Backdrops */}
        <div className="absolute top-1/4 -left-32 w-96 h-96 bg-indigo-600/15 rounded-full blur-[128px] pointer-events-none" />
        <div className="absolute bottom-1/4 -right-32 w-96 h-96 bg-purple-600/10 rounded-full blur-[128px] pointer-events-none" />

        <div className="w-full max-w-md bg-slate-900/90 backdrop-blur-2xl border border-slate-800/90 rounded-3xl p-6 sm:p-8 shadow-2xl space-y-6 relative z-10">
          {/* Header Security Status Badge */}
          <div className="flex items-center justify-between border-b border-slate-800/80 pb-4">
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <span className="text-[10px] font-mono uppercase tracking-wider text-emerald-400 font-bold">
                ROOT AUTHORITY GATEWAY
              </span>
            </div>
            <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-indigo-500/10 text-indigo-300 border border-indigo-500/20 font-bold">
              TIER-0 ACTIVE
            </span>
          </div>

          {/* Central Logo & Console Title */}
          <div className="text-center space-y-2">
            <div className="w-16 h-16 rounded-3xl bg-gradient-to-tr from-indigo-600 via-indigo-500 to-indigo-400 text-white mx-auto flex items-center justify-center shadow-xl shadow-indigo-600/30 border border-indigo-400/30">
              <ShieldCheck className="w-8 h-8" />
            </div>
            <h1 className="text-xl font-black text-white tracking-tight">MINJA EXECUTIVE HUB</h1>
            <p className="text-xs text-slate-400">
              Super Admin Network Control & Master Franchise Console
            </p>
          </div>

          {/* Credential Authority Card */}
          <div className="p-3.5 rounded-2xl bg-slate-950/80 border border-slate-800 space-y-2 text-xs">
            <div className="flex items-center justify-between text-slate-400 text-[11px]">
              <span>Tingkat Otoritas:</span>
              <span className="font-bold text-amber-300 flex items-center gap-1">
                <span>👑 Super Administrator</span>
              </span>
            </div>
            <div className="flex items-center justify-between text-slate-400 text-[11px]">
              <span>Protokol Keamanan:</span>
              <span className="text-indigo-300 text-[10px]">Terenkripsi • Akses Aman</span>
            </div>
          </div>

          {/* Form Login */}
          <form onSubmit={handleLoginSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-[11px] uppercase tracking-wider font-bold text-slate-400 flex items-center justify-between">
                <span>Username atau Email</span>
              </label>

              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-500">
                  <User className="w-4 h-4 text-indigo-400" />
                </div>
                <input
                  type="text"
                  autoFocus
                  value={usernameInput}
                  onChange={(e) => setUsernameInput(e.target.value)}
                  placeholder="Masukkan username admin..."
                  className="w-full bg-slate-950 border border-slate-800 rounded-2xl pl-10 pr-4 py-3 text-sm text-white placeholder-slate-600 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 font-mono tracking-wide transition shadow-inner"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] uppercase tracking-wider font-bold text-slate-400 flex items-center justify-between">
                <span>Password Super Admin</span>
              </label>

              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-500">
                  <Lock className="w-4 h-4 text-indigo-400" />
                </div>
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  placeholder="Masukkan password admin..."
                  className="w-full bg-slate-950 border border-slate-800 rounded-2xl pl-10 pr-11 py-3 text-sm text-white placeholder-slate-600 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 font-mono tracking-wider transition shadow-inner"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-slate-500 hover:text-slate-300 transition cursor-pointer"
                  title={showPassword ? 'Sembunyikan' : 'Tampilkan'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>

              {loginError && (
                <div className="flex items-center gap-1.5 text-rose-400 text-xs font-semibold pt-1">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>{loginError}</span>
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={isLoggingIn || !usernameInput.trim() || passwordInput.length < 4}
              className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-indigo-600 via-indigo-500 to-indigo-600 hover:from-indigo-500 hover:to-indigo-400 disabled:opacity-40 text-white font-black text-sm shadow-xl shadow-indigo-600/30 active:scale-[0.98] transition-all flex items-center justify-center gap-2 cursor-pointer border border-indigo-400/20"
            >
              {isLoggingIn ? (
                <div className="flex items-center gap-2">
                  <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  <span>Mengautentikasi Kredensial...</span>
                </div>
              ) : (
                <>
                  <Lock className="w-4 h-4" />
                  <span>Masuk ke Super Admin Console</span>
                </>
              )}
            </button>
          </form>

          {/* Security Footnote */}
          <div className="pt-2 border-t border-slate-800/80 text-center space-y-1">
            <p className="text-[10px] text-slate-500">
              MinjaPhotobooth Enterprise Platform v2.4 • Secured Node
            </p>
            <p className="text-[9px] text-slate-600 font-mono">
              Audit logging aktif. Seluruh upaya autentikasi dicatat secara permanen.
            </p>
          </div>
        </div>
      </div>
    );
  }

  // ==========================================
  // NAVIGATION MENU DEFINITION (5 TABS)
  // ==========================================
  const navTabs = [
    {
      group: 'RINGKASAN & BISNIS',
      items: [
        { id: 'overview' as const, label: 'Executive Command', icon: Layers, badge: undefined },
        { id: 'transactions' as const, label: 'Ledger Transaksi', icon: Receipt, badge: transactionTotal },
      ],
    },
    {
      group: 'JARINGAN & FRANCHISE',
      items: [
        { id: 'partners' as const, label: 'Master Mitra', icon: Building2, badge: partners.length },
        {
          id: 'fleet' as const,
          label: 'Booth',
          icon: Monitor,
          badge: kiosks.filter(
            (k) =>
              Boolean(liveBoothsById[k.id]?.online) ||
              k.status === 'ONLINE' ||
              k.status === 'IN_SESSION' ||
              k.status === 'PRINTING'
          ).length,
        },
      ],
    },
    {
      group: 'MONITORING REAL-TIME',
      items: [
        { id: 'sessions' as const, label: 'Sesi Jaringan', icon: Clock, badge: sessionTotalCount },
      ],
    },
    {
      group: 'SISTEM & KEAMANAN',
      items: [
        { id: 'system' as const, label: 'Pengaturan & Audit', icon: Settings, badge: undefined },
      ],
    },
  ];

  // Helper Status Counts (merge realtime WS presence)
  const onlineKiosksCount = kiosks.filter(
    (k) =>
      Boolean(liveBoothsById[k.id]?.online) ||
      k.status === 'ONLINE' ||
      k.status === 'IN_SESSION' ||
      k.status === 'PRINTING'
  ).length;
  const lockedKiosksCount = kiosks.filter((k) => k.isLocked || k.status === 'MAINTENANCE').length;
  const offlineKiosksCount = kiosks.filter(
    (k) => !liveBoothsById[k.id]?.online && k.status === 'OFFLINE'
  ).length;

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

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 font-sans antialiased selection:bg-indigo-500 selection:text-white">
      {/* ========================================================= */}
      {/* TOAST FEEDBACK NOTIFICATION                               */}
      {/* ========================================================= */}
      {feedbackMsg && (
        <div
          className={`fixed top-4 right-4 z-[60] max-w-sm px-4 py-3 rounded-2xl shadow-2xl border text-xs font-bold flex items-center gap-2.5 transition-all ${
            feedbackMsg.type === 'success'
              ? 'bg-emerald-950/95 border-emerald-500/50 text-emerald-200'
              : feedbackMsg.type === 'info'
              ? 'bg-cyan-950/95 border-cyan-500/50 text-cyan-100'
              : 'bg-rose-950/95 border-rose-500/50 text-rose-200'
          }`}
        >
          {feedbackMsg.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : feedbackMsg.type === 'info' ? (
            <Activity className="w-4 h-4 text-cyan-400 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          )}
          <span>{feedbackMsg.text}</span>
        </div>
      )}

      {/* ========================================================= */}
      {/* DESKTOP FIXED SIDEBAR (WIDESCREEN OBSIDIAN GLASS)         */}
      {/* ========================================================= */}
      {deviceMode === 'desktop' ? (
        <div className="flex min-h-screen">
          <aside className="w-72 shrink-0 border-r border-slate-800/80 bg-slate-900/70 backdrop-blur-2xl p-5 flex flex-col justify-between fixed inset-y-0 left-0 z-30 overflow-y-auto">
            <div className="space-y-6">
              {/* Brand & Live Indicator */}
              <div className="flex items-center justify-between pb-4 border-b border-slate-800/80">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-indigo-600 to-indigo-400 text-white flex items-center justify-center font-black shadow-lg shadow-indigo-500/25">
                    M
                  </div>
                  <div>
                    <h2 className="text-sm font-black tracking-tight text-white">SUPER ADMIN</h2>
                    <span className="text-[10px] text-indigo-400 font-mono font-semibold">Minja Network Hub</span>
                  </div>
                </div>

                <div
                  className={`flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[10px] font-bold shrink-0 ${wsBadgeMeta.wrapper}`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${wsBadgeMeta.dot}`} />
                  <span>{wsBadgeMeta.label}</span>
                </div>
              </div>

              {/* GLOBAL NETWORK MULTI-TIER FILTER */}
              <div className="p-3.5 rounded-2xl bg-slate-950/70 border border-slate-800/90 space-y-2.5">
                <div className="flex items-center justify-between text-[10px] uppercase font-bold text-slate-400 tracking-wider">
                  <span className="flex items-center gap-1">
                    <Filter className="w-3 h-3 text-indigo-400" /> Filter Jaringan
                  </span>
                  {(globalPartnerFilter !== 'ALL' || globalKioskFilter !== 'ALL') && (
                    <button
                      onClick={() => {
                        setGlobalPartnerFilter('ALL');
                        setGlobalKioskFilter('ALL');
                        setSessionPage(1);
                        setTxPage(1);
                      }}
                      className="text-indigo-400 hover:text-indigo-300 text-[9px] font-bold cursor-pointer"
                    >
                      Reset
                    </button>
                  )}
                </div>

                <div>
                  <label className="text-[10px] text-slate-500 block mb-1">Pilih Mitra:</label>
                  <select
                    value={globalPartnerFilter}
                    onChange={(e) => handlePartnerFilterChange(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-800 rounded-xl px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-indigo-500 cursor-pointer"
                  >
                    <option value="ALL">Semua Mitra ({partners.length})</option>
                    {partners.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-[10px] text-slate-500 block mb-1">Pilih Booth:</label>
                  <select
                    value={globalKioskFilter}
                    onChange={(e) => {
                      setGlobalKioskFilter(e.target.value);
                      setSessionPage(1);
                      setTxPage(1);
                    }}
                    className="w-full bg-slate-900 border border-slate-800 rounded-xl px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-indigo-500 cursor-pointer"
                  >
                    <option value="ALL">Semua Booth ({availableKiosksForFilter.length})</option>
                    {availableKiosksForFilter.map((k) => (
                      <option key={k.id} value={k.id}>
                        [{k.code}] {k.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* NAVIGATION MENU */}
              <nav className="space-y-4">
                {navTabs.map((group, idx) => (
                  <div key={idx} className="space-y-1">
                    <div className="text-[10px] uppercase font-bold text-slate-400 tracking-wider px-2">
                      {group.group}
                    </div>
                    {group.items.map((tab) => {
                      const Icon = tab.icon;
                      const isActive = activeTab === tab.id;
                      return (
                        <button
                          key={tab.id}
                          onClick={() => {
                            setActiveTab(tab.id);
                            setSelectedDrilldownPartner(null);
                          }}
                          className={`w-full py-2.5 px-3 rounded-xl text-xs font-bold flex items-center justify-between transition-all cursor-pointer ${isActive
                            ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-600/30'
                            : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
                            }`}
                        >
                          <div className="flex items-center gap-2.5">
                            <Icon className={`w-4 h-4 ${isActive ? 'text-white' : 'text-slate-400'}`} />
                            <span>{tab.label}</span>
                          </div>
                          {tab.badge !== undefined && (
                            <span
                              className={`text-[10px] font-mono px-2 py-0.5 rounded-full ${isActive ? 'bg-white/20 text-white' : 'bg-slate-800 text-slate-400'
                                }`}
                            >
                              {tab.badge}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                ))}
              </nav>
            </div>

            {/* SIDEBAR FOOTER (DEVICE SWITCHER, PWA & LOGOUT) */}
            <div className="pt-4 border-t border-slate-800/80 space-y-3">
              {isInstallable && (
                <button
                  type="button"
                  onClick={triggerInstall}
                  className="w-full py-2 px-3 rounded-xl bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-500 hover:to-purple-500 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-lg shadow-indigo-600/30 transition cursor-pointer"
                >
                  <Smartphone className="w-4 h-4" />
                  <span>Pasang Aplikasi (PWA)</span>
                </button>
              )}

              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <LiveWibClock showSuffix className="flex items-center gap-1 font-mono" />
                <span className="text-[10px] px-2 py-0.5 rounded-md bg-slate-800 text-slate-400">Cloud Hub</span>
              </div>

              {/* Device Mode Switcher */}
              <div className="flex items-center justify-between p-1.5 rounded-xl bg-slate-950/80 border border-slate-800 text-[11px]">
                <button
                  onClick={() => switchDeviceMode('desktop')}
                  className={`flex-1 py-1 rounded-lg text-center font-bold transition-all cursor-pointer ${devicePref === 'desktop' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'
                    }`}
                >
                  Desktop
                </button>
                <button
                  onClick={() => switchDeviceMode('mobile')}
                  className={`flex-1 py-1 rounded-lg text-center font-bold transition-all cursor-pointer ${devicePref === 'mobile' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'
                    }`}
                >
                  Mobile
                </button>
                <button
                  onClick={() => switchDeviceMode('auto')}
                  className={`flex-1 py-1 rounded-lg text-center font-bold transition-all cursor-pointer ${devicePref === 'auto' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'
                    }`}
                >
                  Auto
                </button>
              </div>

              <button
                onClick={handleLogout}
                className="w-full py-2 px-3 rounded-xl bg-slate-800/70 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer border border-transparent hover:border-rose-500/30"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Keluar Portal</span>
              </button>
            </div>
          </aside>

          {/* MAIN CONTENT AREA FOR DESKTOP (WIDESCREEN 1700PX) */}
          <main className="flex-1 ml-72 p-6 sm:p-8 max-w-[1700px] w-full min-h-screen overflow-x-hidden space-y-6">
            {renderTabContent()}
          </main>
        </div>
      ) : (
        /* ========================================================= */
        /* MOBILE VIEW LAYOUT (STREAMLINED FOR SMARTPHONE)           */
        /* ========================================================= */
        <div className="min-h-screen pb-28">
          {/* Mobile Sticky Header */}
          <header className="sticky top-0 z-40 bg-slate-900/90 backdrop-blur-xl border-b border-slate-800 p-3.5 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-indigo-600 text-white flex items-center justify-center font-black text-sm">
                M
              </div>
              <div>
                <h1 className="text-xs font-black text-white">SUPER ADMIN</h1>
                <span className="text-[9px] text-indigo-400 font-mono">Minja Network Hub</span>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <div
                className={`flex items-center gap-1 px-2 py-0.5 rounded-full border text-[9px] font-bold shrink-0 ${wsBadgeMeta.wrapper}`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${wsBadgeMeta.dot}`} />
                <span>{wsBadgeMeta.label}</span>
              </div>
              {isInstallable && (
                <button
                  type="button"
                  onClick={triggerInstall}
                  className="px-2 py-1 rounded-lg bg-gradient-to-r from-indigo-600 to-purple-600 text-white font-bold text-[10px] flex items-center gap-1 shadow-sm"
                >
                  <Smartphone className="w-3 h-3" />
                  <span>Install</span>
                </button>
              )}
              <button
                onClick={() => setIsChangePasswordOpen(true)}
                className="p-1.5 rounded-lg bg-slate-800 border border-slate-700 text-amber-400 hover:text-amber-300"
                title="Ganti Password Super Admin"
              >
                <KeyRound className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() =>
                  switchDeviceMode(
                    devicePref === 'auto' ? 'desktop' : devicePref === 'desktop' ? 'mobile' : 'auto'
                  )
                }
                className="px-2 py-1 rounded-lg bg-slate-800 border border-slate-700 text-[10px] text-slate-300 font-bold"
              >
                Mode: {devicePref.toUpperCase()}
              </button>
              <button
                onClick={handleLogout}
                className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300"
                title="Keluar Portal"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          </header>

          {/* Mobile Global Filter Indicator */}
          <div className="p-3 bg-slate-900/50 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-1.5 text-slate-400 min-w-0">
              <Filter className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
              <span className="truncate">
                {globalPartnerFilter === 'ALL' ? 'Semua Mitra' : partners.find((p) => p.id === globalPartnerFilter)?.name}
                {globalKioskFilter !== 'ALL' && ` • ${kiosks.find((k) => k.id === globalKioskFilter)?.code}`}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <select
                value={globalPartnerFilter}
                onChange={(e) => handlePartnerFilterChange(e.target.value)}
                className="bg-slate-950 border border-slate-800 rounded-lg text-[10px] text-white px-2 py-1 max-w-[130px]"
              >
                <option value="ALL">Semua Mitra</option>
                {partners.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <select
                value={globalKioskFilter}
                onChange={(e) => {
                  setGlobalKioskFilter(e.target.value);
                  setSessionPage(1);
                  setTxPage(1);
                }}
                className="bg-slate-950 border border-slate-800 rounded-lg text-[10px] text-white px-2 py-1 max-w-[130px]"
              >
                <option value="ALL">Semua Booth</option>
                {availableKiosksForFilter.map((k) => (
                  <option key={k.id} value={k.id}>
                    [{k.code}] {k.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Mobile Main Content */}
          <main className="w-full max-w-full px-3 py-4 sm:p-6 space-y-4 overflow-x-hidden">
            {renderTabContent()}
          </main>

          {/* Fixed Bottom Dock Navigation (Native App UX) */}
          <nav className="fixed bottom-0 inset-x-0 z-40 bg-slate-900/95 backdrop-blur-xl border-t border-slate-800 px-1.5 py-1 flex items-center justify-between overflow-x-auto no-scrollbar shadow-2xl">
            {[
              { id: 'overview' as const, label: 'Command', icon: Layers },
              { id: 'partners' as const, label: 'Mitra', icon: Building2, badge: partners.length },
              { id: 'fleet' as const, label: 'Booth', icon: Monitor, badge: onlineKiosksCount },
              { id: 'sessions' as const, label: 'Sesi', icon: Clock, badge: sessionTotalCount },
              { id: 'transactions' as const, label: 'Ledger', icon: Receipt, badge: transactionTotal },
              { id: 'system' as const, label: 'Sistem', icon: Settings },
            ].map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => {
                    setActiveTab(tab.id);
                    setSelectedDrilldownPartner(null);
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  className={`flex-1 flex flex-col items-center justify-center py-1.5 rounded-xl transition-all ${isActive ? 'text-indigo-400 font-bold' : 'text-slate-400'
                    }`}
                >
                  <div className={`p-1 rounded-lg relative ${isActive ? 'bg-indigo-500/20 text-indigo-400' : ''}`}>
                    <Icon className="w-4 h-4" />
                    {tab.badge !== undefined && tab.badge > 0 && (
                      <span className="absolute -top-1 -right-1.5 w-3.5 h-3.5 rounded-full bg-indigo-500 text-white text-[8px] font-black flex items-center justify-center">
                        {tab.badge > 99 ? '99+' : tab.badge}
                      </span>
                    )}
                  </div>
                  <span className="text-[9px] mt-0.5">{tab.label}</span>
                </button>
              );
            })}
          </nav>
        </div>
      )}

      {/* ========================================================= */}
      {/* ALL MODAL WINDOWS (SHARED ACROSS DESKTOP & MOBILE)        */}
      {/* ========================================================= */}
      {renderModals()}
    </div>
  );

  // =============================================================
  // SUB-RENDER: MAIN TAB ROUTER
  // =============================================================
  function renderTabContent() {
    switch (activeTab) {
      case 'overview':
        return renderOverviewTab();
      case 'partners':
        return renderPartnersTab();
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
              kiosks={kiosks}
              partners={partners}
              globalPartnerFilter={globalPartnerFilter}
              globalKioskFilter={globalKioskFilter}
              liveBoothsById={liveBoothsById}
              onOpenLiveLogs={handleOpenLiveLogs}
              onOpenCreateModal={() => openCreateKioskModal()}
              onOpenEditModal={handleOpenEditKiosk}
              onCopyApiKey={handleCopyKioskValue}
              onOpenLockModal={(k) => {
                setTargetLockKiosk(k);
                setLockForceNow(false);
                setIsLockKioskModalOpen(true);
              }}
              onUnlockKiosk={handleUnlockKiosk}
              onRemoteReset={handleRemoteResetKiosk}
              onRotateApiKey={handleRotateApiKey}
              onResetHardware={handleResetHardware}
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
              networkSessions={networkSessions}
              sessionTotalCount={sessionTotalCount}
              isSessionsLoading={isSessionsLoading}
              sessionSearch={sessionSearch}
              setSessionSearch={setSessionSearch}
              sessionStatus={sessionStatus}
              setSessionStatus={setSessionStatus}
              sessionPage={sessionPage}
              setSessionPage={setSessionPage}
              sessionTotalPages={sessionTotalPages}
              onResendEmail={(s) => {
                setResendModalSession({ id: s.id, code: s.code });
                setTargetEmail(s.email || '');
              }}
              onCopyGalleryLink={(url, code) => handleCopyKioskValue(url, `Link galeri #${code}`)}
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
              transactionTotal={transactionTotal}
              isExportingCsv={isExportingCsv}
              onExportCsv={handleExportTransactionsCsv}
              onOpenExecutiveSummary={() => {
                setExecutiveModalSource('transactions');
                setIsExecutiveModalOpen(true);
              }}
              transactionSummary={transactionSummary}
              txDateMode={txDateMode}
              setTxDateMode={setTxDateMode}
              txSelectedDate={txSelectedDate}
              setTxSelectedDate={setTxSelectedDate}
              txSelectedMonth={txSelectedMonth}
              setTxSelectedMonth={setTxSelectedMonth}
              txStartDate={txStartDate}
              setTxStartDate={setTxStartDate}
              txEndDate={txEndDate}
              setTxEndDate={setTxEndDate}
              txCategoryFilter={txCategoryFilter}
              setTxCategoryFilter={setTxCategoryFilter}
              txStatusFilter={txStatusFilter}
              setTxStatusFilter={setTxStatusFilter}
              txSearchQuery={txSearchQuery}
              setTxSearchQuery={setTxSearchQuery}
              transactions={transactions}
              txTotalPages={txTotalPages}
              txPage={txPage}
              setTxPage={setTxPage}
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
              token={token!}
              showFeedback={showFeedback}
              onOpenChangePassword={() => setIsChangePasswordOpen(true)}
            />
          </Suspense>
        );
      default:
        return renderOverviewTab();
    }
  }

  // =============================================================
  // TAB 1: EXECUTIVE NETWORK COMMAND CENTER
  // =============================================================
  function renderOverviewTab() {
    const analytics = networkAnalytics;
    const summary = analytics?.summary;
    const leaderboard = analytics?.partnersLeaderboard || [];
    const channelBreakdown = analytics?.breakdownByChannel;

    return (
      <div className="space-y-4 sm:space-y-6 animate-fade-in">
        {/* Header & Period Filter Toolbar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 p-4 sm:p-5 rounded-2xl sm:rounded-3xl bg-slate-900/60 border border-slate-800 shadow-xl">
          <div>
            <span className="text-[10px] font-mono uppercase tracking-wider text-indigo-400 font-bold">
              Minja Executive Network Telemetry
            </span>
            <h1 className="text-lg sm:text-2xl font-black text-white mt-0.5 flex items-center gap-2">
              <span>Command Center Jaringan</span>
              {isAnalyticsLoading && (
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300 font-normal animate-pulse">
                  Memperbarui...
                </span>
              )}
            </h1>
            <p className="text-xs text-slate-400 mt-0.5">
              Konsolidasi omzet seluruh mitra, bagi hasil, dan performa photobooth
            </p>
          </div>

          {/* Period Selector Tabs & Custom Range */}
          <div className="flex flex-col sm:flex-row items-start sm:items-center gap-2 w-full sm:w-auto">
            <div className="flex items-center gap-1 p-1 bg-slate-950 rounded-2xl border border-slate-800 overflow-x-auto no-scrollbar w-full sm:w-auto">
              {[
                { id: 'today' as const, label: 'Hari Ini' },
                { id: 'yesterday' as const, label: 'Kemarin' },
                { id: '7d' as const, label: '7 Hari' },
                { id: '30d' as const, label: '30 Hari' },
                { id: 'this_month' as const, label: 'Bulan Ini' },
                { id: 'last_month' as const, label: 'Bulan Lalu' },
                { id: 'custom' as const, label: 'Kustom' },
              ].map((p) => (
                <button
                  key={p.id}
                  onClick={() => setNetworkPeriod(p.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer shrink-0 ${networkPeriod === p.id
                    ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/30'
                    : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
                    }`}
                >
                  {p.label}
                </button>
              ))}
            </div>

            {networkPeriod === 'custom' && (
              <div className="flex items-center gap-1.5 bg-slate-950 p-1 rounded-2xl border border-slate-800 w-full sm:w-auto justify-between sm:justify-start">
                <input
                  type="date"
                  value={customStartDate}
                  onChange={(e) => {
                    const nextStart = e.target.value;
                    setCustomStartDate(nextStart);
                    if (nextStart && customEndDate && nextStart > customEndDate) {
                      showFeedback('error', 'Tanggal awal tidak boleh lebih besar dari tanggal akhir.');
                    }
                  }}
                  className="bg-transparent text-xs text-white px-2 py-1 focus:outline-none"
                />
                <span className="text-xs text-slate-500">s/d</span>
                <input
                  type="date"
                  value={customEndDate}
                  onChange={(e) => {
                    const nextEnd = e.target.value;
                    setCustomEndDate(nextEnd);
                    if (customStartDate && nextEnd && customStartDate > nextEnd) {
                      showFeedback('error', 'Tanggal awal tidak boleh lebih besar dari tanggal akhir.');
                    }
                  }}
                  className="bg-transparent text-xs text-white px-2 py-1 focus:outline-none"
                />
              </div>
            )}
          </div>
        </div>

        {/* ========================================================= */}
        {/* PUSAT AKSI OPERASIONAL SUPER ADMIN (EXECUTIVE COMMAND MATRIX) */}
        {/* ========================================================= */}
        <div className="p-4 sm:p-5 rounded-2xl sm:rounded-3xl bg-slate-900/90 border border-indigo-900/40 shadow-2xl space-y-3.5 relative overflow-hidden">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-indigo-400 animate-pulse" />
                <span className="text-[10px] font-mono uppercase tracking-widest text-indigo-400 font-bold">
                  Executive Operational Command // Tier-0 Root Authority
                </span>
              </div>
              <h2 className="text-sm sm:text-base font-black text-white mt-0.5">
                Pusat Aksi Operasional Super Admin
              </h2>
              <p className="text-xs text-slate-400">
                Akses sentral onboarding mitra franchise, registrasi hardware booth, audit ledger transaksi, monitoring armada, dan master security
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto shrink-0">
              <button
                type="button"
                onClick={() => {
                  setExecutiveModalSource('overview');
                  setIsExecutiveModalOpen(true);
                }}
                className="px-3 py-1.5 rounded-xl bg-indigo-600/20 hover:bg-indigo-600/30 text-indigo-300 hover:text-white text-xs font-bold flex items-center gap-1.5 transition cursor-pointer border border-indigo-500/30"
                title="Buka Ringkasan Eksekutif Finansial & Dokumen Bagi Hasil"
              >
                <FileText className="w-3.5 h-3.5 text-indigo-400" />
                <span>Ringkasan Eksekutif & Bagi Hasil</span>
              </button>

              <button
                onClick={fetchAllData}
                className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white text-xs font-bold flex items-center gap-1.5 transition cursor-pointer border border-slate-700"
              >
                <RotateCcw className="w-3.5 h-3.5 text-indigo-400" />
                <span>Sinkronisasi Telemetri</span>
              </button>
            </div>
          </div>

          {/* Action Grid (5 Executive Action Cards) */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 sm:gap-3">
            {/* 1. Onboarding Mitra */}
            <button
              onClick={openCreatePartnerModal}
              className="p-3 sm:p-4 rounded-xl sm:rounded-2xl bg-slate-950/80 hover:bg-indigo-600/10 border border-slate-800 hover:border-indigo-500/40 text-left transition-all cursor-pointer group flex flex-col justify-between"
            >
              <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-indigo-500/20 text-indigo-400 flex items-center justify-center mb-2 group-hover:scale-110 transition-transform">
                <Building2 className="w-4 h-4" />
              </div>
              <div>
                <span className="text-xs font-black text-white block group-hover:text-indigo-300 transition-colors">
                  Daftarkan Mitra
                </span>
                <span className="text-[10px] text-slate-400 block mt-0.5 leading-tight">
                  Onboarding franchise & bagi hasil
                </span>
              </div>
            </button>

            {/* 2. Provisioning Booth */}
            <button
              onClick={() => openCreateKioskModal()}
              className="p-3 sm:p-4 rounded-xl sm:rounded-2xl bg-slate-950/80 hover:bg-cyan-600/10 border border-slate-800 hover:border-cyan-500/40 text-left transition-all cursor-pointer group flex flex-col justify-between"
            >
              <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-cyan-500/20 text-cyan-400 flex items-center justify-center mb-2 group-hover:scale-110 transition-transform">
                <Monitor className="w-4 h-4" />
              </div>
              <div>
                <span className="text-xs font-black text-white block group-hover:text-cyan-300 transition-colors">
                  Daftarkan Booth
                </span>
                <span className="text-[10px] text-slate-400 block mt-0.5 leading-tight">
                  Hardware key & roll kertas
                </span>
              </div>
            </button>

            {/* 3. Audit Ledger Transaksi */}
            <button
              onClick={() => setActiveTab('transactions')}
              className="p-3 sm:p-4 rounded-xl sm:rounded-2xl bg-slate-950/80 hover:bg-amber-600/10 border border-slate-800 hover:border-amber-500/40 text-left transition-all cursor-pointer group flex flex-col justify-between"
            >
              <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-amber-500/20 text-amber-400 flex items-center justify-center mb-2 group-hover:scale-110 transition-transform">
                <Receipt className="w-4 h-4" />
              </div>
              <div>
                <span className="text-xs font-black text-white block group-hover:text-amber-300 transition-colors">
                  Audit Transaksi
                </span>
                <span className="text-[10px] text-slate-400 block mt-0.5 leading-tight">
                  Ledger QRIS, tunai & voucher
                </span>
              </div>
            </button>

            {/* 4. Monitor Armada Booth */}
            <button
              onClick={() => setActiveTab('fleet')}
              className="p-3 sm:p-4 rounded-xl sm:rounded-2xl bg-slate-950/80 hover:bg-emerald-600/10 border border-slate-800 hover:border-emerald-500/40 text-left transition-all cursor-pointer group flex flex-col justify-between"
            >
              <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center mb-2 group-hover:scale-110 transition-transform">
                <Monitor className="w-4 h-4" />
              </div>
              <div>
                <span className="text-xs font-black text-white block group-hover:text-emerald-300 transition-colors">
                  Armada Booth
                </span>
                <span className="text-[10px] text-slate-400 block mt-0.5 leading-tight">
                  Cek kertas & hardware mesin
                </span>
              </div>
            </button>

            {/* 5. Master Security Key */}
            <button
              onClick={() => setIsChangePasswordOpen(true)}
              className="p-3 sm:p-4 rounded-xl sm:rounded-2xl bg-slate-950/80 hover:bg-violet-600/10 border border-slate-800 hover:border-violet-500/40 text-left transition-all cursor-pointer group flex flex-col justify-between col-span-2 sm:col-span-1"
            >
              <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-violet-500/20 text-violet-400 flex items-center justify-center mb-2 group-hover:scale-110 transition-transform">
                <ShieldCheck className="w-4 h-4" />
              </div>
              <div>
                <span className="text-xs font-black text-white block group-hover:text-violet-300 transition-colors">
                  Master Security
                </span>
                <span className="text-[10px] text-slate-400 block mt-0.5 leading-tight">
                  Ganti password Super Admin
                </span>
              </div>
            </button>
          </div>
        </div>

        {/* 5 HERO KPI CARDS (2 COLS ON MOBILE, 5 COLS ON DESKTOP) */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-2.5 sm:gap-4">
          {/* 1. Gross Network Revenue (Span 2 on mobile) */}
          <div className="col-span-2 sm:col-span-1 p-4 sm:p-5 rounded-2xl sm:rounded-3xl bg-gradient-to-br from-indigo-950/80 via-slate-900/90 to-slate-900/90 border border-indigo-900/50 shadow-xl relative overflow-hidden">
            <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-2xl bg-indigo-500/20 text-indigo-400 flex items-center justify-center mb-2.5 sm:mb-3">
              <DollarSign className="w-5 h-5" />
            </div>
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">Total Omzet Jaringan</span>
            <div className="text-xl sm:text-2xl font-black text-white font-mono mt-0.5 sm:mt-1 truncate">
              Rp {(summary?.grossRevenue || 0).toLocaleString('id-ID')}
            </div>
            <span className="text-[10px] text-indigo-300 mt-1 block">Semua Mitra & Lokasi</span>
          </div>

          {/* 2. Net Minja Platform Royalty */}
          <div className="col-span-1 p-3.5 sm:p-5 rounded-2xl sm:rounded-3xl bg-gradient-to-br from-emerald-950/80 via-slate-900/90 to-slate-900/90 border border-emerald-900/50 shadow-xl relative overflow-hidden">
            <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-2xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center mb-2 sm:mb-3">
              <TrendingUp className="w-4 h-4 sm:w-5 sm:h-5" />
            </div>
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">Royalty Minja</span>
            <div className="text-base sm:text-2xl font-black text-emerald-400 font-mono mt-0.5 sm:mt-1 truncate">
              Rp {(summary?.minjaRoyalty || 0).toLocaleString('id-ID')}
            </div>
            <span className="text-[9px] sm:text-[10px] text-emerald-300/80 mt-1 block">Net Platform Earnings</span>
          </div>

          {/* 3. Total Partner Share Payout */}
          <div className="col-span-1 p-3.5 sm:p-5 rounded-2xl sm:rounded-3xl bg-gradient-to-br from-amber-950/80 via-slate-900/90 to-slate-900/90 border border-amber-900/50 shadow-xl relative overflow-hidden">
            <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-2xl bg-amber-500/20 text-amber-400 flex items-center justify-center mb-2 sm:mb-3">
              <Wallet className="w-4 h-4 sm:w-5 sm:h-5" />
            </div>
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">Bagi Hasil Mitra</span>
            <div className="text-base sm:text-2xl font-black text-amber-400 font-mono mt-0.5 sm:mt-1 truncate">
              Rp {(summary?.partnerShare || 0).toLocaleString('id-ID')}
            </div>
            <span className="text-[9px] sm:text-[10px] text-amber-300/80 mt-1 block">Total Hak Mitra</span>
          </div>

          {/* 4. Total Sesi & Lembar Cetak */}
          <div className="col-span-1 p-3.5 sm:p-5 rounded-2xl sm:rounded-3xl bg-slate-900/80 border border-slate-800 shadow-xl">
            <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-2xl bg-violet-500/20 text-violet-400 flex items-center justify-center mb-2 sm:mb-3">
              <Clock className="w-4 h-4 sm:w-5 sm:h-5" />
            </div>
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">Sesi Foto</span>
            <div className="text-base sm:text-2xl font-black text-white font-mono mt-0.5 sm:mt-1">
              {summary?.totalSessions || 0} <span className="text-xs font-normal text-slate-400">Sesi</span>
            </div>
            <span className="text-[9px] sm:text-[10px] text-violet-300 mt-1 block truncate">{summary?.totalPrints || 0} Lbr Cetak</span>
          </div>

          {/* 5. Average Order Value (AOV) */}
          <div className="col-span-1 p-3.5 sm:p-5 rounded-2xl sm:rounded-3xl bg-slate-900/80 border border-slate-800 shadow-xl">
            <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-2xl bg-cyan-500/20 text-cyan-400 flex items-center justify-center mb-2 sm:mb-3">
              <Percent className="w-4 h-4 sm:w-5 sm:h-5" />
            </div>
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">Rata-rata Order</span>
            <div className="text-base sm:text-2xl font-black text-cyan-400 font-mono mt-0.5 sm:mt-1 truncate">
              Rp {(summary?.averageOrderValue || 0).toLocaleString('id-ID')}
            </div>
            <span className="text-[9px] sm:text-[10px] text-cyan-300 mt-1 block">AOV Per Sesi</span>
          </div>
        </div>

        {/* STATUS BOOTH JARINGAN */}
        <div className="p-4 sm:p-5 rounded-2xl sm:rounded-3xl bg-slate-900/80 border border-slate-800 shadow-xl space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-indigo-400" />
              <h3 className="text-xs sm:text-sm font-bold text-white">Status Booth ({kiosks.length} Unit)</h3>
            </div>
            <button
              onClick={() => setActiveTab('fleet')}
              className="text-xs font-bold text-indigo-400 hover:text-indigo-300 flex items-center gap-1 cursor-pointer"
            >
              <span>Kelola</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3">
            <div className="p-3 sm:p-3.5 rounded-xl sm:rounded-2xl bg-slate-950 border border-slate-800">
              <span className="text-[10px] uppercase font-bold text-slate-400 block">Total Terdaftar</span>
              <span className="text-base sm:text-xl font-black text-white font-mono mt-0.5 sm:mt-1 block">{kiosks.length} Mesin</span>
            </div>
            <div className="p-3 sm:p-3.5 rounded-xl sm:rounded-2xl bg-emerald-500/10 border border-emerald-500/30">
              <span className="text-[10px] uppercase font-bold text-emerald-400 block">🟢 Online</span>
              <span className="text-base sm:text-xl font-black text-emerald-300 font-mono mt-0.5 sm:mt-1 block">{onlineKiosksCount} Mesin</span>
            </div>
            <div className="p-3 sm:p-3.5 rounded-xl sm:rounded-2xl bg-amber-500/10 border border-amber-500/30">
              <span className="text-[10px] uppercase font-bold text-amber-400 block">🔒 Terkunci</span>
              <span className="text-base sm:text-xl font-black text-amber-300 font-mono mt-0.5 sm:mt-1 block">{lockedKiosksCount} Mesin</span>
            </div>
            <div className="p-3 sm:p-3.5 rounded-xl sm:rounded-2xl bg-slate-800/40 border border-slate-700/60">
              <span className="text-[10px] uppercase font-bold text-slate-400 block">⚪ Offline</span>
              <span className="text-base sm:text-xl font-black text-slate-300 font-mono mt-0.5 sm:mt-1 block">{offlineKiosksCount} Mesin</span>
            </div>
          </div>
        </div>



        {/* ALERT KERTAS KRITIS JARINGAN */}
        {(analytics?.criticalPaperAlerts?.length || 0) > 0 && (
          <div className="p-4 sm:p-5 rounded-2xl sm:rounded-3xl bg-rose-950/30 border border-rose-500/40 shadow-xl space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-rose-300 font-black text-xs sm:text-sm">
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                <span>Peringatan Kertas Kritis ({analytics?.criticalPaperAlerts.length} Booth &le; 50 Lembar)</span>
              </div>
              <button
                onClick={() => setActiveTab('fleet')}
                className="text-xs font-bold text-rose-300 hover:text-white underline cursor-pointer"
              >
                Kelola Armada
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              {analytics?.criticalPaperAlerts.map((alert) => (
                <div
                  key={alert.kioskId}
                  onClick={() => {
                    setGlobalKioskFilter(alert.kioskId);
                    setActiveTab('fleet');
                  }}
                  className="px-3 py-2 rounded-xl bg-slate-950/80 border border-rose-500/30 hover:border-rose-400 text-xs flex items-center gap-2 cursor-pointer transition"
                >
                  <span className={`w-2 h-2 rounded-full ${alert.isOnline ? 'bg-emerald-400' : 'bg-slate-500'}`} />
                  <span className="font-mono font-bold text-amber-300">[{alert.kioskCode}]</span>
                  <span className="text-white font-semibold">{alert.kioskName}</span>
                  <span className="text-slate-400 text-[10px]">({alert.partnerName})</span>
                  <span className="font-mono font-black text-rose-400 ml-1">
                    {alert.paperRemaining}/{alert.paperRollCapacity} lbr
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* GRAFIK TREN PENDAPATAN JARINGAN HARIAN (WIB) */}
        <div className="p-4 sm:p-6 rounded-2xl sm:rounded-3xl bg-slate-900/80 border border-slate-800 shadow-xl space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-xs sm:text-sm font-bold text-white flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-indigo-400" />
                <span>Grafik Tren Pendapatan Jaringan Harian (WIB)</span>
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Pergerakan harian {networkTrendMetric === 'revenue' ? 'omzet kotor jaringan' : networkTrendMetric === 'minjaRoyalty' ? 'royalty Minja Pusat' : 'hak bagi hasil mitra'}
              </p>
            </div>
            <div className="flex items-center p-0.5 rounded-xl bg-slate-950 border border-slate-800 text-[11px] font-bold self-start sm:self-auto">
              {[
                { key: 'revenue' as const, label: 'Omzet' },
                { key: 'minjaRoyalty' as const, label: 'Royalty' },
                { key: 'partnerShare' as const, label: 'Mitra' },
              ].map((m) => (
                <button
                  key={m.key}
                  onClick={() => setNetworkTrendMetric(m.key)}
                  className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                    networkTrendMetric === m.key ? 'bg-indigo-600 text-white shadow' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          {!analytics?.dailyTrend || analytics.dailyTrend.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500 border border-dashed border-slate-800 rounded-2xl">
              Belum ada data tren harian pada rentang periode dan filter yang dipilih.
            </div>
          ) : (() => {
            const items = analytics.dailyTrend;
            const maxVal = Math.max(1, ...items.map((d) => d[networkTrendMetric]));
            return (
              <div className="overflow-x-auto pb-2">
                <div className="min-w-[520px] flex items-end gap-2.5 h-52 pt-8 px-2 border-b border-slate-800/80">
                  {items.map((d) => {
                    const val = d[networkTrendMetric];
                    const heightPct = val > 0 ? Math.max(8, Math.round((val / maxVal) * 100)) : 4;
                    return (
                      <div
                        key={d.date}
                        className="flex-1 min-w-[44px] max-w-[84px] h-full flex flex-col justify-end items-center group relative"
                      >
                        <div className="opacity-0 group-hover:opacity-100 pointer-events-none transition-opacity absolute -top-2 z-10 px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-[10px] text-white whitespace-nowrap shadow-xl">
                          <div className="font-bold text-indigo-300">Rp {val.toLocaleString('id-ID')}</div>
                          <div className="text-slate-400">{d.sessionsCount} sesi • {d.label}</div>
                        </div>
                        <span className="text-[10px] font-bold text-slate-400 mb-1">{d.sessionsCount}s</span>
                        <div className="w-full h-36 flex items-end justify-center">
                          <div
                            className={`w-full max-w-[36px] rounded-t-lg transition-all duration-300 ${
                              networkTrendMetric === 'revenue'
                                ? 'bg-gradient-to-t from-indigo-600/80 to-indigo-400'
                                : networkTrendMetric === 'minjaRoyalty'
                                ? 'bg-gradient-to-t from-emerald-600/80 to-emerald-400'
                                : 'bg-gradient-to-t from-amber-600/80 to-amber-400'
                            }`}
                            style={{ height: `${heightPct}%` }}
                          />
                        </div>
                        <span className="text-[10px] font-semibold text-slate-400 mt-2 truncate max-w-full">
                          {d.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })()}
        </div>

        {/* 2-COLUMN SECTION: LEADERBOARD MITRA & CHANNEL BREAKDOWN */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6">
          {/* Leaderboard Performa Mitra */}
          <div className="p-4 sm:p-6 rounded-2xl sm:rounded-3xl bg-slate-900/80 border border-slate-800 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-amber-400" />
                <h3 className="text-xs sm:text-sm font-bold text-white">Leaderboard Omzet Mitra</h3>
              </div>
              <button
                onClick={() => setActiveTab('partners')}
                className="text-xs font-bold text-indigo-400 hover:text-indigo-300 flex items-center gap-1 cursor-pointer"
              >
                <span>Lihat Semua</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="space-y-2 sm:space-y-2.5">
              {leaderboard.length === 0 ? (
                <div className="text-center py-8 text-xs text-slate-500">Belum ada transaksi mitra pada periode ini</div>
              ) : (
                leaderboard.slice(0, 5).map((p, idx) => (
                  <div
                    key={p.partnerId}
                    onClick={() => {
                      setActiveTab('partners');
                      fetchPartnerDrilldown(p.partnerId);
                    }}
                    className="p-3 sm:p-3.5 rounded-xl sm:rounded-2xl bg-slate-950/70 border border-slate-800 hover:border-slate-700 flex items-center justify-between cursor-pointer transition-all"
                  >
                    <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 pr-2">
                      <div className="w-6 h-6 sm:w-7 sm:h-7 rounded-xl bg-slate-800 text-slate-300 font-black text-xs flex items-center justify-center font-mono shrink-0">
                        #{idx + 1}
                      </div>
                      <div className="min-w-0">
                        <span className="text-xs font-bold text-white block truncate max-w-[130px] sm:max-w-none">{p.partnerName}</span>
                        <span className="text-[10px] text-slate-400 truncate block">
                          {p.kiosksCount} Booth • Bagi Hasil {p.revenueSharePct}%
                        </span>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <span className="text-xs font-black font-mono text-emerald-400 block">
                        Rp {p.grossRevenue.toLocaleString('id-ID')}
                      </span>
                      <span className="text-[10px] text-amber-400/90 font-mono">
                        Mitra: Rp {p.partnerShare.toLocaleString('id-ID')}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Breakdown Multi-Channel Pembayaran */}
          <div className="p-4 sm:p-6 rounded-2xl sm:rounded-3xl bg-slate-900/80 border border-slate-800 shadow-xl space-y-4">
            <div className="flex items-center gap-2">
              <Receipt className="w-4 h-4 text-violet-400" />
              <h3 className="text-xs sm:text-sm font-bold text-white">Distribusi Multi-Channel Pembayaran</h3>
            </div>

            <div className="grid grid-cols-2 gap-2 sm:gap-3">
              <div className="p-3 sm:p-3.5 rounded-xl sm:rounded-2xl bg-violet-500/10 border border-violet-500/20">
                <span className="text-[10px] uppercase font-bold text-violet-300 block">QRIS (DOKU)</span>
                <span className="text-sm sm:text-lg font-black text-white font-mono mt-0.5 sm:mt-1 block truncate">
                  Rp {(channelBreakdown?.qris.total || 0).toLocaleString('id-ID')}
                </span>
                <span className="text-[10px] text-violet-300/80 mt-0.5 block">{channelBreakdown?.qris.count || 0} Transaksi</span>
              </div>

              <div className="p-3 sm:p-3.5 rounded-xl sm:rounded-2xl bg-emerald-500/10 border border-emerald-500/20">
                <span className="text-[10px] uppercase font-bold text-emerald-300 block">Tunai Kasir Desk</span>
                <span className="text-sm sm:text-lg font-black text-white font-mono mt-0.5 sm:mt-1 block truncate">
                  Rp {(channelBreakdown?.cashDesk.total || 0).toLocaleString('id-ID')}
                </span>
                <span className="text-[10px] text-emerald-300/80 mt-0.5 block">{channelBreakdown?.cashDesk.count || 0} Transaksi</span>
              </div>

              <div className="p-3 sm:p-3.5 rounded-xl sm:rounded-2xl bg-amber-500/10 border border-amber-500/20">
                <span className="text-[10px] uppercase font-bold text-amber-300 block">Kode Akses PASS</span>
                <span className="text-sm sm:text-lg font-black text-white font-mono mt-0.5 sm:mt-1 block truncate">
                  Rp {(channelBreakdown?.cashPass.total || 0).toLocaleString('id-ID')}
                </span>
                <span className="text-[10px] text-amber-300/80 mt-0.5 block">{channelBreakdown?.cashPass.count || 0} Transaksi</span>
              </div>

              <div className="p-3 sm:p-3.5 rounded-xl sm:rounded-2xl bg-cyan-500/10 border border-cyan-500/20">
                <span className="text-[10px] uppercase font-bold text-cyan-300 block">Cetak Tambahan</span>
                <span className="text-sm sm:text-lg font-black text-white font-mono mt-0.5 sm:mt-1 block truncate">
                  Rp {(channelBreakdown?.extraPrints.total || 0).toLocaleString('id-ID')}
                </span>
                <span className="text-[10px] text-cyan-300/80 mt-0.5 block">{channelBreakdown?.extraPrints.count || 0} Lembar</span>
              </div>
            </div>

            <div className="p-3 rounded-xl sm:rounded-2xl bg-slate-950 border border-slate-800 text-xs text-slate-400 flex items-center justify-between">
              <span>Penghematan Diskon Voucher:</span>
              <span className="font-mono font-bold text-rose-400">
                Rp {(summary?.voucherDiscountsTotal || 0).toLocaleString('id-ID')}
              </span>
            </div>
          </div>
        </div>

        {/* PERFORMA PER BOOTH SELURUH JARINGAN */}
        {(analytics?.kiosksBreakdown?.length || 0) > 0 && (
          <div className="p-4 sm:p-6 rounded-2xl sm:rounded-3xl bg-slate-900/80 border border-slate-800 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Monitor className="w-4 h-4 text-cyan-400" />
                <h3 className="text-xs sm:text-sm font-bold text-white">
                  Performa Perbandingan Per Booth ({analytics?.kiosksBreakdown.length} Unit)
                </h3>
              </div>
              <button
                onClick={() => setActiveTab('fleet')}
                className="text-xs font-bold text-indigo-400 hover:text-indigo-300 flex items-center gap-1 cursor-pointer"
              >
                <span>Buka Armada</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs min-w-[600px]">
                <thead className="border-b border-slate-800 text-slate-400 text-[10px] uppercase font-bold">
                  <tr>
                    <th className="py-2.5 px-3">Booth</th>
                    <th className="py-2.5 px-3">Mitra</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3">Kertas</th>
                    <th className="py-2.5 px-3 text-center">Transaksi</th>
                    <th className="py-2.5 px-3 text-right">Omzet Kotor</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {analytics?.kiosksBreakdown.map((kb) => (
                    <tr
                      key={kb.kioskId}
                      onClick={() => {
                        setGlobalKioskFilter(kb.kioskId);
                        setActiveTab('fleet');
                      }}
                      className="hover:bg-slate-800/40 cursor-pointer transition"
                    >
                      <td className="py-2.5 px-3 font-bold text-white">
                        <span className="font-mono text-amber-300">[{kb.kioskCode}]</span> {kb.kioskName}
                      </td>
                      <td className="py-2.5 px-3 text-slate-300">{kb.partnerName}</td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[9px] font-bold ${
                            kb.status === 'ONLINE'
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : kb.status === 'MAINTENANCE'
                              ? 'bg-amber-500/15 text-amber-300'
                              : 'bg-slate-800 text-slate-400'
                          }`}
                        >
                          {kb.status}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-300">
                        {kb.paperRemaining}/{kb.paperRollCapacity}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono text-white">{kb.transactionsCount}</td>
                      <td className="py-2.5 px-3 text-right font-mono font-black text-emerald-400">
                        Rp {kb.grossRevenue.toLocaleString('id-ID')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    );
  }

  // =============================================================
  // TAB 2: MASTER MANAGEMENT HUB (MITRA, PAKET, VOUCHER, KASIR)
  // =============================================================
  function renderPartnersTab() {
    if (isDrilldownLoading) {
      return (
        <div className="flex flex-col items-center justify-center py-24 text-slate-400 space-y-3">
          <div className="w-8 h-8 border-2 border-indigo-500 border-t-transparent rounded-full animate-spin" />
          <span className="text-xs font-bold">Memuat data manajemen mitra...</span>
        </div>
      );
    }

    // JIKA MITRA TERPILIH (DRILLDOWN VIEW)
    if (selectedDrilldownPartner) {
      const p = selectedDrilldownPartner.partner;
      const fin = selectedDrilldownPartner.financialSummary;

      return (
        <div className="space-y-6 animate-fade-in">
          {/* Back Button & Header dengan Kontrol Operasional Super Admin */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 sm:gap-4 p-4 sm:p-5 rounded-2xl sm:rounded-3xl bg-slate-900/60 border border-slate-800 shadow-xl">
            <div className="flex items-center gap-3">
              <button
                onClick={() => setSelectedDrilldownPartner(null)}
                className="w-9 h-9 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white flex items-center justify-center transition cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-mono uppercase text-amber-400 font-bold">Detail Manajemen Mitra</span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[9px] font-bold flex items-center gap-1 ${p.isActive !== false
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                      : 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                      }`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full ${p.isActive !== false ? 'bg-emerald-400 animate-pulse' : 'bg-rose-400'}`} />
                    <span>{p.isActive !== false ? 'Aktif' : 'Nonaktif (Suspended)'}</span>
                  </span>
                </div>
                <h1 className="text-lg sm:text-xl font-black text-white truncate">{p.name}</h1>
                <p className="text-xs text-slate-400 truncate">{p.email} {p.phone ? `• 📞 ${p.phone}` : ''}</p>
              </div>
            </div>

            {/* Aksi Operasional Mitra Super Admin */}
            <div className="flex flex-wrap items-center gap-2 justify-between lg:justify-end border-t lg:border-t-0 border-slate-800 pt-2 lg:pt-0">
              <div className="text-right pr-2 border-r border-slate-800 hidden sm:block">
                <span className="text-[10px] uppercase font-bold text-slate-400 block">Bagi Hasil Mitra</span>
                <span className="text-base sm:text-lg font-black text-emerald-400 font-mono">{p.revenueSharePct}%</span>
              </div>

              <button
                type="button"
                onClick={() => {
                  const fullPartner = partners.find((item) => item.id === p.id) || (p as any);
                  handleOpenEditPartner(fullPartner);
                }}
                className="py-1.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200 hover:text-white flex items-center gap-1.5 transition cursor-pointer border border-slate-700"
                title="Setting profil mitra, nomor kontak, bagi hasil, dan teks struk termal"
              >
                <Settings className="w-3.5 h-3.5 text-indigo-400" />
                <span>Setting Mitra</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const fullPartner = partners.find((item) => item.id === p.id) || (p as any);
                  handleTogglePartnerActive(fullPartner);
                }}
                className={`py-1.5 px-3 rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer border ${p.isActive !== false
                  ? 'bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 border-amber-500/30'
                  : 'bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
                  }`}
                title={p.isActive !== false ? "Nonaktifkan Akses Mitra" : "Aktifkan Kembali Akses Mitra"}
              >
                <Power className="w-3.5 h-3.5" />
                <span>{p.isActive !== false ? 'Nonaktifkan' : 'Aktifkan'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const fullPartner = partners.find((item) => item.id === p.id) || (p as any);
                  setPartnerToDelete(fullPartner);
                }}
                className="py-1.5 px-3 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 hover:text-rose-200 text-xs font-bold flex items-center gap-1.5 transition cursor-pointer border border-rose-500/30"
                title="Hapus kemitraan permanen & kembalikan seluruh booth ke Pusat"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Hapus Mitra</span>
              </button>
            </div>
          </div>

          {/* KREDENSIAL LOGIN PORTAL MITRA (SUPER ADMIN INSPECTION & SHOW/HIDE PASSWORD) */}
          <div className="p-3.5 sm:p-4 rounded-2xl sm:rounded-3xl bg-slate-900/90 border border-indigo-900/40 shadow-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-amber-500/20 text-amber-400 flex items-center justify-center shrink-0">
                <KeyRound className="w-4 h-4" />
              </div>
              <div>
                <span className="text-[10px] uppercase font-bold text-slate-400 block tracking-wider">
                  Kredensial Login Portal Mitra
                </span>
                <div className="flex flex-wrap items-center gap-2 mt-0.5 text-xs">
                  <span className="text-slate-300 font-mono">Email: <strong>{p.email}</strong></span>
                  <span className="text-slate-600 hidden sm:inline">•</span>
                  <span className="text-slate-400 font-mono flex items-center gap-1.5">
                    Password:
                    <strong className="text-slate-300 font-mono bg-slate-950 px-2 py-0.5 rounded border border-slate-800">
                      ••••••••••••
                    </strong>
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 self-start sm:self-auto">
              <button
                type="button"
                onClick={() => {
                  const fullPartner = partners.find((item) => item.id === p.id) || (p as any);
                  setEditPartnerPasswordTarget(fullPartner);
                  setNewPartnerPasswordInput('');
                }}
                className="py-1.5 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition cursor-pointer shadow-md shadow-indigo-600/30 flex items-center gap-1.5"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>Reset Password</span>
              </button>
            </div>
          </div>

          {/* Partner Financial Banner */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3">
            <div className="p-3 sm:p-4 rounded-xl sm:rounded-2xl bg-slate-900 border border-slate-800">
              <span className="text-[10px] uppercase font-bold text-slate-400 block">Total Omzet All-Time</span>
              <span className="text-sm sm:text-lg font-black text-white font-mono mt-0.5 block truncate">
                Rp {fin.totalGrossRevenue.toLocaleString('id-ID')}
              </span>
            </div>
            <div className="p-3 sm:p-4 rounded-xl sm:rounded-2xl bg-amber-500/10 border border-amber-500/20">
              <span className="text-[10px] uppercase font-bold text-amber-400 block">Bagi Hasil ({p.revenueSharePct}%)</span>
              <span className="text-sm sm:text-lg font-black text-amber-300 font-mono mt-0.5 block truncate">
                Rp {fin.totalPartnerShare.toLocaleString('id-ID')}
              </span>
            </div>
            <div className="p-3 sm:p-4 rounded-xl sm:rounded-2xl bg-emerald-500/10 border border-emerald-500/20">
              <span className="text-[10px] uppercase font-bold text-emerald-400 block">Royalty Minja</span>
              <span className="text-sm sm:text-lg font-black text-emerald-300 font-mono mt-0.5 block truncate">
                Rp {fin.totalMinjaRoyalty.toLocaleString('id-ID')}
              </span>
            </div>
            <div className="p-3 sm:p-4 rounded-xl sm:rounded-2xl bg-slate-900 border border-slate-800">
              <span className="text-[10px] uppercase font-bold text-slate-400 block">Transaksi Selesai</span>
              <span className="text-sm sm:text-lg font-black text-white font-mono mt-0.5 block truncate">
                {fin.totalTransactions} Transaksi
              </span>
            </div>
          </div>

          {/* Drilldown Sub-Tab Navigation */}
          <div className="flex items-center gap-1.5 p-1 bg-slate-900/90 rounded-2xl border border-slate-800 overflow-x-auto no-scrollbar w-full">
            {[
              { id: 'booths' as const, label: `Daftar Booth (${selectedDrilldownPartner.kiosks.length})`, icon: Monitor },
              { id: 'vouchers' as const, label: `Voucher Diskon (${selectedDrilldownPartner.vouchers.length})`, icon: Ticket },
              { id: 'passes' as const, label: `Kode Akses PASS (${selectedDrilldownPartner.accessCodes?.length || 0})`, icon: Banknote },
              { id: 'cashiers' as const, label: `Operator / Kasir (${selectedDrilldownPartner.operators.length})`, icon: Users },
            ].map((subTab) => {
              const Icon = subTab.icon;
              const isActive = drilldownSubTab === subTab.id;
              return (
                <button
                  key={subTab.id}
                  onClick={() => setDrilldownSubTab(subTab.id)}
                  className={`py-2 px-3.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer shrink-0 ${isActive
                    ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/30'
                    : 'text-slate-400 hover:text-white hover:bg-slate-800'
                    }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{subTab.label}</span>
                </button>
              );
            })}
          </div>

          {/* SubTab 1: Booths under this Partner */}
          {drilldownSubTab === 'booths' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {selectedDrilldownPartner.kiosks.map((k) => (
                <div key={k.id} className="p-5 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-3">
                  <div className="flex items-start justify-between">
                    <div>
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-amber-400/10 text-amber-300 border border-amber-400/20 font-bold">
                        {k.code}
                      </span>
                      <h4 className="text-base font-black text-white mt-1.5">{k.name}</h4>
                      <p className="text-xs text-slate-400">📍 {k.location}</p>
                    </div>

                    <span
                      className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${k.isLocked || k.status === 'MAINTENANCE'
                        ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                        : k.status === 'ONLINE'
                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                        : k.status === 'IN_SESSION' || k.status === 'PRINTING'
                        ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/30'
                        : 'bg-slate-800 text-slate-400 border border-slate-700'
                        }`}
                    >
                      {k.isLocked || k.status === 'MAINTENANCE' ? 'Terkunci' : k.status}
                    </span>
                  </div>



                  <div className="flex items-center gap-2 pt-1">
                    <button
                      onClick={() => handleRemoteResetKiosk(k.id, k.code)}
                      className="flex-1 py-2 px-3 rounded-xl bg-slate-800 hover:bg-rose-500/20 text-xs font-bold text-slate-400 hover:text-rose-300 flex items-center justify-center gap-1.5 border border-slate-700 cursor-pointer"
                      title="Bersihkan status sesi macet di Cloud dan kembalikan telemetri ke ONLINE"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Reset Status</span>
                    </button>
                  </div>

                  {/* TOMBOL HAPUS BOOTH & PUTUS AKSES API */}
                  <button
                    onClick={() => {
                      const fullKiosk = kiosks.find((item) => item.id === k.id) || (k as any);
                      setKioskToDelete(fullKiosk);
                    }}
                    className="w-full py-2 px-3 rounded-xl bg-rose-950/40 hover:bg-rose-900/60 text-rose-300 hover:text-rose-100 text-xs font-bold border border-rose-800/50 flex items-center justify-center gap-1.5 transition cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5 text-rose-400" />
                    <span>Hapus Booth & Putus Akses API</span>
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* SubTab 2: Vouchers Created by Partner */}
          {drilldownSubTab === 'vouchers' && (
            <div className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-white">Voucher Promo Mitra</h3>
                  <p className="text-xs text-slate-400 mt-0.5">Kode kupon diskon yang dibuat oleh mitra untuk booth mereka</p>
                </div>
                <span className="text-[10px] font-mono px-3 py-1 rounded-full bg-slate-800 text-slate-400 border border-slate-700">
                  Mode Pengawasan & Audit
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {selectedDrilldownPartner.vouchers.length === 0 ? (
                  <div className="col-span-full text-center py-8 text-xs text-slate-500">
                    Mitra belum membuat voucher promo
                  </div>
                ) : (
                  selectedDrilldownPartner.vouchers.map((v) => (
                    <div key={v.id} className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-2">
                      <div className="flex items-start justify-between">
                        <div>
                          <span className="text-sm font-black font-mono text-amber-400">{v.code}</span>
                          <span className="text-xs text-slate-400 block">{v.name || 'Promo Khusus'}</span>
                        </div>
                        <span
                          className={`text-[9px] px-2 py-0.5 rounded-full font-bold ${v.isActive
                            ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                            : 'bg-slate-800 text-slate-500'
                            }`}
                        >
                          {v.isActive ? 'Aktif' : 'Nonaktif'}
                        </span>
                      </div>

                      <div className="text-xs text-slate-300">
                        Potongan:{' '}
                        <strong>
                          {v.discountType === 'percentage'
                            ? `${v.discountValue}% (Maks Rp ${(v.maxDiscount || 0).toLocaleString('id-ID')})`
                            : `Rp ${v.discountValue.toLocaleString('id-ID')}`}
                        </strong>
                      </div>

                      <div className="text-[11px] text-slate-400 flex justify-between">
                        <span>Pemakaian: {v.usedCount} / {v.usageLimit}</span>
                        <span>Berlaku s/d: {new Date(v.validUntil).toLocaleDateString('id-ID')}</span>
                      </div>

                      <div className="flex items-center gap-2 pt-2 border-t border-slate-800/80">
                        <button
                          onClick={() => handleTogglePartnerVoucher(v.id, v.isActive)}
                          className="flex-1 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] font-bold cursor-pointer"
                        >
                          {v.isActive ? 'Nonaktifkan' : 'Aktifkan'}
                        </button>
                        <button
                          onClick={() => handleDeletePartnerVoucher(v.id)}
                          className="py-1.5 px-3 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 text-[11px] font-bold cursor-pointer"
                        >
                          Hapus
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* SubTab 4: Kode Akses Tunai (PASS-XXXX) under this partner */}
          {drilldownSubTab === 'passes' && (
            <div className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-white">Kode Akses Sesi Tunai (PASS-XXXX)</h3>
                  <p className="text-xs text-slate-400 mt-0.5">Token sesi bayar tunai yang diterbitkan oleh kasir mitra</p>
                </div>
                <span className="text-[10px] font-mono px-3 py-1 rounded-full bg-slate-800 text-slate-400 border border-slate-700">
                  Audit Kasir Tunai Lapangan
                </span>
              </div>

              {(!selectedDrilldownPartner.accessCodes || selectedDrilldownPartner.accessCodes.length === 0) ? (
                <div className="p-8 text-center text-slate-500 bg-slate-950/40 rounded-2xl border border-slate-800 text-xs">
                  Belum ada kode akses tunai yang diterbitkan untuk mitra ini.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {selectedDrilldownPartner.accessCodes.map((ac) => {
                    const isPassExpired =
                      ac.status === 'EXPIRED' || (ac.status === 'ACTIVE' && new Date(ac.expiresAt) < new Date());
                    const badgeClass =
                      ac.status === 'USED'
                        ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/30'
                        : isPassExpired
                        ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                        : ac.status === 'ACTIVE'
                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                        : 'bg-slate-800 text-slate-400 border border-slate-700';
                    const badgeLabel =
                      ac.status === 'USED'
                        ? 'Terpakai'
                        : isPassExpired
                        ? 'Kedaluwarsa'
                        : ac.status === 'ACTIVE'
                        ? 'Aktif'
                        : ac.status;
                    return (
                    <div key={ac.id} className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-black text-sm text-amber-400 bg-amber-400/10 px-2 py-0.5 rounded-lg border border-amber-400/20">
                          {ac.code}
                        </span>
                        <span className={`text-[9px] px-2 py-0.5 rounded-full font-bold ${badgeClass}`}>
                          {badgeLabel}
                        </span>
                      </div>
                      <div className="text-xs text-slate-400 space-y-0.5">
                        <div>Paket: <span className="text-white font-bold">{ac.packageName}</span></div>
                        <div>Nominal: <span className="font-mono text-emerald-400 font-bold">Rp {ac.amount.toLocaleString('id-ID')}</span></div>
                        <div>Kasir: <span className="text-slate-300">{ac.cashierName} • {ac.kioskCode || 'Semua Booth'}</span></div>
                        <div className="text-[10px] text-slate-500 mt-1">
                          Kedaluwarsa: {new Date(ac.expiresAt).toLocaleDateString('id-ID')}
                        </div>
                      </div>
                    </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* SubTab 5: Operators / Cashiers with Reset PIN */}
          {drilldownSubTab === 'cashiers' && (
            <div className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-4">
              <div>
                <h3 className="text-sm font-bold text-white">Staf Kasir & Operator Mitra</h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Akun operator lapangan yang bertugas melayani transaksi tunai dan cetak foto
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {selectedDrilldownPartner.operators.length === 0 ? (
                  <div className="col-span-full text-center py-8 text-xs text-slate-500">
                    Belum ada kasir/operator yang didaftarkan di mitra ini
                  </div>
                ) : (
                  selectedDrilldownPartner.operators.map((op) => (
                    <div key={op.id} className="p-4 rounded-2xl bg-slate-950 border border-slate-800 flex items-center justify-between">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-white">{op.name}</span>
                          <span className="text-[10px] font-mono text-slate-400">(@{op.username})</span>
                        </div>
                        <span className="text-[10px] text-slate-400 mt-0.5 block">Penugasan: {op.kioskName}</span>
                        {op.lastLoginAt && (
                          <span className="text-[9px] text-slate-500 font-mono mt-0.5 block">
                            Login terakhir: {new Date(op.lastLoginAt).toLocaleString('id-ID')}
                          </span>
                        )}
                      </div>

                      <button
                        onClick={() => {
                          setResetPinTarget({ id: op.id, name: op.name });
                          setNewCashierPin('');
                        }}
                        className="py-1.5 px-3 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 text-xs font-bold border border-amber-500/30 flex items-center gap-1.5 cursor-pointer transition"
                      >
                        <Key className="w-3.5 h-3.5" />
                        <span>Reset PIN</span>
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      );
    }

    // JIKA TAMPILAN UTAMA LIST MITRA
    const pq = partnerSearch.trim().toLowerCase();
    const filteredPartners = partners.filter((p) => {
      const isSuspended = p.isActive === false;
      if (partnerStatusFilter === 'ACTIVE' && isSuspended) return false;
      if (partnerStatusFilter === 'SUSPENDED' && !isSuspended) return false;
      if (pq) {
        const hay = `${p.name} ${p.email} ${p.phone || ''}`.toLowerCase();
        if (!hay.includes(pq)) return false;
      }
      return true;
    });

    return (
      <div className="space-y-4 sm:space-y-6 animate-fade-in">
        <div className="p-4 sm:p-5 rounded-2xl sm:rounded-3xl bg-slate-900/60 border border-slate-800 shadow-xl space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
            <div>
              <span className="text-[10px] font-mono uppercase text-indigo-400 font-bold">Master Franchise Directory</span>
              <h1 className="text-lg sm:text-2xl font-black text-white mt-0.5">
                Daftar Seluruh Mitra ({filteredPartners.length} / {partners.length})
              </h1>
              <p className="text-xs text-slate-400 mt-0.5">
                Kelola entitas mitra franchise, kredensial login, bagi hasil royalti, dan penetapan unit booth
              </p>
            </div>

            <button
              onClick={openCreatePartnerModal}
              className="py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-lg shadow-indigo-600/30 transition cursor-pointer self-stretch sm:self-auto"
            >
              <Plus className="w-4 h-4" />
              <span>Daftarkan Mitra Baru</span>
            </button>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-2 border-t border-slate-800/80">
            <div className="relative flex-1 sm:max-w-xs">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={partnerSearch}
                onChange={(e) => setPartnerSearch(e.target.value)}
                placeholder="Cari nama, email, atau nomor WA mitra..."
                className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-8 pr-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
              />
            </div>
            <select
              value={partnerStatusFilter}
              onChange={(e) => setPartnerStatusFilter(e.target.value as any)}
              className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
            >
              <option value="ALL">Semua Status Mitra</option>
              <option value="ACTIVE">Aktif</option>
              <option value="SUSPENDED">Nonaktif (Suspended)</option>
            </select>
          </div>
        </div>

        {/* PARTNERS GRID */}
        {filteredPartners.length === 0 ? (
          <div className="text-center py-12 bg-slate-900/50 rounded-2xl border border-slate-800 text-xs text-slate-500 space-y-2">
            <p>Tidak ada mitra yang cocok dengan pencarian Anda.</p>
            {(partnerSearch || partnerStatusFilter !== 'ALL') && (
              <button
                onClick={() => {
                  setPartnerSearch('');
                  setPartnerStatusFilter('ALL');
                }}
                className="text-indigo-400 hover:underline font-bold"
              >
                Reset Pencarian
              </button>
            )}
          </div>
        ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
          {filteredPartners.map((p) => {
            const partnerKiosks = kiosks.filter((k) => k.partnerId === p.id);
            return (
              <div
                key={p.id}
                className="p-4 sm:p-5 rounded-2xl sm:rounded-3xl bg-slate-900/80 border border-slate-800 hover:border-slate-700 transition-all shadow-xl space-y-3 sm:space-y-4"
              >
                <div className="flex items-start justify-between">
                  <div className="min-w-0 pr-2">
                    <h3 className="text-base font-black text-white truncate">{p.name}</h3>
                    <p className="text-xs text-slate-400 mt-0.5 truncate">✉️ {p.email}</p>
                    {p.phone && <p className="text-xs text-slate-400 truncate">📞 {p.phone}</p>}
                  </div>

                  <div className="flex flex-col items-end gap-1.5 shrink-0">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[9px] font-bold flex items-center gap-1 ${p.isActive !== false
                        ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                        : 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                        }`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${p.isActive !== false ? 'bg-emerald-400 animate-pulse' : 'bg-rose-400'}`} />
                      <span>{p.isActive !== false ? 'Aktif' : 'Nonaktif'}</span>
                    </span>
                    <span className="px-2 py-0.5 rounded-lg bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 text-[10px] font-mono font-bold">
                      {p.revenueSharePct}% Share
                    </span>
                  </div>
                </div>

                {/* KREDENSIAL LOGIN MITRA */}
                <div className="p-3 rounded-2xl bg-slate-950/80 border border-slate-800 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-slate-400 font-bold uppercase tracking-wider text-[10px] flex items-center gap-1.5">
                      <KeyRound className="w-3 h-3 text-amber-400" />
                      <span>Password Login Mitra</span>
                    </span>
                    <span className="text-[10px] text-emerald-400 font-medium">Tersimpan Aman</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-bold text-slate-300 tracking-wide">
                      ••••••••••••
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setEditPartnerPasswordTarget(p);
                        setNewPartnerPasswordInput('');
                      }}
                      className="text-[10px] font-bold text-indigo-400 hover:text-indigo-300 transition cursor-pointer"
                    >
                      Reset Password
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800">
                    <span className="text-[10px] text-slate-400 block font-semibold">Jumlah Booth</span>
                    <span className="text-sm font-black text-white font-mono mt-0.5 block">{partnerKiosks.length} Unit</span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800">
                    <span className="text-[10px] text-slate-400 block font-semibold">Royalty Minja</span>
                    <span className="text-sm font-black text-indigo-400 font-mono mt-0.5 block">
                      {100 - (p.revenueSharePct ?? 70)}%
                    </span>
                  </div>
                </div>

                {/* AKSI KONTROL MITRA (DETAIL, SETTING, TOGGLE AKTIF, HAPUS) */}
                <div className="flex items-center gap-1.5 pt-2 border-t border-slate-800/80">
                  <button
                    onClick={() => fetchPartnerDrilldown(p.id)}
                    className="flex-1 py-2 px-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-md shadow-indigo-600/30 transition cursor-pointer"
                    title="Buka rincian lengkap mitra, booth, voucher, kasir & transaksi"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>Detail</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleOpenEditPartner(p)}
                    className="py-2 px-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 hover:text-white text-xs font-bold flex items-center justify-center gap-1 border border-slate-700 transition cursor-pointer"
                    title="Setting data & profil mitra, no WA, bagi hasil, dan struk"
                  >
                    <Settings className="w-3.5 h-3.5 text-indigo-400" />
                    <span className="hidden sm:inline">Setting</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleTogglePartnerActive(p)}
                    className={`py-2 px-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1 border transition cursor-pointer ${p.isActive !== false
                      ? 'bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 border-amber-500/30'
                      : 'bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
                      }`}
                    title={p.isActive !== false ? "Nonaktifkan Akses Mitra" : "Aktifkan Kembali Akses Mitra"}
                  >
                    <Power className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">{p.isActive !== false ? 'Nonaktif' : 'Aktifkan'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setPartnerToDelete(p)}
                    className="py-2 px-2.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 hover:text-rose-200 text-xs font-bold flex items-center justify-center border border-rose-500/30 transition cursor-pointer"
                    title="Hapus kemitraan permanen & kembalikan seluruh booth ke Pusat"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
        )}
      </div>
    );
  }

  // =============================================================
  // SUB-RENDER: ALL OPERATIONAL MODALS
  // =============================================================
  function renderModals() {
    const selectedPartnerObj =
      globalPartnerFilter !== 'ALL' ? partners.find((p) => p.id === globalPartnerFilter) : undefined;
    const isTxExecutive = executiveModalSource === 'transactions' && Boolean(transactionSummary);
    const txNetRevenue = transactionSummary?.periodGrossRevenue ?? transactionSummary?.totalGrossRevenue ?? 0;
    const txTotalDiscount = transactionSummary?.breakdown?.voucherPromo?.totalDiscountGiven ?? 0;

    return (
      <>
        {/* MODAL RINGKASAN EKSEKUTIF FINANSIAL & BAGI HASIL (Lazy-loaded saat dibuka) */}
        {isExecutiveModalOpen && (
          <Suspense fallback={null}>
            <ExecutiveSummaryModal
              isOpen={isExecutiveModalOpen}
          onClose={() => setIsExecutiveModalOpen(false)}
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
        )}
        {/* MODAL RESET PIN KASIR */}
        {resetPinTarget && (
          <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
            <div className="w-full max-w-sm bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl space-y-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-amber-500/20 text-amber-400 flex items-center justify-center font-bold">
                  <Key className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-white">Reset PIN Kasir</h3>
                  <p className="text-xs text-slate-400">{resetPinTarget.name}</p>
                </div>
              </div>

              <form onSubmit={handleConfirmResetPin} className="space-y-3.5">
                <div>
                  <label className="text-xs font-semibold text-slate-300 block mb-1">PIN Baru (4–12 Karakter):</label>
                  <input
                    type="password"
                    inputMode="numeric"
                    minLength={4}
                    maxLength={12}
                    required
                    value={newCashierPin}
                    onChange={(e) => setNewCashierPin(e.target.value)}
                    placeholder="Masukkan 4-12 karakter PIN"
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-center text-base font-mono tracking-widest text-white focus:outline-none focus:border-amber-500"
                  />
                </div>

                <div className="flex items-center gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setResetPinTarget(null)}
                    className="flex-1 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-300 cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={isResettingPin || newCashierPin.length < 4}
                    className="flex-1 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-xs font-black shadow-lg shadow-amber-600/30 cursor-pointer"
                  >
                    {isResettingPin ? 'Menyimpan...' : 'Simpan PIN Baru'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* MODAL DAFTARKAN MITRA BARU */}
        {isCreatePartnerModalOpen && (
          <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
            <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-indigo-500/20 text-indigo-400 flex items-center justify-center font-bold shrink-0">
                  <Building2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-white">
                    {createdPartnerResult ? 'Mitra Berhasil Didaftarkan!' : 'Daftarkan Mitra Baru'}
                  </h3>
                  <p className="text-xs text-slate-400">
                    {createdPartnerResult
                      ? 'Serahkan kredensial login ini ke pemilik mitra'
                      : 'Pemilik lokasi atau cabang franchise baru'}
                  </p>
                </div>
              </div>

              {createdPartnerResult ? (
                <div className="space-y-3.5 py-1">
                  <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs space-y-1">
                    <span className="font-bold flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                      <span>Akun Mitra Aktif & Siap Login</span>
                    </span>
                    <div className="text-slate-200 font-semibold">
                      {createdPartnerResult.name} • Bagi Hasil {createdPartnerResult.revenueSharePct}% / Royalty {100 - createdPartnerResult.revenueSharePct}%
                    </div>
                  </div>

                  <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-2.5 text-xs">
                    <div>
                      <span className="text-[10px] uppercase font-bold text-slate-500 block">URL Portal Mitra</span>
                      <span className="font-mono text-indigo-300 font-semibold select-all">
                        https://rich.minja.my.id/partner
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-slate-800/80">
                      <div>
                        <span className="text-[10px] uppercase font-bold text-slate-500 block">Email Login</span>
                        <span className="font-mono text-white font-semibold break-all select-all">
                          {createdPartnerResult.email}
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] uppercase font-bold text-slate-500 block">Password Awal</span>
                        <span className="font-mono text-amber-300 font-bold break-all select-all">
                          {createdPartnerResult.password}
                        </span>
                      </div>
                    </div>
                  </div>

                  <p className="text-[11px] text-amber-300/90 bg-amber-500/10 border border-amber-500/20 rounded-xl px-3 py-2">
                    Password awal hanya ditampilkan sekali di layar ini. Pastikan sudah disalin atau dikirim ke mitra.
                  </p>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        const ok = await copyToClipboard(buildPartnerHandoverText(createdPartnerResult));
                        showFeedback(
                          ok ? 'success' : 'error',
                          ok ? 'Kredensial mitra disalin ke clipboard!' : 'Gagal menyalin kredensial.'
                        );
                      }}
                      className="py-2.5 px-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs flex items-center justify-center gap-1.5 cursor-pointer shadow-md shadow-amber-500/20"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>Salin Kredensial</span>
                    </button>

                    <a
                      href={`https://wa.me/${formatWhatsAppNumber(createdPartnerResult.phone)}?text=${encodeURIComponent(
                        buildPartnerHandoverText(createdPartnerResult)
                      )}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs flex items-center justify-center gap-1.5 shadow-md shadow-emerald-600/25"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      <span>Kirim via WA</span>
                    </a>
                  </div>

                  <button
                    type="button"
                    onClick={closeCreatePartnerModal}
                    className="w-full py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200 cursor-pointer"
                  >
                    Tutup
                  </button>
                </div>
              ) : (
                <form onSubmit={handleCreatePartner} className="space-y-3">
                  {createPartnerError && (
                    <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-300 text-xs font-semibold flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                      <span>{createPartnerError}</span>
                    </div>
                  )}

                  <div>
                    <label className="text-xs font-semibold text-slate-300 block mb-1">Nama Mitra / PT:</label>
                    <input
                      type="text"
                      required
                      minLength={2}
                      value={partnerNameInput}
                      onChange={(e) => {
                        setPartnerNameInput(e.target.value);
                        if (createPartnerError) setCreatePartnerError('');
                      }}
                      placeholder="PT Berkah Jaya / Mitra Mall B"
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
                    />
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-slate-300 block mb-1">Email Login Partner:</label>
                    <input
                      type="email"
                      required
                      value={partnerEmailInput}
                      onChange={(e) => {
                        setPartnerEmailInput(e.target.value);
                        if (createPartnerError) setCreatePartnerError('');
                      }}
                      placeholder="mitra@gmail.com"
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-xs font-semibold text-slate-300">Password Login:</label>
                      <span
                        className={`text-[10px] font-mono ${
                          partnerPassInput.length === 0
                            ? 'text-slate-500'
                            : partnerPassInput.length >= 6
                            ? 'text-emerald-400 font-bold'
                            : 'text-amber-400'
                        }`}
                      >
                        {partnerPassInput.length}/6+ karakter
                      </span>
                    </div>
                    <div className="relative">
                      <input
                        type={showCreatePartnerPass ? 'text' : 'password'}
                        required
                        minLength={6}
                        value={partnerPassInput}
                        onChange={(e) => {
                          setPartnerPassInput(e.target.value);
                          if (createPartnerError) setCreatePartnerError('');
                        }}
                        placeholder="Minimal 6 karakter"
                        className="w-full bg-slate-950 border border-slate-700 rounded-xl pl-3 pr-10 py-2 text-xs text-white focus:outline-none focus:border-indigo-500 font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => setShowCreatePartnerPass((prev) => !prev)}
                        className="absolute inset-y-0 right-0 px-3 flex items-center text-slate-400 hover:text-white cursor-pointer"
                        title={showCreatePartnerPass ? 'Sembunyikan password' : 'Lihat password'}
                      >
                        {showCreatePartnerPass ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-slate-300 block mb-1">No. WhatsApp (Opsional):</label>
                    <input
                      type="text"
                      value={partnerPhoneInput}
                      onChange={(e) => setPartnerPhoneInput(e.target.value)}
                      placeholder="08123456789"
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
                    />
                  </div>

                  {/* Preset & Live Preview Bagi Hasil */}
                  <div className="p-3 rounded-2xl bg-slate-950/90 border border-slate-800 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-xs font-semibold text-slate-300">Skema Bagi Hasil:</label>
                      <div className="flex items-center gap-1">
                        {[60, 70, 80].map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => setPartnerSharePctInput(preset)}
                            className={`px-2 py-1 rounded-lg text-[10px] font-mono font-bold border transition cursor-pointer ${
                              partnerSharePctInput === preset
                                ? 'bg-indigo-600 text-white border-indigo-400 shadow-sm'
                                : 'bg-slate-900 text-slate-400 border-slate-700 hover:text-white'
                            }`}
                          >
                            {preset}/{100 - preset}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={5}
                        value={partnerSharePctInput}
                        onChange={(e) => setPartnerSharePctInput(Number(e.target.value))}
                        className="flex-1 accent-indigo-500 cursor-pointer"
                      />
                      <div className="relative w-20">
                        <input
                          type="number"
                          min={0}
                          max={100}
                          value={partnerSharePctInput}
                          onChange={(e) =>
                            setPartnerSharePctInput(Math.max(0, Math.min(100, Number(e.target.value) || 0)))
                          }
                          className="w-full bg-slate-900 border border-slate-700 rounded-lg pl-2.5 pr-6 py-1 text-xs text-white font-mono text-right focus:outline-none focus:border-indigo-500"
                        />
                        <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-slate-400 font-mono">%</span>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <div className="h-2 rounded-full bg-slate-800 overflow-hidden flex">
                        <div
                          className="bg-indigo-500 transition-all duration-200"
                          style={{ width: `${Math.max(0, Math.min(100, partnerSharePctInput))}%` }}
                        />
                        <div
                          className="bg-emerald-500 transition-all duration-200"
                          style={{ width: `${Math.max(0, Math.min(100, 100 - partnerSharePctInput))}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-[11px] font-mono">
                        <span className="text-indigo-300 font-bold">Mitra: {partnerSharePctInput}%</span>
                        <span className="text-emerald-300 font-bold">Royalty Minja: {100 - partnerSharePctInput}%</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 pt-2">
                    <button
                      type="button"
                      onClick={closeCreatePartnerModal}
                      className="flex-1 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-300 cursor-pointer"
                    >
                      Batal
                    </button>
                    <button
                      type="submit"
                      disabled={isCreatingPartner || partnerPassInput.length < 6}
                      className="flex-1 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-black shadow-lg shadow-indigo-600/30 cursor-pointer"
                    >
                      {isCreatingPartner ? 'Mendaftarkan...' : 'Daftarkan Mitra'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        )}

        {/* MODAL DAFTARKAN BOOTH BARU */}
        {isCreateKioskModalOpen && (
          <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
            <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-indigo-500/20 text-indigo-400 flex items-center justify-center font-bold shrink-0">
                  <Monitor className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-white">
                    {createdKioskResult ? 'Booth Siap Diaktivasi!' : 'Daftarkan Booth Baru'}
                  </h3>
                  <p className="text-xs text-slate-400">
                    {createdKioskResult
                      ? 'Tempel API Key ini langsung di aplikasi desktop minja-app'
                      : 'Hubungkan komputer photobooth baru ke jaringan'}
                  </p>
                </div>
              </div>

              {createdKioskResult ? (
                <div className="space-y-3.5 py-1">
                  <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold flex items-center gap-1.5">
                        <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                        <span>Booth Berhasil Didaftarkan!</span>
                      </span>
                      <span
                        className={`text-[9px] px-2 py-0.5 rounded-full font-bold border ${
                          createdKioskResult.isLocked
                            ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                            : 'bg-emerald-500/20 text-emerald-200 border-emerald-500/40'
                        }`}
                      >
                        {createdKioskResult.isLocked ? 'Terkunci / Persiapan' : 'Aktif / Siap Pakai'}
                      </span>
                    </div>
                    <div className="text-slate-200">
                      <strong className="font-mono text-amber-300">{createdKioskResult.code}</strong> • {createdKioskResult.name}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      📍 {createdKioskResult.location} • Mitra:{' '}
                      <span className="text-indigo-300 font-semibold">
                        {partners.find((p) => p.id === createdKioskResult.partnerId)?.name || 'Pusat Minja (Direct)'}
                      </span>
                    </div>
                  </div>

                  {/* Pure API Key Box (Tanpa jargon .env) */}
                  <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] text-slate-400 uppercase font-bold">
                        Kunci Lisensi Booth (minja-app)
                      </span>
                      <span className="text-[10px] font-mono text-amber-400">1 Key = 1 PC Fisik</span>
                    </div>
                    <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-700 font-mono text-xs text-indigo-300 break-all select-all">
                      {createdKioskResult.apiKey}
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          const ok = await copyToClipboard(createdKioskResult.apiKey);
                          showFeedback(
                            ok ? 'success' : 'error',
                            ok ? 'API Key disalin ke clipboard!' : 'Gagal menyalin API Key ke clipboard.'
                          );
                        }}
                        className="py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs flex items-center justify-center gap-1.5 cursor-pointer shadow-md shadow-amber-500/20"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>Salin Key</span>
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const ok = await copyToClipboard(buildBoothActivationGuideText(createdKioskResult));
                          showFeedback(
                            ok ? 'success' : 'error',
                            ok ? 'Panduan aktivasi WA teknisi disalin!' : 'Gagal menyalin panduan teknisi.'
                          );
                        }}
                        className="py-2 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer border border-emerald-500/30"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        <span>Salin Panduan WA</span>
                      </button>
                    </div>
                  </div>

                  {/* Panduan 3 Langkah Aktivasi minja-app */}
                  <div className="p-3.5 rounded-2xl bg-slate-950/70 border border-slate-800/80 space-y-1.5 text-[11px] text-slate-300">
                    <span className="text-[10px] uppercase font-bold text-indigo-400 block">
                      Cara Aktivasi di PC Booth (minja-app)
                    </span>
                    <ol className="list-decimal list-inside space-y-1 text-slate-400 leading-relaxed">
                      <li>Buka aplikasi desktop <strong className="text-slate-200">Minja Photobooth</strong>.</li>
                      <li>Tempel API Key di <strong className="text-slate-200">Layar Aktivasi</strong> (atau Admin → Integrasi API).</li>
                      <li>Identitas booth, galeri Cloudflare R2, & QRIS DOKU terpusat otomatis aktif.</li>
                    </ol>
                  </div>

                  {createdKioskResult.isLocked && (
                    <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/25 text-amber-300 text-[11px] flex items-start gap-2">
                      <Lock className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>
                        Booth disetel <strong>Terkunci / Persiapan</strong>. Kredensial R2 ditahan hingga Anda klik <strong>Buka Kunci Booth</strong> saat go-live.
                      </span>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => openCreateKioskModal(createdKioskResult.partnerId || '')}
                      className="py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-black text-white flex items-center justify-center gap-1.5 cursor-pointer shadow-md shadow-indigo-600/30"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Daftarkan Booth Lagi</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsCreateKioskModalOpen(false);
                        setCreatedKioskResult(null);
                      }}
                      className="py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200 cursor-pointer"
                    >
                      Tutup
                    </button>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleCreateKiosk} className="space-y-3">
                  {createKioskError && (
                    <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-300 text-xs font-semibold flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                      <span>{createKioskError}</span>
                    </div>
                  )}

                  <div>
                    <label className="text-xs font-semibold text-slate-300 block mb-1">Nama Booth:</label>
                    <input
                      type="text"
                      required
                      minLength={2}
                      value={kioskNameInput}
                      onChange={(e) => {
                        setKioskNameInput(e.target.value);
                        if (createKioskError) setCreateKioskError('');
                      }}
                      placeholder="Minja Booth 03 - Mall Gandaria"
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
                    />
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-slate-300 block mb-1">Lokasi / Venue:</label>
                    <input
                      type="text"
                      required
                      minLength={2}
                      value={kioskLocationInput}
                      onChange={(e) => {
                        setKioskLocationInput(e.target.value);
                        if (createKioskError) setCreateKioskError('');
                      }}
                      placeholder="Lantai 1 Depan Funworld"
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-xs font-semibold text-slate-300">Kode Booth (Opsional):</label>
                      {!normalizedKioskCodeInput ? (
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-indigo-500/15 text-indigo-300 border border-indigo-500/25">
                          Otomatis: {nextAutoKioskCode}
                        </span>
                      ) : isDuplicateKioskCode ? (
                        <span className="text-[10px] font-bold text-rose-400">Kode sudah dipakai!</span>
                      ) : (
                        <span className="text-[10px] font-bold text-emerald-400">Kode tersedia ✓</span>
                      )}
                    </div>
                    <input
                      type="text"
                      value={kioskCodeInput}
                      onChange={(e) => {
                        setKioskCodeInput(e.target.value);
                        if (createKioskError) setCreateKioskError('');
                      }}
                      placeholder={`Kosongkan untuk otomatis (${nextAutoKioskCode})`}
                      className={`w-full bg-slate-950 border rounded-xl px-3 py-2 text-xs text-white focus:outline-none uppercase font-mono ${
                        isDuplicateKioskCode
                          ? 'border-rose-500 focus:border-rose-400'
                          : 'border-slate-700 focus:border-indigo-500'
                      }`}
                    />
                    {isDuplicateKioskCode && (
                      <p className="text-[11px] text-rose-400 mt-1">
                        Kode <strong className="font-mono">{normalizedKioskCodeInput}</strong> sudah terdaftar di jaringan.
                      </p>
                    )}
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-xs font-semibold text-slate-300">Tautkan ke Mitra (Opsional):</label>
                      {globalPartnerFilter !== 'ALL' && kioskPartnerIdInput === globalPartnerFilter && (
                        <span className="text-[10px] text-indigo-400 font-semibold">Sesuai filter aktif</span>
                      )}
                    </div>
                    <select
                      value={kioskPartnerIdInput}
                      onChange={(e) => setKioskPartnerIdInput(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
                    >
                      <option value="">
                        -- Pusat Minja (Direct) ({kiosks.filter((k) => !k.partnerId).length} booth) --
                      </option>
                      {partners.map((p) => {
                        const boothCount = kiosks.filter((k) => k.partnerId === p.id).length;
                        return (
                          <option key={p.id} value={p.id}>
                            {p.name} ({boothCount} booth)
                          </option>
                        );
                      })}
                    </select>
                  </div>

                  {/* Status Awal Booth: Aktif vs Terkunci/Persiapan */}
                  <div className="space-y-2 pt-1">
                    <label className="text-xs font-semibold text-slate-300 block">Status Awal Booth:</label>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setKioskInitialLocked(false)}
                        className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${
                          !kioskInitialLocked
                            ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-200'
                            : 'bg-slate-950 border-slate-800 text-slate-400 hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 text-xs font-bold">
                          <Unlock className="w-3.5 h-3.5 text-emerald-400" />
                          <span>Aktif / Siap Pakai</span>
                        </div>
                        <span className="text-[10px] text-slate-400 block mt-0.5 leading-tight">
                          Langsung siap terima sesi
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setKioskInitialLocked(true)}
                        className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${
                          kioskInitialLocked
                            ? 'bg-amber-500/15 border-amber-500/50 text-amber-200'
                            : 'bg-slate-950 border-slate-800 text-slate-400 hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 text-xs font-bold">
                          <Lock className="w-3.5 h-3.5 text-amber-400" />
                          <span>Terkunci / Persiapan</span>
                        </div>
                        <span className="text-[10px] text-slate-400 block mt-0.5 leading-tight">
                          Pre-register sebelum kirim
                        </span>
                      </button>
                    </div>

                    {kioskInitialLocked && (
                      <input
                        type="text"
                        maxLength={200}
                        value={kioskInitialLockReason}
                        onChange={(e) => setKioskInitialLockReason(e.target.value)}
                        placeholder="Catatan persiapan (opsional)"
                        className="w-full bg-slate-950 border border-amber-500/40 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-400"
                      />
                    )}
                  </div>

                  <div className="flex items-center gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setIsCreateKioskModalOpen(false)}
                      className="flex-1 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-300 cursor-pointer"
                    >
                      Batal
                    </button>
                    <button
                      type="submit"
                      disabled={isCreatingKiosk || isDuplicateKioskCode}
                      className="flex-1 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-black shadow-lg shadow-indigo-600/30 cursor-pointer"
                    >
                      {isCreatingKiosk ? 'Mendaftarkan...' : 'Daftarkan Mesin'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        )}

        {/* MODAL EDIT BOOTH & RE-ASSIGN MITRA */}
        {editingKioskTarget && (
          <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
            <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl space-y-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-indigo-500/20 text-indigo-400 flex items-center justify-center font-bold">
                  <Edit3 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-white">Edit Booth [{editingKioskTarget.code}]</h3>
                  <p className="text-xs text-slate-400">Perbarui nama, lokasi, kapasitas roll, atau mitra pemilik</p>
                </div>
              </div>

              <form onSubmit={handleSaveEditKiosk} className="space-y-3">
                <div>
                  <label className="text-xs font-semibold text-slate-300 block mb-1">Nama Booth:</label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    value={editKioskName}
                    onChange={(e) => setEditKioskName(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-300 block mb-1">Lokasi / Venue:</label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    value={editKioskLocation}
                    onChange={(e) => setEditKioskLocation(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-xs font-semibold text-slate-300 block mb-1">Kapasitas Roll:</label>
                    <input
                      type="number"
                      min={50}
                      max={2000}
                      required
                      value={editKioskCapacity}
                      onChange={(e) => setEditKioskCapacity(Number(e.target.value))}
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-slate-300 block mb-1">Mitra Pemilik:</label>
                    <select
                      value={editKioskPartnerId}
                      onChange={(e) => setEditKioskPartnerId(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
                    >
                      <option value="">-- Pusat Minja (Direct) --</option>
                      {partners.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="flex items-center gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setEditingKioskTarget(null)}
                    className="flex-1 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-300 cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={isUpdatingKiosk}
                    className="flex-1 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-black shadow-lg shadow-indigo-600/30 cursor-pointer"
                  >
                    {isUpdatingKiosk ? 'Menyimpan...' : 'Simpan Perubahan'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* ON-DEMAND BOOTH LIVE LOG DRAWER (Lazy-loaded, VPS RAM WS only) */}
        {activeLogKiosk && (
          <Suspense fallback={null}>
            <BoothLiveLogDrawer
              isOpen={Boolean(activeLogKiosk)}
              onClose={handleCloseLiveLogs}
              kiosk={activeLogKiosk}
              liveState={liveBoothsById[activeLogKiosk.id]}
              wsConnected={wsStatus === 'connected'}
              onFetchLogs={handleFetchBoothLogs}
              onStartStream={handleStartLogStream}
              onKeepaliveStream={keepaliveLogStream}
              onStopStream={handleStopLogStream}
              snapshot={logSnapshot}
              streamLines={streamLines}
              isStreaming={isLogStreaming}
              streamStopReason={logStreamStopReason}
              isFetching={isFetchingLogs}
            />
          </Suspense>
        )}

        {/* MODAL KUNCI BOOTH */}
        {isLockKioskModalOpen && targetLockKiosk && (
          <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
            <div className="w-full max-w-sm bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl space-y-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-amber-500/20 text-amber-400 flex items-center justify-center font-bold">
                  <Lock className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-white">Kunci Booth [{targetLockKiosk.code}]?</h3>
                  <p className="text-xs text-slate-400">Kiosk akan masuk ke Mode Pemeliharaan</p>
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-300 block mb-1">Alasan Penguncian:</label>
                <textarea
                  rows={2}
                  value={lockReasonInput}
                  onChange={(e) => setLockReasonInput(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-500 resize-none"
                />
              </div>

              <label className="flex items-start gap-2.5 p-2.5 rounded-xl bg-rose-950/30 border border-rose-500/25 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={lockForceNow}
                  onChange={(e) => setLockForceNow(e.target.checked)}
                  className="mt-0.5 rounded border-slate-600 bg-slate-950 text-rose-500 focus:ring-rose-500 cursor-pointer"
                />
                <span className="text-[11px] text-rose-200 leading-snug">
                  <strong>Paksa Kunci Sekarang</strong> (interupsi sesi pelanggan aktif)
                </span>
              </label>

              <div className="flex items-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsLockKioskModalOpen(false);
                    setLockForceNow(false);
                  }}
                  className="flex-1 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-300 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={isSubmittingLock}
                  onClick={handleConfirmLockKiosk}
                  className="flex-1 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-xs font-black shadow-lg shadow-amber-600/30 cursor-pointer"
                >
                  {isSubmittingLock ? 'Mengunci...' : 'Kunci Booth'}
                </button>
              </div>
            </div>
          </div>
        )}



        {/* MODAL UBAH PASSWORD ADMIN */}
        {isChangePasswordOpen && (
          <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
            <div className="w-full max-w-sm bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl space-y-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-indigo-500/20 text-indigo-400 flex items-center justify-center font-bold">
                  <KeyRound className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-white">Ubah Password Super Admin</h3>
                  <p className="text-xs text-slate-400">Proteksi kredensial akun root / executive</p>
                </div>
              </div>

              <form onSubmit={handleChangePassword} className="space-y-3">
                <div>
                  <label className="text-xs font-semibold text-slate-300 block mb-1">Password Lama:</label>
                  <input
                    type="password"
                    required
                    placeholder="Masukkan password saat ini..."
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2 text-xs font-mono text-white placeholder-slate-600 focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-slate-300 block mb-1">Password Baru:</label>
                  <input
                    type="password"
                    minLength={6}
                    required
                    placeholder="Minimal 6 karakter..."
                    value={newPasswordInput}
                    onChange={(e) => setNewPasswordInput(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2 text-xs font-mono text-white placeholder-slate-600 focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-slate-300 block mb-1">Ulangi Password Baru:</label>
                  <input
                    type="password"
                    minLength={6}
                    required
                    placeholder="Konfirmasi password baru..."
                    value={confirmPasswordInput}
                    onChange={(e) => setConfirmPasswordInput(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2 text-xs font-mono text-white placeholder-slate-600 focus:outline-none focus:border-indigo-500"
                  />
                  {changePasswordError && <p className="text-rose-400 text-xs mt-1">{changePasswordError}</p>}
                </div>

                <div className="flex items-center gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setIsChangePasswordOpen(false)}
                    className="flex-1 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-300 cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={isChangingPassword || !currentPassword || !newPasswordInput || !confirmPasswordInput}
                    className="flex-1 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-black shadow-lg shadow-indigo-600/30 cursor-pointer"
                  >
                    {isChangingPassword ? 'Menyimpan...' : 'Simpan Password'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* MODAL RESEND EMAIL SOFT FILE */}
        {resendModalSession && (
          <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
            <div className="w-full max-w-sm bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl space-y-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-indigo-500/20 text-indigo-400 flex items-center justify-center font-bold">
                  <Mail className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-white">Kirim Ulang Soft File</h3>
                  <p className="text-xs text-slate-400">Sesi #{resendModalSession.code}</p>
                </div>
              </div>

              <form onSubmit={handleResendEmailSubmit} className="space-y-3">
                <div>
                  <label className="text-xs font-semibold text-slate-300 block mb-1">Email Tujuan:</label>
                  <input
                    type="email"
                    required
                    value={targetEmail}
                    onChange={(e) => setTargetEmail(e.target.value)}
                    placeholder="pelanggan@gmail.com"
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-xs text-white focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div className="flex items-center gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setResendModalSession(null)}
                    className="flex-1 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-300 cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={isResendingEmail || !targetEmail}
                    className="flex-1 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-black shadow-lg shadow-indigo-600/30 cursor-pointer"
                  >
                    {isResendingEmail ? 'Mengirim...' : 'Kirim Sekarang'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* MODAL DETAIL TRANSAKSI */}
        {selectedTxDetail && (
          <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
            <div className="w-full max-w-sm bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl space-y-4 max-h-[85vh] overflow-y-auto">
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <span className="text-xs font-mono font-bold text-amber-300">#{selectedTxDetail.orderId}</span>
                <button
                  onClick={() => setSelectedTxDetail(null)}
                  className="text-slate-400 hover:text-white text-xs p-1 cursor-pointer"
                >
                  ✕
                </button>
              </div>

              <div className="space-y-2 text-xs">
                <div className="flex justify-between text-slate-400">
                  <span>Mitra:</span>
                  <span className="font-bold text-white">{selectedTxDetail.partnerName || 'Minja Pusat'}</span>
                </div>
                <div className="flex justify-between text-slate-400">
                  <span>Booth:</span>
                  <span className="font-bold text-white">
                    {selectedTxDetail.kioskName ? `[${selectedTxDetail.kioskCode}] ${selectedTxDetail.kioskName}` : 'Lokal'}
                  </span>
                </div>
                <div className="flex justify-between text-slate-400">
                  <span>Kode Sesi:</span>
                  <span className="font-mono text-white">#{selectedTxDetail.sessionCode}</span>
                </div>
                <div className="flex justify-between text-slate-400">
                  <span>Paket:</span>
                  <span className="font-medium text-white">{selectedTxDetail.packageName}</span>
                </div>
                <div className="flex justify-between text-slate-400">
                  <span>Petugas Kasir:</span>
                  <span className="text-white">{selectedTxDetail.cashierName || 'Self-Service'}</span>
                </div>
                <div className="flex justify-between text-slate-400">
                  <span>Metode:</span>
                  <span className="text-white font-mono uppercase">{selectedTxDetail.paymentType}</span>
                </div>
                <div className="flex justify-between text-slate-400 pt-2 border-t border-slate-800 font-bold text-sm">
                  <span>Total Bayar:</span>
                  <span className="font-mono text-emerald-400">
                    Rp {selectedTxDetail.grossAmount.toLocaleString('id-ID')}
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setSelectedTxDetail(null)}
                className="w-full py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200 cursor-pointer"
              >
                Tutup Rincian
              </button>
            </div>
          </div>
        )}

        {/* ========================================================= */}
        {/* MODAL KONFIRMASI HAPUS BOOTH & PUTUS AKSES API            */}
        {/* ========================================================= */}
        {kioskToDelete && (
          <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
            <div className="w-full max-w-md bg-slate-900 border border-rose-500/40 rounded-3xl p-6 shadow-2xl space-y-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-rose-500/20 text-rose-400 flex items-center justify-center font-bold">
                  <Trash2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-white">Hapus Booth & Putus Akses API?</h3>
                  <p className="text-xs text-rose-300 font-mono">[{kioskToDelete.code}] {kioskToDelete.name}</p>
                </div>
              </div>

              <div className="p-3.5 rounded-2xl bg-rose-950/30 border border-rose-500/30 space-y-2 text-xs text-rose-200">
                <p className="font-bold flex items-center gap-1.5 text-rose-300">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>Peringatan Pemutusan Akses Permanen</span>
                </p>
                <p>
                  Tindakan ini akan <strong>menghapus hardware booth ini secara permanen</strong> dan <strong>mencabut API Key booth</strong>.
                  Komputer di lokasi fisik tidak akan lagi bisa melakukan sinkronisasi atau memproses transaksi.
                </p>
                <p className="text-[11px] text-slate-400">
                  Riwayat transaksi dan sesi masa lalu akan tetap diarsipkan secara aman untuk integritas laporan finansial.
                </p>
              </div>

              <div className="flex items-center gap-2 pt-2">
                <button
                  type="button"
                  disabled={isDeletingKiosk}
                  onClick={() => setKioskToDelete(null)}
                  className="flex-1 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-300 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={isDeletingKiosk}
                  onClick={handleDeleteKioskConfirm}
                  className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-black shadow-lg shadow-rose-600/30 cursor-pointer flex items-center justify-center gap-1.5"
                >
                  {isDeletingKiosk ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span>Menghapus...</span>
                    </>
                  ) : (
                    <>
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Ya, Putus & Hapus</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ========================================================= */}
        {/* MODAL UBAH PASSWORD MITRA                                 */}
        {/* ========================================================= */}
        {editPartnerPasswordTarget && (
          <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
            <div className="w-full max-w-sm bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl space-y-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-amber-500/20 text-amber-400 flex items-center justify-center font-bold">
                  <KeyRound className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-white">Ubah Password Mitra</h3>
                  <p className="text-xs text-slate-400">{editPartnerPasswordTarget.name}</p>
                </div>
              </div>

              <form onSubmit={handleUpdatePartnerPasswordSubmit} className="space-y-3">
                <div>
                  <label className="text-xs font-semibold text-slate-300 block mb-1">Email Mitra:</label>
                  <input
                    type="text"
                    disabled
                    value={editPartnerPasswordTarget.email}
                    className="w-full bg-slate-950/60 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-400 font-mono"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-slate-300 block mb-1">Password Baru:</label>
                  <input
                    type="text"
                    required
                    value={newPartnerPasswordInput}
                    onChange={(e) => setNewPartnerPasswordInput(e.target.value)}
                    placeholder="Masukkan password baru mitra"
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500 font-mono"
                  />
                </div>

                <div className="flex items-center gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setEditPartnerPasswordTarget(null);
                      setNewPartnerPasswordInput('');
                    }}
                    className="flex-1 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-300 cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={isUpdatingPartnerPassword || !newPartnerPasswordInput}
                    className="flex-1 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-xs font-black shadow-lg shadow-amber-600/30 cursor-pointer"
                  >
                    {isUpdatingPartnerPassword ? 'Menyimpan...' : 'Simpan Password'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* ========================================================= */}
        {/* MODAL SETTING / EDIT PROFIL & DATA MITRA                  */}
        {/* ========================================================= */}
        {settingPartnerTarget && (
          <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
            <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-indigo-500/20 text-indigo-400 flex items-center justify-center font-bold">
                  <Settings className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-white">Setting Profil & Data Mitra</h3>
                  <p className="text-xs text-slate-400">{settingPartnerTarget.name}</p>
                </div>
              </div>

              <form onSubmit={handleSavePartnerSettings} className="space-y-3">
                <div>
                  <label className="text-xs font-semibold text-slate-300 block mb-1">Nama Mitra / PT / Brand:</label>
                  <input
                    type="text"
                    required
                    value={editPartnerName}
                    onChange={(e) => setEditPartnerName(e.target.value)}
                    placeholder="PT Berkah Jaya / Mitra Mall A"
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label className="text-xs font-semibold text-slate-300 block mb-1">Email Login Mitra:</label>
                    <input
                      type="email"
                      required
                      value={editPartnerEmail}
                      onChange={(e) => setEditPartnerEmail(e.target.value)}
                      placeholder="mitra@gmail.com"
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
                    />
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-slate-300 block mb-1">No. WhatsApp / Kontak:</label>
                    <input
                      type="text"
                      value={editPartnerPhone}
                      onChange={(e) => setEditPartnerPhone(e.target.value)}
                      placeholder="08123456789"
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label className="text-xs font-semibold text-slate-300 block mb-1">Bagi Hasil Mitra (%):</label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      required
                      value={editPartnerSharePct}
                      onChange={(e) => setEditPartnerSharePct(Number(e.target.value))}
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500 font-mono"
                    />
                    <span className="text-[10px] text-slate-500 mt-0.5 block">Royalty Minja: {100 - editPartnerSharePct}%</span>
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-slate-300 block mb-1">Status Kemitraan:</label>
                    <select
                      value={editPartnerIsActive ? 'active' : 'suspended'}
                      onChange={(e) => setEditPartnerIsActive(e.target.value === 'active')}
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500 font-bold"
                    >
                      <option value="active">🟢 Aktif (Normal)</option>
                      <option value="suspended">🔴 Nonaktif (Suspended)</option>
                    </select>
                    <span className="text-[10px] text-slate-500 mt-0.5 block">
                      {editPartnerIsActive ? 'Mitra & booth beroperasi normal' : 'Akses login & booth dibekukan'}
                    </span>
                  </div>
                </div>

                <div className="space-y-2 pt-1 border-t border-slate-800">
                  <span className="text-[11px] font-bold text-slate-300 block">Kustomisasi Struk Cetak Termal:</span>
                  <div>
                    <label className="text-[10px] text-slate-400 block mb-1">Header Struk (Nama Usaha di Struk):</label>
                    <input
                      type="text"
                      value={editPartnerHeader}
                      onChange={(e) => setEditPartnerHeader(e.target.value)}
                      placeholder="MINJA PHOTOBOOTH - MALL A"
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-1.5 text-xs text-white focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-400 block mb-1">Footer Struk (Pesan Penutup):</label>
                    <input
                      type="text"
                      value={editPartnerFooter}
                      onChange={(e) => setEditPartnerFooter(e.target.value)}
                      placeholder="Terima kasih atas kunjungan Anda!"
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-1.5 text-xs text-white focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                </div>

                <div className="flex items-center gap-2 pt-3 border-t border-slate-800">
                  <button
                    type="button"
                    onClick={() => setSettingPartnerTarget(null)}
                    className="flex-1 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-300 cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingPartnerSettings}
                    className="flex-1 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-black shadow-lg shadow-indigo-600/30 cursor-pointer flex items-center justify-center gap-1.5"
                  >
                    {isSavingPartnerSettings ? (
                      <>
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                        <span>Menyimpan...</span>
                      </>
                    ) : (
                      <span>Simpan Pengaturan</span>
                    )}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* ========================================================= */}
        {/* MODAL KONFIRMASI HAPUS MITRA (PUTUS KEMITRAAN)            */}
        {/* ========================================================= */}
        {partnerToDelete && (
          <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
            <div className="w-full max-w-md bg-slate-900 border border-rose-500/40 rounded-3xl p-6 shadow-2xl space-y-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-rose-500/20 text-rose-400 flex items-center justify-center font-bold">
                  <Trash2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-white">Hapus Kemitraan Mitra?</h3>
                  <p className="text-xs text-rose-300 font-mono">{partnerToDelete.name}</p>
                </div>
              </div>

              <div className="p-3.5 rounded-2xl bg-rose-950/30 border border-rose-500/30 space-y-2 text-xs text-rose-200">
                <p className="font-bold flex items-center gap-1.5 text-rose-300">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>Peringatan Pemutusan Kemitraan Permanen</span>
                </p>
                <p>
                  Tindakan ini akan <strong>menghapus akun mitra [{partnerToDelete.name}] dan mencabut seluruh akses login operator/kasirnya</strong>.
                </p>
                <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800 text-[11px] text-slate-300 space-y-1">
                  <span className="font-bold text-amber-300 block">🛡️ Keamanan Aset Hardware Booth:</span>
                  <p>
                    Seluruh unit booth yang sebelumnya terdaftar pada mitra ini <strong>tidak akan terhapus</strong>, melainkan <strong>otomatis dikembalikan ke kendali langsung Minja Pusat</strong>.
                  </p>
                </div>
                <p className="text-[11px] text-slate-400">
                  Riwayat transaksi finansial masa lalu tetap diarsipkan secara aman untuk audit dan pelaporan.
                </p>
              </div>

              <div className="flex items-center gap-2 pt-2">
                <button
                  type="button"
                  disabled={isDeletingPartner}
                  onClick={() => setPartnerToDelete(null)}
                  className="flex-1 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-300 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={isDeletingPartner}
                  onClick={handleDeletePartnerConfirm}
                  className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-black shadow-lg shadow-rose-600/30 cursor-pointer flex items-center justify-center gap-1.5"
                >
                  {isDeletingPartner ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span>Menghapus...</span>
                    </>
                  ) : (
                    <>
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Ya, Putus & Hapus</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        )}

      </>
    );
  }
};
