// server/src/services/partner.service.ts
// Facade Manajemen Mitra Franchise / Pemilik Lokasi (Tier 2 RBAC)
// Mengorkestrasi modul domain di ./partner/* secara 100% backward-compatible

import type { PrismaClient } from '@prisma/client';
import {
  calculateWibDateRange,
  formatWibDateYmd,
  type CreatePartnerInput,
  type UpdatePartnerInput,
  type CreateOperatorInput,
  type UpdateOperatorInput,
  type PartnerAuditMeta,
  type UpdatePartnerOptions,
  type PartnerAnalyticsOptions,
  type PartnerFinancialAnalyticsOptions,
  type PartnerTransactionsOptions,
  type PartnerTransactionsExportOptions,
  type PartnerSessionsOptions,
  type CreatePartnerPassInput,
  type UpdateKioskPaperInput,
  type UpdatePartnerKioskInput,
} from './partner/partnerShared.js';
import { PartnerDirectoryService } from './partner/partnerDirectory.service.js';
import { PartnerAnalyticsService } from './partner/partnerAnalytics.service.js';
import { PartnerOperationsService } from './partner/partnerOperations.service.js';
import { PartnerPassesService } from './partner/partnerPasses.service.js';

export type {
  CreatePartnerInput,
  UpdatePartnerInput,
  CreateOperatorInput,
  UpdateOperatorInput,
};

/**
 * Menghitung rentang tanggal presisi berbasis Waktu Indonesia Barat (WIB / UTC+7).
 * Berfungsi stabil di server mana pun (UTC VPS, Cloud, Local).
 */
export { calculateWibDateRange, formatWibDateYmd };

export class PartnerService {
  private readonly directory: PartnerDirectoryService;
  private readonly analytics: PartnerAnalyticsService;
  private readonly operations: PartnerOperationsService;
  private readonly passes: PartnerPassesService;

  constructor(private prisma: PrismaClient) {
    this.directory = new PartnerDirectoryService(prisma);
    this.analytics = new PartnerAnalyticsService(prisma);
    this.operations = new PartnerOperationsService(prisma);
    this.passes = new PartnerPassesService(prisma);
  }

  // ── Directory, Auth, Profile & Kiosk Assignment ────────────────────────────

  listPartners() {
    return this.directory.listPartners();
  }

  createPartner(input: CreatePartnerInput, meta?: PartnerAuditMeta) {
    return this.directory.createPartner(input, meta);
  }

  updatePartner(partnerId: string, input: UpdatePartnerInput, options: UpdatePartnerOptions = {}) {
    return this.directory.updatePartner(partnerId, input, options);
  }

  deletePartner(partnerId: string, meta?: PartnerAuditMeta) {
    return this.directory.deletePartner(partnerId, meta);
  }

  assignKiosk(kioskId: string, partnerId: string | null) {
    return this.directory.assignKiosk(kioskId, partnerId);
  }

  partnerLogin(email: string, pass: string) {
    return this.directory.partnerLogin(email, pass);
  }

  changePassword(partnerId: string, currentPass: string, newPass: string) {
    return this.directory.changePassword(partnerId, currentPass, newPass);
  }

  getMyKiosks(partnerId: string) {
    return this.directory.getMyKiosks(partnerId);
  }

  updatePartnerKiosk(partnerId: string | null, kioskId: string, input: UpdatePartnerKioskInput) {
    return this.directory.updatePartnerKiosk(partnerId, kioskId, input);
  }

  getPartnerKioskDetails(partnerId: string | null, kioskId: string) {
    return this.directory.getPartnerKioskDetails(partnerId, kioskId);
  }

  // ── Financial Analytics, Transactions & CSV Export ─────────────────────────

  getPartnerAnalytics(partnerId: string, options?: PartnerAnalyticsOptions) {
    return this.analytics.getPartnerAnalytics(partnerId, options);
  }

  getPartnerFinancialAnalytics(partnerId: string, options: PartnerFinancialAnalyticsOptions) {
    return this.analytics.getPartnerFinancialAnalytics(partnerId, options);
  }

  getPartnerTransactions(partnerId: string, options: PartnerTransactionsOptions) {
    return this.analytics.getPartnerTransactions(partnerId, options);
  }

  exportPartnerTransactionsCsv(partnerId: string, options: PartnerTransactionsExportOptions) {
    return this.analytics.exportPartnerTransactionsCsv(partnerId, options);
  }

  // ── Operators, Sessions & Remote Booth Operations ──────────────────────────

  getPartnerOperators(partnerId: string) {
    return this.operations.getPartnerOperators(partnerId);
  }

  createOperator(partnerId: string, input: CreateOperatorInput) {
    return this.operations.createOperator(partnerId, input);
  }

  updateOperator(operatorId: string, partnerId: string, input: UpdateOperatorInput) {
    return this.operations.updateOperator(operatorId, partnerId, input);
  }

  deleteOperator(operatorId: string, partnerId: string) {
    return this.operations.deleteOperator(operatorId, partnerId);
  }

  updateKioskPaper(partnerId: string, kioskId: string, rawInput: UpdateKioskPaperInput | number) {
    return this.operations.updateKioskPaper(partnerId, kioskId, rawInput);
  }

  getPartnerSessions(partnerId: string, options: PartnerSessionsOptions) {
    return this.operations.getPartnerSessions(partnerId, options);
  }

  resendSessionEmail(
    partnerId: string,
    sessionId: string,
    targetEmail?: string
  ): Promise<{ sent: boolean; recipientEmail: string; message: string }> {
    return this.operations.resendSessionEmail(partnerId, sessionId, targetEmail);
  }

  remoteResetKiosk(partnerId: string, kioskId: string) {
    return this.operations.remoteResetKiosk(partnerId, kioskId);
  }

  remoteBypassKiosk(partnerId: string, kioskId: string) {
    return this.operations.remoteBypassKiosk(partnerId, kioskId);
  }

  remoteLockKiosk(partnerId: string, kioskId: string, isLocked: boolean, reason?: string, forceNow = false) {
    return this.operations.remoteLockKiosk(partnerId, kioskId, isLocked, reason, forceNow);
  }

  // ── Partner PASS (AccessCode) Lifecycle ────────────────────────────────────

  createPartnerPass(partnerId: string, input: CreatePartnerPassInput) {
    return this.passes.createPartnerPass(partnerId, input);
  }

  getPartnerPasses(partnerId: string, limit = 100) {
    return this.passes.getPartnerPasses(partnerId, limit);
  }

  deletePartnerPass(partnerId: string, passId: string) {
    return this.passes.deletePartnerPass(partnerId, passId);
  }

  revokePartnerPass(partnerId: string, passId: string, reason?: string) {
    return this.passes.revokePartnerPass(partnerId, passId, reason);
  }

  extendPartnerPass(partnerId: string, passId: string, hours = 24) {
    return this.passes.extendPartnerPass(partnerId, passId, hours);
  }
}
