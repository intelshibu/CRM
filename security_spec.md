# Security Specification & Payload-First TDD

## 1. Data Invariants
1. **Strict Ownership**: Every document in `workspaces`, `workOrders`, `purchaseOrders`, `earnestMoney`, `inventoryItems`, `labourPayments`, `vendors`, and `vendorTransactions` belongs to a single verified user (`ownerId == request.auth.uid` and `request.auth.token.email_verified == true`).
2. **Referential Integrity**: A `PurchaseOrder`, `EarnestMoney`, or `LabourPayment` cannot be created without a `workOrderId` referencing an existing `WorkOrder` owned by the same user. A `VendorTransaction` cannot be created without a `vendorId` referencing an existing `Vendor` owned by the same user.
3. **Immutable Ownership & Creation Time**: `ownerId` and `createdAt` cannot be modified after creation; `createdAt` and `updatedAt` must match `request.time`.
4. **Terminal State Locking**: Once a `WorkOrder` reaches `Completed` or `Cancelled`, a `PurchaseOrder` reaches `Fulfilled` or `Cancelled`, or an `EarnestMoney` entry reaches `Withdrawn` or `Forfeited`, no further updates are permitted.
5. **Financial Non-Negativity & Bounds**: Monetary amounts (`contractValue`, `poAmount`, `depositedAmount`, `withdrawnAmount`, `unitCost`, `quantity`, `minThreshold`, `daysWorked`, `dailyRate`, `deductions`, `netPaid`, `openingBalance`) must be non-negative numbers, `withdrawnAmount <= depositedAmount`, and `VendorTransaction.amount > 0`.
6. **PII Isolation**: Vendor contact details (`phone`, `contactPerson`) and workspace settings are readable only by their owning user; blanket `isSignedIn()` reads or unscoped `list` queries are forbidden.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Read/Write**: Unauthenticated user attempts `get` or `create` on `/workOrders/wo_1`. Expected: `PERMISSION_DENIED`.
2. **Unverified Email Write**: Signed-in user with `email_verified: false` attempts to create `/workOrders/wo_1`. Expected: `PERMISSION_DENIED`.
3. **Identity Spoofing**: Authenticated user A submits `ownerId: "user_B"` when creating `/vendors/v_1`. Expected: `PERMISSION_DENIED`.
4. **Shadow Ghost Field**: Authenticated user includes `"isAdmin": true` or `"extraField": 123` on `/workOrders/wo_1`. Expected: `PERMISSION_DENIED`.
5. **ID Poisoning**: Authenticated user attempts `create` at `/workOrders/bad$id..with..slash` or 200-char ID. Expected: `PERMISSION_DENIED`.
6. **Orphaned Purchase Order**: User creates `/purchaseOrders/po_1` with `workOrderId: "non_existent_wo"`. Expected: `PERMISSION_DENIED`.
7. **Cross-Tenant Parent Linking**: User A creates `/vendorTransactions/tx_1` referencing `vendorId` owned by User B. Expected: `PERMISSION_DENIED`.
8. **Timestamp Forgery**: User submits `createdAt: Timestamp(2020-01-01)` instead of `request.time`. Expected: `PERMISSION_DENIED`.
9. **Over-Withdrawal Violation**: User creates/updates `/earnestMoney/emd_1` with `withdrawnAmount: 50000` when `depositedAmount: 25000`. Expected: `PERMISSION_DENIED`.
10. **Terminal State Mutation**: User attempts to update `/workOrders/wo_1` after its `status` is `'Completed'`. Expected: `PERMISSION_DENIED`.
11. **Value Poisoning on Update**: User updates `contractValue` on `/workOrders/wo_1` to a negative number `-100` or string `"abc"`. Expected: `PERMISSION_DENIED`.
12. **Unscoped List Query**: User B queries `/vendorTransactions` without `where('ownerId', '==', userB.uid)`. Expected: `PERMISSION_DENIED`.
