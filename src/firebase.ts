import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  type Firestore,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  initializeFirestore,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import type {
  ExpenseRecord,
  Product,
  PurchaseInvoiceDraft,
  ReminderItem,
  ReturnRecord,
  SaleRecord,
  StoreConfig,
  TeamMember,
  UdharRecord,
  UserRole,
} from './types';
import {
  createInitialStore,
  createInitialTeam,
  DEFAULT_STORE_ID,
} from './data/seedData';

const app = initializeApp(firebaseConfig);

function createFirestoreInstance(): Firestore {
  try {
    return initializeFirestore(
      app,
      { experimentalForceLongPolling: true },
      firebaseConfig.firestoreDatabaseId,
    );
  } catch {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
}

export const db = createFirestoreInstance();
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return false;
  }

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await getDocFromServer(doc(db, 'test', 'connection'));
      return true;
    } catch (error) {
      const isOfflineErr =
        error instanceof Error && error.message.includes('the client is offline');
      if (!isOfflineErr) {
        return true;
      }
      if (attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        continue;
      }
      console.warn('Firestore backend unreachable — operating in offline mode until reconnected.');
      return false;
    }
  }
  return false;
}

export function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 120);
  return cleaned || `id-${Date.now()}`;
}

export interface LoadedWorkspace {
  store: StoreConfig;
  storesList: StoreConfig[];
  products: Product[];
  sales: SaleRecord[];
  returns: ReturnRecord[];
  expenses: ExpenseRecord[];
  teamMembers: TeamMember[];
  reminders: ReminderItem[];
  udharRecords: UdharRecord[];
}

export async function listOwnerStores(uid: string): Promise<StoreConfig[]> {
  try {
    const q = query(collection(db, 'stores'), where('ownerId', '==', uid), limit(25));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ownerId: String(data.ownerId),
        name: String(data.name),
        category: data.category as StoreConfig['category'],
        activeBranch: String(data.activeBranch || 'Main Branch'),
        branches: Array.isArray(data.branches)
          ? data.branches.map(String)
          : ['Main Branch', 'Gulberg Branch'],
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'stores');
  }
}

async function loadStoreCollections(
  uid: string,
  storeConfig: StoreConfig,
  storesList: StoreConfig[],
): Promise<LoadedWorkspace> {
  const storeId = storeConfig.id;

  let products: Product[] = [];
  const productsPath = `stores/${storeId}/products`;
  try {
    const q = query(collection(db, productsPath), where('ownerId', '==', uid), limit(5000));
    const snap = await getDocs(q);
      products = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ownerId: String(data.ownerId),
          storeId: String(data.storeId),
          brandName: String(data.brandName),
          genericName: String(data.genericName),
          dosageForm: String(data.dosageForm),
          ...(typeof data.department === 'string' && data.department.trim()
            ? { department: String(data.department) }
            : {}),
          manufacturer: String(data.manufacturer),
          ean13: String(data.ean13),
          batchNumber: String(data.batchNumber),
          expiryDate: String(data.expiryDate),
          status: data.status as Product['status'],
          boxesOnHand: Number(data.boxesOnHand),
          stripsPerBox: Number(data.stripsPerBox),
          tabsPerStrip: Number(data.tabsPerStrip),
          totalUnitsOnHand: Number(data.totalUnitsOnHand),
          unitLabel: String(data.unitLabel),
          singleUnitName: String(data.singleUnitName),
          buyPrice: Number(data.buyPrice),
          retailPrice: Number(data.retailPrice),
        };
      });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, productsPath);
  }

  let sales: SaleRecord[] = [];
  const salesPath = `stores/${storeId}/sales`;
  try {
    const q = query(collection(db, salesPath), where('ownerId', '==', uid), limit(200));
    const snap = await getDocs(q);
    sales = snap.docs.map((d) => {
      const data = d.data();
      const ts = data.createdAt && typeof data.createdAt.toDate === 'function'
        ? data.createdAt.toDate().toISOString()
        : new Date().toISOString();
      return {
        id: d.id,
        ownerId: String(data.ownerId),
        storeId: String(data.storeId),
        invoiceNumber: String(data.invoiceNumber),
        branch: String(data.branch),
        cashierName: String(data.cashierName),
        paymentMethod: data.paymentMethod as SaleRecord['paymentMethod'],
        discountPct: Number(data.discountPct),
        discountAmount: Number(data.discountAmount),
        subtotal: Number(data.subtotal),
        netTotal: Number(data.netTotal),
        costTotal: Number(data.costTotal ?? 0),
        itemCount: Number(data.itemCount),
        itemsSummary: String(data.itemsSummary),
        ...(typeof data.customerName === 'string' ? { customerName: String(data.customerName) } : {}),
        ...(typeof data.customerPhone === 'string' ? { customerPhone: String(data.customerPhone) } : {}),
        ...(typeof data.amountPaid === 'number' ? { amountPaid: Number(data.amountPaid) } : {}),
        ...(typeof data.changeReturned === 'number' ? { changeReturned: Number(data.changeReturned) } : {}),
        ...(typeof data.balanceDue === 'number' ? { balanceDue: Number(data.balanceDue) } : {}),
        ...(typeof data.clientTxnId === 'string' ? { clientTxnId: String(data.clientTxnId) } : {}),
        ...(typeof data.editedAtIso === 'string' ? { editedAtIso: String(data.editedAtIso) } : {}),
        ...(typeof data.editedBy === 'string' ? { editedBy: String(data.editedBy) } : {}),
        ...(typeof data.editReason === 'string' ? { editReason: String(data.editReason) } : {}),
        createdAtIso: ts,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, salesPath);
  }

  let expenses: ExpenseRecord[] = [];
  const expensesPath = `stores/${storeId}/expenses`;
  try {
    const q = query(collection(db, expensesPath), where('ownerId', '==', uid), limit(200));
    const snap = await getDocs(q);
    expenses = snap.docs.map((d) => {
      const data = d.data();
      const ts = data.createdAt && typeof data.createdAt.toDate === 'function'
        ? data.createdAt.toDate().toISOString()
        : new Date().toISOString();
      return {
        id: d.id,
        ownerId: String(data.ownerId),
        storeId: String(data.storeId),
        title: String(data.title),
        amount: Number(data.amount),
        branch: String(data.branch),
        createdAtIso: ts,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, expensesPath);
  }

  let returns: ReturnRecord[] = [];
  const returnsPath = `stores/${storeId}/returns`;
  try {
    const q = query(collection(db, returnsPath), where('ownerId', '==', uid), limit(200));
    const snap = await getDocs(q);
    returns = snap.docs.map((d) => {
      const data = d.data();
      const ts = data.createdAt && typeof data.createdAt.toDate === 'function'
        ? data.createdAt.toDate().toISOString()
        : new Date().toISOString();
      return {
        id: d.id,
        ownerId: String(data.ownerId),
        storeId: String(data.storeId),
        returnNumber: String(data.returnNumber),
        branch: String(data.branch),
        cashierName: String(data.cashierName),
        refundMethod: data.refundMethod as ReturnRecord['refundMethod'],
        reason: String(data.reason),
        refundTotal: Number(data.refundTotal),
        costTotal: Number(data.costTotal ?? 0),
        itemCount: Number(data.itemCount),
        restocked: Boolean(data.restocked),
        itemsSummary: String(data.itemsSummary),
        createdAtIso: ts,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, returnsPath);
  }

  let teamMembers: TeamMember[] = [];
  const teamPath = `stores/${storeId}/teamMembers`;
  try {
    const q = query(collection(db, teamPath), where('ownerId', '==', uid), limit(50));
    const snap = await getDocs(q);
    teamMembers = snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ownerId: String(data.ownerId),
        storeId: String(data.storeId),
        name: String(data.name),
        role: data.role as TeamMember['role'],
        branchAndScope: String(data.branchAndScope),
        maxDiscountPct: Number(data.maxDiscountPct),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, teamPath);
  }

  let reminders: ReminderItem[] = [];
  const remindersPath = `stores/${storeId}/reminders`;
  try {
    const q = query(collection(db, remindersPath), where('ownerId', '==', uid), limit(50));
    const snap = await getDocs(q);
    reminders = snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ownerId: String(data.ownerId),
        storeId: String(data.storeId),
        title: String(data.title),
        description: String(data.description),
        badgeLabel: String(data.badgeLabel),
        severity: data.severity as ReminderItem['severity'],
        resolved: Boolean(data.resolved),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, remindersPath);
  }

  let udharRecords: UdharRecord[] = [];
  const udharPath = `stores/${storeId}/udharRecords`;
  try {
    const q = query(collection(db, udharPath), where('ownerId', '==', uid), limit(1000));
    const snap = await getDocs(q);
    udharRecords = snap.docs
      .map((d) => {
        const data = d.data();
        const createdTs =
          data.createdAt && typeof data.createdAt.toDate === 'function'
            ? data.createdAt.toDate().toISOString()
            : new Date().toISOString();
        const updatedTs =
          data.updatedAt && typeof data.updatedAt.toDate === 'function'
            ? data.updatedAt.toDate().toISOString()
            : createdTs;
        return {
          id: d.id,
          ownerId: String(data.ownerId),
          storeId: String(data.storeId),
          udharNumber: String(data.udharNumber),
          invoiceNumber: String(data.invoiceNumber),
          branch: String(data.branch),
          cashierName: String(data.cashierName),
          customerName: String(data.customerName),
          customerPhone: String(data.customerPhone ?? ''),
          itemsSummary: String(data.itemsSummary),
          totalAmount: Number(data.totalAmount ?? 0),
          paidAmount: Number(data.paidAmount ?? 0),
          balanceAmount: Number(data.balanceAmount ?? 0),
          status: (data.status as UdharRecord['status']) || 'pending',
          lastRecoveryMethod: (data.lastRecoveryMethod as UdharRecord['lastRecoveryMethod']) || 'None',
          notes: String(data.notes ?? ''),
          createdAtIso: createdTs,
          updatedAtIso: updatedTs,
        };
      })
      .sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, udharPath);
  }

  return { store: storeConfig, storesList, products, sales, returns, expenses, teamMembers, reminders, udharRecords };
}

export async function loadOrBootstrapWorkspace(params: {
  uid: string;
  email: string;
  displayName: string;
  storeName: string;
  category: StoreConfig['category'];
  branch: string;
  role: UserRole;
  isRegister: boolean;
}): Promise<LoadedWorkspace> {
  const { uid, email, displayName, storeName, category, branch, role, isRegister } = params;
  const fallbackStoreId = sanitizeId(`${DEFAULT_STORE_ID}-${uid.slice(0, 8)}`);
  let targetStoreId = fallbackStoreId;

  const userRef = doc(db, 'users', uid);
  const [userSnap, existingStores] = await Promise.all([
    getDoc(userRef),
    listOwnerStores(uid),
  ]);

  const userDefaultId =
    userSnap.exists() && typeof userSnap.data().defaultStoreId === 'string'
      ? userSnap.data().defaultStoreId
      : '';

  if (existingStores.length > 0 && !isRegister) {
    const matched = existingStores.find((s) => s.id === userDefaultId);
    targetStoreId = matched ? matched.id : existingStores[0].id;
  } else if (existingStores.length > 0 && isRegister) {
    const sameStore = existingStores.find(
      (s) =>
        s.name.trim().toLowerCase() === storeName.trim().toLowerCase() &&
        s.category === category,
    );
    targetStoreId = sameStore
      ? sameStore.id
      : sanitizeId(`biz-${category.toLowerCase()}-${Date.now().toString(36)}-${uid.slice(0, 6)}`);
  }

  const storePath = `stores/${targetStoreId}`;
  const resolvedName = (storeName.trim() || 'My Business').slice(0, 100);
  const resolvedBranch = (branch.trim() || 'Main Branch').slice(0, 80);
  const resolvedDisplayName = (displayName || email.split('@')[0] || 'Store Owner').slice(0, 100);

  try {
    const storeRef = doc(db, 'stores', targetStoreId);
    const storeSnap = await getDoc(storeRef);

    const storeData = createInitialStore(uid, resolvedName, category, resolvedBranch);
    storeData.id = targetStoreId;

    const batch = writeBatch(db);

    if (!userSnap.exists()) {
      batch.set(userRef, {
        uid,
        email: email.slice(0, 160),
        displayName: resolvedDisplayName,
        defaultStoreId: targetStoreId,
        role,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.update(userRef, {
        displayName: resolvedDisplayName,
        defaultStoreId: targetStoreId,
        role,
        updatedAt: serverTimestamp(),
      });
    }

    if (!storeSnap.exists()) {
      batch.set(storeRef, {
        ownerId: uid,
        name: storeData.name,
        category: storeData.category,
        activeBranch: storeData.activeBranch,
        branches: storeData.branches,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const initialTeam = createInitialTeam(uid, targetStoreId, resolvedDisplayName, role, resolvedBranch);
      for (const m of initialTeam) {
        batch.set(doc(db, 'stores', targetStoreId, 'teamMembers', m.id), {
          ownerId: uid,
          storeId: targetStoreId,
          name: m.name,
          role: m.role,
          branchAndScope: m.branchAndScope,
          maxDiscountPct: m.maxDiscountPct,
          createdAt: serverTimestamp(),
        });
      }
    } else if (isRegister) {
      batch.update(storeRef, {
        name: storeData.name,
        category: storeData.category,
        activeBranch: storeData.activeBranch,
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, storePath);
  }

  let storeConfig = createInitialStore(uid, resolvedName, category, resolvedBranch);
  storeConfig.id = targetStoreId;

  try {
    const snap = await getDoc(doc(db, 'stores', targetStoreId));
    if (snap.exists()) {
      const d = snap.data();
      storeConfig = {
        id: targetStoreId,
        ownerId: String(d.ownerId),
        name: String(d.name),
        category: d.category as StoreConfig['category'],
        activeBranch: String(d.activeBranch),
        branches: Array.isArray(d.branches) ? d.branches.map(String) : ['Main Branch', 'Gulberg Branch'],
      };
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, storePath);
  }

  const storesList = await listOwnerStores(uid);
  const ensuredList = storesList.some((s) => s.id === storeConfig.id)
    ? storesList
    : [storeConfig, ...storesList];

  return loadStoreCollections(uid, storeConfig, ensuredList);
}

export async function loadWorkspaceByStoreId(
  uid: string,
  storeId: string,
): Promise<LoadedWorkspace> {
  const storePath = `stores/${storeId}`;
  let storeConfig: StoreConfig | null = null;
  try {
    const snap = await getDoc(doc(db, 'stores', storeId));
    if (!snap.exists()) {
      throw new Error('Business store not found');
    }
    const d = snap.data();
    storeConfig = {
      id: snap.id,
      ownerId: String(d.ownerId),
      name: String(d.name),
      category: d.category as StoreConfig['category'],
      activeBranch: String(d.activeBranch || 'Main Branch'),
      branches: Array.isArray(d.branches) ? d.branches.map(String) : ['Main Branch', 'Gulberg Branch'],
    };
    await updateDoc(doc(db, 'users', uid), {
      defaultStoreId: storeId,
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, storePath);
  }

  const storesList = await listOwnerStores(uid);
  return loadStoreCollections(uid, storeConfig, storesList);
}

export async function createAdditionalStore(params: {
  uid: string;
  displayName: string;
  name: string;
  category: StoreConfig['category'];
  branch: string;
  role: UserRole;
}): Promise<LoadedWorkspace> {
  const { uid, displayName, name, category, branch, role } = params;
  const resolvedName = (name.trim() || `My ${category}`).slice(0, 100);
  const resolvedBranch = (branch.trim() || 'Main Branch').slice(0, 80);
  const resolvedDisplayName = (displayName || 'Store Owner').slice(0, 100);
  const newStoreId = sanitizeId(
    `biz-${category.toLowerCase()}-${Date.now().toString(36)}-${uid.slice(0, 6)}`,
  );
  const storePath = `stores/${newStoreId}`;

  const storeData = createInitialStore(uid, resolvedName, category, resolvedBranch);
  storeData.id = newStoreId;

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'stores', newStoreId), {
      ownerId: uid,
      name: storeData.name,
      category: storeData.category,
      activeBranch: storeData.activeBranch,
      branches: storeData.branches,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const initialTeam = createInitialTeam(uid, newStoreId, resolvedDisplayName, role, resolvedBranch);
    for (const m of initialTeam) {
      batch.set(doc(db, 'stores', newStoreId, 'teamMembers', m.id), {
        ownerId: uid,
        storeId: newStoreId,
        name: m.name,
        role: m.role,
        branchAndScope: m.branchAndScope,
        maxDiscountPct: m.maxDiscountPct,
        createdAt: serverTimestamp(),
      });
    }

    batch.update(doc(db, 'users', uid), {
      defaultStoreId: newStoreId,
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, storePath);
  }

  const storesList = await listOwnerStores(uid);
  const ensuredList = storesList.some((s) => s.id === storeData.id)
    ? storesList
    : [...storesList, storeData];

  return loadStoreCollections(uid, storeData, ensuredList);
}

export async function persistProductCreate(product: Product): Promise<void> {
  const path = `stores/${product.storeId}/products/${product.id}`;
  const rawExpiry = product.expiryDate.trim();
  const safeExpiry = (rawExpiry.length >= 3 ? rawExpiry : 'N/A').slice(0, 20);
  try {
    await setDoc(doc(db, path), {
      ownerId: product.ownerId,
      storeId: product.storeId,
      brandName: (product.brandName.trim() || 'Item').slice(0, 120),
      genericName: (product.genericName.trim() || 'General').slice(0, 120),
      dosageForm: (product.dosageForm.trim() || 'Unit').slice(0, 60),
      ...(product.department && product.department.trim()
        ? { department: product.department.trim().slice(0, 40) }
        : {}),
      manufacturer: (product.manufacturer.trim() || 'Supplier').slice(0, 80),
      ean13: (product.ean13.trim() || '8964001000000').slice(0, 32),
      batchNumber: (product.batchNumber.trim() || 'BT-100').slice(0, 40),
      expiryDate: safeExpiry,
      status: product.status,
      boxesOnHand: Math.max(0, Math.round(product.boxesOnHand)),
      stripsPerBox: Math.max(1, Math.round(product.stripsPerBox)),
      tabsPerStrip: Math.max(1, Math.round(product.tabsPerStrip)),
      totalUnitsOnHand: Math.max(0, Math.round(product.totalUnitsOnHand)),
      unitLabel: (product.unitLabel.trim() || 'Units').slice(0, 20),
      singleUnitName: (product.singleUnitName.trim() || 'Unit').slice(0, 20),
      buyPrice: Math.max(0, Number(product.buyPrice) || 0),
      retailPrice: Math.max(0, Number(product.retailPrice) || 0),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function persistProductUpdate(
  storeId: string,
  productId: string,
  updates: Partial<Omit<Product, 'id' | 'ownerId' | 'storeId'>>,
): Promise<void> {
  const path = `stores/${storeId}/products/${productId}`;
  const cleanUpdates: Record<string, unknown> = {};
  if (updates.brandName !== undefined) {
    cleanUpdates.brandName = (updates.brandName.trim() || 'Medicine').slice(0, 120);
  }
  if (updates.genericName !== undefined) {
    cleanUpdates.genericName = (updates.genericName.trim() || 'Generic').slice(0, 120);
  }
  if (updates.dosageForm !== undefined) {
    cleanUpdates.dosageForm = (updates.dosageForm.trim() || 'Tablet').slice(0, 60);
  }
  if (updates.department !== undefined && updates.department.trim()) {
    cleanUpdates.department = updates.department.trim().slice(0, 40);
  }
  if (updates.manufacturer !== undefined) {
    cleanUpdates.manufacturer = (updates.manufacturer.trim() || 'Pharma').slice(0, 80);
  }
  if (updates.ean13 !== undefined) {
    cleanUpdates.ean13 = (updates.ean13.trim() || '8964001000000').slice(0, 32);
  }
  if (updates.batchNumber !== undefined) {
    cleanUpdates.batchNumber = (updates.batchNumber.trim() || 'BT-100').slice(0, 40);
  }
  if (updates.expiryDate !== undefined) {
    const trimmedExp = updates.expiryDate.trim();
    cleanUpdates.expiryDate = (trimmedExp.length >= 3 ? trimmedExp : 'N/A').slice(0, 20);
  }
  if (updates.status !== undefined) {
    cleanUpdates.status = updates.status;
  }
  if (updates.boxesOnHand !== undefined) {
    cleanUpdates.boxesOnHand = Math.max(0, Math.round(updates.boxesOnHand));
  }
  if (updates.stripsPerBox !== undefined) {
    cleanUpdates.stripsPerBox = Math.max(1, Math.round(updates.stripsPerBox));
  }
  if (updates.tabsPerStrip !== undefined) {
    cleanUpdates.tabsPerStrip = Math.max(1, Math.round(updates.tabsPerStrip));
  }
  if (updates.totalUnitsOnHand !== undefined) {
    cleanUpdates.totalUnitsOnHand = Math.max(0, Math.round(updates.totalUnitsOnHand));
  }
  if (updates.unitLabel !== undefined) {
    cleanUpdates.unitLabel = (updates.unitLabel.trim() || 'Tabs').slice(0, 20);
  }
  if (updates.singleUnitName !== undefined) {
    cleanUpdates.singleUnitName = (updates.singleUnitName.trim() || 'Tab').slice(0, 20);
  }
  if (updates.buyPrice !== undefined) {
    cleanUpdates.buyPrice = Math.max(0, updates.buyPrice);
  }
  if (updates.retailPrice !== undefined) {
    cleanUpdates.retailPrice = Math.max(0, updates.retailPrice);
  }

  try {
    await updateDoc(doc(db, path), {
      ...cleanUpdates,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function persistProductDelete(
  storeId: string,
  productId: string,
): Promise<void> {
  const path = `stores/${storeId}/products/${productId}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export interface BulkMigrationUpdateOp {
  storeId: string;
  productId: string;
  updates: Partial<Omit<Product, 'id' | 'ownerId' | 'storeId'>>;
}

export async function persistBulkMigration(params: {
  productsToCreate: Product[];
  productsToUpdate: BulkMigrationUpdateOp[];
  udharToCreate?: UdharRecord[];
  onProgress?: (completed: number, total: number) => void;
}): Promise<void> {
  const {
    productsToCreate,
    productsToUpdate,
    udharToCreate = [],
    onProgress,
  } = params;

  type QueuedWrite =
    | { kind: 'product_create'; item: Product }
    | { kind: 'product_update'; item: BulkMigrationUpdateOp }
    | { kind: 'udhar_create'; item: UdharRecord };

  const ops: QueuedWrite[] = [
    ...productsToCreate.map((item) => ({ kind: 'product_create' as const, item })),
    ...productsToUpdate.map((item) => ({ kind: 'product_update' as const, item })),
    ...udharToCreate.map((item) => ({ kind: 'udhar_create' as const, item })),
  ];

  const total = ops.length;
  if (total === 0) return;

  const CHUNK_SIZE = 350;
  let completed = 0;

  for (let start = 0; start < ops.length; start += CHUNK_SIZE) {
    const chunk = ops.slice(start, start + CHUNK_SIZE);
    const batch = writeBatch(db);
    const firstPath =
      chunk[0].kind === 'product_create'
        ? `stores/${chunk[0].item.storeId}/products/${chunk[0].item.id}`
        : chunk[0].kind === 'product_update'
          ? `stores/${chunk[0].item.storeId}/products/${chunk[0].item.productId}`
          : `stores/${chunk[0].item.storeId}/udharRecords/${chunk[0].item.id}`;

    for (const op of chunk) {
      if (op.kind === 'product_create') {
        const product = op.item;
        const rawExpiry = product.expiryDate.trim();
        const safeExpiry = (rawExpiry.length >= 3 ? rawExpiry : 'N/A').slice(0, 20);
        batch.set(doc(db, `stores/${product.storeId}/products/${product.id}`), {
          ownerId: product.ownerId,
          storeId: product.storeId,
          brandName: (product.brandName.trim() || 'Item').slice(0, 120),
          genericName: (product.genericName.trim() || 'General').slice(0, 120),
          dosageForm: (product.dosageForm.trim() || 'Unit').slice(0, 60),
          ...(product.department && product.department.trim()
            ? { department: product.department.trim().slice(0, 40) }
            : {}),
          manufacturer: (product.manufacturer.trim() || 'Supplier').slice(0, 80),
          ean13: (product.ean13.trim() || '8964001000000').slice(0, 32),
          batchNumber: (product.batchNumber.trim() || 'EXCEL-01').slice(0, 40),
          expiryDate: safeExpiry,
          status: product.status,
          boxesOnHand: Math.max(0, Math.round(product.boxesOnHand)),
          stripsPerBox: Math.max(1, Math.round(product.stripsPerBox)),
          tabsPerStrip: Math.max(1, Math.round(product.tabsPerStrip)),
          totalUnitsOnHand: Math.max(0, Math.round(product.totalUnitsOnHand)),
          unitLabel: (product.unitLabel.trim() || 'Units').slice(0, 20),
          singleUnitName: (product.singleUnitName.trim() || 'Unit').slice(0, 20),
          buyPrice: Math.max(0, Number(product.buyPrice) || 0),
          retailPrice: Math.max(0, Number(product.retailPrice) || 0),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else if (op.kind === 'product_update') {
        const { storeId, productId, updates } = op.item;
        const cleanUpdates: Record<string, unknown> = {
          updatedAt: serverTimestamp(),
        };
        if (updates.brandName !== undefined) {
          cleanUpdates.brandName = (updates.brandName.trim() || 'Medicine').slice(0, 120);
        }
        if (updates.genericName !== undefined) {
          cleanUpdates.genericName = (updates.genericName.trim() || 'Generic').slice(0, 120);
        }
        if (updates.dosageForm !== undefined) {
          cleanUpdates.dosageForm = (updates.dosageForm.trim() || 'Tablet').slice(0, 60);
        }
        if (updates.department !== undefined && updates.department.trim()) {
          cleanUpdates.department = updates.department.trim().slice(0, 40);
        }
        if (updates.manufacturer !== undefined) {
          cleanUpdates.manufacturer = (updates.manufacturer.trim() || 'Pharma').slice(0, 80);
        }
        if (updates.ean13 !== undefined) {
          cleanUpdates.ean13 = (updates.ean13.trim() || '8964001000000').slice(0, 32);
        }
        if (updates.batchNumber !== undefined) {
          cleanUpdates.batchNumber = (updates.batchNumber.trim() || 'EXCEL-01').slice(0, 40);
        }
        if (updates.expiryDate !== undefined) {
          const trimmedExp = updates.expiryDate.trim();
          cleanUpdates.expiryDate = (trimmedExp.length >= 3 ? trimmedExp : 'N/A').slice(0, 20);
        }
        if (updates.status !== undefined) cleanUpdates.status = updates.status;
        if (updates.boxesOnHand !== undefined) {
          cleanUpdates.boxesOnHand = Math.max(0, Math.round(updates.boxesOnHand));
        }
        if (updates.stripsPerBox !== undefined) {
          cleanUpdates.stripsPerBox = Math.max(1, Math.round(updates.stripsPerBox));
        }
        if (updates.tabsPerStrip !== undefined) {
          cleanUpdates.tabsPerStrip = Math.max(1, Math.round(updates.tabsPerStrip));
        }
        if (updates.totalUnitsOnHand !== undefined) {
          cleanUpdates.totalUnitsOnHand = Math.max(0, Math.round(updates.totalUnitsOnHand));
        }
        if (updates.buyPrice !== undefined) {
          cleanUpdates.buyPrice = Math.max(0, Number(updates.buyPrice) || 0);
        }
        if (updates.retailPrice !== undefined) {
          cleanUpdates.retailPrice = Math.max(0, Number(updates.retailPrice) || 0);
        }
        batch.update(doc(db, `stores/${storeId}/products/${productId}`), cleanUpdates);
      } else {
        const udhar = op.item;
        const safeTotal = Math.max(0, Math.round(udhar.totalAmount));
        const safePaid = Math.min(safeTotal, Math.max(0, Math.round(udhar.paidAmount)));
        const safeBal = Math.max(0, safeTotal - safePaid);
        batch.set(doc(db, `stores/${udhar.storeId}/udharRecords/${udhar.id}`), {
          ownerId: udhar.ownerId,
          storeId: udhar.storeId,
          udharNumber: (udhar.udharNumber.trim() || 'UDH-0001').slice(0, 40),
          invoiceNumber: (udhar.invoiceNumber.trim() || 'EXCEL-01').slice(0, 40),
          branch: (udhar.branch.trim() || 'Main Branch').slice(0, 80),
          cashierName: (udhar.cashierName.trim() || 'Owner').slice(0, 80),
          customerName: (udhar.customerName.trim() || 'Walk-in Customer').slice(0, 100),
          customerPhone: udhar.customerPhone.trim().slice(0, 30),
          itemsSummary: (udhar.itemsSummary.trim() || 'Imported Khata').slice(0, 500),
          totalAmount: safeTotal,
          paidAmount: safePaid,
          balanceAmount: safeBal,
          status: udhar.status,
          lastRecoveryMethod: udhar.lastRecoveryMethod,
          notes: udhar.notes.trim().slice(0, 240),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }

    try {
      await batch.commit();
      completed += chunk.length;
      onProgress?.(completed, total);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, firstPath);
    }
  }
}

export async function persistSaleAndStockDeductions(
  sale: SaleRecord,
  updatedProducts: Array<{ id: string; boxesOnHand: number; totalUnitsOnHand: number; status: Product['status'] }>,
  udhar?: UdharRecord,
): Promise<void> {
  const path = `stores/${sale.storeId}/sales/${sale.id}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, path), {
      ownerId: sale.ownerId,
      storeId: sale.storeId,
      invoiceNumber: (sale.invoiceNumber.trim() || 'INV-0001').slice(0, 40),
      branch: (sale.branch.trim() || 'Main Branch').slice(0, 80),
      cashierName: (sale.cashierName.trim() || 'Cashier').slice(0, 80),
      paymentMethod: sale.paymentMethod,
      discountPct: Math.min(100, Math.max(0, Number(sale.discountPct) || 0)),
      discountAmount: Math.max(0, Math.round(Number(sale.discountAmount) || 0)),
      subtotal: Math.max(0, Math.round(Number(sale.subtotal) || 0)),
      netTotal: Math.max(0, Math.round(Number(sale.netTotal) || 0)),
      costTotal: Math.max(0, Math.round(Number(sale.costTotal) || 0)),
      itemCount: Math.max(1, Math.round(Number(sale.itemCount) || 1)),
      itemsSummary: (sale.itemsSummary.trim() || 'Counter Sale').slice(0, 500),
      ...(sale.customerName && sale.customerName.trim()
        ? { customerName: sale.customerName.trim().slice(0, 100) }
        : {}),
      ...(sale.customerPhone && sale.customerPhone.trim()
        ? { customerPhone: sale.customerPhone.trim().slice(0, 30) }
        : {}),
      ...(typeof sale.amountPaid === 'number' && sale.amountPaid >= 0
        ? { amountPaid: Math.round(sale.amountPaid) }
        : {}),
      ...(typeof sale.changeReturned === 'number' && sale.changeReturned >= 0
        ? { changeReturned: Math.round(sale.changeReturned) }
        : {}),
      ...(typeof sale.balanceDue === 'number' && sale.balanceDue >= 0
        ? { balanceDue: Math.round(sale.balanceDue) }
        : {}),
      ...(sale.clientTxnId && sale.clientTxnId.trim()
        ? { clientTxnId: sale.clientTxnId.trim().slice(0, 128) }
        : {}),
      createdAt: serverTimestamp(),
    });

    if (udhar) {
      const safeTotal = Math.max(0, Math.round(udhar.totalAmount));
      const safePaid = Math.min(safeTotal, Math.max(0, Math.round(udhar.paidAmount)));
      const safeBal = Math.max(0, safeTotal - safePaid);
      batch.set(doc(db, `stores/${udhar.storeId}/udharRecords/${udhar.id}`), {
        ownerId: udhar.ownerId,
        storeId: udhar.storeId,
        udharNumber: (udhar.udharNumber.trim() || 'UDH-0001').slice(0, 40),
        invoiceNumber: (udhar.invoiceNumber.trim() || 'INV-0001').slice(0, 40),
        branch: (udhar.branch.trim() || 'Main Branch').slice(0, 80),
        cashierName: (udhar.cashierName.trim() || 'Cashier').slice(0, 80),
        customerName: (udhar.customerName.trim() || 'Walk-in Customer').slice(0, 100),
        customerPhone: udhar.customerPhone.trim().slice(0, 30),
        itemsSummary: (udhar.itemsSummary.trim() || 'Credit Sale').slice(0, 500),
        totalAmount: safeTotal,
        paidAmount: safePaid,
        balanceAmount: safeBal,
        status: udhar.status,
        lastRecoveryMethod: udhar.lastRecoveryMethod,
        notes: udhar.notes.trim().slice(0, 240),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    for (const p of updatedProducts) {
      batch.update(doc(db, `stores/${sale.storeId}/products/${p.id}`), {
        boxesOnHand: Math.max(0, p.boxesOnHand),
        totalUnitsOnHand: Math.max(0, p.totalUnitsOnHand),
        status: p.status,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function persistUdharCreate(udhar: UdharRecord): Promise<void> {
  const path = `stores/${udhar.storeId}/udharRecords/${udhar.id}`;
  const safeTotal = Math.max(0, Math.round(udhar.totalAmount));
  const safePaid = Math.min(safeTotal, Math.max(0, Math.round(udhar.paidAmount)));
  const safeBal = Math.max(0, safeTotal - safePaid);
  try {
    await setDoc(doc(db, path), {
      ownerId: udhar.ownerId,
      storeId: udhar.storeId,
      udharNumber: (udhar.udharNumber.trim() || 'UDH-0001').slice(0, 40),
      invoiceNumber: (udhar.invoiceNumber.trim() || 'INV-0001').slice(0, 40),
      branch: (udhar.branch.trim() || 'Main Branch').slice(0, 80),
      cashierName: (udhar.cashierName.trim() || 'Cashier').slice(0, 80),
      customerName: (udhar.customerName.trim() || 'Walk-in Customer').slice(0, 100),
      customerPhone: udhar.customerPhone.trim().slice(0, 30),
      itemsSummary: (udhar.itemsSummary.trim() || 'Manual Udhar Entry').slice(0, 500),
      totalAmount: safeTotal,
      paidAmount: safePaid,
      balanceAmount: safeBal,
      status: udhar.status,
      lastRecoveryMethod: udhar.lastRecoveryMethod,
      notes: udhar.notes.trim().slice(0, 240),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function persistUdharPayment(
  storeId: string,
  udharId: string,
  updates: Pick<UdharRecord, 'paidAmount' | 'balanceAmount' | 'status' | 'lastRecoveryMethod' | 'notes'>,
): Promise<void> {
  const path = `stores/${storeId}/udharRecords/${udharId}`;
  try {
    await updateDoc(doc(db, path), {
      paidAmount: Math.max(0, Math.round(updates.paidAmount)),
      balanceAmount: Math.max(0, Math.round(updates.balanceAmount)),
      status: updates.status,
      lastRecoveryMethod: updates.lastRecoveryMethod,
      notes: updates.notes.trim().slice(0, 240),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function persistSaleUpdate(params: {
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
}): Promise<void> {
  const { storeId, saleId, updates, udharUpdate } = params;
  const path = `stores/${storeId}/sales/${saleId}`;
  const cleanSale: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  if (updates.paymentMethod !== undefined) cleanSale.paymentMethod = updates.paymentMethod;
  if (updates.discountPct !== undefined) {
    cleanSale.discountPct = Math.min(100, Math.max(0, Number(updates.discountPct) || 0));
  }
  if (updates.discountAmount !== undefined) {
    cleanSale.discountAmount = Math.max(0, Math.round(Number(updates.discountAmount) || 0));
  }
  if (updates.subtotal !== undefined) {
    cleanSale.subtotal = Math.max(0, Math.round(Number(updates.subtotal) || 0));
  }
  if (updates.netTotal !== undefined) {
    cleanSale.netTotal = Math.max(0, Math.round(Number(updates.netTotal) || 0));
  }
  if (updates.itemsSummary !== undefined) {
    cleanSale.itemsSummary = (updates.itemsSummary.trim() || 'POS Sale').slice(0, 500);
  }
  if (updates.customerName !== undefined) {
    cleanSale.customerName = updates.customerName.trim().slice(0, 100);
  }
  if (updates.customerPhone !== undefined) {
    cleanSale.customerPhone = updates.customerPhone.trim().slice(0, 30);
  }
  if (updates.amountPaid !== undefined) {
    cleanSale.amountPaid = Math.max(0, Math.round(Number(updates.amountPaid) || 0));
  }
  if (updates.changeReturned !== undefined) {
    cleanSale.changeReturned = Math.max(0, Math.round(Number(updates.changeReturned) || 0));
  }
  if (updates.balanceDue !== undefined) {
    cleanSale.balanceDue = Math.max(0, Math.round(Number(updates.balanceDue) || 0));
  }
  if (updates.editedAtIso !== undefined) {
    cleanSale.editedAtIso = updates.editedAtIso.slice(0, 40);
  }
  if (updates.editedBy !== undefined) {
    cleanSale.editedBy = (updates.editedBy.trim() || 'Staff').slice(0, 80);
  }
  if (updates.editReason !== undefined) {
    cleanSale.editReason = (updates.editReason.trim() || 'Bill adjusted').slice(0, 200);
  }

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, path), cleanSale);
    if (udharUpdate) {
      const safeTotal = Math.max(0, Math.round(udharUpdate.updates.totalAmount));
      const safePaid = Math.min(safeTotal, Math.max(0, Math.round(udharUpdate.updates.paidAmount)));
      const safeBal = Math.max(0, safeTotal - safePaid);
      batch.update(doc(db, `stores/${storeId}/udharRecords/${udharUpdate.udharId}`), {
        customerName: (udharUpdate.updates.customerName.trim() || 'Walk-in Customer').slice(0, 100),
        customerPhone: udharUpdate.updates.customerPhone.trim().slice(0, 30),
        itemsSummary: (udharUpdate.updates.itemsSummary.trim() || 'Credit Sale').slice(0, 500),
        totalAmount: safeTotal,
        paidAmount: safePaid,
        balanceAmount: safeBal,
        status: udharUpdate.updates.status,
        notes: udharUpdate.updates.notes.trim().slice(0, 240),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function persistReturnAndRestock(
  ret: ReturnRecord,
  updatedProducts: Array<{ id: string; boxesOnHand: number; totalUnitsOnHand: number; status: Product['status'] }>,
): Promise<void> {
  const path = `stores/${ret.storeId}/returns/${ret.id}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, path), {
      ownerId: ret.ownerId,
      storeId: ret.storeId,
      returnNumber: (ret.returnNumber.trim() || 'RET-0001').slice(0, 40),
      branch: (ret.branch.trim() || 'Main Branch').slice(0, 80),
      cashierName: (ret.cashierName.trim() || 'Cashier').slice(0, 80),
      refundMethod: ret.refundMethod,
      reason: (ret.reason.trim() || 'Customer Return').slice(0, 120),
      refundTotal: Math.max(0, Math.round(Number(ret.refundTotal) || 0)),
      costTotal: Math.max(0, Math.round(Number(ret.costTotal) || 0)),
      itemCount: Math.max(1, Math.round(Number(ret.itemCount) || 1)),
      restocked: ret.restocked,
      itemsSummary: (ret.itemsSummary.trim() || 'Returned Items').slice(0, 500),
      createdAt: serverTimestamp(),
    });

    for (const p of updatedProducts) {
      batch.update(doc(db, `stores/${ret.storeId}/products/${p.id}`), {
        boxesOnHand: Math.max(0, Math.round(p.boxesOnHand)),
        totalUnitsOnHand: Math.max(0, Math.round(p.totalUnitsOnHand)),
        status: p.status,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function persistExpenseCreate(expense: ExpenseRecord): Promise<void> {
  const path = `stores/${expense.storeId}/expenses/${expense.id}`;
  try {
    await setDoc(doc(db, path), {
      ownerId: expense.ownerId,
      storeId: expense.storeId,
      title: (expense.title.trim() || 'Store Expense').slice(0, 120),
      amount: Math.max(0, Math.round(Number(expense.amount) || 0)),
      branch: (expense.branch.trim() || 'Main Branch').slice(0, 80),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function persistPurchaseInvoiceConfirm(params: {
  ownerId: string;
  storeId: string;
  invoice: PurchaseInvoiceDraft;
  verifiedTotal: number;
}): Promise<void> {
  const { ownerId, storeId, invoice, verifiedTotal } = params;
  const invId = sanitizeId(`${invoice.id}-${Date.now()}`);
  const path = `stores/${storeId}/purchaseInvoices/${invId}`;
  try {
    await setDoc(doc(db, path), {
      ownerId,
      storeId,
      supplierName: invoice.supplierName.slice(0, 120),
      invoiceNumber: invoice.invoiceNumber.slice(0, 60),
      invoiceDate: invoice.invoiceDate.slice(0, 30),
      printedTotal: Math.max(0, invoice.printedTotal),
      verifiedTotal: Math.max(0, verifiedTotal),
      status: 'confirmed',
      lineCount: Math.max(1, invoice.lines.length),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function persistTeamMemberAdd(member: TeamMember): Promise<void> {
  const path = `stores/${member.storeId}/teamMembers/${member.id}`;
  try {
    await setDoc(doc(db, path), {
      ownerId: member.ownerId,
      storeId: member.storeId,
      name: member.name.slice(0, 80),
      role: member.role,
      branchAndScope: member.branchAndScope.slice(0, 120),
      maxDiscountPct: Math.min(100, Math.max(0, member.maxDiscountPct)),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function persistReminderCreate(reminder: ReminderItem): Promise<void> {
  const path = `stores/${reminder.storeId}/reminders/${reminder.id}`;
  try {
    await setDoc(doc(db, path), {
      ownerId: reminder.ownerId,
      storeId: reminder.storeId,
      title: reminder.title.slice(0, 120),
      description: reminder.description.slice(0, 240),
      badgeLabel: reminder.badgeLabel.slice(0, 40),
      severity: reminder.severity,
      resolved: reminder.resolved,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function persistReminderToggle(
  storeId: string,
  reminderId: string,
  resolved: boolean,
): Promise<void> {
  const path = `stores/${storeId}/reminders/${reminderId}`;
  try {
    await updateDoc(doc(db, path), {
      resolved,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function persistStoreBranch(storeId: string, activeBranch: string): Promise<void> {
  const path = `stores/${storeId}`;
  try {
    await updateDoc(doc(db, path), {
      activeBranch: activeBranch.slice(0, 80),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}
