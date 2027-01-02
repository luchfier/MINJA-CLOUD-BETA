// frontend/src/pages/owner/components/OwnerNavigationChrome.tsx
// Toast notification, desktop widescreen sidebar, mobile sticky header + filter bar, and mobile bottom dock

import React from 'react';
import {
  CheckCircle2,
  Activity,
  AlertTriangle,
  Filter,
  Smartphone,
  LogOut,
  KeyRound,
  Layers,
  Receipt,
  Building2,
  Monitor,
  Clock,
  Settings,
} from 'lucide-react';
import { LiveWibClock } from '../../../components/common/LiveWibClock';
import type { KioskItem, PartnerItem } from '../../../types/api';
import {
  type TabKey,
  type DevicePref,
  type FeedbackMessage,
  getWsBadgeMeta,
} from '../utils/ownerHelpers';

export interface OwnerFeedbackToastProps {
  feedbackMsg: FeedbackMessage | null;
}

export const OwnerFeedbackToast: React.FC<OwnerFeedbackToastProps> = ({ feedbackMsg }) => {
  if (!feedbackMsg) return null;

  return (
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
  );
};

export interface OwnerDesktopSidebarProps {
  wsStatus: string;
  activeTab: TabKey;
  onSelectTab: (tab: TabKey) => void;
  partners: PartnerItem[];
  availableKiosksForFilter: KioskItem[];
  globalPartnerFilter: string;
  globalKioskFilter: string;
  onPartnerFilterChange: (partnerId: string) => void;
  onKioskFilterChange: (kioskId: string) => void;
  onResetGlobalFilters: () => void;
  onlineKiosksCount: number;
  sessionTotalCount: number;
  transactionTotal: number;
  isInstallable: boolean;
  triggerInstall: () => void;
  devicePref: DevicePref;
  switchDeviceMode: (pref: DevicePref) => void;
  onLogout: () => void;
}

export const OwnerDesktopSidebar: React.FC<OwnerDesktopSidebarProps> = ({
  wsStatus,
  activeTab,
  onSelectTab,
  partners,
  availableKiosksForFilter,
  globalPartnerFilter,
  globalKioskFilter,
  onPartnerFilterChange,
  onKioskFilterChange,
  onResetGlobalFilters,
  onlineKiosksCount,
  sessionTotalCount,
  transactionTotal,
  isInstallable,
  triggerInstall,
  devicePref,
  switchDeviceMode,
  onLogout,
}) => {
  const wsBadgeMeta = getWsBadgeMeta(wsStatus);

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
          badge: onlineKiosksCount,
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

  return (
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
                onClick={onResetGlobalFilters}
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
              onChange={(e) => onPartnerFilterChange(e.target.value)}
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
              onChange={(e) => onKioskFilterChange(e.target.value)}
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
                    onClick={() => onSelectTab(tab.id)}
                    className={`w-full py-2.5 px-3 rounded-xl text-xs font-bold flex items-center justify-between transition-all cursor-pointer ${
                      isActive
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
                        className={`text-[10px] font-mono px-2 py-0.5 rounded-full ${
                          isActive ? 'bg-white/20 text-white' : 'bg-slate-800 text-slate-400'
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
            className={`flex-1 py-1 rounded-lg text-center font-bold transition-all cursor-pointer ${
              devicePref === 'desktop' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            Desktop
          </button>
          <button
            onClick={() => switchDeviceMode('mobile')}
            className={`flex-1 py-1 rounded-lg text-center font-bold transition-all cursor-pointer ${
              devicePref === 'mobile' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            Mobile
          </button>
          <button
            onClick={() => switchDeviceMode('auto')}
            className={`flex-1 py-1 rounded-lg text-center font-bold transition-all cursor-pointer ${
              devicePref === 'auto' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            Auto
          </button>
        </div>

        <button
          onClick={onLogout}
          className="w-full py-2 px-3 rounded-xl bg-slate-800/70 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer border border-transparent hover:border-rose-500/30"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>Keluar Portal</span>
        </button>
      </div>
    </aside>
  );
};

export interface OwnerMobileHeaderProps {
  wsStatus: string;
  isInstallable: boolean;
  triggerInstall: () => void;
  devicePref: DevicePref;
  switchDeviceMode: (pref: DevicePref) => void;
  onOpenChangePassword: () => void;
  onLogout: () => void;
  partners: PartnerItem[];
  kiosks: KioskItem[];
  availableKiosksForFilter: KioskItem[];
  globalPartnerFilter: string;
  globalKioskFilter: string;
  onPartnerFilterChange: (partnerId: string) => void;
  onKioskFilterChange: (kioskId: string) => void;
}

export const OwnerMobileHeader: React.FC<OwnerMobileHeaderProps> = ({
  wsStatus,
  isInstallable,
  triggerInstall,
  devicePref,
  switchDeviceMode,
  onOpenChangePassword,
  onLogout,
  partners,
  kiosks,
  availableKiosksForFilter,
  globalPartnerFilter,
  globalKioskFilter,
  onPartnerFilterChange,
  onKioskFilterChange,
}) => {
  const wsBadgeMeta = getWsBadgeMeta(wsStatus);

  return (
    <>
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
            onClick={onOpenChangePassword}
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
            onClick={onLogout}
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
            onChange={(e) => onPartnerFilterChange(e.target.value)}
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
            onChange={(e) => onKioskFilterChange(e.target.value)}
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
    </>
  );
};

export interface OwnerMobileBottomDockProps {
  activeTab: TabKey;
  onSelectTab: (tab: TabKey) => void;
  partnersCount: number;
  onlineKiosksCount: number;
  sessionTotalCount: number;
  transactionTotal: number;
}

export const OwnerMobileBottomDock: React.FC<OwnerMobileBottomDockProps> = ({
  activeTab,
  onSelectTab,
  partnersCount,
  onlineKiosksCount,
  sessionTotalCount,
  transactionTotal,
}) => {
  return (
    <nav className="fixed bottom-0 inset-x-0 z-40 bg-slate-900/95 backdrop-blur-xl border-t border-slate-800 px-1.5 py-1 flex items-center justify-between overflow-x-auto no-scrollbar shadow-2xl">
      {[
        { id: 'overview' as const, label: 'Command', icon: Layers },
        { id: 'partners' as const, label: 'Mitra', icon: Building2, badge: partnersCount },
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
              onSelectTab(tab.id);
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className={`flex-1 flex flex-col items-center justify-center py-1.5 rounded-xl transition-all ${
              isActive ? 'text-indigo-400 font-bold' : 'text-slate-400'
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
  );
};
