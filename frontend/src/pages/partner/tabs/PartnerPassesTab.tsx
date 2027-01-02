// frontend/src/pages/partner/tabs/PartnerPassesTab.tsx
// Tab 7: PASS Access Codes Audit, Filtering, Issuance & Lifecycle Actions

import React, { useState, useEffect, useRef } from 'react';
import {
  KeyRound,
  Plus,
  Search,
  Copy,
  Clock,
  CheckCircle2,
  AlertCircle,
  Sparkles,
  Eye,
  Printer,
  Smartphone,
  Ban,
  Trash2,
} from 'lucide-react';
import { cloudApi } from '../../../services/cloudApi';
import { copyToClipboard } from '../../../utils/clipboard';
import type { AccessCodeItem, KioskItem, PartnerItem } from '../../../types/api';
import {
  formatRp,
  getPassEffectiveStatus,
  sharePassToOperator,
  type ShowNotificationFn,
} from '../utils/partnerHelpers';
import { PartnerPassActionModals } from '../components/PartnerPassActionModals';
import { PassDetailModal } from '../components/PartnerPassDetailReceiptModals';

export interface PartnerPassesTabProps {
  partnerToken: string | null;
  partnerInfo: PartnerItem | null;
  myPasses: AccessCodeItem[];
  myKiosks: KioskItem[];
  createTrigger: number;
  onRefreshOperatorsAndPasses: () => Promise<void> | void;
  onPassCreated: (pass: AccessCodeItem) => void;
  onOpenPassReceipt: (pass: AccessCodeItem) => void;
  showNotification: ShowNotificationFn;
}

export const PartnerPassesTab: React.FC<PartnerPassesTabProps> = ({
  partnerToken,
  partnerInfo,
  myPasses,
  myKiosks,
  createTrigger,
  onRefreshOperatorsAndPasses,
  onPassCreated,
  onOpenPassReceipt,
  showNotification,
}) => {
  const [passSearch, setPassSearch] = useState('');
  const [passStatusFilter, setPassStatusFilter] = useState<'ALL' | 'ACTIVE' | 'USED' | 'EXPIRED' | 'REVOKED'>('ALL');
  const [passKioskFilter, setPassKioskFilter] = useState<string>('ALL');

  // PASS Generation & Drilldown States
  const [showCreatePassModal, setShowCreatePassModal] = useState(false);
  const [passType, setPassType] = useState<'SESSION' | 'EXTRA_PRINT'>('SESSION');
  const [passExtraPrints, setPassExtraPrints] = useState<number>(1);
  const [passKioskId, setPassKioskId] = useState<string>('ALL');
  const [passAmount, setPassAmount] = useState<string>('35000');
  const [passCustomerNote, setPassCustomerNote] = useState<string>('');
  const [passCashierName, setPassCashierName] = useState<string>('');
  const [passExpiresInHours, setPassExpiresInHours] = useState<number>(24);
  const [isCreatingPass, setIsCreatingPass] = useState(false);
  const [selectedPassDetail, setSelectedPassDetail] = useState<AccessCodeItem | null>(null);

  // Pass management states (delete, revoke, extend)
  const [passToDelete, setPassToDelete] = useState<AccessCodeItem | null>(null);
  const [isDeletingPass, setIsDeletingPass] = useState(false);
  const [passToRevoke, setPassToRevoke] = useState<AccessCodeItem | null>(null);
  const [revokeReason, setRevokeReason] = useState('');
  const [isRevokingPass, setIsRevokingPass] = useState(false);
  const [passToExtend, setPassToExtend] = useState<AccessCodeItem | null>(null);
  const [extendHours, setExtendHours] = useState<number>(24);
  const [isExtendingPass, setIsExtendingPass] = useState(false);

  const openCreatePassModal = () => {
    setPassType('SESSION');
    setPassAmount('35000');
    setPassExtraPrints(1);
    setPassKioskId('ALL');
    setPassCustomerNote('');
    setPassCashierName(`Mitra (${partnerInfo?.name || 'Cabang'})`);
    setPassExpiresInHours(24);
    setShowCreatePassModal(true);
  };

  const lastCreateTriggerRef = useRef(createTrigger);
  useEffect(() => {
    if (createTrigger !== lastCreateTriggerRef.current) {
      lastCreateTriggerRef.current = createTrigger;
      openCreatePassModal();
    }
  }, [createTrigger]);

  // Create PASS code directly from Partner Portal
  const handleCreatePass = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!partnerToken) return;

    const amount = parseInt(passAmount, 10);
    if (isNaN(amount) || amount < 0) {
      showNotification(undefined, 'Nominal harga PASS tidak valid.');
      return;
    }

    setIsCreatingPass(true);
    try {
      const res = await cloudApi.createPartnerPass(partnerToken, {
        type: passType,
        packageId: null,
        extraPrints: passType === 'EXTRA_PRINT' ? passExtraPrints : 0,
        kioskId: passKioskId && passKioskId !== 'ALL' ? passKioskId : null,
        amount,
        customerNote: passCustomerNote.trim() || undefined,
        cashierName: passCashierName.trim() || `Mitra (${partnerInfo?.name || 'Portal'})`,
        expiresInHours: passExpiresInHours,
      });

      if (res.success) {
        showNotification(`Kode PASS [${res.data.code}] berhasil diterbitkan!`);
        onPassCreated(res.data);
        setShowCreatePassModal(false);
        setPassCustomerNote('');
        onRefreshOperatorsAndPasses();
      } else {
        const errMsg = !res.success ? (res as any).error?.message : 'Gagal menerbitkan kode PASS.';
        showNotification(undefined, errMsg || 'Gagal menerbitkan kode PASS.');
      }
    } catch (e: any) {
      showNotification(undefined, e?.message || 'Koneksi gagal');
    } finally {
      setIsCreatingPass(false);
    }
  };

  // Delete PASS
  const handleDeletePass = async (pass: AccessCodeItem) => {
    if (!partnerToken) return;
    if (pass.status === 'USED') {
      showNotification(undefined, 'Kode PASS yang sudah digunakan tidak dapat dihapus.');
      return;
    }
    setIsDeletingPass(true);
    try {
      const res = await cloudApi.deletePartnerPass(partnerToken, pass.id);
      if (res.success) {
        showNotification(res.data?.message || `Kode PASS [${pass.code}] berhasil dihapus!`);
        setPassToDelete(null);
        if (selectedPassDetail?.id === pass.id) {
          setSelectedPassDetail(null);
        }
        await onRefreshOperatorsAndPasses();
      } else {
        const errMsg = !res.success ? (res as any).error?.message : 'Gagal menghapus kode PASS.';
        showNotification(undefined, errMsg || 'Gagal menghapus kode PASS.');
      }
    } catch (e: any) {
      showNotification(undefined, e?.message || 'Terjadi kesalahan sistem');
    } finally {
      setIsDeletingPass(false);
    }
  };

  // Revoke PASS
  const handleRevokePass = async (pass: AccessCodeItem, reason?: string) => {
    if (!partnerToken) return;
    if (pass.status === 'USED') {
      showNotification(undefined, 'Kode PASS yang sudah digunakan tidak dapat dibatalkan.');
      return;
    }
    setIsRevokingPass(true);
    try {
      const res = await cloudApi.revokePartnerPass(partnerToken, pass.id, reason);
      if (res.success) {
        showNotification(res.data?.message || `Kode PASS [${pass.code}] berhasil dibatalkan.`);
        setPassToRevoke(null);
        setRevokeReason('');
        if (selectedPassDetail?.id === pass.id) {
          setSelectedPassDetail((prev) => (prev ? { ...prev, status: 'REVOKED' } : null));
        }
        await onRefreshOperatorsAndPasses();
      } else {
        const errMsg = !res.success ? (res as any).error?.message : 'Gagal membatalkan kode PASS.';
        showNotification(undefined, errMsg || 'Gagal membatalkan kode PASS.');
      }
    } catch (e: any) {
      showNotification(undefined, e?.message || 'Terjadi kesalahan sistem');
    } finally {
      setIsRevokingPass(false);
    }
  };

  // Extend PASS
  const handleExtendPass = async (pass: AccessCodeItem, hours = 24) => {
    if (!partnerToken) return;
    if (pass.status === 'USED') {
      showNotification(undefined, 'Kode PASS yang sudah digunakan tidak dapat diperpanjang.');
      return;
    }
    setIsExtendingPass(true);
    try {
      const res = await cloudApi.extendPartnerPass(partnerToken, pass.id, hours);
      if (res.success) {
        showNotification(res.data?.message || `Masa berlaku kode [${pass.code}] diperpanjang +${hours} jam!`);
        setPassToExtend(null);
        if (selectedPassDetail?.id === pass.id) {
          setSelectedPassDetail((prev) =>
            prev
              ? {
                  ...prev,
                  status: 'ACTIVE',
                  expiresAt: res.data?.expiresAt || prev.expiresAt,
                  isExpired: false,
                }
              : null
          );
        }
        await onRefreshOperatorsAndPasses();
      } else {
        const errMsg = !res.success ? (res as any).error?.message : 'Gagal memperpanjang masa berlaku.';
        showNotification(undefined, errMsg || 'Gagal memperpanjang masa berlaku.');
      }
    } catch (e: any) {
      showNotification(undefined, e?.message || 'Terjadi kesalahan sistem');
    } finally {
      setIsExtendingPass(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-black text-white flex items-center gap-2">
            <KeyRound className="w-5 h-5 text-emerald-400" />
            <span>Audit & Penerbitan Kode Akses Tunai (PASS)</span>
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Pantau seluruh riwayat penerbitan, tanggal kadaluwarsa, sisa waktu, dan terbitkan kode PASS baru langsung dari portal mitra
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={openCreatePassModal}
            className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 text-slate-950 text-xs font-black transition-all flex items-center gap-1.5 shadow-lg shadow-amber-500/20"
          >
            <Plus className="w-4 h-4" />
            <span>Terbitkan Kode PASS Baru</span>
          </button>
        </div>
      </div>

      <div className="backdrop-blur-xl bg-slate-900/60 border border-slate-800 rounded-2xl p-5 shadow-xl space-y-4">
        {myPasses.length === 0 ? (
          <div className="py-12 text-center text-slate-500 text-xs space-y-2">
            <KeyRound className="w-8 h-8 text-slate-600 mx-auto mb-2" />
            <p>Belum ada kode PASS yang diterbitkan di cabang ini.</p>
            <button
              onClick={() => setShowCreatePassModal(true)}
              className="text-amber-400 hover:underline font-semibold"
            >
              + Terbitkan Kode PASS Pertama Sekarang
            </button>
          </div>
        ) : (() => {
          const q = passSearch.trim().toLowerCase();
          const filteredPasses = myPasses.filter((p) => {
            const effective = getPassEffectiveStatus(p);
            if (passStatusFilter !== 'ALL' && effective !== passStatusFilter) return false;
            if (passKioskFilter === 'GLOBAL' && p.kioskId) return false;
            if (passKioskFilter !== 'ALL' && passKioskFilter !== 'GLOBAL' && p.kioskId !== passKioskFilter) return false;
            if (q) {
              const hay = [
                p.code,
                p.customerNote || '',
                p.operatorName || '',
                p.cashierName || '',
                p.packageName || '',
                p.kioskCode || '',
                p.kioskName || '',
              ]
                .join(' ')
                .toLowerCase();
              if (!hay.includes(q)) return false;
            }
            return true;
          });

          return (
            <>
              {/* Filter Bar Audit Kode PASS */}
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-800/80">
                <div className="flex flex-wrap items-center gap-2 flex-1">
                  <div className="relative flex-1 min-w-[200px] sm:max-w-xs">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={passSearch}
                      onChange={(e) => setPassSearch(e.target.value)}
                      placeholder="Cari kode PASS, catatan, kasir..."
                      className="w-full pl-8 pr-3 py-2 rounded-xl bg-slate-800/80 border border-slate-700 text-white text-xs placeholder-slate-500 focus:outline-none focus:border-amber-500"
                    />
                  </div>

                  <select
                    value={passStatusFilter}
                    onChange={(e) => setPassStatusFilter(e.target.value as any)}
                    className="px-3 py-2 rounded-xl bg-slate-800/80 border border-slate-700 text-white text-xs font-semibold focus:outline-none"
                  >
                    <option value="ALL">Semua Status</option>
                    <option value="ACTIVE">Aktif (Siap Pakai)</option>
                    <option value="USED">Sudah Dipakai</option>
                    <option value="EXPIRED">Kedaluwarsa</option>
                    <option value="REVOKED">Dibatalkan</option>
                  </select>

                  <select
                    value={passKioskFilter}
                    onChange={(e) => setPassKioskFilter(e.target.value)}
                    className="px-3 py-2 rounded-xl bg-slate-800/80 border border-slate-700 text-white text-xs font-semibold focus:outline-none"
                  >
                    <option value="ALL">Semua Booth ({myKiosks.length})</option>
                    <option value="GLOBAL">Semua Booth Cabang (Global)</option>
                    {myKiosks.map((k) => (
                      <option key={k.id} value={k.id}>
                        [{k.code}] {k.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="text-xs text-slate-400 flex items-center gap-2">
                  <span>
                    Menampilkan <strong className="text-white">{filteredPasses.length}</strong> dari {myPasses.length} PASS
                  </span>
                  {(passSearch || passStatusFilter !== 'ALL' || passKioskFilter !== 'ALL') && (
                    <button
                      onClick={() => {
                        setPassSearch('');
                        setPassStatusFilter('ALL');
                        setPassKioskFilter('ALL');
                      }}
                      className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-amber-400 font-bold"
                    >
                      Reset
                    </button>
                  )}
                </div>
              </div>

              {filteredPasses.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500 space-y-2">
                  <p>Tidak ada kode PASS yang cocok dengan filter pencarian.</p>
                  <button
                    onClick={() => {
                      setPassSearch('');
                      setPassStatusFilter('ALL');
                      setPassKioskFilter('ALL');
                    }}
                    className="text-amber-400 hover:underline font-bold"
                  >
                    Reset Filter Pencarian
                  </button>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-800 text-slate-400 font-semibold">
                        <th className="py-2.5 px-3">Waktu Dibuat</th>
                        <th className="py-2.5 px-3">Kode PASS</th>
                        <th className="py-2.5 px-3">Masa Berlaku (Expired)</th>
                        <th className="py-2.5 px-3">Booth Tujuan</th>
                        <th className="py-2.5 px-3">Paket / Nominal</th>
                        <th className="py-2.5 px-3">Kasir & Catatan</th>
                        <th className="py-2.5 px-3">Status Penggunaan</th>
                        <th className="py-2.5 px-3 text-right">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {filteredPasses.map((p) => {
                        const createdDate = new Date(p.createdAt);
                        const expiresDate = new Date(p.expiresAt);
                        const effectiveStatus = getPassEffectiveStatus(p);
                        const isExpired = effectiveStatus === 'EXPIRED';
                        const isUsed = effectiveStatus === 'USED';
                        const isRevoked = effectiveStatus === 'REVOKED';

                        // Sisa Waktu Format
                        const now = Date.now();
                        const diffMs = expiresDate.getTime() - now;
                        const diffHours = Math.floor(diffMs / (3600 * 1000));
                        const diffMins = Math.floor((diffMs % (3600 * 1000)) / (60 * 1000));

                        let countdownLabel = '';
                        if (isRevoked) {
                          countdownLabel = 'Dibatalkan';
                        } else if (isUsed) {
                          countdownLabel = 'Selesai Dipakai';
                        } else if (isExpired) {
                          countdownLabel = 'Kedaluwarsa';
                        } else if (diffHours > 24) {
                          countdownLabel = `Sisa ${Math.floor(diffHours / 24)} Hari`;
                        } else if (diffHours > 0) {
                          countdownLabel = `Sisa ${diffHours} Jam ${diffMins}m`;
                        } else if (diffMins > 0) {
                          countdownLabel = `Sisa ${diffMins} Menit`;
                        } else {
                          countdownLabel = '< 1 Menit';
                        }

                        return (
                          <tr key={p.id} className="hover:bg-slate-800/30 transition-colors">
                            {/* 1. Waktu Dibuat */}
                            <td className="py-3 px-3 text-slate-300 whitespace-nowrap">
                              <span className="block font-medium">
                                {createdDate.toLocaleDateString('id-ID', {
                                  day: 'numeric',
                                  month: 'short',
                                  year: 'numeric',
                                })}
                              </span>
                              <span className="text-[10px] text-slate-500 font-mono">
                                {createdDate.toLocaleTimeString('id-ID', {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                  second: '2-digit',
                                })} WIB
                              </span>
                            </td>

                            {/* 2. Kode PASS & Tipe */}
                            <td className="py-3 px-3 whitespace-nowrap">
                              <div className="flex items-center gap-1.5">
                                <span className="font-mono font-black text-sm text-amber-400 bg-amber-500/10 px-2.5 py-0.5 rounded-lg border border-amber-500/25 tracking-wider">
                                  {p.code}
                                </span>
                                <button
                                  onClick={async () => {
                                    const ok = await copyToClipboard(p.code);
                                    if (ok) showNotification(`Kode ${p.code} disalin ke clipboard!`);
                                    else showNotification(undefined, 'Gagal menyalin kode PASS ke clipboard.');
                                  }}
                                  className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-800"
                                  title="Salin Kode PASS"
                                >
                                  <Copy className="w-3.5 h-3.5" />
                                </button>
                              </div>
                              <span className="inline-block mt-1 text-[9px] font-bold text-slate-400 uppercase tracking-wider">
                                {p.type === 'EXTRA_PRINT' ? `🖨️ Cetak Ekstra (+${p.extraPrints || 1} lbr)` : '📸 Sesi Foto'}
                              </span>
                            </td>

                            {/* 3. Masa Berlaku & Countdown */}
                            <td className="py-3 px-3 whitespace-nowrap">
                              <div className="text-slate-300">
                                {expiresDate.toLocaleDateString('id-ID', {
                                  day: 'numeric',
                                  month: 'short',
                                  year: 'numeric',
                                })}{' '}
                                {expiresDate.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
                              </div>
                              <div className="mt-0.5 flex items-center gap-1">
                                <Clock className="w-3 h-3 text-slate-400" />
                                <span
                                  className={`text-[10px] font-bold ${
                                    isRevoked || isUsed
                                      ? 'text-slate-500'
                                      : isExpired
                                      ? 'text-rose-400'
                                      : 'text-emerald-400 font-mono'
                                  }`}
                                >
                                  {countdownLabel}
                                </span>
                              </div>
                            </td>

                            {/* 4. Booth Tujuan */}
                            <td className="py-3 px-3 text-slate-300 whitespace-nowrap">
                              {p.kioskCode ? (
                                <div>
                                  <span className="font-bold text-white">[{p.kioskCode}]</span>{' '}
                                  <span className="text-xs text-slate-400">{p.kioskName}</span>
                                </div>
                              ) : (
                                <span className="px-2 py-0.5 rounded-md bg-slate-800 text-[10px] text-slate-300 font-semibold border border-slate-700">
                                  🌐 Semua Booth Cabang
                                </span>
                              )}
                            </td>

                            {/* 5. Paket & Nominal */}
                            <td className="py-3 px-3 whitespace-nowrap">
                              <span className="block font-medium text-white">{p.packageName}</span>
                              <span className="font-black text-amber-400 text-xs">
                                {formatRp(p.amount)}
                              </span>
                            </td>

                            {/* 6. Kasir & Catatan */}
                            <td className="py-3 px-3 max-w-xs">
                              <span className="block font-semibold text-white">
                                {p.operatorName || p.cashierName || 'Kasir'}
                              </span>
                              <span className="text-[11px] text-slate-400 line-clamp-1">
                                {p.customerNote ? `"${p.customerNote}"` : '-'}
                              </span>
                            </td>

                            {/* 7. Status Penggunaan */}
                            <td className="py-3 px-3 whitespace-nowrap">
                              {isUsed ? (
                                <div>
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">
                                    <CheckCircle2 className="w-3 h-3" />
                                    <span>Sudah Dipakai</span>
                                  </span>
                                  {p.usedAt && (
                                    <span className="block text-[9px] text-slate-500 mt-0.5">
                                      {new Date(p.usedAt).toLocaleString('id-ID', {
                                        day: 'numeric',
                                        month: 'short',
                                        hour: '2-digit',
                                        minute: '2-digit',
                                      })}
                                    </span>
                                  )}
                                  {p.usedSessionId && (
                                    <span className="block font-mono text-[9px] text-slate-400">
                                      #{p.usedSessionId.slice(-6).toUpperCase()}
                                    </span>
                                  )}
                                </div>
                              ) : isExpired ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/10 text-rose-400 border border-rose-500/30">
                                  <AlertCircle className="w-3 h-3" />
                                  <span>Kedaluwarsa</span>
                                </span>
                              ) : p.status === 'REVOKED' ? (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-800 text-slate-500">
                                  Dibatalkan
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30">
                                  <Sparkles className="w-3 h-3 text-amber-400" />
                                  <span>Aktif (Siap Pakai)</span>
                                </span>
                              )}
                            </td>

                            {/* 8. Aksi Manajemen (Detail, Perpanjang, Batalkan, Hapus) */}
                            <td className="py-3 px-3 text-right whitespace-nowrap">
                              <div className="flex items-center justify-end gap-1.5">
                                {/* Detail Button */}
                                <button
                                  onClick={() => setSelectedPassDetail(p)}
                                  className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white text-[11px] font-bold transition-all flex items-center gap-1"
                                  title="Lihat Detail Audit"
                                >
                                  <Eye className="w-3.5 h-3.5 text-cyan-400" />
                                  <span className="hidden xl:inline">Detail</span>
                                </button>

                                {/* Print Thermal Receipt Button */}
                                <button
                                  onClick={() => onOpenPassReceipt(p)}
                                  className="p-1.5 rounded-lg bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 text-[11px] font-bold transition-all flex items-center gap-1"
                                  title="Cetak Struk Thermal PASS"
                                >
                                  <Printer className="w-3.5 h-3.5" />
                                  <span className="hidden 2xl:inline">Struk</span>
                                </button>

                                {/* Send WA to Operator (Without API) */}
                                <button
                                  onClick={() => sharePassToOperator(p)}
                                  className="p-1.5 rounded-lg bg-teal-500/10 hover:bg-teal-500/20 text-teal-400 border border-teal-500/30 text-[11px] font-bold transition-all flex items-center gap-1"
                                  title="Kirim Kode PASS ke WhatsApp Operator / Kasir (Tanpa API)"
                                >
                                  <Smartphone className="w-3.5 h-3.5" />
                                  <span className="hidden 2xl:inline">WA Operator</span>
                                </button>

                                {/* Extend Expiration if NOT USED */}
                                {!isUsed && (
                                  <button
                                    onClick={() => {
                                      setPassToExtend(p);
                                      setExtendHours(24);
                                    }}
                                    className="p-1.5 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 text-[11px] font-bold transition-all flex items-center gap-1"
                                    title="Perpanjang Masa Berlaku"
                                  >
                                    <Clock className="w-3.5 h-3.5" />
                                    <span className="hidden xl:inline">+24 Jam</span>
                                  </button>
                                )}

                                {/* Revoke / Cancel if ACTIVE */}
                                {p.status === 'ACTIVE' && !isUsed && !isExpired && (
                                  <button
                                    onClick={() => {
                                      setPassToRevoke(p);
                                      setRevokeReason('');
                                    }}
                                    className="p-1.5 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 border border-amber-500/30 text-[11px] font-bold transition-all flex items-center gap-1"
                                    title="Batalkan Kode PASS"
                                  >
                                    <Ban className="w-3.5 h-3.5" />
                                    <span className="hidden xl:inline">Batalkan</span>
                                  </button>
                                )}

                                {/* Delete button if NOT USED */}
                                {!isUsed && (
                                  <button
                                    onClick={() => setPassToDelete(p)}
                                    className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/30 text-[11px] font-bold transition-all flex items-center gap-1"
                                    title="Hapus Kode PASS"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                    <span className="hidden xl:inline">Hapus</span>
                                  </button>
                                )}

                                {/* Locked badge if USED */}
                                {isUsed && (
                                  <span className="text-[10px] text-slate-500 font-semibold px-2 py-1 rounded bg-slate-800/40 border border-slate-700/50">
                                    Audit Terkunci
                                  </span>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          );
        })()}
      </div>

      <PartnerPassActionModals
        myKiosks={myKiosks}
        showCreatePassModal={showCreatePassModal}
        onCloseCreatePass={() => setShowCreatePassModal(false)}
        passType={passType}
        setPassType={setPassType}
        passExtraPrints={passExtraPrints}
        setPassExtraPrints={setPassExtraPrints}
        passKioskId={passKioskId}
        setPassKioskId={setPassKioskId}
        passAmount={passAmount}
        setPassAmount={setPassAmount}
        passCustomerNote={passCustomerNote}
        setPassCustomerNote={setPassCustomerNote}
        passCashierName={passCashierName}
        setPassCashierName={setPassCashierName}
        passExpiresInHours={passExpiresInHours}
        setPassExpiresInHours={setPassExpiresInHours}
        isCreatingPass={isCreatingPass}
        onCreatePass={handleCreatePass}
        passToDelete={passToDelete}
        isDeletingPass={isDeletingPass}
        onCloseDeletePass={() => setPassToDelete(null)}
        onDeletePass={handleDeletePass}
        passToRevoke={passToRevoke}
        revokeReason={revokeReason}
        setRevokeReason={setRevokeReason}
        isRevokingPass={isRevokingPass}
        onCloseRevokePass={() => setPassToRevoke(null)}
        onRevokePass={handleRevokePass}
        passToExtend={passToExtend}
        extendHours={extendHours}
        setExtendHours={setExtendHours}
        isExtendingPass={isExtendingPass}
        onCloseExtendPass={() => setPassToExtend(null)}
        onExtendPass={handleExtendPass}
      />

      <PassDetailModal
        selectedPassDetail={selectedPassDetail}
        onClose={() => setSelectedPassDetail(null)}
        onRequestDelete={(pass) => setPassToDelete(pass)}
        onRequestRevoke={(pass) => {
          setPassToRevoke(pass);
          setRevokeReason('');
        }}
        onRequestExtend={(pass) => {
          setPassToExtend(pass);
          setExtendHours(24);
        }}
        onOpenReceipt={onOpenPassReceipt}
        showNotification={showNotification}
      />
    </div>
  );
};
