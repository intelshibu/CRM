/**
 * Firestore Security Rules Test Specification (Dirty Dozen Adversarial Suite)
 * Documents expected PERMISSION_DENIED outcomes against firestore.rules.
 */

export interface DirtyDozenCase {
  id: number;
  name: string;
  collection: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  expected: 'PERMISSION_DENIED';
  payload?: Record<string, unknown>;
}

export const DIRTY_DOZEN_CASES: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Unauthenticated create on workOrders',
    collection: 'workOrders',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { workOrderNo: 'WO-001', ownerId: 'anon' },
  },
  {
    id: 2,
    name: 'Unverified email write on workOrders',
    collection: 'workOrders',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { workOrderNo: 'WO-002', emailVerified: false },
  },
  {
    id: 3,
    name: 'Identity spoofing ownerId mismatch on vendors',
    collection: 'vendors',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { ownerId: 'victim_uid', vendorName: 'Spoof Corp' },
  },
  {
    id: 4,
    name: 'Shadow ghost field injection on workOrders',
    collection: 'workOrders',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { workOrderNo: 'WO-003', isAdmin: true },
  },
  {
    id: 5,
    name: 'Path variable ID poisoning (>128 chars or invalid chars)',
    collection: 'workOrders',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { docId: 'invalid$id!@#' },
  },
  {
    id: 6,
    name: 'Orphaned purchaseOrder referencing missing workOrderId',
    collection: 'purchaseOrders',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { workOrderId: 'missing_wo_id', poNumber: 'PO-999' },
  },
  {
    id: 7,
    name: 'Cross-tenant vendorTransaction linking another user vendorId',
    collection: 'vendorTransactions',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { vendorId: 'user_b_vendor_id', txType: 'Payment', amount: 1000 },
  },
  {
    id: 8,
    name: 'Client timestamp forgery on createdAt',
    collection: 'inventoryItems',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { sku: 'CEM-01', createdAt: '2020-01-01T00:00:00Z' },
  },
  {
    id: 9,
    name: 'Earnest money withdrawnAmount exceeding depositedAmount',
    collection: 'earnestMoney',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { depositedAmount: 10000, withdrawnAmount: 25000 },
  },
  {
    id: 10,
    name: 'Mutation of terminal Completed workOrder',
    collection: 'workOrders',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { status: 'Active' },
  },
  {
    id: 11,
    name: 'Value poisoning negative contractValue on update',
    collection: 'workOrders',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { contractValue: -500 },
  },
  {
    id: 12,
    name: 'Unscoped list query across vendorTransactions without ownerId filter',
    collection: 'vendorTransactions',
    operation: 'list',
    expected: 'PERMISSION_DENIED',
  },
];
