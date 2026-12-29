// minja-cloud/frontend/src/pages/public/gallery/GalleryReadyView.tsx
// State 3: Galeri Siap Unduh 1:1 Presisi dari Desain Resmi Stitch: "Portal Galeri Handphone - Tombol Simpan Interaktif Dinamis"
// Menampilkan Segmented Control 3 Tab, Frame Asli Kiosk, Single Cut 3:2, Video Klip Momen, Countdown 48 Jam Realtime, dan Master ZIP

import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { formatSessionDigits } from '../../../services/sessionHelper';
import { useTheme } from '../../../contexts/ThemeContext';
import { getApiBaseUrl } from '../../../services/cloudApi';
import { buildGalleryShareUrl } from '../../../utils/galleryUrl';
import { sanitizeInstagramHandle } from '../../../utils/formatters';

const API_BASE = getApiBaseUrl().replace(/\/+$/, '');
const MAX_ZIP_BYTES = 150 * 1024 * 1024;
const MAX_IN_MEMORY_BLOB_BYTES = 30 * 1024 * 1024; // Hindari OOM Safari iOS saat buffering video > 30 MB
const SIGNED_URL_STALE_REFRESH_MS = 25 * 60 * 1000; // Refresh otomatis saat mendekati batas 30 mnt presigned R2
const SIGNED_URL_REFRESH_COOLDOWN_MS = 20_000; // Cegah badai refresh beruntun dari banyak onError

function fetchWithTimeout(url: string, init: RequestInit | undefined, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(url, { ...init, signal: controller.signal }).finally(() => clearTimeout(timer));
}

function isAndroidInAppWebView(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (!/Android/i.test(ua)) return false;
  return /\bwv\b|Instagram|FBAN|FBAV|Line\/|MicroMessenger|Bytedance|Musical_ly/i.test(ua);
}

function normalizeGalleryBrandName(raw?: string | null): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return 'MinjaBooth';
  if (/^minja\s*photo\s*booth(\s+studio)?$/i.test(trimmed)) return 'MinjaBooth';
  return trimmed;
}

/**
 * Memicu unduhan berkas dari endpoint same-origin Content-Disposition: attachment
 * TANPA memanggil window.location.assign() — mencegah polusi riwayat Back/bfcache iOS Safari
 * (yang dapat memicu unduhan ulang tak terduga) sekaligus mencegah tab pindah ke halaman error JSON.
 */
function triggerSafeAttachmentDownload(url: string, filename: string, useHiddenIframe: boolean): void {
  if (typeof document === 'undefined') return;
  if (useHiddenIframe) {
    const iframe = document.createElement('iframe');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.display = 'none';
    iframe.src = url;
    document.body.appendChild(iframe);
    setTimeout(() => {
      if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
    }, 60_000);
    return;
  }
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener noreferrer';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

function getStableItemId(item: GalleryItem, fallbackIdx?: number): string {
  if (item.key) return item.key;
  if (item.id) return item.id;
  if (item.fileName) return `${item.fileType}:${item.fileName}`;
  const baseUrl = (item.url || '').split('?')[0];
  return baseUrl || `item_${fallbackIdx ?? 0}`;
}

function isVideoGalleryItem(item: GalleryItem): boolean {
  if (item.fileType === 'live_video') return true;
  const ref = (item.fileName || item.url || '').toLowerCase().split('?')[0];
  return ref.endsWith('.mp4') || ref.endsWith('.webm') || ref.endsWith('.mov');
}

function isIosDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/iPad|iPhone|iPod/.test(ua)) return true;
  // iPadOS 13+ melaporkan Macintosh + multi-touch
  return /Macintosh/.test(ua) && typeof navigator.maxTouchPoints === 'number' && navigator.maxTouchPoints > 1;
}

function getFileExtension(item: GalleryItem | undefined, fallbackExt: string): string {
  const source = (item?.fileName || item?.url || '').split('?')[0].toLowerCase();
  const match = source.match(/\.([a-z0-9]{2,5})$/);
  if (match && ['jpg', 'jpeg', 'png', 'webp', 'mp4', 'webm', 'mov'].includes(match[1])) {
    return `.${match[1]}`;
  }
  return fallbackExt;
}

function computeCountdown(expiresAt: string): { hours: number; minutes: number; seconds: number } {
  const targetMs = expiresAt ? new Date(expiresAt).getTime() : NaN;
  if (!expiresAt || Number.isNaN(targetMs)) {
    return { hours: 0, minutes: 0, seconds: 0 };
  }
  const diff = Math.max(0, targetMs - Date.now());
  return {
    hours: Math.floor(diff / (1000 * 60 * 60)),
    minutes: Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60)),
    seconds: Math.floor((diff % (1000 * 60)) / 1000),
  };
}

/**
 * Komponen Banner Countdown 1 Hz terisolasi agar tick setiap detik
 * TIDAK memicu re-render ulang carousel foto, video player, atau seluruh GalleryReadyView.
 */
const GalleryCountdownBanner: React.FC<{
  expiresAt: string;
  retentionHours?: number;
  onExpired?: () => void;
}> = React.memo(({ expiresAt, retentionHours = 48, onExpired }) => {
  const [countdown, setCountdown] = useState(() => computeCountdown(expiresAt));
  const expiredTriggeredRef = useRef(false);
  const onExpiredRef = useRef(onExpired);
  onExpiredRef.current = onExpired;

  useEffect(() => {
    expiredTriggeredRef.current = false;
    const targetMs = expiresAt ? new Date(expiresAt).getTime() : NaN;
    if (!expiresAt || Number.isNaN(targetMs)) {
      setCountdown({ hours: 0, minutes: 0, seconds: 0 });
      return;
    }

    let timer: ReturnType<typeof setInterval> | null = null;
    const calculateTimeLeft = () => {
      const diff = targetMs - Date.now();
      if (diff <= 0) {
        if (!expiredTriggeredRef.current) {
          expiredTriggeredRef.current = true;
          onExpiredRef.current?.();
        }
        if (timer) clearInterval(timer);
        return { hours: 0, minutes: 0, seconds: 0 };
      }
      return {
        hours: Math.floor(diff / (1000 * 60 * 60)),
        minutes: Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60)),
        seconds: Math.floor((diff % (1000 * 60)) / 1000),
      };
    };

    setCountdown(calculateTimeLeft());
    timer = setInterval(() => {
      setCountdown(calculateTimeLeft());
    }, 1000);

    return () => {
      if (timer) clearInterval(timer);
    };
  }, [expiresAt]);

  return (
    <div className="w-full bg-[#f4f2fd] rounded-2xl p-3.5 border border-zinc-200/80 shadow-sm flex items-center justify-between">
      <div className="flex items-center gap-2.5">
        <div className="w-9 h-9 rounded-xl bg-[#e1e0ff] text-[#4648d4] flex items-center justify-center shrink-0">
          <span className="material-symbols-outlined text-[20px]">timer</span>
        </div>
        <div className="flex flex-col text-left">
          <span className="text-[10px] uppercase tracking-wider text-[#47464b] font-bold font-['JetBrains_Mono']">
            Sisa Waktu Unduh
          </span>
          <span className="text-[12px] text-[#1a1b22] font-semibold">
            Tersimpan aman {retentionHours} jam
          </span>
        </div>
      </div>
      <div className="flex items-center gap-1 font-['JetBrains_Mono']">
        <div className="flex flex-col items-center bg-white px-2 py-1 rounded-lg border border-zinc-200/70 min-w-[36px]">
          <span className="text-[14px] font-bold text-[#1a1b22] leading-none">
            {String(countdown.hours).padStart(2, '0')}
          </span>
          <span className="text-[8px] text-[#47464b] uppercase mt-0.5 font-medium">Jam</span>
        </div>
        <span className="text-[#1a1b22] font-bold text-[14px] pb-3">:</span>
        <div className="flex flex-col items-center bg-white px-2 py-1 rounded-lg border border-zinc-200/70 min-w-[36px]">
          <span className="text-[14px] font-bold text-[#1a1b22] leading-none">
            {String(countdown.minutes).padStart(2, '0')}
          </span>
          <span className="text-[8px] text-[#47464b] uppercase mt-0.5 font-medium">Mnt</span>
        </div>
        <span className="text-[#1a1b22] font-bold text-[14px] pb-3">:</span>
        <div className="flex flex-col items-center bg-white px-2 py-1 rounded-lg border border-zinc-200/70 min-w-[36px]">
          <span className="text-[14px] font-bold text-[#4648d4] leading-none">
            {String(countdown.seconds).padStart(2, '0')}
          </span>
          <span className="text-[8px] text-[#47464b] uppercase mt-0.5 font-medium">Dtk</span>
        </div>
      </div>
    </div>
  );
});
GalleryCountdownBanner.displayName = 'GalleryCountdownBanner';

export interface GalleryItem {
  id?: string;
  key?: string;
  fileType: 'layout_4r' | 'raw_photo' | 'live_video' | string;
  url: string;
  downloadUrl?: string;
  fileName?: string;
  sizeBytes?: number;
  lastModifiedMs?: number;
}

export interface GalleryReadyViewProps {
  sessionId: string;
  sessionCode?: string;
  token: string;
  expiresAt: string;
  createdAt?: string;
  studioAddress?: string;
  retentionHours?: number;
  livePhotoEnabled?: boolean;
  items: GalleryItem[];
  onExpired?: () => void;
}

export const GalleryReadyView: React.FC<GalleryReadyViewProps> = ({
  sessionId,
  sessionCode,
  token,
  expiresAt,
  createdAt,
  studioAddress,
  retentionHours = 48,
  livePhotoEnabled,
  items,
  onExpired,
}) => {
  const { branding } = useTheme();
  const igInfo = sanitizeInstagramHandle(branding.instagramHandle);
  const formattedIgHandle = igInfo.displayHandle;
  const igUrl = igInfo.url;
  const brandFooterName = normalizeGalleryBrandName(branding.boothName);
  const brandShort = brandFooterName.trim().split(/\s+/)[0];
  const displayVenue = studioAddress || branding.studioAddress;
  const currentYear = new Date().getFullYear();

  const [activeTab, setActiveTab] = useState<'strip' | 'single' | 'live'>('strip');
  const [hasVisitedLiveTab, setHasVisitedLiveTab] = useState<boolean>(false);
  const [currentStripIndex, setCurrentStripIndex] = useState(0);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
  const [isZipping, setIsZipping] = useState(false);
  const [isSharingIos, setIsSharingIos] = useState(false);
  const [zipSuccess, setZipSuccess] = useState(false);
  const [zipError, setZipError] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [copySuccess, setCopySuccess] = useState(false);
  const [zoomPhotoId, setZoomPhotoId] = useState<string | null>(null);
  const [zoomPhotoFallbackUrl, setZoomPhotoFallbackUrl] = useState<string | null>(null);
  const [zoomImgFailed, setZoomImgFailed] = useState(false);
  const [pendingIosShare, setPendingIosShare] = useState<{
    file: File;
    filename: string;
    fallbackUrl?: string;
  } | null>(null);
  const isIos = useMemo(() => isIosDevice(), []);
  const isAndroidWebView = useMemo(() => isAndroidInAppWebView(), []);
  const trackRef = useRef<HTMLDivElement>(null);
  const liveVideoRef = useRef<HTMLVideoElement | null>(null);
  const isSharingIosRef = useRef<boolean>(false);
  const zipCooldownTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (activeTab === 'live') {
      setHasVisitedLiveTab(true);
    }
  }, [activeTab]);

  useEffect(() => {
    return () => {
      if (zipCooldownTimerRef.current) clearTimeout(zipCooldownTimerRef.current);
    };
  }, []);

  // Escape-to-close untuk modal iOS Ready-to-Save
  useEffect(() => {
    if (!pendingIosShare) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPendingIosShare(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pendingIosShare]);

  // Dynamic gallery items & realtime universal listener (Universal Live-Sync)
  const [currentItems, setCurrentItems] = useState<GalleryItem[]>(items);
  const itemsRef = useRef<GalleryItem[]>(items);
  itemsRef.current = currentItems;
  const onExpiredRef = useRef(onExpired);
  onExpiredRef.current = onExpired;
  const lastSignedAtRef = useRef<number>(Date.now());
  const lastRefreshCompletedAtRef = useRef<number>(0);
  const refreshInFlightRef = useRef<boolean>(false);
  const refreshedErrorKeysRef = useRef<Set<string>>(new Set());

  const expectLiveVideo = livePhotoEnabled ?? (branding.livePhotoEnabled !== false);
  const [isVideoChecking, setIsVideoChecking] = useState<boolean>(
    expectLiveVideo && !items.some((i) => isVideoGalleryItem(i))
  );

  const activeZoomItem = useMemo(() => {
    if (!zoomPhotoId) return null;
    return currentItems.find((it) => getStableItemId(it) === zoomPhotoId) || null;
  }, [currentItems, zoomPhotoId]);
  const zoomPhotoUrl = activeZoomItem?.url || zoomPhotoFallbackUrl;
  const isZoomOpen = Boolean(zoomPhotoUrl);

  const openZoomPhoto = (item: GalleryItem) => {
    setZoomPhotoId(getStableItemId(item));
    setZoomPhotoFallbackUrl(item.url);
    setZoomImgFailed(false);
  };

  const closeZoomPhoto = () => {
    setZoomPhotoId(null);
    setZoomPhotoFallbackUrl(null);
    setZoomImgFailed(false);
  };

  // Lightbox UX: tutup dengan tombol Escape & kunci scroll background (stabil saat URL refresh)
  useEffect(() => {
    if (!isZoomOpen) return;
    setZoomImgFailed(false);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeZoomPhoto();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isZoomOpen]);

  // Sinkronkan items hanya ketika prop items benar-benar berubah (jangan reset saat hanya expectLiveVideo berubah!)
  useEffect(() => {
    setCurrentItems(items);
    itemsRef.current = items;
    lastSignedAtRef.current = Date.now();
    refreshedErrorKeysRef.current.clear();
  }, [items]);

  useEffect(() => {
    if (!expectLiveVideo || itemsRef.current.some((i) => isVideoGalleryItem(i))) {
      setIsVideoChecking(false);
    }
  }, [expectLiveVideo, items]);

  // Refresh presigned URL R2 secara presisi:
  // - Bila dipicu onError 1 item (`targetItemId`): HANYA ganti URL item bermasalah agar <video>/<img> lain tidak reload ke 0:00!
  // - Dilengkapi cooldown global 20 dtk agar kegagalan banyak gambar tidak memicu badai refresh beruntun.
  const refreshSignedUrls = useCallback(
    async (targetItemId?: string) => {
      if (!sessionId || refreshInFlightRef.current) return;
      const now = Date.now();
      if (targetItemId && now - lastRefreshCompletedAtRef.current < SIGNED_URL_REFRESH_COOLDOWN_MS) {
        return;
      }
      refreshInFlightRef.current = true;
      try {
        const qToken = token ? `?token=${encodeURIComponent(token)}` : '';
        const res = await fetchWithTimeout(
          `${API_BASE}/public/gallery/${encodeURIComponent(sessionId)}/status${qToken}`,
          undefined,
          12_000
        );
        if (!res.ok) {
          if (res.status === 410) {
            onExpiredRef.current?.();
          }
          return;
        }
        const data = await res.json().catch(() => null);
        if (!data?.success || !data?.data) return;
        if (data.data.status === 'expired') {
          onExpiredRef.current?.();
          return;
        }
        if (Array.isArray(data.data.items) && data.data.items.length > 0) {
          const freshItems: GalleryItem[] = data.data.items;
          lastRefreshCompletedAtRef.current = Date.now();
          if (targetItemId) {
            const freshById = new Map<string, GalleryItem>();
            freshItems.forEach((f, idx) => freshById.set(getStableItemId(f, idx), f));
            const patched = itemsRef.current.map((prev, idx) => {
              const sid = getStableItemId(prev, idx);
              if (sid === targetItemId) {
                const updated = freshById.get(sid);
                return updated ? { ...prev, ...updated } : prev;
              }
              return prev;
            });
            itemsRef.current = patched;
            setCurrentItems(patched);
          } else {
            lastSignedAtRef.current = Date.now();
            itemsRef.current = freshItems;
            setCurrentItems(freshItems);
          }
          setZoomImgFailed(false);
        }
      } catch {
        // Abaikan gangguan jaringan sementara
      } finally {
        refreshInFlightRef.current = false;
      }
    },
    [sessionId, token]
  );

  const handleMediaLoadError = useCallback(
    (item?: GalleryItem | null) => {
      const stableId = item ? getStableItemId(item) : '__zoom__';
      if (refreshedErrorKeysRef.current.has(stableId)) {
        return false;
      }
      refreshedErrorKeysRef.current.add(stableId);
      void refreshSignedUrls(item ? stableId : undefined);
      return true;
    },
    [refreshSignedUrls]
  );

  // Auto-refresh presigned URL bila pelanggan kembali ke tab setelah >= 25 menit (mendekati batas 30 menit R2)
  useEffect(() => {
    if (!sessionId || typeof document === 'undefined') return;
    const onVisibilityChange = () => {
      if (!document.hidden && Date.now() - lastSignedAtRef.current >= SIGNED_URL_STALE_REFRESH_MS) {
        void refreshSignedUrls();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [sessionId, refreshSignedUrls]);

  const [selectedVideoIndex, setSelectedVideoIndex] = useState<number>(0);
  const [videoDimensions, setVideoDimensions] = useState<{ width: number; height: number } | null>(null);

  // Filter & sort items (pisahkan ketat gambar vs video agar .mp4 tidak pernah dirender di <img>)
  const frameItems = useMemo(
    () => currentItems.filter((i) => i.fileType === 'layout_4r' && !isVideoGalleryItem(i)),
    [currentItems]
  );
  const rawPhotos = useMemo(
    () => currentItems.filter((i) => i.fileType === 'raw_photo' && !isVideoGalleryItem(i)),
    [currentItems]
  );
  const fallbackImageItems = useMemo(
    () =>
      currentItems.filter(
        (i) => i.fileType !== 'other' && !isVideoGalleryItem(i)
      ),
    [currentItems]
  );
  const videoItems = useMemo(() => {
    const vList = currentItems.filter((i) => isVideoGalleryItem(i));
    return [...vList].sort((a, b) => {
      const aName = (a.fileName || a.url).toLowerCase();
      const bName = (b.fileName || b.url).toLowerCase();
      const aIsSlide = aName.includes('slideshow');
      const bIsSlide = bName.includes('slideshow');
      if (aIsSlide && !bIsSlide) return -1;
      if (!aIsSlide && bIsSlide) return 1;
      return aName.localeCompare(bName);
    });
  }, [currentItems]);

  const activeVideo = useMemo(() => {
    if (videoItems.length === 0) return null;
    if (selectedVideoIndex >= 0 && selectedVideoIndex < videoItems.length) {
      return videoItems[selectedVideoIndex];
    }
    return videoItems[0];
  }, [videoItems, selectedVideoIndex]);

  const activeVideoKey = activeVideo ? getStableItemId(activeVideo, selectedVideoIndex) : null;

  // Reset dimensi pratinjau saat berpindah klip video agar kontainer langsung pas mengikuti rasio video baru
  useEffect(() => {
    const el = liveVideoRef.current;
    if (el && el.videoWidth > 0 && el.videoHeight > 0) {
      setVideoDimensions({ width: el.videoWidth, height: el.videoHeight });
    } else {
      setVideoDimensions(null);
    }
  }, [activeVideoKey]);

  // Kontrol autoplay & boomerang loop HANYA saat tab Video sedang aktif (pause saat pindah tab / background agar hemat server & baterai)
  useEffect(() => {
    const el = liveVideoRef.current;
    if (!el) return;

    if (activeTab === 'live' && activeVideoKey) {
      el.defaultMuted = true;
      el.muted = true;
      el.loop = true;
      if (typeof document === 'undefined' || !document.hidden) {
        const playPromise = el.play();
        if (playPromise && typeof playPromise.catch === 'function') {
          playPromise.catch(() => {
            // Browser memblokir autoplay sementara; fallback onCanPlay / tombol controls tetap aktif
          });
        }
      }
    } else {
      el.pause();
    }
  }, [activeTab, activeVideoKey]);

  // Pause video saat pengguna berpindah aplikasi / layar mati, lalu lanjutkan otomatis saat kembali di tab Video
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const handleVisibility = () => {
      const el = liveVideoRef.current;
      if (!el) return;
      if (document.hidden || activeTab !== 'live') {
        el.pause();
      } else if (activeVideoKey) {
        el.defaultMuted = true;
        el.muted = true;
        el.loop = true;
        el.play().catch(() => {});
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [activeTab, activeVideoKey]);

  const getVideoLabel = (item: GalleryItem, index: number): string => {
    const name = (item.fileName || item.url).toLowerCase();
    if (name.includes('slideshow')) {
      return '🎬 Video Slideshow';
    }
    const match = name.match(/(?:layout_live(?:_4r)?|live_frame|live)[-_]?(\d+)/i);
    if (match && match[1]) {
      return `🎞️ Live Desain #${match[1]}`;
    }
    return `🎞️ Live Desain #${index + 1}`;
  };

  // Universal Live-Sync Poller hemat egress: membandingkan item berdasarkan key stabil (bukan URL presigned yang berubah tiap request)
  // sehingga <video> dan <img> tidak pernah me-remount ulang saat polling berjalan, dan berhenti cepat saat lengkap.
  useEffect(() => {
    if (!sessionId) return;
    const initialHasVideo = itemsRef.current.some((i) => isVideoGalleryItem(i));
    const initialHasFrame = itemsRef.current.some((i) => i.fileType === 'layout_4r' && !isVideoGalleryItem(i));

    if (!expectLiveVideo || initialHasVideo) {
      setIsVideoChecking(false);
    }

    // Jika fitur video nonaktif dan frame cetak sudah hadir, tidak perlu polling sia-sia
    if (!expectLiveVideo && initialHasFrame) {
      return;
    }

    let isMounted = true;
    let inFlight = false;
    let pollCount = 0;
    let consecutiveStablePolls = 0;
    // Jika frame cetak sudah hadir dan fitur video sudah lengkap (atau nonaktif), cukup maks 2 cek;
    // jika frame ATAU video belum masuk, tetap polling hingga 8 x 6s (~48 detik) agar bingkai/video susulan muncul otomatis.
    const isInitialComplete = initialHasFrame && (!expectLiveVideo || initialHasVideo);
    const maxPolls = isInitialComplete ? 2 : 8;
    const stableStopThreshold = isInitialComplete ? 2 : 4;

    const poller = setInterval(async () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      if (inFlight) return;
      inFlight = true;
      pollCount++;
      try {
        const qToken = token ? `?token=${encodeURIComponent(token)}` : '';
        const res = await fetchWithTimeout(
          `${API_BASE}/public/gallery/${encodeURIComponent(sessionId)}/status${qToken}`,
          undefined,
          10_000
        );
        if (!res.ok) {
          if (res.status === 410 && isMounted) {
            clearInterval(poller);
            onExpiredRef.current?.();
          }
          return;
        }
        const data = await res.json().catch(() => null);
        if (!isMounted || !data?.success || !data?.data) return;

        if (data.data.status === 'expired') {
          clearInterval(poller);
          onExpiredRef.current?.();
          return;
        }

        if (Array.isArray(data.data.items)) {
          const freshItems: GalleryItem[] = data.data.items;
          // JANGAN pernah menghapus galeri yang sudah tampil jika respons sementara R2 kosong []
          if (freshItems.length === 0) return;

          const freshVideos = freshItems.filter((i) => isVideoGalleryItem(i));
          const freshHasFrame = freshItems.some((i) => i.fileType === 'layout_4r' && !isVideoGalleryItem(i));

          if (freshVideos.length > 0) {
            setIsVideoChecking(false);
          }

          const prevItems = itemsRef.current;
          const prevById = new Map<string, GalleryItem>();
          prevItems.forEach((p, idx) => prevById.set(getStableItemId(p, idx), p));

          const prevSig = prevItems.map((p, idx) => `${getStableItemId(p, idx)}:${p.sizeBytes ?? ''}`).join('|');
          const freshSig = freshItems.map((f, idx) => `${getStableItemId(f, idx)}:${f.sizeBytes ?? ''}`).join('|');
          const isChanged = prevSig !== freshSig;

          if (isChanged) {
            consecutiveStablePolls = 0;
            // Pertahankan URL presigned milik item lama yang masih segar agar <video>/<img> tidak reload ke 0:00
            const shouldReuseMountedUrls = Date.now() - lastSignedAtRef.current < SIGNED_URL_STALE_REFRESH_MS;
            const mergedItems = freshItems.map((f, idx) => {
              const stableId = getStableItemId(f, idx);
              const existing = prevById.get(stableId);
              if (
                shouldReuseMountedUrls &&
                existing &&
                existing.url &&
                existing.sizeBytes === f.sizeBytes
              ) {
                return { ...f, url: existing.url };
              }
              return f;
            });
            itemsRef.current = mergedItems;
            setCurrentItems(mergedItems);
          } else {
            consecutiveStablePolls++;
          }

          if (
            (freshHasFrame && (!expectLiveVideo || freshVideos.length > 0) && consecutiveStablePolls >= 2) ||
            consecutiveStablePolls >= stableStopThreshold
          ) {
            setIsVideoChecking(false);
            clearInterval(poller);
            return;
          }
        }
      } catch {} finally {
        inFlight = false;
      }

      if (pollCount >= maxPolls && isMounted) {
        setIsVideoChecking(false);
        clearInterval(poller);
      }
    }, 6000);

    return () => {
      isMounted = false;
      clearInterval(poller);
    };
  }, [sessionId, token, expectLiveVideo]);

  // Daftar frame aktif riil (fallback HANYA ke file gambar, tidak pernah video .mp4)
  const hasRealFrames = frameItems.length > 0;
  const displayFrames = hasRealFrames
    ? frameItems
    : fallbackImageItems.length > 0
      ? [fallbackImageItems[0]]
      : [];
  const isMultiFrame = displayFrames.length > 1;

  // Jaga agar index carousel & video tidak pernah out-of-bounds saat Live-Sync memperbarui daftar
  useEffect(() => {
    if (displayFrames.length > 0 && currentStripIndex >= displayFrames.length) {
      setCurrentStripIndex(0);
    }
  }, [displayFrames.length, currentStripIndex]);

  useEffect(() => {
    if (videoItems.length > 0 && selectedVideoIndex >= videoItems.length) {
      setSelectedVideoIndex(0);
    }
  }, [videoItems.length, selectedVideoIndex]);

  // Format tanggal sesi WIB (aman terhadap Invalid Date)
  const formattedDate = useMemo(() => {
    try {
      const d = createdAt ? new Date(createdAt) : new Date();
      if (Number.isNaN(d.getTime())) return 'Hari ini';
      return d.toLocaleDateString('id-ID', {
        timeZone: 'Asia/Jakarta',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      });
    } catch {
      return 'Hari ini';
    }
  }, [createdAt]);

  const scrollToIndex = (index: number) => {
    if (!isMultiFrame) return;
    let nextIdx = index;
    if (nextIdx < 0) nextIdx = displayFrames.length - 1;
    if (nextIdx >= displayFrames.length) nextIdx = 0;
    setCurrentStripIndex(nextIdx);

    if (trackRef.current) {
      const targetSlide = trackRef.current.children[nextIdx] as HTMLElement | undefined;
      if (targetSlide) {
        trackRef.current.scrollTo({
          left: targetSlide.offsetLeft - trackRef.current.offsetLeft,
          behavior: 'smooth',
        });
      }
    }
  };

  const handleTrackScroll = () => {
    if (trackRef.current && isMultiFrame) {
      const scrollLeft = trackRef.current.scrollLeft;
      const children = Array.from(trackRef.current.children) as HTMLElement[];
      let closestIdx = currentStripIndex;
      let minDist = Infinity;
      const trackOffset = trackRef.current.offsetLeft;
      children.forEach((child, idx) => {
        const dist = Math.abs(child.offsetLeft - trackOffset - scrollLeft);
        if (dist < minDist) {
          minDist = dist;
          closestIdx = idx;
        }
      });
      if (closestIdx >= 0 && closestIdx < displayFrames.length && closestIdx !== currentStripIndex) {
        setCurrentStripIndex(closestIdx);
      }
    }
  };

  const buildAttachmentFallbackUrl = (url: string, fallbackDownloadUrl?: string): string => {
    if (!fallbackDownloadUrl) return url;
    const resolvedBase = fallbackDownloadUrl.startsWith('/api/')
      ? `${API_BASE}${fallbackDownloadUrl.slice(4)}`
      : fallbackDownloadUrl;
    if (!token || resolvedBase.includes('token=')) return resolvedBase;
    const sep = resolvedBase.includes('?') ? '&' : '?';
    return `${resolvedBase}${sep}token=${encodeURIComponent(token)}`;
  };

  const triggerBlobDownload = (blob: Blob, filename: string) => {
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    // 60 detik agar browser seluler sempat menyelesaikan penyimpanan berkas video besar
    setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
  };

  /**
   * Universal Download Engine (3-Tier + Same-Origin CORS Fallback + iOS Gesture Recovery):
   * Tier 1: Khusus iOS / iPadOS -> Web Share API (Simpan langsung ke Apple Photos / Camera Roll)
   *         - Jika CORS R2 belum disetel, otomatis fetch dari endpoint same-origin server agar Share Sheet iOS tetap bekerja!
   *         - Jika video/file besar melewati batas user-gesture iOS (~5 dtk), tampilkan tombol 1-ketuk instan (0 ms tanpa download ulang).
   * Tier 2: Desktop (Windows / Mac / Linux) & Android Chrome -> Direct Blob Auto Download (tanpa OS Share popup)
   * Tier 3: Server Attachment Endpoint Fallback -> /api/public/gallery/:sessionId/download/:fileName?token=...
   */
  const universalDownload = async (
    url: string,
    filename: string,
    key?: string,
    fallbackDownloadUrl?: string,
    sizeBytes?: number
  ): Promise<boolean> => {
    setDownloadError(null);
    if (!url || url === '#') {
      setDownloadError('Berkas foto atau video belum siap untuk diunduh.');
      return false;
    }

    const tier3Url = buildAttachmentFallbackUrl(url, fallbackDownloadUrl);

    // 0. Android In-App WebView (Instagram/WhatsApp/LINE) sering gagal diam-diam pada blob: URL,
    // dan video besar (>30 MB) berisiko OOM di Safari iOS -> langsung gunakan streaming server attachment!
    const skipBlobBuffering =
      Boolean(fallbackDownloadUrl) &&
      (isAndroidWebView || (isIos && typeof sizeBytes === 'number' && sizeBytes > MAX_IN_MEMORY_BLOB_BYTES));

    if (skipBlobBuffering) {
      triggerSafeAttachmentDownload(tier3Url, filename, isIos);
      return true;
    }

    if (key) setDownloadingKey(key);
    let fetchedBlob: Blob | null = null;
    try {
      // 1. Prioritas utama: fetch langsung dari Presigned URL R2 (0 beban bandwidth VPS bila CORS R2 aktif)
      try {
        const res = await fetchWithTimeout(url, { mode: 'cors' }, 30_000);
        if (res.ok) {
          fetchedBlob = await res.blob();
        } else if (res.status === 404 || res.status === 410) {
          setDownloadError(`Berkas tidak ditemukan atau masa simpan ${retentionHours} jam telah berakhir.`);
          return false;
        }
      } catch {
        // R2 belum menyetel CORS atau gangguan sementara -> lanjut ke same-origin endpoint VPS
      }

      // 2. Fallback Same-Origin Fetch (bebas CORS — menjamin iOS tetap mendapat Blob untuk Apple Photos Share Sheet!)
      if (!fetchedBlob && fallbackDownloadUrl) {
        try {
          const sameOriginRes = await fetchWithTimeout(tier3Url, undefined, 30_000);
          if (sameOriginRes.ok) {
            fetchedBlob = await sameOriginRes.blob();
          } else if (sameOriginRes.status === 404 || sameOriginRes.status === 410) {
            setDownloadError(`Berkas tidak ditemukan atau masa simpan ${retentionHours} jam telah berakhir.`);
            return false;
          }
        } catch {
          // Lanjut ke Tier 3 navigasi attachment langsung
        }
      }

      if (fetchedBlob) {
        // TIER 1: Khusus iOS / iPadOS -> Simpan langsung ke Camera Roll / Photos via Web Share API
        if (isIos && typeof navigator !== 'undefined' && 'canShare' in navigator) {
          const lowerFile = filename.toLowerCase();
          const mimeType =
            fetchedBlob.type && fetchedBlob.type !== 'application/octet-stream'
              ? fetchedBlob.type
              : lowerFile.endsWith('.mp4')
                ? 'video/mp4'
                : lowerFile.endsWith('.webm')
                  ? 'video/webm'
                  : lowerFile.endsWith('.mov')
                    ? 'video/quicktime'
                    : lowerFile.endsWith('.png')
                      ? 'image/png'
                      : lowerFile.endsWith('.webp')
                        ? 'image/webp'
                        : 'image/jpeg';

          let shareFile: File | null = null;
          let canShareFiles = false;
          try {
            shareFile = new File([fetchedBlob], filename, { type: mimeType });
            canShareFiles = Boolean(navigator.canShare({ files: [shareFile] }));
          } catch {
            // WKWebView / in-app browser tertentu melempar TypeError pada File/canShare -> fallback bersih ke Tier 2/3
            shareFile = null;
            canShareFiles = false;
          }

          if (shareFile && canShareFiles) {
            try {
              await navigator.share({
                files: [shareFile],
                title: brandFooterName,
              });
              return true;
            } catch (shareErr: any) {
              if (shareErr?.name === 'AbortError') {
                return false;
              }
              // NotAllowedError: unduhan file besar (>5 dtk) melewati batas user gesture iOS Safari.
              if (shareErr?.name === 'NotAllowedError') {
                setPendingIosShare({
                  file: shareFile,
                  filename,
                  fallbackUrl: fallbackDownloadUrl ? tier3Url : undefined,
                });
                return false;
              }
              if (fallbackDownloadUrl) {
                triggerSafeAttachmentDownload(tier3Url, filename, true);
              } else {
                triggerBlobDownload(fetchedBlob, filename);
              }
              return true;
            }
          }
        }

        // TIER 2: Desktop & Android Chrome -> Direct Auto Download tanpa popup Share Sheet
        triggerBlobDownload(fetchedBlob, filename);
        return true;
      }
    } finally {
      if (key) setDownloadingKey(null);
    }

    // TIER 3: Fallback attachment endpoint server langsung (tanpa window.location.assign agar tidak mengotori riwayat Safari)
    if (fallbackDownloadUrl) {
      triggerSafeAttachmentDownload(tier3Url, filename, isIos);
      return true;
    }

    triggerSafeAttachmentDownload(tier3Url, filename, false);
    return true;
  };

  const handleConfirmPendingIosShare = async () => {
    if (!pendingIosShare || isSharingIosRef.current) return;
    isSharingIosRef.current = true;
    setIsSharingIos(true);
    const { file, filename, fallbackUrl } = pendingIosShare;
    try {
      await navigator.share({
        files: [file],
        title: brandFooterName,
      });
      setPendingIosShare(null);
      setSaveSuccess('Berhasil Disimpan ke Galeri!');
      setTimeout(() => setSaveSuccess(null), 2000);
    } catch (err: any) {
      if (err?.name === 'AbortError' || err?.name === 'InvalidStateError') {
        return;
      }
      setPendingIosShare(null);
      if (fallbackUrl) {
        triggerSafeAttachmentDownload(fallbackUrl, filename, true);
      } else {
        triggerBlobDownload(file, filename);
      }
    } finally {
      isSharingIosRef.current = false;
      setIsSharingIos(false);
    }
  };

  const handleSaveCurrentStrip = async () => {
    const selectedItem = displayFrames[currentStripIndex] || displayFrames[0];
    if (!selectedItem?.url) {
      setDownloadError('Belum ada file foto frame cetak yang siap diunduh.');
      return;
    }
    const ext = getFileExtension(selectedItem, '.jpg');
    const filename = `Minja_Foto_Frame_${currentStripIndex + 1}_${sessionId}${ext}`;
    const ok = await universalDownload(selectedItem.url, filename, 'strip', selectedItem.downloadUrl, selectedItem.sizeBytes);

    if (ok) {
      setSaveSuccess(`Frame ${currentStripIndex + 1} Berhasil Disimpan!`);
      setTimeout(() => {
        setSaveSuccess(null);
      }, 2000);
    }
  };

  const handleSaveSinglePose = async (poseItem: GalleryItem, index: number) => {
    const ext = getFileExtension(poseItem, '.jpg');
    const filename = `Minja_Pose_Raw_${index + 1}_${sessionId}${ext}`;
    await universalDownload(poseItem.url, filename, `pose_${index}`, poseItem.downloadUrl, poseItem.sizeBytes);
  };

  const handleSaveLiveVideo = async () => {
    const videoToSave = activeVideo || videoItems[0];
    if (videoToSave) {
      const name = (videoToSave.fileName || videoToSave.url).toLowerCase();
      const isSlideshow = name.includes('slideshow');
      const match = name.match(/(?:layout_live(?:_4r)?|live_frame|live)[-_]?(\d+)/i);
      const frameNum = match && match[1] ? match[1] : `${selectedVideoIndex + 1}`;
      const ext = getFileExtension(videoToSave, '.mp4');
      const customName = isSlideshow
        ? `Minja_Slideshow_${sessionId}${ext}`
        : `Minja_Live_Desain_${frameNum}_${sessionId}${ext}`;
      await universalDownload(videoToSave.url, customName, 'video', videoToSave.downloadUrl, videoToSave.sizeBytes);
    }
  };

  const handleSaveZoomPhoto = async () => {
    if (!zoomPhotoUrl) return;
    const matchedItem = activeZoomItem || currentItems.find((i) => i.url === zoomPhotoUrl);
    const ext = getFileExtension(matchedItem, '.jpg');
    await universalDownload(zoomPhotoUrl, `Minja_Foto_HD_${sessionId}${ext}`, 'zoom', matchedItem?.downloadUrl, matchedItem?.sizeBytes);
  };

  const handleCopyGalleryLink = async () => {
    const shareUrl = sessionId
      ? buildGalleryShareUrl(sessionId, token)
      : typeof window !== 'undefined'
        ? window.location.href
        : '';
    if (!shareUrl) return;
    let copied = false;
    if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
      try {
        await navigator.clipboard.writeText(shareUrl);
        copied = true;
      } catch {
        copied = false;
      }
    }
    if (!copied && typeof document !== 'undefined') {
      try {
        const ta = document.createElement('textarea');
        ta.value = shareUrl;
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
      setTimeout(() => setCopySuccess(false), 2000);
    }
  };

  // Native Streaming ZIP Download:
  // - Pakai fetchWithTimeout (kompatibel iOS < 16 & Android WebView lama)
  // - Pakai hidden iframe pada iOS (tidak mengotori riwayat Back/bfcache Safari & tidak menimpa SPA ke JSON error)
  // - Cooldown tombol 3 detik agar ketukan ganda tidak menghabiskan slot ZIP server
  const handleDownloadZip = async () => {
    if (isZipping || currentItems.length === 0) return;
    if (!token) {
      setZipError('Token verifikasi galeri tidak ditemukan. Muat ulang tautan dari QR booth.');
      return;
    }

    const estimatedTotalBytes = currentItems.reduce((sum, it) => sum + (it.sizeBytes || 0), 0);
    if (estimatedTotalBytes > MAX_ZIP_BYTES) {
      setZipError('Total ukuran berkas melebihi 150 MB. Silakan unduh foto dan video satu per satu.');
      return;
    }

    setIsZipping(true);
    setZipError(null);
    setZipSuccess(false);
    let launched = false;

    try {
      const probeRes = await fetchWithTimeout(
        `${API_BASE}/public/gallery/${encodeURIComponent(sessionId)}/download-zip/preflight?token=${encodeURIComponent(token)}`,
        undefined,
        8000
      );
      const probeJson = await probeRes.json().catch(() => null);
      if (!probeRes.ok || !probeJson?.success) {
        if (probeRes.status === 410) {
          onExpiredRef.current?.();
          setZipError(`Masa simpan galeri ${retentionHours} jam telah berakhir.`);
        } else {
          setZipError(probeJson?.error?.message || `Gagal memulai unduhan ZIP (HTTP ${probeRes.status}).`);
        }
        return;
      }

      const zipUrl = `${API_BASE}/public/gallery/${encodeURIComponent(sessionId)}/download-zip?token=${encodeURIComponent(token)}`;
      const zipFilename = probeJson?.data?.zipFileName || `Minja_Semua_Foto_${sessionId}.zip`;
      triggerSafeAttachmentDownload(zipUrl, zipFilename, isIos);

      launched = true;
      setZipSuccess(true);
      if (zipCooldownTimerRef.current) clearTimeout(zipCooldownTimerRef.current);
      zipCooldownTimerRef.current = setTimeout(() => {
        setIsZipping(false);
        setZipSuccess(false);
      }, 3000);
    } catch {
      setZipError('Koneksi ke server galeri terputus. Periksa jaringan internet Anda lalu coba lagi.');
    } finally {
      if (!launched) {
        setIsZipping(false);
      }
    }
  };

  return (
    <div className="w-full max-w-md mx-auto space-y-3.5 animate-in fade-in duration-300 pb-10">
      {/* 1. Informasi Subheader: Lokasi Venue, No Resi & Tanggal Sesi */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-left px-0.5 mt-0.5 mb-1.5">
        {displayVenue && (
          <>
            <span className="text-[11px] font-semibold text-[#1a1b22] truncate max-w-[160px]">
              {displayVenue}
            </span>
            <span className="text-zinc-300 text-[10px] shrink-0">•</span>
          </>
        )}
        <span className="text-[11px] font-semibold text-zinc-600 bg-zinc-200/80 px-1.5 py-0.5 rounded font-['JetBrains_Mono'] shrink-0">
          #{sessionCode ? sessionCode.replace(/^#+/, '') : formatSessionDigits(sessionId)}
        </span>
        <span className="text-zinc-300 text-[10px] shrink-0">•</span>
        <div className="flex items-center gap-1 text-[#47464b] shrink-0">
          <span className="material-symbols-outlined text-[13px] shrink-0">calendar_today</span>
          <span className="text-[11px] text-[#47464b] font-medium font-['JetBrains_Mono']">
            {formattedDate}
          </span>
        </div>
      </div>

      {/* 2. Banner Countdown Mundur Realtime (Terisolasi 1 Hz) */}
      <GalleryCountdownBanner expiresAt={expiresAt} retentionHours={retentionHours} onExpired={onExpired} />

      {/* Segmented Control Navigation Tabs (3 Tabs: Foto Frame, Single Cut, Live) */}
      <div className="w-full mb-3">
        <div className="grid grid-cols-3 p-1.5 rounded-2xl bg-[#eeedf7] gap-1 shadow-inner" role="tablist">
          <button
            onClick={() => setActiveTab('strip')}
            className={`flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-[13px] transition-all duration-150 cursor-pointer ${
              activeTab === 'strip'
                ? 'bg-white text-[#1a1b22] shadow-sm font-semibold'
                : 'text-[#47464b] font-medium hover:text-[#1a1b22]'
            }`}
          >
            <span className="material-symbols-outlined text-[17px]">photo_library</span>
            <span>Foto Frame</span>
          </button>
          <button
            onClick={() => setActiveTab('single')}
            className={`flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-[13px] transition-all duration-150 cursor-pointer ${
              activeTab === 'single'
                ? 'bg-white text-[#1a1b22] shadow-sm font-semibold'
                : 'text-[#47464b] font-medium hover:text-[#1a1b22]'
            }`}
          >
            <span className="material-symbols-outlined text-[17px]">filter</span>
            <span>Single Cut</span>
          </button>
          <button
            onClick={() => setActiveTab('live')}
            className={`flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-[13px] transition-all duration-150 cursor-pointer ${
              activeTab === 'live'
                ? 'bg-white text-[#1a1b22] shadow-sm font-semibold'
                : 'text-[#47464b] font-medium hover:text-[#1a1b22]'
            }`}
          >
            <span className="material-symbols-outlined text-[17px]">videocam</span>
            <span>Live</span>
          </button>
        </div>
      </div>

      {/* Tab Content Panels (min-h stabil agar tombol ZIP tidak melompat ke zona jempol saat ganti tab) */}
      <div className="w-full flex flex-col min-h-[340px]">
        {/* PANEL 1: PHOTO STRIP / FRAME CETAK DENGAN TAMPILAN NYATA */}
        {activeTab === 'strip' && (
          <div className="flex-col items-center w-full mb-4 flex animate-in fade-in duration-200">
            <div className="w-full bg-[#f4f2fd] rounded-2xl p-4 shadow-sm flex flex-col items-center relative border border-zinc-200/60">
              {/* Header Informasi Frame Riil */}
              <div className="w-full flex items-center justify-between mb-3 px-1">
                <div className="flex items-center gap-1.5">
                  <span className="material-symbols-outlined text-[17px] text-[#1a1b22]">
                    {isMultiFrame ? 'photo_library' : 'auto_awesome'}
                  </span>
                  <span className="text-[13px] text-[#1a1b22] font-semibold">
                    {isMultiFrame
                      ? `Desain Frame #${currentStripIndex + 1}`
                      : hasRealFrames
                        ? 'Hasil Foto Frame Cetak'
                        : 'Pratinjau Foto Studio'}
                  </span>
                </div>
                {isMultiFrame ? (
                  <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-[#e8e7f1] text-[#47464b] font-semibold font-['JetBrains_Mono']">
                    {currentStripIndex + 1} / {displayFrames.length} Frame
                  </span>
                ) : hasRealFrames ? (
                  <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200/60 font-semibold font-['JetBrains_Mono']">
                    Kualitas Cetak Studio
                  </span>
                ) : (
                  <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200/60 font-semibold font-['JetBrains_Mono']">
                    Bingkai Menyusul
                  </span>
                )}
              </div>

              {/* Viewport Frame Citra Asli */}
              {isMultiFrame ? (
                <div className="relative w-full flex items-center justify-center">
                  <button
                    type="button"
                    aria-label="Frame Sebelumnya"
                    onClick={() => scrollToIndex(currentStripIndex - 1)}
                    className="absolute -left-2 z-20 w-9 h-9 rounded-full bg-white/95 backdrop-blur shadow-md flex items-center justify-center text-[#1a1b22] active:scale-90 transition-all hover:bg-white border border-zinc-200/80 cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[20px]">chevron_left</span>
                  </button>

                  {/* Carousel Track untuk Multi-Frame */}
                  <div
                    ref={trackRef}
                    onScroll={handleTrackScroll}
                    className="w-full overflow-x-auto no-scrollbar flex snap-x snap-mandatory scroll-smooth py-1 px-1 gap-4 items-center"
                  >
                    {displayFrames.map((frame, idx) => (
                      <div key={getStableItemId(frame, idx)} className="snap-center shrink-0 w-full flex justify-center py-1 animate-in fade-in duration-300" data-strip-index={idx}>
                        <div
                          onClick={() => openZoomPhoto(frame)}
                          className="relative cursor-pointer group transition-transform duration-200 active:scale-[0.99] flex justify-center"
                          title="Ketuk untuk perbesar"
                        >
                          <img
                            src={frame.url}
                            alt={`Foto Frame ${idx + 1}`}
                            onError={() => handleMediaLoadError(frame)}
                            className="w-auto max-h-[380px] sm:max-h-[420px] rounded-xl shadow-lg border border-zinc-200/80 object-contain bg-white"
                          />
                          <div className="absolute bottom-2.5 right-2.5 bg-black/60 backdrop-blur-md text-white text-[10px] px-2 py-0.5 rounded-full flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                            <span className="material-symbols-outlined text-[12px]">zoom_in</span>
                            <span>Perbesar</span>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>

                  <button
                    type="button"
                    aria-label="Frame Selanjutnya"
                    onClick={() => scrollToIndex(currentStripIndex + 1)}
                    className="absolute -right-2 z-20 w-9 h-9 rounded-full bg-white/95 backdrop-blur shadow-md flex items-center justify-center text-[#1a1b22] active:scale-90 transition-all hover:bg-white border border-zinc-200/80 cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[20px]">chevron_right</span>
                  </button>
                </div>
              ) : displayFrames.length > 0 ? (
                /* Frame Tunggal Bersih: Tanpa Panah & Tanpa Dots Mengganggu */
                <div className="w-full flex justify-center py-1">
                  <div
                    onClick={() => openZoomPhoto(displayFrames[0])}
                    className="relative cursor-pointer group transition-transform duration-200 active:scale-[0.99] flex justify-center"
                    title="Ketuk untuk perbesar"
                  >
                    <img
                      src={displayFrames[0].url}
                      alt={hasRealFrames ? 'Foto Frame Minja' : 'Pratinjau Foto Studio'}
                      onError={() => handleMediaLoadError(displayFrames[0])}
                      className="w-auto max-h-[400px] sm:max-h-[440px] rounded-xl shadow-lg border border-zinc-200/80 object-contain bg-white"
                    />
                    <div className="absolute bottom-2.5 right-2.5 bg-black/60 backdrop-blur-md text-white text-[10px] px-2 py-0.5 rounded-full flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                      <span className="material-symbols-outlined text-[12px]">zoom_in</span>
                      <span>Perbesar</span>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="w-full flex flex-col items-center justify-center py-12 text-center text-zinc-400">
                  <span className="material-symbols-outlined text-[36px] mb-2 text-zinc-300">photo_library</span>
                  <p className="text-xs font-medium">Belum ada file foto frame cetak untuk sesi ini.</p>
                </div>
              )}

              {/* Dot Indicators: HANYA TAMPIL JIKA MULTI-FRAME (> 1 Frame) */}
              {isMultiFrame && (
                <div className="flex flex-col items-center justify-center gap-1 mt-3.5">
                  <div className="flex items-center gap-2">
                    {displayFrames.map((_, idx) => (
                      <button
                        key={idx}
                        type="button"
                        aria-label={`Frame ${idx + 1}`}
                        onClick={() => scrollToIndex(idx)}
                        className={`transition-all duration-300 rounded-full cursor-pointer ${
                          currentStripIndex === idx ? 'w-6 h-2 bg-black' : 'w-2 h-2 bg-zinc-300 hover:bg-zinc-400'
                        }`}
                      />
                    ))}
                  </div>
                </div>
              )}

              {/* Tombol Simpan Frame Terpilih */}
              <div className="w-full mt-4">
                <button
                  type="button"
                  onClick={handleSaveCurrentStrip}
                  disabled={downloadingKey === 'strip' || displayFrames.length === 0}
                  className={`w-full h-11 rounded-xl border border-zinc-200/80 flex items-center justify-center gap-2 active:scale-[0.98] transition-all duration-150 text-[13px] font-semibold cursor-pointer shadow-sm disabled:opacity-60 disabled:cursor-not-allowed ${
                    saveSuccess
                      ? 'bg-emerald-50 text-emerald-600 border-emerald-300'
                      : 'bg-white hover:bg-zinc-50 text-[#1a1b22]'
                  }`}
                >
                  <span className={`material-symbols-outlined text-[18px] ${downloadingKey === 'strip' ? 'animate-spin' : ''}`}>
                    {downloadingKey === 'strip' ? 'progress_activity' : saveSuccess ? 'check_circle' : 'download'}
                  </span>
                  <span>
                    {downloadingKey === 'strip'
                      ? 'Menyiapkan Foto...'
                      : saveSuccess || (hasRealFrames ? `Download Frame ${currentStripIndex + 1}` : 'Download Foto')}
                  </span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* PANEL 2: SINGLE CUT (RAW POSES) */}
        {activeTab === 'single' && (
          <div className="flex-col w-full mb-4 flex animate-in fade-in duration-200">
            <div className="flex items-center justify-between mb-3 px-1">
              <div className="flex items-center gap-1.5">
                <span className="material-symbols-outlined text-[#1a1b22] text-[18px]">aspect_ratio</span>
                <span className="text-[14px] font-bold text-[#1a1b22]">Pose Asli Kualitas Penuh</span>
              </div>
              <span className="text-[11px] text-[#47464b] font-medium font-['JetBrains_Mono']">
                {rawPhotos.length} Foto Asli
              </span>
            </div>
            <div className="grid grid-cols-2 gap-3 w-full">
              {rawPhotos.length === 0 ? (
                <div className="col-span-2 flex flex-col items-center justify-center py-10 text-center text-zinc-400 bg-[#f4f2fd] rounded-xl border border-zinc-200/60">
                  <span className="material-symbols-outlined text-[32px] mb-1.5 text-zinc-300">aspect_ratio</span>
                  <p className="text-xs font-medium">Belum ada file pose asli (single cut) untuk sesi ini.</p>
                </div>
              ) : (
                rawPhotos.map((photo, pIdx) => (
                  <div key={getStableItemId(photo, pIdx)} className="flex flex-col bg-[#f4f2fd] rounded-xl p-2 shadow-sm border border-zinc-200/60 animate-in fade-in duration-300">
                    <div
                      onClick={() => openZoomPhoto(photo)}
                      className="relative w-full aspect-[3/2] rounded-lg overflow-hidden bg-white cursor-pointer group"
                      title="Ketuk untuk perbesar"
                    >
                      <img
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                        alt={`Pose Raw ${pIdx + 1}`}
                        src={photo.url}
                        onError={() => handleMediaLoadError(photo)}
                      />
                      <span className="absolute top-1.5 left-1.5 bg-black/70 backdrop-blur px-1.5 py-0.5 rounded text-white font-['JetBrains_Mono'] text-[9px] font-bold">
                        RAW {String(pIdx + 1).padStart(2, '0')}
                      </span>
                      <div className="absolute inset-0 bg-black/20 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white">
                        <span className="material-symbols-outlined text-[18px]">zoom_in</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleSaveSinglePose(photo, pIdx)}
                      disabled={downloadingKey === `pose_${pIdx}`}
                      className="w-full mt-2 h-9 rounded-lg bg-white hover:bg-zinc-50 border border-zinc-200/80 flex items-center justify-center gap-1 text-[#1a1b22] active:scale-95 transition-transform duration-100 text-[12px] font-semibold cursor-pointer shadow-sm disabled:opacity-75"
                    >
                      <span className={`material-symbols-outlined text-[15px] ${downloadingKey === `pose_${pIdx}` ? 'animate-spin' : ''}`}>
                        {downloadingKey === `pose_${pIdx}` ? 'progress_activity' : 'download'}
                      </span>
                      <span>{downloadingKey === `pose_${pIdx}` ? 'Menyiapkan...' : 'Download'}</span>
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* PANEL 3: LIVE VIDEO MOMEN (tetap termount setelah dikunjungi agar video tidak hilang buffer saat pindah tab) */}
        {(activeTab === 'live' || hasVisitedLiveTab) && (
          <div className={`${activeTab === 'live' ? 'flex' : 'hidden'} flex-col w-full mb-4`}>
            <div className="flex items-center justify-between mb-3 px-1">
              <div className="flex items-center gap-1.5">
                <span className="material-symbols-outlined text-[#1a1b22] text-[18px]">videocam</span>
                <span className="text-[14px] font-bold text-[#1a1b22]">Video Momen Pilihan</span>
              </div>
              <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-[#e1e0ff] text-[#07006c] font-semibold font-['JetBrains_Mono'] tracking-wide">
                {videoItems.length > 1 ? `${videoItems.length} Video Klip` : 'Video Klip'}
              </span>
            </div>
            <div className="w-full bg-[#f4f2fd] rounded-2xl p-4 shadow-sm flex flex-col border border-zinc-200/60">
              {activeVideo ? (
                <>
                  {/* Multi-Video Selector (Jika ada Slideshow & Live Frame Multi-Desain) */}
                  {videoItems.length > 1 && (
                    <div className="w-full flex items-center gap-1.5 p-1 bg-[#eeedf7] rounded-xl mb-3.5 overflow-x-auto no-scrollbar">
                      {videoItems.map((vItem, vIdx) => {
                        const isSelected = getStableItemId(activeVideo) === getStableItemId(vItem, vIdx);
                        return (
                          <button
                            key={getStableItemId(vItem, vIdx)}
                            type="button"
                            onClick={() => setSelectedVideoIndex(vIdx)}
                            className={`flex-1 py-1.5 px-2.5 rounded-lg text-[12px] font-semibold tracking-tight transition-all duration-150 whitespace-nowrap cursor-pointer flex items-center justify-center gap-1 ${
                              isSelected
                                ? 'bg-white text-[#1a1b22] shadow-sm'
                                : 'text-[#47464b] hover:text-[#1a1b22]'
                            }`}
                          >
                            <span>{getVideoLabel(vItem, vIdx)}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {(() => {
                    const isSlideshowClip = Boolean(activeVideo.fileName?.toLowerCase().includes('slideshow'));
                    const frameW = videoDimensions?.width || (isSlideshowClip ? 3 : 2);
                    const frameH = videoDimensions?.height || (isSlideshowClip ? 2 : 3);
                    return (
                      <div className="w-full flex items-center justify-center">
                        <div
                          className="relative max-w-full rounded-xl overflow-hidden shadow-lg border border-zinc-200/80 bg-[#e9e7f5] group"
                          style={{
                            aspectRatio: `${frameW} / ${frameH}`,
                            width: `min(100%, calc(440px * ${frameW} / ${frameH}))`,
                            maxHeight: '440px',
                          }}
                        >
                          <video
                            ref={liveVideoRef}
                            key={activeVideoKey || getStableItemId(activeVideo)}
                            src={activeVideo.url}
                            autoPlay={activeTab === 'live'}
                            loop
                            muted
                            controls
                            playsInline
                            preload={activeTab === 'live' ? 'auto' : 'none'}
                            onLoadedMetadata={(e) => {
                              const v = e.currentTarget;
                              if (v.videoWidth > 0 && v.videoHeight > 0) {
                                setVideoDimensions({ width: v.videoWidth, height: v.videoHeight });
                              }
                            }}
                            onLoadedData={(e) => {
                              const v = e.currentTarget;
                              if (v.videoWidth > 0 && v.videoHeight > 0) {
                                setVideoDimensions((prev) =>
                                  prev && prev.width === v.videoWidth && prev.height === v.videoHeight
                                    ? prev
                                    : { width: v.videoWidth, height: v.videoHeight }
                                );
                              }
                              if (activeTab === 'live' && (typeof document === 'undefined' || !document.hidden)) {
                                v.defaultMuted = true;
                                v.muted = true;
                                v.loop = true;
                                if (v.paused) {
                                  v.play().catch(() => {});
                                }
                              }
                            }}
                            onError={() => handleMediaLoadError(activeVideo)}
                            className="block w-full h-full object-cover [&:fullscreen]:object-contain [&:-webkit-full-screen]:object-contain"
                          />
                          <div className="absolute top-3 left-3 flex items-center gap-1 bg-black/60 backdrop-blur px-2 py-0.5 rounded-full text-white pointer-events-none">
                            <span className="material-symbols-outlined text-[12px]">hd</span>
                            <span className="text-[10px] font-bold font-['JetBrains_Mono']">
                              {isSlideshowClip ? 'SLIDESHOW' : 'LIVE'}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })()}
                  <div className="flex flex-col mt-3.5 px-0.5">
                    <p className="text-[12px] text-[#47464b] leading-relaxed mb-3">
                      {activeVideo.fileName?.toLowerCase().includes('slideshow')
                        ? 'Video kompilasi dari semua pose foto sesi Anda, siap untuk Instagram Reels, TikTok, atau WhatsApp Story.'
                        : 'Video Live Photo sinkron yang bergerak di dalam bingkai cetak studio pilihanmu.'}
                    </p>
                    <button
                      type="button"
                      onClick={handleSaveLiveVideo}
                      disabled={downloadingKey === 'video'}
                      className="w-full h-11 rounded-xl bg-white hover:bg-zinc-50 border border-zinc-200/80 flex items-center justify-center gap-2 text-[#1a1b22] active:scale-95 transition-transform duration-100 text-[13px] font-semibold cursor-pointer shadow-sm disabled:opacity-75"
                    >
                      <span className={`material-symbols-outlined text-[18px] ${downloadingKey === 'video' ? 'animate-spin' : ''}`}>
                        {downloadingKey === 'video' ? 'progress_activity' : 'download'}
                      </span>
                      <span>
                        {downloadingKey === 'video'
                          ? 'Menyiapkan Video...'
                          : activeVideo.fileName?.toLowerCase().includes('slideshow')
                          ? 'Download Video Slideshow'
                          : `Download ${getVideoLabel(activeVideo, selectedVideoIndex).replace(/^[^\w]+/, '')}`}
                      </span>
                    </button>
                  </div>
                </>
              ) : isVideoChecking ? (
                <div className="w-full py-10 px-4 flex flex-col items-center justify-center text-center bg-zinc-50/80 rounded-2xl border border-zinc-200/60">
                  <div className="w-10 h-10 rounded-full bg-amber-100 flex items-center justify-center text-amber-600 mb-3 animate-pulse">
                    <span className="material-symbols-outlined text-[24px]">hourglass_top</span>
                  </div>
                  <h4 className="text-[14px] font-bold text-zinc-900 mb-1">Video Sedang Disiapkan ⏳</h4>
                  <p className="text-[12px] text-zinc-500 max-w-[280px] leading-relaxed">
                    Klip momen dan slideshow sedang diproses dari booth. Pemutar video akan otomatis aktif di sini begitu selesai.
                  </p>
                </div>
              ) : (
                <div className="w-full py-12 flex flex-col items-center justify-center text-center">
                  <span className="material-symbols-outlined text-[36px] text-zinc-400 mb-2">videocam_off</span>
                  <p className="text-xs text-zinc-500 font-medium">Video klip momen tidak tersedia untuk sesi ini.</p>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* MASTER ACTION 1: UNDUH SEMUA FOTO & VIDEO (ZIP) */}
      <div className="w-full space-y-2.5">
        {(downloadError || zipError) && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium flex items-center gap-2">
            <span className="material-symbols-outlined text-[16px] shrink-0">error</span>
            <span>{zipError || downloadError}</span>
          </div>
        )}
        <button
          type="button"
          id="btn-download-all"
          onClick={handleDownloadZip}
          disabled={isZipping || currentItems.length === 0}
          className="w-full h-12 rounded-xl bg-black text-white flex items-center justify-center gap-2 shadow-md hover:bg-zinc-900 active:scale-[0.98] transition-all duration-150 text-[14px] font-bold cursor-pointer disabled:opacity-70 disabled:cursor-not-allowed"
        >
          {isZipping ? (
            <div className="flex items-center gap-2.5">
              <span className="material-symbols-outlined animate-spin text-[20px]">sync</span>
              <span>Menyiapkan Berkas ZIP Semua Foto...</span>
            </div>
          ) : zipSuccess ? (
            <div className="flex items-center gap-2.5 text-emerald-400">
              <span className="material-symbols-outlined text-[20px]">check_circle</span>
              <span className="text-white">Unduhan ZIP Dimulai!</span>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-[20px]">folder_zip</span>
              <span>Unduh Semua Foto &amp; Video (ZIP)</span>
            </div>
          )}
        </button>

        {isIos && (
          <p className="text-[11px] text-center text-[#47464b] px-2 leading-snug">
            Tip iPhone/iPad: File ZIP tersimpan di aplikasi <strong>Files → Downloads</strong> (ketuk file untuk mengekstrak), atau gunakan tombol <strong>Download</strong> di tiap foto/video untuk langsung masuk ke <strong>Photos</strong>.
          </p>
        )}

        {/* MASTER ACTION 2: SALIN TAUTAN GALERI (Sesuai Desain Asli Stitch) */}
        <button
          type="button"
          onClick={handleCopyGalleryLink}
          className="w-full h-11 rounded-xl bg-white border border-zinc-200/90 text-[#1a1b22] flex items-center justify-center gap-2 shadow-sm hover:bg-zinc-50 active:scale-[0.98] transition-all duration-150 text-[13px] font-semibold cursor-pointer"
        >
          <span className="material-symbols-outlined text-[18px]">
            {copySuccess ? 'check' : 'link'}
          </span>
          <span>{copySuccess ? 'Tautan Galeri Berhasil Disalin!' : 'Salin Tautan Galeri'}</span>
        </button>
      </div>

      {/* LEMBAR INFORMASI & APRESIASI */}
      <div className="w-full flex flex-col items-center gap-3 mt-4 mb-3">
        <div className="w-full bg-[#f4f2fd] rounded-2xl p-4 border border-zinc-200/60 flex flex-col items-center text-center shadow-sm">
          <div className="flex items-center gap-1.5 mb-1 text-[#4648d4]">
            <span className="material-symbols-outlined text-[16px]">favorite</span>
            <span className="text-[13px] font-bold text-[#1a1b22] tracking-tight">
              Terima kasih sudah berfoto bersama {brandShort}! ✨
            </span>
          </div>
          <p className="text-[11.5px] text-[#47464b] leading-relaxed mb-3 max-w-[340px]">
            Momen bahagiamu tersimpan aman. Follow akun kami dan jangan lupa tag hasil fotomu di Instagram!
          </p>
          <a
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white border border-zinc-200 text-[#1a1b22] text-[11px] font-semibold shadow-sm hover:bg-zinc-50 active:scale-95 transition-all"
            href={igUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            <span className="material-symbols-outlined text-[14px] text-[#4648d4]">photo_camera</span>
            <span>Follow &amp; Tag {formattedIgHandle}</span>
          </a>
        </div>
        <div className="text-center pb-2 pt-1">
          <p className="text-[11px] text-[#47464b]/70 font-['JetBrains_Mono']">
            © {currentYear} {brandFooterName} • SELF-SERVE BOOTH
          </p>
        </div>
      </div>

      {/* MODAL 1-KETUK SIMPAN KE APPLE PHOTOS (Jika unduhan video/file besar melewati batas user-gesture iOS) */}
      {pendingIosShare && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Simpan berkas ke Galeri Foto iPhone"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-4 animate-in fade-in duration-150"
          onClick={() => setPendingIosShare(null)}
        >
          <div
            className="w-full max-w-sm bg-white rounded-3xl p-5 shadow-2xl border border-zinc-200 text-center space-y-3.5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-12 h-12 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center mx-auto">
              <span className="material-symbols-outlined text-[26px]">ios_share</span>
            </div>
            <div>
              <h3 className="text-[16px] font-bold text-[#1a1b22]">Berkas Siap Disimpan!</h3>
              <p className="text-[12px] text-[#47464b] mt-1 leading-relaxed">
                Ketuk tombol di bawah lalu pilih <strong>Simpan Gambar / Simpan Video</strong> agar langsung masuk ke aplikasi <strong>Photos</strong> iPhone Anda.
              </p>
            </div>
            <button
              type="button"
              disabled={isSharingIos}
              onClick={handleConfirmPendingIosShare}
              className="w-full h-12 rounded-xl bg-black text-white font-bold text-[14px] flex items-center justify-center gap-2 active:scale-[0.98] transition-transform cursor-pointer shadow-md disabled:opacity-70"
            >
              <span className="material-symbols-outlined text-[20px]">ios_share</span>
              <span>{isSharingIos ? 'Membuka Share Sheet...' : 'Simpan ke Galeri Foto (Photos)'}</span>
            </button>
            <div className="flex items-center gap-2">
              {pendingIosShare.fallbackUrl && (
                <button
                  type="button"
                  onClick={() => {
                    const url = pendingIosShare.fallbackUrl!;
                    const fname = pendingIosShare.filename;
                    setPendingIosShare(null);
                    triggerSafeAttachmentDownload(url, fname, true);
                  }}
                  className="flex-1 h-10 rounded-xl bg-zinc-100 text-[#1a1b22] font-semibold text-[12px] hover:bg-zinc-200 cursor-pointer"
                >
                  Unduh ke Files
                </button>
              )}
              <button
                type="button"
                onClick={() => setPendingIosShare(null)}
                className="flex-1 h-10 rounded-xl border border-zinc-200 text-zinc-600 font-semibold text-[12px] hover:bg-zinc-50 cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* LIGHTBOX MODAL FULLSCREEN ZOOM PREVIEW */}
      {zoomPhotoUrl && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Pratinjau foto resolusi penuh"
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-150"
          onClick={closeZoomPhoto}
        >
          <div className="relative max-w-sm w-full flex flex-col items-center" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              aria-label="Tutup pratinjau"
              onClick={closeZoomPhoto}
              className="absolute -top-12 right-0 w-9 h-9 rounded-full bg-white/20 text-white hover:bg-white/30 flex items-center justify-center cursor-pointer transition-colors"
            >
              <span className="material-symbols-outlined text-[20px]">close</span>
            </button>
            {zoomImgFailed ? (
              <div className="w-full py-16 px-6 rounded-xl bg-zinc-900 text-zinc-300 text-center text-xs space-y-2">
                <span className="material-symbols-outlined text-[32px] text-zinc-500">broken_image</span>
                <p>Pratinjau gambar gagal dimuat. Anda masih bisa menekan tombol Download di bawah.</p>
              </div>
            ) : (
              <img
                src={zoomPhotoUrl}
                alt="Pratinjau Foto"
                onError={() => {
                  const retrying = handleMediaLoadError(activeZoomItem);
                  if (!retrying) {
                    setZoomImgFailed(true);
                  }
                }}
                className="max-h-[75vh] w-auto rounded-xl shadow-2xl object-contain bg-white"
              />
            )}
            <button
              type="button"
              onClick={handleSaveZoomPhoto}
              disabled={downloadingKey === 'zoom'}
              className="mt-3.5 px-6 py-2.5 rounded-full bg-white text-black font-semibold text-[13px] flex items-center gap-2 shadow-lg active:scale-95 transition-transform cursor-pointer hover:bg-zinc-100 disabled:opacity-75"
            >
              <span className={`material-symbols-outlined text-[18px] ${downloadingKey === 'zoom' ? 'animate-spin' : ''}`}>
                {downloadingKey === 'zoom' ? 'progress_activity' : 'download'}
              </span>
              <span>{downloadingKey === 'zoom' ? 'Menyiapkan...' : 'Download'}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
