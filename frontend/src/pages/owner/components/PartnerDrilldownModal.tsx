// frontend/src/pages/owner/components/PartnerDrilldownModal.tsx
// Detail Manajemen Mitra (Drilldown view untuk Booth, Voucher, PASS, dan Kasir Mitra)

import React from 'react';
import {
  ArrowLeft,
  Settings,
  Power,
  Trash2,
  KeyRound,
  Monitor,
  Ticket,
  Banknote,
  Users,
  RotateCcw,
  Key,
} from 'lucide-react';
import type {
  KioskItem,
  PartnerItem,
  PartnerDrilldownDetails,
} from '../../../types/api';
import type { DrilldownSubTab } from '../utils/ownerHelpers';

export interface PartnerDrilldownModalProps {
  selectedDrilldownPartner: PartnerDrilldownDetails;
  partners: PartnerItem[];
  kiosks: KioskItem[];
  drilldownSubTab: DrilldownSubTab;
  setDrilldownSubTab: (tab: DrilldownSubTab) => void;
  onBack: () => void;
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

export const PartnerDrilldownModal: React.FC<PartnerDrilldownModalProps> = ({
  selectedDrilldownPartner,
  partners,
  kiosks,
  drilldownSubTab,
  setDrilldownSubTab,
  onBack,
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
  const p = selectedDrilldownPartner.partner;
  const fin = selectedDrilldownPartner.financialSummary;

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Back Button & Header dengan Kontrol Operasional Super Admin */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 sm:gap-4 p-4 sm:p-5 rounded-2xl sm:rounded-3xl bg-slate-900/60 border border-slate-800 shadow-xl">
        <div className="flex items-center gap-3">
          <button
            onClick={onBack}
            className="w-9 h-9 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white flex items-center justify-center transition cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-mono uppercase text-amber-400 font-bold">Detail Manajemen Mitra</span>
              <span
                className={`px-2 py-0.5 rounded-full text-[9px] font-bold flex items-center gap-1 ${
                  p.isActive !== false
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                    : 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                }`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${p.isActive !== false ? 'bg-emerald-400 animate-pulse' : 'bg-rose-400'}`} />
                <span>{p.isActive !== false ? 'Aktif' : 'Nonaktif (Suspended)'}</span>
              </span>
            </div>
            <h1 className="text-lg sm:text-xl font-black text-white truncate">{p.name}</h1>
            <p className="text-xs text-slate-400 truncate">{p.email} {p.phone ? `• 📞 ${p.phone}` : ''}</p>
          </div>
        </div>

        {/* Aksi Operasional Mitra Super Admin */}
        <div className="flex flex-wrap items-center gap-2 justify-between lg:justify-end border-t lg:border-t-0 border-slate-800 pt-2 lg:pt-0">
          <div className="text-right pr-2 border-r border-slate-800 hidden sm:block">
            <span className="text-[10px] uppercase font-bold text-slate-400 block">Bagi Hasil Mitra</span>
            <span className="text-base sm:text-lg font-black text-emerald-400 font-mono">{p.revenueSharePct}%</span>
          </div>

          <button
            type="button"
            onClick={() => {
              const fullPartner = partners.find((item) => item.id === p.id) || (p as any);
              onOpenEditPartner(fullPartner);
            }}
            className="py-1.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200 hover:text-white flex items-center gap-1.5 transition cursor-pointer border border-slate-700"
            title="Setting profil mitra, nomor kontak, bagi hasil, dan teks struk termal"
          >
            <Settings className="w-3.5 h-3.5 text-indigo-400" />
            <span>Setting Mitra</span>
          </button>

          <button
            type="button"
            onClick={() => {
              const fullPartner = partners.find((item) => item.id === p.id) || (p as any);
              onTogglePartnerActive(fullPartner);
            }}
            className={`py-1.5 px-3 rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer border ${
              p.isActive !== false
                ? 'bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 border-amber-500/30'
                : 'bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
            }`}
            title={p.isActive !== false ? 'Nonaktifkan Akses Mitra' : 'Aktifkan Kembali Akses Mitra'}
          >
            <Power className="w-3.5 h-3.5" />
            <span>{p.isActive !== false ? 'Nonaktifkan' : 'Aktifkan'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              const fullPartner = partners.find((item) => item.id === p.id) || (p as any);
              onDeletePartner(fullPartner);
            }}
            className="py-1.5 px-3 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 hover:text-rose-200 text-xs font-bold flex items-center gap-1.5 transition cursor-pointer border border-rose-500/30"
            title="Hapus kemitraan permanen & kembalikan seluruh booth ke Pusat"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Hapus Mitra</span>
          </button>
        </div>
      </div>

      {/* KREDENSIAL LOGIN PORTAL MITRA (SUPER ADMIN INSPECTION & SHOW/HIDE PASSWORD) */}
      <div className="p-3.5 sm:p-4 rounded-2xl sm:rounded-3xl bg-slate-900/90 border border-indigo-900/40 shadow-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-amber-500/20 text-amber-400 flex items-center justify-center shrink-0">
            <KeyRound className="w-4 h-4" />
          </div>
          <div>
            <span className="text-[10px] uppercase font-bold text-slate-400 block tracking-wider">
              Kredensial Login Portal Mitra
            </span>
            <div className="flex flex-wrap items-center gap-2 mt-0.5 text-xs">
              <span className="text-slate-300 font-mono">Email: <strong>{p.email}</strong></span>
              <span className="text-slate-600 hidden sm:inline">•</span>
              <span className="text-slate-400 font-mono flex items-center gap-1.5">
                Password:
                <strong className="text-slate-300 font-mono bg-slate-950 px-2 py-0.5 rounded border border-slate-800">
                  ••••••••••••
                </strong>
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => {
              const fullPartner = partners.find((item) => item.id === p.id) || (p as any);
              onOpenResetPartnerPassword(fullPartner);
            }}
            className="py-1.5 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition cursor-pointer shadow-md shadow-indigo-600/30 flex items-center gap-1.5"
          >
            <KeyRound className="w-3.5 h-3.5" />
            <span>Reset Password</span>
          </button>
        </div>
      </div>

      {/* Partner Financial Banner */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3">
        <div className="p-3 sm:p-4 rounded-xl sm:rounded-2xl bg-slate-900 border border-slate-800">
          <span className="text-[10px] uppercase font-bold text-slate-400 block">Total Omzet All-Time</span>
          <span className="text-sm sm:text-lg font-black text-white font-mono mt-0.5 block truncate">
            Rp {fin.totalGrossRevenue.toLocaleString('id-ID')}
          </span>
        </div>
        <div className="p-3 sm:p-4 rounded-xl sm:rounded-2xl bg-amber-500/10 border border-amber-500/20">
          <span className="text-[10px] uppercase font-bold text-amber-400 block">Bagi Hasil ({p.revenueSharePct}%)</span>
          <span className="text-sm sm:text-lg font-black text-amber-300 font-mono mt-0.5 block truncate">
            Rp {fin.totalPartnerShare.toLocaleString('id-ID')}
          </span>
        </div>
        <div className="p-3 sm:p-4 rounded-xl sm:rounded-2xl bg-emerald-500/10 border border-emerald-500/20">
          <span className="text-[10px] uppercase font-bold text-emerald-400 block">Royalty Minja</span>
          <span className="text-sm sm:text-lg font-black text-emerald-300 font-mono mt-0.5 block truncate">
            Rp {fin.totalMinjaRoyalty.toLocaleString('id-ID')}
          </span>
        </div>
        <div className="p-3 sm:p-4 rounded-xl sm:rounded-2xl bg-slate-900 border border-slate-800">
          <span className="text-[10px] uppercase font-bold text-slate-400 block">Transaksi Selesai</span>
          <span className="text-sm sm:text-lg font-black text-white font-mono mt-0.5 block truncate">
            {fin.totalTransactions} Transaksi
          </span>
        </div>
      </div>

      {/* Drilldown Sub-Tab Navigation */}
      <div className="flex items-center gap-1.5 p-1 bg-slate-900/90 rounded-2xl border border-slate-800 overflow-x-auto no-scrollbar w-full">
        {[
          { id: 'booths' as const, label: `Daftar Booth (${selectedDrilldownPartner.kiosks.length})`, icon: Monitor },
          { id: 'vouchers' as const, label: `Voucher Diskon (${selectedDrilldownPartner.vouchers.length})`, icon: Ticket },
          { id: 'passes' as const, label: `Kode Akses PASS (${selectedDrilldownPartner.accessCodes?.length || 0})`, icon: Banknote },
          { id: 'cashiers' as const, label: `Operator / Kasir (${selectedDrilldownPartner.operators.length})`, icon: Users },
        ].map((subTab) => {
          const Icon = subTab.icon;
          const isActive = drilldownSubTab === subTab.id;
          return (
            <button
              key={subTab.id}
              onClick={() => setDrilldownSubTab(subTab.id)}
              className={`py-2 px-3.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer shrink-0 ${
                isActive
                  ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/30'
                  : 'text-slate-400 hover:text-white hover:bg-slate-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{subTab.label}</span>
            </button>
          );
        })}
      </div>

      {/* SubTab 1: Booths under this Partner */}
      {drilldownSubTab === 'booths' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {selectedDrilldownPartner.kiosks.map((k) => (
            <div key={k.id} className="p-5 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-3">
              <div className="flex items-start justify-between">
                <div>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-amber-400/10 text-amber-300 border border-amber-400/20 font-bold">
                    {k.code}
                  </span>
                  <h4 className="text-base font-black text-white mt-1.5">{k.name}</h4>
                  <p className="text-xs text-slate-400">📍 {k.location}</p>
                </div>

                <span
                  className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
                    k.isLocked || k.status === 'MAINTENANCE'
                      ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                      : k.status === 'ONLINE'
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                      : k.status === 'IN_SESSION' || k.status === 'PRINTING'
                      ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/30'
                      : 'bg-slate-800 text-slate-400 border border-slate-700'
                  }`}
                >
                  {k.isLocked || k.status === 'MAINTENANCE' ? 'Terkunci' : k.status}
                </span>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  onClick={() => onRemoteResetKiosk(k.id, k.code)}
                  className="flex-1 py-2 px-3 rounded-xl bg-slate-800 hover:bg-rose-500/20 text-xs font-bold text-slate-400 hover:text-rose-300 flex items-center justify-center gap-1.5 border border-slate-700 cursor-pointer"
                  title="Bersihkan status sesi macet di Cloud dan kembalikan telemetri ke ONLINE"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset Status</span>
                </button>
              </div>

              {/* TOMBOL HAPUS BOOTH & PUTUS AKSES API */}
              <button
                onClick={() => {
                  const fullKiosk = kiosks.find((item) => item.id === k.id) || (k as any);
                  onDeleteKiosk(fullKiosk);
                }}
                className="w-full py-2 px-3 rounded-xl bg-rose-950/40 hover:bg-rose-900/60 text-rose-300 hover:text-rose-100 text-xs font-bold border border-rose-800/50 flex items-center justify-center gap-1.5 transition cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5 text-rose-400" />
                <span>Hapus Booth & Putus Akses API</span>
              </button>
            </div>
          ))}
        </div>
      )}

      {/* SubTab 2: Vouchers Created by Partner */}
      {drilldownSubTab === 'vouchers' && (
        <div className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-white">Voucher Promo Mitra</h3>
              <p className="text-xs text-slate-400 mt-0.5">Kode kupon diskon yang dibuat oleh mitra untuk booth mereka</p>
            </div>
            <span className="text-[10px] font-mono px-3 py-1 rounded-full bg-slate-800 text-slate-400 border border-slate-700">
              Mode Pengawasan & Audit
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {selectedDrilldownPartner.vouchers.length === 0 ? (
              <div className="col-span-full text-center py-8 text-xs text-slate-500">
                Mitra belum membuat voucher promo
              </div>
            ) : (
              selectedDrilldownPartner.vouchers.map((v) => (
                <div key={v.id} className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-2">
                  <div className="flex items-start justify-between">
                    <div>
                      <span className="text-sm font-black font-mono text-amber-400">{v.code}</span>
                      <span className="text-xs text-slate-400 block">{v.name || 'Promo Khusus'}</span>
                    </div>
                    <span
                      className={`text-[9px] px-2 py-0.5 rounded-full font-bold ${
                        v.isActive
                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                          : 'bg-slate-800 text-slate-500'
                      }`}
                    >
                      {v.isActive ? 'Aktif' : 'Nonaktif'}
                    </span>
                  </div>

                  <div className="text-xs text-slate-300">
                    Potongan:{' '}
                    <strong>
                      {v.discountType === 'percentage'
                        ? `${v.discountValue}% (Maks Rp ${(v.maxDiscount || 0).toLocaleString('id-ID')})`
                        : `Rp ${v.discountValue.toLocaleString('id-ID')}`}
                    </strong>
                  </div>

                  <div className="text-[11px] text-slate-400 flex justify-between">
                    <span>Pemakaian: {v.usedCount} / {v.usageLimit}</span>
                    <span>Berlaku s/d: {new Date(v.validUntil).toLocaleDateString('id-ID')}</span>
                  </div>

                  <div className="flex items-center gap-2 pt-2 border-t border-slate-800/80">
                    <button
                      onClick={() => onTogglePartnerVoucher(v.id, v.isActive)}
                      className="flex-1 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] font-bold cursor-pointer"
                    >
                      {v.isActive ? 'Nonaktifkan' : 'Aktifkan'}
                    </button>
                    <button
                      onClick={() => onDeletePartnerVoucher(v.id)}
                      className="py-1.5 px-3 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 text-[11px] font-bold cursor-pointer"
                    >
                      Hapus
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* SubTab 4: Kode Akses Tunai (PASS-XXXX) under this partner */}
      {drilldownSubTab === 'passes' && (
        <div className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-white">Kode Akses Sesi Tunai (PASS-XXXX)</h3>
              <p className="text-xs text-slate-400 mt-0.5">Token sesi bayar tunai yang diterbitkan oleh kasir mitra</p>
            </div>
            <span className="text-[10px] font-mono px-3 py-1 rounded-full bg-slate-800 text-slate-400 border border-slate-700">
              Audit Kasir Tunai Lapangan
            </span>
          </div>

          {!selectedDrilldownPartner.accessCodes || selectedDrilldownPartner.accessCodes.length === 0 ? (
            <div className="p-8 text-center text-slate-500 bg-slate-950/40 rounded-2xl border border-slate-800 text-xs">
              Belum ada kode akses tunai yang diterbitkan untuk mitra ini.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {selectedDrilldownPartner.accessCodes.map((ac) => {
                const isPassExpired =
                  ac.status === 'EXPIRED' || (ac.status === 'ACTIVE' && new Date(ac.expiresAt) < new Date());
                const badgeClass =
                  ac.status === 'USED'
                    ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/30'
                    : isPassExpired
                    ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                    : ac.status === 'ACTIVE'
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                    : 'bg-slate-800 text-slate-400 border border-slate-700';
                const badgeLabel =
                  ac.status === 'USED'
                    ? 'Terpakai'
                    : isPassExpired
                    ? 'Kedaluwarsa'
                    : ac.status === 'ACTIVE'
                    ? 'Aktif'
                    : ac.status;
                return (
                  <div key={ac.id} className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-black text-sm text-amber-400 bg-amber-400/10 px-2 py-0.5 rounded-lg border border-amber-400/20">
                        {ac.code}
                      </span>
                      <span className={`text-[9px] px-2 py-0.5 rounded-full font-bold ${badgeClass}`}>
                        {badgeLabel}
                      </span>
                    </div>
                    <div className="text-xs text-slate-400 space-y-0.5">
                      <div>Paket: <span className="text-white font-bold">{ac.packageName}</span></div>
                      <div>Nominal: <span className="font-mono text-emerald-400 font-bold">Rp {ac.amount.toLocaleString('id-ID')}</span></div>
                      <div>Kasir: <span className="text-slate-300">{ac.cashierName} • {ac.kioskCode || 'Semua Booth'}</span></div>
                      <div className="text-[10px] text-slate-500 mt-1">
                        Kedaluwarsa: {new Date(ac.expiresAt).toLocaleDateString('id-ID')}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* SubTab 5: Operators / Cashiers with Reset PIN */}
      {drilldownSubTab === 'cashiers' && (
        <div className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-4">
          <div>
            <h3 className="text-sm font-bold text-white">Staf Kasir & Operator Mitra</h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Akun operator lapangan yang bertugas melayani transaksi tunai dan cetak foto
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {selectedDrilldownPartner.operators.length === 0 ? (
              <div className="col-span-full text-center py-8 text-xs text-slate-500">
                Belum ada kasir/operator yang didaftarkan di mitra ini
              </div>
            ) : (
              selectedDrilldownPartner.operators.map((op) => (
                <div key={op.id} className="p-4 rounded-2xl bg-slate-950 border border-slate-800 flex items-center justify-between">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-white">{op.name}</span>
                      <span className="text-[10px] font-mono text-slate-400">(@{op.username})</span>
                    </div>
                    <span className="text-[10px] text-slate-400 mt-0.5 block">Penugasan: {op.kioskName}</span>
                    {op.lastLoginAt && (
                      <span className="text-[9px] text-slate-500 font-mono mt-0.5 block">
                        Login terakhir: {new Date(op.lastLoginAt).toLocaleString('id-ID')}
                      </span>
                    )}
                  </div>

                  <button
                    onClick={() => onOpenResetCashierPin({ id: op.id, name: op.name })}
                    className="py-1.5 px-3 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 text-xs font-bold border border-amber-500/30 flex items-center gap-1.5 cursor-pointer transition"
                  >
                    <Key className="w-3.5 h-3.5" />
                    <span>Reset PIN</span>
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};
