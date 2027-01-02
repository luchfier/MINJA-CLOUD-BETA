// frontend/src/pages/owner/utils/ownerHelpers.ts
// Shared types and pure formatting/status/WS helpers for OwnerPortal

import {
  Smartphone,
  Banknote,
  KeyRound,
  Printer,
  Ticket,
  Layers,
} from 'lucide-react';
import type {
  KioskItem,
  PartnerItem,
  TransactionCategory,
} from '../../../types/api';
import type { LiveBoothState } from '../../../utils/portalRealtime';

export type TabKey = 'overview' | 'partners' | 'fleet' | 'sessions' | 'transactions' | 'system';
export type DevicePref = 'auto' | 'desktop' | 'mobile';
export type DeviceMode = 'desktop' | 'mobile';
export type NetworkPeriod =
  | 'today'
  | 'yesterday'
  | '7d'
  | '30d'
  | 'this_month'
  | 'last_month'
  | 'custom';
export type TxDateMode = 'today' | 'monthly' | 'custom' | 'all';
export type DrilldownSubTab = 'booths' | 'vouchers' | 'cashiers' | 'financials' | 'passes';

export type FeedbackType = 'success' | 'info' | 'error';
export interface FeedbackMessage {
  type: FeedbackType;
  text: string;
}
export type ShowFeedbackFn = (type: FeedbackType, text: string) => void;

export interface CreatedPartnerResult {
  id: string;
  name: string;
  email: string;
  password: string;
  phone?: string | null;
  revenueSharePct: number;
}

export const getDetectedMode = (): DeviceMode => {
  if (typeof window === 'undefined') return 'desktop';
  const ua = navigator.userAgent || '';
  const isMobileUA =
    /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile|mobile|CriOS/i.test(ua);
  const isNarrow = window.innerWidth < 1024;
  return isMobileUA || isNarrow ? 'mobile' : 'desktop';
};

export const formatWhatsAppNumber = (raw?: string | null): string => {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) return `62${digits.slice(1)}`;
  if (digits.startsWith('8')) return `62${digits}`;
  return digits;
};

export const buildPartnerHandoverText = (p: {
  name: string;
  email: string;
  password: string;
  revenueSharePct: number;
}): string => {
  const royaltyPct = 100 - p.revenueSharePct;
  return [
    `Halo *${p.name}*,`,
    `Akun Portal Mitra MinjaPhotobooth Anda telah aktif!`,
    ``,
    `🔗 *Portal Mitra:* https://rich.minja.my.id/partner`,
    `📧 *Email Login:* ${p.email}`,
    `🔑 *Password Awal:* ${p.password}`,
    `📊 *Bagi Hasil:* Mitra ${p.revenueSharePct}% • Royalty Minja ${royaltyPct}%`,
    ``,
    `Demi keamanan, silakan segera ubah password setelah login pertama di menu Pengaturan Akun.`,
  ].join('\n');
};

export const buildBoothActivationGuideText = (k: KioskItem, partners: PartnerItem[]): string => {
  const partnerName = partners.find((p) => p.id === k.partnerId)?.name || 'Pusat Minja (Direct)';
  const lines = [
    `🖥️ *Panduan Aktivasi Booth MinjaPhotobooth*`,
    ``,
    `• *Kode Booth:* ${k.code}`,
    `• *Nama Booth:* ${k.name}`,
    `• *Lokasi:* ${k.location}`,
    `• *Mitra:* ${partnerName}`,
    `• *Status Awal:* ${k.isLocked ? 'Terkunci / Persiapan' : 'Aktif / Siap Pakai'}`,
    ``,
    `🔑 *BOOTH API KEY (1 Key = 1 PC Fisik):*`,
    `${k.apiKey}`,
    ``,
    `📋 *Langkah Aktivasi di PC Booth:*`,
    `1. Buka aplikasi desktop *Minja Photobooth* (minja-app).`,
    `2. Tempel API Key di atas pada *Layar Aktivasi* (atau Admin → Integrasi API).`,
    `3. Identitas booth, penyimpanan galeri R2, & QRIS DOKU otomatis terhubung.`,
  ];
  if (k.isLocked) {
    lines.push(
      ``,
      `⚠️ _Catatan: Booth disetel Terkunci (Persiapan). Hubungi Owner untuk membuka kunci saat siap beroperasi._`
    );
  }
  return lines.join('\n');
};

export const computeNextAutoKioskCode = (kiosks: KioskItem[]): string => {
  const existingCodes = new Set(kiosks.map((k) => k.code.trim().toUpperCase()));
  let seq = kiosks.length + 1;
  let candidate = `MJA-${String(seq).padStart(2, '0')}`;
  while (existingCodes.has(candidate)) {
    seq++;
    candidate = `MJA-${String(seq).padStart(2, '0')}`;
  }
  return candidate;
};

// Helper Warna Kategori Transaksi
export const getCategoryBadgeInfo = (cat: TransactionCategory) => {
  switch (cat) {
    case 'QRIS':
      return { label: 'QRIS (DOKU)', icon: Smartphone, bg: 'bg-violet-500/15 text-violet-300 border-violet-500/30' };
    case 'CASH_DESK':
      return { label: 'Tunai Kasir', icon: Banknote, bg: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' };
    case 'CASH_PASSCODE':
      return { label: 'Kode Akses (PASS)', icon: KeyRound, bg: 'bg-amber-500/15 text-amber-300 border-amber-500/30' };
    case 'EXTRA_PRINTS':
      return { label: 'Cetak Tambahan', icon: Printer, bg: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30' };
    case 'VOUCHER_PROMO':
      return { label: 'Diskon Voucher', icon: Ticket, bg: 'bg-rose-500/15 text-rose-300 border-rose-500/30' };
    default:
      return { label: 'Lainnya', icon: Layers, bg: 'bg-slate-500/15 text-slate-300 border-slate-500/30' };
  }
};

// Helper Status Counts (realtime WS state takes precedence when present)
export const isKioskEffectivelyOnline = (
  k: KioskItem,
  liveBoothsById: Record<string, LiveBoothState>
): boolean => {
  const live = liveBoothsById[k.id];
  return live ? Boolean(live.online) : ['ONLINE', 'IN_SESSION', 'PRINTING'].includes(k.status);
};

export const isKioskEffectivelyOffline = (
  k: KioskItem,
  liveBoothsById: Record<string, LiveBoothState>
): boolean => {
  const live = liveBoothsById[k.id];
  return live ? !live.online : k.status === 'OFFLINE';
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
