import { useMemo, useState } from 'react';
import { FileDown, FileSpreadsheet } from 'lucide-react';
import { formatCurrency } from '../lib/format';
import {
  exportEarnestMoneyExcel,
  exportExecutiveFinancialExcel,
  exportInventoryExcel,
  exportLabourPaymentsExcel,
  exportLoanExpensesExcel,
  exportLoansExcel,
  exportProjectExpensesExcel,
  exportSecurityDepositsExcel,
  exportVendorLedgerExcel,
  exportWorkOrdersAndPosExcel,
} from '../lib/excelExport';
import {
  exportEarnestMoneyPdf,
  exportExecutiveFinancialPdf,
  exportInventoryPdf,
  exportLabourPaymentsPdf,
  exportLoanExpensesPdf,
  exportLoansPdf,
  exportProjectExpensesPdf,
  exportSecurityDepositsPdf,
  exportVendorLedgerPdf,
  exportWorkOrdersAndPosPdf,
} from '../lib/pdfExport';
import type {
  CurrencyCode,
  EarnestMoney,
  InventoryItem,
  Invoice,
  LabourPayment,
  Loan,
  LoanExpense,
  ProjectExpense,
  PurchaseOrder,
  SecurityDeposit,
  VendorBalanceSummary,
  VendorTransaction,
  WorkOrder,
  WorkspaceProfile,
} from '../types/domain';

interface ReportsViewProps {
  workspace: WorkspaceProfile | null;
  workOrders: WorkOrder[];
  purchaseOrders: PurchaseOrder[];
  earnestMoney: EarnestMoney[];
  securityDeposits: SecurityDeposit[];
  invoices: Invoice[];
  inventoryItems: InventoryItem[];
  labourPayments: LabourPayment[];
  vendorSummaries: VendorBalanceSummary[];
  vendorTransactions: VendorTransaction[];
  projectExpenses: ProjectExpense[];
  loans: Loan[];
  loanExpenses: LoanExpense[];
}

export function ReportsView({
  workspace,
  workOrders,
  purchaseOrders,
  earnestMoney,
  securityDeposits,
  invoices,
  inventoryItems,
  labourPayments,
  vendorSummaries,
  vendorTransactions,
  projectExpenses,
  loans,
  loanExpenses,
}: ReportsViewProps) {
  const currency: CurrencyCode = workspace?.currencyCode ?? 'INR';
  const [woFilter, setWoFilter] = useState('ALL');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [vendorFilter, setVendorFilter] = useState('ALL');

  const scoped = useMemo(() => {
    const wos = woFilter === 'ALL' ? workOrders : workOrders.filter((w) => w.workOrderNo === woFilter);
    const pos = purchaseOrders.filter((p) => {
      if (woFilter !== 'ALL' && p.workOrderNo !== woFilter) return false;
      if (fromDate && p.poDate < fromDate) return false;
      if (toDate && p.poDate > toDate) return false;
      return true;
    });
    const emds = earnestMoney.filter((e) => {
      if (woFilter !== 'ALL' && e.workOrderNo !== woFilter) return false;
      if (fromDate && e.depositDate < fromDate) return false;
      if (toDate && e.depositDate > toDate) return false;
      return true;
    });
    const sds = securityDeposits.filter((sd) => {
      if (woFilter !== 'ALL' && sd.workOrderNo !== woFilter) return false;
      const refDate = sd.cbDate || sd.commencementDate || sd.completionDate;
      if (fromDate && (!refDate || refDate < fromDate)) return false;
      if (toDate && (!refDate || refDate > toDate)) return false;
      return true;
    });
    const inv =
      woFilter === 'ALL'
        ? inventoryItems
        : inventoryItems.filter((i) => i.workOrderNo === woFilter);
    const lab = labourPayments.filter((l) => {
      if (woFilter !== 'ALL' && l.workOrderNo !== woFilter) return false;
      if (fromDate && l.paymentDate < fromDate) return false;
      if (toDate && l.paymentDate > toDate) return false;
      return true;
    });
    const vSums =
      vendorFilter === 'ALL'
        ? vendorSummaries
        : vendorSummaries.filter((v) => v.vendor.id === vendorFilter);
    const vTxs = vendorTransactions.filter((t) => {
      if (vendorFilter !== 'ALL' && t.vendorId !== vendorFilter) return false;
      if (woFilter !== 'ALL' && t.workOrderNo !== woFilter) return false;
      if (fromDate && t.txDate < fromDate) return false;
      if (toDate && t.txDate > toDate) return false;
      return true;
    });

    const exps = projectExpenses.filter((ex) => {
      if (woFilter !== 'ALL' && ex.workOrderNo !== woFilter) return false;
      if (fromDate && ex.expenseDate < fromDate) return false;
      if (toDate && ex.expenseDate > toDate) return false;
      return true;
    });
    const scopedLoans = loans.filter((ln) => {
      if (fromDate && ln.loanDate < fromDate) return false;
      if (toDate && ln.loanDate > toDate) return false;
      return true;
    });
    const scopedLoanExpenses = loanExpenses.filter((le) => {
      if (woFilter !== 'ALL' && le.workOrderNo !== woFilter) return false;
      if (fromDate && le.expenseDate < fromDate) return false;
      if (toDate && le.expenseDate > toDate) return false;
      return true;
    });

    return { wos, pos, emds, sds, inv, lab, vSums, vTxs, exps, scopedLoans, scopedLoanExpenses };
  }, [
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
    loanExpenses,
    woFilter,
    fromDate,
    toDate,
    vendorFilter,
  ]);

  const filterSubtitle = [
    woFilter !== 'ALL' ? `Work Order: ${woFilter}` : 'All Work Orders',
    fromDate || toDate ? `Dates: ${fromDate || 'Start'} to ${toDate || 'Present'}` : 'All Dates',
  ].join(' · ');

  const reports = [
    {
      id: 'executive',
      title: 'Executive Financial & Operations Audit (Complete)',
      description:
        'Consolidated multi-table audit covering Work Orders, P.O. numbers, EMD & SD Money withdrawals, inventory, labour wages, project expenses, loans, and vendor remaining balances.',
      summary: `${scoped.wos.length} WOs · ${scoped.exps.length} Expenses · ${scoped.scopedLoans.length} Loans · ${scoped.vSums.length} Vendors`,
      onExportPdf: () =>
        exportExecutiveFinancialPdf({
          workspace,
          workOrders: scoped.wos,
          purchaseOrders: scoped.pos,
          earnestMoney: scoped.emds,
          securityDeposits: scoped.sds,
          inventoryItems: scoped.inv,
          labourPayments: scoped.lab,
          vendorSummaries: scoped.vSums,
          vendorTransactions: scoped.vTxs,
          projectExpenses: scoped.exps,
          loans: scoped.scopedLoans,
          subtitle: filterSubtitle,
        }),
      onExportExcel: () =>
        exportExecutiveFinancialExcel({
          workspace,
          workOrders: scoped.wos,
          purchaseOrders: scoped.pos,
          earnestMoney: scoped.emds,
          securityDeposits: scoped.sds,
          inventoryItems: scoped.inv,
          labourPayments: scoped.lab,
          vendorSummaries: scoped.vSums,
          vendorTransactions: scoped.vTxs,
          projectExpenses: scoped.exps,
          loans: scoped.scopedLoans,
        }),
    },
    {
      id: 'wo-po',
      title: 'Work Orders & P.O. Register',
      description:
        'Work Order dates, linked P.O. numbers & P.O. dates, contract values, timelines, and statuses.',
      summary: `${scoped.wos.length} Work Orders · ${
        scoped.wos.filter((w) => Boolean(w.poNumber)).length + scoped.pos.length
      } P.O. Numbers`,
      onExportPdf: () => exportWorkOrdersAndPosPdf(workspace, scoped.wos, scoped.pos, filterSubtitle),
      onExportExcel: () => exportWorkOrdersAndPosExcel(workspace, scoped.wos, scoped.pos),
    },
    {
      id: 'emd',
      title: 'Earnest Money (EMD) Deposit & Withdrawal Report',
      description:
        'Tracks EMD instruments against Work Order numbers with deposit dates, withdrawal dates, and remaining held security.',
      summary: `${scoped.emds.length} EMD Entries · Held ${formatCurrency(
        scoped.emds.reduce((s, e) => s + (e.depositedAmount - e.withdrawnAmount), 0),
        currency,
      )}`,
      onExportPdf: () => exportEarnestMoneyPdf(workspace, scoped.emds, filterSubtitle),
      onExportExcel: () => exportEarnestMoneyExcel(workspace, scoped.emds),
    },
    {
      id: 'security-deposit',
      title: 'SD Money Report',
      description:
        'Tracks Work Orders, P.O. numbers, Sub-Division, Commencement/Completion dates, C.B. & MB details, Total Bill Value, and 10% rounded Security Amount.',
      summary: `${scoped.sds.length} SD Money Entries · Held ${formatCurrency(
        scoped.sds
          .filter((e) => e.status === 'Held')
          .reduce((s, e) => s + e.securityAmount, 0),
        currency,
      )}`,
      onExportPdf: () =>
        exportSecurityDepositsPdf(workspace, scoped.sds, filterSubtitle, invoices),
      onExportExcel: () => exportSecurityDepositsExcel(workspace, scoped.sds, invoices),
    },
    {
      id: 'inventory',
      title: 'Inventory Monitoring & Stock Valuation Report',
      description:
        'SKU quantities, reorder thresholds, unit costs, low-stock condition flags, and total site stock valuation.',
      summary: `${scoped.inv.length} SKUs · Value ${formatCurrency(
        scoped.inv.reduce((s, i) => s + i.quantity * i.unitCost, 0),
        currency,
      )}`,
      onExportPdf: () => exportInventoryPdf(workspace, scoped.inv, filterSubtitle),
      onExportExcel: () => exportInventoryExcel(workspace, scoped.inv),
    },
    {
      id: 'labour',
      title: 'Labour Payment Disbursement Register',
      description:
        'Chronological wage register with payment dates, trade, days worked, daily rates, deductions, and net paid.',
      summary: `${scoped.lab.length} Payments · Total ${formatCurrency(
        scoped.lab.reduce((s, l) => s + l.netPaid, 0),
        currency,
      )}`,
      onExportPdf: () => exportLabourPaymentsPdf(workspace, scoped.lab, filterSubtitle),
      onExportExcel: () => exportLabourPaymentsExcel(workspace, scoped.lab),
    },
    {
      id: 'vendors',
      title: 'Vendor Purchases, Payments & Remaining Balance Statement',
      description:
        'Account-wise summary of opening balance, purchases billed, payments done, remaining balance, and chronological transaction rows.',
      summary: `${scoped.vSums.length} Vendors · Due ${formatCurrency(
        scoped.vSums.reduce((s, v) => s + v.remainingBalance, 0),
        currency,
      )}`,
      onExportPdf: () =>
        exportVendorLedgerPdf(
          workspace,
          scoped.vSums,
          scoped.vTxs,
          vendorFilter !== 'ALL' ? scoped.vSums[0]?.vendor.vendorName : undefined,
        ),
      onExportExcel: () => exportVendorLedgerExcel(workspace, scoped.vSums, scoped.vTxs),
    },
    {
      id: 'expenses',
      title: 'Project Expense Register',
      description:
        'Work-order linked and general project expenses with categories, payees, voucher numbers, and payment modes.',
      summary: `${scoped.exps.length} Expenses · Total ${formatCurrency(
        scoped.exps.reduce((s, e) => s + e.amount, 0),
        currency,
      )}`,
      onExportPdf: () => exportProjectExpensesPdf(workspace, scoped.exps, filterSubtitle, workOrders),
      onExportExcel: () => exportProjectExpensesExcel(workspace, scoped.exps, workOrders),
    },
    {
      id: 'loans',
      title: 'Loans & Repayment Register',
      description:
        'Borrower names, loan amounts, dates, custom fields, paid dates, payment details, and remaining balances.',
      summary: `${scoped.scopedLoans.length} Loans · Outstanding ${formatCurrency(
        scoped.scopedLoans.reduce((s, l) => s + (l.loanAmount - l.paidAmount), 0),
        currency,
      )}`,
      onExportPdf: () => exportLoansPdf(workspace, scoped.scopedLoans, filterSubtitle),
      onExportExcel: () => exportLoansExcel(workspace, scoped.scopedLoans),
    },
    {
      id: 'loan-expenses',
      title: 'Expenses from Loan Amount Report',
      description:
        'Tracks transportation, material purchase, vehicle fare, hydra fare, labour payment, EMD, fuel, food, personal, and misc expenses spent from each loan amount with running remaining balances and summaries by loan and payment type.',
      summary: `${scoped.scopedLoanExpenses.length} Expenses · Spent ${formatCurrency(
        scoped.scopedLoanExpenses.reduce((s, e) => s + e.amount, 0),
        currency,
      )} · Remaining Pool ${formatCurrency(
        loans.reduce((s, l) => s + l.loanAmount, 0) -
          loanExpenses.reduce((s, e) => s + e.amount, 0),
        currency,
      )}`,
      onExportPdf: () =>
        exportLoanExpensesPdf(
          workspace,
          loans,
          scoped.scopedLoanExpenses,
          filterSubtitle,
          loanExpenses,
        ),
      onExportExcel: () =>
        exportLoanExpensesExcel(workspace, loans, scoped.scopedLoanExpenses, loanExpenses),
    },
  ];

  return (
    <div className="space-y-6">
      {/* Scope Filters */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Automated PDF & Excel Report Generator
            </h2>
            <p className="text-xs text-slate-500">
              Filter by Work Order, Vendor, or Date Range before exporting formatted PDF or Excel (.xlsx) reports.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setWoFilter('ALL');
              setVendorFilter('ALL');
              setFromDate('');
              setToDate('');
            }}
            className="text-xs font-medium text-blue-700 hover:underline cursor-pointer self-start sm:self-auto"
          >
            Reset Filters
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Work Order Scope</label>
            <select
              value={woFilter}
              onChange={(e) => setWoFilter(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md bg-white"
            >
              <option value="ALL">All Work Orders</option>
              {workOrders.map((w) => (
                <option key={w.id} value={w.workOrderNo}>
                  {w.workOrderNo} — {w.title}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Vendor Scope</label>
            <select
              value={vendorFilter}
              onChange={(e) => setVendorFilter(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md bg-white"
            >
              <option value="ALL">All Vendors</option>
              {vendorSummaries.map((s) => (
                <option key={s.vendor.id} value={s.vendor.id}>
                  {s.vendor.vendorName}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">From Date</label>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">To Date</label>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-md"
            />
          </div>
        </div>
      </div>

      {/* Report List */}
      <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-200">
        {reports.map((rep) => (
          <div
            key={rep.id}
            className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-slate-50/60 transition-colors"
          >
            <div className="space-y-1 max-w-2xl">
              <h3 className="text-sm font-semibold text-slate-900">{rep.title}</h3>
              <p className="text-xs text-slate-600 leading-relaxed">{rep.description}</p>
              <div className="text-xs font-mono tabular-nums text-slate-500 pt-0.5">{rep.summary}</div>
            </div>
            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={rep.onExportExcel}
                className="inline-flex items-center justify-center gap-2 px-3.5 py-2 border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
                <span>Download Excel</span>
              </button>
              <button
                type="button"
                onClick={rep.onExportPdf}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap"
              >
                <FileDown className="w-3.5 h-3.5" />
                <span>Download PDF</span>
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
