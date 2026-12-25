import { useEffect, useMemo, useRef, useState } from 'react';
import { Bell, FileDown, MailCheck, Menu, X } from 'lucide-react';
import {
  listWorkspaceMembers,
  reloadCurrentUser,
  sendVerificationForCurrentUser,
  signOutAccount,
  subscribeAuthSession,
  type AppUser,
} from './lib/authSession';
import type { WorkspaceMember } from './types/domain';
import { IS_MARIADB_MODE } from './lib/backendConfig';
import {
  filterOperationsByAllowedClients,
  filterOperationsByOperatorAssignments,
  isClientRestrictedOperator,
} from './lib/clientAccess';
import { useOperationsData } from './lib/firestoreService';
import { notifyOperationsRefresh } from './lib/mariadbClient';
import { formatCurrency, formatDisplayDate } from './lib/format';
import { exportExecutiveFinancialPdf } from './lib/pdfExport';
import { computeSdWithdrawalReminder } from './lib/sdReminder';
import {
  clearSessionActivity,
  getLastSessionActivity,
  IDLE_TIMEOUT_MS,
  recordSessionActivity,
  setAutoLogoutNotice,
} from './lib/sessionTimeout';
import { AuthGate } from './components/AuthGate';
import { BankAccountsView } from './components/BankAccountsView';
import { DatabaseView } from './components/DatabaseView';
import { EarnestMoneyView } from './components/EarnestMoneyView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { GstView } from './components/GstView';
import { IncomeTaxView } from './components/IncomeTaxView';
import { InventoryView } from './components/InventoryView';
import { InvoicesView } from './components/InvoicesView';
import { LabourCessView } from './components/LabourCessView';
import { LabourPaymentsView } from './components/LabourPaymentsView';
import { LoansView } from './components/LoansView';
import { OfficialDocumentsView } from './components/OfficialDocumentsView';
import { OverviewView } from './components/OverviewView';
import { ExpensesView } from './components/ExpensesView';
import { ProjectExpensesView } from './components/ProjectExpensesView';
import { ReportsView } from './components/ReportsView';
import { SecurityDepositView } from './components/SecurityDepositView';
import { SettingsView } from './components/SettingsView';
import { Sidebar, type NavSection } from './components/Sidebar';
import { VendorLedgerView } from './components/VendorLedgerView';
import { WorkOrdersView } from './components/WorkOrdersView';
import type { VendorBalanceSummary } from './types/domain';

const SECTION_META: Record<NavSection, { title: string; breadcrumb: string }> = {
  overview: { title: 'Dashboard', breadcrumb: 'Workspace / Dashboard' },
  'work-orders': { title: 'Work Orders & P.O. Ledger', breadcrumb: 'Workspace / Work Orders & P.O.' },
  invoices: { title: 'APDCL Invoices', breadcrumb: 'Workspace / APDCL Invoices' },
  'earnest-money': { title: 'Earnest Money Withdrawals', breadcrumb: 'Workspace / Earnest Money (EMD)' },
  'security-deposit': { title: 'SD Money', breadcrumb: 'Workspace / SD Money' },
  inventory: { title: 'Inventory Monitoring', breadcrumb: 'Workspace / Inventory Monitor' },
  labour: { title: 'Labour Payment Register', breadcrumb: 'Workspace / Labour Payments' },
  vendors: { title: 'Vendor Purchases & Balances', breadcrumb: 'Workspace / Vendor Ledger' },
  gst: { title: 'GST Details', breadcrumb: 'Workspace / GST Details' },
  'income-tax': { title: 'Income Tax', breadcrumb: 'Workspace / Income Tax' },
  'labour-cess': { title: 'Labour Cess', breadcrumb: 'Workspace / Labour Cess' },
  expenses: { title: 'Project Expense Ledger', breadcrumb: 'Workspace / Project Expenses' },
  'daily-expenses': { title: 'Expenses', breadcrumb: 'Workspace / Expenses' },
  loans: { title: 'Loans & Repayments', breadcrumb: 'Workspace / Loans & Repayments' },
  'bank-accounts': { title: 'Bank Accounts', breadcrumb: 'Workspace / Bank Accounts' },
  documents: { title: 'Firm Official Documents', breadcrumb: 'Workspace / Official Documents' },
  reports: { title: 'Automated PDF & Excel Reports', breadcrumb: 'Workspace / Report Center' },
  database: { title: 'Database Backup & Restore', breadcrumb: 'Workspace / Database Backup' },
  settings: { title: 'Settings', breadcrumb: 'Workspace / Settings' },
};

function DashboardShell() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<AppUser | null>(null);
  const [activeSection, setActiveSection] = useState<NavSection>('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [verificationStatus, setVerificationStatus] = useState<string | null>(null);
  const [sendingVerification, setSendingVerification] = useState(false);
  const [sdBannerDismissed, setSdBannerDismissed] = useState(false);
  const [, setVerificationTick] = useState(0);
  const lastActivityRef = useRef<number>(Date.now());

  useEffect(() => {
    const unsub = subscribeAuthSession((u) => {
      setUser(u);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  // Auto-logout after 10 minutes of inactivity
  useEffect(() => {
    if (!authReady || !user) return;

    const now = Date.now();
    const storedLast = getLastSessionActivity();
    if (storedLast !== null && now - storedLast >= IDLE_TIMEOUT_MS) {
      clearSessionActivity();
      setAutoLogoutNotice('You were automatically signed out after 10 minutes of inactivity.');
      void signOutAccount();
      return;
    }

    lastActivityRef.current = now;
    recordSessionActivity(now);

    let lastWriteAt = now;
    const handleActivity = () => {
      const ts = Date.now();
      lastActivityRef.current = ts;
      if (ts - lastWriteAt >= 5000) {
        lastWriteAt = ts;
        recordSessionActivity(ts);
      }
    };

    const checkIdleLogout = () => {
      const ts = Date.now();
      if (ts - lastActivityRef.current >= IDLE_TIMEOUT_MS) {
        clearSessionActivity();
        setAutoLogoutNotice('You were automatically signed out after 10 minutes of inactivity.');
        void signOutAccount();
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        checkIdleLogout();
      }
    };

    const events: (keyof WindowEventMap)[] = [
      'mousemove',
      'mousedown',
      'keydown',
      'scroll',
      'touchstart',
      'pointerdown',
    ];
    events.forEach((ev) => window.addEventListener(ev, handleActivity, { passive: true }));
    window.addEventListener('focus', checkIdleLogout);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    const intervalId = window.setInterval(checkIdleLogout, 5000);

    return () => {
      events.forEach((ev) => window.removeEventListener(ev, handleActivity));
      window.removeEventListener('focus', checkIdleLogout);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.clearInterval(intervalId);
    };
  }, [authReady, user?.uid]);

  const workspaceUid = user?.workspaceOwnerId || user?.uid;
  const isAdmin = user?.role === 'Administrator';
  const isRestrictedOperator = isClientRestrictedOperator(
    user?.role,
    user?.allowedClients,
    user?.allowedBorrowers,
  );

  useEffect(() => {
    if (
      user &&
      ((!isAdmin && activeSection === 'database') ||
        (isRestrictedOperator && activeSection === 'documents'))
    ) {
      setActiveSection('overview');
    }
  }, [user, isAdmin, isRestrictedOperator, activeSection]);

  useEffect(() => {
    if (IS_MARIADB_MODE && authReady && workspaceUid) {
      notifyOperationsRefresh();
    }
  }, [activeSection, authReady, workspaceUid]);

  const [workspaceOperators, setWorkspaceOperators] = useState<WorkspaceMember[]>([]);
  const [operatorsLoading, setOperatorsLoading] = useState(false);

  useEffect(() => {
    if (!authReady || !workspaceUid || !isAdmin || !user) {
      setWorkspaceOperators([]);
      setOperatorsLoading(false);
      return;
    }
    let cancelled = false;
    setOperatorsLoading(true);
    listWorkspaceMembers(user)
      .then((members) => {
        if (!cancelled) {
          setWorkspaceOperators(members.filter((m) => m.role === 'Operator'));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setWorkspaceOperators([]);
        }
      })
      .finally(() => {
        if (!cancelled) setOperatorsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [authReady, workspaceUid, isAdmin, user]);

  const rawOps = useOperationsData(authReady, workspaceUid);
  const ops = useMemo(() => {
    const operatorIdentity =
      !isAdmin && user ? { uid: user.uid, fullName: user.fullName } : undefined;
    if (isRestrictedOperator && user) {
      return filterOperationsByAllowedClients(
        rawOps,
        user.allowedClients,
        user.allowedBorrowers,
        operatorIdentity,
      );
    }
    if (!isAdmin && operatorIdentity) {
      return filterOperationsByOperatorAssignments(rawOps, operatorIdentity);
    }
    return rawOps;
  }, [rawOps, isRestrictedOperator, isAdmin, user]);

  const vendorSummaries: VendorBalanceSummary[] = useMemo(() => {
    return ops.vendors
      .map((vendor) => {
        const txs = ops.vendorTransactions.filter((t) => t.vendorId === vendor.id);
        const purchaseTxs = txs.filter((t) => t.txType === 'Purchase');
        const totalBasePurchased =
          Math.round(purchaseTxs.reduce((s, t) => s + t.baseAmount, 0) * 100) / 100;
        const totalGstAmount =
          Math.round(purchaseTxs.reduce((s, t) => s + t.gstAmount, 0) * 100) / 100;
        const totalPurchased =
          Math.round(purchaseTxs.reduce((s, t) => s + t.amount, 0) * 100) / 100;
        const totalPaid =
          Math.round(
            txs.filter((t) => t.txType === 'Payment').reduce((s, t) => s + t.amount, 0) * 100,
          ) / 100;
        const remainingBalance =
          Math.round((vendor.openingBalance + totalPurchased - totalPaid) * 100) / 100;
        const sortedDates = txs.map((t) => t.txDate).sort();
        return {
          vendor,
          totalBasePurchased,
          totalGstAmount,
          totalPurchased,
          totalPaid,
          remainingBalance,
          lastTxDate: sortedDates[sortedDates.length - 1] ?? null,
          transactionCount: txs.length,
        };
      })
      .sort((a, b) => b.remainingBalance - a.remainingBalance);
  }, [ops.vendors, ops.vendorTransactions]);

  const lowStockCount = useMemo(
    () => ops.inventoryItems.filter((i) => i.quantity <= i.minThreshold).length,
    [ops.inventoryItems],
  );

  const sdWithdrawalAlerts = useMemo(() => {
    return ops.securityDeposits
      .filter((sd) => sd.status === 'Held')
      .map((sd) => ({ sd, reminder: computeSdWithdrawalReminder(sd, ops.invoices) }))
      .filter((x) => x.reminder.state === 'due' || x.reminder.state === 'soon')
      .sort((a, b) => (a.reminder.daysRemaining ?? 0) - (b.reminder.daysRemaining ?? 0));
  }, [ops.securityDeposits, ops.invoices]);

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="text-sm text-slate-500">Initializing workspace...</div>
      </div>
    );
  }

  if (!user) {
    return <AuthGate />;
  }

  const meta = SECTION_META[activeSection];
  const hasRecords =
    ops.workOrders.length > 0 ||
    ops.invoices.length > 0 ||
    ops.securityDeposits.length > 0 ||
    ops.inventoryItems.length > 0 ||
    ops.vendors.length > 0 ||
    ops.projectExpenses.length > 0 ||
    ops.pettyCashEntries.length > 0 ||
    ops.loans.length > 0;

  return (
    <div className="relative min-h-screen bg-slate-50 flex w-full max-w-full overflow-x-clip">
      <div className="fixed inset-0 z-0 pointer-events-none overflow-hidden" aria-hidden="true">
        <img
          src="/src/assets/images/high_voltage_bg_1797580968896.jpg"
          alt=""
          referrerPolicy="no-referrer"
          className="w-full h-full object-cover opacity-[0.14] saturate-75"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-slate-50/75 via-slate-50/60 to-slate-50/85" />
      </div>

      <div className="relative z-20 shrink-0">
        <Sidebar
          active={activeSection}
          onSelect={setActiveSection}
          user={user}
          userPhotoDataUrl={
            !IS_MARIADB_MODE && user.uid === user.workspaceOwnerId
              ? ops.workspace?.ownerPhotoDataUrl || user.photoDataUrl || ''
              : user.photoDataUrl || ''
          }
          companyName={ops.workspace?.companyName || 'Shiv Enterprise ERP'}
          lowStockCount={lowStockCount}
          sdDueCount={sdWithdrawalAlerts.length}
          onSignOut={() => {
            clearSessionActivity();
            void signOutAccount();
          }}
          mobileOpen={mobileNavOpen}
          onCloseMobile={() => setMobileNavOpen(false)}
        />
      </div>

      <div className="relative z-10 flex-1 min-w-0 max-w-full flex flex-col overflow-x-clip">
        {/* Top Bar Contract: Breadcrumb on left, 1 primary action button on right */}
        <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-[2px] border-b border-slate-200 px-3.5 sm:px-6 py-3 sm:py-3.5 flex items-center justify-between gap-3 sm:gap-8">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-2 -ml-1 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md cursor-pointer shrink-0"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <div className="text-[11px] sm:text-xs text-slate-500 truncate">{meta.breadcrumb}</div>
              <h1 className="text-sm sm:text-base font-bold text-slate-900 tracking-tight truncate">
                {meta.title}
              </h1>
            </div>
          </div>

          <button
            type="button"
            disabled={!hasRecords}
              onClick={() =>
                exportExecutiveFinancialPdf({
                  workspace: ops.workspace,
                  workOrders: ops.workOrders,
                  purchaseOrders: ops.purchaseOrders,
                  earnestMoney: ops.earnestMoney,
                  securityDeposits: ops.securityDeposits,
                  inventoryItems: ops.inventoryItems,
                  labourPayments: ops.labourPayments,
                  vendorSummaries,
                  vendorTransactions: ops.vendorTransactions,
                  projectExpenses: ops.projectExpenses,
                  loans: ops.loans,
                })
              }
            className="inline-flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <FileDown className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Export Audit PDF</span>
            <span className="sm:hidden">Audit PDF</span>
          </button>
        </header>

        <main className="flex-1 p-3.5 sm:p-6 max-w-[1440px] w-full min-w-0 mx-auto space-y-4 sm:space-y-5">
          {!IS_MARIADB_MODE && !user.emailVerified && isAdmin && (
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 text-xs text-amber-900">
                <MailCheck className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold">
                    Email verification required before saving new records
                  </div>
                  <div className="text-amber-800 mt-0.5">
                    {verificationStatus ||
                      `Verify ${user.email || 'your email'} via the verification link or mark it verified in Firebase Authentication to enable writes.`}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={sendingVerification}
                  onClick={async () => {
                    setSendingVerification(true);
                    try {
                      await sendVerificationForCurrentUser();
                      setVerificationStatus(
                        `Verification link sent to ${user.email}. Check your inbox, then click Refresh Status.`,
                      );
                    } catch (err) {
                      setVerificationStatus(
                        err instanceof Error ? err.message : 'Unable to send verification email.',
                      );
                    } finally {
                      setSendingVerification(false);
                    }
                  }}
                  className="px-3 py-1.5 bg-amber-700 hover:bg-amber-600 disabled:opacity-60 text-white text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap"
                >
                  {sendingVerification ? 'Sending...' : 'Send Verification Email'}
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const refreshed = await reloadCurrentUser();
                    if (refreshed) {
                      setUser(refreshed);
                      setVerificationTick((n) => n + 1);
                    }
                  }}
                  className="px-3 py-1.5 border border-amber-300 bg-white hover:bg-amber-100 text-amber-900 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap"
                >
                  Refresh Status
                </button>
              </div>
            </div>
          )}
          {!sdBannerDismissed &&
            sdWithdrawalAlerts.length > 0 &&
            activeSection !== 'overview' &&
            activeSection !== 'security-deposit' && (
              <div className="bg-amber-50/90 border border-amber-200 rounded-lg px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 text-xs text-amber-950">
                  <Bell className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-semibold">
                      SD Money Withdrawal Reminder ({sdWithdrawalAlerts.length}{' '}
                      {sdWithdrawalAlerts.length === 1 ? 'deposit' : 'deposits'} ·{' '}
                      {formatCurrency(
                        sdWithdrawalAlerts.reduce((s, x) => s + x.sd.securityAmount, 0),
                        ops.workspace?.currencyCode ?? 'INR',
                      )}
                      ):{' '}
                    </span>
                    <span className="text-amber-900">
                      {sdWithdrawalAlerts
                        .slice(0, 2)
                        .map(
                          ({ sd, reminder }) =>
                            `${sd.workOrderNo || sd.poNumber} (${reminder.circleName}, due ${formatDisplayDate(reminder.dueDate)})`,
                        )
                        .join(' · ')}
                      {sdWithdrawalAlerts.length > 2
                        ? ` · +${sdWithdrawalAlerts.length - 2} more`
                        : ''}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setActiveSection('security-deposit')}
                    className="px-3 py-1 bg-amber-700 hover:bg-amber-600 text-white text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap"
                  >
                    Review & Withdraw
                  </button>
                  <button
                    type="button"
                    onClick={() => setSdBannerDismissed(true)}
                    className="p-1 text-amber-800 hover:bg-amber-100 rounded cursor-pointer"
                    aria-label="Dismiss reminder"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          {activeSection === 'overview' && (
            <OverviewView
              uid={workspaceUid || user.uid}
              userName={user.fullName.trim() || user.email || undefined}
              loading={ops.loading}
              workspace={ops.workspace}
              workOrders={ops.workOrders}
              purchaseOrders={ops.purchaseOrders}
              earnestMoney={ops.earnestMoney}
              securityDeposits={ops.securityDeposits}
              inventoryItems={ops.inventoryItems}
              labourPayments={ops.labourPayments}
              vendorSummaries={vendorSummaries}
              vendorTransactions={ops.vendorTransactions}
              projectExpenses={ops.projectExpenses}
              loans={ops.loans}
              invoices={ops.invoices}
              gstPayments={ops.gstPayments}
              onNavigate={setActiveSection}
              readOnly={!isAdmin}
            />
          )}

          {activeSection === 'work-orders' && (
            <WorkOrdersView
              uid={workspaceUid || user.uid}
              workspace={ops.workspace}
              workOrders={ops.workOrders}
              operators={workspaceOperators}
              operatorsLoading={operatorsLoading}
              readOnly={!isAdmin}
            />
          )}

          {activeSection === 'invoices' && (
            <InvoicesView
              uid={workspaceUid || user.uid}
              workspace={ops.workspace}
              workOrders={ops.workOrders}
              invoices={ops.invoices}
              projectBills={ops.projectBills}
              bankAccounts={ops.bankAccounts}
              operators={workspaceOperators}
              operatorsLoading={operatorsLoading}
              readOnly={!isAdmin}
            />
          )}

          {activeSection === 'earnest-money' && (
            <EarnestMoneyView
              uid={workspaceUid || user.uid}
              workspace={ops.workspace}
              workOrders={ops.workOrders}
              earnestMoney={ops.earnestMoney}
              operators={workspaceOperators}
              operatorsLoading={operatorsLoading}
              readOnly={!isAdmin}
            />
          )}

          {activeSection === 'security-deposit' && (
            <SecurityDepositView
              uid={workspaceUid || user.uid}
              workspace={ops.workspace}
              workOrders={ops.workOrders}
              purchaseOrders={ops.purchaseOrders}
              securityDeposits={ops.securityDeposits}
              invoices={ops.invoices}
              operators={workspaceOperators}
              operatorsLoading={operatorsLoading}
              readOnly={!isAdmin}
            />
          )}

          {activeSection === 'inventory' && (
            <InventoryView
              uid={workspaceUid || user.uid}
              workspace={ops.workspace}
              inventoryItems={ops.inventoryItems}
              workOrders={ops.workOrders}
              operators={workspaceOperators}
              operatorsLoading={operatorsLoading}
              readOnly={!isAdmin}
            />
          )}

          {activeSection === 'labour' && (
            <LabourPaymentsView
              uid={workspaceUid || user.uid}
              workspace={ops.workspace}
              workOrders={ops.workOrders}
              labourPayments={ops.labourPayments}
              bankAccounts={ops.bankAccounts}
              operators={workspaceOperators}
              operatorsLoading={operatorsLoading}
              readOnly={!isAdmin}
            />
          )}

          {activeSection === 'vendors' && (
            <VendorLedgerView
              uid={workspaceUid || user.uid}
              workspace={ops.workspace}
              vendors={ops.vendors}
              vendorSummaries={vendorSummaries}
              vendorTransactions={ops.vendorTransactions}
              workOrders={ops.workOrders}
              bankAccounts={ops.bankAccounts}
              operators={workspaceOperators}
              operatorsLoading={operatorsLoading}
              readOnly={!isAdmin}
            />
          )}

          {activeSection === 'gst' && (
            <GstView
              uid={workspaceUid || user.uid}
              workspace={ops.workspace}
              workOrders={ops.workOrders}
              invoices={ops.invoices}
              vendors={ops.vendors}
              vendorTransactions={ops.vendorTransactions}
              gstPayments={ops.gstPayments}
              gstTdsReceipts={ops.gstTdsReceipts}
              bankAccounts={ops.bankAccounts}
              operators={workspaceOperators}
              operatorsLoading={operatorsLoading}
              readOnly={!isAdmin}
            />
          )}

          {activeSection === 'income-tax' && (
            <IncomeTaxView
              uid={workspaceUid || user.uid}
              workspace={ops.workspace}
              workOrders={ops.workOrders}
              invoices={ops.invoices}
              incomeTaxRecords={ops.incomeTaxRecords}
              bankAccounts={ops.bankAccounts}
              operators={workspaceOperators}
              operatorsLoading={operatorsLoading}
              readOnly={!isAdmin}
            />
          )}

          {activeSection === 'labour-cess' && (
            <LabourCessView
              uid={workspaceUid || user.uid}
              workspace={ops.workspace}
              workOrders={ops.workOrders}
              invoices={ops.invoices}
              labourCessRecords={ops.labourCessRecords}
              bankAccounts={ops.bankAccounts}
              operators={workspaceOperators}
              operatorsLoading={operatorsLoading}
              readOnly={!isAdmin}
            />
          )}

          {activeSection === 'expenses' && (
            <ProjectExpensesView
              uid={workspaceUid || user.uid}
              workspace={ops.workspace}
              workOrders={ops.workOrders}
              projectExpenses={ops.projectExpenses}
              loans={ops.loans}
              loanExpenses={ops.loanExpenses}
              vendors={ops.vendors}
              vendorTransactions={ops.vendorTransactions}
              bankAccounts={ops.bankAccounts}
              operators={workspaceOperators}
              operatorsLoading={operatorsLoading}
              readOnly={!isAdmin}
            />
          )}

          {activeSection === 'daily-expenses' && (
            <ExpensesView
              uid={workspaceUid || user.uid}
              workspace={ops.workspace}
              pettyCashEntries={ops.pettyCashEntries}
              bankAccounts={ops.bankAccounts}
              loans={ops.loans}
              loanExpenses={ops.loanExpenses}
              operators={workspaceOperators}
              operatorsLoading={operatorsLoading}
              readOnly={!isAdmin}
            />
          )}

          {activeSection === 'loans' && (
            <LoansView
              uid={workspaceUid || user.uid}
              workspace={ops.workspace}
              workOrders={ops.workOrders}
              loans={ops.loans}
              loanExpenses={ops.loanExpenses}
              projectExpenses={ops.projectExpenses}
              vendors={ops.vendors}
              vendorTransactions={ops.vendorTransactions}
              bankAccounts={ops.bankAccounts}
              operators={workspaceOperators}
              operatorsLoading={operatorsLoading}
              readOnly={!isAdmin}
            />
          )}

          {activeSection === 'bank-accounts' && (
            <BankAccountsView
              uid={workspaceUid || user.uid}
              currentUser={user}
              workspace={ops.workspace}
              workOrders={ops.workOrders}
              bankAccounts={ops.bankAccounts}
              bankTransactions={ops.bankTransactions}
              invoices={ops.invoices}
              vendorTransactions={ops.vendorTransactions}
              labourPayments={ops.labourPayments}
              gstPayments={ops.gstPayments}
              incomeTaxRecords={ops.incomeTaxRecords}
              labourCessRecords={ops.labourCessRecords}
              projectExpenses={ops.projectExpenses}
              pettyCashEntries={ops.pettyCashEntries}
              loans={ops.loans}
              loanExpenses={ops.loanExpenses}
              isOperator={!isAdmin}
              readOnly={!isAdmin}
            />
          )}

          {activeSection === 'documents' && (
            <OfficialDocumentsView
              uid={workspaceUid || user.uid}
              workspace={ops.workspace}
              firmDocuments={ops.firmDocuments}
              readOnly={!isAdmin}
            />
          )}

          {activeSection === 'reports' && (
            <ReportsView
              workspace={ops.workspace}
              workOrders={ops.workOrders}
              purchaseOrders={ops.purchaseOrders}
              earnestMoney={ops.earnestMoney}
              securityDeposits={ops.securityDeposits}
              invoices={ops.invoices}
              inventoryItems={ops.inventoryItems}
              labourPayments={ops.labourPayments}
              vendorSummaries={vendorSummaries}
              vendorTransactions={ops.vendorTransactions}
              projectExpenses={ops.projectExpenses}
              loans={ops.loans}
              loanExpenses={ops.loanExpenses}
            />
          )}

          {isAdmin && activeSection === 'database' && (
            <DatabaseView uid={workspaceUid || user.uid} ops={ops} />
          )}

          {activeSection === 'settings' && (
            <SettingsView
              user={user}
              workspace={ops.workspace}
              workOrders={rawOps.workOrders}
              loans={rawOps.loans}
              loanExpenses={rawOps.loanExpenses}
            />
          )}
        </main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <DashboardShell />
    </ErrorBoundary>
  );
}
