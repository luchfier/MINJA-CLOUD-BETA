// frontend/src/pages/owner/tabs/PartnersTab.tsx
// TAB 2: MASTER MANAGEMENT HUB (MITRA, PAKET, VOUCHER, KASIR)

import React, { useState } from 'react';
import {
  Plus,
  Search,
  KeyRound,
  Eye,
  Settings,
  Power,
  Trash2,
} from 'lucide-react';
import type {
  KioskItem,
  PartnerItem,
  PartnerDrilldownDetails,
} from '../../../types/api';
import type { DrilldownSubTab } from '../utils/ownerHelpers';
import { PartnerDrilldownModal } from '../components/PartnerDrilldownModal';

export interface PartnersTabProps {
  partners: PartnerItem[];
  kiosks: KioskItem[];
  selectedDrilldownPartner: PartnerDrilldownDetails | null;
  isDrilldownLoading: boolean;
  drilldownSubTab: DrilldownSubTab;
  setDrilldownSubTab: (tab: DrilldownSubTab) => void;
  onSelectPartnerDrilldown: (partnerId: string) => void;
  onCloseDrilldown: () => void;
  onOpenCreatePartnerModal: () => void;
  onOpenEditPartner: (partner: PartnerItem) => void;
  onTogglePartnerActive: (partner: PartnerItem) => void;
  onDeletePartner: (partner: PartnerItem) => void;
  onOpenResetPartnerPassword: (partner: PartnerItem) => void;
  onRemoteResetKiosk: (kioskId: string, kioskCode: string) => void;
  onDeleteKiosk: (kiosk: KioskItem) => void;
  onTogglePartnerVoucher: (voucherId: string, currentActive: boolean) => void;
  onDeletePartnerVoucher: (voucherId: string) => void;
  onOpenResetCashierPin: (target: { id: string; name: string }) => void;
}

export const PartnersTab: React.FC<PartnersTabProps> = ({
  partners,
  kiosks,
  selectedDrilldownPartner,
  isDrilldownLoading,
  drilldownSubTab,
  setDrilldownSubTab,
  onSelectPartnerDrilldown,
  onCloseDrilldown,
  onOpenCreatePartnerModal,
  onOpenEditPartner,
  onTogglePartnerActive,
  onDeletePartner,
  onOpenResetPartnerPassword,
  onRemoteResetKiosk,
  onDeleteKiosk,
  onTogglePartnerVoucher,
  onDeletePartnerVoucher,
  onOpenResetCashierPin,
}) => {
  const [partnerSearch, setPartnerSearch] = useState('');
  const [partnerStatusFilter, setPartnerStatusFilter] = useState<'ALL' | 'ACTIVE' | 'SUSPENDED'>('ALL');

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
    return (
      <PartnerDrilldownModal
        selectedDrilldownPartner={selectedDrilldownPartner}
        partners={partners}
        kiosks={kiosks}
        drilldownSubTab={drilldownSubTab}
        setDrilldownSubTab={setDrilldownSubTab}
        onBack={onCloseDrilldown}
        onOpenEditPartner={onOpenEditPartner}
        onTogglePartnerActive={onTogglePartnerActive}
        onDeletePartner={onDeletePartner}
        onOpenResetPartnerPassword={onOpenResetPartnerPassword}
        onRemoteResetKiosk={onRemoteResetKiosk}
        onDeleteKiosk={onDeleteKiosk}
        onTogglePartnerVoucher={onTogglePartnerVoucher}
        onDeletePartnerVoucher={onDeletePartnerVoucher}
        onOpenResetCashierPin={onOpenResetCashierPin}
      />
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
            onClick={onOpenCreatePartnerModal}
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
                      className={`px-2 py-0.5 rounded-full text-[9px] font-bold flex items-center gap-1 ${
                        p.isActive !== false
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
                      onClick={() => onOpenResetPartnerPassword(p)}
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
                    onClick={() => onSelectPartnerDrilldown(p.id)}
                    className="flex-1 py-2 px-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-md shadow-indigo-600/30 transition cursor-pointer"
                    title="Buka rincian lengkap mitra, booth, voucher, kasir & transaksi"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>Detail</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onOpenEditPartner(p)}
                    className="py-2 px-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 hover:text-white text-xs font-bold flex items-center justify-center gap-1 border border-slate-700 transition cursor-pointer"
                    title="Setting data & profil mitra, no WA, bagi hasil, dan struk"
                  >
                    <Settings className="w-3.5 h-3.5 text-indigo-400" />
                    <span className="hidden sm:inline">Setting</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onTogglePartnerActive(p)}
                    className={`py-2 px-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1 border transition cursor-pointer ${
                      p.isActive !== false
                        ? 'bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 border-amber-500/30'
                        : 'bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
                    }`}
                    title={p.isActive !== false ? 'Nonaktifkan Akses Mitra' : 'Aktifkan Kembali Akses Mitra'}
                  >
                    <Power className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">{p.isActive !== false ? 'Nonaktif' : 'Aktifkan'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onDeletePartner(p)}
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
};
