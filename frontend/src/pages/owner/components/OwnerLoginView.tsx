// frontend/src/pages/owner/components/OwnerLoginView.tsx
// VIEW: LOGIN SCREEN (EXECUTIVE ENTERPRISE COMMAND GATEWAY)

import React, { useState } from 'react';
import {
  ShieldCheck,
  User,
  Lock,
  Eye,
  EyeOff,
  AlertTriangle,
} from 'lucide-react';
import { cloudApi } from '../../../services/cloudApi';

export interface OwnerLoginViewProps {
  loginError: string;
  setLoginError: (msg: string) => void;
  onLoginSuccess: (token: string) => void;
}

export const OwnerLoginView: React.FC<OwnerLoginViewProps> = ({
  loginError,
  setLoginError,
  onLoginSuccess,
}) => {
  const [usernameInput, setUsernameInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  // Login Super Admin Handler (Username & Password)
  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!usernameInput.trim()) {
      setLoginError('Masukkan Username atau Email Super Admin.');
      return;
    }
    if (!passwordInput || passwordInput.trim().length < 4) {
      setLoginError('Masukkan Password Super Admin (minimal 4 karakter).');
      return;
    }
    setIsLoggingIn(true);
    setLoginError('');
    try {
      const res = await cloudApi.loginAdmin(usernameInput.trim(), passwordInput.trim());
      if (res.success && res.data) {
        localStorage.setItem('minja_owner_token', res.data.token);
        setUsernameInput('');
        setPasswordInput('');
        onLoginSuccess(res.data.token);
      } else {
        const errMsg = !res.success ? res.error?.message : 'Username atau password tidak valid.';
        setLoginError(errMsg || 'Username atau password tidak valid.');
      }
    } catch {
      setLoginError('Gagal menghubungi node server booth.');
    } finally {
      setIsLoggingIn(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 flex flex-col justify-center items-center p-4 relative overflow-hidden selection:bg-indigo-500 selection:text-white">
      {/* Subtle Ambient Radial Backdrops */}
      <div className="absolute top-1/4 -left-32 w-96 h-96 bg-indigo-600/15 rounded-full blur-[128px] pointer-events-none" />
      <div className="absolute bottom-1/4 -right-32 w-96 h-96 bg-purple-600/10 rounded-full blur-[128px] pointer-events-none" />

      <div className="w-full max-w-md bg-slate-900/90 backdrop-blur-2xl border border-slate-800/90 rounded-3xl p-6 sm:p-8 shadow-2xl space-y-6 relative z-10">
        {/* Header Security Status Badge */}
        <div className="flex items-center justify-between border-b border-slate-800/80 pb-4">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            <span className="text-[10px] font-mono uppercase tracking-wider text-emerald-400 font-bold">
              ROOT AUTHORITY GATEWAY
            </span>
          </div>
          <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-indigo-500/10 text-indigo-300 border border-indigo-500/20 font-bold">
            TIER-0 ACTIVE
          </span>
        </div>

        {/* Central Logo & Console Title */}
        <div className="text-center space-y-2">
          <div className="w-16 h-16 rounded-3xl bg-gradient-to-tr from-indigo-600 via-indigo-500 to-indigo-400 text-white mx-auto flex items-center justify-center shadow-xl shadow-indigo-600/30 border border-indigo-400/30">
            <ShieldCheck className="w-8 h-8" />
          </div>
          <h1 className="text-xl font-black text-white tracking-tight">MINJA EXECUTIVE HUB</h1>
          <p className="text-xs text-slate-400">
            Super Admin Network Control & Master Franchise Console
          </p>
        </div>

        {/* Credential Authority Card */}
        <div className="p-3.5 rounded-2xl bg-slate-950/80 border border-slate-800 space-y-2 text-xs">
          <div className="flex items-center justify-between text-slate-400 text-[11px]">
            <span>Tingkat Otoritas:</span>
            <span className="font-bold text-amber-300 flex items-center gap-1">
              <span>👑 Super Administrator</span>
            </span>
          </div>
          <div className="flex items-center justify-between text-slate-400 text-[11px]">
            <span>Protokol Keamanan:</span>
            <span className="text-indigo-300 text-[10px]">Terenkripsi • Akses Aman</span>
          </div>
        </div>

        {/* Form Login */}
        <form onSubmit={handleLoginSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-[11px] uppercase tracking-wider font-bold text-slate-400 flex items-center justify-between">
              <span>Username atau Email</span>
            </label>

            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-500">
                <User className="w-4 h-4 text-indigo-400" />
              </div>
              <input
                type="text"
                autoFocus
                value={usernameInput}
                onChange={(e) => setUsernameInput(e.target.value)}
                placeholder="Masukkan username admin..."
                className="w-full bg-slate-950 border border-slate-800 rounded-2xl pl-10 pr-4 py-3 text-sm text-white placeholder-slate-600 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 font-mono tracking-wide transition shadow-inner"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-[11px] uppercase tracking-wider font-bold text-slate-400 flex items-center justify-between">
              <span>Password Super Admin</span>
            </label>

            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-500">
                <Lock className="w-4 h-4 text-indigo-400" />
              </div>
              <input
                type={showPassword ? 'text' : 'password'}
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                placeholder="Masukkan password admin..."
                className="w-full bg-slate-950 border border-slate-800 rounded-2xl pl-10 pr-11 py-3 text-sm text-white placeholder-slate-600 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 font-mono tracking-wider transition shadow-inner"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-slate-500 hover:text-slate-300 transition cursor-pointer"
                title={showPassword ? 'Sembunyikan' : 'Tampilkan'}
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>

            {loginError && (
              <div className="flex items-center gap-1.5 text-rose-400 text-xs font-semibold pt-1">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>{loginError}</span>
              </div>
            )}
          </div>

          <button
            type="submit"
            disabled={isLoggingIn || !usernameInput.trim() || passwordInput.length < 4}
            className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-indigo-600 via-indigo-500 to-indigo-600 hover:from-indigo-500 hover:to-indigo-400 disabled:opacity-40 text-white font-black text-sm shadow-xl shadow-indigo-600/30 active:scale-[0.98] transition-all flex items-center justify-center gap-2 cursor-pointer border border-indigo-400/20"
          >
            {isLoggingIn ? (
              <div className="flex items-center gap-2">
                <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                <span>Mengautentikasi Kredensial...</span>
              </div>
            ) : (
              <>
                <Lock className="w-4 h-4" />
                <span>Masuk ke Super Admin Console</span>
              </>
            )}
          </button>
        </form>

        {/* Security Footnote */}
        <div className="pt-2 border-t border-slate-800/80 text-center space-y-1">
          <p className="text-[10px] text-slate-500">
            MinjaPhotobooth Platform v{__APP_VERSION__} • Secured Node
          </p>
          <p className="text-[9px] text-slate-600 font-mono">
            Audit logging aktif. Seluruh upaya autentikasi dicatat secara permanen.
          </p>
        </div>
      </div>
    </div>
  );
};
