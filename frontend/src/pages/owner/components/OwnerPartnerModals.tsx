// frontend/src/pages/owner/components/OwnerPartnerModals.tsx
// Partner & Cashier management modals: Reset Cashier PIN, Edit Partner Password,
// Partner Settings, and Delete Partner.

import React, { useState, useEffect } from 'react';
import {
  Key,
  AlertTriangle,
  KeyRound,
  Settings,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { cloudApi } from '../../../services/cloudApi';
import type { PartnerItem } from '../../../types/api';
import type { ShowFeedbackFn } from '../utils/ownerHelpers';

// =========================================================
// MODAL RESET PIN KASIR
// =========================================================
export interface ResetCashierPinModalProps {
  token: string;
  target: { id: string; name: string } | null;
  onClose: () => void;
  showFeedback: ShowFeedbackFn;
  onSuccess: () => void;
}

export const ResetCashierPinModal: React.FC<ResetCashierPinModalProps> = ({
  token,
  target,
  onClose,
  showFeedback,
  onSuccess,
}) => {
  const [newCashierPin, setNewCashierPin] = useState('');
  const [isResettingPin, setIsResettingPin] = useState(false);

  useEffect(() => {
    setNewCashierPin('');
  }, [target]);

  if (!target) return null;

  const handleConfirmResetPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !target) return;
    if (newCashierPin.length < 4) {
      showFeedback('error', 'PIN minimal 4 digit angka');
      return;
    }
    setIsResettingPin(true);
    try {
      const res = await cloudApi.resetOperatorPin(target.id, newCashierPin, token);
      if (res.success) {
        showFeedback('success', `PIN Kasir [${target.name}] berhasil diperbarui!`);
        setNewCashierPin('');
        onClose();
        onSuccess();
      } else {
        showFeedback('error', res.error?.message || 'Gagal mereset PIN');
      }
    } catch {
      showFeedback('error', 'Gagal mereset PIN kasir');
    } finally {
      setIsResettingPin(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl space-y-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-amber-500/20 text-amber-400 flex items-center justify-center font-bold">
            <Key className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-black text-white">Reset PIN Kasir</h3>
            <p className="text-xs text-slate-400">{target.name}</p>
          </div>
        </div>

        <form onSubmit={handleConfirmResetPin} className="space-y-3.5">
          <div>
            <label className="text-xs font-semibold text-slate-300 block mb-1">PIN Baru (4–12 Karakter):</label>
            <input
              type="password"
              inputMode="numeric"
              minLength={4}
              maxLength={12}
              required
              value={newCashierPin}
              onChange={(e) => setNewCashierPin(e.target.value)}
              placeholder="Masukkan 4-12 karakter PIN"
              className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-center text-base font-mono tracking-widest text-white focus:outline-none focus:border-amber-500"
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
              disabled={isResettingPin || newCashierPin.length < 4}
              className="flex-1 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-xs font-black shadow-lg shadow-amber-600/30 cursor-pointer"
            >
              {isResettingPin ? 'Menyimpan...' : 'Simpan PIN Baru'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

// =========================================================
// MODAL UBAH PASSWORD MITRA
// =========================================================
export interface EditPartnerPasswordModalProps {
  token: string;
  target: PartnerItem | null;
  onClose: () => void;
  showFeedback: ShowFeedbackFn;
  onSuccess: () => void;
}

export const EditPartnerPasswordModal: React.FC<EditPartnerPasswordModalProps> = ({
  token,
  target,
  onClose,
  showFeedback,
  onSuccess,
}) => {
  const [newPartnerPasswordInput, setNewPartnerPasswordInput] = useState('');
  const [isUpdatingPartnerPassword, setIsUpdatingPartnerPassword] = useState(false);

  useEffect(() => {
    setNewPartnerPasswordInput('');
  }, [target]);

  if (!target) return null;

  const handleUpdatePartnerPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !target) return;
    if (newPartnerPasswordInput.length < 4) {
      showFeedback('error', 'Password minimal 4 karakter');
      return;
    }
    setIsUpdatingPartnerPassword(true);
    try {
      const res = await cloudApi.updateAdminPartner(token, target.id, {
        password: newPartnerPasswordInput,
      });
      if (res.success) {
        showFeedback('success', `Password mitra [${target.name}] berhasil diubah!`);
        setNewPartnerPasswordInput('');
        onClose();
        onSuccess();
      } else {
        showFeedback('error', res.error?.message || 'Gagal mengubah password');
      }
    } catch {
      showFeedback('error', 'Gagal menghubungi server');
    } finally {
      setIsUpdatingPartnerPassword(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl space-y-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-amber-500/20 text-amber-400 flex items-center justify-center font-bold">
            <KeyRound className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-black text-white">Ubah Password Mitra</h3>
            <p className="text-xs text-slate-400">{target.name}</p>
          </div>
        </div>

        <form onSubmit={handleUpdatePartnerPasswordSubmit} className="space-y-3">
          <div>
            <label className="text-xs font-semibold text-slate-300 block mb-1">Email Mitra:</label>
            <input
              type="text"
              disabled
              value={target.email}
              className="w-full bg-slate-950/60 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-400 font-mono"
            />
          </div>

          <div>
            <label className="text-xs font-semibold text-slate-300 block mb-1">Password Baru:</label>
            <input
              type="text"
              required
              value={newPartnerPasswordInput}
              onChange={(e) => setNewPartnerPasswordInput(e.target.value)}
              placeholder="Masukkan password baru mitra"
              className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500 font-mono"
            />
          </div>

          <div className="flex items-center gap-2 pt-2">
            <button
              type="button"
              onClick={() => {
                setNewPartnerPasswordInput('');
                onClose();
              }}
              className="flex-1 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-300 cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={isUpdatingPartnerPassword || !newPartnerPasswordInput}
              className="flex-1 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-xs font-black shadow-lg shadow-amber-600/30 cursor-pointer"
            >
              {isUpdatingPartnerPassword ? 'Menyimpan...' : 'Simpan Password'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

// =========================================================
// MODAL SETTING / EDIT PROFIL & DATA MITRA
// =========================================================
export interface PartnerSettingsModalProps {
  token: string;
  target: PartnerItem | null;
  onClose: () => void;
  showFeedback: ShowFeedbackFn;
  onSaved: (partnerId: string) => void;
}

export const PartnerSettingsModal: React.FC<PartnerSettingsModalProps> = ({
  token,
  target,
  onClose,
  showFeedback,
  onSaved,
}) => {
  const [editPartnerName, setEditPartnerName] = useState('');
  const [editPartnerEmail, setEditPartnerEmail] = useState('');
  const [editPartnerPhone, setEditPartnerPhone] = useState('');
  const [editPartnerSharePct, setEditPartnerSharePct] = useState(70);
  const [editPartnerHeader, setEditPartnerHeader] = useState('');
  const [editPartnerFooter, setEditPartnerFooter] = useState('');
  const [editPartnerIsActive, setEditPartnerIsActive] = useState(true);
  const [isSavingPartnerSettings, setIsSavingPartnerSettings] = useState(false);

  useEffect(() => {
    if (target) {
      setEditPartnerName(target.name || '');
      setEditPartnerEmail(target.email || '');
      setEditPartnerPhone(target.phone || '');
      setEditPartnerSharePct(target.revenueSharePct ?? 70);
      setEditPartnerHeader(target.receiptHeader || '');
      setEditPartnerFooter(target.receiptFooter || '');
      setEditPartnerIsActive(target.isActive !== false);
    }
  }, [target]);

  if (!target) return null;

  const handleSavePartnerSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !target) return;
    if (!editPartnerName.trim()) {
      showFeedback('error', 'Nama mitra tidak boleh kosong');
      return;
    }
    if (!editPartnerEmail.trim()) {
      showFeedback('error', 'Email mitra tidak boleh kosong');
      return;
    }
    setIsSavingPartnerSettings(true);
    try {
      const res = await cloudApi.updateAdminPartner(token, target.id, {
        name: editPartnerName.trim(),
        email: editPartnerEmail.trim(),
        phone: editPartnerPhone.trim() || null,
        revenueSharePct: editPartnerSharePct,
        receiptHeader: editPartnerHeader.trim() || null,
        receiptFooter: editPartnerFooter.trim() || null,
        isActive: editPartnerIsActive,
      });
      if (res.success) {
        const updatedId = target.id;
        showFeedback('success', `Pengaturan mitra [${editPartnerName}] berhasil disimpan!`);
        onClose();
        onSaved(updatedId);
      } else {
        showFeedback('error', res.error?.message || 'Gagal menyimpan pengaturan mitra');
      }
    } catch {
      showFeedback('error', 'Gagal menghubungi server');
    } finally {
      setIsSavingPartnerSettings(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-indigo-500/20 text-indigo-400 flex items-center justify-center font-bold">
            <Settings className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-black text-white">Setting Profil & Data Mitra</h3>
            <p className="text-xs text-slate-400">{target.name}</p>
          </div>
        </div>

        <form onSubmit={handleSavePartnerSettings} className="space-y-3">
          <div>
            <label className="text-xs font-semibold text-slate-300 block mb-1">Nama Mitra / PT / Brand:</label>
            <input
              type="text"
              required
              value={editPartnerName}
              onChange={(e) => setEditPartnerName(e.target.value)}
              placeholder="PT Berkah Jaya / Mitra Mall A"
              className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div>
              <label className="text-xs font-semibold text-slate-300 block mb-1">Email Login Mitra:</label>
              <input
                type="email"
                required
                value={editPartnerEmail}
                onChange={(e) => setEditPartnerEmail(e.target.value)}
                placeholder="mitra@gmail.com"
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-300 block mb-1">No. WhatsApp / Kontak:</label>
              <input
                type="text"
                value={editPartnerPhone}
                onChange={(e) => setEditPartnerPhone(e.target.value)}
                placeholder="08123456789"
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div>
              <label className="text-xs font-semibold text-slate-300 block mb-1">Bagi Hasil Mitra (%):</label>
              <input
                type="number"
                min={0}
                max={100}
                required
                value={editPartnerSharePct}
                onChange={(e) => setEditPartnerSharePct(Number(e.target.value))}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500 font-mono"
              />
              <span className="text-[10px] text-slate-500 mt-0.5 block">Royalty Minja: {100 - editPartnerSharePct}%</span>
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-300 block mb-1">Status Kemitraan:</label>
              <select
                value={editPartnerIsActive ? 'active' : 'suspended'}
                onChange={(e) => setEditPartnerIsActive(e.target.value === 'active')}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500 font-bold"
              >
                <option value="active">🟢 Aktif (Normal)</option>
                <option value="suspended">🔴 Nonaktif (Suspended)</option>
              </select>
              <span className="text-[10px] text-slate-500 mt-0.5 block">
                {editPartnerIsActive ? 'Mitra & booth beroperasi normal' : 'Akses login & booth dibekukan'}
              </span>
            </div>
          </div>

          <div className="space-y-2 pt-1 border-t border-slate-800">
            <span className="text-[11px] font-bold text-slate-300 block">Kustomisasi Struk Cetak Termal:</span>
            <div>
              <label className="text-[10px] text-slate-400 block mb-1">Header Struk (Nama Usaha di Struk):</label>
              <input
                type="text"
                value={editPartnerHeader}
                onChange={(e) => setEditPartnerHeader(e.target.value)}
                placeholder="MINJA PHOTOBOOTH - MALL A"
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-1.5 text-xs text-white focus:outline-none focus:border-indigo-500"
              />
            </div>
            <div>
              <label className="text-[10px] text-slate-400 block mb-1">Footer Struk (Pesan Penutup):</label>
              <input
                type="text"
                value={editPartnerFooter}
                onChange={(e) => setEditPartnerFooter(e.target.value)}
                placeholder="Terima kasih atas kunjungan Anda!"
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-1.5 text-xs text-white focus:outline-none focus:border-indigo-500"
              />
            </div>
          </div>

          <div className="flex items-center gap-2 pt-3 border-t border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-300 cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={isSavingPartnerSettings}
              className="flex-1 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-black shadow-lg shadow-indigo-600/30 cursor-pointer flex items-center justify-center gap-1.5"
            >
              {isSavingPartnerSettings ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>Menyimpan...</span>
                </>
              ) : (
                <span>Simpan Pengaturan</span>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

// =========================================================
// MODAL KONFIRMASI HAPUS MITRA (PUTUS KEMITRAAN)
// =========================================================
export interface DeletePartnerModalProps {
  token: string;
  target: PartnerItem | null;
  onClose: () => void;
  showFeedback: ShowFeedbackFn;
  onDeleted: (deletedPartnerId: string) => void;
}

export const DeletePartnerModal: React.FC<DeletePartnerModalProps> = ({
  token,
  target,
  onClose,
  showFeedback,
  onDeleted,
}) => {
  const [isDeletingPartner, setIsDeletingPartner] = useState(false);

  if (!target) return null;

  const handleDeletePartnerConfirm = async () => {
    if (!token || !target) return;
    setIsDeletingPartner(true);
    try {
      const res = await cloudApi.deleteAdminPartner(token, target.id);
      if (res.success) {
        showFeedback(
          'success',
          `Kemitraan mitra [${target.name}] berhasil dihapus & seluruh booth otomatis dikembalikan ke Minja Pusat!`
        );
        const deletedId = target.id;
        onClose();
        onDeleted(deletedId);
      } else {
        showFeedback('error', res.error?.message || 'Gagal menghapus mitra');
      }
    } catch {
      showFeedback('error', 'Gagal menghubungi server');
    } finally {
      setIsDeletingPartner(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-slate-900 border border-rose-500/40 rounded-3xl p-6 shadow-2xl space-y-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-rose-500/20 text-rose-400 flex items-center justify-center font-bold">
            <Trash2 className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-black text-white">Hapus Kemitraan Mitra?</h3>
            <p className="text-xs text-rose-300 font-mono">{target.name}</p>
          </div>
        </div>

        <div className="p-3.5 rounded-2xl bg-rose-950/30 border border-rose-500/30 space-y-2 text-xs text-rose-200">
          <p className="font-bold flex items-center gap-1.5 text-rose-300">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>Peringatan Pemutusan Kemitraan Permanen</span>
          </p>
          <p>
            Tindakan ini akan <strong>menghapus akun mitra [{target.name}] dan mencabut seluruh akses login operator/kasirnya</strong>.
          </p>
          <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800 text-[11px] text-slate-300 space-y-1">
            <span className="font-bold text-amber-300 block">🛡️ Keamanan Aset Hardware Booth:</span>
            <p>
              Seluruh unit booth yang sebelumnya terdaftar pada mitra ini <strong>tidak akan terhapus</strong>, melainkan <strong>otomatis dikembalikan ke kendali langsung Minja Pusat</strong>.
            </p>
          </div>
          <p className="text-[11px] text-slate-400">
            Riwayat transaksi finansial masa lalu tetap diarsipkan secara aman untuk audit dan pelaporan.
          </p>
        </div>

        <div className="flex items-center gap-2 pt-2">
          <button
            type="button"
            disabled={isDeletingPartner}
            onClick={onClose}
            className="flex-1 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-300 cursor-pointer"
          >
            Batal
          </button>
          <button
            type="button"
            disabled={isDeletingPartner}
            onClick={handleDeletePartnerConfirm}
            className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-black shadow-lg shadow-rose-600/30 cursor-pointer flex items-center justify-center gap-1.5"
          >
            {isDeletingPartner ? (
              <>
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                <span>Menghapus...</span>
              </>
            ) : (
              <>
                <Trash2 className="w-3.5 h-3.5" />
                <span>Ya, Putus & Hapus</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
