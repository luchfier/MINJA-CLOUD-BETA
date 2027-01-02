// frontend/src/pages/partner/components/PartnerKioskModals.tsx
// Modals for Kiosk remote control & configuration: Reset, Bypass, Refill Paper, Lock/Unlock, Edit Booth

import React from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Power, Zap, Loader2, Check, Lock, Unlock } from 'lucide-react';
import type { KioskItem } from '../../../types/api';

export interface PartnerKioskModalsProps {
  resetKioskTarget: KioskItem | null;
  isResettingKiosk: boolean;
  onCloseReset: () => void;
  onConfirmReset: () => void;

  bypassKioskTarget: KioskItem | null;
  isBypassingKiosk: boolean;
  onCloseBypass: () => void;
  onConfirmBypass: () => void;

  paperModalKiosk: KioskItem | null;
  paperInputSheets: string;
  setPaperInputSheets: (val: string) => void;
  isSavingPaper: boolean;
  onClosePaper: () => void;
  onSavePaper: () => void;

  lockKiosk: KioskItem | null;
  lockReason: string;
  setLockReason: (val: string) => void;
  lockForceNow: boolean;
  setLockForceNow: (val: boolean) => void;
  isLocking: boolean;
  onCloseLock: () => void;
  onToggleLock: () => void;

  editingKiosk: KioskItem | null;
  editKioskCode: string;
  setEditKioskCode: (val: string) => void;
  editKioskName: string;
  setEditKioskName: (val: string) => void;
  editKioskLocation: string;
  setEditKioskLocation: (val: string) => void;
  editKioskCapacity: string;
  setEditKioskCapacity: (val: string) => void;
  isUpdatingKiosk: boolean;
  onCloseEditKiosk: () => void;
  onSaveEditKiosk: (e: React.FormEvent) => void;
}

export const PartnerKioskModals: React.FC<PartnerKioskModalsProps> = ({
  resetKioskTarget,
  isResettingKiosk,
  onCloseReset,
  onConfirmReset,
  bypassKioskTarget,
  isBypassingKiosk,
  onCloseBypass,
  onConfirmBypass,
  paperModalKiosk,
  paperInputSheets,
  setPaperInputSheets,
  isSavingPaper,
  onClosePaper,
  onSavePaper,
  lockKiosk,
  lockReason,
  setLockReason,
  lockForceNow,
  setLockForceNow,
  isLocking,
  onCloseLock,
  onToggleLock,
  editingKiosk,
  editKioskCode,
  setEditKioskCode,
  editKioskName,
  setEditKioskName,
  editKioskLocation,
  setEditKioskLocation,
  editKioskCapacity,
  setEditKioskCapacity,
  isUpdatingKiosk,
  onCloseEditKiosk,
  onSaveEditKiosk,
}) => {
  return (
    <>
      {/* MODAL 2: RESET BOOTH CONFIRMATION */}
      <AnimatePresence>
        {resetKioskTarget && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="w-full max-w-md bg-slate-900 border border-amber-500/30 rounded-2xl p-6 shadow-2xl relative"
            >
              <button
                onClick={onCloseReset}
                className="absolute top-4 right-4 text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>

              <div className="w-12 h-12 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400 mb-3">
                <Power className="w-6 h-6" />
              </div>

              <h3 className="text-base font-black text-white">Reset Status Cloud Booth?</h3>
              <p className="text-xs text-slate-300 mt-1.5 leading-relaxed">
                Anda akan membersihkan catatan sesi yang belum selesai di database Cloud untuk booth <strong className="text-white">[{resetKioskTarget.code}] {resetKioskTarget.name}</strong> dan mengembalikan status telemetrinya ke <strong className="text-white">ONLINE standby</strong>.
                <span className="block mt-1 text-slate-400">Catatan: Layar aplikasi booth fisik tetap dikendalikan langsung pada komputer booth.</span>
              </p>

              <div className="flex items-center gap-3 mt-6">
                <button
                  type="button"
                  onClick={onCloseReset}
                  className="flex-1 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold text-xs"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={onConfirmReset}
                  disabled={isResettingKiosk}
                  className="flex-1 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-bold text-xs flex items-center justify-center gap-1.5"
                >
                  {isResettingKiosk ? <Loader2 className="w-4 h-4 animate-spin" /> : <Power className="w-4 h-4" />}
                  <span>Reset Sekarang</span>
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* MODAL 2.5: BYPASS BOOTH CONFIRMATION */}
      <AnimatePresence>
        {bypassKioskTarget && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="w-full max-w-md bg-slate-900 border border-amber-500/40 rounded-2xl p-6 shadow-2xl relative"
            >
              <button
                onClick={onCloseBypass}
                className="absolute top-4 right-4 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>

              <div className="w-12 h-12 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400 mb-3 shadow-lg shadow-amber-500/10">
                <Zap className="w-6 h-6 fill-current" />
              </div>

              <h3 className="text-base font-black text-white flex items-center gap-2">
                <span>Terbitkan Tiket PASS Bypass</span>
                <span className="font-mono text-xs px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 font-bold border border-amber-500/30">
                  {bypassKioskTarget.code}
                </span>
              </h3>
              <p className="text-xs text-slate-300 mt-2 leading-relaxed">
                Aksi ini menerbitkan <strong>Kode PASS Bypass (Gratis Rp 0)</strong> khusus untuk booth <strong className="text-white">[{bypassKioskTarget.code}] {bypassKioskTarget.name}</strong>:
              </p>
              <ul className="text-xs text-slate-400 mt-2 space-y-1.5 list-disc list-inside bg-slate-950/50 p-3 rounded-xl border border-slate-800">
                <li>Masukkan kode <strong className="text-amber-300">PASS-XXXX</strong> yang dihasilkan pada layar pembayaran booth untuk langsung menuju kamera.</li>
                <li>Transaksi ini tercatat <strong className="text-amber-300">Rp 0 (Mode Test / Bypass)</strong> dan tidak masuk hitungan omzet komersial.</li>
              </ul>

              <div className="flex items-center gap-3 mt-6">
                <button
                  type="button"
                  onClick={onCloseBypass}
                  className="flex-1 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold text-xs transition-all cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={onConfirmBypass}
                  disabled={isBypassingKiosk}
                  className="flex-1 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 text-slate-950 font-black text-xs flex items-center justify-center gap-1.5 transition-all shadow-lg shadow-amber-500/20 cursor-pointer disabled:opacity-50"
                >
                  {isBypassingKiosk ? <Loader2 className="w-4 h-4 animate-spin" /> : <Zap className="w-4 h-4 fill-current" />}
                  <span>{isBypassingKiosk ? 'Memproses...' : 'Eksekusi Bypass'}</span>
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* MODAL 3: REFILL PAPER */}
      <AnimatePresence>
        {paperModalKiosk && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="w-full max-w-sm bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-2xl relative"
            >
              <button
                onClick={onClosePaper}
                className="absolute top-4 right-4 text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>

              <h3 className="text-base font-bold text-white mb-1">Isi Ulang Kertas Cetak</h3>
              <p className="text-xs text-slate-400 mb-4">
                Booth: <strong>[{paperModalKiosk.code}] {paperModalKiosk.name}</strong>
              </p>

              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-400 uppercase mb-1">
                    Sisa Lembar Kertas Baru
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={2000}
                    value={paperInputSheets}
                    onChange={(e) => setPaperInputSheets(e.target.value)}
                    className="w-full px-4 py-2.5 rounded-xl bg-slate-800 border border-slate-700 text-white text-sm font-mono focus:outline-none focus:border-emerald-500"
                  />
                  <div className="flex gap-2 mt-2">
                    {['200', '400', '600', '800'].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setPaperInputSheets(preset)}
                        className="flex-1 py-1 rounded-lg bg-slate-800 text-[11px] font-semibold text-slate-300 hover:bg-slate-700"
                      >
                        {preset} lbr
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={onSavePaper}
                  disabled={isSavingPaper}
                  className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center justify-center gap-1.5"
                >
                  {isSavingPaper ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                  <span>Simpan Sisa Kertas</span>
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* MODAL 4: REMOTE LOCK BOOTH */}
      <AnimatePresence>
        {lockKiosk && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="w-full max-w-sm bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-2xl relative"
            >
              <button
                onClick={onCloseLock}
                className="absolute top-4 right-4 text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>

              <h3 className="text-base font-bold text-white mb-1">
                {lockKiosk.isLocked ? 'Buka Kunci Booth' : 'Kunci Booth (Maintenance Mode)'}
              </h3>
              <p className="text-xs text-slate-400 mb-4">
                Booth: <strong>[{lockKiosk.code}] {lockKiosk.name}</strong>
              </p>

              <div className="space-y-4">
                {!lockKiosk.isLocked && (
                  <>
                    <div>
                      <label className="block text-xs font-semibold text-slate-400 uppercase mb-1">
                        Alasan Pemeliharaan (Tampil di Layar Kiosk)
                      </label>
                      <textarea
                        rows={2}
                        value={lockReason}
                        onChange={(e) => setLockReason(e.target.value)}
                        placeholder="Pengisian ulang kertas / pemeliharaan berkala"
                        className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white text-xs focus:outline-none"
                      />
                    </div>
                    <label className="flex items-start gap-2.5 p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/20 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={lockForceNow}
                        onChange={(e) => setLockForceNow(e.target.checked)}
                        className="mt-0.5 rounded border-slate-600 bg-slate-950 text-rose-500 focus:ring-rose-500 cursor-pointer"
                      />
                      <span className="text-[11px] leading-snug text-rose-200">
                        Paksa Kunci Sekarang (interupsi pelanggan aktif jika sedang berfoto)
                      </span>
                    </label>
                  </>
                )}

                <button
                  type="button"
                  onClick={onToggleLock}
                  disabled={isLocking}
                  className={`w-full py-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 ${
                    lockKiosk.isLocked
                      ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                      : 'bg-rose-600 hover:bg-rose-500 text-white'
                  }`}
                >
                  {isLocking ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : lockKiosk.isLocked ? (
                    <Unlock className="w-4 h-4" />
                  ) : (
                    <Lock className="w-4 h-4" />
                  )}
                  <span>{lockKiosk.isLocked ? 'Buka Kunci Sekarang' : 'Kunci Booth Sekarang'}</span>
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* MODAL 5: EDIT BOOTH INFO */}
      <AnimatePresence>
        {editingKiosk && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-2xl relative"
            >
              <button
                onClick={onCloseEditKiosk}
                className="absolute top-4 right-4 text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>

              <h3 className="text-base font-bold text-white mb-4">Edit Rincian Booth</h3>

              <form onSubmit={onSaveEditKiosk} className="space-y-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-400 uppercase mb-1">
                    Kode Booth (Contoh: MJA-01)
                  </label>
                  <input
                    type="text"
                    required
                    value={editKioskCode}
                    onChange={(e) => setEditKioskCode(e.target.value.toUpperCase())}
                    className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white text-xs font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-400 uppercase mb-1">
                    Nama Booth
                  </label>
                  <input
                    type="text"
                    required
                    value={editKioskName}
                    onChange={(e) => setEditKioskName(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white text-xs"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-400 uppercase mb-1">
                    Lokasi Booth
                  </label>
                  <input
                    type="text"
                    value={editKioskLocation}
                    onChange={(e) => setEditKioskLocation(e.target.value)}
                    placeholder="Lantai 1 Atrium Mall"
                    className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white text-xs"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-400 uppercase mb-1">
                    Kapasitas Roll Kertas
                  </label>
                  <input
                    type="number"
                    min={50}
                    max={2000}
                    value={editKioskCapacity}
                    onChange={(e) => setEditKioskCapacity(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white text-xs"
                  />
                </div>

                <div className="pt-2">
                  <button
                    type="submit"
                    disabled={isUpdatingKiosk}
                    className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center justify-center gap-1.5"
                  >
                    {isUpdatingKiosk ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                    <span>Simpan Perubahan</span>
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
};
