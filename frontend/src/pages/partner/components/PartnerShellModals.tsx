// frontend/src/pages/partner/components/PartnerShellModals.tsx
// Shell-level overlays and modals for PartnerPortal: Offline banner, PWA install guide, Change Password modal

import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { WifiOff, Smartphone, X, Share, KeyRound, Loader2, Check, CheckCircle2, AlertCircle, Activity } from 'lucide-react';
import { cloudApi } from '../../../services/cloudApi';
import type { ShowNotificationFn } from '../utils/partnerHelpers';

export interface PartnerToastOverlayProps {
  actionSuccessMsg: string | null;
  actionInfoMsg: string | null;
  actionErrorMsg: string | null;
}

export const PartnerToastOverlay: React.FC<PartnerToastOverlayProps> = ({
  actionSuccessMsg,
  actionInfoMsg,
  actionErrorMsg,
}) => (
  <AnimatePresence>
    {actionSuccessMsg && (
      <motion.div
        initial={{ opacity: 0, y: -20 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -20 }}
        className="fixed top-5 left-1/2 -translate-x-1/2 z-[60] max-w-md bg-emerald-600 text-white px-5 py-3 rounded-xl shadow-2xl flex items-center gap-2 text-sm font-semibold border border-emerald-400/40"
      >
        <CheckCircle2 className="w-5 h-5 flex-shrink-0" />
        <span>{actionSuccessMsg}</span>
      </motion.div>
    )}
    {actionInfoMsg && (
      <motion.div
        initial={{ opacity: 0, y: -20 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -20 }}
        className="fixed top-5 left-1/2 -translate-x-1/2 z-[60] max-w-md bg-cyan-950/95 text-cyan-100 px-5 py-3 rounded-xl shadow-2xl flex items-center gap-2 text-sm font-semibold border border-cyan-500/50"
      >
        <Activity className="w-5 h-5 text-cyan-400 flex-shrink-0" />
        <span>{actionInfoMsg}</span>
      </motion.div>
    )}
    {actionErrorMsg && (
      <motion.div
        initial={{ opacity: 0, y: -20 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -20 }}
        className="fixed top-5 left-1/2 -translate-x-1/2 z-[60] max-w-md bg-rose-600 text-white px-5 py-3 rounded-xl shadow-2xl flex items-center gap-2 text-sm font-semibold border border-rose-400/40"
      >
        <AlertCircle className="w-5 h-5 flex-shrink-0" />
        <span>{actionErrorMsg}</span>
      </motion.div>
    )}
  </AnimatePresence>
);

export const PartnerOfflineBanner: React.FC<{ isOnline: boolean }> = ({ isOnline }) => {
  if (isOnline) return null;
  return (
    <div className="bg-amber-500/15 border-b border-amber-500/30 text-amber-200 px-4 py-2 text-xs font-semibold flex items-center justify-center gap-2 z-50">
      <WifiOff className="w-3.5 h-3.5 text-amber-400 flex-shrink-0" />
      <span>Koneksi internet terputus. Menampilkan tampilan offline — data akan diperbarui saat tersambung kembali.</span>
    </div>
  );
};

export interface PartnerPwaGuideModalProps {
  isOpen: boolean;
  isIos: boolean;
  onClose: () => void;
}

export const PartnerPwaGuideModal: React.FC<PartnerPwaGuideModalProps> = ({ isOpen, isIos, onClose }) => {
  if (!isOpen) return null;
  return (
    <div className="fixed inset-0 z-[70] bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl bg-slate-900 border border-slate-800 p-6 shadow-2xl space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center flex-shrink-0">
              <Smartphone className="w-5 h-5 text-emerald-400" />
            </div>
            <div>
              <h3 className="text-base font-black text-white">Pasang Aplikasi Minja Partner</h3>
              <p className="text-xs text-slate-400">Akses instan dari layar utama tanpa buka browser</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition"
            aria-label="Tutup panduan pasang aplikasi"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {isIos ? (
          <ol className="space-y-2.5 text-xs text-slate-300 bg-slate-950/60 border border-slate-800/80 rounded-xl p-4">
            <li className="flex items-start gap-2.5">
              <span className="w-5 h-5 rounded-full bg-emerald-500/20 text-emerald-400 font-bold flex items-center justify-center flex-shrink-0">1</span>
              <span>
                Ketuk ikon <strong className="text-white inline-flex items-center gap-1"><Share className="w-3.5 h-3.5 text-emerald-400" /> Bagikan (Share)</strong> di bilah Safari.
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <span className="w-5 h-5 rounded-full bg-emerald-500/20 text-emerald-400 font-bold flex items-center justify-center flex-shrink-0">2</span>
              <span>Gulir ke bawah lalu pilih <strong className="text-white">Tambah ke Layar Utama (Add to Home Screen)</strong>.</span>
            </li>
            <li className="flex items-start gap-2.5">
              <span className="w-5 h-5 rounded-full bg-emerald-500/20 text-emerald-400 font-bold flex items-center justify-center flex-shrink-0">3</span>
              <span>Ketuk <strong className="text-emerald-400">Tambah</strong> — aplikasi <strong className="text-white">Minja Partner</strong> siap digunakan.</span>
            </li>
          </ol>
        ) : (
          <ol className="space-y-2.5 text-xs text-slate-300 bg-slate-950/60 border border-slate-800/80 rounded-xl p-4">
            <li className="flex items-start gap-2.5">
              <span className="w-5 h-5 rounded-full bg-emerald-500/20 text-emerald-400 font-bold flex items-center justify-center flex-shrink-0">1</span>
              <span>Pastikan portal dibuka melalui browser Chrome, Edge, atau Safari pada URL resmi <strong className="text-emerald-400">rich.minja.my.id</strong>.</span>
            </li>
            <li className="flex items-start gap-2.5">
              <span className="w-5 h-5 rounded-full bg-emerald-500/20 text-emerald-400 font-bold flex items-center justify-center flex-shrink-0">2</span>
              <span>Klik ikon <strong className="text-white">Instal / Pasang</strong> di sisi kanan bilah alamat browser, atau buka menu <strong className="text-white">⋮ → Instal aplikasi / Tambahkan ke layar utama</strong>.</span>
            </li>
            <li className="flex items-start gap-2.5">
              <span className="w-5 h-5 rounded-full bg-emerald-500/20 text-emerald-400 font-bold flex items-center justify-center flex-shrink-0">3</span>
              <span>Konfirmasi pemasangan untuk menyimpan shortcut <strong className="text-white">Minja Partner</strong>.</span>
            </li>
          </ol>
        )}

        <button
          type="button"
          onClick={onClose}
          className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs transition cursor-pointer"
        >
          Mengerti
        </button>
      </div>
    </div>
  );
};

export interface PartnerChangePasswordModalProps {
  isOpen: boolean;
  partnerToken: string | null;
  onClose: () => void;
  showNotification: ShowNotificationFn;
}

export const PartnerChangePasswordModal: React.FC<PartnerChangePasswordModalProps> = ({
  isOpen,
  partnerToken,
  onClose,
  showNotification,
}) => {
  const [currentPasswordInput, setCurrentPasswordInput] = useState('');
  const [newPasswordInput, setNewPasswordInput] = useState('');
  const [confirmPasswordInput, setConfirmPasswordInput] = useState('');
  const [isChangingPassword, setIsChangingPassword] = useState(false);
  const [changePasswordError, setChangePasswordError] = useState<string | null>(null);

  useEffect(() => {
    setChangePasswordError(null);
    setCurrentPasswordInput('');
    setNewPasswordInput('');
    setConfirmPasswordInput('');
  }, [isOpen]);

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!partnerToken) return;
    if (newPasswordInput.length < 6) {
      setChangePasswordError('Kata sandi baru minimal harus 6 karakter.');
      return;
    }
    if (newPasswordInput !== confirmPasswordInput) {
      setChangePasswordError('Konfirmasi kata sandi baru tidak cocok.');
      return;
    }

    setIsChangingPassword(true);
    setChangePasswordError(null);
    try {
      const res = await cloudApi.changePartnerPassword(currentPasswordInput, newPasswordInput, partnerToken);
      if (res.success) {
        showNotification('Kata sandi berhasil diperbarui.');
        setCurrentPasswordInput('');
        setNewPasswordInput('');
        setConfirmPasswordInput('');
        onClose();
      } else {
        setChangePasswordError(res.error?.message || 'Gagal mengubah kata sandi.');
      }
    } catch (err: any) {
      setChangePasswordError(err?.message || 'Koneksi gagal saat mengubah kata sandi.');
    } finally {
      setIsChangingPassword(false);
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-7 shadow-2xl relative"
          >
            <button
              onClick={onClose}
              className="absolute top-5 right-5 text-slate-400 hover:text-white p-1 rounded-xl hover:bg-slate-800"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-3 mb-4">
              <div className="w-12 h-12 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400">
                <KeyRound className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-base font-black text-white">Ganti Kata Sandi Mitra</h3>
                <p className="text-xs text-slate-400">Perbarui kata sandi login akun mitra Anda</p>
              </div>
            </div>

            {changePasswordError && (
              <div className="p-3 mb-4 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-300 text-xs font-semibold">
                {changePasswordError}
              </div>
            )}

            <form onSubmit={handleChangePassword} className="space-y-3.5">
              <div>
                <label className="block text-xs font-bold text-slate-400 mb-1">
                  Kata Sandi Saat Ini
                </label>
                <input
                  type="password"
                  required
                  value={currentPasswordInput}
                  onChange={(e) => setCurrentPasswordInput(e.target.value)}
                  placeholder="Ketik password lama Anda..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-800/80 border border-slate-700 text-white text-xs focus:outline-none focus:border-amber-400 transition"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-400 mb-1">
                  Kata Sandi Baru (Minimal 6 Karakter)
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={newPasswordInput}
                  onChange={(e) => setNewPasswordInput(e.target.value)}
                  placeholder="Ketik password baru..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-800/80 border border-slate-700 text-white text-xs focus:outline-none focus:border-amber-400 transition"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-400 mb-1">
                  Ulangi Kata Sandi Baru
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={confirmPasswordInput}
                  onChange={(e) => setConfirmPasswordInput(e.target.value)}
                  placeholder="Ulangi password baru..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-800/80 border border-slate-700 text-white text-xs focus:outline-none focus:border-amber-400 transition"
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-3">
                <button
                  type="button"
                  disabled={isChangingPassword}
                  onClick={onClose}
                  className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold transition disabled:opacity-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isChangingPassword}
                  className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold transition flex items-center gap-1.5 shadow-lg shadow-amber-500/25 disabled:opacity-50"
                >
                  {isChangingPassword ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Menyimpan...</span>
                    </>
                  ) : (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>Simpan Kata Sandi</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
