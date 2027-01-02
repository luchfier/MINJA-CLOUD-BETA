// frontend/src/pages/owner/components/OwnerKioskModals.tsx
// Kiosk operational modals: Edit Booth, Lock Booth (with forceNow), and Delete Booth.

import React, { useState, useEffect } from 'react';
import {
  Lock,
  AlertTriangle,
  Edit3,
  Trash2,
  RefreshCw,
} from 'lucide-react';
import { cloudApi } from '../../../services/cloudApi';
import type { KioskItem, PartnerItem } from '../../../types/api';
import type { ShowFeedbackFn } from '../utils/ownerHelpers';

// =========================================================
// MODAL EDIT BOOTH & RE-ASSIGN MITRA
// =========================================================
export interface EditKioskModalProps {
  token: string;
  target: KioskItem | null;
  partners: PartnerItem[];
  onClose: () => void;
  showFeedback: ShowFeedbackFn;
  onSaved: () => void;
}

export const EditKioskModal: React.FC<EditKioskModalProps> = ({
  token,
  target,
  partners,
  onClose,
  showFeedback,
  onSaved,
}) => {
  const [editKioskName, setEditKioskName] = useState('');
  const [editKioskLocation, setEditKioskLocation] = useState('');
  const [editKioskCapacity, setEditKioskCapacity] = useState(400);
  const [editKioskPartnerId, setEditKioskPartnerId] = useState('');
  const [isUpdatingKiosk, setIsUpdatingKiosk] = useState(false);

  useEffect(() => {
    if (target) {
      setEditKioskName(target.name);
      setEditKioskLocation(target.location);
      setEditKioskCapacity(target.paperRollCapacity || 400);
      setEditKioskPartnerId(target.partnerId || '');
    }
  }, [target]);

  if (!target) return null;

  const handleSaveEditKiosk = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !target) return;
    setIsUpdatingKiosk(true);
    try {
      const res = await cloudApi.updateOwnerKiosk(token, target.id, {
        name: editKioskName.trim(),
        location: editKioskLocation.trim(),
        paperRollCapacity: editKioskCapacity,
        partnerId: editKioskPartnerId || null,
      });
      if (res.success) {
        showFeedback('success', `Booth [${target.code}] berhasil diperbarui.`);
        onClose();
        onSaved();
      } else {
        showFeedback('error', res.error?.message || 'Gagal memperbarui booth');
      }
    } catch {
      showFeedback('error', 'Gagal menghubungi server');
    } finally {
      setIsUpdatingKiosk(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl space-y-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-indigo-500/20 text-indigo-400 flex items-center justify-center font-bold">
            <Edit3 className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-black text-white">Edit Booth [{target.code}]</h3>
            <p className="text-xs text-slate-400">Perbarui nama, lokasi, kapasitas roll, atau mitra pemilik</p>
          </div>
        </div>

        <form onSubmit={handleSaveEditKiosk} className="space-y-3">
          <div>
            <label className="text-xs font-semibold text-slate-300 block mb-1">Nama Booth:</label>
            <input
              type="text"
              required
              minLength={2}
              value={editKioskName}
              onChange={(e) => setEditKioskName(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
            />
          </div>
          <div>
            <label className="text-xs font-semibold text-slate-300 block mb-1">Lokasi / Venue:</label>
            <input
              type="text"
              required
              minLength={2}
              value={editKioskLocation}
              onChange={(e) => setEditKioskLocation(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-xs font-semibold text-slate-300 block mb-1">Kapasitas Roll:</label>
              <input
                type="number"
                min={50}
                max={2000}
                required
                value={editKioskCapacity}
                onChange={(e) => setEditKioskCapacity(Number(e.target.value))}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-indigo-500"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-300 block mb-1">Mitra Pemilik:</label>
              <select
                value={editKioskPartnerId}
                onChange={(e) => setEditKioskPartnerId(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
              >
                <option value="">-- Pusat Minja (Direct) --</option>
                {partners.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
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
              disabled={isUpdatingKiosk}
              className="flex-1 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-black shadow-lg shadow-indigo-600/30 cursor-pointer"
            >
              {isUpdatingKiosk ? 'Menyimpan...' : 'Simpan Perubahan'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

// =========================================================
// MODAL KUNCI BOOTH (WITH forceNow SUPPORT)
// =========================================================
export interface LockKioskModalProps {
  token: string;
  isOpen: boolean;
  target: KioskItem | null;
  onClose: () => void;
  showFeedback: ShowFeedbackFn;
  onLocked: () => void;
}

export const LockKioskModal: React.FC<LockKioskModalProps> = ({
  token,
  isOpen,
  target,
  onClose,
  showFeedback,
  onLocked,
}) => {
  const [lockReasonInput, setLockReasonInput] = useState('Pengisian ulang kertas / pemeliharaan');
  const [lockForceNow, setLockForceNow] = useState(false);
  const [isSubmittingLock, setIsSubmittingLock] = useState(false);

  useEffect(() => {
    setLockForceNow(false);
  }, [isOpen, target]);

  if (!isOpen || !target) return null;

  const handleConfirmLockKiosk = async () => {
    if (!token || !target) return;
    setIsSubmittingLock(true);
    try {
      const res = await cloudApi.toggleOwnerKioskLock(
        token,
        target.id,
        true,
        lockReasonInput,
        lockForceNow
      );
      if (res.success) {
        const deliveryHint = res.data?.deliveredRealtime
          ? ' Perintah dikirim realtime via WS.'
          : ' Booth offline — diterapkan saat online kembali.';
        showFeedback('success', `Booth [${target.code}] berhasil dikunci.${deliveryHint}`);
        setLockForceNow(false);
        onClose();
        onLocked();
      } else {
        showFeedback('error', res.error?.message || 'Gagal mengunci booth');
      }
    } catch {
      showFeedback('error', 'Gagal mengunci booth');
    } finally {
      setIsSubmittingLock(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl space-y-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-amber-500/20 text-amber-400 flex items-center justify-center font-bold">
            <Lock className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-black text-white">Kunci Booth [{target.code}]?</h3>
            <p className="text-xs text-slate-400">Kiosk akan masuk ke Mode Pemeliharaan</p>
          </div>
        </div>

        <div>
          <label className="text-xs font-semibold text-slate-300 block mb-1">Alasan Penguncian:</label>
          <textarea
            rows={2}
            value={lockReasonInput}
            onChange={(e) => setLockReasonInput(e.target.value)}
            className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-500 resize-none"
          />
        </div>

        <label className="flex items-start gap-2.5 p-2.5 rounded-xl bg-rose-950/30 border border-rose-500/25 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={lockForceNow}
            onChange={(e) => setLockForceNow(e.target.checked)}
            className="mt-0.5 rounded border-slate-600 bg-slate-950 text-rose-500 focus:ring-rose-500 cursor-pointer"
          />
          <span className="text-[11px] text-rose-200 leading-snug">
            <strong>Paksa Kunci Sekarang</strong> (interupsi sesi pelanggan aktif)
          </span>
        </label>

        <div className="flex items-center gap-2 pt-2">
          <button
            type="button"
            onClick={() => {
              setLockForceNow(false);
              onClose();
            }}
            className="flex-1 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-300 cursor-pointer"
          >
            Batal
          </button>
          <button
            type="button"
            disabled={isSubmittingLock}
            onClick={handleConfirmLockKiosk}
            className="flex-1 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-xs font-black shadow-lg shadow-amber-600/30 cursor-pointer"
          >
            {isSubmittingLock ? 'Mengunci...' : 'Kunci Booth'}
          </button>
        </div>
      </div>
    </div>
  );
};

// =========================================================
// MODAL KONFIRMASI HAPUS BOOTH & PUTUS AKSES API
// =========================================================
export interface DeleteKioskModalProps {
  token: string;
  target: KioskItem | null;
  onClose: () => void;
  showFeedback: ShowFeedbackFn;
  onDeleted: () => void;
}

export const DeleteKioskModal: React.FC<DeleteKioskModalProps> = ({
  token,
  target,
  onClose,
  showFeedback,
  onDeleted,
}) => {
  const [isDeletingKiosk, setIsDeletingKiosk] = useState(false);

  if (!target) return null;

  const handleDeleteKioskConfirm = async () => {
    if (!token || !target) return;
    setIsDeletingKiosk(true);
    try {
      const res = await cloudApi.deleteOwnerKiosk(token, target.id);
      if (res.success) {
        showFeedback('success', `Booth [${target.code}] berhasil dihapus & akses API dicabut!`);
        onClose();
        onDeleted();
      } else {
        showFeedback('error', res.error?.message || 'Gagal menghapus booth');
      }
    } catch {
      showFeedback('error', 'Gagal menghubungi server');
    } finally {
      setIsDeletingKiosk(false);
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
            <h3 className="text-sm font-black text-white">Hapus Booth & Putus Akses API?</h3>
            <p className="text-xs text-rose-300 font-mono">[{target.code}] {target.name}</p>
          </div>
        </div>

        <div className="p-3.5 rounded-2xl bg-rose-950/30 border border-rose-500/30 space-y-2 text-xs text-rose-200">
          <p className="font-bold flex items-center gap-1.5 text-rose-300">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>Peringatan Pemutusan Akses Permanen</span>
          </p>
          <p>
            Tindakan ini akan <strong>menghapus hardware booth ini secara permanen</strong> dan <strong>mencabut API Key booth</strong>.
            Komputer di lokasi fisik tidak akan lagi bisa melakukan sinkronisasi atau memproses transaksi.
          </p>
          <p className="text-[11px] text-slate-400">
            Riwayat transaksi dan sesi masa lalu akan tetap diarsipkan secara aman untuk integritas laporan finansial.
          </p>
        </div>

        <div className="flex items-center gap-2 pt-2">
          <button
            type="button"
            disabled={isDeletingKiosk}
            onClick={onClose}
            className="flex-1 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-300 cursor-pointer"
          >
            Batal
          </button>
          <button
            type="button"
            disabled={isDeletingKiosk}
            onClick={handleDeleteKioskConfirm}
            className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-black shadow-lg shadow-rose-600/30 cursor-pointer flex items-center justify-center gap-1.5"
          >
            {isDeletingKiosk ? (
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
