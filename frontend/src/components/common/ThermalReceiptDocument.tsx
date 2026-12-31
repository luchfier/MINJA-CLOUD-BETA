import React from 'react';
import { QRCodeCanvas } from './QRCodeCanvas';

export interface ThermalReceiptVisibilityConfig {
  logoUrl?: string | null;
  logoSize?: 'small' | 'medium' | 'large' | 'sm' | 'md' | 'lg' | number;
  tagline?: string | null;
  dividerStyle?: 'dashed' | 'dotted' | 'solid' | 'stars' | 'double';
  showLogo?: boolean;
  showHeader?: boolean;
  showTagline?: boolean;
  showBranch?: boolean;
  showAddress?: boolean;
  showPhone?: boolean;
  showSocial?: boolean;
  showOrderId?: boolean;
  showDateTime?: boolean;
  showCashier?: boolean;
  showKiosk?: boolean;
  showNote?: boolean;
  showItems?: boolean;
  showPayment?: boolean;
  showPassBox?: boolean;
  showQr?: boolean;
  showFooter?: boolean;
  showPolicy?: boolean;
  showWatermark?: boolean;
}

export interface ThermalReceiptLineItem {
  label: string;
  amountText: string;
  tone?: 'primary' | 'muted' | 'discount';
}

export interface ThermalReceiptDocumentProps {
  paperWidth: 58 | 80;
  config?: ThermalReceiptVisibilityConfig | null;
  store: {
    header?: string | null;
    branchName?: string | null;
    address?: string | null;
    phone?: string | null;
    social?: string | null;
    footer?: string | null;
    policy?: string | null;
  };
  transaction: {
    orderLabel?: string;
    ticketCode: string;
    createdAtText: string;
    cashierName: string;
    kioskLabel: string;
    note?: string | null;
    items: ThermalReceiptLineItem[];
    totalText: string;
    paymentMethodText?: string;
    cashTenderedText?: string;
    cashChangeText?: string;
    passCode?: string;
    passValidityText?: string;
    qrValue?: string;
  };
  withDropShadow?: boolean;
}

export const ThermalReceiptDocument = React.forwardRef<HTMLDivElement, ThermalReceiptDocumentProps>(
  ({ paperWidth, config, store, transaction, withDropShadow = false }, ref) => {
    const cfg = config || {};
    const dividerStyle = cfg.dividerStyle || 'dashed';

    const showLogo = (cfg.showLogo ?? true) && Boolean(cfg.logoUrl);
    const showHeader = cfg.showHeader ?? true;
    const showTagline = (cfg.showTagline ?? true) && Boolean(cfg.tagline);
    const showBranch = cfg.showBranch ?? true;
    const showAddress = (cfg.showAddress ?? true) && Boolean(store.address);
    const showPhone = (cfg.showPhone ?? true) && Boolean(store.phone);
    const showSocial = (cfg.showSocial ?? true) && Boolean(store.social);
    const showOrderId = cfg.showOrderId ?? true;
    const showDateTime = cfg.showDateTime ?? true;
    const showCashier = cfg.showCashier ?? true;
    const showKiosk = cfg.showKiosk ?? true;
    const showNote = (cfg.showNote ?? true) && Boolean(transaction.note);
    const showItems = cfg.showItems ?? true;
    const showPayment = cfg.showPayment ?? true;
    const showPassBox = (cfg.showPassBox ?? true) && Boolean(transaction.passCode);
    const showQr = (cfg.showQr ?? true) && Boolean(transaction.qrValue);
    const showFooter = cfg.showFooter ?? true;
    const showPolicy = (cfg.showPolicy ?? true) && Boolean(store.policy);
    const showWatermark = cfg.showWatermark ?? true;

    const logoMaxWidth =
      typeof cfg.logoSize === 'number'
        ? `${Math.max(40, Math.min(200, cfg.logoSize))}px`
        : cfg.logoSize === 'small' || cfg.logoSize === 'sm'
          ? '70px'
          : cfg.logoSize === 'large' || cfg.logoSize === 'lg'
            ? '150px'
            : '100px';

    const renderDivider = () => {
      if (dividerStyle === 'dotted') {
        return <div className="tr-divider-dotted my-2 border-b border-dotted border-slate-400" />;
      }
      if (dividerStyle === 'solid') {
        return <div className="tr-divider-solid my-2 border-b border-slate-900" />;
      }
      if (dividerStyle === 'double') {
        return <div className="tr-divider-solid my-2 border-b-4 border-double border-slate-900" />;
      }
      if (dividerStyle === 'stars') {
        return (
          <div className="tr-divider-stars my-2 text-center text-[10px] tracking-widest text-slate-500 select-none overflow-hidden leading-none">
            * * * * * * * * * * *
          </div>
        );
      }
      return <div className="tr-divider-dashed my-2 border-b border-dashed border-slate-400" />;
    };

    return (
      <div
        ref={ref}
        className={`tr-sheet mx-auto bg-white text-slate-950 p-5 sm:p-6 rounded-xl shadow-2xl font-mono text-xs border border-slate-300 select-none transition-all duration-300 ${
          paperWidth === 80 ? 'w-full max-w-[350px]' : 'w-full max-w-[275px]'
        }`}
        style={
          withDropShadow
            ? { filter: 'drop-shadow(0 20px 30px rgba(0, 0, 0, 0.45))' }
            : undefined
        }
      >
        {showLogo && cfg.logoUrl && (
          <div className="tr-logo-wrap text-center pb-2">
            <img
              src={cfg.logoUrl}
              alt="Logo Struk"
              className="tr-logo-img mx-auto filter grayscale contrast-200"
              style={{
                maxWidth: logoMaxWidth,
                maxHeight: '70px',
                objectFit: 'contain',
              }}
            />
          </div>
        )}

        <div className="tr-center text-center pb-2 space-y-0.5">
          {showHeader && (
            <p className="tr-header font-black text-sm uppercase tracking-wider">
              {store.header || 'MINJA PHOTOBOOTH'}
            </p>
          )}
          {showTagline && cfg.tagline && (
            <p className="tr-tagline text-[10px] text-slate-600 italic leading-tight">{cfg.tagline}</p>
          )}
          {showBranch && store.branchName && (
            <p className="tr-branch text-[10px] text-slate-800 font-bold">{store.branchName}</p>
          )}
          {showAddress && store.address && (
            <p className="tr-sub text-[9px] text-slate-600 leading-tight">{store.address}</p>
          )}
          {showPhone && store.phone && (
            <p className="tr-sub text-[9px] text-slate-600">WA: {store.phone}</p>
          )}
          {showSocial && store.social && (
            <p className="tr-sub text-[9px] text-slate-600">IG/Web: {store.social}</p>
          )}
        </div>

        {renderDivider()}

        <div className="tr-rows space-y-1 text-[10px]">
          {showOrderId && (
            <div className="tr-row flex justify-between gap-2">
              <span className="text-slate-500 shrink-0">{transaction.orderLabel || 'NO. TIKET:'}</span>
              <span className="tr-bold font-bold text-right break-all">{transaction.ticketCode}</span>
            </div>
          )}
          {showDateTime && (
            <div className="tr-row flex justify-between gap-2">
              <span className="text-slate-500 shrink-0">WAKTU:</span>
              <span className="text-right">{transaction.createdAtText}</span>
            </div>
          )}
          {showCashier && (
            <div className="tr-row flex justify-between gap-2">
              <span className="text-slate-500 shrink-0">KASIR:</span>
              <span className="tr-bold font-bold text-right">{transaction.cashierName}</span>
            </div>
          )}
          {showKiosk && (
            <div className="tr-row flex justify-between gap-2">
              <span className="text-slate-500 shrink-0">BOOTH:</span>
              <span className="text-right">{transaction.kioskLabel}</span>
            </div>
          )}
          {showNote && transaction.note && (
            <div className="tr-row flex justify-between gap-2 text-slate-700">
              <span className="text-slate-500 shrink-0">CATATAN:</span>
              <span className="text-right">{transaction.note}</span>
            </div>
          )}
        </div>

        {showItems && renderDivider()}

        {showItems && (
          <div className="tr-rows space-y-1 text-[11px]">
            {transaction.items.map((item, idx) => (
              <div
                key={idx}
                className={`tr-row flex justify-between gap-2 ${
                  item.tone === 'muted'
                    ? 'text-slate-600 text-[10px]'
                    : item.tone === 'discount'
                      ? 'text-emerald-700 text-[10px]'
                      : 'tr-bold font-bold'
                }`}
              >
                <span>{item.label}</span>
                <span className="shrink-0">{item.amountText}</span>
              </div>
            ))}
          </div>
        )}

        {showPayment && renderDivider()}

        {showPayment && (
          <div className="tr-rows space-y-1 text-[11px]">
            <div className="tr-total-row flex justify-between font-black text-sm">
              <span>TOTAL BAYAR</span>
              <span>{transaction.totalText}</span>
            </div>
            <div className="tr-row flex justify-between text-slate-600 text-[10px]">
              <span>METODE:</span>
              <span>{transaction.paymentMethodText || 'TUNAI (KASIR)'}</span>
            </div>
            {transaction.cashTenderedText && (
              <div className="tr-row flex justify-between text-slate-600 text-[10px]">
                <span>UANG TUNAI:</span>
                <span>{transaction.cashTenderedText}</span>
              </div>
            )}
            {transaction.cashChangeText && (
              <div className="tr-row flex justify-between text-slate-600 text-[10px]">
                <span>KEMBALIAN:</span>
                <span>{transaction.cashChangeText}</span>
              </div>
            )}
          </div>
        )}

        {showPassBox && transaction.passCode && (
          <div className="tr-pass-box my-2.5 p-2.5 bg-slate-100 border border-dashed border-slate-400 rounded-lg text-center">
            <span className="tr-pass-title text-[9px] text-slate-600 font-bold uppercase tracking-wider block">
              KODE SESI TUNAI (KETIK DI LAYAR BOOTH)
            </span>
            <div className="tr-pass-code text-2xl font-black tracking-widest text-slate-950 my-1 font-mono">
              {transaction.passCode}
            </div>
            <span className="tr-pass-exp text-[8.5px] text-slate-600 block">
              {transaction.passValidityText || 'Masa aktif: 24 Jam'}
            </span>
          </div>
        )}

        {showQr && transaction.qrValue && (
          <div className="tr-qr-wrap my-2 py-2 flex flex-col items-center text-center border-t border-b border-dashed border-slate-300">
            <div className="bg-white p-1 rounded border border-slate-200">
              <QRCodeCanvas
                value={transaction.qrValue}
                size={88}
                fgColor="#000000"
                bgColor="#ffffff"
              />
            </div>
            <span className="tr-qr-caption text-[8px] text-slate-500 mt-1 block">
              Scan untuk Verifikasi Transaksi
            </span>
          </div>
        )}

        {renderDivider()}

        <div className="tr-footer text-center pt-1 text-[9.5px] text-slate-600 leading-tight space-y-1">
          {showFooter && (
            <p className="tr-pre whitespace-pre-line">
              {store.footer || 'Terima kasih atas kunjungan Anda! Simpan struk ini sebagai bukti pembayaran.'}
            </p>
          )}
          {showPolicy && store.policy && (
            <p className="tr-policy text-[8px] text-slate-500 italic mt-1 pt-1 border-t border-dotted border-slate-300">
              {store.policy}
            </p>
          )}
          {showWatermark && (
            <p className="tr-watermark pt-1.5 text-[8px] text-slate-400 font-mono">
              Minja Studio Cloud
            </p>
          )}
        </div>
      </div>
    );
  }
);

ThermalReceiptDocument.displayName = 'ThermalReceiptDocument';

