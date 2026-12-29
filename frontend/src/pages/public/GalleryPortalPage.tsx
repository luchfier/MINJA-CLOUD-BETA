// minja-cloud/frontend/src/pages/public/GalleryPortalPage.tsx
// Halaman Utama Portal Galeri Foto Pelanggan (gallery.minja.my.id)
// Dibuat 1:1 Presisi dari Desain Resmi Stitch Lumina Studio Engine (Project 13241664617056403135)
// Mengatur 4 Siklus Hidup:
// 1. Input Sesi (PASS-XXXX 4 Digit) -> 2. Sedang Diproses (Circular Ring) -> 3. File Siap Unduh (3 Edisi Frame, Single Cut, Live Video) -> 4. Kedaluwarsa (48 Jam)

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useTheme } from '../../contexts/ThemeContext';
import { getApiBaseUrl } from '../../services/cloudApi';
import { DEFAULT_PAGE_BUILDER_GALLERY } from '../../types/pageBuilder';
import { formatSessionDigits } from '../../services/sessionHelper';
import { GallerySessionInput } from './gallery/GallerySessionInput';
import {
  GalleryProcessing,
  type GalleryInitialProcessingState,
  type GalleryReadyPayload,
} from './gallery/GalleryProcessing';
import { GalleryReadyView, GalleryItem } from './gallery/GalleryReadyView';
import { GalleryExpired } from './gallery/GalleryExpired';
import { GalleryUnlocking } from './gallery/GalleryUnlocking';

type GalleryViewState = 'input' | 'unlocking' | 'processing' | 'ready' | 'expired';

function safeDecodeSegment(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function getGalleryResetPath(): string {
  if (typeof window === 'undefined') return '/';
  return window.location.hostname.toLowerCase().startsWith('gallery.') ? '/' : '/gallery';
}

function syncSessionAddressBar(sId: string, tok: string): void {
  if (typeof window === 'undefined' || !sId) return;
  const targetUrl = `/s/${encodeURIComponent(sId)}${tok ? `?token=${encodeURIComponent(tok)}` : ''}`;
  if (`${window.location.pathname}${window.location.search}` !== targetUrl) {
    window.history.replaceState(null, '', targetUrl);
  }
}

function normalizeGalleryBrandWordmark(raw?: string | null): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return 'MinjaBooth';
  if (/^minja\s*photo\s*booth(\s+studio)?$/i.test(trimmed)) {
    return 'MinjaBooth';
  }
  return trimmed;
}

function resolveSafeHeaderBackground(hexOrColor?: string): string {
  const raw = (hexOrColor || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(raw)) {
    return `${raw}EB`;
  }
  return 'rgba(251, 248, 255, 0.92)';
}

function fetchWithTimeout(
  url: string,
  init: RequestInit | undefined,
  timeoutMs: number,
  externalController?: AbortController
): Promise<Response> {
  const controller = externalController || new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(url, { ...init, signal: controller.signal }).finally(() => {
    clearTimeout(timer);
  });
}

export const GalleryPortalPage: React.FC = () => {
  const { branding } = useTheme();
  const builderGallery: any = branding.pageBuilderGallery || DEFAULT_PAGE_BUILDER_GALLERY;

  // Inisialisasi State: Jika URL memiliki parameter sesi (direct link / QR), langsung masuk ke 'unlocking' (Zero Input Flash)
  const [viewState, setViewState] = useState<GalleryViewState>(() => {
    if (typeof window === 'undefined') return 'input';
    const pathname = window.location.pathname;
    const searchParams = new URLSearchParams(window.location.search);
    const sessionMatch = pathname.match(/^\/(?:s|gallery)\/([^/?#]+)/i);
    const hasSession = Boolean(sessionMatch || searchParams.get('session'));
    return hasSession ? 'unlocking' : 'input';
  });

  const [sessionId, setSessionId] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    const pathname = window.location.pathname;
    const searchParams = new URLSearchParams(window.location.search);
    const sessionMatch = pathname.match(/^\/(?:s|gallery)\/([^/?#]+)/i);
    return sessionMatch ? safeDecodeSegment(sessionMatch[1]) : searchParams.get('session') || '';
  });

  const [sessionCode, setSessionCode] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    const pathname = window.location.pathname;
    const searchParams = new URLSearchParams(window.location.search);
    const sessionMatch = pathname.match(/^\/(?:s|gallery)\/([^/?#]+)/i);
    const raw = sessionMatch ? safeDecodeSegment(sessionMatch[1]) : searchParams.get('session') || '';
    return raw ? formatSessionDigits(raw) : '';
  });

  const [token, setToken] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    const searchParams = new URLSearchParams(window.location.search);
    return searchParams.get('token') || '';
  });

  const [expiresAt, setExpiresAt] = useState<string>('');
  const [createdAt, setCreatedAt] = useState<string>('');
  const [studioAddress, setStudioAddress] = useState<string>('');
  const [retentionHours, setRetentionHours] = useState<number>(48);
  const [livePhotoEnabled, setLivePhotoEnabled] = useState<boolean | undefined>(undefined);
  const [items, setItems] = useState<GalleryItem[]>([]);
  const [initialProcessingState, setInitialProcessingState] =
    useState<GalleryInitialProcessingState | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const rawBrandTitle =
    builderGallery?.elements?.header?.customTitle ||
    builderGallery?.header?.customTitle ||
    branding.boothName ||
    'MinjaBooth';
  const brandDisplayName = normalizeGalleryBrandWordmark(rawBrandTitle);
  const headerWordmark = brandDisplayName.trim().split(/\s+/)[0].toUpperCase();

  // Sinkronisasi target status & durasi animasi interaktif (min 1.2 detik) + guard race request
  const isAnimationFinishedRef = useRef<boolean>(false);
  const pendingTargetRef = useRef<GalleryViewState | null>(null);
  const requestSeqRef = useRef<number>(0);
  const activeAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      requestSeqRef.current++;
      activeAbortRef.current?.abort();
      activeAbortRef.current = null;
    };
  }, []);

  const handleAnimationComplete = useCallback(() => {
    isAnimationFinishedRef.current = true;
    if (pendingTargetRef.current) {
      setViewState(pendingTargetRef.current);
      pendingTargetRef.current = null;
    }
  }, []);

  const applyResolvedStatus = useCallback((target: GalleryViewState) => {
    if (isAnimationFinishedRef.current) {
      setViewState(target);
      pendingTargetRef.current = null;
    } else {
      pendingTargetRef.current = target;
    }
  }, []);

  const resetToInput = useCallback((nextError: string | null = null) => {
    // Batalkan seluruh fetch in-flight agar respons lama tidak pernah membajak tampilan kembali ke sesi lama
    requestSeqRef.current++;
    activeAbortRef.current?.abort();
    activeAbortRef.current = null;
    setIsLoading(false);
    setViewState('input');
    setSessionId('');
    setSessionCode('');
    setToken('');
    setExpiresAt('');
    setCreatedAt('');
    setStudioAddress('');
    setRetentionHours(48);
    setLivePhotoEnabled(undefined);
    setItems([]);
    setInitialProcessingState(null);
    setErrorMessage(nextError);
    isAnimationFinishedRef.current = false;
    pendingTargetRef.current = null;
    if (typeof window !== 'undefined') {
      window.history.replaceState({}, '', getGalleryResetPath());
    }
  }, []);

  useEffect(() => {
    const title = builderGallery?.elements?.header?.customTitle || builderGallery?.header?.customTitle || branding.boothName;
    if (title && !sessionId) {
      document.title = `${title} — Galeri Digital`;
    }
  }, [builderGallery, branding.boothName, sessionId]);

  // Sinkronisasi OpenGraph & Document Title dinamis untuk sharing sosial / WhatsApp
  useEffect(() => {
    if (!sessionId) return;
    const formattedCode = sessionCode ? `#${sessionCode.replace(/^#+/, '')}` : `#${formatSessionDigits(sessionId)}`;
    const pageTitle = `Foto Sesi ${formattedCode} — Galeri ${brandDisplayName}`;
    document.title = pageTitle;

    // Update meta description
    let metaDesc = document.querySelector('meta[name="description"]');
    if (!metaDesc) {
      metaDesc = document.createElement('meta');
      metaDesc.setAttribute('name', 'description');
      document.head.appendChild(metaDesc);
    }
    metaDesc.setAttribute(
      'content',
      `Lihat dan unduh foto studio resolusi tinggi serta video momen sesi ${formattedCode} dari ${brandDisplayName}.`
    );

    // Update OpenGraph Title
    let ogTitle = document.querySelector('meta[property="og:title"]');
    if (ogTitle) ogTitle.setAttribute('content', pageTitle);

    // Update OpenGraph Description
    let ogDesc = document.querySelector('meta[property="og:description"]');
    if (ogDesc) {
      ogDesc.setAttribute(
        'content',
        `Lihat dan unduh foto studio resolusi tinggi serta video momen sesi ${formattedCode} dari ${brandDisplayName}.`
      );
    }

    // Update OpenGraph Image hanya dari file gambar (jangan pernah .mp4)
    const firstFrame =
      items.find((i) => i.fileType === 'layout_4r') ||
      items.find((i) => i.fileType === 'raw_photo');
    if (firstFrame?.url) {
      let ogImage = document.querySelector('meta[property="og:image"]');
      if (ogImage) ogImage.setAttribute('content', firstFrame.url);
      let twitterImage = document.querySelector('meta[name="twitter:image"]');
      if (twitterImage) twitterImage.setAttribute('content', firstFrame.url);
    }

    let ogUrl = document.querySelector('meta[property="og:url"]');
    if (ogUrl && typeof window !== 'undefined') {
      ogUrl.setAttribute('content', window.location.href);
    }
  }, [sessionId, sessionCode, items, brandDisplayName]);

  // Fetch status saat dibuka via URL langsung atau setelah selesai processing
  const fetchSessionStatus = useCallback(
    async (sId: string, tok: string, options?: { trackAccess?: boolean; immediate?: boolean }) => {
      activeAbortRef.current?.abort();
      const controller = new AbortController();
      activeAbortRef.current = controller;
      const reqSeq = ++requestSeqRef.current;

      setIsLoading(true);
      setErrorMessage(null);
      try {
        const params = new URLSearchParams();
        if (tok) params.set('token', tok);
        if (options?.trackAccess) params.set('init', '1');
        const qStr = params.toString() ? `?${params.toString()}` : '';
        const res = await fetchWithTimeout(
          `${getApiBaseUrl().replace(/\/+$/, '')}/public/gallery/${encodeURIComponent(sId)}/status${qStr}`,
          undefined,
          15_000,
          controller
        );
        const data = await res.json().catch(() => null);
        if (reqSeq !== requestSeqRef.current) return;

        if (data?.success && data?.data) {
          const d = data.data;
          const resolvedId = d.sessionId || sId;
          const resolvedToken = d.token || tok;
          setSessionId(resolvedId);
          setSessionCode(d.sessionCode || formatSessionDigits(resolvedId));
          setToken(resolvedToken);
          setExpiresAt(d.expiresAt || '');
          setStudioAddress(d.studioAddress || '');
          if (typeof d.retentionHours === 'number' && d.retentionHours > 0) setRetentionHours(d.retentionHours);
          if (typeof d.livePhotoEnabled === 'boolean') setLivePhotoEnabled(d.livePhotoEnabled);
          if (d.createdAt) setCreatedAt(d.createdAt);
          syncSessionAddressBar(resolvedId, resolvedToken);

          const applyState = options?.immediate ? setViewState : applyResolvedStatus;
          if (d.status === 'expired') {
            applyState('expired');
          } else if (d.status === 'processing') {
            setInitialProcessingState({
              progress: d.progress,
              totalFilesReceived: d.totalFilesReceived,
              currentPhaseLabel: d.currentPhaseLabel,
              message: d.message,
              steps: d.steps,
            });
            applyState('processing');
          } else if (d.status === 'ready') {
            setInitialProcessingState(null);
            setItems(Array.isArray(d.items) ? d.items : []);
            applyState('ready');
          } else {
            setErrorMessage('Status galeri tidak dikenali. Silakan coba lagi.');
            isAnimationFinishedRef.current = false;
            pendingTargetRef.current = null;
            setViewState('input');
          }
          return;
        }

        setErrorMessage(data?.error?.message || 'Sesi galeri foto tidak ditemukan atau token tidak valid.');
        setItems([]);
        isAnimationFinishedRef.current = false;
        pendingTargetRef.current = null;
        setViewState('input');
      } catch (err: any) {
        if (reqSeq !== requestSeqRef.current) return;
        setErrorMessage(
          err?.name === 'AbortError'
            ? 'Koneksi ke server galeri terlalu lambat (timeout). Mohon periksa jaringan lalu coba lagi.'
            : 'Terjadi gangguan saat menghubungkan ke server galeri. Mohon coba sesaat lagi.'
        );
        setItems([]);
        isAnimationFinishedRef.current = false;
        pendingTargetRef.current = null;
        setViewState('input');
      } finally {
        if (reqSeq === requestSeqRef.current) {
          setIsLoading(false);
        }
      }
    },
    [applyResolvedStatus]
  );

  // 1. Deteksi URL saat dibuka via QR Code (misal: /s/:sessionId?token=xxxx atau /gallery/:sessionId)
  useEffect(() => {
    const pathname = window.location.pathname;
    const searchParams = new URLSearchParams(window.location.search);
    const urlToken = searchParams.get('token') || '';

    const sessionMatch = pathname.match(/^\/(?:s|gallery)\/([^/?#]+)/i);
    const urlSessionId = sessionMatch ? safeDecodeSegment(sessionMatch[1]) : searchParams.get('session') || '';

    if (urlSessionId) {
      setSessionId(urlSessionId);
      setToken(urlToken);
      void fetchSessionStatus(urlSessionId, urlToken, { trackAccess: true });
    }
  }, [fetchSessionStatus]);

  // Handle Form Submit Input Manual (State 1)
  const handleLookupSubmit = useCallback(
    async (inputSession: string, inputPin: string) => {
      activeAbortRef.current?.abort();
      const controller = new AbortController();
      activeAbortRef.current = controller;
      const reqSeq = ++requestSeqRef.current;

      setIsLoading(true);
      setErrorMessage(null);

      const sNum = inputSession.trim();
      const pVal = inputPin.trim();

      // Sembunyikan 2 box input seketika dan jalankan animasi pembuka interaktif
      isAnimationFinishedRef.current = false;
      pendingTargetRef.current = null;
      setSessionCode(formatSessionDigits(sNum));
      setViewState('unlocking');

      try {
        const res = await fetchWithTimeout(
          `${getApiBaseUrl().replace(/\/+$/, '')}/public/gallery/lookup`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sessionNumber: sNum, pin: pVal }),
          },
          15_000,
          controller
        );

        const data = await res.json().catch(() => null);
        if (reqSeq !== requestSeqRef.current) return;

        if (data?.success && data?.data) {
          const d = data.data;
          const resolvedToken = d.token || pVal;
          setSessionId(d.sessionId);
          setSessionCode(d.sessionCode || formatSessionDigits(sNum || d.sessionId));
          setToken(resolvedToken);
          setExpiresAt(d.expiresAt || '');
          setStudioAddress(d.studioAddress || '');
          if (typeof d.retentionHours === 'number' && d.retentionHours > 0) setRetentionHours(d.retentionHours);
          if (typeof d.livePhotoEnabled === 'boolean') setLivePhotoEnabled(d.livePhotoEnabled);
          if (d.createdAt) setCreatedAt(d.createdAt);
          // Sinkronkan URL browser agar Refresh & Salin Tautan Galeri berfungsi 100%
          syncSessionAddressBar(d.sessionId, resolvedToken);

          if (d.status === 'expired') {
            applyResolvedStatus('expired');
          } else if (d.status === 'processing') {
            setInitialProcessingState({
              progress: d.progress,
              totalFilesReceived: d.totalFilesReceived,
              currentPhaseLabel: d.currentPhaseLabel,
              message: d.message,
              steps: d.steps,
            });
            applyResolvedStatus('processing');
          } else if (d.status === 'ready') {
            setInitialProcessingState(null);
            setItems(Array.isArray(d.items) ? d.items : []);
            applyResolvedStatus('ready');
          } else {
            isAnimationFinishedRef.current = false;
            pendingTargetRef.current = null;
            setViewState('input');
            setErrorMessage('Status galeri tidak dikenali. Silakan coba sesaat lagi.');
          }
          return;
        }

        // Jika ada respon error dari backend API
        isAnimationFinishedRef.current = false;
        pendingTargetRef.current = null;
        setViewState('input');
        if (data?.error?.message) {
          setErrorMessage(data.error.message);
          return;
        }

        setErrorMessage('Nomor sesi atau PIN tidak ditemukan di database.');
      } catch (err: any) {
        if (reqSeq !== requestSeqRef.current) return;
        isAnimationFinishedRef.current = false;
        pendingTargetRef.current = null;
        setViewState('input');
        setErrorMessage(
          err?.name === 'AbortError'
            ? 'Koneksi terlalu lambat (timeout). Periksa internet lalu coba lagi.'
            : 'Terjadi gangguan saat menghubungkan ke server. Mohon coba sesaat lagi.'
        );
      } finally {
        if (reqSeq === requestSeqRef.current) {
          setIsLoading(false);
        }
      }
    },
    [applyResolvedStatus]
  );

  // Buka galeri ketika pengguna menekan "Buka Foto Masuk" saat sinkronisasi lambat
  const handleForceOpenGallery = useCallback(async (): Promise<boolean> => {
    if (!sessionId) {
      return false;
    }
    activeAbortRef.current?.abort();
    const controller = new AbortController();
    activeAbortRef.current = controller;
    const reqSeq = ++requestSeqRef.current;

    setIsLoading(true);
    try {
      const qToken = token ? `?token=${encodeURIComponent(token)}` : '';
      const res = await fetchWithTimeout(
        `${getApiBaseUrl().replace(/\/+$/, '')}/public/gallery/${encodeURIComponent(sessionId)}/status${qToken}`,
        undefined,
        15_000,
        controller
      );
      const data = await res.json().catch(() => null);
      if (reqSeq !== requestSeqRef.current) return false;
      if (data?.success && data?.data) {
        const d = data.data;
        const resolvedId = d.sessionId || sessionId;
        const resolvedToken = d.token || token;
        setSessionId(resolvedId);
        setSessionCode(d.sessionCode || sessionCode || formatSessionDigits(resolvedId));
        setToken(resolvedToken);
        setExpiresAt(d.expiresAt || expiresAt);
        setStudioAddress(d.studioAddress || studioAddress);
        if (typeof d.retentionHours === 'number' && d.retentionHours > 0) setRetentionHours(d.retentionHours);
        if (typeof d.livePhotoEnabled === 'boolean') setLivePhotoEnabled(d.livePhotoEnabled);
        if (d.createdAt) setCreatedAt(d.createdAt);
        syncSessionAddressBar(resolvedId, resolvedToken);

        if (d.status === 'expired') {
          setViewState('expired');
          return true;
        }
        if (Array.isArray(d.items) && d.items.length > 0) {
          setItems(d.items);
          setViewState('ready');
          return true;
        }
      }
      return false;
    } catch {
      return false;
    } finally {
      if (reqSeq === requestSeqRef.current) {
        setIsLoading(false);
      }
    }
  }, [sessionId, token, sessionCode, expiresAt, studioAddress]);

  const handleProcessingReady = useCallback(
    (readyData?: GalleryReadyPayload) => {
      if (readyData && Array.isArray(readyData.items) && readyData.items.length > 0) {
        const resolvedId = readyData.sessionId || sessionId;
        const resolvedToken = readyData.token || token;
        if (resolvedId) setSessionId(resolvedId);
        if (readyData.sessionCode) setSessionCode(readyData.sessionCode);
        if (resolvedToken) setToken(resolvedToken);
        if (readyData.expiresAt) setExpiresAt(readyData.expiresAt);
        if (readyData.studioAddress) setStudioAddress(readyData.studioAddress);
        if (typeof readyData.retentionHours === 'number' && readyData.retentionHours > 0) {
          setRetentionHours(readyData.retentionHours);
        }
        if (typeof readyData.livePhotoEnabled === 'boolean') {
          setLivePhotoEnabled(readyData.livePhotoEnabled);
        }
        if (readyData.createdAt) setCreatedAt(readyData.createdAt);
        if (resolvedId) syncSessionAddressBar(resolvedId, resolvedToken);
        setInitialProcessingState(null);
        setItems(readyData.items);
        setViewState('ready');
        return;
      }
      if (!sessionId) return;
      void fetchSessionStatus(sessionId, token, { immediate: true });
    },
    [sessionId, token, fetchSessionStatus]
  );

  const handleSessionExpired = useCallback(() => {
    setViewState('expired');
  }, []);

  const handleProcessingError = useCallback(
    (msg: string) => {
      resetToInput(msg);
    },
    [resetToInput]
  );

  return (
    <div
      className="min-h-[100dvh] flex flex-col antialiased selection:bg-zinc-200 transition-colors"
      style={{
        backgroundColor: builderGallery.theme?.backgroundColor || '#FBF8FF',
        color: builderGallery.theme?.textColor || '#1A1B22',
        fontFamily: builderGallery.theme?.fontFamily || 'Plus Jakarta Sans',
      }}
    >
      {/* Top Header Minimalist Navigation — Stitch Lumina (Rapi & Lega di Mobile 360px+) */}
      <header
        className="sticky top-0 w-full z-40 backdrop-blur-md border-b border-black/[0.05]"
        style={{ backgroundColor: resolveSafeHeaderBackground(builderGallery.theme?.backgroundColor) }}
      >
        <div className="pt-safe">
          <div className="h-14 px-4 sm:px-5 max-w-md mx-auto flex items-center justify-between gap-2">
            {/* Brand Lockup Bertumpuk 2 Baris: lega, bersih, tanpa berbenturan di layar sempit */}
            <div className="flex flex-col justify-center min-w-0">
              <span className="font-bold text-[15px] sm:text-[16px] tracking-tight text-[#1A1B22] leading-none truncate">
                {headerWordmark}
              </span>
              <span className="text-[9.5px] uppercase tracking-[0.12em] text-zinc-500 font-semibold font-['JetBrains_Mono'] leading-none mt-1 whitespace-nowrap">
                {viewState === 'ready' ? 'STUDIO GALLERY' : 'SELF-SERVE BOOTH'}
              </span>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 whitespace-nowrap">
              {(viewState === 'ready' || viewState === 'processing' || viewState === 'expired') && (
                <button
                  type="button"
                  onClick={() => resetToInput(null)}
                  className="px-2 py-1 rounded-full text-[11px] font-medium text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200/60 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  title="Buka sesi foto lainnya"
                >
                  Ganti Sesi
                </button>
              )}

              {viewState === 'ready' ? (
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/90 border border-zinc-200/80 shadow-sm text-[#1A1B22] shrink-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                  <span className="text-[11px] font-semibold text-zinc-700 leading-none">
                    Siap Unduh
                  </span>
                </div>
              ) : viewState === 'unlocking' ? (
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#f4f2fd] border border-[#e1e0ff] shadow-sm text-[#4648d4] shrink-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#4648d4] animate-pulse shrink-0" />
                  <span className="text-[11px] font-semibold leading-none">
                    Membuka
                  </span>
                </div>
              ) : viewState === 'processing' ? (
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#eeedf7] border border-zinc-200/80 shadow-sm text-[#1A1B22] shrink-0">
                  <span className="relative flex h-2 w-2 shrink-0">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-500 opacity-75" />
                    <span className="relative inline-flex rounded-full h-2 w-2 bg-amber-500" />
                  </span>
                  <span className="text-[11px] font-semibold text-zinc-700 leading-none">
                    Proses
                  </span>
                </div>
              ) : viewState === 'expired' ? (
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-rose-50 text-rose-600 border border-rose-200/80 shadow-sm shrink-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-500 shrink-0" />
                  <span className="text-[11px] font-semibold leading-none">
                    Kedaluwarsa
                  </span>
                </div>
              ) : (
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/90 border border-zinc-200/80 shadow-sm text-[#1A1B22] shrink-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                  <span className="text-[11px] font-semibold text-zinc-700 leading-none">
                    Siap Akses
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Main Dynamic Viewport */}
      <main className="flex flex-col relative w-full px-4 sm:px-5 pt-3 pb-safe flex-1 max-w-md mx-auto">
        {branding.galleryEnabled === false ? (
          <div className="my-auto py-12 text-center bg-white rounded-3xl p-6 border border-zinc-200/80 shadow-sm space-y-3">
            <div className="w-14 h-14 rounded-full bg-amber-50 text-amber-600 flex items-center justify-center mx-auto">
              <span className="material-symbols-outlined text-[28px]">construction</span>
            </div>
            <h1 className="text-lg font-bold text-[#1A1B22]">Galeri Sedang Dalam Pemeliharaan</h1>
            <p className="text-xs text-zinc-500 leading-relaxed max-w-xs mx-auto">
              Layanan unduhan galeri digital sedang dinonaktifkan sementara oleh pengelola studio. Silakan coba kembali beberapa saat lagi atau hubungi petugas booth.
            </p>
          </div>
        ) : (
        <>
        {viewState === 'input' && (
          <GallerySessionInput
            onSubmit={handleLookupSubmit}
            isLoading={isLoading}
            error={errorMessage}
            onClearError={() => setErrorMessage(null)}
          />
        )}

        {viewState === 'unlocking' && (
          <GalleryUnlocking
            key={sessionId || sessionCode || 'unlocking'}
            sessionCode={sessionCode}
            onAnimationComplete={handleAnimationComplete}
          />
        )}

        {viewState === 'processing' && (
          <GalleryProcessing
            key={sessionId || 'processing'}
            sessionId={sessionId}
            sessionCode={sessionCode}
            studioAddress={studioAddress || branding.studioAddress}
            token={token}
            retentionHours={retentionHours}
            initialState={initialProcessingState}
            onReady={handleProcessingReady}
            onExpired={handleSessionExpired}
            onError={handleProcessingError}
            onForceOpen={handleForceOpenGallery}
          />
        )}

        {viewState === 'ready' && (
          <GalleryReadyView
            key={sessionId || 'ready'}
            sessionId={sessionId}
            sessionCode={sessionCode}
            token={token}
            expiresAt={expiresAt}
            createdAt={createdAt}
            studioAddress={studioAddress || branding.studioAddress}
            retentionHours={retentionHours}
            livePhotoEnabled={livePhotoEnabled}
            items={items}
            onExpired={handleSessionExpired}
          />
        )}

        {viewState === 'expired' && (
          <GalleryExpired
            key={sessionId || 'expired'}
            sessionCode={sessionCode}
            studioAddress={studioAddress || branding.studioAddress}
            createdAt={createdAt}
            retentionHours={retentionHours}
            builderConfig={builderGallery.expired || builderGallery.elements?.states}
            onBackToInput={() => resetToInput(null)}
          />
        )}
        </>
        )}
      </main>
    </div>
  );
};
