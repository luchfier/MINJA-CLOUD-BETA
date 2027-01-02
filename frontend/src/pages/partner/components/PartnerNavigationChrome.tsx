// frontend/src/pages/partner/components/PartnerNavigationChrome.tsx
// Navigation shell chrome for PartnerPortal: Desktop Sidebar, Desktop/Mobile Top Header, Mobile Top Nav & Bottom Dock

import React from 'react';
import {
  Building2,
  ChevronDown,
  TrendingUp,
  Ticket,
  Layers,
  Printer,
  Users,
  KeyRound,
  Receipt,
  Smartphone,
  Download,
  Monitor,
  Clock,
  LogOut,
  ChevronRight,
  FileText,
  FileSpreadsheet,
  Loader2,
  Plus,
  RefreshCw,
} from 'lucide-react';
import { LiveWibClock } from '../../../components/common/LiveWibClock';
import type { KioskItem, PartnerItem } from '../../../types/api';
import {
  type TabKey,
  type DevicePref,
  type DeviceMode,
  getWsBadgeMeta,
} from '../utils/partnerHelpers';

export interface PartnerDesktopSidebarProps {
  partnerInfo: PartnerItem | null;
  myKiosks: KioskItem[];
  onlineKiosksCount: number;
  vouchersCount: number;
  sessionsCount: number;
  operatorsCount: number;
  passesCount: number;
  activeTab: TabKey;
  setActiveTab: (tab: TabKey) => void;
  financialKioskId: string;
  onGlobalBoothFilterChange: (kioskId: string) => void;
  isStandalone: boolean;
  canShowInstall: boolean;
  onPwaInstallClick: () => void;
  onDeviceModeChange: (pref: DevicePref) => void;
  onOpenChangePassword: () => void;
  onLogout: () => void;
}

export const PartnerDesktopSidebar: React.FC<PartnerDesktopSidebarProps> = ({
  partnerInfo,
  myKiosks,
  onlineKiosksCount,
  vouchersCount,
  sessionsCount,
  operatorsCount,
  passesCount,
  activeTab,
  setActiveTab,
  financialKioskId,
  onGlobalBoothFilterChange,
  isStandalone,
  canShowInstall,
  onPwaInstallClick,
  onDeviceModeChange,
  onOpenChangePassword,
  onLogout,
}) => {
  return (
    <aside className="fixed top-0 bottom-0 left-0 w-72 bg-slate-950/95 border-r border-slate-800/80 backdrop-blur-2xl z-40 flex flex-col justify-between overflow-y-auto no-scrollbar shadow-2xl">
      <div className="p-6 space-y-6">
        {/* Brand Logo & Name */}
        <div className="flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-gradient-to-tr from-emerald-500 to-teal-600 flex items-center justify-center shadow-xl shadow-emerald-500/20 flex-shrink-0 relative">
            <Building2 className="w-6 h-6 text-white" />
            <div className="absolute -top-1 -right-1 w-3 h-3 rounded-full bg-emerald-400 border-2 border-slate-950 animate-pulse" />
          </div>
          <div>
            <div className="flex items-center gap-1.5">
              <span className="font-black text-sm tracking-wider uppercase text-white">MINJA ENTERPRISE</span>
            </div>
            <p className="text-[11px] font-semibold text-emerald-400">Portal Manajemen Mitra</p>
          </div>
        </div>

        {/* Mitra Profile Card */}
        <div className="p-4 rounded-2xl bg-gradient-to-b from-slate-900/90 to-slate-900/40 border border-slate-800/80 shadow-inner space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-white truncate max-w-[140px]" title={partnerInfo?.name || 'Mitra Minja'}>
              {partnerInfo?.name || 'Mitra Minja'}
            </span>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">
              Mitra Resmi
            </span>
          </div>
          <div className="flex items-center justify-between text-xs pt-1 border-t border-slate-800/60">
            <span className="text-slate-400">Booth Online:</span>
            <span className="font-bold text-emerald-400">
              {onlineKiosksCount}/{myKiosks.length} Aktif
            </span>
          </div>
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-400">Total Unit:</span>
            <span className="font-bold text-slate-200">{myKiosks.length} Booth</span>
          </div>
        </div>

        {/* Quick Global Booth Filter in Sidebar */}
        <div>
          <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">
            Filter Booth Aktif
          </label>
          <div className="relative">
            <select
              value={financialKioskId}
              onChange={(e) => onGlobalBoothFilterChange(e.target.value)}
              className="w-full pl-3 pr-8 py-2 rounded-xl bg-slate-900 border border-slate-800 text-white text-xs font-semibold focus:outline-none focus:border-emerald-500 appearance-none"
            >
              <option value="ALL">Semua Booth ({myKiosks.length})</option>
              {myKiosks.map((k) => (
                <option key={k.id} value={k.id}>
                  [{k.code}] {k.name}
                </option>
              ))}
            </select>
            <ChevronDown className="w-4 h-4 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>
        </div>

        {/* Grouped Sidebar Navigation */}
        <div className="space-y-4 pt-1">
          {([
            {
              cat: 'Finansial & Bisnis',
              items: [
                { key: 'analytics' as TabKey, label: 'Laporan Finansial', icon: TrendingUp },
                { key: 'vouchers' as TabKey, label: 'Voucher Promo', icon: Ticket, badgeNum: vouchersCount },
              ] as { key: TabKey; label: string; icon: any; badgeText?: string; badgeNum?: number }[],
            },
            {
              cat: 'Operasional & Kendali',
              items: [
                { key: 'sessions' as TabKey, label: 'Sesi Pelanggan', icon: Layers, badgeNum: sessionsCount },
                { key: 'kiosks' as TabKey, label: 'Daftar Booth', icon: Printer, badgeNum: myKiosks.length },
                { key: 'operators' as TabKey, label: 'Kasir Lapangan', icon: Users, badgeNum: operatorsCount },
                { key: 'passes' as TabKey, label: 'Audit Kode PASS', icon: KeyRound, badgeNum: passesCount },
              ] as { key: TabKey; label: string; icon: any; badgeText?: string; badgeNum?: number }[],
            },
            {
              cat: 'Konfigurasi',
              items: [
                { key: 'receipt' as TabKey, label: 'Struk Thermal', icon: Receipt },
              ] as { key: TabKey; label: string; icon: any; badgeText?: string; badgeNum?: number }[],
            },
          ]).map((group) => (
            <div key={group.cat}>
              <span className="block text-[10px] font-extrabold text-slate-500 uppercase tracking-wider px-3 mb-1.5">
                {group.cat}
              </span>
              <div className="space-y-1">
                {group.items.map((tab) => {
                  const Icon = tab.icon;
                  const isActive = activeTab === tab.key;
                  return (
                    <button
                      key={tab.key}
                      onClick={() => setActiveTab(tab.key)}
                      className={`w-full px-3 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center justify-between group ${
                        isActive
                          ? 'bg-gradient-to-r from-emerald-500 to-teal-600 text-white shadow-lg shadow-emerald-500/20'
                          : 'text-slate-400 hover:text-white hover:bg-slate-900/80'
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        <Icon className={`w-4 h-4 ${isActive ? 'text-white' : 'text-slate-400 group-hover:text-emerald-400'}`} />
                        <span>{tab.label}</span>
                      </div>
                      {tab.badgeText && (
                        <span
                          className={`px-1.5 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider ${
                            isActive ? 'bg-white/20 text-white' : 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30'
                          }`}
                        >
                          {tab.badgeText}
                        </span>
                      )}
                      {tab.badgeNum !== undefined && tab.badgeNum > 0 && !tab.badgeText && (
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            isActive ? 'bg-white/20 text-white' : 'bg-slate-800 text-slate-300'
                          }`}
                        >
                          {tab.badgeNum}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Sidebar Footer */}
      <div className="p-4 border-t border-slate-800/80 bg-slate-950/60 space-y-3">
        {isStandalone ? (
          <div className="w-full py-2 px-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 font-bold text-[11px] flex items-center justify-center gap-2">
            <Smartphone className="w-3.5 h-3.5 text-emerald-400" />
            <span>Minja Partner (Mode Aplikasi)</span>
          </div>
        ) : (
          <button
            type="button"
            onClick={onPwaInstallClick}
            className={
              canShowInstall
                ? 'w-full py-2 px-3 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-lg shadow-emerald-500/20 transition cursor-pointer'
                : 'w-full py-2 px-3 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-200 font-bold text-xs flex items-center justify-center gap-2 transition cursor-pointer'
            }
          >
            <Download className={`w-4 h-4 ${canShowInstall ? 'text-white' : 'text-emerald-400'}`} />
            <span>Pasang Minja Partner</span>
          </button>
        )}

        {/* Device Switcher */}
        <div className="flex items-center justify-between text-xs px-2">
          <span className="text-slate-400 flex items-center gap-1.5 text-[11px]">
            <Monitor className="w-3.5 h-3.5 text-emerald-400" />
            <span>Mode: <strong>Desktop</strong></span>
          </span>
          <button
            onClick={() => onDeviceModeChange('mobile')}
            className="text-[10px] font-bold text-slate-400 hover:text-emerald-400 bg-slate-900 px-2.5 py-1 rounded-lg border border-slate-800 flex items-center gap-1 transition-all"
            title="Beralih ke tampilan Mobile"
          >
            <Smartphone className="w-3 h-3" />
            <span>Mobile View</span>
          </button>
        </div>

        {/* Server Clock (terisolasi 1 Hz agar tidak me-render ulang portal) */}
        <div className="flex items-center justify-between text-xs px-2 text-slate-400 font-mono">
          <span className="flex items-center gap-1.5 text-[11px]">
            <Clock className="w-3.5 h-3.5 text-slate-500" />
            <span>WIB</span>
          </span>
          <LiveWibClock className="text-slate-200 font-semibold" />
        </div>

        {/* Ganti Password */}
        <button
          onClick={onOpenChangePassword}
          className="w-full py-2 px-3 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white font-bold text-xs transition-all flex items-center justify-center gap-2"
        >
          <KeyRound className="w-3.5 h-3.5 text-amber-400" />
          <span>Ganti Kata Sandi</span>
        </button>

        {/* Logout button */}
        <button
          onClick={onLogout}
          className="w-full py-2.5 px-3 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/20 text-rose-400 font-bold text-xs transition-all flex items-center justify-center gap-2"
        >
          <LogOut className="w-4 h-4" />
          <span>Keluar dari Portal</span>
        </button>
      </div>
    </aside>
  );
};

export interface PartnerHeaderAndMobileNavProps {
  deviceMode: DeviceMode;
  devicePref: DevicePref;
  activeTab: TabKey;
  setActiveTab: (tab: TabKey) => void;
  partnerInfo: PartnerItem | null;
  myKiosksCount: number;
  onlineKiosksCount: number;
  operatorsCount: number;
  wsStatus: string;
  isLoading: boolean;
  isExportingCsv: boolean;
  isStandalone: boolean;
  canShowInstall: boolean;
  onOpenExecutiveSummary: () => void;
  onExportCsv: () => void;
  onTriggerCreateVoucher: () => void;
  onTriggerCreateOperator: () => void;
  onTriggerCreatePass: () => void;
  onRefreshActiveTab: () => void;
  onDeviceModeChange: (pref: DevicePref) => void;
  onPwaInstallClick: () => void;
  onOpenChangePassword: () => void;
  onLogout: () => void;
}

export const PartnerHeaderAndMobileNav: React.FC<PartnerHeaderAndMobileNavProps> = ({
  deviceMode,
  devicePref,
  activeTab,
  setActiveTab,
  partnerInfo,
  myKiosksCount,
  onlineKiosksCount,
  operatorsCount,
  wsStatus,
  isLoading,
  isExportingCsv,
  isStandalone,
  canShowInstall,
  onOpenExecutiveSummary,
  onExportCsv,
  onTriggerCreateVoucher,
  onTriggerCreateOperator,
  onTriggerCreatePass,
  onRefreshActiveTab,
  onDeviceModeChange,
  onPwaInstallClick,
  onOpenChangePassword,
  onLogout,
}) => {
  const wsBadgeMeta = getWsBadgeMeta(wsStatus);

  return (
    <>
      {deviceMode === 'desktop' ? (
        <header className="sticky top-0 z-30 backdrop-blur-xl bg-slate-950/80 border-b border-slate-800/80 px-8 py-3.5 flex items-center justify-between">
          <div>
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <span>Portal Mitra</span>
              <ChevronRight className="w-3.5 h-3.5 text-slate-600" />
              <span className="text-emerald-400 font-bold">
                {activeTab === 'analytics' && 'Laporan Finansial'}
                {activeTab === 'vouchers' && 'Voucher Promo'}
                {activeTab === 'sessions' && 'Sesi Pelanggan'}
                {activeTab === 'kiosks' && 'Daftar Booth'}
                {activeTab === 'operators' && 'Kasir Lapangan'}
                {activeTab === 'passes' && 'Audit Kode PASS'}
                {activeTab === 'receipt' && 'Struk Thermal'}
              </span>
            </div>
            <h1 className="text-lg font-black text-white leading-tight mt-0.5">
              {activeTab === 'analytics' && 'Laporan Finansial & Omzet Mitra'}
              {activeTab === 'vouchers' && 'Manajemen Voucher Promosi Pelanggan'}
              {activeTab === 'sessions' && 'Monitoring Sesi Foto Pelanggan Real-time'}
              {activeTab === 'kiosks' && 'Kendali Booth, Reset Sesi & Sisa Kertas'}
              {activeTab === 'operators' && 'Manajemen Akun Kasir Lapangan'}
              {activeTab === 'passes' && 'Audit Kode Sesi Tunai (PASS)'}
              {activeTab === 'receipt' && 'Pengaturan Format Struk Thermal Kasir'}
            </h1>
          </div>

          <div className="flex items-center gap-3">
            {/* Contextual Action Buttons */}
            {activeTab === 'analytics' && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onOpenExecutiveSummary}
                  className="px-3.5 py-2 rounded-xl bg-indigo-500/10 hover:bg-indigo-500/20 border border-indigo-500/30 text-indigo-300 text-xs font-bold transition-all flex items-center gap-1.5"
                  title="Buka Dokumen Ringkasan Eksekutif & Bagi Hasil"
                >
                  <FileText className="w-3.5 h-3.5 text-indigo-400" />
                  <span className="hidden sm:inline">Ringkasan Eksekutif</span>
                </button>

                <button
                  onClick={onExportCsv}
                  disabled={isExportingCsv}
                  className="px-3.5 py-2 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 text-emerald-400 text-xs font-bold transition-all flex items-center gap-1.5"
                >
                  {isExportingCsv ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileSpreadsheet className="w-3.5 h-3.5" />}
                  <span>Ekspor CSV</span>
                </button>
              </div>
            )}

            {activeTab === 'vouchers' && (
              <button
                onClick={onTriggerCreateVoucher}
                className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-white text-xs font-bold transition-all flex items-center gap-1.5 shadow-lg shadow-emerald-500/20"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Buat Voucher Baru</span>
              </button>
            )}

            {activeTab === 'operators' && (
              <button
                onClick={onTriggerCreateOperator}
                className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-white text-xs font-bold transition-all flex items-center gap-1.5 shadow-lg shadow-emerald-500/20"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Tambah Kasir Baru</span>
              </button>
            )}

            {activeTab === 'passes' && (
              <button
                onClick={onTriggerCreatePass}
                className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 text-slate-950 text-xs font-black transition-all flex items-center gap-1.5 shadow-lg shadow-amber-500/20"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Terbitkan Kode PASS</span>
              </button>
            )}

            {/* Realtime WS Status Pill */}
            <div
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-[10px] font-bold tracking-wide shrink-0 ${wsBadgeMeta.wrapper}`}
              title="Status koneksi WebSocket realtime VPS"
            >
              <span className="relative flex h-2 w-2">
                <span className={`inline-flex h-full w-full rounded-full ${wsBadgeMeta.dot}`} />
              </span>
              <span>{wsBadgeMeta.label}</span>
            </div>

            {/* Global Refresh Button */}
            <button
              onClick={onRefreshActiveTab}
              className="p-2 sm:px-3 sm:py-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-300 hover:text-white hover:bg-slate-800 transition-all text-xs font-semibold flex items-center gap-1.5"
              title="Segarkan Data"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
              <span>Segarkan</span>
            </button>

            {/* Mode Switcher Pill */}
            <div className="flex items-center rounded-xl bg-slate-900 border border-slate-800 p-0.5 text-xs font-semibold">
              <button
                onClick={() => onDeviceModeChange('desktop')}
                className={`px-2.5 py-1.5 rounded-lg flex items-center gap-1.5 transition-all ${
                  devicePref === 'desktop' || (devicePref === 'auto' && deviceMode === 'desktop')
                    ? 'bg-emerald-500 text-white shadow'
                    : 'text-slate-400 hover:text-white'
                }`}
                title="Mode Desktop Widescreen"
              >
                <Monitor className="w-3.5 h-3.5" />
                <span className="hidden xl:inline">Desktop</span>
              </button>
              <button
                onClick={() => onDeviceModeChange('mobile')}
                className={`px-2.5 py-1.5 rounded-lg flex items-center gap-1.5 transition-all ${
                  devicePref === 'mobile' ? 'bg-emerald-500 text-white shadow' : 'text-slate-400 hover:text-white'
                }`}
                title="Mode Mobile Phone"
              >
                <Smartphone className="w-3.5 h-3.5" />
                <span className="hidden xl:inline">Mobile</span>
              </button>
              <button
                onClick={() => onDeviceModeChange('auto')}
                className={`px-2 py-1.5 rounded-lg text-[10px] font-bold uppercase transition-all ${
                  devicePref === 'auto' ? 'text-emerald-400' : 'text-slate-500 hover:text-slate-300'
                }`}
                title="Deteksi Otomatis User-Agent"
              >
                Auto
              </button>
            </div>
          </div>
        </header>
      ) : (
        /* MOBILE HEADER */
        <header className="sticky top-0 z-40 backdrop-blur-xl bg-slate-950/80 border-b border-slate-800/80 px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-emerald-500 to-teal-600 flex items-center justify-center shadow-lg shadow-emerald-500/20 flex-shrink-0">
              <Building2 className="w-5 h-5 text-white" />
            </div>
            <div>
              <h1 className="font-extrabold text-sm text-white leading-tight truncate max-w-[140px]">
                {partnerInfo?.name || 'Mitra Minja'}
              </h1>
              <p className="text-[10px] text-slate-400 truncate max-w-[165px]">
                Portal Mitra • <strong className="text-emerald-400">{onlineKiosksCount}/{myKiosksCount} Booth</strong>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {!isStandalone && (
              <button
                type="button"
                onClick={onPwaInstallClick}
                className={
                  canShowInstall
                    ? 'px-2.5 py-1.5 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 text-white text-[10px] font-bold flex items-center gap-1 shadow-md shadow-emerald-500/20'
                    : 'p-2 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-xs'
                }
                title="Pasang Aplikasi Minja Partner"
              >
                <Download className="w-3.5 h-3.5" />
                {canShowInstall && <span>Pasang</span>}
              </button>
            )}

            <div
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[9px] font-bold shrink-0 ${wsBadgeMeta.wrapper}`}
              title="Status koneksi WebSocket realtime VPS"
            >
              <span className={`inline-flex h-1.5 w-1.5 rounded-full ${wsBadgeMeta.dot}`} />
              <span className="hidden sm:inline">{wsBadgeMeta.label}</span>
              <span className="sm:hidden">{wsStatus === 'connected' ? 'LIVE' : wsStatus === 'connecting' ? '...' : 'OFF'}</span>
            </div>

            <button
              onClick={onRefreshActiveTab}
              className="p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-300 hover:text-white text-xs"
              title="Segarkan Data"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            </button>

            <button
              onClick={() => onDeviceModeChange('desktop')}
              className="px-2 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-slate-400 hover:text-emerald-400 text-[10px] font-bold flex items-center gap-1"
              title="Beralih ke tampilan Desktop"
            >
              <Monitor className="w-3 h-3 text-emerald-400" />
              <span>Desktop</span>
            </button>

            <button
              onClick={onOpenChangePassword}
              className="p-2 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-400 text-xs"
              title="Ganti Kata Sandi"
            >
              <KeyRound className="w-3.5 h-3.5" />
            </button>

            <button
              onClick={onLogout}
              className="p-2 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-400 text-xs"
              title="Keluar"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        </header>
      )}

      {/* MOBILE TOP NAVIGATION BAR (ONLY IN MOBILE MODE) */}
      {deviceMode === 'mobile' && (
        <nav className="flex items-center gap-1.5 px-4 py-2.5 bg-slate-900/40 border-b border-slate-800/60 overflow-x-auto no-scrollbar">
          {[
            { key: 'analytics' as TabKey, label: 'Laporan Finansial', icon: TrendingUp },
            { key: 'vouchers' as TabKey, label: 'Voucher Promo', icon: Ticket },
            { key: 'sessions' as TabKey, label: 'Sesi Pelanggan', icon: Layers },
            { key: 'kiosks' as TabKey, label: 'Daftar Booth', icon: Printer, badge: myKiosksCount },
            { key: 'operators' as TabKey, label: 'Kasir Lapangan', icon: Users, badge: operatorsCount },
            { key: 'passes' as TabKey, label: 'Audit Kode PASS', icon: KeyRound },
            { key: 'receipt' as TabKey, label: 'Struk Thermal', icon: Receipt },
          ].map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                onClick={() => setActiveTab(tab.key)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 whitespace-nowrap ${
                  isActive
                    ? 'bg-gradient-to-r from-emerald-500 to-teal-600 text-white shadow-lg shadow-emerald-500/20'
                    : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
                {tab.badge !== undefined && tab.badge > 0 && (
                  <span className={`px-1.5 py-0.2 rounded-full text-[10px] ${isActive ? 'bg-white/20 text-white' : 'bg-slate-800 text-slate-300'}`}>
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      )}
    </>
  );
};

export interface PartnerMobileBottomDockProps {
  activeTab: TabKey;
  setActiveTab: (tab: TabKey) => void;
}

export const PartnerMobileBottomDock: React.FC<PartnerMobileBottomDockProps> = ({
  activeTab,
  setActiveTab,
}) => {
  return (
    <div className="fixed bottom-0 left-0 right-0 z-40 backdrop-blur-2xl bg-slate-950/90 border-t border-slate-800/80 px-2 py-2 flex items-center justify-between gap-1 overflow-x-auto no-scrollbar shadow-2xl">
      {[
        { key: 'analytics' as TabKey, label: 'Finansial', icon: TrendingUp },
        { key: 'vouchers' as TabKey, label: 'Voucher', icon: Ticket },
        { key: 'sessions' as TabKey, label: 'Sesi', icon: Layers },
        { key: 'kiosks' as TabKey, label: 'Booth', icon: Printer },
        { key: 'operators' as TabKey, label: 'Kasir', icon: Users },
        { key: 'passes' as TabKey, label: 'PASS', icon: KeyRound },
        { key: 'receipt' as TabKey, label: 'Struk', icon: Receipt },
      ].map((tab) => {
        const Icon = tab.icon;
        const isActive = activeTab === tab.key;
        return (
          <button
            key={tab.key}
            onClick={() => setActiveTab(tab.key)}
            className={`flex-shrink-0 min-w-[52px] flex flex-col items-center justify-center py-1 px-2 rounded-xl text-[10px] font-bold transition-all ${
              isActive ? 'text-emerald-400 bg-emerald-500/10' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Icon className="w-4 h-4 mb-0.5" />
            <span>{tab.label}</span>
          </button>
        );
      })}
    </div>
  );
};
