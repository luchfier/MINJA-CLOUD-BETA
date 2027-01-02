// frontend/src/pages/owner/tabs/OverviewTab.tsx
// TAB 1: EXECUTIVE NETWORK COMMAND CENTER

import React, { useState } from 'react';
import {
  FileText,
  RotateCcw,
  Building2,
  Monitor,
  Receipt,
  ShieldCheck,
  DollarSign,
  TrendingUp,
  Wallet,
  Clock,
  Percent,
  Activity,
  ChevronRight,
  AlertTriangle,
  Users,
} from 'lucide-react';
import type {
  KioskItem,
  NetworkFinancialAnalyticsResponse,
} from '../../../types/api';
import type {
  TabKey,
  NetworkPeriod,
  ShowFeedbackFn,
} from '../utils/ownerHelpers';

export interface OverviewTabProps {
  networkAnalytics: NetworkFinancialAnalyticsResponse | null;
  isAnalyticsLoading: boolean;
  networkPeriod: NetworkPeriod;
  setNetworkPeriod: (period: NetworkPeriod) => void;
  customStartDate: string;
  setCustomStartDate: (val: string) => void;
  customEndDate: string;
  setCustomEndDate: (val: string) => void;
  kiosks: KioskItem[];
  onlineKiosksCount: number;
  lockedKiosksCount: number;
  offlineKiosksCount: number;
  showFeedback: ShowFeedbackFn;
  onRefreshData: () => void;
  onOpenExecutiveSummary: () => void;
  onOpenCreatePartnerModal: () => void;
  onOpenCreateKioskModal: () => void;
  onOpenChangePassword: () => void;
  onNavigateTab: (tab: TabKey) => void;
  onSelectKioskFleet: (kioskId: string) => void;
  onSelectPartnerDrilldown: (partnerId: string) => void;
}

export const OverviewTab: React.FC<OverviewTabProps> = ({
  networkAnalytics,
  isAnalyticsLoading,
  networkPeriod,
  setNetworkPeriod,
  customStartDate,
  setCustomStartDate,
  customEndDate,
  setCustomEndDate,
  kiosks,
  onlineKiosksCount,
  lockedKiosksCount,
  offlineKiosksCount,
  showFeedback,
  onRefreshData,
  onOpenExecutiveSummary,
  onOpenCreatePartnerModal,
  onOpenCreateKioskModal,
  onOpenChangePassword,
  onNavigateTab,
  onSelectKioskFleet,
  onSelectPartnerDrilldown,
}) => {
  const [networkTrendMetric, setNetworkTrendMetric] = useState<'revenue' | 'minjaRoyalty' | 'partnerShare'>('revenue');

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
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer shrink-0 ${
                  networkPeriod === p.id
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
              onClick={onOpenExecutiveSummary}
              className="px-3 py-1.5 rounded-xl bg-indigo-600/20 hover:bg-indigo-600/30 text-indigo-300 hover:text-white text-xs font-bold flex items-center gap-1.5 transition cursor-pointer border border-indigo-500/30"
              title="Buka Ringkasan Eksekutif Finansial & Dokumen Bagi Hasil"
            >
              <FileText className="w-3.5 h-3.5 text-indigo-400" />
              <span>Ringkasan Eksekutif & Bagi Hasil</span>
            </button>

            <button
              onClick={onRefreshData}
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
            onClick={onOpenCreatePartnerModal}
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
            onClick={onOpenCreateKioskModal}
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
            onClick={() => onNavigateTab('transactions')}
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
            onClick={() => onNavigateTab('fleet')}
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
            onClick={onOpenChangePassword}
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
            onClick={() => onNavigateTab('fleet')}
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
              onClick={() => onNavigateTab('fleet')}
              className="text-xs font-bold text-rose-300 hover:text-white underline cursor-pointer"
            >
              Kelola Armada
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {analytics?.criticalPaperAlerts.map((alert) => (
              <div
                key={alert.kioskId}
                onClick={() => onSelectKioskFleet(alert.kioskId)}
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
              onClick={() => onNavigateTab('partners')}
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
                  onClick={() => onSelectPartnerDrilldown(p.partnerId)}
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
              onClick={() => onNavigateTab('fleet')}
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
                    onClick={() => onSelectKioskFleet(kb.kioskId)}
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
};
