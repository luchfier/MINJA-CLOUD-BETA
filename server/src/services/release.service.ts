// src/services/release.service.ts
// Layanan Rilis OTA Kiosk Zero-Egress (100% R2 + RAM Cache 60 Detik — 0 Query Supabase/Prisma)

import crypto from 'node:crypto';
import fs from 'node:fs';
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { getEnv } from '../config/env.js';
import { AppError, ErrorCode } from '../types/common.types.js';

export type ReleaseChannel = 'stable' | 'beta';

export interface KioskReleaseManifest {
  schemaVersion: number;
  channel: ReleaseChannel;
  version: string;
  releasedAt: string;
  mandatory: boolean;
  minCloudVersion?: string;
  fileName: string;
  r2Key: string;
  sizeBytes: number;
  sha512: string;
  changelog: string[];
  signature: string;
}

export interface ReleaseStorageProvider {
  fetchManifestJson(bucket: string, key: string): Promise<string | null>;
  createPresignedDownloadUrl(bucket: string, key: string, expiresInSeconds: number): Promise<string>;
}

const MANIFEST_CACHE_TTL_MS = 60_000;
const PRESIGNED_DOWNLOAD_TTL_SECONDS = 600;
const VALID_CHANNELS = new Set<ReleaseChannel>(['stable', 'beta']);
const SAFE_R2_KEY_REGEX = /^releases\/(stable|beta)\/[A-Za-z0-9._+-]+\.exe$/;

function readCloudServerVersion(): string {
  try {
    const pkgUrl = new URL('../../package.json', import.meta.url);
    const parsed = JSON.parse(fs.readFileSync(pkgUrl, 'utf8'));
    if (typeof parsed?.version === 'string' && parsed.version.trim()) {
      return parsed.version.trim();
    }
  } catch {
    // fallback aman
  }
  return '0.8.0-beta.1';
}

const CLOUD_SERVER_VERSION = readCloudServerVersion();

export class ReleaseService {
  private cache = new Map<ReleaseChannel, { manifest: KioskReleaseManifest | null; fetchedAtMs: number }>();
  private inFlightFetches = new Map<ReleaseChannel, Promise<KioskReleaseManifest | null>>();
  private customProvider: ReleaseStorageProvider | null = null;
  private s3Client: S3Client | null = null;
  private s3ClientFingerprint = '';

  public getCloudVersion(): string {
    return CLOUD_SERVER_VERSION;
  }

  public getReleaseBucketName(): string {
    let env: any;
    try {
      env = getEnv();
    } catch {
      env = process.env;
    }
    const dedicated = String(env.R2_RELEASE_BUCKET_NAME || '').trim();
    if (dedicated) return dedicated;
    return String(env.S3_BUCKET_NAME || 'minjaphotobooth').trim() || 'minjaphotobooth';
  }

  public validateChannel(raw: unknown): ReleaseChannel {
    const clean = String(raw ?? 'stable').trim().toLowerCase() as ReleaseChannel;
    if (!VALID_CHANNELS.has(clean)) {
      throw new AppError(400, ErrorCode.VALIDATION_ERROR, 'Channel rilis tidak valid (gunakan "stable" atau "beta").');
    }
    return clean;
  }

  public invalidateCache(channel?: ReleaseChannel): void {
    if (channel) {
      this.cache.delete(channel);
      this.inFlightFetches.delete(channel);
    } else {
      this.cache.clear();
      this.inFlightFetches.clear();
    }
  }

  public setProviderForTesting(provider: ReleaseStorageProvider): void {
    this.customProvider = provider;
    this.cache.clear();
    this.inFlightFetches.clear();
  }

  public resetProviderForTesting(): void {
    this.customProvider = null;
    this.cache.clear();
    this.inFlightFetches.clear();
  }

  private getOrCreateS3Client(): S3Client {
    let env: any;
    try {
      env = getEnv();
    } catch {
      env = process.env;
    }
    const endpoint = String(env.S3_ENDPOINT || '').trim();
    const accessKeyId = String(env.S3_ACCESS_KEY || '').trim();
    const secretAccessKey = String(env.S3_SECRET_KEY || '').trim();
    const region = String(env.S3_REGION || 'auto').trim() || 'auto';

    if (!endpoint || !accessKeyId || !secretAccessKey) {
      throw new AppError(
        503,
        ErrorCode.INTERNAL_ERROR,
        'Cloudflare R2 belum dikonfigurasi pada server Minja Cloud.'
      );
    }

    const secretHash = crypto.createHash('sha256').update(secretAccessKey).digest('hex').slice(0, 16);
    const fingerprint = `${endpoint}|${accessKeyId}|${secretHash}|${region}`;
    if (!this.s3Client || this.s3ClientFingerprint !== fingerprint) {
      this.s3Client = new S3Client({
        region,
        endpoint,
        credentials: { accessKeyId, secretAccessKey },
      });
      this.s3ClientFingerprint = fingerprint;
    }
    return this.s3Client;
  }

  private getProvider(): ReleaseStorageProvider {
    if (this.customProvider) return this.customProvider;
    const client = this.getOrCreateS3Client();

    return {
      async fetchManifestJson(bucket: string, key: string): Promise<string | null> {
        try {
          const resp = await client.send(
            new GetObjectCommand({
              Bucket: bucket,
              Key: key,
            })
          );
          if (!resp.Body) return null;
          return await resp.Body.transformToString('utf8');
        } catch (err: any) {
          const code = err?.name || err?.Code || '';
          const status = err?.$metadata?.httpStatusCode;
          if (code === 'NoSuchKey' || code === 'NotFound' || status === 404) {
            return null;
          }
          throw new AppError(
            502,
            ErrorCode.INTERNAL_ERROR,
            `Gagal membaca manifest rilis dari Cloudflare R2: ${err?.message || 'Storage error'}`
          );
        }
      },
      async createPresignedDownloadUrl(bucket: string, key: string, expiresInSeconds: number): Promise<string> {
        const command = new GetObjectCommand({
          Bucket: bucket,
          Key: key,
        });
        return getSignedUrl(client, command, { expiresIn: expiresInSeconds });
      },
    };
  }

  private parseManifest(raw: string, expectedChannel: ReleaseChannel): KioskReleaseManifest {
    let parsed: any;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new AppError(502, ErrorCode.INTERNAL_ERROR, 'Manifest rilis latest.json di R2 bukan JSON valid.');
    }

    if (
      !parsed ||
      parsed.schemaVersion !== 1 ||
      parsed.channel !== expectedChannel ||
      typeof parsed.version !== 'string' ||
      !parsed.version.trim() ||
      typeof parsed.r2Key !== 'string' ||
      !parsed.r2Key.startsWith(`releases/${expectedChannel}/`) ||
      parsed.r2Key.includes('..') ||
      !SAFE_R2_KEY_REGEX.test(parsed.r2Key.trim()) ||
      !Number.isSafeInteger(parsed.sizeBytes) ||
      parsed.sizeBytes <= 0 ||
      typeof parsed.sha512 !== 'string' ||
      typeof parsed.signature !== 'string'
    ) {
      throw new AppError(502, ErrorCode.INTERNAL_ERROR, 'Struktur manifest rilis latest.json di R2 tidak valid.');
    }

    return {
      schemaVersion: 1,
      channel: expectedChannel,
      version: parsed.version.trim(),
      releasedAt: String(parsed.releasedAt || ''),
      mandatory: Boolean(parsed.mandatory),
      minCloudVersion: parsed.minCloudVersion ? String(parsed.minCloudVersion).trim() : undefined,
      fileName: String(parsed.fileName || `Minja-Photobooth-Setup-${parsed.version.trim()}.exe`),
      r2Key: parsed.r2Key.trim(),
      sizeBytes: parsed.sizeBytes,
      sha512: parsed.sha512.trim().toLowerCase(),
      changelog: Array.isArray(parsed.changelog) ? parsed.changelog.map(String) : [],
      signature: parsed.signature.trim(),
    };
  }

  public async getLatestRelease(channelInput: unknown): Promise<{
    cloudVersion: string;
    channel: ReleaseChannel;
    manifest: KioskReleaseManifest | null;
  }> {
    const channel = this.validateChannel(channelInput);
    const now = Date.now();
    const cached = this.cache.get(channel);

    if (cached && now - cached.fetchedAtMs < MANIFEST_CACHE_TTL_MS) {
      return {
        cloudVersion: this.getCloudVersion(),
        channel,
        manifest: cached.manifest,
      };
    }

    const existingInFlight = this.inFlightFetches.get(channel);
    if (existingInFlight) {
      const manifest = await existingInFlight;
      return {
        cloudVersion: this.getCloudVersion(),
        channel,
        manifest,
      };
    }

    const bucket = this.getReleaseBucketName();
    const manifestKey = `releases/${channel}/latest.json`;
    const fetchPromise = (async () => {
      const raw = await this.getProvider().fetchManifestJson(bucket, manifestKey);
      const parsedManifest = raw ? this.parseManifest(raw, channel) : null;
      this.cache.set(channel, { manifest: parsedManifest, fetchedAtMs: Date.now() });
      return parsedManifest;
    })();

    this.inFlightFetches.set(channel, fetchPromise);
    try {
      const manifest = await fetchPromise;
      return {
        cloudVersion: this.getCloudVersion(),
        channel,
        manifest,
      };
    } finally {
      if (this.inFlightFetches.get(channel) === fetchPromise) {
        this.inFlightFetches.delete(channel);
      }
    }
  }

  public async createReleaseDownloadUrl(
    channelInput: unknown,
    requestedVersion: string
  ): Promise<{
    downloadUrl: string;
    expiresInSeconds: number;
    channel: ReleaseChannel;
    version: string;
    fileName: string;
    sizeBytes: number;
    sha512: string;
  }> {
    const channel = this.validateChannel(channelInput);
    const cleanVersion = String(requestedVersion || '').trim();
    if (!cleanVersion) {
      throw new AppError(400, ErrorCode.VALIDATION_ERROR, 'Parameter version wajib diisi.');
    }

    const { manifest } = await this.getLatestRelease(channel);
    if (!manifest) {
      throw new AppError(404, ErrorCode.NOT_FOUND, `Belum ada rilis aktif untuk channel "${channel}".`);
    }

    if (manifest.version !== cleanVersion) {
      throw new AppError(
        409,
        ErrorCode.CONFLICT,
        `Versi diminta (${cleanVersion}) tidak cocok dengan rilis aktif terbaru (${manifest.version}). Silakan cek pembaruan ulang.`
      );
    }

    const bucket = this.getReleaseBucketName();
    const downloadUrl = await this.getProvider().createPresignedDownloadUrl(
      bucket,
      manifest.r2Key,
      PRESIGNED_DOWNLOAD_TTL_SECONDS
    );

    return {
      downloadUrl,
      expiresInSeconds: PRESIGNED_DOWNLOAD_TTL_SECONDS,
      channel,
      version: manifest.version,
      fileName: manifest.fileName,
      sizeBytes: manifest.sizeBytes,
      sha512: manifest.sha512,
    };
  }
}

export const releaseService = new ReleaseService();
