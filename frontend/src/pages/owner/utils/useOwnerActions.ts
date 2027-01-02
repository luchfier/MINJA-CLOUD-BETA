// frontend/src/pages/owner/utils/useOwnerActions.ts
// Encapsulates direct OwnerPortal operational actions (drilldown fetch, partner status/vouchers,
// kiosk unlock, remote reset, API key rotation, hardware reset, and clipboard copy).

import { useState, useCallback } from 'react';
import { copyToClipboard } from '../../../utils/clipboard';
import { cloudApi } from '../../../services/cloudApi';
import type { PartnerItem, PartnerDrilldownDetails } from '../../../types/api';
import type { DrilldownSubTab, ShowFeedbackFn } from './ownerHelpers';

export interface UseOwnerActionsOptions {
  token: string | null;
  fetchAllData: () => Promise<void>;
  showFeedback: ShowFeedbackFn;
}

export function useOwnerActions({
  token,
  fetchAllData,
  showFeedback,
}: UseOwnerActionsOptions) {
  const [selectedDrilldownPartner, setSelectedDrilldownPartner] = useState<PartnerDrilldownDetails | null>(null);
  const [isDrilldownLoading, setIsDrilldownLoading] = useState(false);
  const [drilldownSubTab, setDrilldownSubTab] = useState<DrilldownSubTab>('booths');

  const fetchPartnerDrilldown = useCallback(
    async (partnerId: string) => {
      if (!token) return;
      setIsDrilldownLoading(true);
      try {
        const res = await cloudApi.getPartnerDrilldown(partnerId, token);
        if (res.success && res.data) {
          setSelectedDrilldownPartner(res.data);
        } else {
          showFeedback('error', 'Gagal memuat detail mitra');
        }
      } catch {
        showFeedback('error', 'Gagal menghubungi server');
      } finally {
        setIsDrilldownLoading(false);
      }
    },
    [token, showFeedback]
  );

  const handleTogglePartnerVoucher = useCallback(
    async (voucherId: string, currentActive: boolean) => {
      if (!token) return;
      try {
        const res = await cloudApi.toggleOwnerVoucher(voucherId, !currentActive, token);
        if (res.success) {
          showFeedback('success', `Status voucher berhasil ${!currentActive ? 'diaktifkan' : 'dinonaktifkan'}`);
          if (selectedDrilldownPartner) {
            fetchPartnerDrilldown(selectedDrilldownPartner.partner.id);
          }
        } else {
          showFeedback('error', res.error?.message || 'Gagal mengubah status voucher');
        }
      } catch {
        showFeedback('error', 'Gagal mengubah status voucher');
      }
    },
    [token, showFeedback, selectedDrilldownPartner, fetchPartnerDrilldown]
  );

  const handleDeletePartnerVoucher = useCallback(
    async (voucherId: string) => {
      if (!token || !window.confirm('Yakin ingin menghapus voucher ini?')) return;
      try {
        const res = await cloudApi.deleteOwnerVoucher(voucherId, token);
        if (res.success) {
          showFeedback('success', 'Voucher berhasil dihapus');
          if (selectedDrilldownPartner) {
            fetchPartnerDrilldown(selectedDrilldownPartner.partner.id);
          }
        } else {
          showFeedback('error', res.error?.message || 'Gagal menghapus voucher');
        }
      } catch {
        showFeedback('error', 'Gagal menghapus voucher');
      }
    },
    [token, showFeedback, selectedDrilldownPartner, fetchPartnerDrilldown]
  );

  const handleTogglePartnerActive = useCallback(
    async (partner: PartnerItem) => {
      if (!token) return;
      const newStatus = partner.isActive === false;
      try {
        const res = await cloudApi.updateAdminPartner(token, partner.id, {
          isActive: newStatus,
        });
        if (res.success) {
          showFeedback(
            'success',
            `Mitra [${partner.name}] berhasil ${newStatus ? 'diaktifkan kembali' : 'dinonaktifkan (akses login & transaksi dibekukan)'}!`
          );
          fetchAllData();
          if (selectedDrilldownPartner && selectedDrilldownPartner.partner.id === partner.id) {
            fetchPartnerDrilldown(partner.id);
          }
        } else {
          showFeedback('error', res.error?.message || 'Gagal mengubah status aktif mitra');
        }
      } catch {
        showFeedback('error', 'Gagal menghubungi server');
      }
    },
    [token, showFeedback, fetchAllData, selectedDrilldownPartner, fetchPartnerDrilldown]
  );

  const handleCopyKioskValue = useCallback(
    async (val: string, label: string) => {
      const ok = await copyToClipboard(val);
      showFeedback(ok ? 'success' : 'error', ok ? `${label} disalin ke clipboard!` : `Gagal menyalin ${label}.`);
    },
    [showFeedback]
  );

  const handleUnlockKiosk = useCallback(
    async (kioskId: string, kioskCode: string) => {
      if (!token) return;
      try {
        const res = await cloudApi.toggleOwnerKioskLock(token, kioskId, false);
        if (res.success) {
          const deliveryHint = res.data?.deliveredRealtime
            ? ' Perintah dikirim realtime via WS.'
            : ' Booth offline — disinkronkan saat online kembali.';
          showFeedback('success', `Booth [${kioskCode}] berhasil dibuka kembali.${deliveryHint}`);
          fetchAllData();
        } else {
          showFeedback('error', res.error?.message || 'Gagal membuka kunci booth');
        }
      } catch {
        showFeedback('error', 'Gagal membuka kunci booth');
      }
    },
    [token, showFeedback, fetchAllData]
  );

  const handleRemoteResetKiosk = useCallback(
    async (kioskId: string, kioskCode: string) => {
      if (
        !token ||
        !window.confirm(
          `Reset catatan status Cloud untuk booth [${kioskCode}] ke ONLINE standby?\n\nCatatan: Aksi ini membersihkan catatan sesi macet di database Cloud (tidak me-restart layar booth fisik).`
        )
      ) {
        return;
      }
      try {
        const res = await cloudApi.remoteResetKioskSession(kioskId, token);
        if (res.success) {
          showFeedback('success', `Status Cloud booth [${kioskCode}] berhasil disinkronkan ke standby.`);
          fetchAllData();
        } else {
          showFeedback('error', res.error?.message || 'Gagal mereset status Cloud booth');
        }
      } catch {
        showFeedback('error', 'Gagal mereset status Cloud booth');
      }
    },
    [token, showFeedback, fetchAllData]
  );

  const handleRotateApiKey = useCallback(
    async (kioskId: string, kioskCode: string) => {
      if (!token || !window.confirm(`Rotasi API Key untuk booth [${kioskCode}]? Komputer booth harus diupdate dengan key baru.`)) return;
      try {
        const res = await cloudApi.rotateOwnerKioskApiKey(token, kioskId);
        if (res.success && res.data) {
          const copied = await copyToClipboard(res.data.apiKey);
          showFeedback(
            'success',
            copied
              ? `API Key [${kioskCode}] berhasil dirotasi & disalin ke clipboard!`
              : `API Key [${kioskCode}] berhasil dirotasi: ${res.data.apiKey}`
          );
          fetchAllData();
        } else {
          showFeedback('error', !res.success ? res.error?.message || 'Gagal rotasi API Key' : 'Gagal rotasi API Key');
        }
      } catch {
        showFeedback('error', 'Gagal rotasi API Key');
      }
    },
    [token, showFeedback, fetchAllData]
  );

  const handleResetHardware = useCallback(
    async (kioskId: string, kioskCode: string) => {
      if (
        !token ||
        !window.confirm(
          `Lepas ikatan perangkat fisik (Hardware ID) untuk booth [${kioskCode}]?\n\nKunci API booth ini nantinya bisa diaktivasi pada komputer booth baru.`
        )
      ) {
        return;
      }
      try {
        const res = await cloudApi.resetOwnerKioskHardware(token, kioskId);
        if (res.success) {
          showFeedback('success', `Ikatan perangkat fisik booth [${kioskCode}] berhasil dilepas!`);
          fetchAllData();
        } else {
          showFeedback('error', res.error?.message || 'Gagal melepas ikatan hardware');
        }
      } catch {
        showFeedback('error', 'Koneksi ke backend gagal');
      }
    },
    [token, showFeedback, fetchAllData]
  );

  return {
    selectedDrilldownPartner,
    setSelectedDrilldownPartner,
    isDrilldownLoading,
    drilldownSubTab,
    setDrilldownSubTab,
    fetchPartnerDrilldown,
    handleTogglePartnerVoucher,
    handleDeletePartnerVoucher,
    handleTogglePartnerActive,
    handleCopyKioskValue,
    handleUnlockKiosk,
    handleRemoteResetKiosk,
    handleRotateApiKey,
    handleResetHardware,
  };
}
