// frontend/src/pages/owner/tabs/SystemSettingsTab.tsx
// TAB PENGATURAN GLOBAL WEB, PROFIL LOGIN OWNER, AUDIT LOG KEAMANAN & SYSTEM HEALTH

import React, { useState, useEffect, useCallback } from 'react';
import {
  Activity,
  ShieldCheck,
  Globe,
  FileSearch,
  KeyRound,
  Save,
  RefreshCw,
  Upload,
  Trash2,
  UserCheck,
  Server,
  CreditCard,
  Copy,
  CheckCircle2,
  AlertTriangle,
  Zap,
} from 'lucide-react';
import { cloudApi, getApiBaseUrl } from '../../../services/cloudApi';
import { copyToClipboard } from '../../../utils/clipboard';
import {
  AdminProfileDto,
  OwnerAuditLogItem,
  OwnerCloudSettingsDto,
  SystemHealthDto,
} from '../../../types/api';

export interface SystemSettingsTabProps {
  token: string;
  showFeedback: (type: 'success' | 'error', text: string) => void;
  onOpenChangePassword: () => void;
}

const DEFAULT_SETTINGS: OwnerCloudSettingsDto = {
  boothName: 'MinjaPhotobooth',
  brandTitle: 'Minja Photobooth',
  welcomeText: 'Selamat datang!',
  primaryColor: '#6C5CE7',
  secondaryColor: '#A29BFE',
  logoUrl: '',
  wallpaperUrl: '',
  emailDeliveryEnabled: true,
  galleryEnabled: true,
  livePhotoEnabled: true,
  whatsappNumber: '',
  instagramHandle: '',
  studioAddress: '',
  promoHeadline: '',
  promoSubheadline: '',
};

export const SystemSettingsTab: React.FC<SystemSettingsTabProps> = ({
  token,
  showFeedback,
  onOpenChangePassword,
}) => {
  // 1. System Health & DOKU Gateway Status
  const [health, setHealth] = useState<SystemHealthDto | null>(null);
  const [isLoadingHealth, setIsLoadingHealth] = useState(false);
  const [dokuStatus, setDokuStatus] = useState<{
    configured: boolean;
    mode?: 'checkout' | 'snap';
    configuredModeSetting?: 'auto' | 'checkout' | 'snap';
    checkoutMethods?: string[];
    isProduction: boolean;
    environment: 'production' | 'sandbox';
    baseUrl: string;
    hasClientId: boolean;
    hasSecretKey: boolean;
    hasPrivateKey: boolean;
    hasMerchantId: boolean;
    terminalId: string;
    webhookUrl: string;
    checkoutWebhookUrl?: string;
    snapWebhookUrl?: string;
    missingFields: string[];
  } | null>(null);
  const [isLoadingDoku, setIsLoadingDoku] = useState(false);
  const [isTestingDoku, setIsTestingDoku] = useState(false);
  const [dokuTestResult, setDokuTestResult] = useState<{ success: boolean; message: string } | null>(null);

  // 2. Owner Profile & Credentials
  const [adminProfile, setAdminProfile] = useState<AdminProfileDto | null>(null);
  const [usernameInput, setUsernameInput] = useState('');
  const [emailInput, setEmailInput] = useState('');
  const [verifyPasswordInput, setVerifyPasswordInput] = useState('');
  const [isSavingProfile, setIsSavingProfile] = useState(false);

  // 3. Global Cloud Branding & Feature Flags
  const [settings, setSettings] = useState<OwnerCloudSettingsDto>(DEFAULT_SETTINGS);
  const [isLoadingSettings, setIsLoadingSettings] = useState(false);
  const [isSavingSettings, setIsSavingSettings] = useState(false);

  // 4. Security Audit Logs
  const [auditLogs, setAuditLogs] = useState<OwnerAuditLogItem[]>([]);
  const [auditTotal, setAuditTotal] = useState(0);
  const [auditPage, setAuditPage] = useState(1);
  const [auditTotalPages, setAuditTotalPages] = useState(1);
  const [auditActionFilter, setAuditActionFilter] = useState('ALL');
  const [auditSearch, setAuditSearch] = useState('');
  const [isLoadingLogs, setIsLoadingLogs] = useState(false);

  const resolveAssetPreview = (url?: string | null) => {
    if (!url) return '';
    if (url.startsWith('/storage/')) {
      return `${getApiBaseUrl().replace(/\/api$/, '')}${url}`;
    }
    return url;
  };

  const loadHealth = useCallback(async () => {
    setIsLoadingHealth(true);
    try {
      const res = await cloudApi.getSystemHealth();
      if (res.success && res.data) {
        setHealth(res.data);
      }
    } finally {
      setIsLoadingHealth(false);
    }
  }, []);

  const loadDokuStatus = useCallback(async () => {
    setIsLoadingDoku(true);
    try {
      const res = await cloudApi.getOwnerDokuStatus(token);
      if (res.success && res.data) {
        setDokuStatus(res.data);
      }
    } finally {
      setIsLoadingDoku(false);
    }
  }, [token]);

  const handleTestDoku = async () => {
    setIsTestingDoku(true);
    setDokuTestResult(null);
    try {
      const res = await cloudApi.testOwnerDokuConnection(token);
      if (res.success && res.data) {
        setDokuTestResult({ success: res.data.success, message: res.data.message });
        showFeedback(res.data.success ? 'success' : 'error', res.data.message);
      } else {
        const msg = !res.success ? res.error.message : 'Gagal menguji koneksi DOKU.';
        setDokuTestResult({ success: false, message: msg });
        showFeedback('error', msg);
      }
      await loadDokuStatus();
    } finally {
      setIsTestingDoku(false);
    }
  };

  const loadProfileAndSettings = useCallback(async () => {
    setIsLoadingSettings(true);
    try {
      const [profileRes, settingsRes] = await Promise.all([
        cloudApi.getAdminProfile(token),
        cloudApi.getOwnerSettings(token),
      ]);
      if (profileRes.success && profileRes.data) {
        setAdminProfile(profileRes.data);
        setUsernameInput(profileRes.data.username || '');
        setEmailInput(profileRes.data.email || '');
      }
      if (settingsRes.success && settingsRes.data) {
        setSettings({
          ...DEFAULT_SETTINGS,
          ...settingsRes.data,
        });
      }
    } finally {
      setIsLoadingSettings(false);
    }
  }, [token]);

  const loadAuditLogs = useCallback(async () => {
    setIsLoadingLogs(true);
    try {
      const res = await cloudApi.getOwnerAuditLogs(token, {
        action: auditActionFilter !== 'ALL' ? auditActionFilter : undefined,
        search: auditSearch.trim() || undefined,
        page: auditPage,
        limit: 15,
      });
      if (res.success && res.data) {
        setAuditLogs(res.data.items);
        setAuditTotal(res.data.total);
        setAuditTotalPages(res.data.totalPages || 1);
      }
    } finally {
      setIsLoadingLogs(false);
    }
  }, [token, auditActionFilter, auditSearch, auditPage]);

  useEffect(() => {
    loadHealth();
    loadDokuStatus();
    loadProfileAndSettings();
  }, [loadHealth, loadDokuStatus, loadProfileAndSettings]);

  useEffect(() => {
    loadAuditLogs();
  }, [loadAuditLogs]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!verifyPasswordInput) {
      showFeedback('error', 'Masukkan password Owner saat ini untuk verifikasi perubahan.');
      return;
    }
    setIsSavingProfile(true);
    try {
      const res = await cloudApi.updateAdminProfile(token, {
        username: usernameInput.trim(),
        email: emailInput.trim() ? emailInput.trim() : null,
        currentPassword: verifyPasswordInput,
      });
      if (res.success && res.data) {
        setAdminProfile(res.data);
        setVerifyPasswordInput('');
        showFeedback('success', 'Profil & kredensial login Owner berhasil diperbarui!');
        loadAuditLogs();
      } else {
        showFeedback('error', !res.success ? res.error?.message || 'Gagal memperbarui profil Owner' : 'Gagal memperbarui profil Owner');
      }
    } finally {
      setIsSavingProfile(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSavingSettings(true);
    try {
      const res = await cloudApi.updateOwnerSettings(token, {
        boothName: settings.boothName.trim() || 'MinjaPhotobooth',
        brandTitle: settings.brandTitle.trim() || 'Minja Photobooth',
        welcomeText: settings.welcomeText?.trim() || 'Selamat datang!',
        primaryColor: settings.primaryColor,
        secondaryColor: settings.secondaryColor,
        logoUrl: settings.logoUrl?.trim() || null,
        wallpaperUrl: settings.wallpaperUrl?.trim() || null,
        emailDeliveryEnabled: settings.emailDeliveryEnabled,
        galleryEnabled: settings.galleryEnabled,
        livePhotoEnabled: settings.livePhotoEnabled,
        whatsappNumber: settings.whatsappNumber?.trim() || null,
        instagramHandle: settings.instagramHandle?.trim() || null,
        studioAddress: settings.studioAddress?.trim() || null,
        promoHeadline: settings.promoHeadline?.trim() || null,
        promoSubheadline: settings.promoSubheadline?.trim() || null,
      });
      if (res.success && res.data) {
        setSettings({ ...DEFAULT_SETTINGS, ...res.data });
        showFeedback('success', 'Pengaturan global Landing Page & Galeri berhasil disimpan!');
      } else {
        showFeedback('error', !res.success ? res.error?.message || 'Gagal menyimpan pengaturan sistem' : 'Gagal menyimpan pengaturan sistem');
      }
    } finally {
      setIsSavingSettings(false);
    }
  };

  const handleImageFileSelect = (
    field: 'logoUrl' | 'wallpaperUrl',
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const allowedTypes = new Set(['image/png', 'image/jpeg', 'image/webp']);
    if (!allowedTypes.has(file.type.toLowerCase())) {
      showFeedback('error', 'Format gambar wajib PNG, JPG, atau WebP (SVG tidak diizinkan demi keamanan).');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      showFeedback('error', 'Ukuran gambar maksimal 2 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      setSettings((prev) => ({ ...prev, [field]: result }));
      showFeedback('success', 'Gambar dimuat ke pratinjau. Klik "Simpan Pengaturan Web" untuk menyimpan.');
    };
    reader.readAsDataURL(file);
  };

  const formatUptime = (sec: number) => {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    return `${h}j ${m}m ${s}d`;
  };

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Header & System Health Strip */}
      <div className="p-4 sm:p-5 rounded-2xl sm:rounded-3xl bg-slate-900/60 border border-slate-800 shadow-xl flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <span className="text-[10px] font-mono uppercase text-indigo-400 font-bold">
            System Governance & Security Center
          </span>
          <h1 className="text-lg sm:text-2xl font-black text-white mt-0.5 flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-indigo-400" />
            <span>Pengaturan Sistem & Audit Keamanan</span>
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Kelola profil login Owner, branding global web minja.my.id, kesehatan server VPS, dan log aktivitas keamanan
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 bg-slate-950/80 border border-slate-800 rounded-2xl p-3 text-xs">
          <div className="flex items-center gap-1.5">
            <Server className="w-4 h-4 text-indigo-400" />
            <span className="text-slate-400">API v{health?.version || __APP_VERSION__}</span>
          </div>
          <span
            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
              health?.database === 'connected'
                ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                : 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
            }`}
          >
            DB: {health?.database === 'connected' ? 'TERHUBUNG' : 'TERPUTUS'}
          </span>
          {health && (
            <span className="font-mono text-[11px] text-slate-300">
              <Activity className="w-3 h-3 inline mr-1 text-emerald-400" />
              Uptime {formatUptime(health.uptime)}
            </span>
          )}
          <button
            type="button"
            onClick={loadHealth}
            disabled={isLoadingHealth}
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
            title="Periksa ulang status server"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoadingHealth ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* PAYMENT GATEWAY STATUS CARD: DOKU SNAP BI QRIS TERPUSAT DI VPS */}
      <div className="p-5 rounded-3xl bg-slate-900/80 border border-slate-800 shadow-xl space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-3.5">
          <div>
            <h2 className="text-sm font-black text-white flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-emerald-400" />
              <span>
                Payment Gateway —{' '}
                {dokuStatus?.mode === 'snap'
                  ? 'DOKU SNAP BI Direct QRIS'
                  : 'DOKU Checkout QRIS (Tanpa Merchant ID)'}{' '}
                (Terpusat di VPS)
              </span>
            </h2>
            <p className="text-[11px] text-slate-400 mt-0.5">
              {dokuStatus?.mode === 'snap'
                ? 'Mode SNAP BI aktif — Secret Key & RSA Private Key disimpan aman di VPS.'
                : 'Mode DOKU Checkout aktif — cukup Client-Id & Secret-Key di .env VPS (tanpa verifikasi ASPI/Merchant ID).'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {dokuStatus && (
              <>
                <span className="px-2.5 py-1 rounded-full text-[10px] font-black uppercase border bg-indigo-500/15 text-indigo-300 border-indigo-500/30">
                  {dokuStatus.mode === 'snap' ? 'SNAP BI' : 'CHECKOUT'}
                </span>
                <span
                  className={`px-2.5 py-1 rounded-full text-[10px] font-black uppercase border ${
                    dokuStatus.isProduction
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                      : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                  }`}
                >
                  {dokuStatus.isProduction ? 'PRODUCTION' : 'SANDBOX'}
                </span>
                <span
                  className={`px-2.5 py-1 rounded-full text-[10px] font-black border ${
                    dokuStatus.configured
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                      : 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                  }`}
                >
                  {dokuStatus.configured ? 'SIAP TRANSAKSI' : 'BELUM LENGKAP'}
                </span>
              </>
            )}

            <button
              type="button"
              onClick={loadDokuStatus}
              disabled={isLoadingDoku}
              className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer disabled:opacity-50"
              title="Segarkan status DOKU"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoadingDoku ? 'animate-spin' : ''}`} />
            </button>

            <button
              type="button"
              onClick={handleTestDoku}
              disabled={isTestingDoku}
              className="px-3.5 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Zap className={`w-3.5 h-3.5 ${isTestingDoku ? 'animate-pulse' : ''}`} />
              <span>{isTestingDoku ? 'Menguji Koneksi...' : 'Uji Koneksi DOKU'}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Checklist Kredensial VPS */}
          <div className="lg:col-span-6 grid grid-cols-2 gap-2">
            {[
              { label: 'Client-Id', ok: Boolean(dokuStatus?.hasClientId), optional: false },
              { label: 'Secret-Key', ok: Boolean(dokuStatus?.hasSecretKey), optional: false },
              { label: 'RSA Private Key', ok: Boolean(dokuStatus?.hasPrivateKey), optional: dokuStatus?.mode !== 'snap' },
              { label: 'Merchant ID', ok: Boolean(dokuStatus?.hasMerchantId), optional: dokuStatus?.mode !== 'snap' },
            ].map((item) => (
              <div
                key={item.label}
                className={`px-3 py-2 rounded-xl border text-xs flex items-center justify-between ${
                  item.ok
                    ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-200'
                    : item.optional
                      ? 'bg-slate-950/50 border-slate-800/80 text-slate-400'
                      : 'bg-slate-950/70 border-slate-800 text-slate-400'
                }`}
              >
                <span className="font-semibold">
                  {item.label}
                  {item.optional && !item.ok ? (
                    <span className="ml-1 text-[9px] font-normal text-slate-500">(Opsional)</span>
                  ) : null}
                </span>
                {item.ok ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                ) : item.optional ? (
                  <span className="text-[9px] font-mono text-slate-500">N/A</span>
                ) : (
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                )}
              </div>
            ))}
          </div>

          {/* Webhook URL & Panduan */}
          <div className="lg:col-span-6 p-3.5 rounded-2xl bg-slate-950/70 border border-slate-800 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Notification / Webhook URL (Pasang di Dashboard DOKU)
              </span>
              <button
                type="button"
                onClick={async () => {
                  const url = dokuStatus?.webhookUrl || 'https://rich.minja.my.id/api/payments/doku/checkout-webhook';
                  const ok = await copyToClipboard(url);
                  showFeedback(ok ? 'success' : 'error', ok ? 'Webhook URL DOKU disalin!' : 'Gagal menyalin URL.');
                }}
                className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[10px] font-bold flex items-center gap-1 cursor-pointer"
              >
                <Copy className="w-3 h-3" />
                <span>Salin</span>
              </button>
            </div>
            <div className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 font-mono text-[11px] text-emerald-300 truncate">
              {dokuStatus?.webhookUrl || 'https://rich.minja.my.id/api/payments/doku/checkout-webhook'}
            </div>
            <p className="text-[10px] text-slate-400">
              {dokuStatus?.mode === 'snap'
                ? 'Generate kunci RSA di VPS via npm run doku:keygen lalu unggah Public Key ke Dashboard DOKU.'
                : 'Pasang URL ini di DOKU Dashboard → Settings → Configuration → Notification URL.'}
            </p>
          </div>
        </div>

        {dokuTestResult && (
          <div
            className={`p-3 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
              dokuTestResult.success
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
            }`}
          >
            {dokuTestResult.success ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>{dokuTestResult.message}</span>
          </div>
        )}
      </div>

      {/* 2-COLUMN GRID: OWNER PROFILE & GLOBAL BRANDING */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* LEFT (5 cols): PROFIL & KREDENSIAL OWNER */}
        <div className="xl:col-span-5 p-5 rounded-3xl bg-slate-900/80 border border-slate-800 shadow-xl space-y-4">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <div>
              <h2 className="text-sm font-black text-white flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-indigo-400" />
                <span>Profil & Kredensial Login Owner</span>
              </h2>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Ubah username atau email login Super Admin Console
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenChangePassword}
              className="px-3 py-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>Ganti Password</span>
            </button>
          </div>

          <form onSubmit={handleSaveProfile} className="space-y-3.5">
            <div>
              <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                Username Login Owner
              </label>
              <input
                type="text"
                required
                minLength={3}
                value={usernameInput}
                onChange={(e) => setUsernameInput(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2 text-xs text-white font-mono focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div>
              <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                Email Login Owner
              </label>
              <input
                type="email"
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                placeholder="owner@minja.my.id"
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div>
              <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                Password Saat Ini (Wajib Verifikasi)
              </label>
              <input
                type="password"
                required
                minLength={4}
                value={verifyPasswordInput}
                onChange={(e) => setVerifyPasswordInput(e.target.value)}
                placeholder="Masukkan password aktif untuk menyimpan..."
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2 text-xs text-white font-mono focus:outline-none focus:border-indigo-500"
              />
            </div>

            {adminProfile?.lastLoginAt && (
              <p className="text-[10px] text-slate-500 font-mono">
                Login terakhir tercatat: {new Date(adminProfile.lastLoginAt).toLocaleString('id-ID')} WIB
              </p>
            )}

            <button
              type="submit"
              disabled={isSavingProfile}
              className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{isSavingProfile ? 'Menyimpan...' : 'Simpan Username & Email Owner'}</span>
            </button>
          </form>
        </div>

        {/* RIGHT (7 cols): GLOBAL BRANDING & WEB CONFIG */}
        <div className="xl:col-span-7 p-5 rounded-3xl bg-slate-900/80 border border-slate-800 shadow-xl space-y-4">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <div>
              <h2 className="text-sm font-black text-white flex items-center gap-2">
                <Globe className="w-4 h-4 text-emerald-400" />
                <span>Branding Global Landing Page & Galeri Web</span>
              </h2>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Mengatur identitas publik minja.my.id & gallery.minja.my.id secara terpusat
              </p>
            </div>
            {isLoadingSettings && <RefreshCw className="w-4 h-4 animate-spin text-indigo-400" />}
          </div>

          <form onSubmit={handleSaveSettings} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-[11px] font-semibold text-slate-300 block mb-1">Nama Brand / Studio</label>
                <input
                  type="text"
                  required
                  value={settings.boothName}
                  onChange={(e) => setSettings({ ...settings, boothName: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-slate-300 block mb-1">Tagline Utama</label>
                <input
                  type="text"
                  required
                  value={settings.brandTitle}
                  onChange={(e) => setSettings({ ...settings, brandTitle: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-slate-300 block mb-1">No. WhatsApp Bisnis</label>
                <input
                  type="text"
                  value={settings.whatsappNumber || ''}
                  onChange={(e) => setSettings({ ...settings, whatsappNumber: e.target.value })}
                  placeholder="62812xxxxxxx"
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white font-mono"
                />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-slate-300 block mb-1">Instagram Handle</label>
                <input
                  type="text"
                  value={settings.instagramHandle || ''}
                  onChange={(e) => setSettings({ ...settings, instagramHandle: e.target.value })}
                  placeholder="@minjabooth"
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
                />
              </div>
            </div>

            <div>
              <label className="text-[11px] font-semibold text-slate-300 block mb-1">Alamat Studio / Kantor Pusat</label>
              <input
                type="text"
                value={settings.studioAddress || ''}
                onChange={(e) => setSettings({ ...settings, studioAddress: e.target.value })}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-[11px] font-semibold text-slate-300 block mb-1">Headline Promo Landing</label>
                <input
                  type="text"
                  value={settings.promoHeadline || ''}
                  onChange={(e) => setSettings({ ...settings, promoHeadline: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[11px] font-semibold text-slate-300 block mb-1">Warna Primer</label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="color"
                      value={settings.primaryColor || '#6C5CE7'}
                      onChange={(e) => setSettings({ ...settings, primaryColor: e.target.value })}
                      className="w-9 h-8 rounded bg-transparent cursor-pointer"
                    />
                    <input
                      type="text"
                      value={settings.primaryColor || ''}
                      onChange={(e) => setSettings({ ...settings, primaryColor: e.target.value })}
                      className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2 py-1.5 text-[11px] font-mono text-white"
                    />
                  </div>
                </div>
                <div>
                  <label className="text-[11px] font-semibold text-slate-300 block mb-1">Warna Aksen</label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="color"
                      value={settings.secondaryColor || '#A29BFE'}
                      onChange={(e) => setSettings({ ...settings, secondaryColor: e.target.value })}
                      className="w-9 h-8 rounded bg-transparent cursor-pointer"
                    />
                    <input
                      type="text"
                      value={settings.secondaryColor || ''}
                      onChange={(e) => setSettings({ ...settings, secondaryColor: e.target.value })}
                      className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2 py-1.5 text-[11px] font-mono text-white"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Logo & Wallpaper (Disimpan sebagai file disk /storage/branding/ di VPS) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div className="p-3 rounded-2xl bg-slate-950/70 border border-slate-800 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-slate-300">Logo Brand Web</span>
                  <div className="flex items-center gap-1">
                    <label className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[10px] font-bold text-white cursor-pointer flex items-center gap-1">
                      <Upload className="w-3 h-3" />
                      <span>Upload</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="hidden"
                        onChange={(e) => handleImageFileSelect('logoUrl', e)}
                      />
                    </label>
                    {settings.logoUrl && (
                      <button
                        type="button"
                        onClick={() => setSettings({ ...settings, logoUrl: '' })}
                        className="p-1 rounded-lg bg-rose-500/15 text-rose-400 hover:bg-rose-500/25 cursor-pointer"
                        title="Hapus Logo"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
                {settings.logoUrl && (
                  <img
                    src={resolveAssetPreview(settings.logoUrl)}
                    alt="Preview Logo"
                    className="h-10 object-contain rounded bg-white/5 p-1"
                  />
                )}
              </div>

              <div className="p-3 rounded-2xl bg-slate-950/70 border border-slate-800 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-slate-300">Wallpaper Hero</span>
                  <div className="flex items-center gap-1">
                    <label className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[10px] font-bold text-white cursor-pointer flex items-center gap-1">
                      <Upload className="w-3 h-3" />
                      <span>Upload</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="hidden"
                        onChange={(e) => handleImageFileSelect('wallpaperUrl', e)}
                      />
                    </label>
                    {settings.wallpaperUrl && (
                      <button
                        type="button"
                        onClick={() => setSettings({ ...settings, wallpaperUrl: '' })}
                        className="p-1 rounded-lg bg-rose-500/15 text-rose-400 hover:bg-rose-500/25 cursor-pointer"
                        title="Hapus Wallpaper"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
                {settings.wallpaperUrl && (
                  <img
                    src={resolveAssetPreview(settings.wallpaperUrl)}
                    alt="Preview Wallpaper"
                    className="h-10 w-full object-cover rounded"
                  />
                )}
              </div>
            </div>

            {/* Feature Flags */}
            <div className="flex flex-wrap items-center gap-4 pt-1 text-xs">
              <label className="flex items-center gap-2 cursor-pointer text-slate-300">
                <input
                  type="checkbox"
                  checked={settings.galleryEnabled}
                  onChange={(e) => setSettings({ ...settings, galleryEnabled: e.target.checked })}
                  className="rounded accent-emerald-500"
                />
                <span>Galeri Cloud 48 Jam Aktif</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer text-slate-300">
                <input
                  type="checkbox"
                  checked={settings.emailDeliveryEnabled}
                  onChange={(e) => setSettings({ ...settings, emailDeliveryEnabled: e.target.checked })}
                  className="rounded accent-emerald-500"
                />
                <span>Kirim Email Otomatis</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer text-slate-300">
                <input
                  type="checkbox"
                  checked={settings.livePhotoEnabled}
                  onChange={(e) => setSettings({ ...settings, livePhotoEnabled: e.target.checked })}
                  className="rounded accent-emerald-500"
                />
                <span>Video Live Photo Galeri</span>
              </label>
            </div>

            <button
              type="submit"
              disabled={isSavingSettings}
              className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{isSavingSettings ? 'Menyimpan...' : 'Simpan Pengaturan Web Global'}</span>
            </button>
          </form>
        </div>
      </div>

      {/* SECURITY AUDIT LOG VIEWER */}
      <div className="p-5 rounded-3xl bg-slate-900/80 border border-slate-800 shadow-xl space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-black text-white flex items-center gap-2">
              <FileSearch className="w-4 h-4 text-amber-400" />
              <span>Audit Log Aktivitas & Keamanan ({auditTotal} Catatan)</span>
            </h2>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Rekam jejak login Owner, ubah kredensial, penghapusan Mitra/Booth, serta reset PIN & sesi
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={auditSearch}
              onChange={(e) => {
                setAuditSearch(e.target.value);
                setAuditPage(1);
              }}
              placeholder="Cari aksi / IP / admin..."
              className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-1.5 text-xs text-white placeholder-slate-500"
            />
            <select
              value={auditActionFilter}
              onChange={(e) => {
                setAuditActionFilter(e.target.value);
                setAuditPage(1);
              }}
              className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-1.5 text-xs text-white"
            >
              <option value="ALL">Semua Aktivitas</option>
              <option value="ADMIN_LOGIN_SUCCESS">Login Admin Sukses</option>
              <option value="ADMIN_LOGIN_FAILED">Login Admin Gagal</option>
              <option value="ADMIN_PROFILE_UPDATED">Profil Owner Diubah</option>
              <option value="ADMIN_PASSWORD_CHANGED">Password Owner Diubah</option>
              <option value="ADMIN_LOGOUT">Logout Admin</option>
              <option value="PARTNER_DELETED">Hapus Mitra</option>
              <option value="KIOSK_DELETED">Hapus Booth</option>
              <option value="KIOSK_REMOTE_RESET">Remote Reset Booth</option>
              <option value="OPERATOR_PIN_RESET_BY_ADMIN">Reset PIN Kasir</option>
            </select>
            <button
              type="button"
              onClick={loadAuditLogs}
              className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
              title="Segarkan Log"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoadingLogs ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs min-w-[640px]">
            <thead className="border-b border-slate-800 text-slate-400 text-[10px] uppercase font-bold">
              <tr>
                <th className="py-2.5 px-3">Waktu (WIB)</th>
                <th className="py-2.5 px-3">Aksi Keamanan</th>
                <th className="py-2.5 px-3">Aktor Admin</th>
                <th className="py-2.5 px-3">IP Address</th>
                <th className="py-2.5 px-3">Ringkasan Detail</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {auditLogs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-500">
                    {isLoadingLogs ? 'Memuat audit log...' : 'Belum ada catatan audit log yang sesuai filter.'}
                  </td>
                </tr>
              ) : (
                auditLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-800/30">
                    <td className="py-2.5 px-3 font-mono text-slate-400 whitespace-nowrap">
                      {new Date(log.createdAt).toLocaleString('id-ID', {
                        day: 'numeric',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </td>
                    <td className="py-2.5 px-3 font-mono font-bold text-amber-300 whitespace-nowrap">
                      {log.action}
                    </td>
                    <td className="py-2.5 px-3 text-slate-200 whitespace-nowrap">
                      {log.adminUsername || 'Sistem / Otomatis'}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-400 whitespace-nowrap">
                      {log.ipAddress || '-'}
                    </td>
                    <td className="py-2.5 px-3 text-slate-400 max-w-md truncate font-mono text-[11px]">
                      {log.details ? JSON.stringify(log.details) : '-'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {auditTotalPages > 1 && (
          <div className="flex items-center justify-between pt-3 border-t border-slate-800 text-xs text-slate-400">
            <span>Halaman {auditPage} dari {auditTotalPages}</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={auditPage <= 1}
                onClick={() => setAuditPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-white cursor-pointer"
              >
                Sebelumnya
              </button>
              <button
                type="button"
                disabled={auditPage >= auditTotalPages}
                onClick={() => setAuditPage((p) => Math.min(auditTotalPages, p + 1))}
                className="px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-white cursor-pointer"
              >
                Berikutnya
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

