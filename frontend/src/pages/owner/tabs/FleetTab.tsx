// frontend/src/pages/owner/tabs/FleetTab.tsx
// TAB ARBITRASE & MONITORING HARDWARE SELURUH BOOTH JARINGAN

import React, { useState } from 'react';
import {
  Lock,
  Unlock,
  Plus,
  Trash2,
  Cpu,
  Edit3,
  Copy,
  Search,
  Printer,
  Camera,
  Clock,
  Terminal,
  AlertTriangle,
} from 'lucide-react';
import { KioskItem, PartnerItem } from '../../../types/api';
import { LiveBoothState, formatKioskScreenLabel } from '../../../utils/portalRealtime';

export interface FleetTabProps {
  kiosks: KioskItem[];
  partners: PartnerItem[];
  globalPartnerFilter: string;
  globalKioskFilter?: string;
  liveBoothsById?: Record<string, LiveBoothState>;
  onOpenLiveLogs?: (kiosk: KioskItem) => void;
  onOpenCreateModal: () => void;
  onOpenEditModal: (kiosk: KioskItem) => void;
  onCopyApiKey: (value: string, label: string) => void;
  onOpenLockModal: (kiosk: KioskItem) => void;
  onUnlockKiosk: (id: string, code: string) => void;
  onRemoteReset: (id: string, code: string) => void;
  onRotateApiKey: (id: string, code: string) => void;
  onResetHardware: (id: string, code: string) => void;
  onDeleteKiosk: (kiosk: KioskItem) => void;
}

export const FleetTab: React.FC<FleetTabProps> = ({
  kiosks,
  partners,
  globalPartnerFilter,
  globalKioskFilter = 'ALL',
  liveBoothsById,
  onOpenLiveLogs,
  onOpenCreateModal,
  onOpenEditModal,
  onCopyApiKey,
  onOpenLockModal,
  onUnlockKiosk,
  onRemoteReset,
  onRotateApiKey,
  onResetHardware,
  onDeleteKiosk,
}) => {
  const [fleetSearch, setFleetSearch] = useState('');
  const [fleetStatusFilter, setFleetStatusFilter] = useState<'ALL' | 'ONLINE' | 'OFFLINE' | 'LOCKED'>('ALL');

  const baseKiosks = kiosks.filter((k) => {
    if (globalPartnerFilter !== 'ALL' && k.partnerId !== globalPartnerFilter) return false;
    if (globalKioskFilter !== 'ALL' && k.id !== globalKioskFilter) return false;
    return true;
  });

  const q = fleetSearch.trim().toLowerCase();
  const relevantKiosks = baseKiosks.filter((k) => {
    const partnerName = partners.find((p) => p.id === k.partnerId)?.name || 'Pusat Minja';
    const live = liveBoothsById?.[k.id];
    const effectiveOnline = live
      ? Boolean(live.online)
      : ['ONLINE', 'IN_SESSION', 'PRINTING'].includes(k.status);
    const effectiveOffline = live ? !live.online : k.status === 'OFFLINE';
    if (fleetStatusFilter === 'LOCKED' && !(k.isLocked || k.status === 'MAINTENANCE')) return false;
    if (fleetStatusFilter === 'ONLINE' && (k.isLocked || !effectiveOnline)) {
      return false;
    }
    if (fleetStatusFilter === 'OFFLINE' && (k.isLocked || !effectiveOffline)) {
      return false;
    }
    if (q) {
      const hay = `${k.code} ${k.name} ${k.location} ${partnerName}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const formatHeartbeat = (iso?: string | null) => {
    if (!iso) return 'Belum pernah online';
    return new Date(iso).toLocaleString('id-ID', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  return (
    <div className="space-y-4 sm:space-y-6 animate-fade-in">
      <div className="p-4 sm:p-5 rounded-2xl sm:rounded-3xl bg-slate-900/60 border border-slate-800 shadow-xl space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
          <div>
            <span className="text-[10px] font-mono uppercase text-indigo-400 font-bold">
              Network Hardware Telemetry
            </span>
            <h1 className="text-lg sm:text-2xl font-black text-white mt-0.5">
              Booth ({relevantKiosks.length} / {baseKiosks.length} Mesin)
            </h1>
            <p className="text-xs text-slate-400 mt-0.5">
              Monitoring kertas, status hardware, lisensi, edit data/mitra, dan kunci jarak jauh booth
            </p>
          </div>

          <button
            onClick={onOpenCreateModal}
            className="py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-lg shadow-indigo-600/30 transition cursor-pointer self-stretch sm:self-auto"
          >
            <Plus className="w-4 h-4" />
            <span>Daftarkan Booth Baru</span>
          </button>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-2 border-t border-slate-800/80">
          <div className="relative flex-1 sm:max-w-xs">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={fleetSearch}
              onChange={(e) => setFleetSearch(e.target.value)}
              placeholder="Cari kode, nama booth, lokasi, mitra..."
              className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-8 pr-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
            />
          </div>
          <select
            value={fleetStatusFilter}
            onChange={(e) => setFleetStatusFilter(e.target.value as any)}
            className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
          >
            <option value="ALL">Semua Status Mesin</option>
            <option value="ONLINE">Online / Aktif</option>
            <option value="OFFLINE">Offline</option>
            <option value="LOCKED">Terkunci / Maintenance</option>
          </select>
        </div>
      </div>

      {relevantKiosks.length === 0 ? (
        <div className="text-center py-12 bg-slate-900/50 rounded-2xl border border-slate-800 text-xs text-slate-500 space-y-2">
          <p>Tidak ada mesin booth yang cocok dengan filter aktif.</p>
          {(fleetSearch || fleetStatusFilter !== 'ALL') && (
            <button
              onClick={() => {
                setFleetSearch('');
                setFleetStatusFilter('ALL');
              }}
              className="text-indigo-400 hover:underline font-bold"
            >
              Reset Filter Booth
            </button>
          )}
        </div>
      ) : (
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
        {relevantKiosks.map((k) => {
          const partner = partners.find((p) => p.id === k.partnerId);
          const live = liveBoothsById?.[k.id];
          const isWsOnline = Boolean(live?.online);
          const screenInfo = live ? formatKioskScreenLabel(isWsOnline ? live.screen : 'OFFLINE') : null;
          const paperRemaining =
            typeof live?.paperRemaining === 'number' ? live.paperRemaining : k.paperRemaining;
          const printerStatus = live?.printerStatus ?? k.printerStatus;
          const cameraStatus = live?.cameraStatus ?? k.cameraStatus;
          const appVersion = live?.appVersion || k.appVersion;
          const lastSeen = live?.lastSeenAt || k.lastHeartbeat;
          const isLowPaper = Boolean(k.paperTrackingEnabled && paperRemaining <= 50);

          return (
            <div
              key={k.id}
              className="p-4 sm:p-5 rounded-2xl sm:rounded-3xl bg-slate-900/80 border border-slate-800 hover:border-slate-700 transition-all shadow-xl space-y-3 sm:space-y-4"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-xs font-mono font-bold text-amber-300 bg-amber-400/10 px-2 py-0.5 rounded-md border border-amber-400/20">
                      {k.code}
                    </span>
                    {isWsOnline ? (
                      <span className="inline-flex items-center gap-1 text-[9px] px-2 py-0.5 rounded-full font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/35">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                        <span>LIVE · WS</span>
                      </span>
                    ) : (
                      <span
                        className={`text-[9px] px-2 py-0.5 rounded-full font-bold ${
                          k.isLocked || k.status === 'MAINTENANCE'
                            ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                            : k.status === 'ONLINE'
                            ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                            : k.status === 'IN_SESSION' || k.status === 'PRINTING'
                            ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/30'
                            : 'bg-slate-800 text-slate-400 border border-slate-700'
                        }`}
                      >
                        {k.isLocked || k.status === 'MAINTENANCE' ? 'Terkunci' : live ? 'OFFLINE' : k.status}
                      </span>
                    )}
                    {isWsOnline && (k.isLocked || k.status === 'MAINTENANCE') && (
                      <span className="text-[9px] px-2 py-0.5 rounded-full font-bold bg-rose-500/20 text-rose-300 border border-rose-500/30">
                        Terkunci
                      </span>
                    )}
                    {screenInfo && isWsOnline && (
                      <span
                        className={`text-[9px] px-2 py-0.5 rounded-full font-bold border ${
                          screenInfo.tone === 'active'
                            ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30'
                            : screenInfo.tone === 'idle'
                            ? 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30'
                            : 'bg-slate-800 text-slate-400 border-slate-700'
                        }`}
                      >
                        {screenInfo.label}
                      </span>
                    )}
                    {appVersion && (
                      <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-400">
                        v{appVersion}
                      </span>
                    )}
                  </div>
                  <h3 className="text-base font-black text-white mt-2 truncate">{k.name}</h3>
                  <p className="text-xs text-slate-400 truncate">📍 {k.location}</p>
                  <p className="text-[11px] text-indigo-300 mt-1 truncate">
                    Mitra: <strong>{partner?.name || 'Pusat Minja (Direct)'}</strong>
                  </p>
                </div>

                <button
                  onClick={() => onOpenEditModal(k)}
                  className="p-2 rounded-xl bg-slate-800/80 hover:bg-indigo-600/20 text-slate-300 hover:text-indigo-300 border border-slate-700 transition cursor-pointer shrink-0"
                  title="Edit Data Booth & Mitra"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                </button>
              </div>

              {live?.errorSummary && (
                <div className="p-2.5 rounded-xl bg-rose-950/40 border border-rose-500/35 text-[11px] text-rose-200 flex items-start gap-2">
                  <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
                  <span className="line-clamp-2 break-words">{live.errorSummary}</span>
                </div>
              )}

              {/* Omzet Hari Ini + Hardware Telemetry */}
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div className="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800">
                  <span className="text-[10px] text-slate-400 block">Omzet Hari Ini</span>
                  <span className="font-mono font-black text-emerald-400 text-xs mt-0.5 block">
                    Rp {(k.todayRevenue || 0).toLocaleString('id-ID')}
                  </span>
                  <span className="text-[9px] text-slate-500">{k.todaySessionsCount || 0} sesi hari ini</span>
                </div>
                <div
                  className={`p-2.5 rounded-xl border ${
                    isLowPaper
                      ? 'bg-rose-950/30 border-rose-500/40'
                      : 'bg-slate-950/70 border-slate-800'
                  }`}
                >
                  <span className="text-[10px] text-slate-400 block">Sisa Kertas</span>
                  <span
                    className={`font-mono font-black text-xs mt-0.5 block ${
                      isLowPaper ? 'text-rose-400' : 'text-white'
                    }`}
                  >
                    {k.paperTrackingEnabled
                      ? `${paperRemaining} / ${k.paperRollCapacity} lbr`
                      : 'Tracking Off'}
                  </span>
                  <span className="text-[9px] text-slate-500">
                    Kapasitas roll: {k.paperRollCapacity}
                  </span>
                </div>
              </div>

              <div className="p-2.5 rounded-xl bg-slate-950/60 border border-slate-800/80 space-y-1 text-[10px] text-slate-400">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1">
                    <Printer className="w-3 h-3 text-slate-400" /> Printer:
                  </span>
                  <span className="font-semibold text-slate-200 truncate">{printerStatus || '-'}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1">
                    <Camera className="w-3 h-3 text-slate-400" /> Kamera:
                  </span>
                  <span className="font-semibold text-slate-200 truncate">{cameraStatus || '-'}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1">
                    <Clock className="w-3 h-3 text-slate-400" /> {live ? 'Terakhir WS:' : 'Heartbeat:'}
                  </span>
                  <span className="font-mono text-slate-300">{formatHeartbeat(lastSeen)}</span>
                </div>
              </div>

              {/* API Key Quick Copy */}
              <div className="flex items-center justify-between p-2.5 rounded-xl bg-slate-950/70 border border-slate-800 text-[11px] gap-2">
                <span className="font-mono text-slate-400 truncate">
                  Key: ••••{k.apiKey.slice(-8)}
                </span>
                <button
                  onClick={() => onCopyApiKey(k.apiKey, `API Key [${k.code}]`)}
                  className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-[10px] flex items-center gap-1 border border-slate-700 cursor-pointer shrink-0"
                  title="Salin API Key untuk aktivasi di minja-app"
                >
                  <Copy className="w-3 h-3 text-emerald-400" />
                  <span>Salin Key</span>
                </button>
              </div>

              {/* Hardware Binding Status (1 Kunci = 1 Mesin Fisik) */}
              <div className="flex items-center justify-between p-2.5 rounded-xl bg-slate-950/70 border border-slate-800 text-[11px]">
                <div className="flex items-center gap-1.5 min-w-0 pr-2">
                  <Cpu className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <div className="truncate">
                    {k.hardwareId ? (
                      <span className="font-mono text-emerald-400 font-bold" title={k.hardwareId}>
                        Terikat: {k.hardwareId}
                      </span>
                    ) : (
                      <span className="text-amber-400/90 font-medium italic">
                        Belum Terikat PC
                      </span>
                    )}
                  </div>
                </div>
                {k.hardwareId && (
                  <button
                    onClick={() => onResetHardware(k.id, k.code)}
                    className="px-2 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/30 text-amber-300 font-bold text-[10px] border border-amber-500/30 transition cursor-pointer shrink-0"
                    title="Lepas ikatan hardware ini agar kunci dapat dipasangkan ke PC baru"
                  >
                    Lepas PC
                  </button>
                )}
              </div>

              {/* Action Buttons */}
              <div className="pt-1">
                {k.isLocked ? (
                  <button
                    onClick={() => onUnlockKiosk(k.id, k.code)}
                    className="w-full py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer shadow-md shadow-emerald-600/30"
                  >
                    <Unlock className="w-3.5 h-3.5" />
                    <span>Buka Kunci Booth</span>
                  </button>
                ) : (
                  <button
                    onClick={() => onOpenLockModal(k)}
                    className="w-full py-2 px-3 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer shadow-md shadow-amber-600/30"
                  >
                    <Lock className="w-3.5 h-3.5" />
                    <span>Kunci Booth</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                {onOpenLiveLogs && (
                  <button
                    onClick={() => onOpenLiveLogs(k)}
                    className="py-1.5 px-3 rounded-xl bg-indigo-600/20 hover:bg-indigo-600/35 text-indigo-200 text-xs font-bold border border-indigo-500/30 flex items-center justify-center gap-1 cursor-pointer"
                    title="Tarik log diagnostik langsung dari SSD booth (on-demand via WS)"
                  >
                    <Terminal className="w-3.5 h-3.5 text-indigo-300" />
                    <span>Log Live</span>
                  </button>
                )}
                <button
                  onClick={() => onRemoteReset(k.id, k.code)}
                  className="flex-1 py-1.5 px-3 rounded-xl bg-slate-800/80 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 text-xs font-bold border border-slate-700 cursor-pointer"
                  title="Bersihkan catatan sesi macet di Cloud dan kembalikan status telemetri ke ONLINE"
                >
                  Reset Status
                </button>
                <button
                  onClick={() => onRotateApiKey(k.id, k.code)}
                  className="py-1.5 px-3 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-300 text-xs font-bold border border-slate-700 cursor-pointer"
                  title="Rotasi API Key"
                >
                  Rotasi Key
                </button>
              </div>

              {/* TOMBOL HAPUS BOOTH & PUTUS AKSES API */}
              <button
                onClick={() => onDeleteKiosk(k)}
                className="w-full py-2 px-3 rounded-xl bg-rose-950/40 hover:bg-rose-900/60 text-rose-300 hover:text-rose-100 text-xs font-bold border border-rose-800/50 flex items-center justify-center gap-1.5 transition cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5 text-rose-400" />
                <span>Hapus Booth & Putus Akses API</span>
              </button>
            </div>
          );
        })}
      </div>
      )}
    </div>
  );
};

