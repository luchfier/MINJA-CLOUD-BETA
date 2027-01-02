// frontend/src/pages/operator/utils/useOperatorData.ts
// Encapsulates OperatorPortal data states, multi-booth switcher, sequence-guarded fetching, polling & visibility refresh

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { cloudApi } from '../../../services/cloudApi';
import type { RecentSessionItem, AccessCodeItem } from '../../../types/api';
import {
  getEffectivePassStatus,
  getWibDateKey,
  type OperatorShiftSummary,
  type OperatorStatusMessage,
  type OperatorTabKey,
  type ReceiptWidthOption,
} from './operatorHelpers';

export interface UseOperatorDataOptions {
  operatorToken: string | null;
  activeTab: OperatorTabKey;
  setReceiptWidth: (width: ReceiptWidthOption) => void;
  setStatusMessage: (msg: OperatorStatusMessage | null) => void;
}

export function useOperatorData({
  operatorToken,
  activeTab,
  setReceiptWidth,
  setStatusMessage,
}: UseOperatorDataOptions) {
  const [kioskStatus, setKioskStatus] = useState<any | null>(null);
  const [recentSessions, setRecentSessions] = useState<RecentSessionItem[]>([]);
  const [myPasses, setMyPasses] = useState<AccessCodeItem[]>([]);
  const [shiftSummary, setShiftSummary] = useState<OperatorShiftSummary | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  // Multi-Booth Switcher State (untuk operator dengan penugasan "Semua Booth")
  const [selectedKioskId, setSelectedKioskId] = useState<string>(() => {
    return sessionStorage.getItem('minja_operator_kiosk_id') || '';
  });

  const kioskStatusRef = useRef<any | null>(null);
  const selectedKioskIdRef = useRef<string>(selectedKioskId);
  selectedKioskIdRef.current = selectedKioskId;
  const activeTabRef = useRef<OperatorTabKey>(activeTab);
  activeTabRef.current = activeTab;
  const hasInitializedReceiptWidthRef = useRef(false);
  const isFetchingOperatorRef = useRef(false);
  const operatorFetchSeqRef = useRef(0);
  const lastOperatorFetchAtRef = useRef(0);
  const hasMountedTabRef = useRef(false);

  useEffect(() => {
    kioskStatusRef.current = kioskStatus;
  }, [kioskStatus]);

  const resetOperatorData = useCallback(() => {
    sessionStorage.removeItem('minja_operator_kiosk_id');
    selectedKioskIdRef.current = '';
    setSelectedKioskId('');
    setKioskStatus(null);
    setRecentSessions([]);
    setMyPasses([]);
    setShiftSummary(null);
  }, []);

  // Ringkasan fallback hari ini (WIB) tanpa PASS berstatus REVOKED (selaras backend getOperatorShiftSummary)
  const validTodayPasses = useMemo(() => {
    const todayWibKey = getWibDateKey(new Date());
    return myPasses.filter(
      (pass) => getWibDateKey(pass.createdAt) === todayWibKey && getEffectivePassStatus(pass) !== 'REVOKED'
    );
  }, [myPasses]);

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
  }, [operatorToken, setReceiptWidth, setStatusMessage]);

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

  const handleSwitchBooth = useCallback(
    (nextKioskId: string) => {
      selectedKioskIdRef.current = nextKioskId;
      setSelectedKioskId(nextKioskId);
      sessionStorage.setItem('minja_operator_kiosk_id', nextKioskId);
      void fetchAllOperatorData(false, nextKioskId, false, true);
    },
    [fetchAllOperatorData]
  );

  const handleRefreshData = useCallback(
    (silent = true, force = false) => {
      void fetchAllOperatorData(silent, undefined, false, force);
    },
    [fetchAllOperatorData]
  );

  return {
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
  };
}
