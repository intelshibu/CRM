import { useEffect, useMemo, useState } from 'react';
import { Bell, Database, FileDown, FileSpreadsheet, ArrowUpRight } from 'lucide-react';
import { formatCurrency, formatDisplayDate, formatNumber } from '../lib/format';
import { seedSampleOperationsData } from '../lib/firestoreService';
import { exportExecutiveFinancialExcel } from '../lib/excelExport';
import { buildGstSummary } from '../lib/gstSummary';
import { exportExecutiveFinancialPdf } from '../lib/pdfExport';
import { computeSdWithdrawalReminder } from '../lib/sdReminder';
import { CostAnalysisBarChart } from './CostAnalysisBarChart';
import type {
  CurrencyCode,
  EarnestMoney,
  GstPayment,
  InventoryItem,
  Invoice,
  LabourPayment,
  Loan,
  ProjectExpense,
  PurchaseOrder,
  SecurityDeposit,
  VendorBalanceSummary,
  VendorTransaction,
  WorkOrder,
  WorkspaceProfile,
} from '../types/domain';
import type { NavSection } from './Sidebar';

interface OverviewViewProps {
  uid: string;
  userName?: string;
  loading: boolean;
  workspace: WorkspaceProfile | null;
  workOrders: WorkOrder[];
  purchaseOrders: PurchaseOrder[];
  earnestMoney: EarnestMoney[];
  securityDeposits: SecurityDeposit[];
  inventoryItems: InventoryItem[];
  labourPayments: LabourPayment[];
  vendorSummaries: VendorBalanceSummary[];
  vendorTransactions: VendorTransaction[];
  projectExpenses: ProjectExpense[];
  loans: Loan[];
  invoices: Invoice[];
  gstPayments: GstPayment[];
  onNavigate: (section: NavSection) => void;
  readOnly?: boolean;
}

export function OverviewView({
  uid,
  userName,
  loading,
  workspace,
  workOrders,
  purchaseOrders,
  earnestMoney,
  securityDeposits,
  inventoryItems,
  labourPayments,
  vendorSummaries,
  vendorTransactions,
  projectExpenses,
  loans,
  invoices,
  gstPayments,
  onNavigate,
  readOnly = false,
}: OverviewViewProps) {
  const [seeding, setSeeding] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const currency: CurrencyCode = workspace?.currencyCode ?? 'INR';

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const displayName = userName?.trim() || 'User';
  const formattedDate = useMemo(
    () =>
      now.toLocaleDateString('en-IN', {
        weekday: 'long',
        day: '2-digit',
        month: 'long',
        year: 'numeric',
      }),
    [now],
  );
  const formattedTime = useMemo(
    () =>
      now.toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: true,
      }),
    [now],
  );

  const metrics = useMemo(() => {
    const totalContract = workOrders.reduce((s, w) => s + w.contractValue, 0);
    const activeCount = workOrders.filter((w) => w.status === 'Active').length;
    const woPoCount = workOrders.filter((w) => Boolean(w.poNumber)).length;
    const totalPo = purchaseOrders.reduce((s, p) => s + p.poAmount, 0);
    const emdDeposited = earnestMoney.reduce((s, e) => s + e.depositedAmount, 0);
    const emdWithdrawn = earnestMoney.reduce((s, e) => s + e.withdrawnAmount, 0);
    const emdHeld = emdDeposited - emdWithdrawn;
    const sdDeposited = securityDeposits.reduce((s, e) => s + e.securityAmount, 0);
    const sdWithdrawn = securityDeposits
      .filter((e) => e.status === 'Released')
      .reduce((s, e) => s + e.securityAmount, 0);
    const sdHeld = securityDeposits
      .filter((e) => e.status === 'Held')
      .reduce((s, e) => s + e.securityAmount, 0);
    const invValue = inventoryItems.reduce((s, i) => s + i.quantity * i.unitCost, 0);
    const lowStock = inventoryItems.filter((i) => i.quantity <= i.minThreshold).length;
    const labourTotal = labourPayments.reduce((s, l) => s + l.netPaid, 0);
    const vendorPurchased = vendorSummaries.reduce((s, v) => s + v.totalPurchased, 0);
    const vendorPaid = vendorSummaries.reduce((s, v) => s + v.totalPaid, 0);
    const vendorDue = vendorSummaries.reduce((s, v) => s + v.remainingBalance, 0);

    const projectExpensesTotal = projectExpenses.reduce((s, e) => s + e.amount, 0);
    const loanTotal = loans.reduce((s, l) => s + l.loanAmount, 0);
    const loanPaid = loans.reduce((s, l) => s + l.paidAmount, 0);
    const loanRemaining = loanTotal - loanPaid;

    const activeInvoices = invoices.filter((inv) => inv.status !== 'Cancelled');
    const invoiceBilled = activeInvoices.reduce((s, inv) => s + inv.roundedOffTotal, 0);
    const invoicePaid = invoices
      .filter((inv) => inv.status === 'Paid')
      .reduce((s, inv) => s + inv.roundedOffTotal, 0);
    const invoicePending = invoices
      .filter((inv) => inv.status === 'Issued' || inv.status === 'Draft')
      .reduce((s, inv) => s + inv.roundedOffTotal, 0);
    const invoiceGstTotal = activeInvoices.reduce(
      (s, inv) => s + inv.totalCgstAmount + inv.totalSgstAmount,
      0,
    );

    return {
      totalContract,
      activeCount,
      woPoCount,
      totalPo,
      emdDeposited,
      emdWithdrawn,
      emdHeld,
      sdDeposited,
      sdWithdrawn,
      sdHeld,
      invValue,
      lowStock,
      labourTotal,
      vendorPurchased,
      vendorPaid,
      vendorDue,
      projectExpensesTotal,
      loanTotal,
      loanPaid,
      loanRemaining,
      invoiceBilled,
      invoicePaid,
      invoicePending,
      invoiceGstTotal,
    };
  }, [workOrders, purchaseOrders, earnestMoney, securityDeposits, inventoryItems, labourPayments, vendorSummaries, projectExpenses, loans, invoices]);

  const gstTotals = useMemo(
    () =>
      buildGstSummary({
        workOrders,
        invoices,
        vendorTransactions,
        gstPayments,
        invoiceScope: 'ACTIVE',
      }).totals,
    [workOrders, invoices, vendorTransactions, gstPayments],
  );

  const workOrderRollup = useMemo(() => {
    return workOrders.map((wo) => {
      const poSum = purchaseOrders
        .filter((p) => p.workOrderId === wo.id || p.workOrderNo === wo.workOrderNo)
        .reduce((s, p) => s + p.poAmount, 0);
      const emdHeld = earnestMoney
        .filter((e) => e.workOrderId === wo.id || e.workOrderNo === wo.workOrderNo)
        .reduce((s, e) => s + (e.depositedAmount - e.withdrawnAmount), 0);
      const emdWithdrawn = earnestMoney
        .filter((e) => e.workOrderId === wo.id || e.workOrderNo === wo.workOrderNo)
        .reduce((s, e) => s + e.withdrawnAmount, 0);
      const sdHeld = securityDeposits
        .filter(
          (sd) =>
            (sd.workOrderId === wo.id || sd.workOrderNo === wo.workOrderNo) && sd.status === 'Held',
        )
        .reduce((s, sd) => s + sd.securityAmount, 0);
      const labourSum = labourPayments
        .filter((l) => l.workOrderId === wo.id || l.workOrderNo === wo.workOrderNo)
        .reduce((s, l) => s + l.netPaid, 0);
      const expenseSum = projectExpenses
        .filter((ex) => ex.workOrderId === wo.id || ex.workOrderNo === wo.workOrderNo)
        .reduce((s, ex) => s + ex.amount, 0);
      const invoicedSum = invoices
        .filter(
          (inv) =>
            inv.status !== 'Cancelled' &&
            (inv.workOrderId === wo.id || (Boolean(wo.workOrderNo) && inv.workOrderNo === wo.workOrderNo)),
        )
        .reduce((s, inv) => s + inv.roundedOffTotal, 0);

      return {
        wo,
        poSum,
        emdHeld,
        emdWithdrawn,
        sdHeld,
        labourSum,
        expenseSum,
        invoicedSum,
      };
    });
  }, [workOrders, purchaseOrders, earnestMoney, securityDeposits, labourPayments, projectExpenses, invoices]);

  const sortedInvoices = useMemo(
    () =>
      [...invoices].sort((a, b) => {
        const dCmp = b.invoiceDate.localeCompare(a.invoiceDate);
        if (dCmp !== 0) return dCmp;
        return b.invoiceNo.localeCompare(a.invoiceNo);
      }),
    [invoices],
  );

  const sdWithdrawalAlerts = useMemo(() => {
    return securityDeposits
      .filter((sd) => sd.status === 'Held')
      .map((sd) => ({ sd, reminder: computeSdWithdrawalReminder(sd, invoices) }))
      .filter((x) => x.reminder.state === 'due' || x.reminder.state === 'soon')
      .sort((a, b) => (a.reminder.daysRemaining ?? 0) - (b.reminder.daysRemaining ?? 0));
  }, [securityDeposits, invoices]);

  const hasAnyData =
    workOrders.length > 0 ||
    securityDeposits.length > 0 ||
    inventoryItems.length > 0 ||
    vendorSummaries.length > 0 ||
    projectExpenses.length > 0 ||
    loans.length > 0 ||
    invoices.length > 0;

  const handleLoadSample = async () => {
    setSeeding(true);
    try {
      await seedSampleOperationsData(uid, Boolean(workspace));
    } finally {
      setSeeding(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-28 bg-white border border-slate-200 rounded-lg animate-pulse" />
          ))}
        </div>
        <div className="h-72 bg-white border border-slate-200 rounded-lg animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-lg px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold text-slate-900 tracking-tight">
            Welcome, {displayName}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Here is your live financial overview.
          </p>
        </div>
        <div className="sm:text-right">
          <div className="text-xs font-medium text-slate-600">{formattedDate}</div>
          <div className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">
            {formattedTime}
          </div>
        </div>
      </div>

      {!hasAnyData && (
        <div className="bg-white border border-slate-200 rounded-lg p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-slate-900">Your Operations Ledger is Empty</h2>
            <p className="text-sm text-slate-600">
              {readOnly
                ? 'No operational records have been logged yet. Once an Administrator adds work orders, invoices, or expenses, you can review statements and export PDF/Excel reports here.'
                : 'Start by adding your first Work Order, or load realistic sample construction records to preview financial tracking and PDF exports immediately.'}
            </p>
          </div>
          {!readOnly && (
            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={handleLoadSample}
                disabled={seeding}
                className="inline-flex items-center gap-2 px-4 py-2 bg-blue-700 hover:bg-blue-600 disabled:opacity-60 text-white text-sm font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap"
              >
                <Database className="w-4 h-4" />
                <span>{seeding ? 'Loading Sample Data...' : 'Load Sample Operations Data'}</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('work-orders')}
                className="inline-flex items-center gap-2 px-4 py-2 bg-black hover:bg-red-600 text-white text-sm font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap"
              >
                <span>Create Work Order</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* 4-Column Financial Summary Grid */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Total Contract Portfolio</span>
            <span className="font-mono tabular-nums">{metrics.activeCount} Active</span>
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900">
            {formatCurrency(metrics.totalContract, currency)}
          </div>
          <div className="text-xs text-slate-500 font-mono tabular-nums">
            {metrics.woPoCount} P.O. Linked
            {metrics.totalPo > 0 ? ` · ${formatCurrency(metrics.totalPo, currency)}` : ''}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Vendor Remaining Payable</span>
            <span className="font-mono tabular-nums">{vendorSummaries.length} Vendors</span>
          </div>
          <div
            className={`text-2xl font-bold font-mono tabular-nums ${
              metrics.vendorDue > 0 ? 'text-red-700' : 'text-emerald-700'
            }`}
          >
            {formatCurrency(metrics.vendorDue, currency)}
          </div>
          <div className="text-xs text-slate-500 font-mono tabular-nums">
            Paid: {formatCurrency(metrics.vendorPaid, currency)} / Billed:{' '}
            {formatCurrency(metrics.vendorPurchased, currency)}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>EMD & SD Money Held</span>
            <span className="font-mono tabular-nums">
              {earnestMoney.length + securityDeposits.length} Entries
            </span>
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900">
            {formatCurrency(metrics.emdHeld + metrics.sdHeld, currency)}
          </div>
          <div className="text-xs text-slate-500 font-mono tabular-nums">
            EMD Held: {formatCurrency(metrics.emdHeld, currency)} · Security Money Held:{' '}
            {formatCurrency(metrics.sdHeld, currency)}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Labour Paid & Inventory Value</span>
            <span
              className={`font-mono tabular-nums ${
                metrics.lowStock > 0 ? 'text-amber-700 font-medium' : 'text-emerald-700'
              }`}
            >
              {metrics.lowStock} Low Stock
            </span>
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900">
            {formatCurrency(metrics.labourTotal, currency)}
          </div>
          <div className="text-xs text-slate-500 font-mono tabular-nums">
            Site Stock: {formatCurrency(metrics.invValue, currency)} ({inventoryItems.length} SKUs)
          </div>
        </div>
      </section>

      {sdWithdrawalAlerts.length > 0 && (
        <section className="bg-amber-50/90 border border-amber-200 rounded-lg px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <Bell className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div className="text-xs text-amber-950 space-y-0.5">
              <div className="font-semibold">
                SD Money Withdrawal Reminder ({sdWithdrawalAlerts.length}{' '}
                {sdWithdrawalAlerts.length === 1 ? 'entry' : 'entries'} ·{' '}
                {formatCurrency(
                  sdWithdrawalAlerts.reduce((s, x) => s + x.sd.securityAmount, 0),
                  currency,
                )}
                )
              </div>
              <div className="text-amber-900">
                {sdWithdrawalAlerts
                  .slice(0, 3)
                  .map(
                    ({ sd, reminder }) =>
                      `${sd.workOrderNo || sd.poNumber} (${reminder.circleName}, due ${formatDisplayDate(reminder.dueDate)})`,
                  )
                  .join(' · ')}
                {sdWithdrawalAlerts.length > 3 ? ` · +${sdWithdrawalAlerts.length - 3} more` : ''}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('security-deposit')}
            className="inline-flex items-center gap-1 text-xs font-semibold text-amber-900 hover:underline cursor-pointer whitespace-nowrap shrink-0"
          >
            <span>Open SD Money</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </section>
      )}

      {/* Project Expenses, Loans & Invoices Quick Summary */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5 flex items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="text-xs text-slate-500">APDCL Invoices Billed</div>
            <div className="text-xl font-bold font-mono tabular-nums text-slate-900">
              {formatCurrency(metrics.invoiceBilled, currency)}
            </div>
            <div className="text-xs text-slate-500 font-mono tabular-nums">
              Paid: {formatCurrency(metrics.invoicePaid, currency)} · {invoices.length} Invoices
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('invoices')}
            className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline cursor-pointer whitespace-nowrap shrink-0"
          >
            <span>Open APDCL Invoices</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5 flex items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="text-xs text-slate-500">Project Expenses Logged</div>
            <div className="text-xl font-bold font-mono tabular-nums text-slate-900">
              {formatCurrency(metrics.projectExpensesTotal, currency)}
            </div>
            <div className="text-xs text-slate-500 font-mono tabular-nums">
              {projectExpenses.length} Expense Entries
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('expenses')}
            className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline cursor-pointer whitespace-nowrap shrink-0"
          >
            <span>Open Expenses</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5 flex items-center justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <div className="text-xs text-slate-500">
              {gstTotals.gstBalanceDue > 0
                ? 'GST Payable Due'
                : gstTotals.netGst < 0
                  ? 'GST Input Tax Credit (ITC)'
                  : 'GST Payable Due'}
            </div>
            <div
              className={`text-xl font-bold font-mono tabular-nums ${
                gstTotals.gstBalanceDue > 0 ? 'text-red-700' : 'text-emerald-700'
              }`}
            >
              {formatCurrency(
                gstTotals.gstBalanceDue > 0
                  ? gstTotals.gstBalanceDue
                  : gstTotals.netGst < 0
                    ? Math.abs(gstTotals.netGst)
                    : 0,
                currency,
              )}
            </div>
            <div className="text-xs text-slate-500 font-mono tabular-nums">
              Out: {formatCurrency(gstTotals.outputGst, currency)} · In:{' '}
              {formatCurrency(gstTotals.inputGst, currency)} · Paid:{' '}
              {formatCurrency(gstTotals.gstPaid, currency)}
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('gst')}
            className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline cursor-pointer whitespace-nowrap shrink-0"
          >
            <span>Open GST</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </section>

      {/* Cost Analysis Bar Chart */}
      <CostAnalysisBarChart
        currency={currency}
        workOrders={workOrders}
        earnestMoney={earnestMoney}
        securityDeposits={securityDeposits}
        labourPayments={labourPayments}
        projectExpenses={projectExpenses}
        inventoryItems={inventoryItems}
        invoices={invoices}
        vendorTransactions={vendorTransactions}
        gstPayments={gstPayments}
      />

      {/* Work Order Financial Tracking Matrix */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Work Order Financial Tracking Breakdown
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Contract value vs. invoiced amount, earnest money withdrawn, security deposits held, labour paid, and project expenses
            </p>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() =>
                exportExecutiveFinancialExcel({
                  workspace,
                  workOrders,
                  purchaseOrders,
                  earnestMoney,
                  securityDeposits,
                  inventoryItems,
                  labourPayments,
                  vendorSummaries,
                  vendorTransactions,
                  projectExpenses,
                  loans,
                })
              }
              disabled={!hasAnyData}
              className="inline-flex items-center gap-2 px-3.5 py-2 border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
              <span>Export Excel</span>
            </button>
            <button
              type="button"
              onClick={() =>
                exportExecutiveFinancialPdf({
                  workspace,
                  workOrders,
                  purchaseOrders,
                  earnestMoney,
                  securityDeposits,
                  inventoryItems,
                  labourPayments,
                  vendorSummaries,
                  vendorTransactions,
                  projectExpenses,
                  loans,
                })
              }
              disabled={!hasAnyData}
              className="inline-flex items-center gap-2 px-3.5 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap"
            >
              <FileDown className="w-3.5 h-3.5" />
              <span>Export Executive PDF</span>
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                <th className="py-3 px-4 whitespace-nowrap">Work Order & Date</th>
                <th className="py-3 px-4 whitespace-nowrap">P.O. No & Date</th>
                <th className="py-3 px-4">Client Name</th>
                <th className="py-3 px-4 whitespace-nowrap">Status</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Contract Value</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Invoiced</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">EMD Withdrawn</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Security Money Held</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Labour Paid</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Project Exp.</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {workOrderRollup.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-10 px-4 text-center text-sm text-slate-500">
                    No work orders recorded yet. Add a work order to track contract financials.
                  </td>
                </tr>
              ) : (
                workOrderRollup.map(({ wo, emdWithdrawn, sdHeld, labourSum, expenseSum, invoicedSum }) => (
                  <tr key={wo.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="font-mono text-xs font-medium text-blue-700">{wo.workOrderNo}</div>
                      <div className="font-mono text-xs text-slate-500 tabular-nums">
                        {wo.workOrderDate || wo.startDate}
                      </div>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="font-mono text-xs font-medium text-slate-900">
                        {wo.poNumber || '—'}
                      </div>
                      <div className="font-mono text-xs text-slate-500 tabular-nums">
                        {wo.poDate || '—'}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{wo.clientName}</div>
                    </td>
                    <td className="py-3 px-4 text-xs whitespace-nowrap">
                      <span
                        className={
                          wo.status === 'Active'
                            ? 'text-emerald-700 font-medium'
                            : wo.status === 'On Hold'
                            ? 'text-amber-700 font-medium'
                            : wo.status === 'Completed'
                            ? 'text-blue-700 font-medium'
                            : 'text-red-700 font-medium'
                        }
                      >
                        {wo.status}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                      {formatCurrency(wo.contractValue, currency)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-blue-700 font-medium whitespace-nowrap">
                      {formatCurrency(invoicedSum, currency)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {formatCurrency(emdWithdrawn, currency)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {formatCurrency(sdHeld, currency)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {formatCurrency(labourSum, currency)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {formatCurrency(expenseSum, currency)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Invoice Details Section */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Invoice Details</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              GST tax invoices summary — Total GST: {formatCurrency(metrics.invoiceGstTotal, currency)} · Pending (Draft/Issued): {formatCurrency(metrics.invoicePending, currency)}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('invoices')}
            className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline cursor-pointer whitespace-nowrap shrink-0"
          >
            <span>Open APDCL Invoices</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                <th className="py-3 px-4 whitespace-nowrap">Invoice No & Date</th>
                <th className="py-3 px-4">Client Name</th>
                <th className="py-3 px-4 whitespace-nowrap">P.O. / M.B. No</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Taxable Amt</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">GST (CGST + SGST)</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Total Amount</th>
                <th className="py-3 px-4 whitespace-nowrap">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {sortedInvoices.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 px-4 text-center text-sm text-slate-500">
                    No tax invoices created yet. Create an invoice to track billing details here.
                  </td>
                </tr>
              ) : (
                sortedInvoices.map((inv) => {
                  const linkedWo = workOrders.find(
                    (w) =>
                      w.id === inv.workOrderId ||
                      (Boolean(inv.workOrderNo) && w.workOrderNo === inv.workOrderNo),
                  );
                  const gstSum = inv.totalCgstAmount + inv.totalSgstAmount;
                  const statusCls =
                    inv.status === 'Paid'
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : inv.status === 'Issued'
                      ? 'bg-blue-50 text-blue-700 border-blue-200'
                      : inv.status === 'Cancelled'
                      ? 'bg-rose-50 text-rose-700 border-rose-200'
                      : 'bg-slate-100 text-slate-700 border-slate-200';
                  return (
                    <tr key={inv.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-mono text-xs font-medium text-blue-700">
                          {inv.invoiceNo}
                        </div>
                        <div className="font-mono text-xs text-slate-500 tabular-nums">
                          {formatDisplayDate(inv.invoiceDate)}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900">
                          {linkedWo?.clientName || inv.billedToName}
                        </div>
                        {linkedWo?.clientName && inv.billedToName && (
                          <div className="text-xs text-slate-500">{inv.billedToName}</div>
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-mono text-xs text-slate-800">
                          {inv.poNo ? `P.O.: ${inv.poNo}` : 'P.O.: —'}
                        </div>
                        <div className="font-mono text-xs text-slate-500">
                          {inv.mbNo ? `M.B.: ${inv.mbNo}` : 'M.B.: —'}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {formatCurrency(inv.totalTaxableAmount, currency)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {formatCurrency(gstSum, currency)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                        {formatCurrency(inv.roundedOffTotal, currency)}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded border text-xs font-medium ${statusCls}`}
                        >
                          {inv.status}
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Two-Column Operational Snapshots: Vendor Payables & Low Stock */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden flex flex-col">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Vendor Remaining Balances</h3>
              <p className="text-xs text-slate-500">Outstanding payable after recorded payments</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('vendors')}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline cursor-pointer whitespace-nowrap"
            >
              <span>Open Ledger</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="divide-y divide-slate-100 flex-1">
            {vendorSummaries.length === 0 ? (
              <div className="p-6 text-sm text-slate-500 text-center">No vendor accounts yet.</div>
            ) : (
              vendorSummaries.slice(0, 5).map((v) => (
                <div key={v.vendor.id} className="px-5 py-3 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 truncate">{v.vendor.vendorName}</div>
                    <div className="text-xs text-slate-500 font-mono tabular-nums">
                      Purchased {formatCurrency(v.totalPurchased, currency)} · Paid{' '}
                      {formatCurrency(v.totalPaid, currency)}
                    </div>
                  </div>
                  <div
                    className={`text-sm font-semibold font-mono tabular-nums whitespace-nowrap ${
                      v.remainingBalance > 0 ? 'text-red-700' : 'text-emerald-700'
                    }`}
                  >
                    {formatCurrency(v.remainingBalance, currency)}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden flex flex-col">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Inventory Threshold Watchlist</h3>
              <p className="text-xs text-slate-500">Materials at or below minimum stock levels</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('inventory')}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline cursor-pointer whitespace-nowrap"
            >
              <span>Manage Stock</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="divide-y divide-slate-100 flex-1">
            {inventoryItems.length === 0 ? (
              <div className="p-6 text-sm text-slate-500 text-center">No inventory items tracked yet.</div>
            ) : (
              [...inventoryItems]
                .sort((a, b) => a.quantity - a.minThreshold - (b.quantity - b.minThreshold))
                .slice(0, 5)
                .map((item) => {
                  const isOut = item.quantity <= 0;
                  const isLow = item.quantity <= item.minThreshold;
                  return (
                    <div key={item.id} className="px-5 py-3 flex items-center justify-between gap-4">
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-slate-900 truncate">{item.name}</div>
                        <div className="text-xs text-slate-500 font-mono tabular-nums">
                          {item.sku} · Min {formatNumber(item.minThreshold)} {item.unit}
                        </div>
                      </div>
                      <div className="text-right whitespace-nowrap">
                        <div className="text-sm font-mono tabular-nums font-semibold text-slate-900">
                          {formatNumber(item.quantity)} {item.unit}
                        </div>
                        <div
                          className={`text-xs font-medium ${
                            isOut ? 'text-red-700' : isLow ? 'text-amber-700' : 'text-emerald-700'
                          }`}
                        >
                          {isOut ? 'Out of Stock' : isLow ? 'Low Stock' : 'Nominal'}
                        </div>
                      </div>
                    </div>
                  );
                })
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
