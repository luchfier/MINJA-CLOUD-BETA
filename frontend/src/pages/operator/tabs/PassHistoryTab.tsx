// frontend/src/pages/operator/tabs/PassHistoryTab.tsx
// Tab 2: Riwayat Kode PASS Operator (pencarian, filter tanggal/status WIB, mobile cards, desktop table, revoke modal)

import React, { useState, useEffect, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Receipt,
  Loader2,
  Copy,
  Check,
  Search,
  Smartphone,
  Ban,
} from 'lucide-react';
import { cloudApi } from '../../../services/cloudApi';
import { copyToClipboard } from '../../../utils/clipboard';
import type { AccessCodeItem } from '../../../types/api';
import {
  formatRupiah,
  formatWibDateTime,
  getEffectivePassStatus,
  getWibDateKey,
  sharePassToCustomer,
  type OperatorStatusMessage,
  type PassStatusFilter,
  type ShiftDateFilter,
} from '../utils/operatorHelpers';

export interface PassHistoryTabProps {
  operatorToken: string | null;
  operatorInfo: any;
  kioskStatus: any;
  myPasses: AccessCodeItem[];
  onOpenReceipt: (passItem: AccessCodeItem) => void;
  onStatusMessage: (msg: OperatorStatusMessage | null) => void;
  onRefreshData: (silent?: boolean, force?: boolean) => void;
}

export const PassHistoryTab: React.FC<PassHistoryTabProps> = ({
  operatorToken,
  operatorInfo,
  kioskStatus,
  myPasses,
  onOpenReceipt,
  onStatusMessage,
  onRefreshData,
}) => {
  const [historySearchQuery, setHistorySearchQuery] = useState('');
  const [historyStatusFilter, setHistoryStatusFilter] = useState<PassStatusFilter>('ALL');
  const [shiftDateFilter, setShiftDateFilter] = useState<ShiftDateFilter>('TODAY');
  const [visiblePassesLimit, setVisiblePassesLimit] = useState(25);
  const [copiedPassId, setCopiedPassId] = useState<string | null>(null);

  // Revoke PASS Modal
  const [passToRevoke, setPassToRevoke] = useState<AccessCodeItem | null>(null);
  const [revokeReason, setRevokeReason] = useState('');
  const [isRevokingPass, setIsRevokingPass] = useState(false);

  // Reset pagination when search/filter changes
  useEffect(() => {
    setVisiblePassesLimit(25);
  }, [historySearchQuery, historyStatusFilter, shiftDateFilter]);

  // Escape key handler for Revoke modal
  useEffect(() => {
    if (!passToRevoke) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isRevokingPass) {
        setPassToRevoke(null);
        setRevokeReason('');
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [passToRevoke, isRevokingPass]);

  // Filtered passes (WIB + dynamic EXPIRED check)
  const filteredPasses = useMemo(() => {
    const todayWibKey = getWibDateKey(new Date());
    return myPasses.filter((pass) => {
      const effectiveStatus = getEffectivePassStatus(pass);
      const matchDate =
        shiftDateFilter === 'ALL' ||
        getWibDateKey(pass.createdAt) === todayWibKey;
      const matchStatus = historyStatusFilter === 'ALL' || effectiveStatus === historyStatusFilter;
      const q = historySearchQuery.toLowerCase().trim();
      const matchSearch =
        !q ||
        pass.code.toLowerCase().includes(q) ||
        (pass.customerNote && pass.customerNote.toLowerCase().includes(q)) ||
        (pass.packageName && pass.packageName.toLowerCase().includes(q));
      return matchDate && matchStatus && matchSearch;
    });
  }, [myPasses, shiftDateFilter, historyStatusFilter, historySearchQuery]);

  const handleCopyRowPass = async (item: AccessCodeItem) => {
    const ok = await copyToClipboard(item.code);
    if (ok) {
      setCopiedPassId(item.id);
      setTimeout(() => setCopiedPassId((prev) => (prev === item.id ? null : prev)), 2000);
    }
  };

  const handleConfirmRevokePass = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passToRevoke || !operatorToken) return;
    const cleanReason = revokeReason.trim();
    if (cleanReason.length < 3) {
      onStatusMessage({ type: 'error', text: 'Masukkan alasan pembatalan minimal 3 karakter.' });
      return;
    }
    setIsRevokingPass(true);
    try {
      const res = await cloudApi.operatorRevokePass(operatorToken, passToRevoke.id, cleanReason);
      if (res.success) {
        onStatusMessage({
          type: 'success',
          text: `Kode PASS ${passToRevoke.code} berhasil dibatalkan dan dikeluarkan dari hitungan kas shift.`,
        });
        setPassToRevoke(null);
        setRevokeReason('');
        onRefreshData(true, false);
      } else {
        onStatusMessage({
          type: 'error',
          text: res.error.message || 'Gagal membatalkan kode PASS.',
        });
      }
    } catch (err: any) {
      onStatusMessage({
        type: 'error',
        text: err?.message || 'Gagal membatalkan kode PASS.',
      });
    } finally {
      setIsRevokingPass(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-bold text-white">Riwayat Kode Akses Operator</h2>
          <p className="text-xs text-slate-400">Daftar kode sesi tunai dan cetak ekstra yang Anda terbitkan</p>
        </div>
        <span className="text-xs text-slate-400 font-mono">
          Menampilkan {filteredPasses.length} dari {myPasses.length} tiket
        </span>
      </div>

      {/* Search and Filters */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2 flex-1 max-w-md">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={historySearchQuery}
              onChange={(e) => setHistorySearchQuery(e.target.value)}
              placeholder="Cari kode PASS atau catatan..."
              className="w-full pl-9 pr-4 py-2 rounded-xl bg-white/[0.04] border border-white/10 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400 transition"
            />
          </div>

          {/* Date Filter Pills */}
          <div className="flex items-center p-0.5 rounded-xl bg-white/[0.05] border border-white/10 shrink-0">
            <button
              type="button"
              onClick={() => setShiftDateFilter('TODAY')}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition ${shiftDateFilter === 'TODAY'
                ? 'bg-amber-500 text-slate-950 shadow-sm'
                : 'text-slate-400 hover:text-white'
                }`}
            >
              Hari Ini
            </button>
            <button
              type="button"
              onClick={() => setShiftDateFilter('ALL')}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition ${shiftDateFilter === 'ALL'
                ? 'bg-amber-500 text-slate-950 shadow-sm'
                : 'text-slate-400 hover:text-white'
                }`}
            >
              Semua
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
          {(['ALL', 'ACTIVE', 'USED', 'EXPIRED', 'REVOKED'] as const).map((st) => (
            <button
              key={st}
              onClick={() => setHistoryStatusFilter(st)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition ${historyStatusFilter === st
                ? 'bg-amber-500 text-slate-950 font-bold shadow-md shadow-amber-500/20'
                : 'bg-white/[0.04] hover:bg-white/[0.08] text-slate-400 hover:text-white'
                }`}
            >
              {st === 'ALL' && 'Semua'}
              {st === 'ACTIVE' && 'Aktif'}
              {st === 'USED' && 'Digunakan'}
              {st === 'EXPIRED' && 'Kadaluarsa'}
              {st === 'REVOKED' && 'Dibatalkan'}
            </button>
          ))}
        </div>
      </div>

      {filteredPasses.length === 0 ? (
        <div className="p-8 text-center rounded-2xl bg-white/[0.02] border border-white/10 text-slate-400 text-xs">
          {myPasses.length === 0
            ? 'Belum ada kode akses yang digenerate oleh akun operator Anda.'
            : 'Tidak ada kode akses yang sesuai dengan filter pencarian.'}
        </div>
      ) : (
        <>
          {/* Mobile Card View (< md) */}
          <div className="md:hidden space-y-3">
            {filteredPasses.slice(0, visiblePassesLimit).map((item) => {
              const effectiveStatus = getEffectivePassStatus(item);
              return (
                <div
                  key={item.id}
                  className="p-4 rounded-2xl bg-[#0E131F]/90 border border-white/10 shadow-lg space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono font-black text-amber-300 text-lg select-all">
                      {item.code}
                    </span>
                    <div>
                      {effectiveStatus === 'ACTIVE' && (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[10px] font-bold">
                          Aktif
                        </span>
                      )}
                      {effectiveStatus === 'USED' && (
                        <span className="px-2 py-0.5 rounded-full bg-slate-500/20 text-slate-400 border border-slate-500/30 text-[10px] font-bold">
                          Digunakan
                        </span>
                      )}
                      {effectiveStatus === 'EXPIRED' && (
                        <span className="px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/30 text-[10px] font-bold">
                          Kadaluarsa
                        </span>
                      )}
                      {effectiveStatus === 'REVOKED' && (
                        <span className="px-2 py-0.5 rounded-full bg-slate-700/40 text-slate-400 border border-slate-600/40 text-[10px] font-bold">
                          Dibatalkan
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs text-slate-300 pt-1 border-t border-white/5">
                    <div>
                      <span className="text-[10px] text-slate-500 block">Layanan</span>
                      <span className="font-semibold">
                        {item.type === 'EXTRA_PRINT'
                          ? `Cetak Ekstra (${item.extraPrints || 1} lbr)`
                          : item.packageName || 'Sesi Foto'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 block">Nominal Tunai</span>
                      <span className="font-mono font-bold text-emerald-400">
                        {formatRupiah(item.amount)}
                      </span>
                    </div>
                  </div>

                  {item.customerNote && (
                    <div className="text-[11px] text-slate-400 bg-white/[0.02] p-2 rounded-xl">
                      <span className="text-slate-500">Catatan: </span>
                      {item.customerNote}
                    </div>
                  )}

                  <div className="flex items-center justify-between pt-2 border-t border-white/5 text-[11px] text-slate-500">
                    <span>{formatWibDateTime(item.createdAt)}</span>
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => handleCopyRowPass(item)}
                        className="p-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-slate-200 border border-white/10 transition"
                        title="Salin Kode PASS"
                      >
                        {copiedPassId === item.id ? (
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                      <button
                        onClick={() => sharePassToCustomer(item, kioskStatus, operatorInfo)}
                        className="px-2.5 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 font-bold transition flex items-center gap-1"
                        title="Kirim ke WhatsApp Pelanggan (Tanpa API)"
                      >
                        <Smartphone className="w-3.5 h-3.5" />
                        <span>WA</span>
                      </button>
                      <button
                        onClick={() => onOpenReceipt(item)}
                        className="px-2.5 py-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 font-bold transition flex items-center gap-1"
                      >
                        <Receipt className="w-3.5 h-3.5" />
                        <span>Struk</span>
                      </button>
                      {effectiveStatus === 'ACTIVE' && (
                        <button
                          onClick={() => {
                            setPassToRevoke(item);
                            setRevokeReason('');
                          }}
                          className="p-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 transition"
                          title="Batalkan Kode PASS"
                        >
                          <Ban className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop Table View (>= md) */}
          <div className="hidden md:block rounded-2xl bg-[#0E131F]/90 border border-white/10 overflow-hidden shadow-xl">
            <table className="w-full text-left text-xs">
              <thead className="bg-white/[0.03] border-b border-white/10 text-slate-400 uppercase tracking-wider text-[10px]">
                <tr>
                  <th className="py-3 px-4">Kode Akses</th>
                  <th className="py-3 px-4">Tipe</th>
                  <th className="py-3 px-4">Nominal</th>
                  <th className="py-3 px-4">Catatan Kasir</th>
                  <th className="py-3 px-4">Waktu Dibuat</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5 text-slate-300">
                {filteredPasses.slice(0, visiblePassesLimit).map((item) => {
                  const effectiveStatus = getEffectivePassStatus(item);
                  return (
                    <tr key={item.id} className="hover:bg-white/[0.02] transition">
                      <td className="py-3 px-4 font-mono font-bold text-amber-300 text-sm select-all">
                        {item.code}
                      </td>
                      <td className="py-3 px-4">
                        {item.type === 'EXTRA_PRINT' ? (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-500/20 text-sky-300 border border-sky-500/30">
                            Cetak Ekstra ({item.extraPrints || 1} lbr)
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30">
                            Sesi Foto {item.packageName ? `(${item.packageName})` : ''}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 font-mono font-bold text-emerald-400">
                        {formatRupiah(item.amount)}
                      </td>
                      <td className="py-3 px-4 text-slate-400 max-w-[150px] truncate">
                        {item.customerNote || '-'}
                      </td>
                      <td className="py-3 px-4 text-slate-400 text-[11px] whitespace-nowrap">
                        {formatWibDateTime(item.createdAt)}
                      </td>
                      <td className="py-3 px-4">
                        {effectiveStatus === 'ACTIVE' && (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[10px] font-bold">
                            Aktif
                          </span>
                        )}
                        {effectiveStatus === 'USED' && (
                          <span className="px-2 py-0.5 rounded-full bg-slate-500/20 text-slate-400 border border-slate-500/30 text-[10px] font-bold">
                            Digunakan
                          </span>
                        )}
                        {effectiveStatus === 'EXPIRED' && (
                          <span className="px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/30 text-[10px] font-bold">
                            Kadaluarsa
                          </span>
                        )}
                        {effectiveStatus === 'REVOKED' && (
                          <span className="px-2 py-0.5 rounded-full bg-slate-700/40 text-slate-400 border border-slate-600/40 text-[10px] font-bold">
                            Dibatalkan
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            onClick={() => handleCopyRowPass(item)}
                            className="p-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-slate-200 transition"
                            title="Salin Kode PASS"
                          >
                            {copiedPassId === item.id ? (
                              <Check className="w-3.5 h-3.5 text-emerald-400" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                          <button
                            onClick={() => sharePassToCustomer(item, kioskStatus, operatorInfo)}
                            className="p-1.5 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 transition"
                            title="Kirim ke WhatsApp Pelanggan (Tanpa API)"
                          >
                            <Smartphone className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => onOpenReceipt(item)}
                            className="p-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-amber-300 transition"
                            title="Cetak Struk Thermal"
                          >
                            <Receipt className="w-3.5 h-3.5" />
                          </button>
                          {effectiveStatus === 'ACTIVE' && (
                            <button
                              onClick={() => {
                                setPassToRevoke(item);
                                setRevokeReason('');
                              }}
                              className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/30 transition"
                              title="Batalkan Kode PASS (Salah Input)"
                            >
                              <Ban className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Tombol Tampilkan Lebih Banyak Jika Riwayat > 25 */}
          {filteredPasses.length > visiblePassesLimit && (
            <div className="pt-2 text-center">
              <button
                type="button"
                onClick={() => setVisiblePassesLimit((prev) => prev + 25)}
                className="px-5 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] text-amber-300 border border-white/10 text-xs font-bold transition active:scale-95 shadow-sm"
              >
                Tampilkan Lebih Banyak ({filteredPasses.length - visiblePassesLimit} riwayat tersisa)
              </button>
            </div>
          )}
        </>
      )}

      {/* MODAL: BATALKAN KODE PASS (REVOKE) */}
      <AnimatePresence>
        {passToRevoke && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="w-full max-w-sm p-6 rounded-3xl bg-[#0E131F] border border-rose-500/30 shadow-2xl text-left"
            >
              <div className="flex items-center gap-2.5 mb-3">
                <div className="w-10 h-10 rounded-xl bg-rose-500/20 text-rose-400 flex items-center justify-center">
                  <Ban className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">Batalkan Kode PASS</h3>
                  <p className="text-xs text-slate-400 font-mono">
                    {passToRevoke.code} • {formatRupiah(passToRevoke.amount)}
                  </p>
                </div>
              </div>

              <p className="text-xs text-slate-400 mb-3 leading-relaxed">
                Kode yang dibatalkan tidak bisa dipakai di booth dan otomatis dikeluarkan dari total kas tunai shift Anda. Aktivitas ini dicatat di Audit Log.
              </p>

              <form onSubmit={handleConfirmRevokePass} className="space-y-3">
                <div className="flex flex-wrap gap-1.5">
                  {['Salah input nominal', 'Pelanggan batal transaksi', 'Salah pilih tipe layanan'].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setRevokeReason(preset)}
                      className="px-2.5 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-[11px] text-slate-300 transition"
                    >
                      {preset}
                    </button>
                  ))}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">
                    Alasan Pembatalan (Wajib)
                  </label>
                  <input
                    type="text"
                    required
                    minLength={3}
                    maxLength={200}
                    placeholder="Tuliskan alasan pembatalan..."
                    value={revokeReason}
                    onChange={(e) => setRevokeReason(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-white/[0.06] border border-white/10 text-white text-xs focus:outline-none focus:border-rose-400 transition"
                  />
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setPassToRevoke(null)}
                    className="flex-1 py-2.5 rounded-xl bg-white/[0.06] text-slate-300 text-xs font-semibold"
                  >
                    Tutup
                  </button>
                  <button
                    type="submit"
                    disabled={isRevokingPass}
                    className="flex-1 py-2.5 rounded-xl bg-rose-500 hover:bg-rose-400 text-white text-xs font-bold transition disabled:opacity-50 flex items-center justify-center gap-1.5"
                  >
                    {isRevokingPass ? <Loader2 className="w-4 h-4 animate-spin" /> : <span>Ya, Batalkan</span>}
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
