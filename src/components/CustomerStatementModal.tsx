import type { UdharRecord } from '../types';
import { formatWhatsAppPhone } from '../utils/udharSearch';

export interface CustomerKhataSummary {
  key: string;
  customerName: string;
  customerPhone: string;
  totalPurchases: number;
  totalPaid: number;
  outstandingBalance: number;
  billCount: number;
  records: UdharRecord[];
}

interface CustomerStatementModalProps {
  customer: CustomerKhataSummary;
  storeName: string;
  onReceivePayment: (record: UdharRecord) => void;
  onReceiveCustomerPayment?: (customer: CustomerKhataSummary) => void;
  onClose: () => void;
}

export function CustomerStatementModal({
  customer,
  storeName,
  onReceivePayment,
  onReceiveCustomerPayment,
  onClose,
}: CustomerStatementModalProps) {
  const unpaidRecord = customer.records.find((r) => r.balanceAmount > 0);
  const cleanPhone = formatWhatsAppPhone(customer.customerPhone);

  const statementText = [
    `*${storeName} - Customer Khata Statement*`,
    `Customer: ${customer.customerName}${customer.customerPhone ? ` (${customer.customerPhone})` : ''}`,
    `Total Bills: ${customer.billCount}`,
    `Total Purchases: Rs. ${customer.totalPurchases.toLocaleString()}`,
    `Total Paid: Rs. ${customer.totalPaid.toLocaleString()}`,
    `*Remaining Balance: Rs. ${customer.outstandingBalance.toLocaleString()}*`,
    '',
    'Recent Ledger:',
    ...customer.records.slice(0, 8).map(
      (r) =>
        `- ${new Date(r.createdAtIso).toLocaleDateString()} | ${r.invoiceNumber}: ${r.itemsSummary} | Bill Rs.${r.totalAmount} | Bal Rs.${r.balanceAmount}`,
    ),
  ].join('\n');

  const waHref = `https://wa.me/${cleanPhone}?text=${encodeURIComponent(statementText)}`;

  return (
    <div className="fixed inset-0 z-[75] bg-black/55 flex items-center justify-center p-gutter-md">
      <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-lg flex flex-col gap-gutter-sm">
        <div className="flex items-start justify-between gap-gutter-sm border-b border-light-outline-variant dark:border-dark-outline-variant pb-gutter-sm">
          <div className="min-w-0">
            <p className="font-label text-label-sm text-light-primary dark:text-dark-primary uppercase">
              {storeName} · Customer Ledger Statement
            </p>
            <h3 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface truncate">
              {customer.customerName}
            </h3>
            {customer.customerPhone && (
              <p className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {customer.customerPhone}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close statement"
            className="w-9 h-9 rounded flex items-center justify-center text-light-on-surface-variant"
          >
            <span className="material-symbols-outlined">close</span>
          </button>
        </div>

        <div className="grid grid-cols-3 gap-gutter-xs rounded bg-light-surface-container-low dark:bg-dark-surface-container-low p-gutter-sm font-mono text-mono-sm">
          <div>
            <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant block">
              Purchases
            </span>
            <span className="font-title text-title-sm tabular-nums">
              Rs. {customer.totalPurchases.toLocaleString()}
            </span>
          </div>
          <div>
            <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant block">
              Paid
            </span>
            <span className="font-title text-title-sm text-light-success dark:text-dark-success tabular-nums">
              Rs. {customer.totalPaid.toLocaleString()}
            </span>
          </div>
          <div className="text-right">
            <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant block">
              Remaining
            </span>
            <span
              className={`font-title text-title-sm tabular-nums ${
                customer.outstandingBalance > 0
                  ? 'text-light-error dark:text-dark-error'
                  : 'text-light-success dark:text-dark-success'
              }`}
            >
              Rs. {customer.outstandingBalance.toLocaleString()}
            </span>
          </div>
        </div>

        <div className="flex flex-col gap-gutter-xs max-h-64 overflow-y-auto">
          {customer.records.map((rec) => (
            <div
              key={rec.id}
              className="rounded border border-light-outline-variant dark:border-dark-outline-variant p-gutter-sm flex flex-col gap-1"
            >
              <div className="flex items-center justify-between gap-2 font-mono text-mono-sm">
                <span>
                  {rec.udharNumber} · {new Date(rec.createdAtIso).toLocaleDateString()}
                </span>
                <span
                  className={
                    rec.balanceAmount > 0
                      ? 'text-light-error dark:text-dark-error'
                      : 'text-light-success dark:text-dark-success'
                  }
                >
                  Bal Rs. {rec.balanceAmount.toLocaleString()}
                </span>
              </div>
              <p className="font-body text-body-md text-light-on-surface dark:text-dark-on-surface">
                {rec.itemsSummary}
              </p>
              <p className="font-mono text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Bill Rs. {rec.totalAmount.toLocaleString()} · Paid Rs. {rec.paidAmount.toLocaleString()}
              </p>
            </div>
          ))}
        </div>

        <div className="no-print flex flex-col gap-gutter-xs pt-1">
          <div className="grid grid-cols-2 gap-gutter-xs">
            <button
              type="button"
              onClick={() => window.print()}
              className="min-h-11 rounded border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-sm inline-flex items-center justify-center gap-1"
            >
              <span className="material-symbols-outlined text-title-sm">print</span>
              <span>Print Statement</span>
            </button>
            <a
              href={waHref}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-11 rounded bg-light-secondary text-light-on-secondary dark:bg-dark-secondary dark:text-dark-on-secondary font-label text-label-sm inline-flex items-center justify-center gap-1"
            >
              <span className="material-symbols-outlined text-title-sm">share</span>
              <span>WhatsApp Reminder</span>
            </a>
          </div>
          {customer.outstandingBalance > 0 && (
            <button
              type="button"
              onClick={() => {
                onClose();
                if (onReceiveCustomerPayment) {
                  onReceiveCustomerPayment(customer);
                } else if (unpaidRecord) {
                  onReceivePayment(unpaidRecord);
                }
              }}
              className="min-h-11 rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-sm"
            >
              Receive Partial / Full Payment (Total Due Rs. {customer.outstandingBalance.toLocaleString()})
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
