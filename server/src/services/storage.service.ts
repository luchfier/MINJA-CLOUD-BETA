// src/services/storage.service.ts
// Service Penyimpanan Object Storage Murni Cloudflare R2 (Zero Local Session Files on VPS)

import path from 'node:path';
import {
  S3Client,
  ListObjectsV2Command,
  GetObjectCommand,
  PutObjectCommand,
  DeleteObjectsCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { getEnv } from '../config/env.js';
import { AppError, ErrorCode } from '../types/common.types.js';
import { humanLogger } from '../utils/humanLogger.js';

export interface PresignedUploadUrlItem {
  fileName: string;
  objectKey: string;
  contentType: string;
  putUrl: string;
  publicUrl: string;
  expiresInSeconds: number;
}

export const ALLOWED_UPLOAD_EXT_TO_MIME: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
};

const SAFE_SESSION_ID_REGEX = /^[a-zA-Z0-9_-]{3,80}$/;
const SAFE_FILENAME_REGEX = /^[a-zA-Z0-9._-]{1,120}$/;

export interface SessionGalleryItem {
  key: string;
  fileName: string;
  fileType: 'layout_4r' | 'live_video' | 'raw_photo' | 'other';
  label: string;
  url: string;
  downloadUrl?: string;
  sizeBytes?: number;
  lastModifiedMs?: number;
}

export class StorageService {
  private s3Endpoint: string;
  private s3Bucket: string;
  private isS3Configured: boolean;
  private s3Client: S3Client | null = null;
  private r2PublicDomain: string;
  private useSignedUrls: boolean;

  constructor() {
    let env: any;
    try {
      env = getEnv();
    } catch {
      env = process.env;
    }
    this.s3Endpoint = env.S3_ENDPOINT || '';
    this.s3Bucket = env.S3_BUCKET_NAME || 'minjaphotobooth';
    const rawR2Domain = String(env.R2_PUBLIC_DOMAIN || '').trim();
    this.r2PublicDomain = rawR2Domain ? rawR2Domain.replace(/\/+$/, '') : '';
    this.useSignedUrls = env.R2_USE_SIGNED_URLS !== false && String(env.R2_USE_SIGNED_URLS || '').toLowerCase() !== 'false';
    this.isS3Configured =
      this.s3Endpoint.trim().length > 0 &&
      (env.S3_ACCESS_KEY || '').trim().length > 0 &&
      (env.S3_SECRET_KEY || '').trim().length > 0;

    if (this.isS3Configured) {
      this.s3Client = new S3Client({
        region: env.S3_REGION || 'auto',
        endpoint: this.s3Endpoint,
        credentials: {
          accessKeyId: env.S3_ACCESS_KEY,
          secretAccessKey: env.S3_SECRET_KEY,
        },
      });
    }
  }

  public isCloudStorageActive(): boolean {
    return this.isS3Configured;
  }

  public getBucketName(): string {
    return this.s3Bucket;
  }

  public getEndpoint(): string {
    return this.s3Endpoint;
  }

  public getPublicDomain(): string {
    return this.r2PublicDomain;
  }

  /**
   * Menerbitkan Presigned PUT URL berbatas waktu (default 10 menit) yang terkunci
   * strictly pada prefix `${sessionId}/${fileName}` sehingga booth PC tidak pernah
   * memegang Master S3_ACCESS_KEY / S3_SECRET_KEY Cloudflare R2.
   */
  async createPresignedUploadUrls(
    sessionId: string,
    files: Array<{ fileName: string; contentType?: string }>,
    expiresInSeconds = 600
  ): Promise<PresignedUploadUrlItem[]> {
    const cleanSessionId = (sessionId || '').trim();
    if (!SAFE_SESSION_ID_REGEX.test(cleanSessionId)) {
      throw new AppError(400, ErrorCode.VALIDATION_ERROR, 'Format sessionId untuk unggahan R2 tidak valid.');
    }

    if (!Array.isArray(files) || files.length === 0 || files.length > 25) {
      throw new AppError(400, ErrorCode.VALIDATION_ERROR, 'Jumlah berkas per permintaan presigned URL harus antara 1 hingga 25.');
    }

    if (!this.s3Client || !this.isS3Configured) {
      throw new AppError(503, ErrorCode.INTERNAL_ERROR, 'Penyimpanan objek Cloudflare R2 belum dikonfigurasi di server Cloud.');
    }

    const clampedExpiry = Math.max(60, Math.min(900, Math.round(expiresInSeconds || 600)));
    const results: PresignedUploadUrlItem[] = [];

    for (const file of files) {
      const rawName = String(file?.fileName || '').trim();
      if (
        !rawName ||
        rawName.includes('..') ||
        rawName.includes('/') ||
        rawName.includes('\\') ||
        !SAFE_FILENAME_REGEX.test(rawName)
      ) {
        throw new AppError(
          400,
          ErrorCode.VALIDATION_ERROR,
          `Nama berkas unggahan '${rawName || '(kosong)'}' tidak diizinkan.`
        );
      }

      const ext = path.extname(rawName).toLowerCase();
      const canonicalMime = ALLOWED_UPLOAD_EXT_TO_MIME[ext];
      if (!canonicalMime) {
        throw new AppError(
          400,
          ErrorCode.VALIDATION_ERROR,
          `Ekstensi berkas '${ext || rawName}' tidak didukung untuk galeri R2.`
        );
      }

      const objectKey = `${cleanSessionId}/${rawName}`;
      const command = new PutObjectCommand({
        Bucket: this.s3Bucket,
        Key: objectKey,
        ContentType: canonicalMime,
      });

      const putUrl = await getSignedUrl(this.s3Client, command, {
        expiresIn: clampedExpiry,
      });

      results.push({
        fileName: rawName,
        objectKey,
        contentType: canonicalMime,
        putUrl,
        publicUrl: this.r2PublicDomain ? `${this.r2PublicDomain}/${this.encodeKeyPath(objectKey)}` : '',
        expiresInSeconds: clampedExpiry,
      });
    }

    return results;
  }

  private encodeKeyPath(key: string): string {
    return key
      .replace(/^\/+/, '')
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/');
  }

  /**
   * Menghasilkan URL unduh dari Cloudflare R2 (Presigned GET URL berbatas waktu jika R2 privat,
   * atau CDN Public Domain hanya jika R2_USE_SIGNED_URLS=false)
   */
  async getPresignedDownloadUrl(
    key: string,
    expiresInSeconds = 1800,
    contentDispositionFilename?: string
  ): Promise<string> {
    if (!this.useSignedUrls && this.r2PublicDomain && !contentDispositionFilename) {
      return `${this.r2PublicDomain}/${this.encodeKeyPath(key)}`;
    }

    if (this.s3Client && this.isS3Configured) {
      try {
        const clampedExpiry = Math.max(60, Math.min(7 * 24 * 3600, Math.round(expiresInSeconds || 1800)));
        const command = new GetObjectCommand({
          Bucket: this.s3Bucket,
          Key: key,
          ResponseContentDisposition: contentDispositionFilename
            ? `attachment; filename="${contentDispositionFilename.replace(/["\\\r\n]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(contentDispositionFilename)}`
            : undefined,
        });
        const signedUrl = await getSignedUrl(this.s3Client, command, {
          expiresIn: clampedExpiry,
        });
        return signedUrl;
      } catch (err) {
        console.warn(`[StorageService:R2] Gagal membuat presigned URL untuk ${key}:`, err);
        if (this.useSignedUrls) {
          throw new AppError(
            503,
            ErrorCode.INTERNAL_ERROR,
            'Gagal menandatangani tautan unduhan media dari penyimpanan Cloud R2.'
          );
        }
      }
    }

    if (!this.useSignedUrls && this.r2PublicDomain) {
      return `${this.r2PublicDomain}/${this.encodeKeyPath(key)}`;
    }

    throw new AppError(
      503,
      ErrorCode.INTERNAL_ERROR,
      'Penyimpanan Cloudflare R2 belum siap untuk menerbitkan tautan media bertanda tangan.'
    );
  }

  /**
   * Mengambil daftar file digital galeri secara terstruktur (Layout Cetak, Live Video, Raw Poses)
   * 100% dari Cloudflare R2 Object Storage (Zero Local VPS Disk I/O).
   * - Memisahkan error ListObjectsV2 (lempar 503 agar galeri tidak ter-wipe) dari error signing per-objek.
   * - Menegakkan allowlist ekstensi media & ukuran >= 100 byte (tolak 0-byte, dotfile, .zip, folder marker).
   * - Dedupe .webm vs .mp4 per-basename (tidak membuang live_frame.webm hanya karena ada slideshow.mp4).
   */
  async listSessionGalleryItems(
    sessionId: string,
    options?: { skipSigning?: boolean }
  ): Promise<SessionGalleryItem[]> {
    const itemsMap = new Map<string, SessionGalleryItem>();
    const skipSigning = Boolean(options?.skipSigning);

    if (this.s3Client && this.isS3Configured) {
      const allContents: Array<{ Key?: string; Size?: number; LastModified?: Date }> = [];
      let continuationToken: string | undefined;
      let pageCount = 0;
      const prefix = `${sessionId}/`;

      try {
        do {
          const res = await this.s3Client.send(
            new ListObjectsV2Command({
              Bucket: this.s3Bucket,
              Prefix: prefix,
              ContinuationToken: continuationToken,
            }),
            { abortSignal: AbortSignal.timeout(15_000) }
          );
          if (res.Contents && res.Contents.length > 0) {
            allContents.push(...res.Contents);
          }
          continuationToken = res.IsTruncated ? res.NextContinuationToken : undefined;
          pageCount++;
        } while (continuationToken && pageCount < 5);
      } catch (err) {
        console.warn(`[StorageService:R2] Gagal sync ListObjects dari R2 untuk sesi ${sessionId}:`, err);
        throw new AppError(
          503,
          ErrorCode.INTERNAL_ERROR,
          'Penyimpanan media Cloud R2 sedang sibuk. Silakan coba sesaat lagi.'
        );
      }

      if (allContents.length > 0) {
        const mp4Stems = new Set<string>();
        for (const c of allContents) {
          const k = c.Key || '';
          if (!k || k.endsWith('/')) continue;
          const fn = path.basename(k).toLowerCase();
          if (fn.endsWith('.mp4')) {
            mp4Stems.add(fn.slice(0, -4));
          }
        }

        for (const obj of allContents) {
          if (!obj.Key || obj.Key.endsWith('/')) continue;
          const fileName = path.basename(obj.Key);
          const lower = fileName.toLowerCase();
          if (!fileName || fileName.startsWith('.')) continue;
          if (lower.includes('gallery.html')) continue;
          const ext = path.extname(lower);
          if (!ALLOWED_UPLOAD_EXT_TO_MIME[ext]) continue;
          if (ext === '.webm' && mp4Stems.has(lower.slice(0, -5))) continue;
          if ((obj.Size ?? 0) < 100) continue;

          let fileType: SessionGalleryItem['fileType'] = 'other';
          let label = 'File Foto';

          if (ext === '.mp4' || ext === '.webm' || ext === '.mov') {
            fileType = 'live_video';
            label = lower.includes('slideshow') ? 'Video Slideshow' : 'Live Motion';
          } else if (
            lower.includes('strip') ||
            lower.includes('layout') ||
            lower.includes('4r') ||
            lower.includes('design') ||
            lower.includes('frame')
          ) {
            fileType = 'layout_4r';
            label = 'Photo Frame';
          } else {
            fileType = 'raw_photo';
            label = 'Single Cut';
          }

          const baseNoExt = lower.replace(/\.[a-z0-9]{2,5}$/, '');
          let dedupeKey = baseNoExt || lower;
          if (fileType === 'layout_4r') {
            const strictNum = baseNoExt.match(/^(?:frame|design|slot|strip|layout)[-_]?(\d+)$/i);
            dedupeKey =
              strictNum && strictNum[1]
                ? `frame_${parseInt(strictNum[1], 10)}`
                : `frame_${baseNoExt}`;
          } else if (fileType === 'raw_photo') {
            const strictNum = baseNoExt.match(/^(?:pose|photo|cut|raw)[-_]?(\d+)$/i);
            dedupeKey =
              strictNum && strictNum[1]
                ? `pose_${parseInt(strictNum[1], 10)}`
                : `pose_${baseNoExt}`;
          } else if (fileType === 'live_video') {
            if (baseNoExt === 'slideshow' || /^slideshow[-_]?1$/.test(baseNoExt)) {
              dedupeKey = 'slideshow';
            } else if (lower.includes('slideshow')) {
              dedupeKey = `slideshow_${baseNoExt}`;
            } else {
              const numberedLiveMatch = baseNoExt.match(
                /^(?:layout_live_4r|layout_live|live_layout|live_frame|live_photo)[-_]?(\d+)$/i
              );
              if (numberedLiveMatch && numberedLiveMatch[1]) {
                dedupeKey = `live_frame_${parseInt(numberedLiveMatch[1], 10)}`;
              } else if (baseNoExt === 'layout_live_4r' || baseNoExt === 'layout_live') {
                dedupeKey = 'live_frame_1';
              } else {
                dedupeKey = `live_frame_${baseNoExt}`;
              }
            }
          }

          if (itemsMap.has(dedupeKey)) {
            const existing = itemsMap.get(dedupeKey)!;
            if ((obj.Size || 0) <= (existing.sizeBytes || 0)) {
              continue;
            }
          }

          const relPath = obj.Key.startsWith(prefix) ? obj.Key.slice(prefix.length) : fileName;
          const nestedQuery = relPath !== fileName ? `?key=${encodeURIComponent(relPath)}` : '';
          const downloadUrl = `/api/public/gallery/${encodeURIComponent(sessionId)}/download/${encodeURIComponent(fileName)}${nestedQuery}`;

          let viewUrl = '';
          if (!skipSigning) {
            try {
              viewUrl = await this.getPresignedDownloadUrl(obj.Key, 1800);
            } catch (signErr) {
              console.warn(`[StorageService:R2] Melewati objek ${obj.Key} karena gagal signing URL:`, signErr);
              continue;
            }
          }

          itemsMap.set(dedupeKey, {
            key: obj.Key,
            fileName,
            fileType,
            label,
            url: viewUrl,
            downloadUrl,
            sizeBytes: obj.Size,
            lastModifiedMs: obj.LastModified instanceof Date ? obj.LastModified.getTime() : undefined,
          });
        }
      }
    }

    return Array.from(itemsMap.values());
  }

  /**
   * Menyelesaikan R2 object key secara aman untuk endpoint /download/:fileName
   * Mendukung file di root sesi maupun subfolder (melalui ?key= dengan validasi basename ketat)
   */
  async resolveSessionObjectKey(
    sessionId: string,
    fileName: string,
    relativeKey?: string
  ): Promise<string> {
    const safeSessionId = path.basename(sessionId);
    const safeFileName = path.basename(fileName);

    if (relativeKey) {
      const normalized = path.posix
        .normalize(relativeKey.replace(/\\/g, '/'))
        .replace(/^\/+/, '');
      const segments = normalized.split('/');
      const hasTraversal = segments.some((seg) => seg === '..' || seg === '.');
      if (
        normalized &&
        !hasTraversal &&
        path.posix.basename(normalized) === safeFileName
      ) {
        return `${safeSessionId}/${normalized}`;
      }
    }

    return `${safeSessionId}/${safeFileName}`;
  }

  /**
   * Mengambil konten binary objek dari R2/S3 sebagai Buffer (dengan batas waktu per permintaan)
   */
  async getObjectBuffer(key: string, timeoutMs = 25_000): Promise<Buffer | null> {
    if (!this.s3Client || !this.isS3Configured) {
      return null;
    }
    try {
      const command = new GetObjectCommand({
        Bucket: this.s3Bucket,
        Key: key,
      });
      const response = await this.s3Client.send(command, {
        abortSignal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.Body) return null;
      const byteArray = await (response.Body as any).transformToByteArray();
      return Buffer.from(byteArray);
    } catch (err) {
      console.warn(`[StorageService:R2] Gagal getObjectBuffer untuk key: ${key}`, err);
      return null;
    }
  }

  /**
   * Mengambil konten binary objek dari Cloudflare R2 / S3 sebagai Readable Stream.
   * Menggunakan AbortController connect/header timeout (dibatalkan seketika setelah header tiba)
   * agar unduhan video lambat di jaringan seluler TIDAK pernah terpotong di tengah jalan saat byte aktif mengalir.
   */
  async getObjectStream(
    key: string,
    connectTimeoutMs = 20_000
  ): Promise<import('node:stream').Readable | null> {
    if (!this.s3Client || !this.isS3Configured) {
      return null;
    }
    const controller = new AbortController();
    const connectTimer = setTimeout(() => {
      controller.abort(new Error(`R2 GetObject header timeout (${connectTimeoutMs}ms)`));
    }, connectTimeoutMs);
    if (typeof connectTimer.unref === 'function') {
      connectTimer.unref();
    }
    try {
      const command = new GetObjectCommand({
        Bucket: this.s3Bucket,
        Key: key,
      });
      const response = await this.s3Client.send(command, {
        abortSignal: controller.signal,
      });
      // Header R2 sudah diterima -> matikan connect timer agar streaming file besar tetap bebas mengalir
      clearTimeout(connectTimer);
      const stream = (response.Body as import('node:stream').Readable) || null;
      if (stream) {
        if (typeof response.ContentLength === 'number' && Number.isFinite(response.ContentLength) && response.ContentLength >= 0) {
          (stream as any)._contentLength = response.ContentLength;
        }
        if (typeof response.ContentType === 'string' && response.ContentType.trim()) {
          (stream as any)._contentType = response.ContentType;
        }
      }
      return stream;
    } catch (err) {
      clearTimeout(connectTimer);
      console.warn(`[StorageService:R2] Gagal getObjectStream untuk key: ${key}`, err);
      return null;
    }
  }

  /**
   * Menghasilkan URL publik galeri pada domain cloud resmi (VPS)
   */
  async publishCloudGallery(
    sessionId: string,
    _sessionCode: string,
    _expiresAt: string,
    _boothName = 'Minja Photobooth',
    token = ''
  ): Promise<string> {
    const env = getEnv();
    const baseUrl = (env.GALLERY_BASE_URL || 'https://gallery.minja.my.id').replace(/\/+$/, '');
    const publicCloudUrl = `${baseUrl}/s/${sessionId}${token ? `?token=${token}` : ''}`;
    humanLogger.sync(`Tautan Galeri Cloud disiapkan: ${publicCloudUrl}`);
    return publicCloudUrl;
  }

  /**
   * Menghapus seluruh file media milik suatu sesi dari Cloudflare R2 (saat masa retensi 48 jam berakhir).
   * Melempar error jika penghapusan R2 gagal agar pemanggil TIDAK menghapus record DB Gallery (mencegah orphan R2 permanen).
   */
  async deleteSessionObjects(sessionId: string): Promise<number> {
    if (!this.s3Client || !this.isS3Configured || !sessionId) {
      return 0;
    }

    let totalDeleted = 0;
    let continuationToken: string | undefined;

    do {
      const listed = await this.s3Client.send(
        new ListObjectsV2Command({
          Bucket: this.s3Bucket,
          Prefix: `${sessionId}/`,
          ContinuationToken: continuationToken,
        }),
        { abortSignal: AbortSignal.timeout(15_000) }
      );

      const keys = (listed.Contents || [])
        .map((obj) => obj.Key)
        .filter((k): k is string => Boolean(k));

      if (keys.length > 0) {
        const delRes = await this.s3Client.send(
          new DeleteObjectsCommand({
            Bucket: this.s3Bucket,
            Delete: {
              Objects: keys.map((Key) => ({ Key })),
              Quiet: false,
            },
          }),
          { abortSignal: AbortSignal.timeout(20_000) }
        );
        if (delRes.Errors && delRes.Errors.length > 0) {
          const sampleErr = delRes.Errors[0];
          throw new Error(
            `Gagal menghapus ${delRes.Errors.length} objek R2 untuk sesi ${sessionId} (${sampleErr?.Key}: ${sampleErr?.Message || sampleErr?.Code})`
          );
        }
        totalDeleted += keys.length;
      }

      continuationToken = listed.IsTruncated ? listed.NextContinuationToken : undefined;
    } while (continuationToken);

    return totalDeleted;
  }

  /**
   * Mengambil daftar tautan unduh file digital untuk suatu sesi
   */
  async listSessionFiles(sessionId: string): Promise<string[]> {
    const items = await this.listSessionGalleryItems(sessionId);
    return items.map((it) => it.url);
  }
}

export const storageService = new StorageService();
