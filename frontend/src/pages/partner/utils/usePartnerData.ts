// frontend/src/pages/partner/utils/usePartnerData.ts
// Encapsulates PartnerPortal data states, debounced search, tab-scoped fetch effects, refresh, and CSV export

import { useState, useEffect, useCallback } from 'react';
import { cloudApi } from '../../../services/cloudApi';
import { getWibDateString } from '../../../utils/formatters';
import type {
  KioskItem,
  OperatorItem,
  PartnerItem,
  AccessCodeItem,
  PartnerFinancialAnalyticsResponse,
  PartnerTransactionItem,
  PartnerSessionItem,
  PartnerVoucherItem,
} from '../../../types/api';
import type { TabKey, ShowNotificationFn } from './partnerHelpers';

export interface UsePartnerDataOptions {
  partnerToken: string | null;
  activeTab: TabKey;
  setPartnerInfo: React.Dispatch<React.SetStateAction<PartnerItem | null>>;
  showNotification: ShowNotificationFn;
}

export function usePartnerData({
  partnerToken,
  activeTab,
  setPartnerInfo,
  showNotification,
}: UsePartnerDataOptions) {
  // Shared Data States
  const [myKiosks, setMyKiosks] = useState<KioskItem[]>([]);
  const [myOperators, setMyOperators] = useState<OperatorItem[]>([]);
  const [myPasses, setMyPasses] = useState<AccessCodeItem[]>([]);
  const [vouchers, setVouchers] = useState<PartnerVoucherItem[]>([]);
  const [sessions, setSessions] = useState<PartnerSessionItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingVouchers, setIsLoadingVouchers] = useState(false);
  const [isLoadingSessions, setIsLoadingSessions] = useState(false);

  // Financial & Transactions states
  const [financialPeriod, setFinancialPeriod] = useState<string>('today');
  const [financialKioskId, setFinancialKioskId] = useState<string>('ALL');
  const [financialStartDate, setFinancialStartDate] = useState<string>('');
  const [financialEndDate, setFinancialEndDate] = useState<string>('');
  const [financialData, setFinancialData] = useState<PartnerFinancialAnalyticsResponse | null>(null);
  const [isLoadingFinancial, setIsLoadingFinancial] = useState(false);

  const [transactions, setTransactions] = useState<PartnerTransactionItem[]>([]);
  const [txSearch, setTxSearch] = useState<string>('');
  const [txStatus, setTxStatus] = useState<string>('ALL');
  const [txPage, setTxPage] = useState<number>(1);
  const [txTotalPages, setTxTotalPages] = useState<number>(1);
  const [txTotal, setTxTotal] = useState<number>(0);
  const [isLoadingTx, setIsLoadingTx] = useState(false);
  const [isExportingCsv, setIsExportingCsv] = useState(false);

  // Sessions filter & pagination
  const [sessionKioskFilter, setSessionKioskFilter] = useState('ALL');
  const [sessionSearch, setSessionSearch] = useState('');
  const [sessionPage, setSessionPage] = useState(1);
  const [sessionTotalPages, setSessionTotalPages] = useState(1);

  const resetPartnerData = useCallback(() => {
    setMyKiosks([]);
    setMyOperators([]);
    setMyPasses([]);
    setVouchers([]);
    setSessions([]);
    setFinancialData(null);
    setTransactions([]);
  }, []);

  // 1. Fetch Booths & Core Profile
  const fetchKiosksAndProfile = useCallback(async () => {
    if (!partnerToken) return;
    setIsLoading(true);
    try {
      const [kiosksRes, profileRes] = await Promise.all([
        cloudApi.getMyKiosks(partnerToken),
        cloudApi.getPartnerProfile(partnerToken),
      ]);
      if (kiosksRes.success && kiosksRes.data) setMyKiosks(kiosksRes.data);
      if (profileRes.success && profileRes.data) {
        setPartnerInfo((prev) => {
          const next: PartnerItem = {
            ...(prev ?? { kiosksCount: 0, operatorsCount: 0 }),
            ...profileRes.data,
          };
          localStorage.setItem('minja_partner_info', JSON.stringify(next));
          return next;
        });
      }
    } catch (e: any) {
      console.error('Failed to load kiosks/profile:', e);
    } finally {
      setIsLoading(false);
    }
  }, [partnerToken, setPartnerInfo]);

  // 2. Fetch Financial Analytics
  const fetchFinancialAnalytics = useCallback(async () => {
    if (!partnerToken) return;
    if (
      financialPeriod === 'custom' &&
      (!financialStartDate || !financialEndDate || financialStartDate > financialEndDate)
    ) {
      return;
    }
    setIsLoadingFinancial(true);
    try {
      const res = await cloudApi.getPartnerFinancialAnalytics(partnerToken, {
        period: financialPeriod,
        kioskId: financialKioskId !== 'ALL' ? financialKioskId : undefined,
        startDate: financialPeriod === 'custom' ? financialStartDate : undefined,
        endDate: financialPeriod === 'custom' ? financialEndDate : undefined,
      });
      if (res.success && res.data) setFinancialData(res.data);
    } catch (e: any) {
      console.error('Failed to load financial analytics:', e);
    } finally {
      setIsLoadingFinancial(false);
    }
  }, [partnerToken, financialPeriod, financialKioskId, financialStartDate, financialEndDate]);

  // Debounce pencarian transaksi & sesi 400ms agar tidak memicu request pada setiap ketikan huruf
  const [debouncedTxSearch, setDebouncedTxSearch] = useState(txSearch);
  const [debouncedSessionSearch, setDebouncedSessionSearch] = useState(sessionSearch);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedTxSearch(txSearch), 400);
    return () => clearTimeout(t);
  }, [txSearch]);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSessionSearch(sessionSearch), 400);
    return () => clearTimeout(t);
  }, [sessionSearch]);

  // 3. Fetch Transactions (terpisah dari fetchFinancialAnalytics agar cari/paging tidak memicu reload analitik)
  const fetchTransactions = useCallback(async () => {
    if (!partnerToken) return;
    if (
      financialPeriod === 'custom' &&
      (!financialStartDate || !financialEndDate || financialStartDate > financialEndDate)
    ) {
      return;
    }
    setIsLoadingTx(true);
    try {
      const res = await cloudApi.getPartnerTransactions(partnerToken, {
        kioskId: financialKioskId !== 'ALL' ? financialKioskId : undefined,
        status: txStatus !== 'ALL' ? txStatus : undefined,
        search: debouncedTxSearch.trim() || undefined,
        period: financialPeriod,
        startDate: financialPeriod === 'custom' ? financialStartDate : undefined,
        endDate: financialPeriod === 'custom' ? financialEndDate : undefined,
        page: txPage,
        limit: 15,
      });
      if (res.success && res.data) {
        setTransactions(res.data.items);
        setTxTotalPages(res.data.pagination.totalPages);
        setTxTotal(res.data.pagination.total);
      }
    } catch (e: any) {
      console.error('Failed to load transactions:', e);
    } finally {
      setIsLoadingTx(false);
    }
  }, [
    partnerToken,
    financialKioskId,
    txStatus,
    debouncedTxSearch,
    financialPeriod,
    financialStartDate,
    financialEndDate,
    txPage,
  ]);

  // 4. Fetch Vouchers
  const fetchVouchers = useCallback(async () => {
    if (!partnerToken) return;
    setIsLoadingVouchers(true);
    try {
      const res = await cloudApi.getPartnerVouchers(partnerToken);
      if (res.success && res.data) setVouchers(res.data);
    } catch (e: any) {
      console.error('Failed to load vouchers:', e);
    } finally {
      setIsLoadingVouchers(false);
    }
  }, [partnerToken]);

  // 5. Fetch Customer Sessions
  const fetchSessions = useCallback(async () => {
    if (!partnerToken) return;
    setIsLoadingSessions(true);
    try {
      const res = await cloudApi.getPartnerSessions(partnerToken, {
        kioskId: sessionKioskFilter !== 'ALL' ? sessionKioskFilter : undefined,
        search: debouncedSessionSearch.trim() || undefined,
        page: sessionPage,
        limit: 15,
      });
      if (res.success && res.data) {
        setSessions(res.data.items);
        setSessionTotalPages(res.data.pagination.totalPages);
      }
    } catch (e: any) {
      console.error('Failed to load sessions:', e);
    } finally {
      setIsLoadingSessions(false);
    }
  }, [partnerToken, sessionKioskFilter, debouncedSessionSearch, sessionPage]);

  // 6. Fetch Operators & Passes
  const fetchOperatorsAndPasses = useCallback(async () => {
    if (!partnerToken) return;
    try {
      const [opsRes, passesRes] = await Promise.all([
        cloudApi.getPartnerOperators(partnerToken),
        cloudApi.getPartnerPasses(partnerToken, 100),
      ]);
      if (opsRes.success && opsRes.data) setMyOperators(opsRes.data);
      if (passesRes.success && passesRes.data) setMyPasses(passesRes.data);
    } catch (e: any) {
      console.error('Failed to load operators & passes:', e);
    }
  }, [partnerToken]);

  // Initial load (master kiosks & profile; analytics/transactions dimuat terpisah di bawah agar tidak double-fetch)
  useEffect(() => {
    if (partnerToken) fetchKiosksAndProfile();
  }, [partnerToken, fetchKiosksAndProfile]);

  // Effect terpisah untuk analitik (TIDAK terpicu oleh perubahan txSearch / txStatus / txPage!)
  useEffect(() => {
    if (!partnerToken || activeTab !== 'analytics') return;
    fetchFinancialAnalytics();
  }, [activeTab, partnerToken, fetchFinancialAnalytics]);

  // Effect terpisah untuk daftar transaksi (terpicu oleh filter transaksi & debouncedTxSearch saja)
  useEffect(() => {
    if (!partnerToken || activeTab !== 'analytics') return;
    fetchTransactions();
  }, [activeTab, partnerToken, fetchTransactions]);

  // Fetch data untuk tab lain sesuai tab aktif
  useEffect(() => {
    if (!partnerToken || activeTab === 'analytics') return;
    if (activeTab === 'vouchers') {
      fetchVouchers();
    } else if (activeTab === 'sessions') {
      fetchSessions();
    } else if (activeTab === 'kiosks') {
      fetchKiosksAndProfile();
    } else if (activeTab === 'receipt') {
      fetchKiosksAndProfile();
      fetchOperatorsAndPasses();
    } else if (activeTab === 'operators' || activeTab === 'passes') {
      fetchOperatorsAndPasses();
    }
  }, [activeTab, partnerToken, fetchVouchers, fetchSessions, fetchKiosksAndProfile, fetchOperatorsAndPasses]);

  const handleRefreshActiveTab = () => {
    if (activeTab === 'analytics') {
      if (
        financialPeriod === 'custom' &&
        (!financialStartDate || !financialEndDate || financialStartDate > financialEndDate)
      ) {
        showNotification(undefined, 'Pilih rentang tanggal kustom yang valid terlebih dahulu.');
        return;
      }
      fetchFinancialAnalytics();
      fetchTransactions();
    } else if (activeTab === 'vouchers') {
      fetchVouchers();
    } else if (activeTab === 'sessions') {
      fetchSessions();
    } else if (activeTab === 'kiosks') {
      fetchKiosksAndProfile();
    } else if (activeTab === 'receipt') {
      fetchKiosksAndProfile();
      fetchOperatorsAndPasses();
    } else {
      fetchOperatorsAndPasses();
    }
    showNotification('Data berhasil disegarkan.');
  };

  const handleExportCsv = async () => {
    if (!partnerToken) return;
    if (
      financialPeriod === 'custom' &&
      (!financialStartDate || !financialEndDate || financialStartDate > financialEndDate)
    ) {
      showNotification(undefined, 'Rentang tanggal kustom tidak valid untuk ekspor CSV.');
      return;
    }
    setIsExportingCsv(true);
    try {
      const csvString = await cloudApi.exportPartnerTransactionsCsv(partnerToken, {
        kioskId: financialKioskId !== 'ALL' ? financialKioskId : undefined,
        status: txStatus !== 'ALL' ? txStatus : undefined,
        search: txSearch.trim() || undefined,
        period: financialPeriod,
        startDate: financialPeriod === 'custom' ? financialStartDate : undefined,
        endDate: financialPeriod === 'custom' ? financialEndDate : undefined,
      });

      if (!csvString) {
        showNotification(undefined, 'Gagal mengunduh CSV atau data kosong.');
        return;
      }

      const blob = new Blob([csvString], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.setAttribute('href', url);
      link.setAttribute('download', `transaksi-mitra-${getWibDateString()}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showNotification('Laporan transaksi berhasil diekspor ke file CSV.');
    } catch (e: any) {
      showNotification(undefined, 'Gagal mengekspor data: ' + e?.message);
    } finally {
      setIsExportingCsv(false);
    }
  };

  return {
    myKiosks,
    setMyKiosks,
    myOperators,
    myPasses,
    vouchers,
    sessions,
    isLoading,
    isLoadingVouchers,
    isLoadingSessions,
    financialPeriod,
    setFinancialPeriod,
    financialKioskId,
    setFinancialKioskId,
    financialStartDate,
    setFinancialStartDate,
    financialEndDate,
    setFinancialEndDate,
    financialData,
    isLoadingFinancial,
    transactions,
    txSearch,
    setTxSearch,
    txStatus,
    setTxStatus,
    txPage,
    setTxPage,
    txTotalPages,
    txTotal,
    isLoadingTx,
    isExportingCsv,
    sessionKioskFilter,
    setSessionKioskFilter,
    sessionSearch,
    setSessionSearch,
    sessionPage,
    setSessionPage,
    sessionTotalPages,
    fetchKiosksAndProfile,
    fetchFinancialAnalytics,
    fetchTransactions,
    fetchVouchers,
    fetchSessions,
    fetchOperatorsAndPasses,
    handleRefreshActiveTab,
    handleExportCsv,
    resetPartnerData,
  };
}
