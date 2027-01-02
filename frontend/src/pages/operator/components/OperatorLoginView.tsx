// frontend/src/pages/operator/components/OperatorLoginView.tsx
// Unauthenticated login screen for OperatorPortal (username + PIN with visibility toggle)

import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { Receipt, Eye, EyeOff, AlertCircle, Loader2 } from 'lucide-react';
import { cloudApi } from '../../../services/cloudApi';

export interface OperatorLoginViewProps {
  username: string;
  setUsername: (value: string) => void;
  loginError: string | null;
  setLoginError: (value: string | null) => void;
  onLoginSuccess: (token: string, operator: any) => void;
}

export const OperatorLoginView: React.FC<OperatorLoginViewProps> = ({
  username,
  setUsername,
  loginError,
  setLoginError,
  onLoginSuccess,
}) => {
  const [pin, setPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoggingIn(true);
    setLoginError(null);

    try {
      const res = await cloudApi.operatorLogin(username.trim(), pin.trim());
      if (res.success) {
        const { token, operator } = res.data;
        setPin('');
        onLoginSuccess(token, operator);
      } else {
        setLoginError(res.error.message || 'Username atau PIN salah.');
      }
    } catch (err: any) {
      setLoginError(err?.message || 'Gagal menghubungi server.');
    } finally {
      setIsLoggingIn(false);
    }
  };

  return (
    <div className="w-full min-h-[100dvh] bg-[#070A10] text-slate-100 flex flex-col items-center justify-center p-6 font-sans relative overflow-hidden">
      {/* Glow ambient background */}
      <div className="absolute w-[600px] h-[600px] bg-amber-500/10 rounded-full blur-[140px] pointer-events-none" />
      <div className="absolute -bottom-32 -right-32 w-[500px] h-[500px] bg-sky-500/10 rounded-full blur-[140px] pointer-events-none" />

      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 15 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        className="relative z-10 w-full max-w-sm p-8 rounded-3xl bg-white/[0.04] border border-white/10 backdrop-blur-2xl shadow-2xl"
      >
        <div className="flex flex-col items-center text-center mb-6">
          <div className="w-16 h-16 rounded-2xl bg-gradient-to-tr from-amber-500 to-amber-300 flex items-center justify-center text-slate-950 font-black mb-3 shadow-glow-primary">
            <Receipt className="w-8 h-8" />
          </div>
          <h1 className="text-2xl font-black text-white tracking-tight">Portal Operator Booth</h1>
          <p className="text-xs text-slate-400 mt-1">
            Kasir Tunai • Cetak Struk • Cetak Ulang Darurat
          </p>
        </div>

        <form onSubmit={handleLogin} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1.5">
              Username Kasir
            </label>
            <input
              type="text"
              required
              autoFocus
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Masukkan Username Kasir"
              className="w-full px-4 py-3 rounded-xl bg-white/[0.06] border border-white/15 text-white font-mono text-sm placeholder:text-slate-600 focus:outline-none focus:border-amber-400 transition"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1.5">
              PIN Kasir (4–12 Karakter)
            </label>
            <div className="relative">
              <input
                type={showPin ? 'text' : 'password'}
                inputMode="numeric"
                required
                minLength={4}
                maxLength={12}
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                placeholder="••••••"
                className="w-full pl-4 pr-11 py-3 rounded-xl bg-white/[0.06] border border-white/15 text-white font-mono text-sm placeholder:text-slate-600 focus:outline-none focus:border-amber-400 transition"
              />
              <button
                type="button"
                onClick={() => setShowPin((prev) => !prev)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white transition"
                title={showPin ? 'Sembunyikan PIN' : 'Tampilkan PIN'}
              >
                {showPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {loginError && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-300 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{loginError}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={isLoggingIn}
            className="w-full py-3.5 rounded-xl bg-gradient-to-r from-amber-500 to-amber-400 text-slate-950 font-bold text-sm shadow-lg shadow-amber-500/20 hover:brightness-110 active:scale-[0.98] transition flex items-center justify-center gap-2 disabled:opacity-50"
          >
            {isLoggingIn ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Memverifikasi...</span>
              </>
            ) : (
              <span>Masuk Sekarang</span>
            )}
          </button>
        </form>

        <p className="text-[11px] text-slate-500 text-center mt-6">
          Akun kasir dibuat dan dikelola oleh Mitra Pengelola Booth. Seluruh aktivitas tercatat dan dilindungi sesuai kebijakan keamanan serta hukum yang berlaku.
        </p>
      </motion.div>
    </div>
  );
};
