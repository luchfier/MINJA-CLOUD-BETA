// frontend/src/pages/partner/tabs/PartnerSessionsTab.tsx
// Tab 3: Customer Sessions Monitoring & Resend Gallery Email Modal

import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Layers, Search, Loader2, Copy, ExternalLink, Mail, X } from 'lucide-react';
import { cloudApi } from '../../../services/cloudApi';
import { copyToClipboard } from '../../../utils/clipboard';
import type { KioskItem, PartnerSessionItem } from '../../../types/api';
import {
  formatRp,
  buildGalleryShareUrl,
  type ShowNotificationFn,
} from '../utils/partnerHelpers';

export interface PartnerSessionsTabProps {
  partnerToken: string | null;
  sessions: PartnerSessionItem[];
  isLoadingSessions: boolean;
  myKiosks: KioskItem[];
  sessionKioskFilter: string;
  setSessionKioskFilter: (v: string) => void;
  sessionSearch: string;
  setSessionSearch: (v: string) => void;
  sessionPage: number;
  setSessionPage: React.Dispatch<React.SetStateAction<number>>;
  sessionTotalPages: number;
  onRefreshSessions: () => void;
  showNotification: ShowNotificationFn;
}

export const PartnerSessionsTab: React.FC<PartnerSessionsTabProps> = ({
  partnerToken,
  sessions,
  isLoadingSessions,
  myKiosks,
  sessionKioskFilter,
  setSessionKioskFilter,
  sessionSearch,
  setSessionSearch,
  sessionPage,
  setSessionPage,
  sessionTotalPages,
  onRefreshSessions,
  showNotification,
}) => {
  const [resendEmailTargetSession, setResendEmailTargetSession] = useState<PartnerSessionItem | null>(null);
  const [resendTargetEmail, setResendTargetEmail] = useState('');
  const [isResendingSessionEmail, setIsResendingSessionEmail] = useState(false);

  const handleResendSessionEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!partnerToken || !resendEmailTargetSession) return;
    if (!resendTargetEmail.trim()) {
      showNotification(undefined, 'Masukkan alamat email pelanggan terlebih dahulu.');
      return;
    }
    setIsResendingSessionEmail(true);
    try {
      const res = await cloudApi.partnerResendSessionEmail(
        partnerToken,
        resendEmailTargetSession.id,
        resendTargetEmail.trim()
      );
      if (res.success) {
        showNotification(res.data.message || `Email galeri dikirim ke ${resendTargetEmail.trim()}.`);
        setResendEmailTargetSession(null);
        setResendTargetEmail('');
        onRefreshSessions();
      } else {
        showNotification(undefined, res.error?.message || 'Gagal mengirim ulang email galeri.');
      }
    } catch (err: any) {
      showNotification(undefined, err?.message || 'Koneksi gagal saat mengirim email.');
    } finally {
      setIsResendingSessionEmail(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-black text-white flex items-center gap-2">
            <Layers className="w-5 h-5 text-emerald-400" />
            <span>Sesi Pelanggan & Pemantauan Foto</span>
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Pantau aktivitas sesi foto, cetak lembar fisik, dan pengiriman galeri digital per booth
          </p>
        </div>

        <div className="w-full sm:w-auto flex items-center gap-2">
          <select
            value={sessionKioskFilter}
            onChange={(e) => {
              setSessionKioskFilter(e.target.value);
              setSessionPage(1);
            }}
            className="px-3 py-2 rounded-xl bg-slate-800/80 border border-slate-700 text-white text-xs font-semibold focus:outline-none"
          >
            <option value="ALL">Semua Booth ({myKiosks.length})</option>
            {myKiosks.map((k) => (
              <option key={k.id} value={k.id}>
                [{k.code}] {k.name}
              </option>
            ))}
          </select>

          <div className="relative flex-1 sm:w-56">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={sessionSearch}
              onChange={(e) => {
                setSessionSearch(e.target.value);
                setSessionPage(1);
              }}
              placeholder="Cari ID sesi..."
              className="w-full pl-8 pr-3 py-2 rounded-xl bg-slate-800/80 border border-slate-700 text-white text-xs placeholder-slate-500 focus:outline-none"
            />
          </div>
        </div>
      </div>

      {isLoadingSessions ? (
        <div className="py-16 flex flex-col items-center justify-center text-slate-500">
          <Loader2 className="w-6 h-6 animate-spin text-emerald-500 mb-2" />
          <span className="text-xs">Memuat sesi pelanggan...</span>
        </div>
      ) : sessions.length === 0 ? (
        <div className="backdrop-blur-xl bg-slate-900/60 border border-slate-800 rounded-2xl p-12 text-center text-slate-500 text-xs">
          Tidak ada data sesi foto untuk filter yang dipilih.
        </div>
      ) : (
        <div className="backdrop-blur-xl bg-slate-900/60 border border-slate-800 rounded-2xl p-5 shadow-xl">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400 font-semibold">
                  <th className="py-2.5 px-3">Waktu</th>
                  <th className="py-2.5 px-3">Booth</th>
                  <th className="py-2.5 px-3">Kode Sesi</th>
                  <th className="py-2.5 px-3">Paket</th>
                  <th className="py-2.5 px-3">Total Harga</th>
                  <th className="py-2.5 px-3">Cetak Lembar</th>
                  <th className="py-2.5 px-3">Status Galeri</th>
                  <th className="py-2.5 px-3">Aksi Galeri & Email</th>
                  <th className="py-2.5 px-3 text-right">Status Sesi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {sessions.map((s) => {
                  const galleryUrl = s.hasGallery ? buildGalleryShareUrl(s.id, s.galleryToken) : null;
                  return (
                    <tr key={s.id} className="hover:bg-slate-800/30 transition-colors">
                      <td className="py-2.5 px-3 text-slate-400 whitespace-nowrap">
                        {new Date(s.createdAt).toLocaleString('id-ID', {
                          day: 'numeric',
                          month: 'short',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </td>
                      <td className="py-2.5 px-3 font-semibold text-white whitespace-nowrap">
                        <span className="text-emerald-400">[{s.kioskCode}]</span> {s.kioskName}
                      </td>
                      <td className="py-2.5 px-3 font-mono font-bold text-emerald-400 whitespace-nowrap">
                        {s.sessionCode}
                      </td>
                      <td className="py-2.5 px-3 text-slate-200">
                        {s.packageName}
                      </td>
                      <td className="py-2.5 px-3 font-bold text-white whitespace-nowrap">
                        {formatRp(s.totalPrice)}
                      </td>
                      <td className="py-2.5 px-3 text-slate-300">
                        {s.photosPrinted} / {s.totalPrints} lembar
                        {s.additionalPrints > 0 && (
                          <span className="ml-1 text-[10px] text-cyan-400 font-semibold">
                            (+{s.additionalPrints} add-on)
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        {s.hasGallery ? (
                          <div className="space-y-1">
                            <span className="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-500/10 text-indigo-400 border border-indigo-500/30">
                              Galeri 48 Jam Siap
                            </span>
                            {s.customerEmail && (
                              <div className="text-[10px] text-slate-400 truncate max-w-[160px]">
                                {s.customerEmail}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-500 text-[11px]">-</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        {galleryUrl ? (
                          <div className="flex items-center gap-1.5">
                            <button
                              onClick={async () => {
                                const ok = await copyToClipboard(galleryUrl);
                                if (ok) showNotification(`Link galeri ${s.sessionCode} disalin ke clipboard!`);
                                else showNotification(undefined, 'Gagal menyalin link galeri.');
                              }}
                              className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-bold flex items-center gap-1 transition-all"
                              title="Salin Link Galeri 48 Jam"
                            >
                              <Copy className="w-3 h-3 text-emerald-400" />
                              <span>Salin</span>
                            </button>
                            <a
                              href={galleryUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="px-2 py-1 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-300 border border-indigo-500/30 text-[11px] font-bold flex items-center gap-1 transition-all"
                              title="Buka Galeri 48 Jam di Tab Baru"
                            >
                              <ExternalLink className="w-3 h-3" />
                              <span>Buka</span>
                            </a>
                            <button
                              onClick={() => {
                                setResendEmailTargetSession(s);
                                setResendTargetEmail(s.customerEmail || '');
                              }}
                              className="px-2 py-1 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 border border-amber-500/30 text-[11px] font-bold flex items-center gap-1 transition-all"
                              title="Kirim Ulang Link Galeri ke Email Pelanggan"
                            >
                              <Mail className="w-3 h-3" />
                              <span>Email</span>
                            </button>
                          </div>
                        ) : (
                          <span className="text-slate-600 text-[11px]">Belum ada galeri</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            s.state === 'COMPLETED'
                              ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30'
                              : 'bg-slate-800 text-slate-400'
                          }`}
                        >
                          {s.state}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          <div className="flex items-center justify-between pt-3 border-t border-slate-800 text-xs text-slate-400">
            <span>Halaman {sessionPage} dari {sessionTotalPages}</span>
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => setSessionPage((p) => Math.max(1, p - 1))}
                disabled={sessionPage <= 1}
                className="px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-white disabled:opacity-40"
              >
                Sebelumnya
              </button>
              <button
                onClick={() => setSessionPage((p) => Math.min(sessionTotalPages, p + 1))}
                disabled={sessionPage >= sessionTotalPages}
                className="px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-white disabled:opacity-40"
              >
                Berikutnya
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 1B: KIRIM ULANG EMAIL GALERI PELANGGAN */}
      <AnimatePresence>
        {resendEmailTargetSession && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="w-full max-w-md bg-slate-900 border border-amber-500/30 rounded-2xl p-6 shadow-2xl relative"
            >
              <button
                onClick={() => setResendEmailTargetSession(null)}
                className="absolute top-4 right-4 text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>

              <h3 className="text-base font-black text-white mb-1 flex items-center gap-2">
                <Mail className="w-5 h-5 text-amber-400" />
                <span>Kirim Ulang Link Galeri 48 Jam</span>
              </h3>
              <p className="text-xs text-slate-400 mb-4">
                Sesi <strong className="text-emerald-400 font-mono">{resendEmailTargetSession.sessionCode}</strong> ({resendEmailTargetSession.kioskName})
              </p>

              <form onSubmit={handleResendSessionEmailSubmit} className="space-y-4">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">
                    Email Pelanggan Tujuan
                  </label>
                  <input
                    type="email"
                    required
                    value={resendTargetEmail}
                    onChange={(e) => setResendTargetEmail(e.target.value)}
                    placeholder="pelanggan@email.com"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-800 border border-slate-700 text-white text-xs focus:outline-none focus:border-amber-500"
                  />
                </div>

                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setResendEmailTargetSession(null)}
                    className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={isResendingSessionEmail}
                    className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black flex items-center gap-1.5"
                  >
                    {isResendingSessionEmail ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Mail className="w-3.5 h-3.5" />}
                    <span>Kirim Link Galeri</span>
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
