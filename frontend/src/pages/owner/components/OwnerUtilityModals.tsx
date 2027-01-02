// frontend/src/pages/owner/components/OwnerUtilityModals.tsx
// Utility modals for OwnerPortal: Change Super Admin Password, Resend Soft File Email, Transaction Detail.

import React, { useState, useEffect } from 'react';
import { KeyRound, Mail } from 'lucide-react';
import { cloudApi } from '../../../services/cloudApi';
import type { CategorizedTransactionItem } from '../../../types/api';
import type { ShowFeedbackFn } from '../utils/ownerHelpers';

// =========================================================
// MODAL UBAH PASSWORD SUPER ADMIN
// =========================================================
export interface ChangePasswordModalProps {
  token: string;
  isOpen: boolean;
  onClose: () => void;
  showFeedback: ShowFeedbackFn;
}

export const ChangePasswordModal: React.FC<ChangePasswordModalProps> = ({
  token,
  isOpen,
  onClose,
  showFeedback,
}) => {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPasswordInput, setNewPasswordInput] = useState('');
  const [confirmPasswordInput, setConfirmPasswordInput] = useState('');
  const [changePasswordError, setChangePasswordError] = useState('');
  const [isChangingPassword, setIsChangingPassword] = useState(false);

  useEffect(() => {
    if (!isOpen) {
      setCurrentPassword('');
      setNewPasswordInput('');
      setConfirmPasswordInput('');
      setChangePasswordError('');
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    if (newPasswordInput.length < 6) {
      setChangePasswordError('Password baru minimal harus 6 karakter.');
      return;
    }
    if (newPasswordInput !== confirmPasswordInput) {
      setChangePasswordError('Konfirmasi password baru tidak cocok.');
      return;
    }
    setIsChangingPassword(true);
    setChangePasswordError('');
    try {
      const res = await cloudApi.changePassword(token, currentPassword, newPasswordInput);
      if (res.success) {
        showFeedback('success', 'Password Super Admin berhasil diubah!');
        setCurrentPassword('');
        setNewPasswordInput('');
        setConfirmPasswordInput('');
        onClose();
      } else {
        setChangePasswordError(res.error?.message || 'Gagal mengubah password');
      }
    } catch {
      setChangePasswordError('Gagal menghubungi server');
    } finally {
      setIsChangingPassword(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl space-y-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-indigo-500/20 text-indigo-400 flex items-center justify-center font-bold">
            <KeyRound className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-black text-white">Ubah Password Super Admin</h3>
            <p className="text-xs text-slate-400">Proteksi kredensial akun root / executive</p>
          </div>
        </div>

        <form onSubmit={handleChangePassword} className="space-y-3">
          <div>
            <label className="text-xs font-semibold text-slate-300 block mb-1">Password Lama:</label>
            <input
              type="password"
              required
              placeholder="Masukkan password saat ini..."
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2 text-xs font-mono text-white placeholder-slate-600 focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div>
            <label className="text-xs font-semibold text-slate-300 block mb-1">Password Baru:</label>
            <input
              type="password"
              minLength={6}
              required
              placeholder="Minimal 6 karakter..."
              value={newPasswordInput}
              onChange={(e) => setNewPasswordInput(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2 text-xs font-mono text-white placeholder-slate-600 focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div>
            <label className="text-xs font-semibold text-slate-300 block mb-1">Ulangi Password Baru:</label>
            <input
              type="password"
              minLength={6}
              required
              placeholder="Konfirmasi password baru..."
              value={confirmPasswordInput}
              onChange={(e) => setConfirmPasswordInput(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2 text-xs font-mono text-white placeholder-slate-600 focus:outline-none focus:border-indigo-500"
            />
            {changePasswordError && <p className="text-rose-400 text-xs mt-1">{changePasswordError}</p>}
          </div>

          <div className="flex items-center gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-300 cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={isChangingPassword || !currentPassword || !newPasswordInput || !confirmPasswordInput}
              className="flex-1 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-black shadow-lg shadow-indigo-600/30 cursor-pointer"
            >
              {isChangingPassword ? 'Menyimpan...' : 'Simpan Password'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

// =========================================================
// MODAL RESEND EMAIL SOFT FILE
// =========================================================
export interface ResendEmailModalProps {
  token: string;
  session: { id: string; code: string; email?: string } | null;
  onClose: () => void;
  showFeedback: ShowFeedbackFn;
}

export const ResendEmailModal: React.FC<ResendEmailModalProps> = ({
  token,
  session,
  onClose,
  showFeedback,
}) => {
  const [targetEmail, setTargetEmail] = useState('');
  const [isResendingEmail, setIsResendingEmail] = useState(false);

  useEffect(() => {
    setTargetEmail(session?.email || '');
  }, [session]);

  if (!session) return null;

  const handleResendEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !session) return;
    setIsResendingEmail(true);
    try {
      const res = await cloudApi.ownerResendEmail(session.id, targetEmail, token);
      if (res.success) {
        showFeedback('success', `Soft file berhasil dikirim ke ${targetEmail}`);
        setTargetEmail('');
        onClose();
      } else {
        showFeedback('error', res.error?.message || 'Gagal mengirim email');
      }
    } catch {
      showFeedback('error', 'Gagal mengirim email');
    } finally {
      setIsResendingEmail(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl space-y-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-indigo-500/20 text-indigo-400 flex items-center justify-center font-bold">
            <Mail className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-black text-white">Kirim Ulang Soft File</h3>
            <p className="text-xs text-slate-400">Sesi #{session.code}</p>
          </div>
        </div>

        <form onSubmit={handleResendEmailSubmit} className="space-y-3">
          <div>
            <label className="text-xs font-semibold text-slate-300 block mb-1">Email Tujuan:</label>
            <input
              type="email"
              required
              value={targetEmail}
              onChange={(e) => setTargetEmail(e.target.value)}
              placeholder="pelanggan@gmail.com"
              className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-xs text-white focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div className="flex items-center gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-300 cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={isResendingEmail || !targetEmail}
              className="flex-1 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-black shadow-lg shadow-indigo-600/30 cursor-pointer"
            >
              {isResendingEmail ? 'Mengirim...' : 'Kirim Sekarang'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

// =========================================================
// MODAL DETAIL TRANSAKSI
// =========================================================
export interface TransactionDetailModalProps {
  transaction: CategorizedTransactionItem | null;
  onClose: () => void;
}

export const TransactionDetailModal: React.FC<TransactionDetailModalProps> = ({
  transaction,
  onClose,
}) => {
  if (!transaction) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl space-y-4 max-h-[85vh] overflow-y-auto">
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <span className="text-xs font-mono font-bold text-amber-300">#{transaction.orderId}</span>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-white text-xs p-1 cursor-pointer"
          >
            ✕
          </button>
        </div>

        <div className="space-y-2 text-xs">
          <div className="flex justify-between text-slate-400">
            <span>Mitra:</span>
            <span className="font-bold text-white">{transaction.partnerName || 'Minja Pusat'}</span>
          </div>
          <div className="flex justify-between text-slate-400">
            <span>Booth:</span>
            <span className="font-bold text-white">
              {transaction.kioskName ? `[${transaction.kioskCode}] ${transaction.kioskName}` : 'Lokal'}
            </span>
          </div>
          <div className="flex justify-between text-slate-400">
            <span>Kode Sesi:</span>
            <span className="font-mono text-white">#{transaction.sessionCode}</span>
          </div>
          <div className="flex justify-between text-slate-400">
            <span>Paket:</span>
            <span className="font-medium text-white">{transaction.packageName}</span>
          </div>
          <div className="flex justify-between text-slate-400">
            <span>Petugas Kasir:</span>
            <span className="text-white">{transaction.cashierName || 'Self-Service'}</span>
          </div>
          <div className="flex justify-between text-slate-400">
            <span>Metode:</span>
            <span className="text-white font-mono uppercase">{transaction.paymentType}</span>
          </div>
          <div className="flex justify-between text-slate-400 pt-2 border-t border-slate-800 font-bold text-sm">
            <span>Total Bayar:</span>
            <span className="font-mono text-emerald-400">
              Rp {transaction.grossAmount.toLocaleString('id-ID')}
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="w-full py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200 cursor-pointer"
        >
          Tutup Rincian
        </button>
      </div>
    </div>
  );
};
