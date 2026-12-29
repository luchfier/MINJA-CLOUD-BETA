import { StorageService, SessionGalleryItem } from './storage.service.js';

export type StepProgressStatus = 'done' | 'processing' | 'waiting';

export interface GalleryStepDetail {
  status: StepProgressStatus;
  label: string;
  count: number;
}

export interface GalleryProgressReport {
  sessionId: string;
  status: 'processing' | 'ready';
  progressPercent: number; // 15 s/d 100
  totalFilesReceived: number;
  currentPhaseLabel: string;
  message: string;
  steps: {
    studioPhotos: GalleryStepDetail;
    frameLayouts: GalleryStepDetail;
    liveVideo: GalleryStepDetail;
  };
  items: SessionGalleryItem[];
}

export class GalleryProgressEngine {
  constructor(private storageService: StorageService = new StorageService()) {}

  /**
   * Menghitung status progres nyata dari sesi berdasarkan file yang ada di Cloudflare R2 storage
   * Dilengkapi Smart Grace Period (Anti-Hang): Jika frame foto sudah mendarat di storage,
   * sistem memberi toleransi wajar untuk video tiba sebelum otomatis beralih ke 'ready',
   * sehingga pelanggan tidak akan pernah terkunci di layar loading.
   */
  public async computeSessionProgress(
    sessionId: string,
    sessionCreatedAt?: Date | string | null,
    options?: { expectLiveVideo?: boolean }
  ): Promise<GalleryProgressReport> {
    const expectLiveVideo = options?.expectLiveVideo !== false;
    const items = await this.storageService.listSessionGalleryItems(sessionId);

    const rawPhotos = items.filter((it) => it.fileType === 'raw_photo');
    const frames = items.filter((it) => it.fileType === 'layout_4r');
    const videos = items.filter((it) => it.fileType === 'live_video');

    const hasPhotos = rawPhotos.length > 0;
    const hasFrames = frames.length > 0;
    const hasVideos = videos.length > 0;

    const nowMs = Date.now();
    const createdAtMs = sessionCreatedAt ? new Date(sessionCreatedAt).getTime() : NaN;
    const sessionAgeMs = Number.isFinite(createdAtMs) ? Math.max(0, nowMs - createdAtMs) : 0;

    // Gunakan timestamp unggahan R2 (LastModified) sebagai jangkar grace period bila tersedia,
    // sehingga keterlambatan upload awal dari booth tidak langsung mematikan masa tunggu frame/video.
    const allUploadTimestamps = items
      .map((it) => it.lastModifiedMs)
      .filter((t): t is number => typeof t === 'number' && Number.isFinite(t));
    const hasUploadTimestamps = allUploadTimestamps.length > 0;
    const sinceFirstUploadMs = hasUploadTimestamps
      ? Math.max(0, nowMs - Math.min(...allUploadTimestamps))
      : sessionAgeMs;
    const sinceLatestUploadMs = hasUploadTimestamps
      ? Math.max(0, nowMs - Math.max(...allUploadTimestamps))
      : sessionAgeMs;

    const frameUploadTimestamps = frames
      .map((it) => it.lastModifiedMs)
      .filter((t): t is number => typeof t === 'number' && Number.isFinite(t));
    const videoAnchorAgeMs =
      frameUploadTimestamps.length > 0
        ? Math.max(0, nowMs - Math.max(...frameUploadTimestamps))
        : sessionAgeMs;

    // Grace period frame: 35 detik sejak file pertama masuk (diperpanjang bila upload masih aktif < 15 dtk, maks 90 dtk).
    // Tidak boleh ikut dipotong oleh expectLiveVideo=false!
    const FRAME_GRACE_MS = 35_000;
    const MAX_FRAME_WAIT_MS = 90_000;
    const ACTIVE_UPLOAD_QUIET_MS = 15_000;
    const isFrameGracePeriodPassed =
      sinceFirstUploadMs >= MAX_FRAME_WAIT_MS ||
      (sinceFirstUploadMs >= FRAME_GRACE_MS && sinceLatestUploadMs >= ACTIVE_UPLOAD_QUIET_MS);

    // Grace period video & rendering: 45 detik sejak frame mendarat (atau sejak sesi dibuat bila timestamp R2 tidak tersedia)
    const VIDEO_GRACE_MS = 45_000;
    const isVideoGracePeriodPassed = !expectLiveVideo || videoAnchorAgeMs >= VIDEO_GRACE_MS;

    // Skenario 1: Belum ada file yang terunggah sama sekali
    if (items.length === 0) {
      return {
        sessionId,
        status: 'processing',
        progressPercent: 20,
        totalFilesReceived: 0,
        currentPhaseLabel: 'Menyiapkan Foto',
        message: 'Kiosk photobooth sedang memproses foto dan video kamu...',
        steps: {
          studioPhotos: {
            status: 'processing',
            label: 'Lagi disiapin...',
            count: 0,
          },
          frameLayouts: {
            status: 'waiting',
            label: 'Menunggu foto...',
            count: 0,
          },
          liveVideo: {
            status: 'waiting',
            label: 'Menunggu giliran...',
            count: 0,
          },
        },
        items: [],
      };
    }

    // Skenario 2: Foto studio (atau video lebih dulu) sudah masuk, namun bingkai cetak belum tiba (dalam grace period frame)
    if (!hasFrames && !isFrameGracePeriodPassed) {
      const photoBonus = Math.min(rawPhotos.length * 5 + (hasVideos ? 10 : 0), 25);
      return {
        sessionId,
        status: 'processing',
        progressPercent: Math.min(72, 45 + photoBonus),
        totalFilesReceived: items.length,
        currentPhaseLabel: 'Memasang Bingkai',
        message: hasVideos
          ? 'Video momen sudah masuk! Sedang menyelesaikan bingkai cetak...'
          : 'Foto studio berhasil masuk! Sedang menyusun bingkai cetak...',
        steps: {
          studioPhotos: {
            status: hasPhotos ? 'done' : 'processing',
            label: hasPhotos ? 'Beres ✨' : 'Lagi disiapin...',
            count: rawPhotos.length,
          },
          frameLayouts: {
            status: 'processing',
            label: 'Lagi dipasang...',
            count: 0,
          },
          liveVideo: {
            status: hasVideos ? 'done' : 'waiting',
            label: hasVideos ? 'Beres ✨' : expectLiveVideo ? 'Menunggu...' : 'Tidak aktif',
            count: videos.length,
          },
        },
        items,
      };
    }

    // Skenario 3: Bingkai sudah ada, sedang menunggu video transcode (dalam batas grace period 45 detik)
    if (hasFrames && !hasVideos && !isVideoGracePeriodPassed) {
      // Sub-progres dinamis 78% -> 94% mengikuti progres grace period agar indikator tidak terlihat beku
      const graceBonus = Math.min(16, Math.floor((videoAnchorAgeMs / VIDEO_GRACE_MS) * 16));
      return {
        sessionId,
        status: 'processing',
        progressPercent: 78 + graceBonus,
        totalFilesReceived: items.length,
        currentPhaseLabel: 'Tahap Akhir',
        message: 'Foto dan bingkai siap! Sedang merender klip video momen seru...',
        steps: {
          studioPhotos: {
            status: hasPhotos ? 'done' : 'waiting',
            label: hasPhotos ? 'Beres ✨' : 'Menyusul ⏳',
            count: rawPhotos.length,
          },
          frameLayouts: {
            status: 'done',
            label: 'Beres ✨',
            count: frames.length,
          },
          liveVideo: {
            status: 'processing',
            label: 'Lagi disiapin ⏳',
            count: 0,
          },
        },
        items,
      };
    }

    // Skenario 4: Siap Diunduh! (Jangan pernah melabeli step sebagai 'done' bila count === 0)
    return {
      sessionId,
      status: 'ready',
      progressPercent: 100,
      totalFilesReceived: items.length,
      currentPhaseLabel: 'Siap Diunduh',
      message: hasFrames && hasVideos
        ? 'Seluruh foto studio, bingkai cetak, dan klip video siap diunduh!'
        : hasFrames
          ? 'Foto studio dan bingkai cetak siap diunduh!'
          : 'Foto studio siap diunduh! Bingkai cetak akan muncul otomatis bila menyusul.',
      steps: {
        studioPhotos: {
          status: hasPhotos ? 'done' : 'waiting',
          label: hasPhotos ? 'Beres ✨' : 'Menyusul ⏳',
          count: rawPhotos.length,
        },
        frameLayouts: {
          status: hasFrames ? 'done' : 'waiting',
          label: hasFrames ? 'Beres ✨' : 'Menyusul ⏳',
          count: frames.length,
        },
        liveVideo: {
          status: hasVideos ? 'done' : 'waiting',
          label: hasVideos ? 'Beres ✨' : expectLiveVideo ? 'Segera hadir ⏳' : 'Tidak aktif',
          count: videos.length,
        },
      },
      items,
    };
  }
}
