// frontend/src/pages/partner/tabs/PartnerKiosksTab.tsx
// Tab 4: Kiosks Fleet Management with live WS telemetry and remote control modals

import React, { useState } from 'react';
import { Printer, Edit, AlertCircle, Lock, Unlock, Zap, Power } from 'lucide-react';
import { cloudApi } from '../../../services/cloudApi';
import { formatKioskScreenLabel, type LiveBoothState } from '../../../utils/portalRealtime';
import type { AccessCodeItem, KioskItem } from '../../../types/api';
import type { ShowNotificationFn } from '../utils/partnerHelpers';
import { PartnerKioskModals } from '../components/PartnerKioskModals';

export interface PartnerKiosksTabProps {
  partnerToken: string | null;
  myKiosks: KioskItem[];
  liveBoothsById: Record<string, LiveBoothState>;
  onRefreshKiosks: () => void;
  onRefreshOperatorsAndPasses: () => void;
  onPassCreated: (pass: AccessCodeItem) => void;
  showNotification: ShowNotificationFn;
}

export const PartnerKiosksTab: React.FC<PartnerKiosksTabProps> = ({
  partnerToken,
  myKiosks,
  liveBoothsById,
  onRefreshKiosks,
  onRefreshOperatorsAndPasses,
  onPassCreated,
  showNotification,
}) => {
  // Refill / Manual Paper adjustment modal
  const [paperModalKiosk, setPaperModalKiosk] = useState<KioskItem | null>(null);
  const [paperInputSheets, setPaperInputSheets] = useState('400');
  const [isSavingPaper, setIsSavingPaper] = useState(false);

  // Remote lock modal
  const [lockKiosk, setLockKiosk] = useState<KioskItem | null>(null);
  const [lockReason, setLockReason] = useState('Pengisian ulang kertas / pemeliharaan berkala');
  const [lockForceNow, setLockForceNow] = useState(false);
  const [isLocking, setIsLocking] = useState(false);

  // Remote Reset confirmation modal
  const [resetKioskTarget, setResetKioskTarget] = useState<KioskItem | null>(null);
  const [isResettingKiosk, setIsResettingKiosk] = useState(false);

  // Remote Bypass Booth confirmation modal
  const [bypassKioskTarget, setBypassKioskTarget] = useState<KioskItem | null>(null);
  const [isBypassingKiosk, setIsBypassingKiosk] = useState(false);

  // Edit Booth Details Modal
  const [editingKiosk, setEditingKiosk] = useState<KioskItem | null>(null);
  const [editKioskName, setEditKioskName] = useState('');
  const [editKioskLocation, setEditKioskLocation] = useState('');
  const [editKioskCode, setEditKioskCode] = useState('');
  const [editKioskCapacity, setEditKioskCapacity] = useState('400');
  const [isUpdatingKiosk, setIsUpdatingKiosk] = useState(false);

  // Remote Reset (Bypass) Booth
  const handleConfirmResetKiosk = async () => {
    if (!partnerToken || !resetKioskTarget) return;
    setIsResettingKiosk(true);

    try {
      const res = await cloudApi.remoteResetPartnerKiosk(partnerToken, resetKioskTarget.id);
      if (res.success) {
        const deliveredRealtime = res.data?.deliveredRealtime;
        if (deliveredRealtime === true) {
          showNotification(
            `Reset booth [${resetKioskTarget.code}] langsung dikirim via VPS — menunggu konfirmasi booth.`
          );
        } else if (deliveredRealtime === false) {
          showNotification(
            undefined,
            undefined,
            `Status Cloud booth [${resetKioskTarget.code}] direset; booth sedang offline sehingga perintah masuk antrean RAM 15 menit.`
          );
        } else {
          showNotification(`Status Cloud booth [${resetKioskTarget.code}] berhasil dikembalikan ke standby ONLINE.`);
        }
        setResetKioskTarget(null);
        onRefreshKiosks();
      } else {
        showNotification(undefined, res.error?.message || 'Gagal mereset booth.');
      }
    } catch (e: any) {
      showNotification(undefined, e?.message || 'Koneksi gagal');
    } finally {
      setIsResettingKiosk(false);
    }
  };

  // Remote Bypass Booth (Loloskan pembayaran sesi aktif atau terbitkan PASS bypass instan)
  const handleConfirmBypassKiosk = async () => {
    if (!partnerToken || !bypassKioskTarget) return;
    setIsBypassingKiosk(true);

    try {
      const res = await cloudApi.remoteBypassPartnerKiosk(partnerToken, bypassKioskTarget.id);
      if (res.success && res.data) {
        const deliveredRealtime = res.data.deliveredRealtime;
        if (res.data.mode === 'SESSION_BYPASS' && deliveredRealtime === false) {
          showNotification(
            undefined,
            undefined,
            `Bypass sesi booth [${bypassKioskTarget.code}] tersimpan — booth sedang offline, perintah masuk antrean RAM 15 menit.`
          );
        } else {
          const baseMsg = res.data.message || `Booth [${bypassKioskTarget.code}] berhasil di-bypass.`;
          showNotification(
            res.data.mode === 'SESSION_BYPASS' && deliveredRealtime === true
              ? `${baseMsg} (Terkirim instan via VPS)`
              : baseMsg
          );
        }
        if (res.data.mode === 'PASS_CODE_GENERATED' && res.data.passCode) {
          onPassCreated({
            id: 'temp-' + Date.now(),
            code: res.data.passCode,
            type: 'SESSION',
            amount: 0,
            status: 'ACTIVE',
            expiresAt: new Date(Date.now() + 86400000).toISOString(),
            createdAt: new Date().toISOString(),
            kioskCode: bypassKioskTarget.code,
            kioskName: bypassKioskTarget.name,
            customerNote: 'Bypass Jarak Jauh Mitra',
          } as any);
        }
        setBypassKioskTarget(null);
        onRefreshKiosks();
        onRefreshOperatorsAndPasses();
      } else {
        const errMsg = !res.success ? (res as any).error?.message : 'Gagal mem-bypass booth.';
        showNotification(undefined, errMsg || 'Gagal mem-bypass booth.');
      }
    } catch (e: any) {
      showNotification(undefined, e?.message || 'Koneksi gagal');
    } finally {
      setIsBypassingKiosk(false);
    }
  };

  // Remote Lock / Maintenance Mode
  const handleToggleLockKiosk = async () => {
    if (!partnerToken || !lockKiosk) return;
    setIsLocking(true);

    try {
      const targetState = !lockKiosk.isLocked;
      const res = await cloudApi.remoteLockPartnerKiosk(
        partnerToken,
        lockKiosk.id,
        targetState,
        targetState ? lockReason : undefined,
        targetState ? lockForceNow : false
      );

      if (res.success) {
        const actionLabel = targetState ? 'DIKUNCI (Mode Pemeliharaan)' : 'DIBUKA KEMBALI';
        const deliveredRealtime = res.data?.deliveredRealtime;
        if (deliveredRealtime === true) {
          showNotification(
            `Booth [${lockKiosk.code}] ${actionLabel} — perintah terkirim instan via VPS.`
          );
        } else if (deliveredRealtime === false) {
          showNotification(
            undefined,
            undefined,
            `Booth [${lockKiosk.code}] ${actionLabel} di Cloud — booth sedang offline, diterapkan saat booth terhubung.`
          );
        } else {
          showNotification(`Booth [${lockKiosk.code}] berhasil ${actionLabel}.`);
        }
        setLockKiosk(null);
        setLockForceNow(false);
        onRefreshKiosks();
      } else {
        showNotification(undefined, res.error?.message || 'Gagal mengubah status lock booth.');
      }
    } catch (e: any) {
      showNotification(undefined, e?.message || 'Koneksi gagal');
    } finally {
      setIsLocking(false);
    }
  };

  // Save Paper Refill
  const handleSavePaper = async () => {
    if (!partnerToken || !paperModalKiosk) return;
    const sheets = parseInt(paperInputSheets, 10);
    if (isNaN(sheets) || sheets < 0) {
      showNotification(undefined, 'Jumlah lembar kertas tidak valid.');
      return;
    }

    setIsSavingPaper(true);
    try {
      const res = await cloudApi.updatePartnerKioskPaper(partnerToken, paperModalKiosk.id, sheets, true);
      if (res.success) {
        const deliveredRealtime = res.data?.deliveredRealtime;
        if (deliveredRealtime === true) {
          showNotification(
            `Sisa kertas [${paperModalKiosk.code}] diperbarui menjadi ${sheets} lembar — terkirim instan via VPS.`
          );
        } else if (deliveredRealtime === false) {
          showNotification(
            undefined,
            undefined,
            `Sisa kertas [${paperModalKiosk.code}] tersimpan (${sheets} lbr) — booth sedang offline, tersinkron saat terhubung.`
          );
        } else {
          showNotification(`Sisa kertas [${paperModalKiosk.code}] diperbarui menjadi ${sheets} lembar (Pelacakan Aktif).`);
        }
        setPaperModalKiosk(null);
        onRefreshKiosks();
      } else {
        showNotification(undefined, res.error?.message || 'Gagal memperbarui kertas.');
      }
    } catch (e: any) {
      showNotification(undefined, e?.message || 'Koneksi gagal');
    } finally {
      setIsSavingPaper(false);
    }
  };

  // Toggle Paper Tracking Option
  const handleTogglePaperTracking = async (kiosk: KioskItem) => {
    if (!partnerToken) return;
    const nextState = !kiosk.paperTrackingEnabled;
    try {
      const res = await cloudApi.updatePartnerKioskPaper(partnerToken, kiosk.id, kiosk.paperRemaining, nextState);
      if (res.success) {
        showNotification(
          nextState
            ? `Pelacakan sisa kertas pada booth [${kiosk.code}] diaktifkan.`
            : `Pelacakan sisa kertas pada booth [${kiosk.code}] dinonaktifkan (bebas cetak).`
        );
        onRefreshKiosks();
      } else {
        showNotification(undefined, res.error?.message || 'Gagal mengubah status pelacakan kertas.');
      }
    } catch (e: any) {
      showNotification(undefined, e?.message || 'Koneksi gagal');
    }
  };

  // Save Edit Booth
  const handleSaveEditKiosk = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!partnerToken || !editingKiosk) return;
    setIsUpdatingKiosk(true);

    try {
      const res = await cloudApi.updatePartnerKiosk(partnerToken, editingKiosk.id, {
        name: editKioskName.trim(),
        location: editKioskLocation.trim(),
        code: editKioskCode.trim().toUpperCase(),
        paperRollCapacity: Number(editKioskCapacity) || 400,
      });

      if (res.success) {
        showNotification(`Detail booth [${editKioskCode}] berhasil diperbarui.`);
        setEditingKiosk(null);
        onRefreshKiosks();
      } else {
        showNotification(undefined, res.error?.message || 'Gagal memperbarui booth.');
      }
    } catch (e: any) {
      showNotification(undefined, e?.message || 'Koneksi gagal');
    } finally {
      setIsUpdatingKiosk(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-black text-white flex items-center gap-2">
            <Printer className="w-5 h-5 text-emerald-400" />
            <span>Daftar Booth Mesin Mandiri ({myKiosks.length} Unit)</span>
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Kendali jarak jauh status hardware, refill kertas, darurat reset sesi, dan pemeliharaan
          </p>
        </div>
      </div>

      {myKiosks.length === 0 ? (
        <div className="backdrop-blur-xl bg-slate-900/60 border border-slate-800 rounded-2xl p-12 text-center space-y-3">
          <Printer className="w-12 h-12 text-slate-600 mx-auto" />
          <h3 className="text-sm font-bold text-white">Belum Ada Booth Ditugaskan</h3>
          <p className="text-xs text-slate-400 max-w-sm mx-auto">
            Hubungi tim Minja Super Admin untuk menghubungkan unit booth fisik ke akun mitra Anda.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {myKiosks.map((kiosk) => {
            const live = liveBoothsById[kiosk.id];
            const effectiveOnline = live
              ? Boolean(live.online)
              : kiosk.status === 'ONLINE' || kiosk.status === 'IN_SESSION' || kiosk.status === 'PRINTING';
            const effectivePaperRemaining =
              live && live.online && typeof live.paperRemaining === 'number'
                ? live.paperRemaining
                : kiosk.paperRemaining;
            const effectivePrinterStatus =
              live && live.online && live.printerStatus
                ? live.printerStatus
                : kiosk.printerStatus || 'READY';
            const effectiveCameraStatus =
              live && live.online && live.cameraStatus
                ? live.cameraStatus
                : kiosk.cameraStatus || 'READY';
            const screenMeta = formatKioskScreenLabel(
              live ? live.screen : effectiveOnline ? 'WELCOME' : 'OFFLINE'
            );
            const paperPct = Math.round((effectivePaperRemaining / (kiosk.paperRollCapacity || 400)) * 100);
            const isPaperLow = effectivePaperRemaining < 50;

            return (
              <div
                key={kiosk.id}
                className="backdrop-blur-xl bg-slate-900/60 border border-slate-800 rounded-2xl p-5 shadow-xl flex flex-col justify-between hover:border-slate-700 transition-all space-y-4"
              >
                <div>
                  {/* Header card */}
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center flex-wrap gap-1.5">
                        <span className="font-mono font-black text-xs px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">
                          {kiosk.code}
                        </span>
                        {kiosk.isLocked ? (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/10 text-rose-400 border border-rose-500/30">
                            DIKUNCI
                          </span>
                        ) : live?.online ? (
                          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                            LIVE · WS
                          </span>
                        ) : (
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              effectiveOnline
                                ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30'
                                : 'bg-slate-800 text-slate-400 border border-slate-700'
                            }`}
                          >
                            {effectiveOnline ? 'ONLINE' : 'OFFLINE'}
                          </span>
                        )}
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                            screenMeta.tone === 'active'
                              ? 'bg-cyan-500/10 text-cyan-300 border-cyan-500/30'
                              : screenMeta.tone === 'idle'
                              ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/20'
                              : 'bg-slate-800/80 text-slate-400 border-slate-700'
                          }`}
                        >
                          {screenMeta.label}
                        </span>
                      </div>
                      <h3 className="text-base font-bold text-white mt-1.5 leading-snug">{kiosk.name}</h3>
                      <p className="text-xs text-slate-400 mt-0.5">{kiosk.location || 'Lokasi belum disetel'}</p>
                    </div>

                    <button
                      onClick={() => {
                        setEditingKiosk(kiosk);
                        setEditKioskName(kiosk.name);
                        setEditKioskLocation(kiosk.location || '');
                        setEditKioskCode(kiosk.code);
                        setEditKioskCapacity(String(kiosk.paperRollCapacity || 400));
                      }}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
                      title="Edit Info Booth"
                    >
                      <Edit className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Paper Status with Optional Toggle */}
                  <div className="mt-4 p-3.5 rounded-xl bg-slate-800/40 border border-slate-800/80 space-y-2.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-300 flex items-center gap-1.5">
                        <Printer className="w-3.5 h-3.5 text-slate-400" />
                        <span>Lacak Sisa Kertas</span>
                      </span>
                      {/* Toggle Switch */}
                      <button
                        type="button"
                        onClick={() => handleTogglePaperTracking(kiosk)}
                        className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                          kiosk.paperTrackingEnabled ? 'bg-emerald-500' : 'bg-slate-700'
                        }`}
                        title={kiosk.paperTrackingEnabled ? 'Klik untuk nonaktifkan pelacakan kertas' : 'Klik untuk aktifkan pelacakan kertas'}
                      >
                        <span
                          className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-lg ring-0 transition duration-200 ease-in-out ${
                            kiosk.paperTrackingEnabled ? 'translate-x-4' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>

                    {kiosk.paperTrackingEnabled ? (
                      <>
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-[11px] text-slate-400">Sisa Lembar:</span>
                          <span className={`font-mono font-bold ${isPaperLow ? 'text-rose-400' : 'text-slate-200'}`}>
                            {effectivePaperRemaining} / {kiosk.paperRollCapacity || 400} lbr ({paperPct}%)
                          </span>
                        </div>
                        <div className="w-full bg-slate-800 h-2 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all ${
                              isPaperLow ? 'bg-rose-500' : paperPct < 30 ? 'bg-amber-500' : 'bg-emerald-500'
                            }`}
                            style={{ width: `${Math.min(100, Math.max(0, paperPct))}%` }}
                          />
                        </div>
                        {isPaperLow && (
                          <p className="text-[10px] text-rose-400 mt-1 flex items-center gap-1">
                            <AlertCircle className="w-3 h-3" />
                            <span>Kertas hampir habis! Segera isi ulang di lokasi.</span>
                          </p>
                        )}
                      </>
                    ) : (
                      <p className="text-[11px] text-slate-400 italic">
                        Nonaktif (Default) — Booth dapat mencetak tanpa peringatan stok habis.
                      </p>
                    )}
                  </div>

                  {/* Hardware Telemetry Summary */}
                  <div className="grid grid-cols-2 gap-2 mt-3 text-[11px]">
                    <div className="p-2 rounded-lg bg-slate-800/30">
                      <span className="text-slate-500 block text-[10px]">Printer</span>
                      <span className="font-bold text-slate-200">{effectivePrinterStatus}</span>
                    </div>
                    <div className="p-2 rounded-lg bg-slate-800/30">
                      <span className="text-slate-500 block text-[10px]">Kamera</span>
                      <span className="font-bold text-slate-200">{effectiveCameraStatus}</span>
                    </div>
                  </div>

                  {live?.errorSummary && live.errorSummary.trim() && (
                    <div className="mt-3 p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-200 flex items-start gap-2">
                      <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                      <span className="break-words">{live.errorSummary}</span>
                    </div>
                  )}

                  {kiosk.isLocked && kiosk.lockReason && (
                    <div className="mt-3 p-2 rounded-lg bg-rose-500/10 border border-rose-500/20 text-[11px] text-rose-300">
                      Alasan Kunci: {kiosk.lockReason}
                    </div>
                  )}
                </div>

                {/* Action buttons */}
                <div className="space-y-2 pt-3 border-t border-slate-800/80">
                  <div className="grid grid-cols-2 gap-2">
                    {kiosk.paperTrackingEnabled ? (
                      <button
                        onClick={() => {
                          setPaperModalKiosk(kiosk);
                          setPaperInputSheets(String(effectivePaperRemaining));
                        }}
                        className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold transition-all text-center"
                      >
                        Isi Ulang Kertas
                      </button>
                    ) : (
                      <button
                        onClick={() => handleTogglePaperTracking(kiosk)}
                        className="px-3 py-2 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-xs font-bold transition-all text-center"
                      >
                        Aktifkan Kertas
                      </button>
                    )}

                    <button
                      onClick={() => {
                        setLockForceNow(false);
                        setLockKiosk(kiosk);
                        setLockReason(kiosk.lockReason || 'Pemeliharaan berkala oleh Mitra');
                      }}
                      className={`px-3 py-2 rounded-xl text-xs font-bold transition-all text-center flex items-center justify-center gap-1.5 ${
                        kiosk.isLocked
                          ? 'bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                          : 'bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/30'
                      }`}
                    >
                      {kiosk.isLocked ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                      <span>{kiosk.isLocked ? 'Buka Kunci' : 'Kunci Booth'}</span>
                    </button>
                  </div>

                  {/* Buat Tiket PASS Bypass & Reset Status Cloud */}
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      onClick={() => setBypassKioskTarget(kiosk)}
                      className="py-2 px-3 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 text-slate-950 text-xs font-black transition-all flex items-center justify-center gap-1.5 shadow-md shadow-amber-500/20 cursor-pointer"
                      title="Terbitkan tiket PASS Bypass gratis (Rp 0) khusus booth ini"
                    >
                      <Zap className="w-3.5 h-3.5 fill-current" />
                      <span>PASS Bypass</span>
                    </button>
                    <button
                      onClick={() => setResetKioskTarget(kiosk)}
                      className="py-2 px-3 rounded-xl bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 text-amber-300 text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                      title="Bersihkan catatan sesi macet di Cloud dan kembalikan status ke ONLINE"
                    >
                      <Power className="w-3.5 h-3.5" />
                      <span>Reset Status</span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <PartnerKioskModals
        resetKioskTarget={resetKioskTarget}
        isResettingKiosk={isResettingKiosk}
        onCloseReset={() => setResetKioskTarget(null)}
        onConfirmReset={handleConfirmResetKiosk}
        bypassKioskTarget={bypassKioskTarget}
        isBypassingKiosk={isBypassingKiosk}
        onCloseBypass={() => setBypassKioskTarget(null)}
        onConfirmBypass={handleConfirmBypassKiosk}
        paperModalKiosk={paperModalKiosk}
        paperInputSheets={paperInputSheets}
        setPaperInputSheets={setPaperInputSheets}
        isSavingPaper={isSavingPaper}
        onClosePaper={() => setPaperModalKiosk(null)}
        onSavePaper={handleSavePaper}
        lockKiosk={lockKiosk}
        lockReason={lockReason}
        setLockReason={setLockReason}
        lockForceNow={lockForceNow}
        setLockForceNow={setLockForceNow}
        isLocking={isLocking}
        onCloseLock={() => {
          setLockKiosk(null);
          setLockForceNow(false);
        }}
        onToggleLock={handleToggleLockKiosk}
        editingKiosk={editingKiosk}
        editKioskCode={editKioskCode}
        setEditKioskCode={setEditKioskCode}
        editKioskName={editKioskName}
        setEditKioskName={setEditKioskName}
        editKioskLocation={editKioskLocation}
        setEditKioskLocation={setEditKioskLocation}
        editKioskCapacity={editKioskCapacity}
        setEditKioskCapacity={setEditKioskCapacity}
        isUpdatingKiosk={isUpdatingKiosk}
        onCloseEditKiosk={() => setEditingKiosk(null)}
        onSaveEditKiosk={handleSaveEditKiosk}
      />
    </div>
  );
};
