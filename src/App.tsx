import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth';
import {
  auth,
  createAdditionalStore,
  googleProvider,
  type LoadedWorkspace,
  loadOrBootstrapWorkspace,
  loadWorkspaceByStoreId,
  persistBulkMigration,
  persistExpenseCreate,
  persistProductCreate,
  persistProductDelete,
  persistProductUpdate,
  persistPurchaseInvoiceConfirm,
  persistReminderCreate,
  persistReminderToggle,
  persistReturnAndRestock,
  persistSaleAndStockDeductions,
  persistSaleUpdate,
  persistStoreBranch,
  persistTeamMemberAdd,
  persistUdharCreate,
  persistUdharPayment,
  sanitizeId,
  testConnection,
} from './firebase';
import {
  createInitialStore,
  createInitialTeam,
  createSampleProductsForCategory,
  DEFAULT_STORE_ID,
  EMPTY_INVOICE_DRAFT,
} from './data/seedData';
import type {
  BusinessCategory,
  CartItem,
  ExpenseRecord,
  HeldBill,
  Language,
  MoreSubTab,
  NavTab,
  PaymentMethod,
  Product,
  PurchaseInvoiceDraft,
  ReminderItem,
  ReturnItem,
  ReturnRecord,
  SaleRecord,
  StoreConfig,
  TeamMember,
  UdharRecord,
  UserRole,
  UserSession,
} from './types';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AppHeader } from './components/AppHeader';
import { BottomNav } from './components/BottomNav';
import { OfflineBanner, PWAInstallButton } from './components/PWAInstallButton';
import { BusinessSwitcherModal, CATEGORY_ICON } from './components/BusinessSwitcherModal';
import type { EditBillPayload } from './components/EditBillModal';
import { AuthSetupScreen } from './screens/AuthSetupScreen';
import { PosScannerScreen } from './screens/PosScannerScreen';

const InventoryCatalogScreen = lazy(() =>
  import('./screens/InventoryCatalogScreen').then((m) => ({ default: m.InventoryCatalogScreen })),
);
const InvoiceReaderScreen = lazy(() =>
  import('./screens/InvoiceReaderScreen').then((m) => ({ default: m.InvoiceReaderScreen })),
);
const MoreWorkspaceScreen = lazy(() =>
  import('./screens/MoreWorkspaceScreen').then((m) => ({ default: m.MoreWorkspaceScreen })),
);
const AiCameraMedicineModal = lazy(() =>
  import('./components/AiCameraMedicineModal').then((m) => ({ default: m.AiCameraMedicineModal })),
);
const BarcodeLabelStudioModal = lazy(() =>
  import('./components/BarcodeLabelStudioModal').then((m) => ({ default: m.BarcodeLabelStudioModal })),
);
const NotificationCenterModal = lazy(() =>
  import('./components/NotificationCenterModal').then((m) => ({ default: m.NotificationCenterModal })),
);
const ExcelMigrationModal = lazy(() =>
  import('./components/ExcelMigrationModal').then((m) => ({ default: m.ExcelMigrationModal })),
);
import type {
  BulkMigrationPayload,
  BulkMigrationResult,
} from './components/ExcelMigrationModal';
import {
  DEFAULT_DISCOUNT_POLICY,
  type DiscountPolicy,
  formatCartItemQtyLabel,
  getCartItemBreakdown,
  normalizePackaging,
} from './utils/posCalculations';
import {
  enqueueOfflineMutation,
  flushOfflineOutbox,
  loadOfflineSnapshot,
  loadStoresRegistry,
  type OfflineMutation,
  readOfflineOutbox,
  saveOfflineSnapshot,
  saveStoresRegistry,
} from './utils/offlineQueue';
import {
  buildAutomaticReminders,
  classifyNotificationCategory,
  evaluateProductStatus,
  hasCostPrice,
  isBelowCostPrice,
  nextSequentialNumber,
} from './utils/inventoryIntelligence';
import { allocateCustomerUdharPayment } from './utils/udharSearch';

function loadDiscountPolicy(storeId: string): DiscountPolicy {
  try {
    if (typeof localStorage === 'undefined') return DEFAULT_DISCOUNT_POLICY;
    const raw = localStorage.getItem(`smartbiz_discount_policy_${storeId}`);
    if (!raw) return DEFAULT_DISCOUNT_POLICY;
    const parsed = JSON.parse(raw) as Partial<DiscountPolicy>;
    return {
      maxCashierPct:
        typeof parsed.maxCashierPct === 'number'
          ? Math.min(100, Math.max(0, parsed.maxCashierPct))
          : DEFAULT_DISCOUNT_POLICY.maxCashierPct,
      maxManagerPct:
        typeof parsed.maxManagerPct === 'number'
          ? Math.min(100, Math.max(0, parsed.maxManagerPct))
          : DEFAULT_DISCOUNT_POLICY.maxManagerPct,
      approvalPin:
        typeof parsed.approvalPin === 'string' && parsed.approvalPin.trim().length >= 4
          ? parsed.approvalPin.trim()
          : DEFAULT_DISCOUNT_POLICY.approvalPin,
    };
  } catch {
    return DEFAULT_DISCOUNT_POLICY;
  }
}

function SmartBizWorkspace() {
  const [isDark, setIsDark] = useState(false);
  const [lang, setLang] = useState<Language>('en');
  const [authReady, setAuthReady] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [session, setSession] = useState<UserSession | null>(null);
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<NavTab>('pos');
  const [moreSubTab, setMoreSubTab] = useState<MoreSubTab>('reports');
  const [inventoryFilter, setInventoryFilter] = useState<'all' | 'low' | 'expiring' | 'expired'>('all');

  const [store, setStore] = useState<StoreConfig>(() => createInitialStore('demo-user'));
  const [storesList, setStoresList] = useState<StoreConfig[]>(() => [
    createInitialStore('demo-user'),
  ]);
  const [products, setProducts] = useState<Product[]>([]);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [heldBills, setHeldBills] = useState<HeldBill[]>([]);
  const [returnCart, setReturnCart] = useState<ReturnItem[]>([]);
  const [sales, setSales] = useState<SaleRecord[]>([]);
  const [returns, setReturns] = useState<ReturnRecord[]>([]);
  const [expenses, setExpenses] = useState<ExpenseRecord[]>([]);
  const [invoiceDraft, setInvoiceDraft] = useState<PurchaseInvoiceDraft>(EMPTY_INVOICE_DRAFT);
  const [teamMembers, setTeamMembers] = useState<TeamMember[]>(() =>
    createInitialTeam('demo-user', DEFAULT_STORE_ID, 'Store Owner', 'Owner', 'Main Branch'),
  );
  const [reminders, setReminders] = useState<ReminderItem[]>([]);
  const [udharRecords, setUdharRecords] = useState<UdharRecord[]>([]);

  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [lastBackupLabel, setLastBackupLabel] = useState('0 unsent records · Ready');
  const [syncState, setSyncState] = useState<'synced' | 'syncing' | 'local'>('synced');
  const [showAiCameraModal, setShowAiCameraModal] = useState(false);
  const [showBarcodeStudio, setShowBarcodeStudio] = useState(false);
  const [barcodeStudioProduct, setBarcodeStudioProduct] = useState<Product | null>(null);
  const [showBusinessSwitcher, setShowBusinessSwitcher] = useState(false);
  const [businessModalOpenAdd, setBusinessModalOpenAdd] = useState(false);
  const [businessBusy, setBusinessBusy] = useState(false);
  const [showNotificationsModal, setShowNotificationsModal] = useState(false);
  const [showExcelMigration, setShowExcelMigration] = useState(false);
  const [discountPolicy, setDiscountPolicy] = useState<DiscountPolicy>(() =>
    loadDiscountPolicy(DEFAULT_STORE_ID),
  );
  const manualSignInRef = useRef(false);
  const syncingRef = useRef(false);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
  }, [isDark]);

  useEffect(() => {
    setDiscountPolicy(loadDiscountPolicy(store.id));
    setPendingSyncCount(readOfflineOutbox(store.id).length);
  }, [store.id]);

  const handleUpdateDiscountPolicy = (next: DiscountPolicy) => {
    setDiscountPolicy(next);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(`smartbiz_discount_policy_${store.id}`, JSON.stringify(next));
      }
    } catch {
      // Ignore storage quota issues safely
    }
  };

  const executeOfflineMutation = async (mutation: OfflineMutation) => {
    switch (mutation.kind) {
      case 'product_create':
        await persistProductCreate(mutation.product);
        return;
      case 'product_update':
        await persistProductUpdate(mutation.storeId, mutation.productId, mutation.updates);
        return;
      case 'product_delete':
        await persistProductDelete(mutation.storeId, mutation.productId);
        return;
      case 'sale_complete':
        await persistSaleAndStockDeductions(
          mutation.sale,
          mutation.productUpdates,
          mutation.udhar,
        );
        return;
      case 'return_complete':
        await persistReturnAndRestock(mutation.ret, mutation.productUpdates);
        return;
      case 'udhar_create':
        await persistUdharCreate(mutation.udhar);
        return;
      case 'udhar_payment':
        await persistUdharPayment(mutation.storeId, mutation.udharId, mutation.updates);
        return;
      case 'expense_create':
        await persistExpenseCreate(mutation.expense);
        return;
      case 'reminder_create':
        await persistReminderCreate(mutation.reminder);
        return;
      case 'reminder_toggle':
        await persistReminderToggle(mutation.storeId, mutation.reminderId, mutation.resolved);
        return;
      case 'sale_update':
        await persistSaleUpdate({
          storeId: mutation.storeId,
          saleId: mutation.saleId,
          updates: mutation.updates,
          udharUpdate: mutation.udharUpdate,
        });
        return;
    }
  };

  const syncOutboxNow = async (targetStoreId: string) => {
    if (syncingRef.current) return;
    const queued = readOfflineOutbox(targetStoreId);
    if (queued.length === 0) {
      setPendingSyncCount(0);
      setLastBackupLabel('All records synced · Ready');
      setSyncState(session?.mode === 'firebase' ? 'synced' : 'local');
      return;
    }
    syncingRef.current = true;
    try {
      setSyncState('syncing');
      const result = await flushOfflineOutbox(targetStoreId, executeOfflineMutation);
      setPendingSyncCount(result.remaining.length);
      if (result.remaining.length === 0) {
        setLastBackupLabel(`Synced ${result.syncedCount} offline record(s) · Just now`);
        setSyncState('synced');
      } else {
        setLastBackupLabel(`${result.remaining.length} record(s) waiting for connection`);
        setSyncState('local');
      }
    } finally {
      syncingRef.current = false;
    }
  };

  const applyLoadedWorkspace = (loaded: LoadedWorkspace) => {
    const now = new Date();
    const evaluatedProducts = loaded.products.map((p) => {
      const nextStatus = evaluateProductStatus(p, now);
      return nextStatus === p.status ? p : { ...p, status: nextStatus };
    });
    const autoReminders = buildAutomaticReminders(
      evaluatedProducts,
      loaded.store.ownerId,
      loaded.store.id,
      loaded.reminders,
      now,
    );

    setStore(loaded.store);
    setStoresList(loaded.storesList);
    saveStoresRegistry(loaded.store.ownerId, loaded.storesList);
    setProducts(evaluatedProducts);
    setSales(loaded.sales);
    setReturns(loaded.returns);
    setExpenses(loaded.expenses);
    setTeamMembers(loaded.teamMembers);
    setReminders([...autoReminders, ...loaded.reminders]);
    setUdharRecords(loaded.udharRecords);
    setCart([]);
    setReturnCart([]);
    setHeldBills([]);
    setInvoiceDraft(EMPTY_INVOICE_DRAFT);
  };

  useEffect(() => {
    if (!session) return;
    saveOfflineSnapshot(store.id, {
      products,
      sales,
      returns,
      udharRecords,
      expenses,
      teamMembers,
      reminders,
      updatedAtIso: new Date().toISOString(),
    });
  }, [session, store.id, products, sales, returns, udharRecords, expenses, teamMembers, reminders]);

  useEffect(() => {
    if (!session || session.mode !== 'firebase') return;
    const handleBackgroundSync = () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (readOfflineOutbox(store.id).length > 0) {
        syncOutboxNow(store.id);
      }
    };
    window.addEventListener('online', handleBackgroundSync);
    window.addEventListener('focus', handleBackgroundSync);
    const intervalId = window.setInterval(handleBackgroundSync, 60_000);
    return () => {
      window.removeEventListener('online', handleBackgroundSync);
      window.removeEventListener('focus', handleBackgroundSync);
      window.clearInterval(intervalId);
    };
  }, [session, store.id]);

  useEffect(() => {
    testConnection();
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (user && !manualSignInRef.current) {
        const expectedStoreId = sanitizeId(`${DEFAULT_STORE_ID}-${user.uid.slice(0, 8)}`);
        try {
          setAuthLoading(true);
          const loaded = await loadOrBootstrapWorkspace({
            uid: user.uid,
            email: user.email || 'owner@smartbiz.pk',
            displayName: user.displayName || 'Store Owner',
            storeName: 'My Business',
            category: 'Pharmacy',
            branch: 'Main Branch',
            role: 'Owner',
            isRegister: false,
          });
          applyLoadedWorkspace(loaded);

          const queued = readOfflineOutbox(loaded.store.id);
          setPendingSyncCount(queued.length);
          if (queued.length > 0 && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
            const flushed = await flushOfflineOutbox(loaded.store.id, executeOfflineMutation);
            setPendingSyncCount(flushed.remaining.length);
            setSyncState(flushed.remaining.length === 0 ? 'synced' : 'local');
            setLastBackupLabel(
              flushed.remaining.length === 0
                ? `Synced ${flushed.syncedCount} offline record(s) · Just now`
                : `${flushed.remaining.length} record(s) waiting for connection`,
            );
          } else {
            setSyncState('synced');
          }

          setSession({
            mode: 'firebase',
            uid: user.uid,
            email: user.email || 'owner@smartbiz.pk',
            displayName: user.displayName || 'Store Owner',
            role: 'Owner',
            branch: loaded.store.activeBranch,
            storeId: loaded.store.id,
          });
        } catch (err) {
          const cachedStores = loadStoresRegistry(user.uid);
          const fallbackStore =
            cachedStores[0] || createInitialStore(user.uid, 'My Business', 'Pharmacy', 'Main Branch');
          if (!cachedStores[0]) {
            fallbackStore.id = expectedStoreId;
          }
          const cached = loadOfflineSnapshot(fallbackStore.id);
          if (cached) {
            setStore(fallbackStore);
            setStoresList(cachedStores.length > 0 ? cachedStores : [fallbackStore]);
            setProducts(cached.products);
            setSales(cached.sales);
            setReturns(cached.returns);
            setUdharRecords(cached.udharRecords);
            setExpenses(cached.expenses || []);
            setTeamMembers(
              cached.teamMembers ||
                createInitialTeam(user.uid, fallbackStore.id, 'Store Owner', 'Owner', fallbackStore.activeBranch),
            );
            setReminders(cached.reminders || []);
            setPendingSyncCount(readOfflineOutbox(fallbackStore.id).length);
            setSyncState('local');
            setLastBackupLabel('Offline cache active · Will sync when online');
            setSession({
              mode: 'firebase',
              uid: user.uid,
              email: user.email || 'owner@smartbiz.pk',
              displayName: user.displayName || 'Store Owner',
              role: 'Owner',
              branch: fallbackStore.activeBranch,
              storeId: fallbackStore.id,
            });
          } else {
            setAuthError(err instanceof Error ? err.message : 'Could not load cloud store');
          }
        } finally {
          setAuthLoading(false);
        }
      }
      setAuthReady(true);
    });
    return unsubscribe;
  }, []);

  const handleGoogleAuthSubmit = async (payload: {
    isRegister: boolean;
    category: BusinessCategory;
    storeName: string;
    workEmail: string;
    branch: string;
    role: UserRole;
  }) => {
    setAuthLoading(true);
    setAuthError(null);
    manualSignInRef.current = true;
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      const user = cred.user;
      const loaded = await loadOrBootstrapWorkspace({
        uid: user.uid,
        email: user.email || payload.workEmail,
        displayName: user.displayName || payload.workEmail.split('@')[0],
        storeName: payload.storeName,
        category: payload.category,
        branch: payload.branch,
        role: payload.role,
        isRegister: payload.isRegister,
      });
      applyLoadedWorkspace(loaded);
      setSyncState('synced');
      setSession({
        mode: 'firebase',
        uid: user.uid,
        email: user.email || payload.workEmail,
        displayName: user.displayName || payload.workEmail,
        role: payload.role,
        branch: loaded.store.activeBranch,
        storeId: loaded.store.id,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google Sign-In failed';
      setAuthError(
        msg.includes('popup')
          ? 'Sign-in popup was blocked or closed. Allow popups or use Offline Cache Mode below.'
          : msg,
      );
    } finally {
      manualSignInRef.current = false;
      setAuthLoading(false);
    }
  };

  const handleDemoEnter = (payload: {
    isRegister: boolean;
    category: BusinessCategory;
    storeName: string;
    workEmail: string;
    branch: string;
    role: UserRole;
  }) => {
    const demoUid = 'demo-user';
    const existingDemoStores = loadStoresRegistry(demoUid);
    const resolvedName = payload.workEmail.split('@')[0] || 'Store Owner';

    if (existingDemoStores.length > 0 && !payload.isRegister) {
      const activeDemo = existingDemoStores[0];
      const snap = loadOfflineSnapshot(activeDemo.id);
      setStore(activeDemo);
      setStoresList(existingDemoStores);
      setProducts(snap?.products || []);
      setSales(snap?.sales || []);
      setReturns(snap?.returns || []);
      setExpenses(snap?.expenses || []);
      setTeamMembers(
        snap?.teamMembers ||
          createInitialTeam(demoUid, activeDemo.id, resolvedName, payload.role, activeDemo.activeBranch),
      );
      setReminders(snap?.reminders || []);
      setUdharRecords(snap?.udharRecords || []);
      setCart([]);
      setReturnCart([]);
      setHeldBills([]);
      setInvoiceDraft(EMPTY_INVOICE_DRAFT);
      setPendingSyncCount(0);
      setSyncState('local');
      setSession({
        mode: 'demo',
        uid: demoUid,
        email: payload.workEmail || 'owner@smartbiz.pk',
        displayName: resolvedName,
        role: payload.role,
        branch: activeDemo.activeBranch,
        storeId: activeDemo.id,
      });
      return;
    }

    const nextStore = createInitialStore(
      demoUid,
      payload.storeName || 'My Business',
      payload.category,
      payload.branch,
    );
    if (existingDemoStores.length > 0) {
      nextStore.id = sanitizeId(`biz-${payload.category.toLowerCase()}-${Date.now().toString(36)}`);
    }
    const nextRegistry = [...existingDemoStores.filter((s) => s.id !== nextStore.id), nextStore];
    saveStoresRegistry(demoUid, nextRegistry);

    setStore(nextStore);
    setStoresList(nextRegistry);
    setProducts([]);
    setSales([]);
    setReturns([]);
    setExpenses([]);
    setTeamMembers(
      createInitialTeam(demoUid, nextStore.id, resolvedName, payload.role, payload.branch),
    );
    setReminders([]);
    setUdharRecords([]);
    setCart([]);
    setReturnCart([]);
    setHeldBills([]);
    setInvoiceDraft(EMPTY_INVOICE_DRAFT);
    setPendingSyncCount(0);
    setSyncState('local');
    setSession({
      mode: 'demo',
      uid: demoUid,
      email: payload.workEmail || 'owner@smartbiz.pk',
      displayName: resolvedName,
      role: payload.role,
      branch: payload.branch,
      storeId: nextStore.id,
    });
  };

  const handleSignOut = async () => {
    if (session?.mode === 'firebase') {
      await signOut(auth);
    }
    setAdminToken(null);
    setSession(null);
    setUdharRecords([]);
    setActiveTab('pos');
  };

  const handleCompleteSale = async (params: {
    paymentMethod: PaymentMethod;
    discountPct: number;
    subtotal: number;
    discountAmount: number;
    netTotal: number;
    customerName?: string;
    customerPhone?: string;
    advancePaid?: number;
    advanceMethod?: 'Cash' | 'Card' | 'Digital';
    udharNotes?: string;
    amountReceived?: number;
    changeReturned?: number;
    balanceDue?: number;
    clientTxnId?: string;
  }): Promise<SaleRecord> => {
    if (!session) throw new Error('No active session');

    if (params.clientTxnId) {
      const existingSale = sales.find((s) => s.clientTxnId === params.clientTxnId);
      if (existingSale) {
        return existingSale;
      }
    }

    const currentYear = new Date().getFullYear();
    const invoiceNum = nextSequentialNumber(
      `INV-${currentYear}`,
      sales.map((s) => s.invoiceNumber),
    );
    const saleId = sanitizeId(params.clientTxnId || `sale-${Date.now()}`);
    const summary = cart
      .map((item) => `${item.brandName} (${formatCartItemQtyLabel(item)})`)
      .join(', ');

    const costTotal = Math.round(
      cart.reduce((sum, item) => {
        const bd = getCartItemBreakdown(item);
        const pkg = normalizePackaging(item.stripsPerBox, item.tabsPerStrip);
        if (item.isUnlisted) {
          const buyBox = hasCostPrice(item.unlistedBuyPrice) ? item.unlistedBuyPrice! : 0;
          return buyBox > 0 ? sum + (buyBox / pkg.unitsPerBox) * bd.totalTablets : sum;
        }
        const prod = products.find((p) => p.id === item.productId);
        if (!prod || !hasCostPrice(prod.buyPrice)) return sum;
        const prodPkg = normalizePackaging(prod.stripsPerBox, prod.tabsPerStrip);
        return sum + (prod.buyPrice / prodPkg.unitsPerBox) * bd.totalTablets;
      }, 0),
    );

    const cleanCustomerName = params.customerName?.trim() || '';
    const cleanCustomerPhone = params.customerPhone?.trim() || '';
    const nowIso = new Date().toISOString();

    const newSale: SaleRecord = {
      id: saleId,
      ownerId: session.uid,
      storeId: store.id,
      invoiceNumber: invoiceNum,
      branch: store.activeBranch,
      cashierName: session.displayName,
      paymentMethod: params.paymentMethod,
      discountPct: params.discountPct,
      discountAmount: params.discountAmount,
      subtotal: params.subtotal,
      netTotal: params.netTotal,
      costTotal,
      itemCount: Math.max(1, cart.length),
      itemsSummary: summary || 'Counter Sale',
      customerName: cleanCustomerName || undefined,
      customerPhone: cleanCustomerPhone || undefined,
      amountPaid: params.amountReceived,
      changeReturned: params.changeReturned,
      balanceDue: params.balanceDue,
      clientTxnId: params.clientTxnId,
      createdAtIso: nowIso,
    };

    let newUdhar: UdharRecord | undefined;
    if (params.paymentMethod === 'Udhar') {
      const safeTotal = Math.max(0, Math.round(params.netTotal));
      const safePaid = Math.min(safeTotal, Math.max(0, Math.round(params.advancePaid || 0)));
      const safeBal = Math.max(0, safeTotal - safePaid);
      newUdhar = {
        id: sanitizeId(`udhar-${Date.now()}`),
        ownerId: session.uid,
        storeId: store.id,
        udharNumber: nextSequentialNumber(
          `UDH-${currentYear}`,
          udharRecords.map((u) => u.udharNumber),
        ),
        invoiceNumber: invoiceNum,
        branch: store.activeBranch,
        cashierName: session.displayName,
        customerName: cleanCustomerName || 'Walk-in Customer',
        customerPhone: cleanCustomerPhone,
        itemsSummary: summary || 'Counter Sale',
        totalAmount: safeTotal,
        paidAmount: safePaid,
        balanceAmount: safeBal,
        status: safeBal === 0 ? 'paid' : safePaid > 0 ? 'partial' : 'pending',
        lastRecoveryMethod: safePaid > 0 ? params.advanceMethod || 'Cash' : 'None',
        notes: (params.udharNotes || '').trim(),
        createdAtIso: nowIso,
        updatedAtIso: nowIso,
      };
    }

    const productUpdates: Array<{
      id: string;
      boxesOnHand: number;
      totalUnitsOnHand: number;
      status: Product['status'];
    }> = [];

    const newlyLowProducts: Product[] = [];

    let nextProducts = products.map((p) => {
      const matchingLines = cart.filter((c) => !c.isUnlisted && c.productId === p.id);
      if (matchingLines.length === 0) return p;

      const pkg = normalizePackaging(p.stripsPerBox, p.tabsPerStrip);
      const unitsToDeduct = matchingLines.reduce(
        (acc, line) => acc + getCartItemBreakdown(line).totalTablets,
        0,
      );

      const nextUnits = Math.max(0, p.totalUnitsOnHand - unitsToDeduct);
      const nextBoxes = Math.max(0, Math.floor(nextUnits / pkg.unitsPerBox));
      const nextStatus = evaluateProductStatus({
        ...p,
        boxesOnHand: nextBoxes,
        totalUnitsOnHand: nextUnits,
      });

      productUpdates.push({
        id: p.id,
        boxesOnHand: nextBoxes,
        totalUnitsOnHand: nextUnits,
        status: nextStatus,
      });

      const updated = {
        ...p,
        boxesOnHand: nextBoxes,
        totalUnitsOnHand: nextUnits,
        status: nextStatus,
      };
      if (nextStatus === 'low' && p.status !== 'low') {
        newlyLowProducts.push(updated);
      }
      return updated;
    });

    // Save any unlisted Quick Sale items marked "Save permanently to Store Inventory"
    const newlySavedUnlisted: Product[] = [];
    for (let i = 0; i < cart.length; i += 1) {
      const item = cart[i];
      if (!item.isUnlisted || !item.unlistedSaveToCatalog) continue;
      const cleanBarcode = (item.unlistedBarcode || '').trim();
      const alreadyExists = nextProducts.some(
        (existing) =>
          (cleanBarcode && existing.ean13.trim().toLowerCase() === cleanBarcode.toLowerCase()) ||
          existing.brandName.trim().toLowerCase() === item.brandName.trim().toLowerCase(),
      );
      if (alreadyExists) continue;

      const pkg = normalizePackaging(item.stripsPerBox, item.tabsPerStrip);
      const bd = getCartItemBreakdown(item);
      const startBoxes = Math.max(1, Math.round(item.startingStockBoxes ?? bd.qtyBoxes));
      const startUnits = Math.max(bd.totalTablets, startBoxes * pkg.unitsPerBox);
      const remainingUnits = Math.max(0, startUnits - bd.totalTablets);
      const remainingBoxes = Math.max(0, Math.floor(remainingUnits / pkg.unitsPerBox));
      const expiryStr = item.expiryDate.trim() || '12/2027';

      const createdProduct: Product = {
        id: sanitizeId(`prod-qs-${Date.now()}-${i}`),
        ownerId: session.uid,
        storeId: store.id,
        brandName: item.brandName.trim(),
        genericName: item.genericName.trim() || 'Generic',
        dosageForm:
          item.department === 'Cosmetics'
            ? 'Cosmetic Item'
            : item.singleUnitName === 'Cap'
              ? 'Capsule'
              : item.singleUnitName === 'Bottle'
                ? 'Suspension'
                : 'Tablet',
        department: item.department,
        manufacturer: 'Quick Sale Added',
        ean13: cleanBarcode || `896400${Math.floor(1000000 + Math.random() * 8999999)}`,
        batchNumber: item.batchNumber.trim() || `QS-${Math.floor(100 + Math.random() * 900)}`,
        expiryDate: expiryStr,
        status: evaluateProductStatus({
          expiryDate: expiryStr,
          boxesOnHand: remainingBoxes,
          totalUnitsOnHand: remainingUnits,
          status: 'ok',
        }),
        boxesOnHand: remainingBoxes,
        stripsPerBox: pkg.stripsPerBox,
        tabsPerStrip: pkg.tabsPerStrip,
        totalUnitsOnHand: remainingUnits,
        unitLabel: item.unitLabel || 'Tabs',
        singleUnitName: item.singleUnitName || 'Tab',
        buyPrice: hasCostPrice(item.unlistedBuyPrice) ? Math.round(item.unlistedBuyPrice!) : 0,
        retailPrice: Math.max(0, Math.round(item.unlistedMrp || item.boxPrice)),
      };
      newlySavedUnlisted.push(createdProduct);
      nextProducts = [createdProduct, ...nextProducts];
    }

    if (session.mode === 'firebase') {
      try {
        setSyncState('syncing');
        await persistSaleAndStockDeductions(newSale, productUpdates, newUdhar);
        for (const prod of newlySavedUnlisted) {
          await persistProductCreate(prod);
        }
        setPendingSyncCount(readOfflineOutbox(store.id).length);
        setSyncState('synced');
      } catch {
        enqueueOfflineMutation(store.id, {
          id: saleId,
          kind: 'sale_complete',
          createdAtIso: nowIso,
          sale: newSale,
          productUpdates,
          udhar: newUdhar,
        });
        for (const prod of newlySavedUnlisted) {
          enqueueOfflineMutation(store.id, {
            id: `prod-${prod.id}`,
            kind: 'product_create',
            createdAtIso: nowIso,
            product: prod,
          });
        }
        setPendingSyncCount(readOfflineOutbox(store.id).length);
        setLastBackupLabel('Saved offline · Will sync when reconnected');
        setSyncState('local');
      }
    } else {
      setPendingSyncCount(0);
      setLastBackupLabel('All local changes saved');
    }

    const soldCartSnapshot = [...cart];
    setProducts(nextProducts);
    setSales((prev) => [newSale, ...prev]);
    if (newUdhar) {
      setUdharRecords((prev) => [newUdhar, ...prev]);
    }
    setCart([]);

    for (const lowProd of newlyLowProducts) {
      await handleCreateReorderReminder(lowProd).catch(() => {});
    }

    if (params.discountPct > discountPolicy.maxCashierPct) {
      await emitAuditNotification({
        title: `High Discount: ${invoiceNum} (${params.discountPct}%)`,
        description: `${session.displayName} (${session.role}) gave ${params.discountPct}% / Rs. ${params.discountAmount} off on Rs. ${params.subtotal}.`,
        badgeLabel: 'High Discount',
        severity: 'warning',
      }).catch(() => {});
    }

    const discountMultiplier =
      params.subtotal > 0 ? Math.max(0, 1 - params.discountAmount / params.subtotal) : 1;
    const belowCostItem = soldCartSnapshot.find((item) => {
      const prod = item.isUnlisted ? undefined : products.find((p) => p.id === item.productId);
      const buyBox = item.isUnlisted ? (item.unlistedBuyPrice ?? 0) : (prod?.buyPrice ?? 0);
      if (!hasCostPrice(buyBox)) return false;
      const effectiveBoxPrice = item.boxPrice * discountMultiplier;
      return isBelowCostPrice(buyBox, effectiveBoxPrice);
    });
    if (belowCostItem) {
      await emitAuditNotification({
        title: `Below Cost Sale: ${invoiceNum}`,
        description: `${belowCostItem.brandName} billed below recorded cost by ${session.displayName}. Review invoice.`,
        badgeLabel: 'Below Cost',
        severity: 'error',
      }).catch(() => {});
    }

    return newSale;
  };

  const handleEditSale = async (saleId: string, payload: EditBillPayload): Promise<void> => {
    if (!session) throw new Error('No active session');
    const existingSale = sales.find((s) => s.id === saleId);
    if (!existingSale) throw new Error('Invoice not found');

    const nowIso = new Date().toISOString();
    const saleUpdates = {
      paymentMethod: payload.paymentMethod,
      discountPct: payload.discountPct,
      discountAmount: payload.discountAmount,
      subtotal: payload.subtotal,
      netTotal: payload.netTotal,
      itemsSummary: payload.itemsSummary,
      customerName: payload.customerName,
      customerPhone: payload.customerPhone,
      amountPaid: payload.amountPaid,
      changeReturned: payload.changeReturned,
      balanceDue: payload.balanceDue,
      editedAtIso: nowIso,
      editedBy: session.displayName,
      editReason: payload.editReason,
    };

    const linkedUdhar = udharRecords.find(
      (u) => u.invoiceNumber === existingSale.invoiceNumber,
    );
    let udharUpdatePayload:
      | {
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
        }
      | undefined;

    if (linkedUdhar) {
      const safeTotal = Math.max(0, Math.round(payload.netTotal));
      const safePaid = Math.min(safeTotal, Math.max(0, Math.round(linkedUdhar.paidAmount)));
      const safeBal = Math.max(0, safeTotal - safePaid);
      const nextStatus: UdharRecord['status'] =
        safeBal === 0 ? 'paid' : safePaid > 0 ? 'partial' : 'pending';
      const notePrefix = linkedUdhar.notes ? `${linkedUdhar.notes} · ` : '';
      udharUpdatePayload = {
        udharId: linkedUdhar.id,
        updates: {
          customerName: payload.customerName || linkedUdhar.customerName || 'Walk-in Customer',
          customerPhone: payload.customerPhone,
          itemsSummary: payload.itemsSummary || linkedUdhar.itemsSummary,
          totalAmount: safeTotal,
          paidAmount: safePaid,
          balanceAmount: safeBal,
          status: nextStatus,
          notes: `${notePrefix}Bill edited: ${payload.editReason}`.slice(0, 240),
        },
      };
    }

    if (session.mode === 'firebase') {
      try {
        setSyncState('syncing');
        await persistSaleUpdate({
          storeId: store.id,
          saleId,
          updates: saleUpdates,
          udharUpdate: udharUpdatePayload,
        });
        setPendingSyncCount(readOfflineOutbox(store.id).length);
        setSyncState('synced');
      } catch {
        enqueueOfflineMutation(store.id, {
          id: `sale-edit-${saleId}-${Date.now()}`,
          kind: 'sale_update',
          createdAtIso: nowIso,
          storeId: store.id,
          saleId,
          updates: saleUpdates,
          udharUpdate: udharUpdatePayload,
        });
        setPendingSyncCount(readOfflineOutbox(store.id).length);
        setLastBackupLabel('Bill edit saved offline · Will sync when reconnected');
        setSyncState('local');
      }
    } else {
      setPendingSyncCount(0);
      setLastBackupLabel('All local changes saved');
    }

    setSales((prev) =>
      prev.map((s) =>
        s.id === saleId
          ? {
              ...s,
              ...saleUpdates,
              customerName: payload.customerName || undefined,
              customerPhone: payload.customerPhone || undefined,
            }
          : s,
      ),
    );

    if (udharUpdatePayload) {
      setUdharRecords((prev) =>
        prev.map((u) =>
          u.id === udharUpdatePayload.udharId
            ? {
                ...u,
                ...udharUpdatePayload.updates,
                updatedAtIso: nowIso,
              }
            : u,
        ),
      );
    }

    const netDropPct =
      existingSale.netTotal > 0
        ? ((existingSale.netTotal - payload.netTotal) / existingSale.netTotal) * 100
        : 0;
    const switchedFromCash =
      existingSale.paymentMethod === 'Cash' && payload.paymentMethod !== 'Cash';

    await emitAuditNotification({
      title: `Edited Bill ${existingSale.invoiceNumber}`,
      description: `${session.displayName} updated Rs. ${existingSale.netTotal} (${existingSale.paymentMethod}) to Rs. ${payload.netTotal} (${payload.paymentMethod}). Reason: ${payload.editReason}`,
      badgeLabel: 'Tamper Alert',
      severity: netDropPct > 10 || switchedFromCash ? 'error' : 'warning',
    }).catch(() => {});
  };

  const handleCreateManualUdhar = async (params: {
    customerName: string;
    customerPhone: string;
    itemsSummary: string;
    totalAmount: number;
    advancePaid: number;
    notes: string;
  }): Promise<UdharRecord> => {
    if (!session) throw new Error('No active session');
    const safeTotal = Math.max(1, Math.round(params.totalAmount));
    const safePaid = Math.min(safeTotal, Math.max(0, Math.round(params.advancePaid || 0)));
    const safeBal = Math.max(0, safeTotal - safePaid);
    const nowIso = new Date().toISOString();

    const record: UdharRecord = {
      id: sanitizeId(`udhar-${Date.now()}`),
      ownerId: session.uid,
      storeId: store.id,
      udharNumber: nextSequentialNumber(
        `UDH-${new Date().getFullYear()}`,
        udharRecords.map((u) => u.udharNumber),
      ),
      invoiceNumber: 'Direct Khata',
      branch: store.activeBranch,
      cashierName: session.displayName,
      customerName: params.customerName.trim(),
      customerPhone: params.customerPhone.trim(),
      itemsSummary: params.itemsSummary.trim() || 'Direct Khata Entry',
      totalAmount: safeTotal,
      paidAmount: safePaid,
      balanceAmount: safeBal,
      status: safeBal === 0 ? 'paid' : safePaid > 0 ? 'partial' : 'pending',
      lastRecoveryMethod: safePaid > 0 ? 'Cash' : 'None',
      notes: params.notes.trim(),
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    };

    if (session.mode === 'firebase') {
      try {
        setSyncState('syncing');
        await persistUdharCreate(record);
        setPendingSyncCount(readOfflineOutbox(store.id).length);
        setSyncState('synced');
      } catch {
        enqueueOfflineMutation(store.id, {
          id: record.id,
          kind: 'udhar_create',
          createdAtIso: nowIso,
          udhar: record,
        });
        setPendingSyncCount(readOfflineOutbox(store.id).length);
        setLastBackupLabel('Saved offline · Will sync when reconnected');
        setSyncState('local');
      }
    } else {
      setPendingSyncCount(0);
      setLastBackupLabel('All local changes saved');
    }

    setUdharRecords((prev) => [record, ...prev]);
    return record;
  };

  const handleRecordUdharPayment = async (
    udharId: string,
    amountReceived: number,
    method: 'Cash' | 'Card' | 'Digital',
    noteUpdate?: string,
  ): Promise<UdharRecord | null> => {
    if (!session) return null;
    const target = udharRecords.find((u) => u.id === udharId);
    if (!target) return null;

    const addAmt = Math.max(0, Math.round(amountReceived));
    if (addAmt <= 0) return target;

    const nextPaid = Math.min(target.totalAmount, target.paidAmount + addAmt);
    const nextBalance = Math.max(0, target.totalAmount - nextPaid);
    const nextStatus: UdharRecord['status'] =
      nextBalance === 0 ? 'paid' : nextPaid > 0 ? 'partial' : 'pending';
    const nextNotes = noteUpdate !== undefined ? noteUpdate.trim() : target.notes;
    const nowIso = new Date().toISOString();

    const paymentUpdates = {
      paidAmount: nextPaid,
      balanceAmount: nextBalance,
      status: nextStatus,
      lastRecoveryMethod: method,
      notes: nextNotes,
    };

    if (session.mode === 'firebase') {
      try {
        setSyncState('syncing');
        await persistUdharPayment(store.id, udharId, paymentUpdates);
        setPendingSyncCount(readOfflineOutbox(store.id).length);
        setSyncState('synced');
      } catch {
        enqueueOfflineMutation(store.id, {
          id: `pay-${udharId}-${Date.now()}`,
          kind: 'udhar_payment',
          createdAtIso: nowIso,
          storeId: store.id,
          udharId,
          updates: paymentUpdates,
        });
        setPendingSyncCount(readOfflineOutbox(store.id).length);
        setLastBackupLabel('Saved offline · Will sync when reconnected');
        setSyncState('local');
      }
    } else {
      setPendingSyncCount(0);
      setLastBackupLabel('All local changes saved');
    }

    const updatedRecord: UdharRecord = {
      ...target,
      paidAmount: nextPaid,
      balanceAmount: nextBalance,
      status: nextStatus,
      lastRecoveryMethod: method,
      notes: nextNotes,
      updatedAtIso: nowIso,
    };

    setUdharRecords((prev) =>
      prev.map((u) => (u.id === udharId ? updatedRecord : u)),
    );
    return updatedRecord;
  };

  const handleRecordCustomerUdharPayment = async (params: {
    customerName: string;
    customerPhone?: string;
    amountReceived: number;
    method: 'Cash' | 'Card' | 'Digital';
    note?: string;
  }): Promise<{ totalApplied: number; remainingOutstanding: number }> => {
    if (!session) return { totalApplied: 0, remainingOutstanding: 0 };
    const nowIso = new Date().toISOString();
    const { updatedRecords, totalApplied, remainingOutstanding } =
      allocateCustomerUdharPayment(udharRecords, {
        ...params,
        nowIso,
      });

    if (updatedRecords.length === 0 || totalApplied <= 0) {
      return { totalApplied: 0, remainingOutstanding };
    }

    if (session.mode === 'firebase') {
      let anyQueuedOffline = false;
      setSyncState('syncing');
      for (const item of updatedRecords) {
        const rec = item.after;
        const paymentUpdates = {
          paidAmount: rec.paidAmount,
          balanceAmount: rec.balanceAmount,
          status: rec.status,
          lastRecoveryMethod: rec.lastRecoveryMethod,
          notes: rec.notes,
        };
        try {
          await persistUdharPayment(store.id, rec.id, paymentUpdates);
        } catch {
          anyQueuedOffline = true;
          enqueueOfflineMutation(store.id, {
            id: `pay-${rec.id}-${Date.now()}`,
            kind: 'udhar_payment',
            createdAtIso: nowIso,
            storeId: store.id,
            udharId: rec.id,
            updates: paymentUpdates,
          });
        }
      }
      setPendingSyncCount(readOfflineOutbox(store.id).length);
      if (anyQueuedOffline) {
        setLastBackupLabel('Saved offline · Will sync when reconnected');
        setSyncState('local');
      } else {
        setSyncState('synced');
      }
    } else {
      setPendingSyncCount(0);
      setLastBackupLabel('All local changes saved');
    }

    const updatedById = new Map(updatedRecords.map((item) => [item.after.id, item.after]));
    setUdharRecords((prev) => prev.map((u) => updatedById.get(u.id) || u));
    return { totalApplied, remainingOutstanding };
  };

  const handleCompleteReturn = async (params: {
    refundMethod: PaymentMethod;
    reason: string;
    restocked: boolean;
    refundTotal: number;
  }): Promise<ReturnRecord> => {
    if (!session) throw new Error('No active session');

    const returnNum = nextSequentialNumber(
      `RET-${new Date().getFullYear()}`,
      returns.map((r) => r.returnNumber),
    );
    const returnId = sanitizeId(`ret-${Date.now()}`);
    const summary = returnCart
      .map((item) => `${item.brandName} (${item.quantity} ${item.selectedUnit})`)
      .join(', ');

    const costTotal = Math.round(
      returnCart.reduce((sum, item) => {
        const prod = products.find((p) => p.id === item.productId);
        if (!prod || !hasCostPrice(prod.buyPrice)) return sum;
        const unitsPerBox = Math.max(1, prod.stripsPerBox * prod.tabsPerStrip);
        const unitCost =
          item.selectedUnit === 'Box'
            ? prod.buyPrice
            : item.selectedUnit === 'Strip'
              ? prod.buyPrice / Math.max(1, prod.stripsPerBox)
              : prod.buyPrice / unitsPerBox;
        return sum + unitCost * item.quantity;
      }, 0),
    );

    const newReturn: ReturnRecord = {
      id: returnId,
      ownerId: session.uid,
      storeId: store.id,
      returnNumber: returnNum,
      branch: store.activeBranch,
      cashierName: session.displayName,
      refundMethod: params.refundMethod,
      reason: params.reason,
      refundTotal: Math.max(0, Math.round(params.refundTotal)),
      costTotal,
      itemCount: Math.max(1, returnCart.length),
      restocked: params.restocked,
      itemsSummary: summary || 'Customer Return',
      createdAtIso: new Date().toISOString(),
    };

    const productUpdates: Array<{
      id: string;
      boxesOnHand: number;
      totalUnitsOnHand: number;
      status: Product['status'];
    }> = [];

    const nextProducts = params.restocked
      ? products.map((p) => {
          const lines = returnCart.filter((r) => r.productId === p.id);
          if (lines.length === 0) return p;

          const unitsPerBox = Math.max(1, p.stripsPerBox * p.tabsPerStrip);
          const unitsToRestore = lines.reduce((acc, line) => {
            const perUnit =
              line.selectedUnit === 'Box'
                ? unitsPerBox
                : line.selectedUnit === 'Strip'
                  ? p.tabsPerStrip
                  : 1;
            return acc + line.quantity * perUnit;
          }, 0);

          const nextUnits = p.totalUnitsOnHand + unitsToRestore;
          const nextBoxes = Math.floor(nextUnits / unitsPerBox);
          const nextStatus = evaluateProductStatus({
            ...p,
            boxesOnHand: nextBoxes,
            totalUnitsOnHand: nextUnits,
          });

          productUpdates.push({
            id: p.id,
            boxesOnHand: nextBoxes,
            totalUnitsOnHand: nextUnits,
            status: nextStatus,
          });

          return {
            ...p,
            boxesOnHand: nextBoxes,
            totalUnitsOnHand: nextUnits,
            status: nextStatus,
          };
        })
      : products;

    if (session.mode === 'firebase') {
      try {
        setSyncState('syncing');
        await persistReturnAndRestock(newReturn, productUpdates);
        setPendingSyncCount(readOfflineOutbox(store.id).length);
        setSyncState('synced');
      } catch {
        enqueueOfflineMutation(store.id, {
          id: newReturn.id,
          kind: 'return_complete',
          createdAtIso: newReturn.createdAtIso,
          ret: newReturn,
          productUpdates,
        });
        setPendingSyncCount(readOfflineOutbox(store.id).length);
        setLastBackupLabel('Saved offline · Will sync when reconnected');
        setSyncState('local');
      }
    } else {
      setPendingSyncCount(0);
      setLastBackupLabel('All local changes saved');
    }

    setProducts(nextProducts);
    setReturns((prev) => [newReturn, ...prev]);
    setReturnCart([]);

    await emitAuditNotification({
      title: `Return ${returnNum}: Rs. ${newReturn.refundTotal.toLocaleString()}`,
      description: `${session.displayName} refunded via ${params.refundMethod} (${params.restocked ? 'Restocked' : 'Write-off'}). Reason: ${params.reason}`,
      badgeLabel: 'Return Alert',
      severity: newReturn.refundTotal >= 2000 ? 'warning' : 'info',
    }).catch(() => {});

    return newReturn;
  };

  const handleHoldBill = (discountPct: number, total: number) => {
    if (cart.length === 0) return;
    const now = new Date();
    const label = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    setHeldBills((prev) => [
      { id: `held-${Date.now()}`, createdAt: label, items: cart, discountPct, total },
      ...prev,
    ]);
    setCart([]);
  };

  const handleRestoreBill = (billId: string) => {
    const found = heldBills.find((b) => b.id === billId);
    if (!found) return;
    setCart(found.items);
    setHeldBills((prev) => prev.filter((b) => b.id !== billId));
  };

  const handleAddProduct = async (
    input: Omit<Product, 'id' | 'ownerId' | 'storeId'>,
    mergeExistingId?: string,
  ): Promise<'added' | 'restocked'> => {
    if (!session) return 'added';

    const targetExisting = mergeExistingId
      ? products.find((p) => p.id === mergeExistingId)
      : undefined;

    if (targetExisting) {
      const unitsPerBox = Math.max(1, targetExisting.stripsPerBox * targetExisting.tabsPerStrip);
      const incomingUnits = Math.max(0, input.totalUnitsOnHand);
      const nextUnits = targetExisting.totalUnitsOnHand + incomingUnits;
      const nextBoxes = Math.max(0, Math.floor(nextUnits / unitsPerBox));
      const nextExpiry = input.expiryDate || targetExisting.expiryDate;
      const nextStatus = evaluateProductStatus({
        expiryDate: nextExpiry,
        boxesOnHand: nextBoxes,
        totalUnitsOnHand: nextUnits,
        status: 'ok',
      });

      const patch = {
        boxesOnHand: nextBoxes,
        totalUnitsOnHand: nextUnits,
        status: nextStatus,
        buyPrice: input.buyPrice > 0 ? input.buyPrice : targetExisting.buyPrice,
        retailPrice: input.retailPrice > 0 ? input.retailPrice : targetExisting.retailPrice,
        batchNumber: input.batchNumber || targetExisting.batchNumber,
        expiryDate: nextExpiry,
        department: input.department || targetExisting.department,
      };

      if (session.mode === 'firebase') {
        try {
          setSyncState('syncing');
          await persistProductUpdate(store.id, targetExisting.id, patch);
          setPendingSyncCount(readOfflineOutbox(store.id).length);
          setSyncState('synced');
        } catch {
          enqueueOfflineMutation(store.id, {
            id: `restock-${targetExisting.id}-${Date.now()}`,
            kind: 'product_update',
            createdAtIso: new Date().toISOString(),
            storeId: store.id,
            productId: targetExisting.id,
            updates: patch,
          });
          setPendingSyncCount(readOfflineOutbox(store.id).length);
          setLastBackupLabel('Restock saved offline · Will sync when reconnected');
          setSyncState('local');
        }
      } else {
        setPendingSyncCount(0);
        setLastBackupLabel('All local changes saved');
      }

      setProducts((prev) =>
        prev.map((p) => (p.id === targetExisting.id ? { ...p, ...patch } : p)),
      );
      return 'restocked';
    }

    const newProduct: Product = {
      ...input,
      status: evaluateProductStatus(input),
      id: sanitizeId(`prod-${Date.now()}`),
      ownerId: session.uid,
      storeId: store.id,
    };
    if (session.mode === 'firebase') {
      try {
        setSyncState('syncing');
        await persistProductCreate(newProduct);
        setPendingSyncCount(readOfflineOutbox(store.id).length);
        setSyncState('synced');
      } catch {
        enqueueOfflineMutation(store.id, {
          id: newProduct.id,
          kind: 'product_create',
          createdAtIso: new Date().toISOString(),
          product: newProduct,
        });
        setPendingSyncCount(readOfflineOutbox(store.id).length);
        setLastBackupLabel('Saved offline · Will sync when reconnected');
        setSyncState('local');
      }
    } else {
      setPendingSyncCount(0);
      setLastBackupLabel('All local changes saved');
    }
    setProducts((prev) => [newProduct, ...prev]);
    return 'added';
  };

  const handleLoadSampleCatalog = async () => {
    if (!session) return;
    const samples = createSampleProductsForCategory(session.uid, store.id, store.category);
    const existingIds = new Set(products.map((p) => p.id));
    const toInsert = samples.filter((s) => !existingIds.has(s.id));
    if (toInsert.length === 0) return;

    if (session.mode === 'firebase') {
      try {
        setSyncState('syncing');
        for (const prod of toInsert) {
          await persistProductCreate(prod);
        }
        setSyncState('synced');
      } catch {
        for (const prod of toInsert) {
          enqueueOfflineMutation(store.id, {
            id: prod.id,
            kind: 'product_create',
            createdAtIso: new Date().toISOString(),
            product: prod,
          });
        }
        setPendingSyncCount(readOfflineOutbox(store.id).length);
        setLastBackupLabel('Starter items queued offline');
        setSyncState('local');
      }
    }
    setProducts((prev) => [...toInsert, ...prev]);
  };

  const handleAdjustProduct = async (
    productId: string,
    updates: Partial<Omit<Product, 'id' | 'ownerId' | 'storeId'>>,
  ) => {
    if (!session) return;
    const existing = products.find((p) => p.id === productId);
    const mergedUpdates = existing
      ? {
          ...updates,
          status: evaluateProductStatus({
            expiryDate: updates.expiryDate ?? existing.expiryDate,
            boxesOnHand: updates.boxesOnHand ?? existing.boxesOnHand,
            totalUnitsOnHand: updates.totalUnitsOnHand ?? existing.totalUnitsOnHand,
            status: updates.status ?? existing.status,
          }),
        }
      : updates;

    if (session.mode === 'firebase') {
      try {
        setSyncState('syncing');
        await persistProductUpdate(store.id, productId, mergedUpdates);
        setPendingSyncCount(readOfflineOutbox(store.id).length);
        setSyncState('synced');
      } catch {
        enqueueOfflineMutation(store.id, {
          id: `upd-${productId}-${Date.now()}`,
          kind: 'product_update',
          createdAtIso: new Date().toISOString(),
          storeId: store.id,
          productId,
          updates: mergedUpdates,
        });
        setPendingSyncCount(readOfflineOutbox(store.id).length);
        setLastBackupLabel('Product edit saved offline · Will sync when reconnected');
        setSyncState('local');
      }
    } else {
      setPendingSyncCount(0);
      setLastBackupLabel('All local changes saved');
    }
    setProducts((prev) =>
      prev.map((p) => (p.id === productId ? { ...p, ...mergedUpdates } : p)),
    );

    if (existing) {
      if (typeof updates.totalUnitsOnHand === 'number') {
        const unitDiff = existing.totalUnitsOnHand - updates.totalUnitsOnHand;
        const dropPct =
          existing.totalUnitsOnHand > 0 ? (unitDiff / existing.totalUnitsOnHand) * 100 : 0;
        const pkg = normalizePackaging(existing.stripsPerBox, existing.tabsPerStrip);
        const boxDrop = unitDiff / pkg.unitsPerBox;
        if (unitDiff > 0 && (dropPct > 20 || boxDrop >= 5)) {
          await emitAuditNotification({
            title: `Sharp Stock Drop: ${existing.brandName}`,
            description: `${session.displayName} reduced stock from ${existing.boxesOnHand} to ${mergedUpdates.boxesOnHand ?? existing.boxesOnHand} boxes (${Math.round(dropPct)}% drop).`,
            badgeLabel: 'Stock Tamper',
            severity: boxDrop >= 10 || dropPct >= 50 ? 'error' : 'warning',
          }).catch(() => {});
        }
      }
      if (typeof updates.retailPrice === 'number' && existing.retailPrice > 0) {
        const priceDropPct =
          ((existing.retailPrice - updates.retailPrice) / existing.retailPrice) * 100;
        if (priceDropPct > 15) {
          await emitAuditNotification({
            title: `Price Drop: ${existing.brandName}`,
            description: `${session.displayName} lowered retail price from Rs. ${existing.retailPrice} to Rs. ${updates.retailPrice} (-${Math.round(priceDropPct)}%).`,
            badgeLabel: 'Stock Tamper',
            severity: priceDropPct >= 35 ? 'error' : 'warning',
          }).catch(() => {});
        }
      }
    }
  };

  const handleDeleteProduct = async (productId: string) => {
    if (!session) return;
    const deletedTarget = products.find((p) => p.id === productId);
    if (session.mode === 'firebase') {
      try {
        setSyncState('syncing');
        await persistProductDelete(store.id, productId);
        setPendingSyncCount(readOfflineOutbox(store.id).length);
        setSyncState('synced');
      } catch {
        enqueueOfflineMutation(store.id, {
          id: `del-${productId}-${Date.now()}`,
          kind: 'product_delete',
          createdAtIso: new Date().toISOString(),
          storeId: store.id,
          productId,
        });
        setPendingSyncCount(readOfflineOutbox(store.id).length);
        setLastBackupLabel('Deletion queued offline · Will sync when reconnected');
        setSyncState('local');
      }
    } else {
      setPendingSyncCount(0);
      setLastBackupLabel('All local changes saved');
    }
    setProducts((prev) => prev.filter((p) => p.id !== productId));
    setCart((prev) => prev.filter((c) => c.productId !== productId));

    if (deletedTarget) {
      await emitAuditNotification({
        title: `Deleted SKU: ${deletedTarget.brandName}`,
        description: `${session.displayName} deleted ${deletedTarget.brandName} (${deletedTarget.boxesOnHand} boxes · Rs. ${deletedTarget.retailPrice}) from catalog.`,
        badgeLabel: 'Deleted SKU',
        severity: 'error',
      }).catch(() => {});
    }
  };

  const handleBulkExcelMigration = async (
    payload: BulkMigrationPayload,
  ): Promise<BulkMigrationResult> => {
    if (!session) {
      return { addedProducts: 0, updatedProducts: 0, addedUdhar: 0, syncedOnline: false };
    }

    const nowMs = Date.now();
    const nowIso = new Date().toISOString();

    const productsToCreate: Product[] = [];
    const productsToUpdateOps: Array<{
      storeId: string;
      productId: string;
      updates: Partial<Omit<Product, 'id' | 'ownerId' | 'storeId'>>;
    }> = [];
    const updatePatchMap = new Map<
      string,
      Partial<Omit<Product, 'id' | 'ownerId' | 'storeId'>>
    >();

    payload.products.forEach((row, idx) => {
      if (row.action === 'update' && row.mergedUpdate) {
        const { id: productId, ...updates } = row.mergedUpdate;
        updatePatchMap.set(productId, updates);
        productsToUpdateOps.push({
          storeId: store.id,
          productId,
          updates,
        });
      } else {
        const newProd: Product = {
          ...row.productInput,
          status: evaluateProductStatus(row.productInput),
          id: sanitizeId(`xl-${nowMs}-${idx}`),
          ownerId: session.uid,
          storeId: store.id,
        };
        productsToCreate.push(newProd);
      }
    });

    const currentYear = new Date().getFullYear();
    const existingNums = udharRecords.map((u) => u.udharNumber);
    const udharToCreate: UdharRecord[] = payload.udharDrafts.map((draft, idx) => {
      const nextNum = nextSequentialNumber(`UDH-${currentYear}`, existingNums);
      existingNums.push(nextNum);
      const status: UdharRecord['status'] =
        draft.balanceAmount <= 0 ? 'paid' : draft.paidAmount > 0 ? 'partial' : 'pending';
      return {
        id: sanitizeId(`udhar-xl-${nowMs}-${idx}`),
        ownerId: session.uid,
        storeId: store.id,
        udharNumber: nextNum,
        invoiceNumber: draft.invoiceNumber,
        branch: store.activeBranch,
        cashierName: session.displayName,
        customerName: draft.customerName,
        customerPhone: draft.customerPhone,
        itemsSummary: draft.itemsSummary,
        totalAmount: draft.totalAmount,
        paidAmount: draft.paidAmount,
        balanceAmount: draft.balanceAmount,
        status,
        lastRecoveryMethod: draft.paidAmount > 0 ? 'Cash' : 'None',
        notes: draft.notes,
        createdAtIso: nowIso,
        updatedAtIso: nowIso,
      };
    });

    let syncedOnline = session.mode !== 'firebase';
    const totalOps =
      productsToCreate.length + productsToUpdateOps.length + udharToCreate.length;

    if (session.mode === 'firebase' && totalOps > 0) {
      try {
        setSyncState('syncing');
        await persistBulkMigration({
          productsToCreate,
          productsToUpdate: productsToUpdateOps,
          udharToCreate,
          onProgress: payload.onProgress,
        });
        syncedOnline = true;
        setSyncState('synced');
      } catch {
        syncedOnline = false;
        for (const p of productsToCreate) {
          enqueueOfflineMutation(store.id, {
            id: p.id,
            kind: 'product_create',
            createdAtIso: nowIso,
            product: p,
          });
        }
        for (const op of productsToUpdateOps) {
          enqueueOfflineMutation(store.id, {
            id: `xl-upd-${op.productId}-${nowMs}`,
            kind: 'product_update',
            createdAtIso: nowIso,
            storeId: op.storeId,
            productId: op.productId,
            updates: op.updates,
          });
        }
        for (const u of udharToCreate) {
          enqueueOfflineMutation(store.id, {
            id: u.id,
            kind: 'udhar_create',
            createdAtIso: nowIso,
            udhar: u,
          });
        }
        setPendingSyncCount(readOfflineOutbox(store.id).length);
        setLastBackupLabel('Excel import queued offline · Will sync when online');
        setSyncState('local');
      }
    } else if (totalOps > 0) {
      payload.onProgress?.(totalOps, totalOps);
      setLastBackupLabel('Excel pharmacy data saved locally');
    }

    if (productsToCreate.length > 0 || updatePatchMap.size > 0) {
      setProducts((prev) => [
        ...productsToCreate,
        ...prev.map((p) => {
          const patch = updatePatchMap.get(p.id);
          return patch ? { ...p, ...patch } : p;
        }),
      ]);
    }
    if (udharToCreate.length > 0) {
      setUdharRecords((prev) => [...udharToCreate, ...prev]);
    }

    if (totalOps > 0) {
      await emitAuditNotification({
        title: `Excel Shift: ${payload.fileName}`,
        description: `${session.displayName} imported ${productsToCreate.length} new items, restocked ${productsToUpdateOps.length} items, and added ${udharToCreate.length} Udhar accounts from "${payload.sheetName}".`,
        badgeLabel: 'Excel Shift',
        severity: 'info',
      }).catch(() => {});
    }

    return {
      addedProducts: productsToCreate.length,
      updatedProducts: productsToUpdateOps.length,
      addedUdhar: udharToCreate.length,
      syncedOnline,
    };
  };

  const emitAuditNotification = async (params: {
    title: string;
    description: string;
    badgeLabel: string;
    severity: ReminderItem['severity'];
  }) => {
    if (!session) return;
    const nowIso = new Date().toISOString();
    const rem: ReminderItem = {
      id: sanitizeId(`audit-${Date.now()}-${Math.floor(Math.random() * 10000)}`),
      ownerId: session.uid,
      storeId: store.id,
      title: params.title.slice(0, 120),
      description: params.description.slice(0, 240),
      badgeLabel: params.badgeLabel.slice(0, 40),
      severity: params.severity,
      resolved: false,
    };
    if (session.mode === 'firebase') {
      try {
        await persistReminderCreate(rem);
      } catch {
        enqueueOfflineMutation(store.id, {
          id: `rem-${rem.id}`,
          kind: 'reminder_create',
          createdAtIso: nowIso,
          reminder: rem,
        });
        setPendingSyncCount(readOfflineOutbox(store.id).length);
      }
    }
    setReminders((prev) => [rem, ...prev]);
  };

  const handleCreateReorderReminder = async (product: Product) => {
    if (!session) return;
    const exists = reminders.some((r) => r.title.includes(product.brandName) && !r.resolved);
    if (exists) return;
    const nowIso = new Date().toISOString();
    const rem: ReminderItem = {
      id: sanitizeId(`rem-${Date.now()}-${Math.floor(Math.random() * 1000)}`),
      ownerId: session.uid,
      storeId: store.id,
      title: `Reorder ${product.brandName}`,
      description: `Only ${product.boxesOnHand} Boxes left · Batch #${product.batchNumber}`,
      badgeLabel: 'Reorder',
      severity: 'warning',
      resolved: false,
    };
    if (session.mode === 'firebase') {
      try {
        await persistReminderCreate(rem);
      } catch {
        enqueueOfflineMutation(store.id, {
          id: `rem-${rem.id}`,
          kind: 'reminder_create',
          createdAtIso: nowIso,
          reminder: rem,
        });
        setPendingSyncCount(readOfflineOutbox(store.id).length);
      }
    }
    setReminders((prev) => [rem, ...prev]);
  };

  const handleConfirmPurchaseInvoice = async (
    verifiedTotal: number,
    newCatalogItems: Array<Omit<Product, 'id' | 'ownerId' | 'storeId'>>,
    confirmedDraftOverride?: PurchaseInvoiceDraft,
  ) => {
    if (!session) return;
    const activeDraft = confirmedDraftOverride || invoiceDraft;
    const updatedProducts = [...products];
    const nowIso = new Date().toISOString();
    const queuedUpdates: Array<{ productId: string; patch: Partial<Omit<Product, 'id' | 'ownerId' | 'storeId'>> }> = [];
    const createdProducts: Product[] = [];

    for (const line of activeDraft.lines) {
      if (line.matchedProductId) {
        const idx = updatedProducts.findIndex((p) => p.id === line.matchedProductId);
        if (idx >= 0) {
          const target = updatedProducts[idx];
          const unitsPerBox = Math.max(1, target.stripsPerBox * target.tabsPerStrip);
          const nextBoxes = target.boxesOnHand + line.boxes;
          const nextUnits = target.totalUnitsOnHand + line.boxes * unitsPerBox;
          const nextExpiry = line.expiryDate || target.expiryDate;
          const nextStatus = evaluateProductStatus({
            expiryDate: nextExpiry,
            boxesOnHand: nextBoxes,
            totalUnitsOnHand: nextUnits,
            status: 'ok',
          });

          const patch = {
            boxesOnHand: nextBoxes,
            totalUnitsOnHand: nextUnits,
            buyPrice: line.unitCost > 0 ? line.unitCost : target.buyPrice,
            retailPrice: line.retailPrice && line.retailPrice > 0 ? line.retailPrice : target.retailPrice,
            batchNumber: line.batchNumber || target.batchNumber,
            expiryDate: nextExpiry,
            status: nextStatus,
          };

          queuedUpdates.push({ productId: target.id, patch });
          updatedProducts[idx] = { ...target, ...patch };
        }
      }
    }

    const baseTs = Date.now();
    for (let i = 0; i < newCatalogItems.length; i += 1) {
      const item = newCatalogItems[i];
      const created: Product = {
        ...item,
        status: evaluateProductStatus(item),
        id: sanitizeId(`prod-${baseTs}-${i}-${Math.floor(Math.random() * 10000)}`),
        ownerId: session.uid,
        storeId: store.id,
      };
      createdProducts.push(created);
      updatedProducts.unshift(created);
    }

    if (session.mode === 'firebase') {
      try {
        setSyncState('syncing');
        for (const u of queuedUpdates) {
          await persistProductUpdate(store.id, u.productId, u.patch);
        }
        for (const created of createdProducts) {
          await persistProductCreate(created);
        }
        await persistPurchaseInvoiceConfirm({
          ownerId: session.uid,
          storeId: store.id,
          invoice: activeDraft,
          verifiedTotal,
        });
        setPendingSyncCount(readOfflineOutbox(store.id).length);
        setSyncState('synced');
      } catch {
        for (const u of queuedUpdates) {
          enqueueOfflineMutation(store.id, {
            id: `inv-upd-${u.productId}-${Date.now()}`,
            kind: 'product_update',
            createdAtIso: nowIso,
            storeId: store.id,
            productId: u.productId,
            updates: u.patch,
          });
        }
        for (const created of createdProducts) {
          enqueueOfflineMutation(store.id, {
            id: `inv-add-${created.id}`,
            kind: 'product_create',
            createdAtIso: nowIso,
            product: created,
          });
        }
        setPendingSyncCount(readOfflineOutbox(store.id).length);
        setLastBackupLabel('Purchase stock saved offline · Will sync when reconnected');
        setSyncState('local');
      }
    } else {
      setPendingSyncCount(0);
      setLastBackupLabel('All local changes saved');
    }

    setProducts(updatedProducts);
    setInvoiceDraft({ ...activeDraft, status: 'confirmed' });
  };

  const handleAddExpense = async (payload: { title: string; amount: number }) => {
    if (!session) return;
    const nowIso = new Date().toISOString();
    const expense: ExpenseRecord = {
      id: sanitizeId(`exp-${Date.now()}`),
      ownerId: session.uid,
      storeId: store.id,
      title: payload.title,
      amount: Math.round(payload.amount),
      branch: store.activeBranch,
      createdAtIso: nowIso,
    };
    if (session.mode === 'firebase') {
      try {
        setSyncState('syncing');
        await persistExpenseCreate(expense);
        setPendingSyncCount(readOfflineOutbox(store.id).length);
        setSyncState('synced');
      } catch {
        enqueueOfflineMutation(store.id, {
          id: expense.id,
          kind: 'expense_create',
          createdAtIso: nowIso,
          expense,
        });
        setPendingSyncCount(readOfflineOutbox(store.id).length);
        setLastBackupLabel('Expense saved offline · Will sync when reconnected');
        setSyncState('local');
      }
    } else {
      setPendingSyncCount(0);
      setLastBackupLabel('All local changes saved');
    }
    setExpenses((prev) => [expense, ...prev]);
  };

  const handleInviteStaff = async (
    member: Omit<TeamMember, 'id' | 'ownerId' | 'storeId'>,
  ) => {
    if (!session) return;
    const created: TeamMember = {
      ...member,
      id: sanitizeId(`member-${Date.now()}`),
      ownerId: session.uid,
      storeId: store.id,
    };
    if (session.mode === 'firebase') {
      try {
        setSyncState('syncing');
        await persistTeamMemberAdd(created);
        setSyncState('synced');
      } catch {
        setLastBackupLabel('Staff member cached locally');
        setSyncState('local');
      }
    }
    setTeamMembers((prev) => [...prev, created]);
  };

  const handleToggleReminder = async (reminderId: string, resolved: boolean) => {
    if (!session) return;
    const targetRem = reminders.find((r) => r.id === reminderId);
    if (session.mode === 'firebase') {
      try {
        if (reminderId.startsWith('auto-') && targetRem) {
          await persistReminderCreate({ ...targetRem, resolved });
        } else {
          await persistReminderToggle(store.id, reminderId, resolved);
        }
      } catch {
        if (reminderId.startsWith('auto-') && targetRem) {
          enqueueOfflineMutation(store.id, {
            id: `rem-auto-${reminderId}-${resolved}`,
            kind: 'reminder_create',
            createdAtIso: new Date().toISOString(),
            reminder: { ...targetRem, resolved },
          });
        } else {
          enqueueOfflineMutation(store.id, {
            id: `rem-tog-${reminderId}-${resolved}`,
            kind: 'reminder_toggle',
            createdAtIso: new Date().toISOString(),
            storeId: store.id,
            reminderId,
            resolved,
          });
        }
        setPendingSyncCount(readOfflineOutbox(store.id).length);
      }
    }
    setReminders((prev) =>
      prev.map((r) => (r.id === reminderId ? { ...r, resolved } : r)),
    );
  };

  const handleResolveAllReminders = async (ids: string[]) => {
    for (const id of ids) {
      await handleToggleReminder(id, true);
    }
  };

  const handleSwitchBranch = async (branch: string) => {
    if (!session) return;
    if (session.mode === 'firebase') {
      try {
        await persistStoreBranch(store.id, branch);
      } catch {
        setSyncState('local');
      }
    }
    setStore((prev) => ({ ...prev, activeBranch: branch }));
    setStoresList((prev) =>
      prev.map((s) => (s.id === store.id ? { ...s, activeBranch: branch } : s)),
    );
    setSession((prev) => (prev ? { ...prev, branch } : prev));
  };

  const handleSwitchStore = async (targetStoreId: string) => {
    if (!session || targetStoreId === store.id) return;
    setBusinessBusy(true);
    try {
      if (session.mode === 'firebase') {
        const loaded = await loadWorkspaceByStoreId(session.uid, targetStoreId);
        applyLoadedWorkspace(loaded);
        setSession((prev) =>
          prev
            ? {
                ...prev,
                storeId: loaded.store.id,
                branch: loaded.store.activeBranch,
              }
            : prev,
        );
        const queued = readOfflineOutbox(loaded.store.id);
        setPendingSyncCount(queued.length);
        setSyncState('synced');
      } else {
        const target = storesList.find((s) => s.id === targetStoreId);
        if (!target) return;
        const snap = loadOfflineSnapshot(target.id);
        setStore(target);
        setProducts(snap?.products || []);
        setSales(snap?.sales || []);
        setReturns(snap?.returns || []);
        setUdharRecords(snap?.udharRecords || []);
        setExpenses(snap?.expenses || []);
        setTeamMembers(
          snap?.teamMembers ||
            createInitialTeam(
              session.uid,
              target.id,
              session.displayName,
              session.role,
              target.activeBranch,
            ),
        );
        setReminders(snap?.reminders || []);
        setCart([]);
        setReturnCart([]);
        setHeldBills([]);
        setInvoiceDraft(EMPTY_INVOICE_DRAFT);
        setSession((prev) =>
          prev
            ? {
                ...prev,
                storeId: target.id,
                branch: target.activeBranch,
              }
            : prev,
        );
      }
    } finally {
      setBusinessBusy(false);
    }
  };

  const handleCreateStore = async (payload: {
    name: string;
    category: BusinessCategory;
    branch: string;
    loadStarterItems: boolean;
  }) => {
    if (!session) return;
    setBusinessBusy(true);
    try {
      if (session.mode === 'firebase') {
        const loaded = await createAdditionalStore({
          uid: session.uid,
          displayName: session.displayName,
          name: payload.name,
          category: payload.category,
          branch: payload.branch,
          role: session.role,
        });
        let starterProducts: Product[] = loaded.products;
        if (payload.loadStarterItems) {
          starterProducts = createSampleProductsForCategory(
            session.uid,
            loaded.store.id,
            payload.category,
          );
          for (const prod of starterProducts) {
            await persistProductCreate(prod);
          }
        }
        applyLoadedWorkspace({ ...loaded, products: starterProducts });
        setSession((prev) =>
          prev
            ? {
                ...prev,
                storeId: loaded.store.id,
                branch: loaded.store.activeBranch,
              }
            : prev,
        );
        setSyncState('synced');
      } else {
        const newStore = createInitialStore(
          session.uid,
          payload.name,
          payload.category,
          payload.branch,
        );
        newStore.id = sanitizeId(
          `biz-${payload.category.toLowerCase()}-${Date.now().toString(36)}`,
        );
        const nextList = [...storesList, newStore];
        saveStoresRegistry(session.uid, nextList);
        const starterProducts = payload.loadStarterItems
          ? createSampleProductsForCategory(session.uid, newStore.id, payload.category)
          : [];
        const initialTeam = createInitialTeam(
          session.uid,
          newStore.id,
          session.displayName,
          session.role,
          newStore.activeBranch,
        );
        setStoresList(nextList);
        setStore(newStore);
        setProducts(starterProducts);
        setSales([]);
        setReturns([]);
        setExpenses([]);
        setTeamMembers(initialTeam);
        setReminders([]);
        setUdharRecords([]);
        setCart([]);
        setReturnCart([]);
        setHeldBills([]);
        setInvoiceDraft(EMPTY_INVOICE_DRAFT);
        setSession((prev) =>
          prev
            ? {
                ...prev,
                storeId: newStore.id,
                branch: newStore.activeBranch,
              }
            : prev,
        );
      }
    } finally {
      setBusinessBusy(false);
    }
  };

  const handleSyncNow = async () => {
    if (session?.mode === 'firebase') {
      await syncOutboxNow(store.id);
      return;
    }
    setSyncState('syncing');
    await new Promise((r) => setTimeout(r, 350));
    setPendingSyncCount(0);
    setLastBackupLabel('All local records saved · Just now');
    setSyncState('local');
  };

  if (!authReady) {
    return (
      <div className="min-h-screen max-w-md mx-auto flex items-center justify-center bg-light-surface dark:bg-dark-surface border-x border-light-outline-variant dark:border-dark-outline-variant">
        <p className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          Initializing SMARTBIZ...
        </p>
      </div>
    );
  }

  if (!session) {
    return (
      <AuthSetupScreen
        lang={lang}
        isDark={isDark}
        isLoading={authLoading}
        errorMessage={authError}
        onToggleLang={() => setLang((prev) => (prev === 'en' ? 'ur' : 'en'))}
        onToggleTheme={() => setIsDark((prev) => !prev)}
        onGoogleAuthSubmit={handleGoogleAuthSubmit}
        onDemoEnter={handleDemoEnter}
      />
    );
  }

  const activeNotifications = reminders.filter((r) => !r.resolved);
  const unreadNotificationsCount = activeNotifications.length;
  const hasTamperAlert = activeNotifications.some(
    (r) => classifyNotificationCategory(r) === 'tamper',
  );

  return (
    <div className="min-h-screen w-full max-w-md md:max-w-7xl mx-auto flex flex-col md:flex-row bg-light-surface dark:bg-dark-surface border-x border-light-outline-variant dark:border-dark-outline-variant">
      {/* PC Desktop Sidebar Navigation */}
      <aside className="no-print hidden md:flex md:w-64 md:shrink-0 md:flex-col md:justify-between md:sticky md:top-0 md:h-screen bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border-r border-light-outline-variant dark:border-dark-outline-variant p-gutter-md gap-gutter-md">
        <div className="flex flex-col gap-gutter-md">
          <button
            type="button"
            onClick={() => {
              setBusinessModalOpenAdd(false);
              setShowBusinessSwitcher(true);
            }}
            className="w-full text-left flex items-center justify-between gap-gutter-xs p-gutter-xs rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low hover:border-light-primary transition-colors"
          >
            <div className="flex items-center gap-gutter-sm min-w-0">
              <div className="w-10 h-10 rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined text-headline-md" aria-hidden="true">
                  {CATEGORY_ICON[store.category] || 'local_pharmacy'}
                </span>
              </div>
              <div className="min-w-0">
                <p className="font-headline text-title-md text-light-on-surface dark:text-dark-on-surface truncate">
                  {store.name}
                </p>
                <p className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                  {store.category} · {storesList.length} {storesList.length === 1 ? 'Business' : 'Businesses'}
                </p>
              </div>
            </div>
            <span className="material-symbols-outlined text-title-md text-light-primary dark:text-dark-primary shrink-0" aria-hidden="true">
              swap_horiz
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setBusinessModalOpenAdd(true);
              setShowBusinessSwitcher(true);
            }}
            className="w-full min-h-9 px-gutter-sm rounded border border-dashed border-light-primary/60 dark:border-dark-primary/60 text-light-primary dark:text-dark-primary font-label text-label-sm inline-flex items-center justify-center gap-1 hover:bg-light-primary-container/20"
          >
            <span className="material-symbols-outlined text-title-sm" aria-hidden="true">
              add_business
            </span>
            <span>+ Add Business</span>
          </button>

          <BottomNav
            variant="sidebar"
            activeTab={activeTab}
            adminUnlocked={Boolean(adminToken)}
            onSelectTab={(tab) => {
              if (tab === 'inventory') setInventoryFilter('all');
              setActiveTab(tab);
            }}
            lang={lang}
          />
        </div>

        <div className="flex flex-col gap-gutter-sm border-t border-light-outline-variant dark:border-dark-outline-variant pt-gutter-sm">
          <div className="rounded bg-light-surface-container-low dark:bg-dark-surface-container-low p-gutter-sm flex flex-col gap-1">
            <p className="font-label text-label-sm text-light-on-surface dark:text-dark-on-surface">
              PC Billing Shortcuts
            </p>
            <p className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              F2 Search · F4 Scan · F9 Bill
            </p>
          </div>
          <PWAInstallButton />
          {adminToken && (
            <button
              type="button"
              onClick={() => setAdminToken(null)}
              className="min-h-10 px-gutter-sm rounded bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container font-label text-label-sm inline-flex items-center justify-center gap-1"
            >
              <span className="material-symbols-outlined text-title-sm" aria-hidden="true">
                lock
              </span>
              <span>Lock Owner Admin</span>
            </button>
          )}
        </div>
      </aside>

      {/* Main Content Area (Mobile + Desktop) */}
      <div className="flex-1 min-w-0 flex flex-col">
        <AppHeader
          storeName={store.name}
          branchName={store.activeBranch}
          category={store.category}
          storesCount={storesList.length}
          syncState={syncState}
          lang={lang}
          isDark={isDark}
          unreadNotificationsCount={unreadNotificationsCount}
          hasTamperAlert={hasTamperAlert}
          onToggleLang={() => setLang((prev) => (prev === 'en' ? 'ur' : 'en'))}
          onToggleTheme={() => setIsDark((prev) => !prev)}
          onOpenBusinessSwitcher={() => {
            setBusinessModalOpenAdd(false);
            setShowBusinessSwitcher(true);
          }}
          onOpenNotifications={() => setShowNotificationsModal(true)}
          onStatusClick={() => {
            setActiveTab('more');
            setMoreSubTab('team');
          }}
        />

        {activeTab === 'pos' && (
          <PosScannerScreen
            lang={lang}
            storeName={store.name}
            businessCategory={store.category}
            userRole={session.role}
            discountPolicy={discountPolicy}
            products={products}
            sales={sales}
            cart={cart}
            heldBills={heldBills}
            returnCart={returnCart}
            udharRecords={udharRecords}
            unreadNotificationsCount={unreadNotificationsCount}
            onSetCart={setCart}
            onSetReturnCart={setReturnCart}
            onHoldBill={handleHoldBill}
            onRestoreBill={handleRestoreBill}
            onNavigateTab={(tab) => {
              if (tab === 'inventory') setInventoryFilter('all');
              setActiveTab(tab);
            }}
            onOpenAiCameraEntry={() => setShowAiCameraModal(true)}
            onOpenBarcodeStudio={() => {
              setBarcodeStudioProduct(null);
              setShowBarcodeStudio(true);
            }}
            onOpenNotifications={() => setShowNotificationsModal(true)}
            onCompleteSale={handleCompleteSale}
            onEditSale={handleEditSale}
            onCompleteReturn={handleCompleteReturn}
            onCreateManualUdhar={handleCreateManualUdhar}
            onRecordUdharPayment={handleRecordUdharPayment}
            onRecordCustomerUdharPayment={handleRecordCustomerUdharPayment}
          />
        )}

        <Suspense
          fallback={
            <div className="flex-1 flex items-center justify-center p-gutter-lg text-light-on-surface-variant dark:text-dark-on-surface-variant font-body text-body-md">
              Loading module...
            </div>
          }
        >
          {activeTab === 'inventory' && (
            <InventoryCatalogScreen
              key={`${store.id}-${inventoryFilter}`}
              lang={lang}
              businessCategory={store.category}
              products={products}
              initialFilter={inventoryFilter}
              onAddProduct={handleAddProduct}
              onAdjustProduct={handleAdjustProduct}
              onDeleteProduct={handleDeleteProduct}
              onCreateReorderReminder={handleCreateReorderReminder}
              onLoadSampleCatalog={handleLoadSampleCatalog}
              onOpenAiCameraModal={() => setShowAiCameraModal(true)}
              onOpenExcelMigration={() => setShowExcelMigration(true)}
              onOpenBarcodeStudio={(prod) => {
                setBarcodeStudioProduct(prod || null);
                setShowBarcodeStudio(true);
              }}
            />
          )}

          {activeTab === 'invoices' && (
            <InvoiceReaderScreen
              lang={lang}
              products={products}
              draft={invoiceDraft}
              onUpdateDraft={setInvoiceDraft}
              onConfirmStock={handleConfirmPurchaseInvoice}
            />
          )}

          {activeTab === 'more' && (
            <MoreWorkspaceScreen
              lang={lang}
              subTab={moreSubTab}
              onSelectSubTab={setMoreSubTab}
              session={session}
              store={store}
              stores={storesList}
              products={products}
              sales={sales}
              returns={returns}
              expenses={expenses}
              teamMembers={teamMembers}
              reminders={reminders}
              udharRecords={udharRecords}
              pendingSyncCount={pendingSyncCount}
              lastBackupLabel={lastBackupLabel}
              adminToken={adminToken}
              discountPolicy={discountPolicy}
              onUpdateDiscountPolicy={handleUpdateDiscountPolicy}
              onAdminAuthenticated={setAdminToken}
              onAdminLock={() => setAdminToken(null)}
              onSyncNow={handleSyncNow}
              onAddExpense={handleAddExpense}
              onInviteStaff={handleInviteStaff}
              onToggleReminder={handleToggleReminder}
              onNavigateInventoryFilter={(filter) => {
                setInventoryFilter(filter);
                setActiveTab('inventory');
              }}
              onSwitchBranch={handleSwitchBranch}
              onSwitchStore={handleSwitchStore}
              onOpenBusinessSwitcher={(openAdd = false) => {
                setBusinessModalOpenAdd(openAdd);
                setShowBusinessSwitcher(true);
              }}
              onOpenNotifications={() => setShowNotificationsModal(true)}
              onOpenExcelMigration={() => setShowExcelMigration(true)}
              onSignOut={handleSignOut}
            />
          )}

          {showAiCameraModal && (
            <AiCameraMedicineModal
              businessCategory={store.category}
              onSaveProduct={async (productInput) => {
                await handleAddProduct(productInput);
                setShowAiCameraModal(false);
                setActiveTab('inventory');
              }}
              onClose={() => setShowAiCameraModal(false)}
            />
          )}

          {showBarcodeStudio && (
            <BarcodeLabelStudioModal
              storeName={store.name}
              products={products}
              initialProduct={barcodeStudioProduct}
              onSaveProductBarcode={async (productId, nextEan13) => {
                await handleAdjustProduct(productId, { ean13: nextEan13 });
              }}
              onAddCustomProduct={async (productInput) => {
                await handleAddProduct(productInput);
              }}
              onClose={() => {
                setShowBarcodeStudio(false);
                setBarcodeStudioProduct(null);
              }}
            />
          )}

          {showNotificationsModal && (
            <NotificationCenterModal
              reminders={reminders}
              onToggleResolved={(reminderId) => {
                const target = reminders.find((r) => r.id === reminderId);
                if (target) {
                  void handleToggleReminder(reminderId, !target.resolved);
                }
              }}
              onResolveAll={handleResolveAllReminders}
              onNavigateTab={(tab) => {
                if (tab === 'inventory') setInventoryFilter('all');
                setActiveTab(tab);
              }}
              onClose={() => setShowNotificationsModal(false)}
            />
          )}

          {showExcelMigration && (
            <ExcelMigrationModal
              store={store}
              businessCategory={store.category}
              existingProducts={products}
              existingUdhar={udharRecords}
              onRunMigration={handleBulkExcelMigration}
              onClose={() => setShowExcelMigration(false)}
            />
          )}
        </Suspense>

        {showBusinessSwitcher && (
          <BusinessSwitcherModal
            stores={storesList}
            activeStoreId={store.id}
            isBusy={businessBusy}
            initialShowAddForm={businessModalOpenAdd}
            onSwitchStore={handleSwitchStore}
            onCreateStore={handleCreateStore}
            onClose={() => {
              setShowBusinessSwitcher(false);
              setBusinessModalOpenAdd(false);
            }}
          />
        )}

        <OfflineBanner />

        {/* Sticky Bottom Navigation Shell (Mobile only; PC uses left sidebar) */}
        <div className="no-print md:hidden fixed bottom-0 left-0 right-0 z-30 max-w-md mx-auto bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border-t border-x border-light-outline-variant dark:border-dark-outline-variant">
          <BottomNav
            activeTab={activeTab}
            onSelectTab={(tab) => {
              if (tab === 'inventory') setInventoryFilter('all');
              setActiveTab(tab);
            }}
            lang={lang}
          />
        </div>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <SmartBizWorkspace />
    </ErrorBoundary>
  );
}
