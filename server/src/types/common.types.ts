// src/types/common.types.ts
// Shared TypeScript types — ApiResponse, ApiError, ErrorCode
// Sesuai API_CONTRACT.md §1.1, §1.2, §2

// ============================================================
// Error Codes
// ============================================================

export enum ErrorCode {
  // === General ===
  INTERNAL_ERROR = 'INTERNAL_ERROR',
  VALIDATION_ERROR = 'VALIDATION_ERROR',
  NOT_FOUND = 'NOT_FOUND',
  UNAUTHORIZED = 'UNAUTHORIZED',
  FORBIDDEN = 'FORBIDDEN',
  CONFLICT = 'CONFLICT',
  RATE_LIMITED = 'RATE_LIMITED',

  // === Admin Auth & Operator PIN ===
  ADMIN_LOCKED_OUT = 'ADMIN_LOCKED_OUT',
  PIN_TOO_SHORT = 'PIN_TOO_SHORT',

  // === Session ===
  SESSION_NOT_FOUND = 'SESSION_NOT_FOUND',
  INVALID_SESSION_STATE = 'INVALID_SESSION_STATE',
  SESSION_EXPIRED = 'SESSION_EXPIRED',
  SESSION_ALREADY_COMPLETED = 'SESSION_ALREADY_COMPLETED',
  ACTIVE_SESSION_EXISTS = 'ACTIVE_SESSION_EXISTS',

  // === Package ===
  PACKAGE_INACTIVE = 'PACKAGE_INACTIVE',

  // === Voucher ===
  VOUCHER_NOT_FOUND = 'VOUCHER_NOT_FOUND',
  VOUCHER_EXPIRED = 'VOUCHER_EXPIRED',
  VOUCHER_QUOTA_EXCEEDED = 'VOUCHER_QUOTA_EXCEEDED',
  VOUCHER_MIN_NOT_MET = 'VOUCHER_MIN_NOT_MET',
  VOUCHER_INACTIVE = 'VOUCHER_INACTIVE',

  // === Gallery & Delivery ===
  GALLERY_NOT_FOUND = 'GALLERY_NOT_FOUND',
  GALLERY_EXPIRED = 'GALLERY_EXPIRED',
  GALLERY_TOKEN_INVALID = 'GALLERY_TOKEN_INVALID',
  EMAIL_DELIVERY_FAILED = 'EMAIL_DELIVERY_FAILED',
  EMAIL_INVALID_ADDRESS = 'EMAIL_INVALID_ADDRESS',
  STORAGE_UPLOAD_FAILED = 'STORAGE_UPLOAD_FAILED',

  // === System ===
  KIOSK_IN_MAINTENANCE = 'KIOSK_IN_MAINTENANCE',
}

// ============================================================
// API Response Types
// ============================================================

export interface ApiError {
  code: ErrorCode;
  message: string;
  details?: Record<string, unknown>;
}

export type ApiResponse<T> =
  | { success: true; data: T; timestamp: string }
  | { success: false; error: ApiError; timestamp: string };

// ============================================================
// Pagination
// ============================================================

export interface PaginationParams {
  page?: number;   // Default: 1, minimum: 1
  limit?: number;  // Default: 20, maximum: 100
}

export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

// ============================================================
// HTTP Error Class
// ============================================================

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: ErrorCode;
  public readonly details?: Record<string, unknown>;

  constructor(
    statusCode: number,
    code: ErrorCode,
    message: string,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}
