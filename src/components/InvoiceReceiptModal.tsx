import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import type { SaleRecord } from '../types';
import { formatWhatsAppPhone } from '../utils/udharSearch';

interface InvoiceReceiptModalProps {
  sale: SaleRecord;
  storeName: string;
  onClose: () => void;
  onOpenUdhar?: () => void;
  onEditSale?: () => void;
}

export function InvoiceReceiptModal({
  sale,
  storeName,
  onClose,
  onOpenUdhar,
  onEditSale,
}: InvoiceReceiptModalProps) {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copiedNotice, setCopiedNotice] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const payload = JSON.stringify({
      store: storeName,
      inv: sale.invoiceNumber,
      branch: sale.branch,
      total: sale.netTotal,
      paid: sale.amountPaid ?? sale.netTotal,
      bal: sale.balanceDue ?? 0,
      date: sale.createdAtIso,
    });
    QRCode.toDataURL(payload, { width: 120, margin: 1 })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [sale, storeName]);

  const createdDate = new Date(sale.createdAtIso).toLocaleString([], {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const amountPaid =
    sale.amountPaid !== undefined
      ? sale.amountPaid
      : sale.paymentMethod === 'Udhar'
        ? 0
        : sale.netTotal;
  const changeReturned = sale.changeReturned ?? Math.max(0, amountPaid - sale.netTotal);
  const balanceDue = sale.balanceDue ?? Math.max(0, sale.netTotal - amountPaid);

  const shareMessage = [
    `*${storeName}* (${sale.branch})`,
    `Invoice: ${sale.invoiceNumber}`,
    `Date: ${createdDate}`,
    sale.customerName ? `Customer: ${sale.customerName}` : '',
    `Items: ${sale.itemsSummary}`,
    `Subtotal: Rs. ${sale.subtotal.toLocaleString()}`,
    sale.discountAmount > 0 ? `Discount (${sale.discountPct}%): -Rs. ${sale.discountAmount.toLocaleString()}` : '',
    `*Net Payable: Rs. ${sale.netTotal.toLocaleString()}*`,
    `Paid (${sale.paymentMethod}): Rs. ${amountPaid.toLocaleString()}`,
    changeReturned > 0 ? `Change: Rs. ${changeReturned.toLocaleString()}` : '',
    balanceDue > 0 ? `Remaining Udhar: Rs. ${balanceDue.toLocaleString()}` : '',
    'Thank you for visiting!',
  ]
    .filter(Boolean)
    .join('\n');

  const cleanPhone = formatWhatsAppPhone(sale.customerPhone || '');
  const waHref = `https://wa.me/${cleanPhone}?text=${encodeURIComponent(shareMessage)}`;

  const handleCopyDigital = async () => {
    try {
      await navigator.clipboard.writeText(shareMessage);
      setCopiedNotice(true);
      setTimeout(() => setCopiedNotice(false), 2500);
    } catch {
      // Clipboard fallback unsupported
    }
  };

  return (
    <div className="fixed inset-0 z-[75] bg-black/55 flex items-center justify-center p-gutter-md">
      <div className="w-full max-w-sm max-h-[92vh] overflow-y-auto rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-lg flex flex-col gap-gutter-sm">
        {/* Pharmacy Header */}
        <div className="flex items-start justify-between gap-gutter-sm border-b border-light-outline-variant dark:border-dark-outline-variant pb-gutter-sm">
          <div className="min-w-0">
            <p className="font-label text-label-sm text-light-primary dark:text-dark-primary uppercase">
              {storeName}
            </p>
            <h3 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
              Invoice #{sale.invoiceNumber}
            </h3>
            <p className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {sale.branch} · {createdDate}
            </p>
            <p className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Cashier: {sale.cashierName} · {sale.paymentMethod}
            </p>
            {sale.customerName && (
              <p className="font-label text-label-sm text-light-on-surface dark:text-dark-on-surface mt-0.5">
                Customer: {sale.customerName}
                {sale.customerPhone ? ` (${sale.customerPhone})` : ''}
              </p>
            )}
            {sale.editedAtIso && (
              <p className="font-mono text-[11px] text-light-warning dark:text-dark-warning mt-0.5">
                Edited by {sale.editedBy || 'Staff'}: {sale.editReason || 'Adjusted'}
              </p>
            )}
          </div>
          <span
            className={`px-gutter-sm py-gutter-xs rounded-full font-label text-label-sm shrink-0 ${
              balanceDue > 0
                ? 'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container'
                : 'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container'
            }`}
          >
            {balanceDue > 0 ? 'Udhar' : 'Paid'}
          </span>
        </div>

        {/* Itemized Summary */}
        <div className="rounded bg-light-surface-container-low dark:bg-dark-surface-container-low p-gutter-sm">
          <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant block mb-1">
            Items ({sale.itemCount})
          </span>
          <p className="font-body text-body-md text-light-on-surface dark:text-dark-on-surface">
            {sale.itemsSummary}
          </p>
        </div>

        {/* Totals */}
        <div className="flex flex-col gap-1 pt-gutter-xs border-t border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm">
          <div className="flex justify-between">
            <span>Subtotal</span>
            <span className="tabular-nums">Rs. {sale.subtotal.toLocaleString()}</span>
          </div>
          <div className="flex justify-between text-light-secondary dark:text-dark-secondary">
            <span>Discount ({sale.discountPct}%)</span>
            <span className="tabular-nums">- Rs. {sale.discountAmount.toLocaleString()}</span>
          </div>
          <div className="flex justify-between font-headline text-title-lg pt-1 border-t border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface dark:text-dark-on-surface">
            <span>Net Payable</span>
            <span className="tabular-nums">Rs. {sale.netTotal.toLocaleString()}</span>
          </div>
          <div className="flex justify-between">
            <span>Amount Paid</span>
            <span className="tabular-nums">Rs. {amountPaid.toLocaleString()}</span>
          </div>
          {changeReturned > 0 && (
            <div className="flex justify-between text-light-success dark:text-dark-success">
              <span>Change Returned</span>
              <span className="tabular-nums">Rs. {changeReturned.toLocaleString()}</span>
            </div>
          )}
          {balanceDue > 0 && (
            <div className="flex justify-between text-light-error dark:text-dark-error">
              <span>Remaining Balance</span>
              <span className="tabular-nums">Rs. {balanceDue.toLocaleString()}</span>
            </div>
          )}
        </div>

        {/* Verification QR Code */}
        {qrDataUrl && (
          <div className="flex items-center justify-center gap-gutter-sm pt-gutter-xs border-t border-dashed border-light-outline-variant dark:border-dark-outline-variant">
            <img
              src={qrDataUrl}
              alt={`Invoice ${sale.invoiceNumber} verification QR`}
              className="w-20 h-20 rounded border border-light-outline-variant bg-white p-1"
            />
            <div className="text-left">
              <p className="font-label text-label-sm text-light-on-surface dark:text-dark-on-surface">
                Digital Verification QR
              </p>
              <p className="font-mono text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Scan to verify invoice #{sale.invoiceNumber}
              </p>
            </div>
          </div>
        )}

        {copiedNotice && (
          <p className="text-center font-label text-label-sm text-light-success dark:text-dark-success">
            Digital receipt copied to clipboard!
          </p>
        )}

        {/* Actions */}
        <div className="no-print flex flex-col gap-gutter-xs pt-1">
          <div className="grid grid-cols-2 gap-gutter-xs">
            <button
              type="button"
              onClick={() => window.print()}
              className="min-h-10 rounded border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-sm inline-flex items-center justify-center gap-1"
            >
              <span className="material-symbols-outlined text-title-sm">print</span>
              <span>Print / PDF</span>
            </button>
            <a
              href={waHref}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-10 rounded bg-light-secondary text-light-on-secondary dark:bg-dark-secondary dark:text-dark-on-secondary font-label text-label-sm inline-flex items-center justify-center gap-1"
            >
              <span className="material-symbols-outlined text-title-sm">share</span>
              <span>WhatsApp</span>
            </a>
          </div>
          <div className="grid grid-cols-2 gap-gutter-xs">
            <button
              type="button"
              onClick={handleCopyDigital}
              className="min-h-10 rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-sm"
            >
              Copy Digital Slip
            </button>
            <button
              type="button"
              onClick={onClose}
              className="min-h-10 rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-sm"
            >
              Done
            </button>
          </div>
          {onEditSale && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onEditSale();
              }}
              className="min-h-9 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low font-label text-label-sm text-light-on-surface dark:text-dark-on-surface inline-flex items-center justify-center gap-1"
            >
              <span className="material-symbols-outlined text-title-sm" aria-hidden="true">
                edit_note
              </span>
              <span>Edit This Bill</span>
            </button>
          )}
          {sale.paymentMethod === 'Udhar' && onOpenUdhar && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenUdhar();
              }}
              className="min-h-9 rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-sm text-light-primary dark:text-dark-primary"
            >
              Open Udhar Khata Session
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
