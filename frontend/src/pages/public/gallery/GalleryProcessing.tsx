// minja-cloud/frontend/src/pages/public/gallery/GalleryProcessing.tsx
// State 2: Sedang Diproses (Dihubungkan ke Dedicated GalleryProgressEngine di VPS)
// Menampilkan Circular SVG Ring Progress riil, Checklist Mikro dinamis, Auto-Resume saat kembali ke tab,
// Smart Recovery saat jaringan lambat / jeda polling, dan 0 double-fetch saat siap diunduh.

import React, { useEffect, useState, useRef, useCallback } from 'react';
import { formatSessionDigits } from '../../../services/sessionHelper';
import { useTheme } from '../../../contexts/ThemeContext';
import { getApiBaseUrl } from '../../../services/cloudApi';
import { buildGalleryShareUrl } from '../../../utils/galleryUrl';
import type { GalleryItem } from './GalleryReadyView';

export interface GalleryReadyPayload {
  sessionId?: string;
  sessionCode?: string;
  token?: string;
  expiresAt?: string;
  createdAt?: string;
  studioAddress?: string;
  livePhotoEnabled?: boolean;
  retentionHours?: number;
  items?: GalleryItem[];
}

export interface GalleryInitialProcessingState {
  progress?: number;
  totalFilesReceived?: number;
  currentPhaseLabel?: string;
  message?: string;
  steps?: {
    studioPhotos: StepItemState;
    frameLayouts: StepItemState;
    liveVideo: StepItemState;
  };
}

export interface GalleryProcessingProps {
  sessionId: string;
  sessionCode?: string;
  studioAddress?: string;
  token?: string;
  retentionHours?: number;
  initialState?: GalleryInitialProcessingState | null;
  onReady: (readyData?: GalleryReadyPayload) => void;
  onExpired?: () => void;
  onError?: (message: string) => void;
  onForceOpen?: () => Promise<boolean> | void;
}

export interface StepItemState {
  status: 'done' | 'processing' | 'waiting';
  label: string;
  count?: number;
}

export const GalleryProcessing: React.FC<GalleryProcessingProps> = ({
  sessionId,
  sessionCode,
  studioAddress,
  token,
  retentionHours = 48,
  initialState,
  onReady,
  onExpired,
  onError,
  onForceOpen,
}) => {
  const callbacksRef = useRef({ onReady, onExpired, onError });
  callbacksRef.current = { onReady, onExpired, onError };
  const { branding } = useTheme();
  const normalizedBrandName = /^minja\s*photo\s*booth(\s+studio)?$/i.test((branding.boothName || '').trim())
    ? 'MinjaBooth'
    : branding.boothName || 'MinjaBooth';
  const displayStudio = studioAddress || branding.studioAddress || normalizedBrandName;
  const brandFooterName = normalizedBrandName;
  const [livePhotoEnabled, setLivePhotoEnabled] = useState<boolean>(branding.livePhotoEnabled !== false);
  const currentYear = new Date().getFullYear();

  const initialPct =
    typeof initialState?.progress === 'number' && initialState.progress >= 15
      ? Math.min(99, Math.round(initialState.progress))
      : 15;

  const [progress, setProgress] = useState<number>(initialPct);
  const [displayProgress, setDisplayProgress] = useState<number>(initialPct);
  const [phaseLabel, setPhaseLabel] = useState<string>(
    initialState?.currentPhaseLabel || 'Menyiapkan Galeri'
  );
  const [message, setMessage] = useState<string>(
    initialState?.message ||
      'Mohon tunggu sebentar, file foto dan video dari photobooth sedang dikirim ke cloud.'
  );
  const [steps, setSteps] = useState<{
    studioPhotos: StepItemState;
    frameLayouts: StepItemState;
    liveVideo: StepItemState;
  }>(
    initialState?.steps || {
      studioPhotos: { status: 'processing', label: 'Lagi disiapin...', count: 0 },
      frameLayouts: { status: 'waiting', label: 'Menunggu foto...', count: 0 },
      liveVideo: { status: 'waiting', label: 'Menunggu giliran...', count: 0 },
    }
  );
  const [filesReceived, setFilesReceived] = useState<number>(
    typeof initialState?.totalFilesReceived === 'number'
      ? initialState.totalFilesReceived
      : (initialState?.steps?.studioPhotos?.count || 0) + (initialState?.steps?.frameLayouts?.count || 0)
  );

  // Single 35-second timeout menggantikan setInterval 1 Hz (0 re-render per detik!)
  const [isSlowSync, setIsSlowSync] = useState<boolean>(false);
  const [isPollingPaused, setIsPollingPaused] = useState<boolean>(false);
  const [isManualChecking, setIsManualChecking] = useState<boolean>(false);
  const [isForceOpening, setIsForceOpening] = useState<boolean>(false);
  const [networkNotice, setNetworkNotice] = useState<string | null>(null);
  const [copySuccess, setCopySuccess] = useState<boolean>(false);
  const manualRetryFnRef = useRef<(() => void) | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    setIsSlowSync(false);
    const slowTimer = setTimeout(() => {
      setIsSlowSync(true);
    }, 35_000);
    return () => clearTimeout(slowTimer);
  }, [sessionId]);

  const handleCopyLink = async () => {
    const currentUrl = sessionId
      ? buildGalleryShareUrl(sessionId, token)
      : typeof window !== 'undefined'
        ? window.location.href
        : '';
    if (!currentUrl) return;
    let copied = false;
    if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
      try {
        await navigator.clipboard.writeText(currentUrl);
        copied = true;
      } catch {
        copied = false;
      }
    }
    if (!copied && typeof document !== 'undefined') {
      try {
        const ta = document.createElement('textarea');
        ta.value = currentUrl;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        copied = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        copied = false;
      }
    }
    if (copied) {
      setCopySuccess(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopySuccess(false), 2500);
    }
  };

  // Animasi angka progres meluncur mulus (bulatkan integer agar tidak pernah osilasi tak terbatas)
  useEffect(() => {
    const targetPct = Math.round(progress);
    if (displayProgress === targetPct) return;
    const diff = targetPct - displayProgress;
    const step = diff > 0 ? 1 : -1;
    const intervalTime = Math.max(12, Math.min(40, Math.floor(400 / Math.abs(diff))));
    const timer = setTimeout(() => {
      setDisplayProgress((prev) => prev + step);
    }, intervalTime);
    return () => clearTimeout(timer);
  }, [progress, displayProgress]);

  // Auto-polling status dengan backoff progresif, in-flight guard, visibility/online auto-resume,
  // dan pemulihan eksplisit (tombol Cek Ulang) bila batas maksimum tercapai (bebas silent dead spinner).
  useEffect(() => {
    if (!sessionId) return;
    let isMounted = true;
    let resolved = false;
    let inFlight = false;
    let attemptCount = 0;
    const MAX_ATTEMPTS = 24; // ~2,5 menit total dengan backoff progresif
    let timerId: ReturnType<typeof setTimeout> | null = null;
    let readyDelayTimerId: ReturnType<typeof setTimeout> | null = null;
    let activeController: AbortController | null = null;
    let lastResumeCheckAt = 0;

    const stopPolling = () => {
      if (timerId) {
        clearTimeout(timerId);
        timerId = null;
      }
      if (readyDelayTimerId) {
        clearTimeout(readyDelayTimerId);
        readyDelayTimerId = null;
      }
      if (activeController) {
        activeController.abort();
        activeController = null;
      }
    };

    const scheduleNext = () => {
      if (!isMounted || resolved) return;
      if (attemptCount >= MAX_ATTEMPTS) {
        setIsPollingPaused(true);
        setIsSlowSync(true);
        return;
      }
      const delayMs =
        attemptCount < 4 ? 3000 : attemptCount < 10 ? 5000 : attemptCount < 16 ? 8000 : 12000;
      timerId = setTimeout(() => {
        if (!isMounted || resolved) return;
        if (typeof document !== 'undefined' && document.hidden) {
          scheduleNext();
          return;
        }
        void checkStatus(false);
      }, delayMs);
    };

    const checkStatus = async (isManual = false) => {
      if (resolved || inFlight) return;
      if (timerId) {
        clearTimeout(timerId);
        timerId = null;
      }
      inFlight = true;
      if (isManual) {
        attemptCount = 0;
        setIsPollingPaused(false);
        setIsManualChecking(true);
        setNetworkNotice(null);
      }
      attemptCount++;
      activeController = new AbortController();
      try {
        const queryToken = token ? `?token=${encodeURIComponent(token)}` : '';
        const res = await fetch(
          `${getApiBaseUrl().replace(/\/+$/, '')}/public/gallery/${encodeURIComponent(sessionId)}/status${queryToken}`,
          { signal: activeController.signal }
        );
        const data = await res.json().catch(() => null);
        if (!isMounted || resolved) return;

        if (!res.ok) {
          if (res.status === 410) {
            resolved = true;
            stopPolling();
            callbacksRef.current.onExpired?.();
            return;
          }
          if (res.status === 401 || res.status === 403 || res.status === 404 || res.status === 503) {
            resolved = true;
            stopPolling();
            callbacksRef.current.onError?.(
              data?.error?.message || 'Sesi galeri tidak ditemukan atau akses tidak valid.'
            );
            return;
          }
          setNetworkNotice('Server sedang sibuk, mencoba menyambung ulang...');
          return;
        }

        setNetworkNotice(null);

        if (data?.success && data?.data) {
          const d = data.data;

          if (d.status === 'expired') {
            resolved = true;
            stopPolling();
            callbacksRef.current.onExpired?.();
            return;
          }

          if (d.status === 'ready') {
            resolved = true;
            stopPolling();
            setProgress(100);
            if (d.steps) {
              setSteps(d.steps);
            } else {
              setSteps({
                studioPhotos: { status: 'done', label: 'Beres ✨' },
                frameLayouts: { status: 'done', label: 'Beres ✨' },
                liveVideo: { status: 'done', label: 'Beres ✨' },
              });
            }
            // Kirim payload ready langsung ke parent agar 0 request /status tambahan!
            readyDelayTimerId = setTimeout(() => {
              if (isMounted) callbacksRef.current.onReady(d);
            }, 450);
            return;
          }

          if (typeof d.livePhotoEnabled === 'boolean') {
            setLivePhotoEnabled(d.livePhotoEnabled);
          }
          if (typeof d.progress === 'number' && Number.isFinite(d.progress)) {
            setProgress((prev) => Math.max(prev, Math.min(99, Math.round(d.progress))));
          }
          if (d.currentPhaseLabel) {
            setPhaseLabel(d.currentPhaseLabel);
          }
          if (d.message) {
            setMessage(d.message);
          }
          if (d.steps && typeof d.steps === 'object') {
            setSteps((prev) => ({
              studioPhotos: d.steps.studioPhotos || prev.studioPhotos,
              frameLayouts: d.steps.frameLayouts || prev.frameLayouts,
              liveVideo: d.steps.liveVideo || prev.liveVideo,
            }));
            const counted =
              typeof d.totalFilesReceived === 'number'
                ? d.totalFilesReceived
                : (d.steps.studioPhotos?.count || 0) +
                  (d.steps.frameLayouts?.count || 0) +
                  (d.steps.liveVideo?.count || 0);
            setFilesReceived(counted);
          } else if (typeof d.totalFilesReceived === 'number') {
            setFilesReceived(d.totalFilesReceived);
          }
        }
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          console.warn('[GalleryProcessing] Polling error:', err);
          if (isMounted) {
            setNetworkNotice('Koneksi internet sempat terputus. Mencoba ulang otomatis...');
          }
        }
      } finally {
        inFlight = false;
        activeController = null;
        if (isMounted) {
          setIsManualChecking(false);
          if (!resolved) {
            scheduleNext();
          }
        }
      }
    };

    manualRetryFnRef.current = () => {
      void checkStatus(true);
    };

    // Segera cek ulang saat pengguna kembali ke tab browser (dibatasi cooldown 3 dtk agar tidak membanjiri server)
    const handleResumeCheck = () => {
      if (!isMounted || resolved) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      const now = Date.now();
      if (now - lastResumeCheckAt < 3000) return;
      lastResumeCheckAt = now;
      void checkStatus(true);
    };

    document.addEventListener('visibilitychange', handleResumeCheck);
    window.addEventListener('online', handleResumeCheck);

    void checkStatus(false);

    return () => {
      isMounted = false;
      manualRetryFnRef.current = null;
      document.removeEventListener('visibilitychange', handleResumeCheck);
      window.removeEventListener('online', handleResumeCheck);
      stopPolling();
    };
  }, [sessionId, token]);

  const handleManualCheckNow = useCallback(() => {
    manualRetryFnRef.current?.();
  }, []);

  const handleForceOpenClick = useCallback(async () => {
    if (isForceOpening) return;
    if (!onForceOpen) {
      onReady();
      return;
    }
    setIsForceOpening(true);
    try {
      const opened = await onForceOpen();
      if (opened === false) {
        setNetworkNotice('Berkas foto masih dalam antrean unggah dari booth. Mohon tunggu beberapa detik lagi.');
      }
    } finally {
      setIsForceOpening(false);
    }
  }, [isForceOpening, onForceOpen, onReady]);

  const hasPartialFiles =
    filesReceived > 0 ||
    steps?.studioPhotos?.status === 'done' ||
    steps?.frameLayouts?.status === 'done';

  // Circumference 2 * PI * 26 ≈ 163.36
  const strokeOffset = 163.36 - (163.36 * displayProgress) / 100;

  const renderStepIcon = (status: 'done' | 'processing' | 'waiting') => {
    if (status === 'done') {
      return (
        <div className="w-5 h-5 rounded-full bg-emerald-500/15 text-emerald-600 flex items-center justify-center shrink-0">
          <span className="material-symbols-outlined text-[14px]">check</span>
        </div>
      );
    }
    if (status === 'processing') {
      return (
        <div className="w-5 h-5 rounded-full bg-[#e1e0ff] text-[#4648d4] flex items-center justify-center shrink-0">
          <span className={`material-symbols-outlined text-[14px] ${isPollingPaused ? '' : 'animate-spin'}`}>
            {isPollingPaused ? 'pause' : 'sync'}
          </span>
        </div>
      );
    }
    return (
      <div className="w-5 h-5 rounded-full bg-zinc-200/70 text-zinc-400 flex items-center justify-center shrink-0">
        <span className="material-symbols-outlined text-[12px]">schedule</span>
      </div>
    );
  };

  const renderStepBadge = (status: 'done' | 'processing' | 'waiting', label: string) => {
    if (status === 'done') {
      return <span className="text-[11px] text-emerald-600 font-semibold">{label}</span>;
    }
    if (status === 'processing') {
      return <span className="text-[11px] text-[#4648d4] font-bold">{label}</span>;
    }
    return <span className="text-[11px] text-zinc-400 font-medium">{label}</span>;
  };

  return (
    <div className="w-full max-w-md mx-auto space-y-4 animate-in fade-in duration-300">
      {/* Info Sesi & Lokasi Booth Singkat */}
      <div className="flex items-center justify-between px-1 pt-1">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-8 h-8 rounded-full bg-[#eeedf7] flex items-center justify-center shrink-0">
            <span className="material-symbols-outlined text-[18px] text-[#47464b]">storefront</span>
          </div>
          <div className="flex flex-col min-w-0">
            <span className="text-[14px] tracking-tight text-[#1a1b22] truncate font-semibold">
              {displayStudio}
            </span>
            <span className="text-[12px] text-[#47464b] font-['JetBrains_Mono']">
              Sesi #{sessionCode ? sessionCode.replace(/^#+/, '') : formatSessionDigits(sessionId)}
            </span>
          </div>
        </div>
        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#e1e0ff] text-[#07006c] shrink-0">
          <span className={`w-1.5 h-1.5 rounded-full bg-[#4648d4] ${isPollingPaused ? '' : 'animate-pulse'}`}></span>
          <span className="text-[11px] font-semibold">
            {isPollingPaused ? 'Menunggu Ulang' : phaseLabel}
          </span>
        </div>
      </div>

      {/* Hero Card: Status Utama Ringkas & Progres Bersih */}
      <div className="bg-white rounded-2xl p-4 shadow-sm relative overflow-hidden flex flex-col space-y-4 border border-zinc-200/80">
        <div className="flex items-center justify-between gap-3">
          <div className="flex-1 space-y-1">
            <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#e1e0ff] text-[#07006c]">
              <span className="material-symbols-outlined text-[13px]">auto_awesome</span>
              <span className="text-[10px] font-semibold uppercase tracking-wider font-['JetBrains_Mono']">
                {phaseLabel}
              </span>
            </div>
            <h1 className="text-[18px] sm:text-[20px] font-bold text-[#1a1b22] pt-0.5 leading-tight">
              {livePhotoEnabled ? 'Foto & videomu hampir siap ✨' : 'Fotomu hampir siap ✨'}
            </h1>
            <p className="text-[12px] text-[#47464b] leading-relaxed">
              {networkNotice || message}
            </p>
          </div>
          <div className="relative w-16 h-16 shrink-0 flex items-center justify-center">
            <svg className="w-16 h-16 transform -rotate-90" viewBox="0 0 64 64">
              <circle
                className="text-[#eeedf7]"
                cx="32"
                cy="32"
                fill="none"
                r="26"
                stroke="currentColor"
                strokeWidth="4.5"
              />
              <circle
                className="text-[#4648d4] stroke-current transition-all duration-700 ease-out"
                cx="32"
                cy="32"
                fill="none"
                r="26"
                stroke="currentColor"
                strokeDasharray="163.36"
                strokeDashoffset={strokeOffset}
                strokeLinecap="round"
                strokeWidth="4.5"
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
              <span className="text-[13px] font-bold text-[#1a1b22] leading-none font-['JetBrains_Mono']">
                {displayProgress}%
              </span>
              <span className="text-[8px] text-[#47464b] uppercase mt-0.5 font-semibold">
                {isPollingPaused ? 'jeda' : 'proses'}
              </span>
            </div>
          </div>
        </div>

        {/* Checklist Progres Riil Terhubung ke Backend Engine */}
        <div className="space-y-1 bg-[#f4f2fd] p-3 rounded-xl">
          <div className="flex items-center gap-2 py-0.5">
            {renderStepIcon(steps?.studioPhotos?.status || 'processing')}
            <span className="flex-1 text-[13px] font-medium text-[#1a1b22]">📸 Foto hasil studio</span>
            {renderStepBadge(steps?.studioPhotos?.status || 'processing', steps?.studioPhotos?.label || 'Lagi disiapin...')}
          </div>
          <div className="flex items-center gap-2 py-0.5">
            {renderStepIcon(steps?.frameLayouts?.status || 'waiting')}
            <span className="flex-1 text-[13px] font-medium text-[#1a1b22]">🖼️ Pasang bingkai foto</span>
            {renderStepBadge(steps?.frameLayouts?.status || 'waiting', steps?.frameLayouts?.label || 'Menunggu...')}
          </div>
          {livePhotoEnabled && (
            <div className="flex items-center gap-2 py-0.5">
              {renderStepIcon(steps?.liveVideo?.status || 'waiting')}
              <span className="flex-1 text-[13px] font-medium text-[#1a1b22]">🎬 Klip video momen seru</span>
              {renderStepBadge(steps?.liveVideo?.status || 'waiting', steps?.liveVideo?.label || 'Menunggu...')}
            </div>
          )}
        </div>
      </div>

      {/* SMART CIRCUIT BREAKER: Bantuan saat Jaringan Lambat (> 35 dtk) atau Polling Dijeda (~2,5 mnt) */}
      {(isSlowSync || isPollingPaused) && (
        <div className="bg-amber-50/95 border border-amber-300/90 rounded-2xl p-4 space-y-3 animate-in fade-in slide-in-from-bottom-2 duration-300 text-left shadow-sm">
          <div className="flex items-start gap-2.5">
            <div className="w-8 h-8 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center shrink-0 mt-0.5">
              <span className="material-symbols-outlined text-[18px]">
                {isPollingPaused ? 'refresh' : 'wifi_tethering_error'}
              </span>
            </div>
            <div className="flex-1">
              <h4 className="text-[13px] font-bold text-amber-900 leading-snug">
                {isPollingPaused
                  ? 'Pengecekan Otomatis Dijeda Sementara'
                  : 'Sinkronisasi Membutuhkan Waktu'}
              </h4>
              <p className="text-[11.5px] text-amber-800/90 leading-relaxed mt-0.5">
                {hasPartialFiles
                  ? 'Sebagian foto sudah berhasil masuk! Anda bisa langsung membuka foto yang tersedia sekarang atau menunggu video selesai.'
                  : `Koneksi di mesin booth sedang lambat dan berkas masih antre diunggah. Tenang, foto tersimpan aman ${retentionHours} jam — ketuk Cek Ulang atau simpan link sesi.`}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 pt-0.5">
            {hasPartialFiles ? (
              <button
                type="button"
                disabled={isForceOpening}
                onClick={handleForceOpenClick}
                className="h-10 px-3 rounded-xl bg-amber-600 hover:bg-amber-700 active:scale-95 transition-all text-white text-[12px] font-bold flex items-center justify-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-70"
              >
                <span className={`material-symbols-outlined text-[16px] ${isForceOpening ? 'animate-spin' : ''}`}>
                  {isForceOpening ? 'progress_activity' : 'visibility'}
                </span>
                <span>{isForceOpening ? 'Membuka...' : 'Buka Foto Masuk'}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleManualCheckNow}
                disabled={isManualChecking}
                className="h-10 px-3 rounded-xl bg-amber-600 hover:bg-amber-700 active:scale-95 transition-all text-white text-[12px] font-bold flex items-center justify-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-70"
              >
                <span className={`material-symbols-outlined text-[16px] ${isManualChecking ? 'animate-spin' : ''}`}>
                  refresh
                </span>
                <span>{isManualChecking ? 'Mengecek...' : 'Cek Ulang Sekarang'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleCopyLink}
              className="h-10 px-3 rounded-xl bg-white hover:bg-amber-100/60 active:scale-95 transition-all border border-amber-300 text-amber-900 text-[12px] font-bold flex items-center justify-center gap-1.5 cursor-pointer shadow-sm"
            >
              <span className="material-symbols-outlined text-[16px]">
                {copySuccess ? 'check_circle' : 'content_copy'}
              </span>
              <span>{copySuccess ? 'Tersalin ✓' : 'Simpan Link Sesi'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Kartu Panduan Selagi Menunggu */}
      <div className="bg-[#f4f2fd] rounded-2xl p-4 space-y-2 border border-zinc-200/80">
        <div className="flex items-center gap-1.5">
          <span className="material-symbols-outlined text-[18px] text-[#1a1b22]">tips_and_updates</span>
          <h2 className="text-[13px] font-bold text-[#1a1b22]">💡 Petunjuk di Booth:</h2>
        </div>
        <div className="flex items-start gap-2.5 bg-white p-3 rounded-xl border border-zinc-100 shadow-sm">
          <div className="w-6 h-6 rounded-full bg-[#eeedf7] text-[#1a1b22] flex items-center justify-center shrink-0 mt-0.5">
            <span className="material-symbols-outlined text-[14px] text-[#47464b]">print</span>
          </div>
          <div className="flex-1">
            <p className="text-[12px] font-semibold text-[#1a1b22]">🖨️ Ambil cetakan foto fisik Anda</p>
            <p className="text-[11.5px] text-[#47464b] leading-relaxed mt-0.5">
              Kertas foto keluar dari dispenser bawah mesin booth dalam ~30 detik. Tetap di halaman ini untuk mengunduh versi digital.
            </p>
          </div>
        </div>
      </div>

      {/* Informasi Penyimpanan Dinamis */}
      <div className="p-3 rounded-xl bg-white border border-zinc-200/80 flex items-center gap-2.5 shadow-sm">
        <span className="material-symbols-outlined text-[18px] text-[#47464b] shrink-0">lock_clock</span>
        <p className="text-[11px] text-[#47464b] leading-tight">
          <span className="font-semibold text-[#1a1b22]">⏳ Penyimpanan Aman {retentionHours} Jam:</span> Seluruh file foto &amp; video dapat diunduh tanpa batas sebelum dihapus otomatis.
        </p>
      </div>

      {/* Footer Minimalis */}
      <div className="py-2 text-center flex flex-col items-center justify-center space-y-1">
        <div className="w-full h-px bg-zinc-200/80 mb-3"></div>
        <span className="text-[10px] text-[#47464b] opacity-75 font-['JetBrains_Mono']">
          © {currentYear} {brandFooterName} • SELF-SERVE BOOTH
        </span>
      </div>
    </div>
  );
};
