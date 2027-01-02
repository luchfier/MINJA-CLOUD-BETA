// frontend/src/pages/partner/tabs/PartnerOperatorsTab.tsx
// Tab 6: Field Cashier / Operator Accounts Management & CRUD Modals

import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Users, Plus, Printer, Smartphone, Edit, Trash2, X, Loader2, Check } from 'lucide-react';
import { cloudApi } from '../../../services/cloudApi';
import type { KioskItem, OperatorItem } from '../../../types/api';
import { shareOperatorInfoViaWa, type ShowNotificationFn } from '../utils/partnerHelpers';

export interface PartnerOperatorsTabProps {
  partnerToken: string | null;
  myOperators: OperatorItem[];
  myKiosks: KioskItem[];
  createTrigger: number;
  onRefreshOperatorsAndPasses: () => void;
  showNotification: ShowNotificationFn;
}

export const PartnerOperatorsTab: React.FC<PartnerOperatorsTabProps> = ({
  partnerToken,
  myOperators,
  myKiosks,
  createTrigger,
  onRefreshOperatorsAndPasses,
  showNotification,
}) => {
  // Modal create operator
  const [showCreateOpModal, setShowCreateOpModal] = useState(false);
  const [newOpName, setNewOpName] = useState('');
  const [newOpUsername, setNewOpUsername] = useState('');
  const [newOpPin, setNewOpPin] = useState('');
  const [newOpKioskId, setNewOpKioskId] = useState('');
  const [isCreatingOp, setIsCreatingOp] = useState(false);

  // Modal edit operator
  const [editingOperator, setEditingOperator] = useState<OperatorItem | null>(null);
  const [editOpName, setEditOpName] = useState('');
  const [editOpPin, setEditOpPin] = useState('');
  const [editOpKioskId, setEditOpKioskId] = useState('');
  const [editOpActive, setEditOpActive] = useState(true);
  const [isUpdatingOp, setIsUpdatingOp] = useState(false);
  const [operatorToDelete, setOperatorToDelete] = useState<OperatorItem | null>(null);
  const [isDeletingOp, setIsDeletingOp] = useState(false);

  const lastCreateTriggerRef = useRef(createTrigger);
  useEffect(() => {
    if (createTrigger !== lastCreateTriggerRef.current) {
      lastCreateTriggerRef.current = createTrigger;
      setShowCreateOpModal(true);
    }
  }, [createTrigger]);

  // Create Operator
  const handleCreateOperator = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!partnerToken) return;
    setIsCreatingOp(true);

    try {
      const res = await cloudApi.createPartnerOperator(partnerToken, {
        name: newOpName.trim(),
        username: newOpUsername.trim().toLowerCase(),
        pin: newOpPin.trim(),
        kioskId: newOpKioskId && newOpKioskId !== 'ALL' ? newOpKioskId : undefined,
      });

      if (res.success) {
        showNotification(`Kasir baru ${newOpName} berhasil dibuat.`);
        setShowCreateOpModal(false);
        setNewOpName('');
        setNewOpUsername('');
        setNewOpPin('');
        setNewOpKioskId('');
        onRefreshOperatorsAndPasses();
      } else {
        showNotification(undefined, res.error?.message || 'Gagal membuat akun kasir.');
      }
    } catch (e: any) {
      showNotification(undefined, e?.message || 'Koneksi gagal');
    } finally {
      setIsCreatingOp(false);
    }
  };

  // Update Operator
  const handleUpdateOperator = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!partnerToken || !editingOperator) return;
    setIsUpdatingOp(true);

    try {
      const res = await cloudApi.updatePartnerOperator(partnerToken, editingOperator.id, {
        name: editOpName.trim(),
        pin: editOpPin.trim() || undefined,
        kioskId: editOpKioskId && editOpKioskId !== 'ALL' ? editOpKioskId : null,
        isActive: editOpActive,
      });

      if (res.success) {
        showNotification(`Akun kasir ${editOpName} berhasil diperbarui.`);
        setEditingOperator(null);
        onRefreshOperatorsAndPasses();
      } else {
        showNotification(undefined, res.error?.message || 'Gagal memperbarui kasir.');
      }
    } catch (e: any) {
      showNotification(undefined, e?.message || 'Koneksi gagal');
    } finally {
      setIsUpdatingOp(false);
    }
  };

  // Delete Operator
  const handleDeleteOperator = async (op: OperatorItem) => {
    if (!partnerToken) return;
    setIsDeletingOp(true);
    try {
      const res = await cloudApi.deletePartnerOperator(partnerToken, op.id);
      if (res.success) {
        showNotification(res.data.message || `Akun kasir @${op.username} berhasil diproses.`);
        setOperatorToDelete(null);
        onRefreshOperatorsAndPasses();
      } else {
        showNotification(undefined, res.error?.message || 'Gagal menghapus kasir.');
      }
    } catch (e: any) {
      showNotification(undefined, e?.message || 'Koneksi gagal');
    } finally {
      setIsDeletingOp(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-black text-white flex items-center gap-2">
            <Users className="w-5 h-5 text-emerald-400" />
            <span>Akun Kasir Lapangan ({myOperators.length} Orang)</span>
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Petugas kasir di lokasi untuk menerima pembayaran tunai dan menerbitkan kode PASS
          </p>
        </div>

        <button
          onClick={() => setShowCreateOpModal(true)}
          className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 text-white text-xs font-bold shadow-lg shadow-emerald-500/20 flex items-center gap-1.5 flex-shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>Tambah Kasir Baru</span>
        </button>
      </div>

      {myOperators.length === 0 ? (
        <div className="backdrop-blur-xl bg-slate-900/60 border border-slate-800 rounded-2xl p-12 text-center text-slate-500 text-xs">
          Belum ada kasir yang ditambahkan. Buat akun kasir pertama untuk melayani transaksi tunai di lokasi.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {myOperators.map((op) => (
            <div
              key={op.id}
              className="backdrop-blur-xl bg-slate-900/60 border border-slate-800 rounded-2xl p-5 shadow-xl flex flex-col justify-between hover:border-slate-700 transition-all"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h4 className="text-base font-bold text-white">{op.name}</h4>
                    <span className="font-mono text-xs text-emerald-400">@{op.username}</span>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                      op.isActive ? 'bg-emerald-500/10 text-emerald-400' : 'bg-slate-800 text-slate-500'
                    }`}
                  >
                    {op.isActive ? 'Aktif' : 'Nonaktif'}
                  </span>
                </div>

                <div className="mt-3 py-1.5 px-3 rounded-xl bg-slate-800/40 border border-slate-800 text-xs text-slate-300 flex items-center gap-2">
                  <Printer className="w-3.5 h-3.5 text-slate-400" />
                  <span>
                    {op.kiosk ? `Ditugaskan ke [${op.kiosk.code}] ${op.kiosk.name}` : 'Akses ke Seluruh Booth Mitra'}
                  </span>
                </div>

                <div className="text-[11px] text-slate-500 mt-2">
                  Terakhir login: {op.lastLoginAt ? new Date(op.lastLoginAt).toLocaleString('id-ID') : 'Belum pernah login'}
                </div>
              </div>

              <div className="pt-3 mt-4 border-t border-slate-800/80 flex items-center justify-end gap-2">
                <button
                  onClick={() => shareOperatorInfoViaWa(op)}
                  className="px-3 py-1.5 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 text-xs font-semibold flex items-center gap-1.5 transition-all"
                  title="Kirim info login akun kasir via WhatsApp (Tanpa API)"
                >
                  <Smartphone className="w-3.5 h-3.5" />
                  <span>Kirim Info WA</span>
                </button>
                <button
                  onClick={() => {
                    setEditingOperator(op);
                    setEditOpName(op.name);
                    setEditOpKioskId(op.kioskId || '');
                    setEditOpActive(op.isActive);
                    setEditOpPin('');
                  }}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <Edit className="w-3.5 h-3.5" />
                  <span>Ubah Data & PIN</span>
                </button>
                <button
                  onClick={() => setOperatorToDelete(op)}
                  className="px-2.5 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/30 text-xs font-semibold flex items-center gap-1 transition-all"
                  title="Hapus atau nonaktifkan akun kasir"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Hapus</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* MODAL 6: CREATE OPERATOR */}
      <AnimatePresence>
        {showCreateOpModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-2xl relative"
            >
              <button
                onClick={() => setShowCreateOpModal(false)}
                className="absolute top-4 right-4 text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>

              <h3 className="text-base font-bold text-white mb-4">Tambah Kasir Lapangan Baru</h3>

              <form onSubmit={handleCreateOperator} className="space-y-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-400 uppercase mb-1">
                    Nama Petugas Kasir
                  </label>
                  <input
                    type="text"
                    required
                    value={newOpName}
                    onChange={(e) => setNewOpName(e.target.value)}
                    placeholder="Budi Santoso"
                    className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white text-xs"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-400 uppercase mb-1">
                    Username Login
                  </label>
                  <input
                    type="text"
                    required
                    value={newOpUsername}
                    onChange={(e) => setNewOpUsername(e.target.value.toLowerCase())}
                    placeholder="budi_kasir"
                    className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white text-xs font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-400 uppercase mb-1">
                    PIN Keamanan (4–12 Karakter)
                  </label>
                  <input
                    type="password"
                    required
                    minLength={4}
                    maxLength={12}
                    value={newOpPin}
                    onChange={(e) => setNewOpPin(e.target.value)}
                    placeholder="••••"
                    className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white text-xs font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-400 uppercase mb-1">
                    Penugasan Booth
                  </label>
                  <select
                    value={newOpKioskId}
                    onChange={(e) => setNewOpKioskId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white text-xs"
                  >
                    <option value="ALL">Dapat Mengakses Seluruh Booth Mitra</option>
                    {myKiosks.map((k) => (
                      <option key={k.id} value={k.id}>
                        [{k.code}] {k.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="pt-2">
                  <button
                    type="submit"
                    disabled={isCreatingOp}
                    className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center justify-center gap-1.5"
                  >
                    {isCreatingOp ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                    <span>Buat Akun Kasir</span>
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* MODAL 7: EDIT OPERATOR */}
      <AnimatePresence>
        {editingOperator && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-2xl relative"
            >
              <button
                onClick={() => setEditingOperator(null)}
                className="absolute top-4 right-4 text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>

              <h3 className="text-base font-bold text-white mb-4">Edit Akun Kasir</h3>

              <form onSubmit={handleUpdateOperator} className="space-y-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-400 uppercase mb-1">
                    Nama Petugas
                  </label>
                  <input
                    type="text"
                    required
                    value={editOpName}
                    onChange={(e) => setEditOpName(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white text-xs"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-400 uppercase mb-1">
                    PIN Baru (4–12 Karakter, kosongkan jika tidak diubah)
                  </label>
                  <input
                    type="password"
                    minLength={4}
                    maxLength={12}
                    value={editOpPin}
                    onChange={(e) => setEditOpPin(e.target.value)}
                    placeholder="••••"
                    className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white text-xs font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-400 uppercase mb-1">
                    Penugasan Booth
                  </label>
                  <select
                    value={editOpKioskId}
                    onChange={(e) => setEditOpKioskId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white text-xs"
                  >
                    <option value="ALL">Dapat Mengakses Seluruh Booth Mitra</option>
                    {myKiosks.map((k) => (
                      <option key={k.id} value={k.id}>
                        [{k.code}] {k.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="checkbox"
                    id="editOpActive"
                    checked={editOpActive}
                    onChange={(e) => setEditOpActive(e.target.checked)}
                    className="rounded bg-slate-800 border-slate-700 text-emerald-500 focus:ring-0"
                  />
                  <label htmlFor="editOpActive" className="text-xs text-slate-300">
                    Akun Kasir Aktif
                  </label>
                </div>

                <div className="pt-2">
                  <button
                    type="submit"
                    disabled={isUpdatingOp}
                    className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center justify-center gap-1.5"
                  >
                    {isUpdatingOp ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                    <span>Simpan Perubahan</span>
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* MODAL 15: KONFIRMASI HAPUS KASIR */}
      <AnimatePresence>
        {operatorToDelete && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-7 shadow-2xl relative"
            >
              <button
                onClick={() => setOperatorToDelete(null)}
                className="absolute top-5 right-5 text-slate-400 hover:text-white p-1 rounded-xl hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>

              <div className="flex items-center gap-3 mb-4">
                <div className="w-12 h-12 rounded-2xl bg-rose-500/10 border border-rose-500/30 flex items-center justify-center text-rose-400">
                  <Trash2 className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-base font-black text-white">Hapus Akun Kasir?</h3>
                  <span className="font-mono text-xs font-bold text-rose-400">@{operatorToDelete.username}</span>
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-rose-500/5 border border-rose-500/20 mb-5 space-y-2">
                <p className="text-xs text-rose-200">
                  Apakah Anda yakin ingin menghapus akun kasir <strong className="text-white">{operatorToDelete.name}</strong> (@{operatorToDelete.username})?
                </p>
                <p className="text-[10px] text-slate-400 leading-relaxed">
                  * Catatan: Jika kasir ini sudah pernah menerbitkan transaksi kode tiket PASS, sistem akan secara otomatis menonaktifkan akun demi menjaga integritas rekonsiliasi kas shift.
                </p>
              </div>

              <div className="flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  disabled={isDeletingOp}
                  onClick={() => setOperatorToDelete(null)}
                  className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold transition-all disabled:opacity-50"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={isDeletingOp}
                  onClick={() => handleDeleteOperator(operatorToDelete)}
                  className="px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold transition-all flex items-center gap-1.5 shadow-lg shadow-rose-600/25 disabled:opacity-50"
                >
                  {isDeletingOp ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Menghapus...</span>
                    </>
                  ) : (
                    <>
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Ya, Hapus Kasir</span>
                    </>
                  )}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
};
