// frontend/src/pages/owner/utils/useOwnerData.ts
// Encapsulates OwnerPortal master data states, global filters, debounced searches,
// active-tab-aware polling/visibility refresh, and CSV export.

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { cloudApi } from '../../../services/cloudApi';
import { getWibDateString, getWibMonthString, getWibDateOffsetString } from '../../../utils/formatters';
import type {
  CategorizedTransactionItem,
  TransactionSummaryDto,
  TransactionCategory,
  TransactionStatus,
  KioskItem,
  PartnerItem,
  NetworkFinancialAnalyticsResponse,
  NetworkSessionItem,
} from '../../../types/api';
import type {
  TabKey,
  NetworkPeriod,
  TxDateMode,
  ShowFeedbackFn,
} from './ownerHelpers';

export interface UseOwnerDataOptions {
  token: string | null;
  activeTab: TabKey;
  showFeedback: ShowFeedbackFn;
  onUnauthorized: () => void;
}

export function useOwnerData({
  token,
  activeTab,
  showFeedback,
  onUnauthorized,
}: UseOwnerDataOptions) {
  // ==========================================
  // CORE DATA STATES
  // ==========================================
  const [kiosks, setKiosks] = useState<KioskItem[]>([]);
  const [partners, setPartners] = useState<PartnerItem[]>([]);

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

  // ==========================================
  // 1. EXECUTIVE NETWORK ANALYTICS STATE
  // ==========================================
  const [networkPeriod, setNetworkPeriod] = useState<NetworkPeriod>('today');
  const [customStartDate, setCustomStartDate] = useState<string>(() => getWibDateOffsetString(-7));
  const [customEndDate, setCustomEndDate] = useState<string>(() => getWibDateString());
  const [networkAnalytics, setNetworkAnalytics] = useState<NetworkFinancialAnalyticsResponse | null>(null);
  const [isAnalyticsLoading, setIsAnalyticsLoading] = useState(false);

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
  // 2. SESSIONS FEED WITH FULL IDENTITY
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
  // 3. TRANSACTIONS LEDGER (MULTI-TIER)
  // ==========================================
  const [transactions, setTransactions] = useState<CategorizedTransactionItem[]>([]);
  const [transactionTotal, setTransactionTotal] = useState<number>(0);
  const [transactionSummary, setTransactionSummary] = useState<TransactionSummaryDto | null>(null);
  const [txCategoryFilter, setTxCategoryFilter] = useState<TransactionCategory | 'ALL'>('ALL');
  const [txStatusFilter, setTxStatusFilter] = useState<TransactionStatus | 'ALL'>('ALL');
  const [txDateMode, setTxDateMode] = useState<TxDateMode>('today');
  const [txSelectedDate, setTxSelectedDate] = useState<string>(() => getWibDateString());
  const [txSelectedMonth, setTxSelectedMonth] = useState<string>(() => getWibMonthString());
  const [txStartDate, setTxStartDate] = useState<string>(() => getWibDateOffsetString(-7));
  const [txEndDate, setTxEndDate] = useState<string>(() => getWibDateString());
  const [txSearchQuery, setTxSearchQuery] = useState<string>('');
  const [debouncedTxSearchQuery, setDebouncedTxSearchQuery] = useState<string>('');
  const [txPage, setTxPage] = useState<number>(1);
  const [txLimit] = useState<number>(15);
  const [txTotalPages, setTxTotalPages] = useState<number>(1);
  const [isExportingCsv, setIsExportingCsv] = useState(false);

  // Debounce pencarian transaksi 400ms agar tidak menembak Supabase pada setiap ketikan huruf
  useEffect(() => {
    const t = setTimeout(() => setDebouncedTxSearchQuery(txSearchQuery), 400);
    return () => clearTimeout(t);
  }, [txSearchQuery]);

  // Handle partner filter change
  const handlePartnerFilterChange = useCallback((pId: string) => {
    setGlobalPartnerFilter(pId);
    setGlobalKioskFilter('ALL');
    setSessionPage(1);
    setTxPage(1);
  }, []);

  const handleResetGlobalFilters = useCallback(() => {
    setGlobalPartnerFilter('ALL');
    setGlobalKioskFilter('ALL');
    setSessionPage(1);
    setTxPage(1);
  }, []);

  const handleKioskFilterChange = useCallback((kId: string) => {
    setGlobalKioskFilter(kId);
    setSessionPage(1);
    setTxPage(1);
  }, []);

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

  const handleExportTransactionsCsv = useCallback(async () => {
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
  }, [
    txDateMode,
    txStartDate,
    txEndDate,
    txCategoryFilter,
    txStatusFilter,
    txSelectedDate,
    txSelectedMonth,
    globalPartnerFilter,
    globalKioskFilter,
    txSearchQuery,
    token,
    showFeedback,
  ]);

  // ==========================================
  // 4. MASTER DATA FETCHING (ACTIVE-TAB AWARE, ANTI DOUBLE-FETCH & IN-FLIGHT GUARD)
  // ==========================================
  const hasInitializedMasterRef = useRef(false);
  const isFetchingMasterRef = useRef(false);
  const lastMasterFetchAtRef = useRef(0);
  const onUnauthorizedRef = useRef(onUnauthorized);

  useEffect(() => {
    onUnauthorizedRef.current = onUnauthorized;
  }, [onUnauthorized]);

  useEffect(() => {
    if (!token) {
      hasInitializedMasterRef.current = false;
    }
  }, [token]);

  const resetOwnerData = useCallback(() => {
    hasInitializedMasterRef.current = false;
    setKiosks([]);
    setPartners([]);
    setNetworkAnalytics(null);
    setNetworkSessions([]);
    setTransactions([]);
    setTransactionSummary(null);
  }, []);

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

      if (
        (kiosksRes && !kiosksRes.success && kiosksRes.error?.code === 'UNAUTHORIZED') ||
        (partnersRes && !partnersRes.success && partnersRes.error?.code === 'UNAUTHORIZED')
      ) {
        onUnauthorizedRef.current();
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

  return {
    // Master lists
    kiosks,
    setKiosks,
    partners,
    setPartners,
    // Global filters
    globalPartnerFilter,
    setGlobalPartnerFilter,
    globalKioskFilter,
    setGlobalKioskFilter,
    availableKiosksForFilter,
    handlePartnerFilterChange,
    handleKioskFilterChange,
    handleResetGlobalFilters,
    // Overview analytics
    networkPeriod,
    setNetworkPeriod,
    customStartDate,
    setCustomStartDate,
    customEndDate,
    setCustomEndDate,
    networkAnalytics,
    isAnalyticsLoading,
    // Sessions
    networkSessions,
    sessionSearch,
    setSessionSearch,
    sessionStatus,
    setSessionStatus,
    sessionPage,
    setSessionPage,
    sessionTotalPages,
    sessionTotalCount,
    isSessionsLoading,
    // Transactions
    transactions,
    transactionTotal,
    transactionSummary,
    txCategoryFilter,
    setTxCategoryFilter,
    txStatusFilter,
    setTxStatusFilter,
    txDateMode,
    setTxDateMode,
    txSelectedDate,
    setTxSelectedDate,
    txSelectedMonth,
    setTxSelectedMonth,
    txStartDate,
    setTxStartDate,
    txEndDate,
    setTxEndDate,
    txSearchQuery,
    setTxSearchQuery,
    txPage,
    setTxPage,
    txTotalPages,
    isExportingCsv,
    handleExportTransactionsCsv,
    // Master sync & reset
    fetchAllData,
    resetOwnerData,
  };
}
