# SMARTBIZ Firestore Security Specification

## 1. Data Invariants
1. **Tenant Ownership Isolation**: Every `stores/{storeId}` document and every subcollection document (`products`, `sales`, `purchaseInvoices`, `teamMembers`, `reminders`) MUST carry `ownerId` matching the authenticated verified user's `request.auth.uid`.
2. **Master Gate Sync**: Every write or read on a subcollection under `stores/{storeId}` verifies that the parent `stores/{storeId}` document exists and is owned by `request.auth.uid` (or `isAdmin()`).
3. **PII Isolation**: `/users/{userId}` stores email and account preferences and is strictly restricted to `request.auth.uid == userId && request.auth.token.email_verified == true`.
4. **Immutable Audit & Sales Ledger**: Completed `sales` records cannot be modified or deleted by standard users once recorded.
5. **Terminal State Locking**: Confirmed `purchaseInvoices` (`status == 'confirmed'`) cannot be reverted or modified by standard users.
6. **Temporal Integrity**: All `createdAt` and `updatedAt` timestamps must match `request.time`.

## 2. The Dirty Dozen Adversarial Payloads
1. Unauthenticated read on `/stores/store-1/products/prod-1` -> PERMISSION_DENIED.
2. Unverified email user (`email_verified: false`) attempting to create `/stores/store-1` -> PERMISSION_DENIED.
3. Cross-tenant read/list on `/stores/other-store/products` where `ownerId != request.auth.uid` -> PERMISSION_DENIED.
4. Identity spoofing: user A creating `/stores/store-1` with `ownerId: "user-B"` -> PERMISSION_DENIED.
5. Shadow field injection: creating a product with an extra unknown field `isVerified: true` -> PERMISSION_DENIED.
6. ID poisoning: creating `/stores/store-1/products/invalid$id` or >128 char ID -> PERMISSION_DENIED.
7. Oversized string DoS: `brandName` > 120 characters -> PERMISSION_DENIED.
8. Negative price/stock tampering: `retailPrice: -10` or `boxesOnHand: -5` -> PERMISSION_DENIED.
9. Immutable field overwrite: updating a product's `createdAt` or `ownerId` -> PERMISSION_DENIED.
10. Terminal state bypass: updating a `purchaseInvoice` whose existing `status == 'confirmed'` -> PERMISSION_DENIED.
11. Sales ledger tampering: updating or deleting an existing `/stores/store-1/sales/sale-1` document -> PERMISSION_DENIED.
12. Blanket list scraping: querying `/stores` without `where('ownerId', '==', uid)` -> PERMISSION_DENIED.
