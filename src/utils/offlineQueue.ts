import type {
  ExpenseRecord,
  Product,
  ReminderItem,
  ReturnRecord,
  SaleRecord,
  StoreConfig,
  TeamMember,
  UdharRecord,
} from '../types';

export type OfflineMutation =
  | {
      id: string;
      kind: 'product_create';
      createdAtIso: string;
      product: Product;
    }
  | {
      id: string;
      kind: 'sale_complete';
      createdAtIso: string;
      sale: SaleRecord;
      productUpdates: Array<{
        id: string;
        boxesOnHand: number;
        totalUnitsOnHand: number;
        status: Product['status'];
      }>;
      udhar?: UdharRecord;
    }
  | {
      id: string;
      kind: 'return_complete';
      createdAtIso: string;
      ret: ReturnRecord;
      productUpdates: Array<{
        id: string;
        boxesOnHand: number;
        totalUnitsOnHand: number;
        status: Product['status'];
      }>;
    }
  | {
      id: string;
      kind: 'udhar_create';
      createdAtIso: string;
      udhar: UdharRecord;
    }
  | {
      id: string;
      kind: 'product_update';
      createdAtIso: string;
      storeId: string;
      productId: string;
      updates: Partial<Omit<Product, 'id' | 'ownerId' | 'storeId'>>;
    }
  | {
      id: string;
      kind: 'product_delete';
      createdAtIso: string;
      storeId: string;
      productId: string;
    }
  | {
      id: string;
      kind: 'udhar_payment';
      createdAtIso: string;
      storeId: string;
      udharId: string;
      updates: Pick<
        UdharRecord,
        'paidAmount' | 'balanceAmount' | 'status' | 'lastRecoveryMethod' | 'notes'
      >;
    }
  | {
      id: string;
      kind: 'expense_create';
      createdAtIso: string;
      expense: ExpenseRecord;
    }
  | {
      id: string;
      kind: 'reminder_create';
      createdAtIso: string;
      reminder: ReminderItem;
    }
  | {
      id: string;
      kind: 'reminder_toggle';
      createdAtIso: string;
      storeId: string;
      reminderId: string;
      resolved: boolean;
    }
  | {
      id: string;
      kind: 'sale_update';
      createdAtIso: string;
      storeId: string;
      saleId: string;
      updates: Partial<
        Pick<
          SaleRecord,
          | 'paymentMethod'
          | 'discountPct'
          | 'discountAmount'
          | 'subtotal'
          | 'netTotal'
          | 'itemsSummary'
          | 'customerName'
          | 'customerPhone'
          | 'amountPaid'
          | 'changeReturned'
          | 'balanceDue'
          | 'editedAtIso'
          | 'editedBy'
          | 'editReason'
        >
      >;
      udharUpdate?: {
        udharId: string;
        updates: Pick<
          UdharRecord,
          | 'customerName'
          | 'customerPhone'
          | 'itemsSummary'
          | 'totalAmount'
          | 'paidAmount'
          | 'balanceAmount'
          | 'status'
          | 'notes'
        >;
      };
    };

export interface OfflineWorkspaceSnapshot {
  products: Product[];
  sales: SaleRecord[];
  returns: ReturnRecord[];
  udharRecords: UdharRecord[];
  expenses?: ExpenseRecord[];
  teamMembers?: TeamMember[];
  reminders?: ReminderItem[];
  updatedAtIso: string;
}

function getCacheKey(storeId: string): string {
  return `smartbiz_offline_cache_${storeId}`;
}

function getOutboxKey(storeId: string): string {
  return `smartbiz_offline_outbox_${storeId}`;
}

function getSyncedIdsKey(storeId: string): string {
  return `smartbiz_synced_txns_${storeId}`;
}

function getStoresListKey(uid: string): string {
  return `smartbiz_stores_registry_${uid}`;
}

export function saveStoresRegistry(uid: string, stores: StoreConfig[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(getStoresListKey(uid), JSON.stringify(stores));
  } catch {
    // Ignore storage quota issues safely
  }
}

export function loadStoresRegistry(uid: string): StoreConfig[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(getStoresListKey(uid));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as StoreConfig[]) : [];
  } catch {
    return [];
  }
}

export function saveOfflineSnapshot(storeId: string, snapshot: OfflineWorkspaceSnapshot): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(getCacheKey(storeId), JSON.stringify(snapshot));
  } catch {
    // Ignore storage quota issues safely
  }
}

export function loadOfflineSnapshot(storeId: string): OfflineWorkspaceSnapshot | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(getCacheKey(storeId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as OfflineWorkspaceSnapshot;
    if (!parsed || !Array.isArray(parsed.products)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function readOfflineOutbox(storeId: string): OfflineMutation[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(getOutboxKey(storeId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfflineMutation[]) : [];
  } catch {
    return [];
  }
}

function writeOfflineOutbox(storeId: string, list: OfflineMutation[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(getOutboxKey(storeId), JSON.stringify(list));
  } catch {
    // Ignore storage quota issues safely
  }
}

export function readSyncedTxnIds(storeId: string): Set<string> {
  try {
    if (typeof localStorage === 'undefined') return new Set();
    const raw = localStorage.getItem(getSyncedIdsKey(storeId));
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

function markTxnSynced(storeId: string, txnId: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const set = readSyncedTxnIds(storeId);
    set.add(txnId);
    const trimmed = Array.from(set).slice(-300);
    localStorage.setItem(getSyncedIdsKey(storeId), JSON.stringify(trimmed));
  } catch {
    // Ignore storage errors
  }
}

/**
 * Enqueues an offline mutation idempotently using its unique client ID.
 * Prevents duplicate invoices, duplicate payments, or double stock updates.
 */
export function enqueueOfflineMutation(storeId: string, mutation: OfflineMutation): OfflineMutation[] {
  const existing = readOfflineOutbox(storeId);
  const synced = readSyncedTxnIds(storeId);
  if (synced.has(mutation.id) || existing.some((m) => m.id === mutation.id)) {
    return existing;
  }
  const next = [...existing, mutation];
  writeOfflineOutbox(storeId, next);
  return next;
}

export async function flushOfflineOutbox(
  storeId: string,
  executor: (mutation: OfflineMutation) => Promise<void>,
): Promise<{ syncedCount: number; remaining: OfflineMutation[] }> {
  const current = readOfflineOutbox(storeId);
  if (current.length === 0) {
    return { syncedCount: 0, remaining: [] };
  }

  const syncedSet = readSyncedTxnIds(storeId);
  const remaining: OfflineMutation[] = [];
  let syncedCount = 0;

  for (let i = 0; i < current.length; i += 1) {
    const item = current[i];
    if (syncedSet.has(item.id)) {
      continue;
    }
    try {
      await executor(item);
      markTxnSynced(storeId, item.id);
      syncedCount += 1;
    } catch {
      // Stop on network failure and preserve remaining order atomically
      remaining.push(...current.slice(i));
      break;
    }
  }

  writeOfflineOutbox(storeId, remaining);
  return { syncedCount, remaining };
}
