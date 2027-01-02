// frontend/src/pages/partner/tabs/PartnerAnalyticsTab.tsx
// Tab 1: Financial Analytics, KPIs, Channel Breakdown, Daily Trend Chart, Per-Booth Comparison, and Transaction Ledger

import React, { useState } from 'react';
import {
  TrendingUp,
  Loader2,
  ChevronDown,
  FileSpreadsheet,
  BarChart3,
  Building2,
  Search,
} from 'lucide-react';
import type {
  KioskItem,
  PartnerItem,
  PartnerFinancialAnalyticsResponse,
  PartnerTransactionItem,
} from '../../../types/api';
import type { LiveBoothState } from '../../../utils/portalRealtime';
import { formatRp, type ShowNotificationFn } from '../utils/partnerHelpers';

export interface PartnerAnalyticsTabProps {
  partnerInfo: PartnerItem | null;
  myKiosks: KioskItem[];
  liveBoothsById: Record<string, LiveBoothState>;

  financialPeriod: string;
  setFinancialPeriod: (period: string) => void;
  financialKioskId: string;
  setFinancialKioskId: (kioskId: string) => void;
  financialStartDate: string;
  setFinancialStartDate: (date: string) => void;
  financialEndDate: string;
  setFinancialEndDate: (date: string) => void;
  financialData: PartnerFinancialAnalyticsResponse | null;
  isLoadingFinancial: boolean;

  transactions: PartnerTransactionItem[];
  txSearch: string;
  setTxSearch: (v: string) => void;
  txStatus: string;
  setTxStatus: (v: string) => void;
  txPage: number;
  setTxPage: React.Dispatch<React.SetStateAction<number>>;
  txTotalPages: number;
  txTotal: number;
  isLoadingTx: boolean;
  isExportingCsv: boolean;

  onExportCsv: () => void;
  onRefreshFinancial: () => void;
  onRefreshTransactions: () => void;
  showNotification: ShowNotificationFn;
}

export const PartnerAnalyticsTab: React.FC<PartnerAnalyticsTabProps> = ({
  partnerInfo,
  myKiosks,
  liveBoothsById,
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
  onExportCsv,
  onRefreshFinancial,
  onRefreshTransactions,
  showNotification,
}) => {
  const [trendMetric, setTrendMetric] = useState<'revenue' | 'partnerShare'>('revenue');

  return (
    <div className="space-y-6">
      {/* Filter Bar */}
      <div className="backdrop-blur-xl bg-slate-900/60 border border-slate-800 rounded-2xl p-4 sm:p-5 shadow-xl space-y-4">
        <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-black text-white flex items-center gap-2">
              <TrendingUp className="w-5 h-5 text-emerald-400" />
              <span>Laporan Finansial & Pendapatan Mitra</span>
            </h2>
            <p className="text-xs text-slate-400 mt-0.5 flex items-center gap-1.5">
              {isLoadingFinancial && <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />}
              <span>Periode: <strong className="text-slate-200">{financialData?.periodLabel || 'Hari Ini'}</strong></span>
              {financialData?.selectedKioskName && (
                <span> • Booth: <strong className="text-emerald-400">[{financialData.selectedKioskCode}] {financialData.selectedKioskName}</strong></span>
              )}
            </p>
          </div>

          {/* Booth Selector Dropdown */}
          <div className="w-full sm:w-auto flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 sm:flex-initial">
              <select
                value={financialKioskId}
                onChange={(e) => {
                  setFinancialKioskId(e.target.value);
                  setTxPage(1);
                }}
                className="w-full sm:w-60 pl-3 pr-8 py-2 rounded-xl bg-slate-800/80 border border-slate-700 text-white text-xs font-semibold focus:outline-none focus:border-emerald-500 appearance-none"
              >
                <option value="ALL">Semua Booth ({myKiosks.length} Booth)</option>
                {myKiosks.map((k) => (
                  <option key={k.id} value={k.id}>
                    [{k.code}] {k.name}
                  </option>
                ))}
              </select>
              <ChevronDown className="w-4 h-4 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            </div>

            <button
              onClick={onExportCsv}
              disabled={isExportingCsv}
              className="px-4 py-2 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 text-emerald-400 text-xs font-bold transition-all flex items-center gap-1.5 flex-shrink-0"
            >
              {isExportingCsv ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FileSpreadsheet className="w-3.5 h-3.5" />
              )}
              <span>Ekspor CSV</span>
            </button>
          </div>
        </div>

        {/* Period Selector Pills */}
        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-800/80">
          {[
            { key: 'today', label: 'Hari Ini' },
            { key: 'yesterday', label: 'Kemarin' },
            { key: '7d', label: '7 Hari' },
            { key: '30d', label: '30 Hari' },
            { key: 'this_month', label: 'Bulan Ini' },
            { key: 'last_month', label: 'Bulan Lalu' },
            { key: 'custom', label: 'Kustom Tanggal' },
          ].map((p) => (
            <button
              key={p.key}
              onClick={() => {
                setFinancialPeriod(p.key);
                setTxPage(1);
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                financialPeriod === p.key
                  ? 'bg-emerald-500 text-white shadow-md shadow-emerald-500/20'
                  : 'bg-slate-800/70 text-slate-400 hover:text-white hover:bg-slate-800'
              }`}
            >
              {p.label}
            </button>
          ))}

          {financialPeriod === 'custom' && (
            <div className="flex items-center gap-2 mt-2 sm:mt-0 w-full sm:w-auto">
              <input
                type="date"
                value={financialStartDate}
                onChange={(e) => setFinancialStartDate(e.target.value)}
                className="px-2.5 py-1 rounded-lg bg-slate-800 border border-slate-700 text-white text-xs"
              />
              <span className="text-slate-500 text-xs">s/d</span>
              <input
                type="date"
                value={financialEndDate}
                onChange={(e) => setFinancialEndDate(e.target.value)}
                className="px-2.5 py-1 rounded-lg bg-slate-800 border border-slate-700 text-white text-xs"
              />
              <button
                onClick={() => {
                  if (!financialStartDate || !financialEndDate) {
                    showNotification(undefined, 'Pilih tanggal awal dan tanggal akhir terlebih dahulu.');
                    return;
                  }
                  if (financialStartDate > financialEndDate) {
                    showNotification(undefined, 'Tanggal awal tidak boleh lebih besar dari tanggal akhir.');
                    return;
                  }
                  if (txPage !== 1) {
                    setTxPage(1);
                  } else {
                    onRefreshTransactions();
                  }
                  onRefreshFinancial();
                }}
                className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold"
              >
                Terapkan
              </button>
            </div>
          )}
        </div>
      </div>

      {/* 5 KPI METRIC CARDS */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        {/* Card 1: Gross Revenue */}
        <div className="backdrop-blur-xl bg-slate-900/60 border border-slate-800 rounded-2xl p-4 sm:p-5 relative overflow-hidden">
          <div className="absolute top-0 right-0 w-24 h-24 bg-emerald-500/5 rounded-full blur-xl pointer-events-none" />
          <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Omzet Kotor</span>
          <div className="text-xl sm:text-2xl font-black text-white mt-1">
            {formatRp(financialData?.summary.grossRevenue || 0)}
          </div>
          <p className="text-[11px] text-slate-500 mt-1">Seluruh pendapatan transaksi</p>
        </div>

        {/* Card 2: Net Partner Share (PRIMARY) */}
        <div className="backdrop-blur-xl bg-gradient-to-br from-emerald-950/40 via-slate-900/80 to-slate-900/80 border border-emerald-500/40 rounded-2xl p-4 sm:p-5 relative overflow-hidden shadow-lg shadow-emerald-950/30">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-emerald-400 uppercase tracking-wider">Bagi Hasil Mitra</span>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
              {partnerInfo?.revenueSharePct ?? 70}%
            </span>
          </div>
          <div className="text-xl sm:text-2xl font-black text-emerald-400 mt-1">
            {formatRp(financialData?.summary.netPartnerShare || 0)}
          </div>
          <p className="text-[11px] text-emerald-500/80 mt-1">Hak bersih pendapatan cabang Anda</p>
        </div>

        {/* Card 3: Minja Royalty */}
        <div className="backdrop-blur-xl bg-slate-900/60 border border-slate-800 rounded-2xl p-4 sm:p-5">
          <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Royalti Minja</span>
          <div className="text-xl sm:text-2xl font-black text-slate-300 mt-1">
            {formatRp(financialData?.summary.minjaRoyalty || 0)}
          </div>
          <p className="text-[11px] text-slate-500 mt-1">Porsi operasional & sistem Minja</p>
        </div>

        {/* Card 4: Total Sessions & AOV */}
        <div className="backdrop-blur-xl bg-slate-900/60 border border-slate-800 rounded-2xl p-4 sm:p-5">
          <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Total Sesi & AOV</span>
          <div className="text-xl sm:text-2xl font-black text-white mt-1">
            {financialData?.summary.totalSessions || 0} <span className="text-xs font-normal text-slate-400">Sesi</span>
          </div>
          <p className="text-[11px] text-slate-500 mt-1">
            Rata-rata: <strong className="text-slate-300">{formatRp(financialData?.summary.aov || 0)}</strong>/sesi
          </p>
        </div>

        {/* Card 5: Paper Used & Extra Prints */}
        <div className="backdrop-blur-xl bg-slate-900/60 border border-slate-800 rounded-2xl p-4 sm:p-5">
          <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Kertas Fisik Digunakan</span>
          <div className="text-xl sm:text-2xl font-black text-amber-400 mt-1">
            {financialData?.summary.totalPaperUsed || 0} <span className="text-xs font-normal text-slate-400">Lembar</span>
          </div>
          <p className="text-[11px] text-slate-500 mt-1">
            Termasuk <strong className="text-slate-300">{financialData?.summary.totalExtraPrints || 0}</strong> lembar cetak ekstra
          </p>
        </div>
      </div>

      {/* PAYMENT METHOD BREAKDOWN */}
      <div className="backdrop-blur-xl bg-slate-900/60 border border-slate-800 rounded-2xl p-5 shadow-xl">
        <h3 className="text-sm font-bold text-white mb-3 flex items-center gap-2">
          <BarChart3 className="w-4 h-4 text-emerald-400" />
          <span>Rincian Pembayaran Berdasarkan Kanal</span>
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="p-3.5 rounded-xl bg-slate-800/40 border border-slate-800">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-indigo-400">QRIS</span>
              <span className="text-slate-400">{financialData?.breakdown.qris.count || 0} Transaksi</span>
            </div>
            <div className="text-base font-bold text-white mt-1">
              {formatRp(financialData?.breakdown.qris.totalAmount || 0)}
            </div>
            <div className="w-full bg-slate-800 h-1.5 rounded-full mt-2 overflow-hidden">
              <div
                className="bg-indigo-500 h-full rounded-full"
                style={{ width: `${financialData?.breakdown.qris.percentage || 0}%` }}
              />
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-slate-800/40 border border-slate-800">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-emerald-400">Tunai Kasir Desk</span>
              <span className="text-slate-400">{financialData?.breakdown.cashDesk.count || 0} Transaksi</span>
            </div>
            <div className="text-base font-bold text-white mt-1">
              {formatRp(financialData?.breakdown.cashDesk.totalAmount || 0)}
            </div>
            <div className="w-full bg-slate-800 h-1.5 rounded-full mt-2 overflow-hidden">
              <div
                className="bg-emerald-500 h-full rounded-full"
                style={{ width: `${financialData?.breakdown.cashDesk.percentage || 0}%` }}
              />
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-slate-800/40 border border-slate-800">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-amber-400">Kode Akses (PASS)</span>
              <span className="text-slate-400">{financialData?.breakdown.cashPass.count || 0} Transaksi</span>
            </div>
            <div className="text-base font-bold text-white mt-1">
              {formatRp(financialData?.breakdown.cashPass.totalAmount || 0)}
            </div>
            <div className="w-full bg-slate-800 h-1.5 rounded-full mt-2 overflow-hidden">
              <div
                className="bg-amber-500 h-full rounded-full"
                style={{ width: `${financialData?.breakdown.cashPass.percentage || 0}%` }}
              />
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-slate-800/40 border border-slate-800">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-cyan-400">Cetak Ekstra Add-On</span>
              <span className="text-slate-400">{financialData?.breakdown.extraPrints.count || 0} Lembar</span>
            </div>
            <div className="text-base font-bold text-white mt-1">
              {formatRp(financialData?.breakdown.extraPrints.totalAmount || 0)}
            </div>
            <div className="w-full bg-slate-800 h-1.5 rounded-full mt-2 overflow-hidden">
              <div
                className="bg-cyan-500 h-full rounded-full"
                style={{ width: `${financialData?.breakdown.extraPrints.percentage || 0}%` }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* DAILY TREND CHART (WIB) */}
      <div className="backdrop-blur-xl bg-slate-900/60 border border-slate-800 rounded-2xl p-5 shadow-xl space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-emerald-400" />
              <span>Grafik Tren Pendapatan Harian (WIB)</span>
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Visualisasi pergerakan {trendMetric === 'revenue' ? 'omzet kotor' : 'bagi hasil mitra'} dan volume sesi per hari
            </p>
          </div>

          <div className="flex items-center rounded-xl bg-slate-800/80 border border-slate-700 p-0.5 text-xs font-bold self-start sm:self-auto">
            <button
              onClick={() => setTrendMetric('revenue')}
              className={`px-3 py-1 rounded-lg transition-all ${trendMetric === 'revenue' ? 'bg-emerald-500 text-white shadow' : 'text-slate-400 hover:text-white'}`}
            >
              Omzet Kotor
            </button>
            <button
              onClick={() => setTrendMetric('partnerShare')}
              className={`px-3 py-1 rounded-lg transition-all ${trendMetric === 'partnerShare' ? 'bg-teal-500 text-white shadow' : 'text-slate-400 hover:text-white'}`}
            >
              Bagi Hasil Mitra
            </button>
          </div>
        </div>

        {!financialData?.dailyTrend || financialData.dailyTrend.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-500 border border-dashed border-slate-800 rounded-xl">
            Belum ada data tren harian pada periode dan booth yang dipilih.
          </div>
        ) : (() => {
          const trendItems = financialData.dailyTrend;
          const maxVal = Math.max(
            1,
            ...trendItems.map((d) => (trendMetric === 'revenue' ? d.revenue : d.partnerShare))
          );
          return (
            <div className="overflow-x-auto pb-2">
              <div className="min-w-[520px] flex items-end gap-2.5 h-52 pt-8 px-2 border-b border-slate-800/80">
                {trendItems.map((d) => {
                  const val = trendMetric === 'revenue' ? d.revenue : d.partnerShare;
                  const heightPct = val > 0 ? Math.max(8, Math.round((val / maxVal) * 100)) : 4;
                  return (
                    <div
                      key={d.date}
                      className="flex-1 min-w-[44px] max-w-[84px] h-full flex flex-col justify-end items-center group relative"
                    >
                      <div className="opacity-0 group-hover:opacity-100 pointer-events-none transition-opacity absolute -top-2 z-10 px-2 py-1 rounded-lg bg-slate-950 border border-slate-700 text-[10px] text-white whitespace-nowrap shadow-xl">
                        <div className="font-bold text-emerald-400">{formatRp(val)}</div>
                        <div className="text-slate-400">{d.sessionsCount} sesi • {d.label}</div>
                      </div>

                      <span className="text-[10px] font-bold text-slate-400 mb-1 truncate max-w-full">
                        {d.sessionsCount}s
                      </span>

                      <div className="w-full h-36 flex items-end justify-center">
                        <div
                          className={`w-full max-w-[36px] rounded-t-lg transition-all duration-300 ${
                            trendMetric === 'revenue'
                              ? 'bg-gradient-to-t from-emerald-600/80 to-emerald-400 group-hover:from-emerald-500 group-hover:to-emerald-300'
                              : 'bg-gradient-to-t from-teal-600/80 to-cyan-400 group-hover:from-teal-500 group-hover:to-cyan-300'
                          }`}
                          style={{ height: `${heightPct}%` }}
                          title={`${d.label}: ${formatRp(val)} (${d.sessionsCount} sesi)`}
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

      {/* PER-BOOTH COMPARISON (IF MULTI-BOOTH) */}
      {financialKioskId === 'ALL' && (financialData?.kiosksComparison.length || 0) > 1 && (
        <div className="backdrop-blur-xl bg-slate-900/60 border border-slate-800 rounded-2xl p-5 shadow-xl">
          <h3 className="text-sm font-bold text-white mb-3 flex items-center gap-2">
            <Building2 className="w-4 h-4 text-emerald-400" />
            <span>Performa Perbandingan Tiap Cabang Booth</span>
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400 font-semibold">
                  <th className="py-2.5 px-3">Kode & Nama Booth</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3">Sisa Kertas</th>
                  <th className="py-2.5 px-3">Jumlah Sesi</th>
                  <th className="py-2.5 px-3">Omzet Kotor</th>
                  <th className="py-2.5 px-3 text-right">Bagi Hasil Mitra</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {financialData?.kiosksComparison.map((k) => {
                  const live = liveBoothsById[k.kioskId];
                  const matchedKiosk = myKiosks.find((mk) => mk.id === k.kioskId);
                  const isLocked = Boolean(matchedKiosk?.isLocked) || k.status === 'MAINTENANCE';
                  const effectiveOnline =
                    !isLocked &&
                    (live
                      ? Boolean(live.online)
                      : k.status === 'ONLINE' || k.status === 'IN_SESSION' || k.status === 'PRINTING');
                  const effectivePaper =
                    live && live.online && typeof live.paperRemaining === 'number'
                      ? live.paperRemaining
                      : k.paperRemaining;
                  return (
                    <tr key={k.kioskId} className="hover:bg-slate-800/30 transition-colors">
                      <td className="py-2.5 px-3 font-bold text-white">
                        <span className="text-emerald-400">[{k.kioskCode}]</span> {k.kioskName}
                      </td>
                      <td className="py-2.5 px-3">
                        {isLocked ? (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/10 text-rose-400 border border-rose-500/30">
                            DIKUNCI
                          </span>
                        ) : live?.online ? (
                          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                            LIVE · WS
                          </span>
                        ) : (
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              effectiveOnline
                                ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30'
                                : 'bg-amber-500/10 text-amber-400 border border-amber-500/20'
                            }`}
                          >
                            {effectiveOnline ? 'ONLINE' : 'OFFLINE'}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 font-semibold text-slate-300">
                        {(k as any).paperTrackingEnabled ? (
                          `${effectivePaper} / ${k.paperRollCapacity} lbr`
                        ) : (
                          <span className="text-slate-500 text-xs">Nonaktif</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 font-semibold text-slate-300">
                        {k.sessionsCount} sesi ({k.paperUsed} lbr)
                      </td>
                      <td className="py-2.5 px-3 font-bold text-white">
                        {formatRp(k.grossRevenue)}
                      </td>
                      <td className="py-2.5 px-3 font-black text-emerald-400 text-right">
                        {formatRp(k.partnerShare)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* DETAILED TRANSACTIONS SECTION */}
      <div className="backdrop-blur-xl bg-slate-900/60 border border-slate-800 rounded-2xl p-5 shadow-xl space-y-4">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <FileSpreadsheet className="w-4 h-4 text-emerald-400" />
              <span>Daftar Transaksi Rinci ({txTotal} Catatan)</span>
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">Semua riwayat pembayaran dan sesi foto di booth Anda</p>
          </div>

          <div className="w-full sm:w-auto flex items-center gap-2">
            <div className="relative flex-1 sm:w-56">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={txSearch}
                onChange={(e) => {
                  setTxSearch(e.target.value);
                  setTxPage(1);
                }}
                placeholder="Cari kode sesi, kasir..."
                className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-slate-800/80 border border-slate-700 text-white text-xs placeholder-slate-500 focus:outline-none focus:border-emerald-500"
              />
            </div>

            <select
              value={txStatus}
              onChange={(e) => {
                setTxStatus(e.target.value);
                setTxPage(1);
              }}
              className="px-3 py-1.5 rounded-xl bg-slate-800/80 border border-slate-700 text-white text-xs font-semibold focus:outline-none"
            >
              <option value="ALL">Semua Status</option>
              <option value="COMPLETED">Lunas / Selesai</option>
              <option value="CANCELLED">Dibatalkan</option>
            </select>
          </div>
        </div>

        {isLoadingTx ? (
          <div className="py-12 flex flex-col items-center justify-center text-slate-500">
            <Loader2 className="w-6 h-6 animate-spin text-emerald-500 mb-2" />
            <span className="text-xs">Memuat transaksi...</span>
          </div>
        ) : transactions.length === 0 ? (
          <div className="py-12 text-center text-slate-500 text-xs">
            Tidak ada transaksi yang sesuai dengan filter yang dipilih.
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400 font-semibold">
                    <th className="py-2.5 px-3">Waktu</th>
                    <th className="py-2.5 px-3">Booth</th>
                    <th className="py-2.5 px-3">Kode Sesi</th>
                    <th className="py-2.5 px-3">Paket</th>
                    <th className="py-2.5 px-3">Metode</th>
                    <th className="py-2.5 px-3">Total Tagihan</th>
                    <th className="py-2.5 px-3">Bagi Hasil Mitra</th>
                    <th className="py-2.5 px-3 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {transactions.map((tx) => (
                    <tr key={tx.id} className="hover:bg-slate-800/30 transition-colors">
                      <td className="py-2.5 px-3 text-slate-400 whitespace-nowrap">
                        {new Date(tx.createdAt).toLocaleString('id-ID', {
                          day: 'numeric',
                          month: 'short',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </td>
                      <td className="py-2.5 px-3 font-semibold text-white whitespace-nowrap">
                        <span className="text-emerald-400">[{tx.kioskCode}]</span> {tx.kioskName}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-emerald-400 font-bold whitespace-nowrap">
                        {tx.sessionCode}
                      </td>
                      <td className="py-2.5 px-3 text-slate-200">
                        {tx.packageName}
                        {tx.additionalPrints > 0 && (
                          <span className="ml-1 text-[10px] text-cyan-400 font-semibold">
                            (+{tx.additionalPrints} lbr)
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-800 text-slate-300">
                          {tx.paymentMethod}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 font-bold text-white whitespace-nowrap">
                        {formatRp(tx.grossAmount)}
                      </td>
                      <td className="py-2.5 px-3 font-black text-emerald-400 whitespace-nowrap">
                        {formatRp(tx.partnerShare)}
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            tx.state === 'COMPLETED'
                              ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30'
                              : 'bg-rose-500/10 text-rose-400'
                          }`}
                        >
                          {tx.statusLabel}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            <div className="flex items-center justify-between pt-3 border-t border-slate-800 text-xs text-slate-400">
              <span>Halaman {txPage} dari {txTotalPages} ({txTotal} total transaksi)</span>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => setTxPage((p) => Math.max(1, p - 1))}
                  disabled={txPage <= 1}
                  className="px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-white disabled:opacity-40"
                >
                  Sebelumnya
                </button>
                <button
                  onClick={() => setTxPage((p) => Math.min(txTotalPages, p + 1))}
                  disabled={txPage >= txTotalPages}
                  className="px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-white disabled:opacity-40"
                >
                  Berikutnya
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
