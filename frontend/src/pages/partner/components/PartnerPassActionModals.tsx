// frontend/src/pages/partner/components/PartnerPassActionModals.tsx
// Action modals for PASS codes: Create PASS, Delete PASS, Revoke PASS, Extend PASS

import React from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, KeyRound, Loader2, Sparkles, Trash2, Ban, Clock } from 'lucide-react';
import type { AccessCodeItem, KioskItem } from '../../../types/api';
import { formatRp } from '../utils/partnerHelpers';

export interface PartnerPassActionModalsProps {
  myKiosks: KioskItem[];

  showCreatePassModal: boolean;
  onCloseCreatePass: () => void;
  passType: 'SESSION' | 'EXTRA_PRINT';
  setPassType: (v: 'SESSION' | 'EXTRA_PRINT') => void;
  passExtraPrints: number;
  setPassExtraPrints: (v: number) => void;
  passKioskId: string;
  setPassKioskId: (v: string) => void;
  passAmount: string;
  setPassAmount: (v: string) => void;
  passCustomerNote: string;
  setPassCustomerNote: (v: string) => void;
  passCashierName: string;
  setPassCashierName: (v: string) => void;
  passExpiresInHours: number;
  setPassExpiresInHours: (v: number) => void;
  isCreatingPass: boolean;
  onCreatePass: (e: React.FormEvent) => void;

  passToDelete: AccessCodeItem | null;
  isDeletingPass: boolean;
  onCloseDeletePass: () => void;
  onDeletePass: (pass: AccessCodeItem) => void;

  passToRevoke: AccessCodeItem | null;
  revokeReason: string;
  setRevokeReason: (v: string) => void;
  isRevokingPass: boolean;
  onCloseRevokePass: () => void;
  onRevokePass: (pass: AccessCodeItem, reason?: string) => void;

  passToExtend: AccessCodeItem | null;
  extendHours: number;
  setExtendHours: (v: number) => void;
  isExtendingPass: boolean;
  onCloseExtendPass: () => void;
  onExtendPass: (pass: AccessCodeItem, hours?: number) => void;
}

export const PartnerPassActionModals: React.FC<PartnerPassActionModalsProps> = ({
  myKiosks,
  showCreatePassModal,
  onCloseCreatePass,
  passType,
  setPassType,
  passExtraPrints,
  setPassExtraPrints,
  passKioskId,
  setPassKioskId,
  passAmount,
  setPassAmount,
  passCustomerNote,
  setPassCustomerNote,
  passCashierName,
  setPassCashierName,
  passExpiresInHours,
  setPassExpiresInHours,
  isCreatingPass,
  onCreatePass,
  passToDelete,
  isDeletingPass,
  onCloseDeletePass,
  onDeletePass,
  passToRevoke,
  revokeReason,
  setRevokeReason,
  isRevokingPass,
  onCloseRevokePass,
  onRevokePass,
  passToExtend,
  extendHours,
  setExtendHours,
  isExtendingPass,
  onCloseExtendPass,
  onExtendPass,
}) => {
  return (
    <>
      {/* MODAL 8: CREATE PASS ACCESS CODE */}
      <AnimatePresence>
        {showCreatePassModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-md overflow-y-auto">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="w-full max-w-xl bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-7 shadow-2xl relative my-8"
            >
              <button
                onClick={onCloseCreatePass}
                className="absolute top-5 right-5 text-slate-400 hover:text-white p-1 rounded-xl hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>

              <div className="flex items-center gap-3 mb-1">
                <div className="w-10 h-10 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400">
                  <KeyRound className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-black text-white">Terbitkan Kode Akses Tunai (PASS)</h3>
                  <p className="text-xs text-slate-400">
                    Hasilkan token sesi pembayaran tunai sekali pakai untuk pelanggan kasir booth.
                  </p>
                </div>
              </div>

              <form onSubmit={onCreatePass} className="mt-5 space-y-4">
                {/* Type Selection */}
                <div>
                  <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">
                    Tipe Kode PASS *
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setPassType('SESSION');
                        if (!passAmount || passAmount === String(passExtraPrints * 15000) || passAmount === '15000') {
                          setPassAmount('35000');
                        }
                      }}
                      className={`py-2.5 px-3 rounded-xl text-xs font-bold transition-all border flex items-center justify-center gap-2 ${
                        passType === 'SESSION'
                          ? 'bg-amber-500/15 border-amber-500 text-amber-300'
                          : 'bg-slate-800/60 border-slate-700 text-slate-400 hover:text-white'
                      }`}
                    >
                      <span>📸 Sesi Foto Penuh</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPassType('EXTRA_PRINT');
                        setPassAmount(String(passExtraPrints * 15000));
                      }}
                      className={`py-2.5 px-3 rounded-xl text-xs font-bold transition-all border flex items-center justify-center gap-2 ${
                        passType === 'EXTRA_PRINT'
                          ? 'bg-amber-500/15 border-amber-500 text-amber-300'
                          : 'bg-slate-800/60 border-slate-700 text-slate-400 hover:text-white'
                      }`}
                    >
                      <span>🖨️ Cetak Ekstra Add-On</span>
                    </button>
                  </div>
                </div>

                {/* Preset Nominal atau Jumlah Cetak Ekstra */}
                {passType === 'SESSION' ? (
                  <div>
                    <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">
                      Preset Nominal Sesi (Atau isi bebas di bawah)
                    </label>
                    <div className="grid grid-cols-3 gap-2">
                      {[25000, 35000, 50000].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setPassAmount(String(preset))}
                          className={`py-2 px-3 rounded-xl text-xs font-bold font-mono border transition-all ${
                            Number(passAmount) === preset
                              ? 'bg-amber-500/20 border-amber-500 text-amber-300'
                              : 'bg-slate-800/60 border-slate-700 text-slate-300 hover:text-white'
                          }`}
                        >
                          {formatRp(preset)}
                        </button>
                      ))}
                    </div>
                    <p className="text-[11px] text-slate-500 mt-1.5">
                      Pelanggan bebas memilih paket lokal langsung di layar booth.
                    </p>
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">
                      Jumlah Lembar Cetak Ekstra *
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      value={passExtraPrints}
                      onChange={(e) => {
                        const count = Math.max(1, parseInt(e.target.value, 10) || 1);
                        setPassExtraPrints(count);
                        setPassAmount(String(count * 15000));
                      }}
                      className="w-full px-4 py-2.5 rounded-xl bg-slate-800 border border-slate-700 text-white text-xs font-mono focus:outline-none focus:border-amber-500"
                    />
                  </div>
                )}

                {/* Target Booth & Amount */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">
                      Booth Tujuan *
                    </label>
                    <select
                      value={passKioskId}
                      onChange={(e) => setPassKioskId(e.target.value)}
                      className="w-full px-4 py-2.5 rounded-xl bg-slate-800 border border-slate-700 text-white text-xs focus:outline-none focus:border-amber-500"
                    >
                      <option value="ALL">🌐 Semua Booth Cabang Mitra</option>
                      {myKiosks.map((k) => (
                        <option key={k.id} value={k.id}>
                          [{k.code}] {k.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">
                      Nominal Uang Diterima (Rp) *
                    </label>
                    <input
                      type="number"
                      required
                      min={0}
                      step={500}
                      value={passAmount}
                      onChange={(e) => setPassAmount(e.target.value)}
                      className="w-full px-4 py-2.5 rounded-xl bg-slate-800 border border-slate-700 text-white text-xs font-mono focus:outline-none focus:border-amber-500"
                    />
                  </div>
                </div>

                {/* Expiration Duration */}
                <div>
                  <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">
                    Masa Berlaku Kode PASS *
                  </label>
                  <div className="grid grid-cols-4 gap-2">
                    {[
                      { hours: 24, label: '24 Jam' },
                      { hours: 48, label: '48 Jam' },
                      { hours: 168, label: '7 Hari' },
                      { hours: 720, label: '30 Hari' },
                    ].map((opt) => (
                      <button
                        key={opt.hours}
                        type="button"
                        onClick={() => setPassExpiresInHours(opt.hours)}
                        className={`py-2 rounded-xl text-xs font-bold transition-all border ${
                          passExpiresInHours === opt.hours
                            ? 'bg-amber-500/20 border-amber-500 text-amber-300'
                            : 'bg-slate-800/60 border-slate-700 text-slate-400 hover:text-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Cashier & Customer Note */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">
                      Nama Kasir Penerbit
                    </label>
                    <input
                      type="text"
                      value={passCashierName}
                      onChange={(e) => setPassCashierName(e.target.value)}
                      placeholder="Contoh: Kasir Budi"
                      className="w-full px-4 py-2.5 rounded-xl bg-slate-800 border border-slate-700 text-white text-xs placeholder-slate-500 focus:outline-none focus:border-amber-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">
                      Catatan Pelanggan (Opsional)
                    </label>
                    <input
                      type="text"
                      value={passCustomerNote}
                      onChange={(e) => setPassCustomerNote(e.target.value)}
                      placeholder="Contoh: Event Ultah / Meja 3"
                      className="w-full px-4 py-2.5 rounded-xl bg-slate-800 border border-slate-700 text-white text-xs placeholder-slate-500 focus:outline-none focus:border-amber-500"
                    />
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-800 flex items-center justify-end gap-2.5">
                  <button
                    type="button"
                    onClick={onCloseCreatePass}
                    className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold transition-all"
                  >
                    Batal
                  </button>

                  <button
                    type="submit"
                    disabled={isCreatingPass}
                    className="px-6 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 text-slate-950 font-black text-xs shadow-lg shadow-amber-500/20 flex items-center gap-2 transition-all disabled:opacity-50"
                  >
                    {isCreatingPass ? (
                      <Loader2 className="w-4 h-4 animate-spin text-slate-950" />
                    ) : (
                      <Sparkles className="w-4 h-4 text-slate-950" />
                    )}
                    <span>Terbitkan Kode PASS</span>
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* MODAL 12: KONFIRMASI HAPUS KODE PASS */}
      <AnimatePresence>
        {passToDelete && (
          <div className="fixed inset-0 z-[55] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-7 shadow-2xl relative"
            >
              <button
                onClick={onCloseDeletePass}
                className="absolute top-5 right-5 text-slate-400 hover:text-white p-1 rounded-xl hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>

              <div className="flex items-center gap-3 mb-4">
                <div className="w-12 h-12 rounded-2xl bg-rose-500/10 border border-rose-500/30 flex items-center justify-center text-rose-400">
                  <Trash2 className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-base font-black text-white">Hapus Kode PASS?</h3>
                  <span className="font-mono text-xs font-bold text-rose-400">{passToDelete.code}</span>
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-rose-500/5 border border-rose-500/20 mb-5 space-y-2">
                <p className="text-xs text-rose-200">
                  Apakah Anda yakin ingin menghapus kode <strong className="font-mono font-bold text-white">{passToDelete.code}</strong> secara permanen?
                </p>
                <div className="p-3 rounded-xl bg-slate-900/60 border border-slate-800 text-[11px] space-y-1">
                  <div className="flex justify-between">
                    <span className="text-slate-400">Paket:</span>
                    <span className="font-semibold text-white">{passToDelete.packageName}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Nominal:</span>
                    <span className="font-bold text-amber-400">{formatRp(passToDelete.amount)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Status Saat Ini:</span>
                    <span className="font-bold text-slate-300">{passToDelete.status}</span>
                  </div>
                </div>
                <p className="text-[10px] text-slate-400 italic">
                  * Catatan: Kode yang sudah pernah ditebus (USED) tidak dapat dihapus untuk melindungi integritas transaksi finansial.
                </p>
              </div>

              <div className="flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  disabled={isDeletingPass}
                  onClick={onCloseDeletePass}
                  className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold transition-all disabled:opacity-50"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={isDeletingPass}
                  onClick={() => onDeletePass(passToDelete)}
                  className="px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold transition-all flex items-center gap-1.5 shadow-lg shadow-rose-600/25 disabled:opacity-50"
                >
                  {isDeletingPass ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Menghapus...</span>
                    </>
                  ) : (
                    <>
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Hapus Permanen</span>
                    </>
                  )}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* MODAL 13: KONFIRMASI BATALKAN KODE PASS */}
      <AnimatePresence>
        {passToRevoke && (
          <div className="fixed inset-0 z-[55] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-7 shadow-2xl relative"
            >
              <button
                onClick={onCloseRevokePass}
                className="absolute top-5 right-5 text-slate-400 hover:text-white p-1 rounded-xl hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>

              <div className="flex items-center gap-3 mb-4">
                <div className="w-12 h-12 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400">
                  <Ban className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-base font-black text-white">Batalkan Kode PASS?</h3>
                  <span className="font-mono text-xs font-bold text-amber-400">{passToRevoke.code}</span>
                </div>
              </div>

              <div className="space-y-4 mb-5">
                <p className="text-xs text-slate-300">
                  Kode <strong className="font-mono text-amber-400">{passToRevoke.code}</strong> akan dinonaktifkan sehingga tidak dapat ditebus oleh pelanggan di booth manapun.
                </p>

                <div>
                  <label className="block text-[11px] font-bold text-slate-400 mb-1.5 uppercase tracking-wider">
                    Alasan Pembatalan (Opsional):
                  </label>
                  <input
                    type="text"
                    value={revokeReason}
                    onChange={(e) => setRevokeReason(e.target.value)}
                    placeholder="Contoh: Pelanggan batal bayar tunai / salah input nominal"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-800/80 border border-slate-700 text-white placeholder-slate-500 text-xs focus:outline-none focus:border-amber-500"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  disabled={isRevokingPass}
                  onClick={onCloseRevokePass}
                  className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold transition-all disabled:opacity-50"
                >
                  Kembali
                </button>
                <button
                  type="button"
                  disabled={isRevokingPass}
                  onClick={() => onRevokePass(passToRevoke, revokeReason)}
                  className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black transition-all flex items-center gap-1.5 shadow-lg shadow-amber-500/20 disabled:opacity-50"
                >
                  {isRevokingPass ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Membatalkan...</span>
                    </>
                  ) : (
                    <>
                      <Ban className="w-3.5 h-3.5" />
                      <span>Ya, Batalkan Kode</span>
                    </>
                  )}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* MODAL 14: PERPANJANG MASA BERLAKU KODE PASS */}
      <AnimatePresence>
        {passToExtend && (
          <div className="fixed inset-0 z-[55] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-7 shadow-2xl relative"
            >
              <button
                onClick={onCloseExtendPass}
                className="absolute top-5 right-5 text-slate-400 hover:text-white p-1 rounded-xl hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>

              <div className="flex items-center gap-3 mb-4">
                <div className="w-12 h-12 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
                  <Clock className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-base font-black text-white">Perpanjang Masa Berlaku</h3>
                  <span className="font-mono text-xs font-bold text-emerald-400">{passToExtend.code}</span>
                </div>
              </div>

              <div className="space-y-4 mb-5">
                <div className="p-3 rounded-xl bg-slate-800/40 border border-slate-700/60 text-xs space-y-1">
                  <div className="flex justify-between">
                    <span className="text-slate-400">Batas Waktu Saat Ini:</span>
                    <span className="font-mono text-white">
                      {new Date(passToExtend.expiresAt).toLocaleString('id-ID')}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Status:</span>
                    <span className="font-semibold text-emerald-400">{passToExtend.status}</span>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-400 mb-2 uppercase tracking-wider">
                    Pilih Durasi Tambahan:
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { hours: 12, label: '+12 Jam (Setengah Hari)' },
                      { hours: 24, label: '+24 Jam (1 Hari)' },
                      { hours: 48, label: '+48 Jam (2 Hari)' },
                      { hours: 168, label: '+7 Hari (1 Minggu)' },
                    ].map((opt) => (
                      <button
                        key={opt.hours}
                        type="button"
                        onClick={() => setExtendHours(opt.hours)}
                        className={`p-3 rounded-xl border text-left transition-all ${
                          extendHours === opt.hours
                            ? 'bg-emerald-500/15 border-emerald-500 text-emerald-300 font-bold'
                            : 'bg-slate-800/40 border-slate-700 text-slate-300 hover:bg-slate-800'
                        }`}
                      >
                        <div className="text-xs">{opt.label}</div>
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  disabled={isExtendingPass}
                  onClick={onCloseExtendPass}
                  className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold transition-all disabled:opacity-50"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={isExtendingPass}
                  onClick={() => onExtendPass(passToExtend, extendHours)}
                  className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-all flex items-center gap-1.5 shadow-lg shadow-emerald-600/25 disabled:opacity-50"
                >
                  {isExtendingPass ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Menyimpan...</span>
                    </>
                  ) : (
                    <>
                      <Clock className="w-3.5 h-3.5" />
                      <span>Perpanjang Sekarang</span>
                    </>
                  )}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
};
