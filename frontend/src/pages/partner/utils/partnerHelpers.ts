// frontend/src/pages/partner/utils/partnerHelpers.ts
// Shared types and pure formatting/sharing/status helpers for PartnerPortal

import { getWibDateOffsetString } from '../../../utils/formatters';
import type { AccessCodeItem, OperatorItem } from '../../../types/api';

export type TabKey = 'analytics' | 'vouchers' | 'sessions' | 'kiosks' | 'operators' | 'passes' | 'receipt';
export type DevicePref = 'auto' | 'desktop' | 'mobile';
export type DeviceMode = 'desktop' | 'mobile';
export type PassEffectiveStatus = 'ACTIVE' | 'USED' | 'EXPIRED' | 'REVOKED';

export type ShowNotificationFn = (successMsg?: string, errorMsg?: string, infoMsg?: string) => void;

export const getDetectedMode = (): DeviceMode => {
  if (typeof window === 'undefined') return 'desktop';
  const ua = navigator.userAgent || '';
  const isMobileUA = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile|mobile|CriOS/i.test(ua);
  const isNarrow = window.innerWidth < 1024;
  return isMobileUA || isNarrow ? 'mobile' : 'desktop';
};

export const formatRp = (val: number): string => {
  return 'Rp ' + Number(val || 0).toLocaleString('id-ID');
};

export const buildDefaultVoucherExpiry = (): string => getWibDateOffsetString(30);

export const buildGalleryShareUrl = (sessionId: string, galleryToken?: string | null): string => {
  const isLocal =
    typeof window !== 'undefined' &&
    (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
  const baseUrl = isLocal ? window.location.origin : 'https://gallery.minja.my.id';
  const tokenQuery = galleryToken ? `?token=${encodeURIComponent(galleryToken)}` : '';
  return `${baseUrl}/s/${encodeURIComponent(sessionId)}${tokenQuery}`;
};

export const getPassEffectiveStatus = (p: AccessCodeItem): PassEffectiveStatus => {
  if (p.status === 'REVOKED') return 'REVOKED';
  if (p.status === 'USED') return 'USED';
  if (p.status === 'EXPIRED' || new Date(p.expiresAt) < new Date()) return 'EXPIRED';
  return 'ACTIVE';
};

export const getWsBadgeMeta = (wsStatus: string) => {
  if (wsStatus === 'connected') {
    return {
      label: 'LIVE · WS',
      wrapper: 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300',
      dot: 'bg-emerald-400 animate-ping',
    };
  }
  if (wsStatus === 'connecting') {
    return {
      label: 'Menyambung...',
      wrapper: 'bg-amber-500/10 border-amber-500/30 text-amber-300',
      dot: 'bg-amber-400 animate-pulse',
    };
  }
  return {
    label: 'Offline',
    wrapper: 'bg-slate-800 border-slate-700 text-slate-400',
    dot: 'bg-slate-500',
  };
};

// Helper: Buka WhatsApp langsung tanpa API (100% Client-side Direct URL)
export const sendWhatsApp = (text: string, phone?: string): void => {
  let cleanPhone = phone ? phone.replace(/[^0-9]/g, '') : '';
  if (cleanPhone.startsWith('0')) {
    cleanPhone = '62' + cleanPhone.slice(1);
  }
  const url = cleanPhone
    ? `https://wa.me/${cleanPhone}?text=${encodeURIComponent(text)}`
    : `https://wa.me/?text=${encodeURIComponent(text)}`;
  window.open(url, '_blank', 'noopener,noreferrer');
};

// Kirim rincian PASS ke WhatsApp Operator / Kasir (Tanpa API)
export const sharePassToOperator = (pass: AccessCodeItem, opPhone?: string): void => {
  const formattedExpires = new Date(pass.expiresAt).toLocaleString('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  const boothName = pass.kioskCode ? `[${pass.kioskCode}] ${pass.kioskName}` : 'Semua Booth Cabang';
  const note = pass.customerNote ? `"${pass.customerNote}"` : '-';
  const passTypeStr =
    pass.type === 'EXTRA_PRINT' ? `Cetak Tambahan (+${pass.extraPrints || 1} Lembar)` : 'Sesi Foto Penuh';

  const msg =
    `Halo Kasir / Operator! 👋\n` +
    `Mitra telah menerbitkan *Kode PASS Tunai* baru untuk booth:\n\n` +
    `🔑 *Kode PASS:* ${pass.code}\n` +
    `📦 *Paket:* ${pass.packageName}\n` +
    `🏷️ *Tipe:* ${passTypeStr}\n` +
    `💰 *Nominal Tunai:* ${formatRp(pass.amount)}\n` +
    `📍 *Booth Tujuan:* ${boothName}\n` +
    `📝 *Catatan:* ${note}\n` +
    `⏰ *Batas Waktu:* ${formattedExpires} WIB\n\n` +
    `Mohon serahkan kode ini kepada pelanggan untuk digunakan di booth atau input di kasir. Terima kasih! 🚀📸`;

  sendWhatsApp(msg, opPhone);
};

// Kirim rincian PASS ke WhatsApp Pelanggan (Tanpa API)
export const sharePassToCustomer = (pass: AccessCodeItem, custPhone?: string): void => {
  const formattedExpires = new Date(pass.expiresAt).toLocaleString('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  const boothName = pass.kioskCode ? `[${pass.kioskCode}] ${pass.kioskName}` : 'Booth Minja';

  const msg =
    `Halo! Terima kasih telah berkunjung ke MinjaPhotobooth. 📸✨\n\n` +
    `Berikut adalah *Kode Akses Foto Tunai* Anda:\n\n` +
    `🔑 *Kode PASS:* ${pass.code}\n` +
    `📦 *Paket:* ${pass.packageName}\n` +
    `💰 *Nominal:* ${formatRp(pass.amount)}\n` +
    `📍 *Booth:* ${boothName}\n` +
    `⏰ *Berlaku Hingga:* ${formattedExpires} WIB\n\n` +
    `👉 *Cara Pakai:* Sentuh tombol "Kode Akses / Voucher Tunai" pada layar booth dan masukkan kode di atas untuk memulai sesi foto. Selamat berfoto! 🎉`;

  sendWhatsApp(msg, custPhone);
};

// Kirim info akun kasir via WhatsApp (Tanpa API)
export const shareOperatorInfoViaWa = (op: OperatorItem): void => {
  const kioskName = op.kiosk ? `[${op.kiosk.code}] ${op.kiosk.name}` : 'Akses ke Seluruh Booth Cabang';
  const portalUrl = `${window.location.origin}/operator`;
  const msg =
    `Halo ${op.name}! 👋\n` +
    `Berikut adalah informasi akun Kasir Lapangan MinjaPhotobooth Anda:\n\n` +
    `👤 *Nama:* ${op.name}\n` +
    `🔑 *Username:* @${op.username}\n` +
    `📍 *Booth Penugasan:* ${kioskName}\n` +
    `🌐 *Link Portal Kasir:* ${portalUrl}\n\n` +
    `Silakan buka link di atas menggunakan smartphone/laptop dan login dengan username serta PIN 4-digit Anda. Selamat bertugas! 🚀💼`;

  sendWhatsApp(msg);
};
