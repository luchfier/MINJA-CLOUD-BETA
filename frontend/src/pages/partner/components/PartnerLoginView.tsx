// frontend/src/pages/partner/components/PartnerLoginView.tsx
// Unauthenticated Login View for PartnerPortal

import React, { useState } from 'react';
import { Building2, AlertCircle, Loader2, Download, Smartphone } from 'lucide-react';
import { cloudApi } from '../../../services/cloudApi';
import type { PartnerItem } from '../../../types/api';
import { PartnerOfflineBanner, PartnerPwaGuideModal } from './PartnerShellModals';

export interface PartnerLoginViewProps {
  loginEmail: string;
  setLoginEmail: (email: string) => void;
  loginError: string | null;
  setLoginError: (error: string | null) => void;
  isOnline: boolean;
  isStandalone: boolean;
  isIos: boolean;
  canShowInstall: boolean;
  showPwaGuideModal: boolean;
  onClosePwaGuideModal: () => void;
  onPwaInstallClick: () => void;
  onLoginSuccess: (token: string, partner: PartnerItem) => void;
}

export const PartnerLoginView: React.FC<PartnerLoginViewProps> = ({
  loginEmail,
  setLoginEmail,
  loginError,
  setLoginError,
  isOnline,
  isStandalone,
  isIos,
  canShowInstall,
  showPwaGuideModal,
  onClosePwaGuideModal,
  onPwaInstallClick,
  onLoginSuccess,
}) => {
  const [loginPassword, setLoginPassword] = useState('');
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoggingIn(true);
    setLoginError(null);

    try {
      const res = await cloudApi.partnerLogin(loginEmail, loginPassword);
      if (res.success) {
        setLoginPassword('');
        onLoginSuccess(res.data.token, res.data.partner);
      } else {
        setLoginError(res.error?.message || 'Email atau kata sandi tidak sesuai.');
      }
    } catch (err: any) {
      setLoginError(err?.message || 'Gagal menghubungi server.');
    } finally {
      setIsLoggingIn(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col relative overflow-hidden">
      <PartnerOfflineBanner isOnline={isOnline} />
      <div className="flex-1 flex items-center justify-center p-4 relative">
        {/* Ambient liquid lighting */}
        <div className="absolute top-1/4 -left-20 w-96 h-96 bg-emerald-500/10 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute bottom-1/4 -right-20 w-96 h-96 bg-indigo-500/10 rounded-full blur-3xl pointer-events-none" />

        <div className="w-full max-w-md relative z-10">
          <div className="text-center mb-8">
            <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-gradient-to-tr from-emerald-500/20 to-indigo-500/20 border border-emerald-500/30 mb-4 shadow-xl shadow-emerald-950/40">
              <Building2 className="w-8 h-8 text-emerald-400" />
            </div>
            <h1 className="text-3xl font-black tracking-tight text-white">Portal Mitra Minja</h1>
            <p className="text-slate-400 text-sm mt-1">Akses Manajemen Mandiri Franchise & Pemilik Lokasi</p>
          </div>

          <div className="backdrop-blur-xl bg-slate-900/70 border border-slate-800 rounded-2xl p-6 sm:p-8 shadow-2xl">
            {loginError && (
              <div className="mb-6 p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-center gap-3 text-rose-400 text-sm">
                <AlertCircle className="w-5 h-5 flex-shrink-0" />
                <span>{loginError}</span>
              </div>
            )}

            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-400 uppercase tracking-wider mb-1.5">
                  Email Akun Mitra
                </label>
                <input
                  type="email"
                  required
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                  placeholder="mitra@cabang.com"
                  className="w-full px-4 py-3 rounded-xl bg-slate-800/60 border border-slate-700/80 text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 transition-all text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-400 uppercase tracking-wider mb-1.5">
                  Kata Sandi
                </label>
                <input
                  type="password"
                  required
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full px-4 py-3 rounded-xl bg-slate-800/60 border border-slate-700/80 text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 transition-all text-sm"
                />
              </div>

              <button
                type="submit"
                disabled={isLoggingIn}
                className="w-full py-3.5 px-4 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-white font-bold text-sm shadow-lg shadow-emerald-500/20 active:scale-[0.98] transition-all disabled:opacity-50 flex items-center justify-center gap-2 mt-2"
              >
                {isLoggingIn ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Memverifikasi Akun...</span>
                  </>
                ) : (
                  <span>Masuk ke Portal Mitra</span>
                )}
              </button>
            </form>

            {!isStandalone ? (
              <div className="mt-5 pt-5 border-t border-slate-800/80">
                <button
                  type="button"
                  onClick={onPwaInstallClick}
                  className={`w-full py-2.5 px-4 rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition cursor-pointer ${
                    canShowInstall
                      ? 'bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-300'
                      : 'bg-slate-800/70 hover:bg-slate-800 border border-slate-700/80 text-slate-300'
                  }`}
                >
                  <Download className="w-4 h-4 text-emerald-400" />
                  <span>Pasang Aplikasi Minja Partner</span>
                </button>
              </div>
            ) : (
              <div className="mt-5 pt-4 border-t border-slate-800/80 flex items-center justify-center gap-1.5 text-[11px] font-semibold text-emerald-400">
                <Smartphone className="w-3.5 h-3.5" />
                <span>Berjalan dalam Mode Aplikasi Minja Partner</span>
              </div>
            )}
          </div>

          <div className="mt-8 text-center text-xs text-slate-500">
            MinjaPhotobooth Enterprise Platform &copy; 2026. Semua hak cipta dilindungi.
          </div>
        </div>
      </div>
      <PartnerPwaGuideModal isOpen={showPwaGuideModal} isIos={isIos} onClose={onClosePwaGuideModal} />
    </div>
  );
};
