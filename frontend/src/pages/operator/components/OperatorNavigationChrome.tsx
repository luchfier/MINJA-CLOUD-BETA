// frontend/src/pages/operator/components/OperatorNavigationChrome.tsx
// Shell chrome for OperatorPortal: Header bar, Desktop tab nav, Status/Warning banners, Shift Cash Summary widget & Mobile bottom bar

import React from 'react';
import {
  Printer,
  KeyRound,
  RefreshCw,
  LogOut,
  Receipt,
  CheckCircle2,
  AlertCircle,
  Clock,
  RotateCcw,
  Lock,
  Coins,
  ClipboardCheck,
  Wifi,
  WifiOff,
  Camera,
  Building2,
  Activity,
} from 'lucide-react';
import type { LiveBoothState, PortalWsConnectionState } from '../../../utils/portalRealtime';
import {
  formatRelativeHeartbeat,
  formatRupiah,
  type LiveBoothTelemetry,
  type OperatorShiftMetrics,
  type OperatorStatusMessage,
  type OperatorTabKey,
} from '../utils/operatorHelpers';

export interface OperatorHeaderBarProps {
  operatorInfo: any;
  kioskStatus: any;
  selectedKioskId: string;
  liveBooth: LiveBoothState | undefined;
  liveBoothsById: Record<string, LiveBoothState>;
  wsStatus: PortalWsConnectionState;
  telemetry: LiveBoothTelemetry;
  isLoading: boolean;
  onSwitchBooth: (nextKioskId: string) => void;
  onOpenPaperModal: () => void;
  onOpenClosingShiftModal: () => void;
  onRefresh: () => void;
  onLogout: () => void;
}

export const OperatorHeaderBar: React.FC<OperatorHeaderBarProps> = ({
  operatorInfo,
  kioskStatus,
  selectedKioskId,
  liveBooth,
  liveBoothsById,
  wsStatus,
  telemetry,
  isLoading,
  onSwitchBooth,
  onOpenPaperModal,
  onOpenClosingShiftModal,
  onRefresh,
  onLogout,
}) => {
  const {
    paperRemaining,
    paperPct,
    isLowPaper,
    isBoothOnline,
    effectivePrinterStatus,
    effectiveCameraStatus,
    screenMeta,
    wsBadgeMeta,
  } = telemetry;

  return (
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
                    onChange={(e) => onSwitchBooth(e.target.value)}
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
            onClick={onOpenPaperModal}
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
          onClick={onOpenClosingShiftModal}
          className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 text-xs font-bold transition"
          title="Cetak Struk Laporan Tutup Shift (58/80mm)"
        >
          <ClipboardCheck className="w-3.5 h-3.5" />
          <span>Tutup Shift</span>
        </button>

        <button
          onClick={onRefresh}
          disabled={isLoading}
          className="p-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] text-slate-300 border border-white/10 transition"
          title="Refresh Data"
        >
          <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
        </button>

        <button
          onClick={onLogout}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 text-xs font-semibold transition"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Keluar</span>
        </button>
      </div>
    </header>
  );
};

export interface OperatorDesktopTabsProps {
  activeTab: OperatorTabKey;
  setActiveTab: (tab: OperatorTabKey) => void;
  passesCount: number;
  recentSessionsCount: number;
  kioskStatus: any;
  operatorInfo: any;
}

export const OperatorDesktopTabs: React.FC<OperatorDesktopTabsProps> = ({
  activeTab,
  setActiveTab,
  passesCount,
  recentSessionsCount,
  kioskStatus,
  operatorInfo,
}) => (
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
        <span>Riwayat PASS ({passesCount})</span>
      </button>

      <button
        onClick={() => setActiveTab('reprint')}
        className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 ${activeTab === 'reprint'
          ? 'bg-amber-500 text-slate-950 shadow-md shadow-amber-500/25'
          : 'text-slate-400 hover:text-white hover:bg-white/[0.05]'
          }`}
      >
        <RotateCcw className="w-3.5 h-3.5" />
        <span>Sesi & Cetak Ulang ({recentSessionsCount})</span>
      </button>
    </div>

    <div className="hidden md:flex items-center gap-2 text-[11px] text-slate-400">
      <span>Struk:</span>
      <span className="font-semibold text-slate-200 truncate max-w-[200px]">
        {kioskStatus?.partnerReceiptHeader || kioskStatus?.receiptHeader || operatorInfo?.receiptHeader || 'MINJA PHOTOBOOTH'}
      </span>
    </div>
  </div>
);

export interface OperatorStatusAndSummaryProps {
  statusMessage: OperatorStatusMessage | null;
  onDismissStatusMessage: () => void;
  liveBooth: LiveBoothState | undefined;
  kioskStatus: any;
  paperRemaining: number;
  shiftMetrics: OperatorShiftMetrics;
  onOpenPaperModal: () => void;
}

export const OperatorStatusAndSummary: React.FC<OperatorStatusAndSummaryProps> = ({
  statusMessage,
  onDismissStatusMessage,
  liveBooth,
  kioskStatus,
  paperRemaining,
  shiftMetrics,
  onOpenPaperModal,
}) => (
  <>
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
        <button onClick={onDismissStatusMessage} className="underline text-[11px] shrink-0 ml-3">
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
          onClick={onOpenPaperModal}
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
          {formatRupiah(shiftMetrics.shiftCashTotal)}
        </div>
        <span className="text-[10px] text-slate-500">Penerimaan fisik kasir</span>
      </div>

      <div className="p-4 rounded-2xl bg-white/[0.04] border border-white/10 backdrop-blur-xl">
        <div className="flex items-center justify-between text-slate-400 text-[11px] mb-1">
          <span>Total PASS Diterbitkan</span>
          <KeyRound className="w-3.5 h-3.5 text-amber-400" />
        </div>
        <div className="text-lg md:text-xl font-black font-mono text-amber-300">
          {shiftMetrics.shiftTotalPasses} <span className="text-xs font-normal text-slate-400">Tiket</span>
        </div>
        <span className="text-[10px] text-slate-500">
          {shiftMetrics.shiftExtraPrintsCount} cetak ekstra
        </span>
      </div>

      <div className="p-4 rounded-2xl bg-white/[0.04] border border-white/10 backdrop-blur-xl">
        <div className="flex items-center justify-between text-slate-400 text-[11px] mb-1">
          <span>Selesai Digunakan</span>
          <CheckCircle2 className="w-3.5 h-3.5 text-sky-400" />
        </div>
        <div className="text-lg md:text-xl font-black font-mono text-sky-300">
          {shiftMetrics.shiftUsedPasses}{' '}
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
          {shiftMetrics.shiftActivePasses}{' '}
          <span className="text-xs font-normal text-slate-400">Aktif</span>
        </div>
        <span className="text-[10px] text-slate-500">Belum diinput ke booth</span>
      </div>
    </div>
  </>
);

export interface OperatorMobileBottomNavProps {
  activeTab: OperatorTabKey;
  setActiveTab: (tab: OperatorTabKey) => void;
  onOpenClosingShiftModal: () => void;
}

export const OperatorMobileBottomNav: React.FC<OperatorMobileBottomNavProps> = ({
  activeTab,
  setActiveTab,
  onOpenClosingShiftModal,
}) => (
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
      onClick={onOpenClosingShiftModal}
      className="flex flex-col items-center justify-center py-1.5 rounded-xl text-[10px] font-bold text-emerald-300 bg-emerald-500/10"
    >
      <ClipboardCheck className="w-4 h-4 mb-0.5" />
      <span>Tutup Shift</span>
    </button>
  </nav>
);
