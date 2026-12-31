// tests/portal-realtime-utils.test.ts
// Unit tests for pure portal realtime helpers shared by Owner, Partner, and Operator portals.

import { describe, it, expect } from 'vitest';
import {
  derivePortalWebSocketUrl,
  formatKioskScreenLabel,
  formatCommandAckFeedback,
  type PortalCommandAckEvent,
} from '../../frontend/src/utils/portalRealtime.ts';

function makeAck(
  overrides: Partial<PortalCommandAckEvent>
): PortalCommandAckEvent {
  return {
    type: 'COMMAND_ACK',
    kioskId: 'kiosk-1',
    partnerId: 'partner-1',
    commandId: 'cmd-1',
    status: 'executed',
    ackedAt: '2026-12-31T10:00:00.000Z',
    ...overrides,
  };
}

describe('portalRealtime helpers', () => {
  describe('derivePortalWebSocketUrl', () => {
    it('converts https API base URL to wss portal WebSocket URL with ticket', () => {
      expect(
        derivePortalWebSocketUrl('https://rich.minja.my.id/api', '/api/portal/ws', 'abc123')
      ).toBe('wss://rich.minja.my.id/api/portal/ws?ticket=abc123');
    });

    it('converts http localhost API base URL to ws portal WebSocket URL with ticket', () => {
      expect(
        derivePortalWebSocketUrl('http://localhost:3000/api', '/api/portal/ws', 'local_ticket')
      ).toBe('ws://localhost:3000/api/portal/ws?ticket=local_ticket');
    });

    it('URL-encodes special characters in ticket and preserves non-ticket query params', () => {
      const ticket = 'tk+1/2=3&evil=1#frag';
      const url = derivePortalWebSocketUrl(
        'https://rich.minja.my.id/api',
        '/api/portal/ws?v=2&ticket=stale#hash',
        ticket
      );
      expect(url).toBe(
        `wss://rich.minja.my.id/api/portal/ws?v=2&ticket=${encodeURIComponent(ticket)}`
      );
    });

    it('rejects empty ticket, empty path, invalid protocols, and protocol-relative paths', () => {
      expect(derivePortalWebSocketUrl('https://rich.minja.my.id/api', '/api/portal/ws', '')).toBeNull();
      expect(derivePortalWebSocketUrl('https://rich.minja.my.id/api', '/api/portal/ws', '   ')).toBeNull();
      expect(derivePortalWebSocketUrl('https://rich.minja.my.id/api', '', 'abc')).toBeNull();
      expect(derivePortalWebSocketUrl('ftp://rich.minja.my.id/api', '/api/portal/ws', 'abc')).toBeNull();
      expect(derivePortalWebSocketUrl('javascript:alert(1)', '/api/portal/ws', 'abc')).toBeNull();
      expect(derivePortalWebSocketUrl('https://rich.minja.my.id/api', '//evil.example/ws', 'abc')).toBeNull();
      expect(derivePortalWebSocketUrl('https://rich.minja.my.id/api', 'api/portal/ws', 'abc')).toBeNull();
      expect(derivePortalWebSocketUrl('not a valid url', '/api/portal/ws', 'abc')).toBeNull();
    });
  });

  describe('formatKioskScreenLabel', () => {
    it('maps all customer flow steps cleanly to Bahasa Indonesia labels and tones', () => {
      expect(formatKioskScreenLabel('WELCOME')).toEqual({ label: 'Standby', tone: 'idle' });
      expect(formatKioskScreenLabel('idle')).toEqual({ label: 'Standby', tone: 'idle' });
      expect(formatKioskScreenLabel('PACKAGE')).toEqual({ label: 'Pilih Paket', tone: 'active' });
      expect(formatKioskScreenLabel('PAYMENT')).toEqual({ label: 'Pembayaran', tone: 'active' });
      expect(formatKioskScreenLabel('CAMERA')).toEqual({ label: 'Sesi Kamera', tone: 'active' });
      expect(formatKioskScreenLabel('EDITOR')).toEqual({ label: 'Edit Frame', tone: 'active' });
      expect(formatKioskScreenLabel('ADD_PRINT')).toEqual({ label: 'Pilih Cetak', tone: 'active' });
      expect(formatKioskScreenLabel('DELIVERY')).toEqual({ label: 'Cetak & Galeri', tone: 'active' });
      expect(formatKioskScreenLabel('MAINTENANCE')).toEqual({ label: 'Maintenance', tone: 'offline' });
      expect(formatKioskScreenLabel('OFFLINE')).toEqual({ label: 'Offline', tone: 'offline' });
      expect(formatKioskScreenLabel('')).toEqual({ label: 'Offline', tone: 'offline' });
      expect(formatKioskScreenLabel(null)).toEqual({ label: 'Offline', tone: 'offline' });
    });

    it('preserves unknown custom screen names with active tone', () => {
      expect(formatKioskScreenLabel('PROMO_VIDEO')).toEqual({ label: 'PROMO_VIDEO', tone: 'active' });
    });
  });

  describe('formatCommandAckFeedback', () => {
    const cases: Array<{ cmd: string; expectedLabel: string }> = [
      { cmd: 'REPRINT', expectedLabel: 'Cetak Ulang' },
      { cmd: 'LOCK', expectedLabel: 'Kunci Booth' },
      { cmd: 'UNLOCK', expectedLabel: 'Buka Kunci Booth' },
      { cmd: 'RESET_SESSION', expectedLabel: 'Reset Sesi' },
      { cmd: 'BYPASS_PAYMENT', expectedLabel: 'Bypass Pembayaran' },
      { cmd: 'REFILL_PAPER', expectedLabel: 'Sinkron Kertas' },
    ];

    it('formats executed/ok, deferred, and failed ACKs with accurate tones and Bahasa Indonesia messages', () => {
      for (const { cmd, expectedLabel } of cases) {
        const executed = formatCommandAckFeedback(
          makeAck({ command: cmd, status: 'executed', message: 'Selesai' }),
          'MJA-01'
        );
        expect(executed).toEqual({
          type: 'success',
          text: `[MJA-01] ${expectedLabel} berhasil dijalankan booth (Selesai).`,
        });

        const ok = formatCommandAckFeedback(makeAck({ command: cmd, status: 'ok' }));
        expect(ok).toEqual({
          type: 'success',
          text: `${expectedLabel} berhasil dijalankan booth.`,
        });

        const deferred = formatCommandAckFeedback(
          makeAck({ command: cmd, status: 'deferred', message: 'Pelanggan sedang foto' }),
          'MJA-01'
        );
        expect(deferred).toEqual({
          type: 'info',
          text: `[MJA-01] ${expectedLabel} ditunda sampai sesi pelanggan selesai (Pelanggan sedang foto).`,
        });

        const failed = formatCommandAckFeedback(
          makeAck({ command: cmd, status: 'failed', message: 'Paper Jam' }),
          'MJA-01'
        );
        expect(failed).toEqual({
          type: 'error',
          text: `[MJA-01] ${expectedLabel} gagal dieksekusi booth (Paper Jam).`,
        });
      }
    });

    it('falls back to info tone for custom status strings', () => {
      expect(
        formatCommandAckFeedback(
          makeAck({ command: 'REPRINT', status: 'queued', message: 'Menunggu printer' }),
          'MJA-02'
        )
      ).toEqual({
        type: 'info',
        text: '[MJA-02] Cetak Ulang: Menunggu printer.',
      });
    });
  });
});
