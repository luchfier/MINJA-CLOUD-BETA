// frontend/src/pages/partner/tabs/PartnerVouchersTab.tsx
// Tab 2: Voucher Promo Management & Create/Edit Voucher Modal

import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Ticket, Plus, Loader2, Printer, Edit, Trash2, X, Check } from 'lucide-react';
import { cloudApi } from '../../../services/cloudApi';
import { getWibDateString } from '../../../utils/formatters';
import type { KioskItem, PartnerVoucherItem } from '../../../types/api';
import {
  formatRp,
  buildDefaultVoucherExpiry,
  type ShowNotificationFn,
} from '../utils/partnerHelpers';

export interface PartnerVouchersTabProps {
  partnerToken: string | null;
  vouchers: PartnerVoucherItem[];
  isLoadingVouchers: boolean;
  myKiosks: KioskItem[];
  createTrigger: number;
  onRefreshVouchers: () => void;
  showNotification: ShowNotificationFn;
}

export const PartnerVouchersTab: React.FC<PartnerVouchersTabProps> = ({
  partnerToken,
  vouchers,
  isLoadingVouchers,
  myKiosks,
  createTrigger,
  onRefreshVouchers,
  showNotification,
}) => {
  const [showCreateVoucherModal, setShowCreateVoucherModal] = useState(false);
  const [editingVoucher, setEditingVoucher] = useState<PartnerVoucherItem | null>(null);
  const [voucherCode, setVoucherCode] = useState('');
  const [voucherName, setVoucherName] = useState('');
  const [voucherType, setVoucherType] = useState<'percentage' | 'fixed'>('percentage');
  const [voucherValue, setVoucherValue] = useState('10');
  const [voucherMaxDiscount, setVoucherMaxDiscount] = useState('15000');
  const [voucherMinSpend, setVoucherMinSpend] = useState('35000');
  const [voucherQuota, setVoucherQuota] = useState('50');
  const [voucherValidUntil, setVoucherValidUntil] = useState(() => buildDefaultVoucherExpiry());
  const [voucherTargetKioskId, setVoucherTargetKioskId] = useState('');
  const [isCreatingVoucher, setIsCreatingVoucher] = useState(false);

  const openCreateVoucherModal = () => {
    setEditingVoucher(null);
    setVoucherCode('');
    setVoucherName('');
    setVoucherType('percentage');
    setVoucherValue('10');
    setVoucherMaxDiscount('15000');
    setVoucherMinSpend('35000');
    setVoucherQuota('50');
    setVoucherValidUntil(buildDefaultVoucherExpiry());
    setVoucherTargetKioskId('ALL');
    setShowCreateVoucherModal(true);
  };

  const openEditVoucherModal = (v: PartnerVoucherItem) => {
    setEditingVoucher(v);
    setVoucherCode(v.code);
    setVoucherName(v.name || v.code);
    setVoucherType(v.type);
    setVoucherValue(String(v.discountValue));
    setVoucherMaxDiscount(v.maxDiscount ? String(v.maxDiscount) : '');
    setVoucherMinSpend(String(v.minTransaction ?? 0));
    setVoucherQuota(String(v.quota ?? 100));
    setVoucherValidUntil(getWibDateString(new Date(v.validUntil)));
    setVoucherTargetKioskId(v.kioskId || 'ALL');
    setShowCreateVoucherModal(true);
  };

  const lastCreateTriggerRef = useRef(createTrigger);
  useEffect(() => {
    if (createTrigger !== lastCreateTriggerRef.current) {
      lastCreateTriggerRef.current = createTrigger;
      openCreateVoucherModal();
    }
  }, [createTrigger]);

  const handleSaveVoucher = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!partnerToken) return;
    setIsCreatingVoucher(true);

    try {
      const targetKiosk = voucherTargetKioskId && voucherTargetKioskId !== 'ALL' ? voucherTargetKioskId : null;
      const maxDiscountVal =
        voucherType === 'percentage' && voucherMaxDiscount.trim() !== '' ? Number(voucherMaxDiscount) : null;

      if (editingVoucher) {
        const res = await cloudApi.updatePartnerVoucher(partnerToken, editingVoucher.id, {
          code: voucherCode.trim().toUpperCase(),
          name: voucherName.trim() || voucherCode.trim().toUpperCase(),
          discountType: voucherType,
          discountValue: Number(voucherValue),
          maxDiscount: maxDiscountVal,
          minSpend: voucherMinSpend ? Number(voucherMinSpend) : 0,
          usageLimit: voucherQuota ? Number(voucherQuota) : 100,
          validUntil: voucherValidUntil,
          kioskId: targetKiosk,
        });

        if (res.success) {
          showNotification(`Voucher ${res.data?.code} berhasil diperbarui.`);
          setShowCreateVoucherModal(false);
          setEditingVoucher(null);
          onRefreshVouchers();
        } else {
          showNotification(undefined, res.error?.message || 'Gagal memperbarui voucher.');
        }
      } else {
        const res = await cloudApi.createPartnerVoucher(partnerToken, {
          code: voucherCode.trim().toUpperCase(),
          name: voucherName.trim() || voucherCode.trim().toUpperCase(),
          discountType: voucherType,
          discountValue: Number(voucherValue),
          maxDiscount: maxDiscountVal ?? undefined,
          minSpend: voucherMinSpend ? Number(voucherMinSpend) : 0,
          usageLimit: voucherQuota ? Number(voucherQuota) : 100,
          validUntil: voucherValidUntil,
          kioskId: targetKiosk,
        });

        if (res.success) {
          showNotification(`Voucher ${res.data?.code} berhasil dibuat.`);
          setShowCreateVoucherModal(false);
          setVoucherCode('');
          setVoucherName('');
          onRefreshVouchers();
        } else {
          showNotification(undefined, res.error?.message || 'Gagal membuat voucher.');
        }
      }
    } catch (e: any) {
      showNotification(undefined, e?.message || 'Koneksi gagal');
    } finally {
      setIsCreatingVoucher(false);
    }
  };

  const handleToggleVoucher = async (id: string) => {
    if (!partnerToken) return;
    try {
      const res = await cloudApi.togglePartnerVoucher(partnerToken, id);
      if (res.success) {
        showNotification('Status voucher berhasil diperbarui.');
        onRefreshVouchers();
      } else {
        showNotification(undefined, res.error?.message || 'Gagal memperbarui status voucher.');
      }
    } catch (e: any) {
      showNotification(undefined, 'Gagal mengubah status: ' + e?.message);
    }
  };

  const handleDeleteVoucher = async (id: string, code: string) => {
    if (!partnerToken) return;
    if (!window.confirm(`Hapus voucher ${code}? Tindakan ini tidak dapat dibatalkan.`)) return;

    try {
      const res = await cloudApi.deletePartnerVoucher(partnerToken, id);
      if (res.success) {
        showNotification(`Voucher ${code} berhasil dihapus.`);
        onRefreshVouchers();
      } else {
        showNotification(undefined, res.error?.message || 'Gagal menghapus voucher.');
      }
    } catch (e: any) {
      showNotification(undefined, 'Gagal menghapus: ' + e?.message);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-black text-white flex items-center gap-2">
            <Ticket className="w-5 h-5 text-emerald-400" />
            <span>Kelola Voucher Promosi & Kupon Diskon</span>
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Buat promo khusus untuk menarik pelanggan di booth spesifik atau semua booth cabang Anda
          </p>
        </div>

        <button
          onClick={openCreateVoucherModal}
          className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-white text-xs font-bold shadow-lg shadow-emerald-500/20 flex items-center gap-1.5 flex-shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>Buat Voucher Baru</span>
        </button>
      </div>

      {isLoadingVouchers ? (
        <div className="py-16 flex flex-col items-center justify-center text-slate-500">
          <Loader2 className="w-6 h-6 animate-spin text-emerald-500 mb-2" />
          <span className="text-xs">Memuat daftar voucher...</span>
        </div>
      ) : vouchers.length === 0 ? (
        <div className="backdrop-blur-xl bg-slate-900/60 border border-slate-800 rounded-2xl p-12 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-slate-800 flex items-center justify-center mx-auto text-slate-500">
            <Ticket className="w-6 h-6" />
          </div>
          <h3 className="text-sm font-bold text-white">Belum Ada Voucher Promo</h3>
          <p className="text-xs text-slate-400 max-w-sm mx-auto">
            Tingkatkan transaksi di booth Anda dengan membuat kupon potongan harga spesial untuk event atau promosi lokal.
          </p>
          <button
            onClick={openCreateVoucherModal}
            className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold"
          >
            Buat Voucher Pertama
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {vouchers.map((v) => {
            const isExpired = new Date(v.validUntil) < new Date();
            const isDepleted = v.usedCount >= v.quota;

            return (
              <div
                key={v.id}
                className="backdrop-blur-xl bg-slate-900/60 border border-slate-800 rounded-2xl p-5 shadow-xl flex flex-col justify-between relative overflow-hidden group hover:border-slate-700 transition-all"
              >
                <div>
                  <div className="flex items-start justify-between gap-2 mb-2">
                    <div>
                      <span className="px-2.5 py-1 rounded-lg font-mono font-black text-sm tracking-wider bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">
                        {v.code}
                      </span>
                      <h4 className="text-sm font-bold text-white mt-2 leading-tight">{v.name}</h4>
                    </div>

                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        !v.isActive
                          ? 'bg-slate-800 text-slate-400'
                          : isExpired
                          ? 'bg-rose-500/10 text-rose-400 border border-rose-500/20'
                          : isDepleted
                          ? 'bg-amber-500/10 text-amber-400 border border-amber-500/20'
                          : 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30'
                      }`}
                    >
                      {!v.isActive ? 'Nonaktif' : isExpired ? 'Kedaluwarsa' : isDepleted ? 'Kuota Habis' : 'Aktif'}
                    </span>
                  </div>

                  {/* Discount Value */}
                  <div className="text-xl font-black text-white mt-1">
                    {v.type === 'percentage' ? (
                      <>
                        {v.discountValue}%{' '}
                        {v.maxDiscount && (
                          <span className="text-xs font-semibold text-slate-400">
                            (Maks {formatRp(v.maxDiscount)})
                          </span>
                        )}
                      </>
                    ) : (
                      formatRp(v.discountValue)
                    )}
                  </div>

                  <p className="text-[11px] text-slate-400 mt-1">
                    Min. belanja: <strong className="text-slate-300">{formatRp(v.minTransaction)}</strong>
                  </p>

                  {/* Target Booth Tag */}
                  <div className="mt-3 py-1 px-2.5 rounded-lg bg-slate-800/50 border border-slate-800 text-[11px] text-slate-300 flex items-center gap-1.5">
                    <Printer className="w-3.5 h-3.5 text-slate-400 flex-shrink-0" />
                    <span className="truncate">
                      {v.kioskCode ? `[${v.kioskCode}] ${v.kioskName}` : 'Berlaku di Semua Booth Anda'}
                    </span>
                  </div>

                  {/* Quota Progress */}
                  <div className="mt-3">
                    <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
                      <span>Pemakaian</span>
                      <span className="font-semibold text-white">
                        {v.usedCount} / {v.quota} digunakan
                      </span>
                    </div>
                    <div className="w-full bg-slate-800 h-1.5 rounded-full overflow-hidden">
                      <div
                        className="bg-emerald-500 h-full rounded-full transition-all"
                        style={{
                          width: `${v.quota > 0 ? Math.min(100, Math.round((v.usedCount / v.quota) * 100)) : 0}%`,
                        }}
                      />
                    </div>
                  </div>

                  <div className="text-[10px] text-slate-500 mt-2.5">
                    Berlaku s/d: {new Date(v.validUntil).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}
                  </div>
                </div>

                {/* Card Actions */}
                <div className="flex items-center justify-between pt-3.5 mt-4 border-t border-slate-800/80 gap-2">
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => handleToggleVoucher(v.id)}
                      className={`px-3 py-1 rounded-lg text-xs font-bold transition-all ${
                        v.isActive
                          ? 'bg-amber-500/10 hover:bg-amber-500/20 text-amber-400'
                          : 'bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400'
                      }`}
                    >
                      {v.isActive ? 'Nonaktifkan' : 'Aktifkan'}
                    </button>

                    <button
                      onClick={() => openEditVoucherModal(v)}
                      className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold transition-all flex items-center gap-1"
                      title="Edit Voucher"
                    >
                      <Edit className="w-3.5 h-3.5" />
                      <span>Edit</span>
                    </button>
                  </div>

                  <button
                    onClick={() => handleDeleteVoucher(v.id, v.code)}
                    className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 transition-all"
                    title="Hapus Voucher"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* MODAL 1: CREATE / EDIT VOUCHER */}
      <AnimatePresence>
        {showCreateVoucherModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-2xl relative"
            >
              <button
                onClick={() => {
                  setShowCreateVoucherModal(false);
                  setEditingVoucher(null);
                }}
                className="absolute top-4 right-4 text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>

              <h3 className="text-base font-black text-white mb-1 flex items-center gap-2">
                <Ticket className="w-5 h-5 text-emerald-400" />
                <span>{editingVoucher ? `Edit Voucher (${editingVoucher.code})` : 'Buat Voucher Promosi Baru'}</span>
              </h3>
              <p className="text-xs text-slate-400 mb-4">Kupon diskon akan otomatis berlaku di booth yang Anda tentukan</p>

              <form onSubmit={handleSaveVoucher} className="space-y-3.5">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">
                    Kode Kupon (Contoh: LIBURAN20)
                  </label>
                  <input
                    type="text"
                    required
                    value={voucherCode}
                    onChange={(e) => setVoucherCode(e.target.value.toUpperCase())}
                    placeholder="DISKON10"
                    className="w-full px-3.5 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white font-mono text-xs focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">
                    Nama Promosi
                  </label>
                  <input
                    type="text"
                    required
                    value={voucherName}
                    onChange={(e) => setVoucherName(e.target.value)}
                    placeholder="Promo Akhir Pekan Ceria"
                    className="w-full px-3.5 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white text-xs focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">
                      Tipe Diskon
                    </label>
                    <select
                      value={voucherType}
                      onChange={(e) => setVoucherType(e.target.value as any)}
                      className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white text-xs focus:outline-none"
                    >
                      <option value="percentage">Persentase (%)</option>
                      <option value="fixed">Nominal Tetap (Rp)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">
                      Nilai Potongan {voucherType === 'percentage' ? '(%)' : '(Rp)'}
                    </label>
                    <input
                      type="number"
                      required
                      min={1}
                      value={voucherValue}
                      onChange={(e) => setVoucherValue(e.target.value)}
                      placeholder={voucherType === 'percentage' ? '15' : '10000'}
                      className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white text-xs focus:outline-none"
                    />
                  </div>
                </div>

                {voucherType === 'percentage' && (
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">
                      Batas Maksimal Diskon (Rp)
                    </label>
                    <input
                      type="number"
                      value={voucherMaxDiscount}
                      onChange={(e) => setVoucherMaxDiscount(e.target.value)}
                      placeholder="15000"
                      className="w-full px-3.5 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white text-xs focus:outline-none"
                    />
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">
                      Min. Transaksi (Rp)
                    </label>
                    <input
                      type="number"
                      value={voucherMinSpend}
                      onChange={(e) => setVoucherMinSpend(e.target.value)}
                      placeholder="35000"
                      className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white text-xs focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">
                      Kuota Pemakaian
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={voucherQuota}
                      onChange={(e) => setVoucherQuota(e.target.value)}
                      placeholder="100"
                      className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white text-xs focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">
                      Berlaku Hingga
                    </label>
                    <input
                      type="date"
                      required
                      value={voucherValidUntil}
                      onChange={(e) => setVoucherValidUntil(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white text-xs focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">
                      Target Booth
                    </label>
                    <select
                      value={voucherTargetKioskId}
                      onChange={(e) => setVoucherTargetKioskId(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white text-xs focus:outline-none"
                    >
                      <option value="ALL">Semua Booth Anda</option>
                      {myKiosks.map((k) => (
                        <option key={k.id} value={k.id}>
                          [{k.code}] {k.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="pt-2">
                  <button
                    type="submit"
                    disabled={isCreatingVoucher}
                    className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs transition-all flex items-center justify-center gap-2"
                  >
                    {isCreatingVoucher ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                    <span>{editingVoucher ? 'Simpan Perubahan Voucher' : 'Terbitkan Voucher'}</span>
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
};
