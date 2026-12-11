import { useMemo, useState } from 'react';
import type { PaymentMethod, SaleRecord, UserRole } from '../types';
import type { DiscountPolicy } from '../utils/posCalculations';

export interface EditBillPayload {
  paymentMethod: PaymentMethod;
  customerName: string;
  customerPhone: string;
  itemsSummary: string;
  subtotal: number;
  discountPct: number;
  discountAmount: number;
  netTotal: number;
  amountPaid: number;
  changeReturned: number;
  balanceDue: number;
  editReason: string;
}

interface EditBillModalProps {
  sale: SaleRecord;
  userRole: UserRole;
  discountPolicy: DiscountPolicy;
  onSave: (saleId: string, payload: EditBillPayload) => Promise<void>;
  onClose: () => void;
}

const QUICK_REASONS = [
  'Customer exchanged or reduced quantity',
  'Payment method corrected',
  'Approved discount adjustment',
  'Customer name / phone updated',
];

export function EditBillModal({
  sale,
  userRole,
  discountPolicy,
  onSave,
  onClose,
}: EditBillModalProps) {
  const [customerName, setCustomerName] = useState(sale.customerName || '');
  const [customerPhone, setCustomerPhone] = useState(sale.customerPhone || '');
  const [itemsSummary, setItemsSummary] = useState(sale.itemsSummary);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(sale.paymentMethod);
  const [subtotal, setSubtotal] = useState<number>(Math.max(0, Math.round(sale.subtotal)));
  const [discMode, setDiscMode] = useState<'pct' | 'rs'>('pct');
  const [discValue, setDiscValue] = useState<number>(sale.discountPct || 0);
  const [amountPaid, setAmountPaid] = useState<number>(
    sale.amountPaid !== undefined
      ? Math.max(0, Math.round(sale.amountPaid))
      : sale.paymentMethod === 'Udhar'
        ? 0
        : Math.max(0, Math.round(sale.netTotal)),
  );
  const [editReason, setEditReason] = useState(sale.editReason || '');
  const [pinInput, setPinInput] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const needsPin = userRole === 'Cashier';

  const calculated = useMemo(() => {
    const safeSub = Math.max(0, Math.round(subtotal || 0));
    let discountAmount = 0;
    let discountPct = 0;
    if (discMode === 'pct') {
      discountPct = Math.min(100, Math.max(0, Number(discValue) || 0));
      discountAmount = Math.round((safeSub * discountPct) / 100);
    } else {
      discountAmount = Math.min(safeSub, Math.max(0, Math.round(Number(discValue) || 0)));
      discountPct = safeSub > 0 ? Math.round((discountAmount / safeSub) * 1000) / 10 : 0;
    }
    const netTotal = Math.max(0, safeSub - discountAmount);
    const safePaid = Math.max(0, Math.round(amountPaid || 0));
    const changeReturned = paymentMethod === 'Udhar' ? 0 : Math.max(0, safePaid - netTotal);
    const balanceDue =
      paymentMethod === 'Udhar'
        ? Math.max(0, netTotal - Math.min(netTotal, safePaid))
        : Math.max(0, netTotal - safePaid);
    return {
      safeSub,
      discountAmount,
      discountPct,
      netTotal,
      safePaid: paymentMethod === 'Udhar' ? Math.min(netTotal, safePaid) : safePaid,
      changeReturned,
      balanceDue,
    };
  }, [subtotal, discMode, discValue, amountPaid, paymentMethod]);

  const netDelta = calculated.netTotal - sale.netTotal;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editReason.trim()) {
      setErrorMsg('Please enter a short reason for editing this bill.');
      return;
    }
    if (paymentMethod === 'Udhar' && !customerName.trim()) {
      setErrorMsg('Customer name is required when payment method is Udhar.');
      return;
    }
    if (needsPin && pinInput.trim() !== discountPolicy.approvalPin) {
      setErrorMsg('Manager or Owner PIN is required for Cashier bill edits.');
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    try {
      await onSave(sale.id, {
        paymentMethod,
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim(),
        itemsSummary: itemsSummary.trim() || sale.itemsSummary,
        subtotal: calculated.safeSub,
        discountPct: calculated.discountPct,
        discountAmount: calculated.discountAmount,
        netTotal: calculated.netTotal,
        amountPaid: calculated.safePaid,
        changeReturned: calculated.changeReturned,
        balanceDue: calculated.balanceDue,
        editReason: editReason.trim(),
      });
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save bill edit');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[80] bg-black/65 flex items-end sm:items-center justify-center p-gutter-sm sm:p-gutter-md">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-lg max-h-[92vh] overflow-y-auto rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-lg flex flex-col gap-gutter-sm"
      >
        <div className="flex items-start justify-between gap-gutter-sm border-b border-light-outline-variant dark:border-dark-outline-variant pb-gutter-xs">
          <div>
            <span className="font-label text-label-sm text-light-primary dark:text-dark-primary uppercase">
              Audited Invoice Modification
            </span>
            <h3 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
              Edit Bill #{sale.invoiceNumber}
            </h3>
            <p className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums">
              Original: Rs. {sale.netTotal.toLocaleString()} ({sale.paymentMethod}) · Cashier {sale.cashierName}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close edit bill"
            className="w-8 h-8 rounded flex items-center justify-center text-light-on-surface-variant"
          >
            <span className="material-symbols-outlined">close</span>
          </button>
        </div>

        <div className="rounded px-gutter-sm py-gutter-xs bg-light-warning-container/45 dark:bg-dark-warning-container/30 border border-light-warning/50 dark:border-dark-warning/50 flex items-center gap-2">
          <span className="material-symbols-outlined text-title-md text-light-warning dark:text-dark-warning shrink-0" aria-hidden="true">
            shield_person
          </span>
          <p className="font-body text-body-md text-light-on-surface dark:text-dark-on-surface">
            Every bill change creates an automatic audit alert in the Notification Session.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm">
              Customer Name {paymentMethod === 'Udhar' ? '*' : '(Optional)'}
            </span>
            <input
              type="text"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder="Walk-in Customer"
              className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm">Phone (Optional)</span>
            <input
              type="tel"
              value={customerPhone}
              onChange={(e) => setCustomerPhone(e.target.value)}
              placeholder="0300-1234567"
              className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm"
            />
          </label>
        </div>

        <label className="flex flex-col gap-1">
          <span className="font-label text-label-sm">Items Summary *</span>
          <textarea
            rows={2}
            required
            value={itemsSummary}
            onChange={(e) => setItemsSummary(e.target.value)}
            className="p-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md resize-none"
          />
        </label>

        {/* Payment Method */}
        <div className="flex flex-col gap-1">
          <span className="font-label text-label-sm">Payment Method</span>
          <div className="grid grid-cols-4 gap-gutter-xs">
            {(['Cash', 'Card', 'Digital', 'Udhar'] as PaymentMethod[]).map((method) => (
              <button
                key={method}
                type="button"
                onClick={() => {
                  setPaymentMethod(method);
                  if (method !== 'Udhar' && amountPaid === 0) {
                    setAmountPaid(calculated.netTotal);
                  }
                }}
                className={`min-h-9 rounded font-label text-label-sm border transition-colors ${
                  paymentMethod === method
                    ? method === 'Udhar'
                      ? 'bg-light-tertiary text-light-on-tertiary border-light-tertiary dark:bg-dark-tertiary dark:text-dark-on-tertiary'
                      : 'bg-light-primary text-light-on-primary border-light-primary dark:bg-dark-primary dark:text-dark-on-primary'
                    : 'bg-light-surface-container-low dark:bg-dark-surface-container-low border-light-outline-variant dark:border-dark-outline-variant'
                }`}
              >
                {method}
              </button>
            ))}
          </div>
        </div>

        {/* Financial Adjustments */}
        <div className="grid grid-cols-3 gap-gutter-sm">
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm">Subtotal (Rs.)</span>
            <input
              type="number"
              min={0}
              value={subtotal}
              onChange={(e) => {
                const nextSub = Math.max(0, Math.round(Number(e.target.value) || 0));
                setSubtotal(nextSub);
                if (paymentMethod !== 'Udhar') {
                  const nextDisc =
                    discMode === 'pct'
                      ? Math.round((nextSub * Math.min(100, discValue)) / 100)
                      : Math.min(nextSub, Math.round(discValue));
                  setAmountPaid(Math.max(0, nextSub - nextDisc));
                }
              }}
              className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-md tabular-nums"
            />
          </label>

          <div className="flex flex-col gap-1">
            <span className="font-label text-label-sm">Discount</span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  setDiscMode((m) => (m === 'pct' ? 'rs' : 'pct'));
                  setDiscValue(0);
                }}
                className="h-10 px-2 rounded border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm text-light-primary dark:text-dark-primary"
              >
                {discMode === 'pct' ? '%' : 'Rs'}
              </button>
              <input
                type="number"
                min={0}
                value={discValue}
                onChange={(e) => {
                  const val = Math.max(0, Number(e.target.value) || 0);
                  setDiscValue(val);
                  if (paymentMethod !== 'Udhar') {
                    const nextDisc =
                      discMode === 'pct'
                        ? Math.round((subtotal * Math.min(100, val)) / 100)
                        : Math.min(subtotal, Math.round(val));
                    setAmountPaid(Math.max(0, subtotal - nextDisc));
                  }
                }}
                className="w-full min-h-10 px-2 rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm text-right tabular-nums"
              />
            </div>
          </div>

          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm">
              {paymentMethod === 'Udhar' ? 'Advance Paid' : 'Amount Paid'}
            </span>
            <input
              type="number"
              min={0}
              value={amountPaid}
              onChange={(e) => setAmountPaid(Math.max(0, Math.round(Number(e.target.value) || 0)))}
              className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-md tabular-nums"
            />
          </label>
        </div>

        {/* Live Recalculated Summary */}
        <div className="rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant p-gutter-sm flex flex-col gap-1 font-mono text-mono-sm">
          <div className="flex items-center justify-between">
            <span>New Net Payable</span>
            <span className="font-headline text-title-md text-light-primary dark:text-dark-primary tabular-nums">
              Rs. {calculated.netTotal.toLocaleString()}
              {netDelta !== 0 && (
                <span
                  className={`ml-2 text-xs ${
                    netDelta < 0
                      ? 'text-light-error dark:text-dark-error'
                      : 'text-light-success dark:text-dark-success'
                  }`}
                >
                  ({netDelta > 0 ? `+Rs. ${netDelta}` : `-Rs. ${Math.abs(netDelta)}`})
                </span>
              )}
            </span>
          </div>
          <div className="flex items-center justify-between text-light-on-surface-variant dark:text-dark-on-surface-variant">
            <span>Discount: -Rs. {calculated.discountAmount.toLocaleString()} ({calculated.discountPct}%)</span>
            <span className="tabular-nums">
              {calculated.balanceDue > 0
                ? `Balance Due: Rs. ${calculated.balanceDue.toLocaleString()}`
                : calculated.changeReturned > 0
                  ? `Change: Rs. ${calculated.changeReturned.toLocaleString()}`
                  : 'Settled'}
            </span>
          </div>
        </div>

        {/* Mandatory Edit Reason */}
        <div className="flex flex-col gap-1">
          <span className="font-label text-label-sm">Edit Reason (Logged in Audit Trail) *</span>
          <div className="flex flex-wrap gap-1">
            {QUICK_REASONS.map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setEditReason(r)}
                className="px-2 py-1 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low font-label text-[11px] hover:border-light-primary"
              >
                {r}
              </button>
            ))}
          </div>
          <input
            required
            type="text"
            value={editReason}
            onChange={(e) => {
              setEditReason(e.target.value);
              setErrorMsg(null);
            }}
            placeholder="Why is this completed bill being changed?"
            className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md"
          />
        </div>

        {needsPin && (
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm text-light-warning dark:text-dark-warning">
              Manager / Owner PIN Required (Cashier Role) *
            </span>
            <input
              required
              type="password"
              inputMode="numeric"
              value={pinInput}
              onChange={(e) => {
                setPinInput(e.target.value);
                setErrorMsg(null);
              }}
              placeholder="Enter approval PIN"
              className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-warning dark:border-dark-warning font-mono text-mono-md"
            />
          </label>
        )}

        {errorMsg && (
          <p role="alert" className="font-label text-label-sm text-light-error dark:text-dark-error">
            {errorMsg}
          </p>
        )}

        <div className="grid grid-cols-2 gap-gutter-sm pt-1">
          <button
            type="button"
            onClick={onClose}
            className="min-h-11 rounded border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-sm"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="min-h-11 rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-sm disabled:opacity-50"
          >
            {saving ? 'Updating Bill...' : 'Save Bill Changes'}
          </button>
        </div>
      </form>
    </div>
  );
}
