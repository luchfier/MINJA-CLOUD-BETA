// server/tests/infra-stability-phase5.test.ts
// Offline unit tests untuk verifikasi Fase 5:
// - Rule 8 Test Isolation Guard (assertSafeTestEnvironment: DATABASE_URL, DIRECT_URL, R2, DOKU Prod, Resend)
// - Safe pagination parsing (parseSafeInt) anti-NaN / anti-Prisma 500
// - Shared CSV Formula Injection escaping (escapeCsvCell)
// - TTL 15 menit & batas kapasitas antrean remoteCommandQueue & KioskService print queue
// - SessionNameEngine in-memory date counter pruning (anti memory leak multi-bulan)

import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { assertSafeTestEnvironment } from './setup.js';
import { parseSafeInt, formatWibDateYmd, calculateWibDateRange } from '../src/utils/date.util.js';
import { escapeCsvCell } from '../src/utils/csv.util.js';
import { queueRemoteCommand, popRemoteCommands, clearRemoteCommands } from '../src/utils/remoteCommandQueue.util.js';
import { KioskService } from '../src/services/kiosk.service.js';
import { SessionNameEngine } from '../src/services/sessionNameEngine.service.js';

describe('Fase 5 — Infra Stability, Queue TTL, Safe Pagination & Rule 8 Test Guard', () => {
  it('Rule 8 Guard: Memblokir DATABASE_URL/DIRECT_URL Supabase atau non-localhost & menetralkan kredensial eksternal', () => {
    expect(() =>
      assertSafeTestEnvironment({
        DATABASE_URL: 'postgresql://postgres:secret@db.abc.supabase.co:5432/postgres',
      })
    ).toThrow(/RULE 8 SECURITY GUARD/);

    expect(() =>
      assertSafeTestEnvironment({
        DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/minja_test',
        DIRECT_URL: 'postgresql://postgres:secret@aws-0-ap.pooler.supabase.com:5432/postgres',
      })
    ).toThrow(/RULE 8 SECURITY GUARD/);

    expect(() =>
      assertSafeTestEnvironment({
        DATABASE_URL: 'postgresql://postgres:secret@192.168.1.50:5432/prod',
      })
    ).toThrow(/RULE 8 SECURITY GUARD/);

    const safeEnv: Record<string, string | undefined> = {
      DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/minja_test',
      DIRECT_URL: 'postgresql://postgres:postgres@127.0.0.1:5432/minja_test',
      DOKU_IS_PRODUCTION: 'true',
      RESEND_API_KEY: 're_live_secret',
      SMTP_USER: 'real@minja.my.id',
      SMTP_PASS: 'secret',
      S3_ENDPOINT: 'https://real-acc.r2.cloudflarestorage.com',
      S3_ACCESS_KEY: 'live-key',
      S3_SECRET_KEY: 'live-secret',
    };
    expect(() => assertSafeTestEnvironment(safeEnv)).not.toThrow();
    expect(safeEnv.DOKU_IS_PRODUCTION).toBe('false');
    expect(safeEnv.RESEND_API_KEY).toBe('');
    expect(safeEnv.SMTP_USER).toBe('');
    expect(safeEnv.S3_ENDPOINT).toBe('');
    expect(safeEnv.S3_ACCESS_KEY).toBe('');
    expect(safeEnv.S3_SECRET_KEY).toBe('');
  });

  it('parseSafeInt & WIB utils: Mengembalikan fallback aman untuk input NaN/negatif/ekstrem', () => {
    expect(parseSafeInt('abc', 20, { min: 1, max: 100 })).toBe(20);
    expect(parseSafeInt(undefined, 1, { min: 1, max: 1000 })).toBe(1);
    expect(parseSafeInt('-50', 20, { min: 1, max: 100 })).toBe(1);
    expect(parseSafeInt('999999', 20, { min: 1, max: 100 })).toBe(100);
    expect(parseSafeInt('42', 20, { min: 1, max: 100 })).toBe(42);

    // 2026-12-28T18:00:00Z = 2026-12-29 01:00 WIB
    expect(formatWibDateYmd(new Date('2026-12-28T18:00:00.000Z'))).toBe('2026-12-29');
    const customRange = calculateWibDateRange('custom', '2026-12-28', '2026-12-28');
    expect(customRange.rangeStart.toISOString()).toBe('2026-12-27T17:00:00.000Z');
  });

  it('escapeCsvCell: Menetralkan Excel Formula Injection & menangani kutip/newline sesuai RFC 4180', () => {
    expect(escapeCsvCell('=HYPERLINK("http://evil")')).toBe('"\'=HYPERLINK(""http://evil"")"');
    expect(escapeCsvCell('+1+2')).toBe('"\'+1+2"');
    expect(escapeCsvCell('@SUM(A1:A2)')).toBe('"\'@SUM(A1:A2)"');
    expect(escapeCsvCell('-')).toBe('"-"');
    expect(escapeCsvCell('Baris 1\r\nBaris 2')).toBe('"Baris 1 Baris 2"');
  });

  it('Queue TTL & Caps: Perintah remote & print yang kadaluarsa (>15 menit) otomatis dibuang saat pop', () => {
    const kioskId = 'k-ttl-test';
    clearRemoteCommands(kioskId);
    KioskService.clearPrintCommands(kioskId);

    const staleIso = new Date(Date.now() - 20 * 60 * 1000).toISOString();
    const freshIso = new Date().toISOString();

    queueRemoteCommand(kioskId, {
      id: 'cmd-old',
      type: 'RESET_SESSION',
      reason: 'Stale',
      requestedBy: 'Owner',
      createdAt: staleIso,
    });
    queueRemoteCommand(kioskId, {
      id: 'cmd-fresh',
      type: 'BYPASS_PAYMENT',
      reason: 'Fresh',
      requestedBy: 'Partner',
      createdAt: freshIso,
    });

    const poppedRemote = popRemoteCommands(kioskId);
    expect(poppedRemote).toHaveLength(1);
    expect(poppedRemote[0].id).toBe('cmd-fresh');

    KioskService.queuePrintCommand(kioskId, {
      id: 'print-old',
      sessionId: 'SES-OLD',
      copies: 1,
      reason: 'Stale',
      requestedBy: 'Kasir',
      createdAt: staleIso,
    });
    KioskService.queuePrintCommand(kioskId, {
      id: 'print-fresh',
      sessionId: 'SES-FRESH',
      copies: 2,
      reason: 'Fresh',
      requestedBy: 'Kasir',
      createdAt: freshIso,
    });

    const poppedPrint = KioskService.popPrintCommands(kioskId);
    expect(poppedPrint).toHaveLength(1);
    expect(poppedPrint[0].id).toBe('print-fresh');
  });

  it('SessionNameEngine: Memangkas map inMemorySeqByDate agar tidak bocor memori lintas 40+ hari', async () => {
    const engine = new SessionNameEngine();
    const baseMs = Date.UTC(2026, 0, 1, 5, 0, 0);
    for (let day = 0; day < 45; day++) {
      await engine.generateNextSessionId({ date: new Date(baseMs + day * 86_400_000) });
    }
    const internalSize = ((engine as any).inMemorySeqByDate as Map<string, number>).size;
    expect(internalSize).toBeLessThanOrEqual(30);
  });

  it('VPS Deployment Guard: server.ts bind ke 127.0.0.1, tsconfig mengecualikan test, dan vitest terdaftar di devDependencies', () => {
    const serverRoot = path.resolve(import.meta.dirname, '..');
    const serverSrc = fs.readFileSync(path.join(serverRoot, 'src', 'server.ts'), 'utf8');
    expect(serverSrc).toContain("const host = '127.0.0.1';");
    expect(serverSrc).not.toContain("const host = '0.0.0.0';");

    const tsconfig = JSON.parse(fs.readFileSync(path.join(serverRoot, 'tsconfig.json'), 'utf8'));
    expect(tsconfig.exclude).toContain('src/**/__tests__/**');
    expect(tsconfig.exclude).toContain('src/**/*.test.ts');

    const pkg = JSON.parse(fs.readFileSync(path.join(serverRoot, 'package.json'), 'utf8'));
    expect(typeof pkg.devDependencies?.vitest).toBe('string');
  });
});
