import type { UdharRecord } from '../types';

export interface UdharCustomerDirectoryEntry {
  key: string;
  name: string;
  phone: string;
  pendingBalance: number;
  totalPurchases: number;
  totalPaid: number;
  billCount: number;
  pendingBillCount: number;
  lastCreatedAtIso: string;
}

function normalizePhoneDigits(phone: string): string {
  return phone.replace(/[^\d]/g, '');
}

export function buildUdharCustomerDirectory(
  records: UdharRecord[],
): UdharCustomerDirectoryEntry[] {
  const map = new Map<string, UdharCustomerDirectoryEntry>();

  for (const rec of records) {
    const cleanName = rec.customerName.trim() || 'Walk-in Customer';
    const cleanPhone = rec.customerPhone.trim();
    const key = cleanName.toLowerCase();
    const existing = map.get(key);

    if (existing) {
      existing.totalPurchases += Math.max(0, rec.totalAmount);
      existing.totalPaid += Math.max(0, rec.paidAmount);
      existing.pendingBalance += Math.max(0, rec.balanceAmount);
      existing.billCount += 1;
      if (rec.balanceAmount > 0) existing.pendingBillCount += 1;
      if (!existing.phone && cleanPhone) existing.phone = cleanPhone;
      if (rec.createdAtIso > existing.lastCreatedAtIso) {
        existing.lastCreatedAtIso = rec.createdAtIso;
        if (cleanPhone) existing.phone = cleanPhone;
      }
    } else {
      map.set(key, {
        key,
        name: cleanName,
        phone: cleanPhone,
        pendingBalance: Math.max(0, rec.balanceAmount),
        totalPurchases: Math.max(0, rec.totalAmount),
        totalPaid: Math.max(0, rec.paidAmount),
        billCount: 1,
        pendingBillCount: rec.balanceAmount > 0 ? 1 : 0,
        lastCreatedAtIso: rec.createdAtIso,
      });
    }
  }

  return Array.from(map.values()).sort((a, b) => {
    if (a.pendingBalance > 0 && b.pendingBalance <= 0) return -1;
    if (a.pendingBalance <= 0 && b.pendingBalance > 0) return 1;
    if (a.pendingBalance !== b.pendingBalance) {
      return b.pendingBalance - a.pendingBalance;
    }
    return b.lastCreatedAtIso.localeCompare(a.lastCreatedAtIso);
  });
}

export function filterUdharCustomerDirectory(
  entries: UdharCustomerDirectoryEntry[],
  query: string,
): UdharCustomerDirectoryEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return entries;
  const qDigits = normalizePhoneDigits(q);
  const tokens = q.split(/\s+/).filter(Boolean);

  return entries.filter((entry) => {
    const nameLower = entry.name.toLowerCase();
    const phoneLower = entry.phone.toLowerCase();
    const phoneDigits = normalizePhoneDigits(entry.phone);

    if (qDigits.length >= 3 && phoneDigits.includes(qDigits)) return true;
    if (phoneLower.includes(q)) return true;
    return tokens.every((token) => nameLower.includes(token));
  });
}

export function matchesUdharRecordQuery(rec: UdharRecord, rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;
  const qDigits = normalizePhoneDigits(q);
  const phoneDigits = normalizePhoneDigits(rec.customerPhone || '');
  if (qDigits.length >= 3 && phoneDigits.includes(qDigits)) return true;

  const haystack = [
    rec.customerName,
    rec.customerPhone,
    rec.invoiceNumber,
    rec.udharNumber,
    rec.itemsSummary,
    rec.notes,
  ]
    .join(' ')
    .toLowerCase();

  const tokens = q.split(/\s+/).filter(Boolean);
  return tokens.every((token) => haystack.includes(token));
}

export function filterUdharRecordsSmart(
  records: UdharRecord[],
  params: { query: string; filter: 'pending' | 'paid' | 'all' },
): { items: UdharRecord[]; expandedFromFilter: boolean } {
  const { query, filter } = params;
  const sortRecords = (list: UdharRecord[]) =>
    [...list].sort((a, b) => {
      if (a.balanceAmount > 0 && b.balanceAmount <= 0) return -1;
      if (a.balanceAmount <= 0 && b.balanceAmount > 0) return 1;
      return b.createdAtIso.localeCompare(a.createdAtIso);
    });

  const queryMatches = records.filter((rec) => matchesUdharRecordQuery(rec, query));
  const statusMatches = queryMatches.filter((rec) => {
    if (filter === 'pending') return rec.balanceAmount > 0;
    if (filter === 'paid') return rec.balanceAmount <= 0;
    return true;
  });

  if (query.trim().length > 0 && filter !== 'all' && statusMatches.length === 0 && queryMatches.length > 0) {
    return { items: sortRecords(queryMatches), expandedFromFilter: true };
  }

  return { items: sortRecords(statusMatches), expandedFromFilter: false };
}

export function formatWhatsAppPhone(rawPhone: string): string {
  const digits = rawPhone.replace(/[^\d]/g, '');
  if (!digits) return '';
  if (digits.startsWith('0092')) return digits.slice(2);
  if (digits.startsWith('03') && digits.length >= 10) return `92${digits.slice(1)}`;
  if (digits.startsWith('3') && digits.length === 10) return `92${digits}`;
  return digits;
}

export interface AllocatedUdharUpdate {
  before: UdharRecord;
  after: UdharRecord;
  appliedAmount: number;
}

export interface CustomerPaymentAllocationResult {
  updatedRecords: AllocatedUdharUpdate[];
  totalApplied: number;
  remainingOutstanding: number;
}

export function allocateCustomerUdharPayment(
  records: UdharRecord[],
  params: {
    customerName: string;
    customerPhone?: string;
    amountReceived: number;
    method: 'Cash' | 'Card' | 'Digital';
    note?: string;
    nowIso?: string;
  },
): CustomerPaymentAllocationResult {
  const targetName = params.customerName.trim().toLowerCase();
  const targetPhone = (params.customerPhone || '').trim();
  const nowIso = params.nowIso || new Date().toISOString();
  let remainingToApply = Math.max(0, Math.round(params.amountReceived || 0));

  const matchingPending = records
    .filter((rec) => {
      if (rec.balanceAmount <= 0) return false;
      const recName = rec.customerName.trim().toLowerCase();
      if (recName !== targetName) return false;
      if (targetPhone && rec.customerPhone.trim()) {
        return normalizePhoneDigits(rec.customerPhone) === normalizePhoneDigits(targetPhone);
      }
      return true;
    })
    .sort((a, b) => a.createdAtIso.localeCompare(b.createdAtIso));

  const dateTag = new Date(nowIso).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
  });

  const updatedRecords: AllocatedUdharUpdate[] = [];
  let totalApplied = 0;

  for (const rec of matchingPending) {
    if (remainingToApply <= 0) break;
    const apply = Math.min(rec.balanceAmount, remainingToApply);
    if (apply <= 0) continue;

    remainingToApply -= apply;
    totalApplied += apply;

    const nextPaid = Math.min(rec.totalAmount, rec.paidAmount + apply);
    const nextBalance = Math.max(0, rec.totalAmount - nextPaid);
    const nextStatus: UdharRecord['status'] =
      nextBalance === 0 ? 'paid' : nextPaid > 0 ? 'partial' : 'pending';

    const customNote = (params.note || '').trim();
    const auditEntry = `[${dateTag}: +Rs.${apply.toLocaleString()} ${params.method}${
      customNote ? ` (${customNote})` : ''
    }, Rem Rs.${nextBalance.toLocaleString()}]`;
    const combinedNotes = rec.notes.trim()
      ? `${rec.notes.trim()} · ${auditEntry}`.slice(-240)
      : auditEntry.slice(0, 240);

    updatedRecords.push({
      before: rec,
      appliedAmount: apply,
      after: {
        ...rec,
        paidAmount: nextPaid,
        balanceAmount: nextBalance,
        status: nextStatus,
        lastRecoveryMethod: params.method,
        notes: combinedNotes,
        updatedAtIso: nowIso,
      },
    });
  }

  const updatedMap = new Map(updatedRecords.map((u) => [u.after.id, u.after]));
  const remainingOutstanding = records.reduce((sum, rec) => {
    const recName = rec.customerName.trim().toLowerCase();
    if (recName !== targetName) return sum;
    if (targetPhone && rec.customerPhone.trim()) {
      if (normalizePhoneDigits(rec.customerPhone) !== normalizePhoneDigits(targetPhone)) return sum;
    }
    const latest = updatedMap.get(rec.id) ?? rec;
    return sum + Math.max(0, latest.balanceAmount);
  }, 0);

  return {
    updatedRecords,
    totalApplied,
    remainingOutstanding,
  };
}
