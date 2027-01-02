// frontend/src/pages/operator/tabs/OperatorReprintTab.tsx
// Tab 3: Sesi Terakhir, Galeri 48 Jam & Cetak Ulang Darurat (Reprint Confirmation Modal + Resend Email Modal)

import React, { useState, useEffect, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Loader2,
  Clock,
  RotateCcw,
  Check,
  FileImage,
  Search,
  Mail,
  ExternalLink,
  Link2,
} from 'lucide-react';
import { cloudApi } from '../../../services/cloudApi';
import { copyToClipboard } from '../../../utils/clipboard';
import type { RecentSessionItem } from '../../../types/api';
import {
  formatRupiah,
  formatWibDateTime,
  type OperatorStatusMessage,
} from '../utils/operatorHelpers';

export interface OperatorReprintTabProps {
  operatorToken: string | null;
  kioskStatus: any;
  recentSessions: RecentSessionItem[];
  onStatusMessage: (msg: OperatorStatusMessage | null) => void;
  onTransientStatusMessage: (msg: OperatorStatusMessage) => void;
  onRefreshData: (silent?: boolean, force?: boolean) => void;
}

export const OperatorReprintTab: React.FC<OperatorReprintTabProps> = ({
  operatorToken,
  kioskStatus,
  recentSessions,
  onStatusMessage,
  onTransientStatusMessage,
  onRefreshData,
}) => {
  const [sessionSearchQuery, setSessionSearchQuery] = useState('');
  const [copiedSessionId, setCopiedSessionId] = useState<string | null>(null);

  // Emergency Reprint Modal
  const [selectedSessionForReprint, setSelectedSessionForReprint] = useState<RecentSessionItem | null>(null);
  const [reprintCopies, setReprintCopies] = useState(1);
  const [reprintReason, setReprintReason] = useState('Kertas macet / Paper Jam');
  const [isReprinting, setIsReprinting] = useState(false);

  // Resend Email Modal
  const [sessionToEmail, setSessionToEmail] = useState<RecentSessionItem | null>(null);
  const [resendEmailInput, setResendEmailInput] = useState('');
  const [isSendingEmail, setIsSendingEmail] = useState(false);

  // Escape key handler preserving original priority (Reprint modal -> Email modal)
  useEffect(() => {
    if (!selectedSessionForReprint && !sessionToEmail) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (selectedSessionForReprint && !isReprinting) {
        setSelectedSessionForReprint(null);
      } else if (sessionToEmail && !isSendingEmail) {
        setSessionToEmail(null);
        setResendEmailInput('');
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedSessionForReprint, isReprinting, sessionToEmail, isSendingEmail]);

  const filteredRecentSessions = useMemo(() => {
    const q = sessionSearchQuery.toLowerCase().trim();
    if (!q) return recentSessions;
    return recentSessions.filter(
      (s) =>
        s.sessionCode?.toLowerCase().includes(q) ||
        s.orderId?.toLowerCase().includes(q) ||
        s.customerName?.toLowerCase().includes(q) ||
        s.customerEmail?.toLowerCase().includes(q) ||
        s.packageName?.toLowerCase().includes(q) ||
        s.id.toLowerCase().includes(q)
    );
  }, [recentSessions, sessionSearchQuery]);

  const handleCopyGalleryLink = async (session: RecentSessionItem) => {
    if (!session.galleryUrl) return;
    const ok = await copyToClipboard(session.galleryUrl);
    if (ok) {
      setCopiedSessionId(session.id);
      onStatusMessage({
        type: 'success',
        text: `Link galeri 48 jam sesi ${session.sessionCode} berhasil disalin!`,
      });
      setTimeout(() => setCopiedSessionId((prev) => (prev === session.id ? null : prev)), 2500);
    }
  };

  const handleConfirmResendEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sessionToEmail || !operatorToken) return;
    const cleanEmail = resendEmailInput.trim();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      onStatusMessage({ type: 'error', text: 'Masukkan alamat email pelanggan yang valid.' });
      return;
    }
    setIsSendingEmail(true);
    try {
      const res = await cloudApi.operatorResendSessionEmail(operatorToken, sessionToEmail.id, cleanEmail);
      if (res.success) {
        onStatusMessage({
          type: 'success',
          text: res.data.message || `Link galeri 48 jam berhasil dikirim ke ${cleanEmail}`,
        });
        setSessionToEmail(null);
        setResendEmailInput('');
      } else {
        onStatusMessage({
          type: 'error',
          text: res.error.message || 'Gagal mengirim ulang email galeri.',
        });
      }
    } catch (err: any) {
      onStatusMessage({
        type: 'error',
        text: err?.message || 'Gagal mengirim ulang email galeri.',
      });
    } finally {
      setIsSendingEmail(false);
    }
  };

  const handleExecuteReprint = async () => {
    if (!selectedSessionForReprint || !operatorToken) return;
    if (kioskStatus?.isLocked) {
      const proceed = window.confirm(
        `Booth sedang DIKUNCI (${kioskStatus.lockReason || 'Maintenance'}). Tetap kirim perintah cetak ulang ke antrean booth?`
      );
      if (!proceed) return;
    }
    setIsReprinting(true);
    try {
      const res = await cloudApi.operatorReprintSession(
        operatorToken,
        selectedSessionForReprint.id,
        reprintCopies,
        reprintReason
      );

      if (res.success) {
        const deliveredRealtime = res.data?.deliveredRealtime;
        if (deliveredRealtime === true) {
          onTransientStatusMessage({
            type: 'success',
            text: `Perintah cetak ulang langsung dikirim ke booth — menunggu konfirmasi printer... (${selectedSessionForReprint.customerName || selectedSessionForReprint.sessionCode || 'Sesi'}, ${reprintCopies} lbr)`,
          });
        } else if (deliveredRealtime === false) {
          onTransientStatusMessage({
            type: 'info',
            text: `Booth sedang offline — perintah cetak masuk antrean RAM 15 menit (${selectedSessionForReprint.customerName || selectedSessionForReprint.sessionCode || 'Sesi'}, ${reprintCopies} lbr).`,
          });
        } else {
          onStatusMessage({
            type: 'success',
            text: `Perintah cetak ulang untuk ${selectedSessionForReprint.customerName || selectedSessionForReprint.sessionCode || 'Sesi'} (${reprintCopies} lembar) berhasil dikirim ke printer booth!`,
          });
        }
        setSelectedSessionForReprint(null);
        onRefreshData(true, false);
      } else {
        onStatusMessage({
          type: 'error',
          text: res.error.message || 'Gagal memicu cetak ulang.',
        });
      }
    } catch (err: any) {
      onStatusMessage({
        type: 'error',
        text: err?.message || 'Gagal memicu cetak ulang.',
      });
    } finally {
      setIsReprinting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-white flex items-center gap-2">
            <RotateCcw className="w-5 h-5 text-amber-400" />
            <span>Sesi Terakhir, Galeri 48 Jam & Cetak Ulang Darurat</span>
          </h2>
          <p className="text-xs text-slate-400">
            Bantu pelanggan cetak ulang saat kertas macet atau kirim ulang link galeri 48 jam
          </p>
        </div>
        <div className="flex items-center gap-2 w-full sm:w-auto">
          <div className="relative flex-1 sm:w-64">
            <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={sessionSearchQuery}
              onChange={(e) => setSessionSearchQuery(e.target.value)}
              placeholder="Cari sesi, paket, catatan, email..."
              className="w-full pl-9 pr-3 py-2 rounded-xl bg-white/[0.04] border border-white/10 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400 transition"
            />
          </div>
          <span className="text-xs text-slate-400 font-mono shrink-0">
            {filteredRecentSessions.length}/{recentSessions.length}
          </span>
        </div>
      </div>

      {filteredRecentSessions.length === 0 ? (
        <div className="p-8 text-center rounded-2xl bg-white/[0.02] border border-white/10 text-slate-400 text-xs">
          {recentSessions.length === 0
            ? 'Belum ada data sesi foto tersimpan di booth ini.'
            : 'Tidak ada sesi yang cocok dengan kata kunci pencarian.'}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredRecentSessions.map((session) => (
            <div
              key={session.id}
              className="p-4 rounded-2xl bg-[#0E131F]/90 border border-white/10 shadow-lg flex flex-col justify-between hover:border-amber-500/30 transition group"
            >
              <div>
                {/* Thumbnail Preview */}
                <div className="w-full h-44 rounded-xl bg-slate-900 overflow-hidden relative border border-white/5 flex items-center justify-center mb-3">
                  {session.finalPhotoUrl || session.printPreviewUrl || session.templateThumbnail ? (
                    <img
                      src={(session.finalPhotoUrl || session.printPreviewUrl || session.templateThumbnail) as string}
                      alt="Hasil Sesi"
                      className="w-full h-full object-contain"
                      loading="lazy"
                      onError={(e) => {
                        const target = e.currentTarget;
                        if (session.templateThumbnail && target.src !== session.templateThumbnail) {
                          target.src = session.templateThumbnail;
                        } else {
                          target.style.display = 'none';
                          const fallbackEl = target.parentElement?.querySelector('.fallback-placeholder');
                          if (fallbackEl) (fallbackEl as HTMLElement).style.display = 'flex';
                        }
                      }}
                    />
                  ) : null}
                  <div
                    className="fallback-placeholder flex-col items-center text-slate-500 text-xs gap-1"
                    style={{ display: (session.finalPhotoUrl || session.printPreviewUrl || session.templateThumbnail) ? 'none' : 'flex' }}
                  >
                    <FileImage className="w-8 h-8 opacity-40" />
                    <span>Soft file di server</span>
                  </div>
                  <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-slate-950/80 backdrop-blur-md text-[10px] font-mono text-amber-300 font-bold border border-white/10">
                    {session.packageName || 'Paket Foto'}
                  </span>
                  {session.galleryUrl && (
                    <span className="absolute top-2 right-2 px-2 py-0.5 rounded-md bg-emerald-500/20 backdrop-blur-md text-[10px] font-bold text-emerald-300 border border-emerald-500/30">
                      Galeri 48j
                    </span>
                  )}
                </div>

                {/* Session Details */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-mono text-slate-300 text-[11px] font-bold select-all">
                      {session.sessionCode || (session.orderId || session.id).slice(-8)}
                    </span>
                    <span className="text-[10px] text-slate-400 flex items-center gap-1 font-mono">
                      <Clock className="w-3 h-3 text-slate-400" />
                      {formatWibDateTime(session.createdAt)}
                    </span>
                  </div>

                  <div className="flex items-center justify-between text-xs pt-1">
                    <span className="text-slate-300 font-semibold truncate max-w-[150px]">
                      {session.customerName || 'Pelanggan Booth'}
                    </span>
                    <span className="text-emerald-400 font-bold font-mono">
                      {formatRupiah(session.totalAmount || 0)}
                    </span>
                  </div>

                  {session.customerEmail && (
                    <div className="text-[11px] text-sky-300/90 truncate flex items-center gap-1 pt-0.5">
                      <Mail className="w-3 h-3 shrink-0" />
                      <span className="truncate">{session.customerEmail}</span>
                    </div>
                  )}
                </div>
              </div>

              <div className="mt-3 space-y-2">
                {/* Galeri 48 Jam Quick Actions */}
                {session.galleryUrl && (
                  <div className="grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleCopyGalleryLink(session)}
                      className="py-1.5 px-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-slate-200 border border-white/10 text-[11px] font-semibold transition flex items-center justify-center gap-1"
                      title="Salin Link Galeri 48 Jam"
                    >
                      {copiedSessionId === session.id ? (
                        <Check className="w-3 h-3 text-emerald-400" />
                      ) : (
                        <Link2 className="w-3 h-3 text-sky-400" />
                      )}
                      <span>{copiedSessionId === session.id ? 'Disalin' : 'Link'}</span>
                    </button>
                    <a
                      href={session.galleryUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="py-1.5 px-2 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border border-sky-500/30 text-[11px] font-semibold transition flex items-center justify-center gap-1"
                      title="Buka Galeri 48 Jam"
                    >
                      <ExternalLink className="w-3 h-3" />
                      <span>Buka</span>
                    </a>
                    <button
                      type="button"
                      onClick={() => {
                        setSessionToEmail(session);
                        setResendEmailInput(session.customerEmail || '');
                      }}
                      className="py-1.5 px-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 text-[11px] font-semibold transition flex items-center justify-center gap-1"
                      title="Kirim Ulang Link Galeri ke Email Pelanggan"
                    >
                      <Mail className="w-3 h-3" />
                      <span>Email</span>
                    </button>
                  </div>
                )}

                <button
                  onClick={() => {
                    setSelectedSessionForReprint(session);
                    setReprintCopies(Math.max(1, Math.min(4, session.copies || session.totalPrints || 1)));
                  }}
                  className="w-full py-2 px-3 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 active:scale-95 text-amber-300 border border-amber-500/30 text-xs font-bold transition flex items-center justify-center gap-1.5 shadow-sm"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Cetak Ulang Sesi Ini</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* MODAL: KONFIRMASI CETAK ULANG (EMERGENCY REPRINT) */}
      <AnimatePresence>
        {selectedSessionForReprint && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="w-full max-w-sm p-6 rounded-3xl bg-[#0E131F] border border-white/15 shadow-2xl text-left"
            >
              <div className="flex items-center gap-2.5 mb-3">
                <div className="w-10 h-10 rounded-xl bg-amber-500/20 text-amber-300 flex items-center justify-center">
                  <RotateCcw className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">Cetak Ulang Sesi Foto</h3>
                  <p className="text-xs text-slate-400">Kirim ulang lembar cetak ke printer fisik</p>
                </div>
              </div>

              {/* Photo Preview Mini */}
              {(selectedSessionForReprint.finalPhotoUrl || selectedSessionForReprint.printPreviewUrl || selectedSessionForReprint.templateThumbnail) && (
                <div className="w-full h-36 rounded-xl bg-slate-900 border border-white/10 overflow-hidden mb-3 flex items-center justify-center">
                  <img
                    src={(selectedSessionForReprint.finalPhotoUrl || selectedSessionForReprint.printPreviewUrl || selectedSessionForReprint.templateThumbnail) as string}
                    alt="Preview"
                    className="w-full h-full object-contain"
                    onError={(e) => {
                      const target = e.currentTarget;
                      if (selectedSessionForReprint.templateThumbnail && target.src !== selectedSessionForReprint.templateThumbnail) {
                        target.src = selectedSessionForReprint.templateThumbnail;
                      } else {
                        target.style.display = 'none';
                      }
                    }}
                  />
                </div>
              )}

              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">Jumlah Lembar Cetak</label>
                  <select
                    value={reprintCopies}
                    onChange={(e) => setReprintCopies(parseInt(e.target.value, 10))}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-900 border border-white/10 text-white text-xs focus:outline-none focus:border-amber-400 transition"
                  >
                    <option value={1}>1 Lembar Cetak</option>
                    <option value={2}>2 Lembar Cetak</option>
                    <option value={3}>3 Lembar Cetak</option>
                    <option value={4}>4 Lembar Cetak</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">Alasan Cetak Ulang</label>
                  <select
                    value={reprintReason}
                    onChange={(e) => setReprintReason(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-900 border border-white/10 text-white text-xs focus:outline-none focus:border-amber-400 transition"
                  >
                    <option value="Kertas macet / Paper Jam">Kertas macet / Paper Jam</option>
                    <option value="Hasil cetak bergaris / pudar">Hasil cetak bergaris / pudar</option>
                    <option value="Kertas habis di tengah sesi">Kertas habis di tengah sesi</option>
                    <option value="Permintaan pelanggan langsung">Permintaan pelanggan langsung</option>
                  </select>
                </div>

                <div className="flex items-center gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setSelectedSessionForReprint(null)}
                    className="flex-1 py-2.5 rounded-xl bg-white/[0.06] text-slate-300 text-xs font-semibold"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    disabled={isReprinting}
                    onClick={handleExecuteReprint}
                    className="flex-1 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold transition disabled:opacity-50 flex items-center justify-center gap-1.5"
                  >
                    {isReprinting ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <span>Cetak Sekarang</span>
                    )}
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* MODAL: KIRIM ULANG EMAIL GALERI 48 JAM */}
      <AnimatePresence>
        {sessionToEmail && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="w-full max-w-sm p-6 rounded-3xl bg-[#0E131F] border border-emerald-500/30 shadow-2xl text-left"
            >
              <div className="flex items-center gap-2.5 mb-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center">
                  <Mail className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">Kirim Ulang Galeri 48 Jam</h3>
                  <p className="text-xs text-slate-400 font-mono">Sesi {sessionToEmail.sessionCode}</p>
                </div>
              </div>

              <form onSubmit={handleConfirmResendEmail} className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">
                    Email Tujuan Pelanggan
                  </label>
                  <input
                    type="email"
                    required
                    placeholder="contoh@email.com"
                    value={resendEmailInput}
                    onChange={(e) => setResendEmailInput(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-white/[0.06] border border-white/10 text-white text-xs focus:outline-none focus:border-emerald-400 transition"
                  />
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setSessionToEmail(null)}
                    className="flex-1 py-2.5 rounded-xl bg-white/[0.06] text-slate-300 text-xs font-semibold"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={isSendingEmail}
                    className="flex-1 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold transition disabled:opacity-50 flex items-center justify-center gap-1.5"
                  >
                    {isSendingEmail ? <Loader2 className="w-4 h-4 animate-spin" /> : <span>Kirim Email</span>}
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
