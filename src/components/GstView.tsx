import { useMemo, useState } from 'react';
import { FileDown, FileSpreadsheet, Search } from 'lucide-react';
import { exportGstReportExcel } from '../lib/excelExport';
import { formatCurrency } from '../lib/format';
import { buildGstSummary, type GstInvoiceScope } from '../lib/gstSummary';
import { exportGstReportPdf } from '../lib/pdfExport';
import type {
  CurrencyCode,
  Invoice,
  VendorTransaction,
  WorkOrder,
  WorkspaceProfile,
} from '../types/domain';

interface GstViewProps {
  workspace: WorkspaceProfile | null;
  workOrders: WorkOrder[];
  invoices: Invoice[];
  vendorTransactions: VendorTransaction[];
}

type DetailTab = 'ALL' | 'OUTPUT' | 'INPUT';

export function GstView({
  workspace,
  workOrders,
  invoices,
  vendorTransactions,
}: GstViewProps) {
  const currency: CurrencyCode = workspace?.currencyCode ?? 'INR';
  const [projectFilter, setProjectFilter] = useState<string>('ALL');
  const [invoiceScope, setInvoiceScope] = useState<GstInvoiceScope>('ACTIVE');
  const [search, setSearch] = useState('');
  const [detailTab, setDetailTab] = useState<DetailTab>('ALL');

  const projectOptions = useMemo(() => {
    const keys = new Set<string>();
    workOrders.forEach((wo) => {
      if (wo.workOrderNo.trim()) keys.add(wo.workOrderNo.trim());
    });
    invoices.forEach((inv) => {
      if (inv.workOrderNo.trim()) keys.add(inv.workOrderNo.trim());
    });
    vendorTransactions.forEach((tx) => {
      if (tx.txType === 'Purchase' && tx.workOrderNo.trim()) {
        keys.add(tx.workOrderNo.trim());
      }
    });
    const list = Array.from(keys)
      .sort()
      .map((woNo) => {
        const wo = workOrders.find((w) => w.workOrderNo.trim() === woNo);
        return {
          key: woNo,
          label: wo ? `${woNo} — ${wo.title}` : woNo,
        };
      });
    const hasUnallocated =
      invoices.some((inv) => inv.status !== 'Cancelled' && !inv.workOrderNo.trim()) ||
      vendorTransactions.some((tx) => tx.txType === 'Purchase' && !tx.workOrderNo.trim());
    if (hasUnallocated) {
      list.push({ key: 'UNALLOCATED', label: 'General / Unallocated' });
    }
    return list;
  }, [workOrders, invoices, vendorTransactions]);

  const summary = useMemo(
    () =>
      buildGstSummary({
        workOrders,
        invoices,
        vendorTransactions,
        invoiceScope,
        projectFilter,
        search,
      }),
    [workOrders, invoices, vendorTransactions, invoiceScope, projectFilter, search],
  );

  const { rows, outputInvoices, inputPurchases, totals } = summary;
  const hasAnyData = rows.length > 0;
  const selectedProjectLabel =
    projectFilter === 'ALL'
      ? 'All Projects'
      : (projectOptions.find((p) => p.key === projectFilter)?.label ?? projectFilter);

  const exportSubtitle = `${selectedProjectLabel} · ${
    invoiceScope === 'ISSUED_PAID' ? 'Issued & Paid Invoices' : 'All Active Invoices (Excl. Cancelled)'
  }`;

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Output GST (Invoices)</div>
          <div className="text-xl font-bold font-mono tabular-nums text-blue-700 mt-1">
            {formatCurrency(totals.outputGst, currency)}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-1">
            CGST {formatCurrency(totals.outputCgst, currency)} + SGST{' '}
            {formatCurrency(totals.outputSgst, currency)}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Input GST (Vendor Purchases 18%)</div>
          <div className="text-xl font-bold font-mono tabular-nums text-amber-700 mt-1">
            {formatCurrency(totals.inputGst, currency)}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-1">
            Base {formatCurrency(totals.inputBase, currency)} · {totals.purchaseCount} Bill(s)
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">
            {totals.netGst > 0
              ? 'Net GST Payable (Out − In)'
              : totals.netGst < 0
                ? 'Net Input Tax Credit (ITC)'
                : 'Net GST Position'}
          </div>
          <div
            className={`text-xl font-bold font-mono tabular-nums mt-1 ${
              totals.netGst > 0
                ? 'text-red-700'
                : totals.netGst < 0
                  ? 'text-emerald-700'
                  : 'text-slate-900'
            }`}
          >
            {formatCurrency(Math.abs(totals.netGst), currency)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {totals.netGst > 0
              ? 'Output GST exceeds Input GST'
              : totals.netGst < 0
                ? 'Available credit carried forward'
                : 'Output GST equals Input GST'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Projects with GST Activity</div>
          <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {rows.length}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {totals.invoiceCount} Invoice(s) · {totals.purchaseCount} Purchase Bill(s)
          </div>
        </div>
      </div>

      {/* Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search project, invoice, vendor..."
              className="pl-9 pr-3 py-1.5 text-sm border border-slate-200 rounded-md w-60"
            />
          </div>

          <select
            value={projectFilter}
            onChange={(e) => setProjectFilter(e.target.value)}
            aria-label="Filter by project"
            className="px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white text-slate-700 max-w-xs"
          >
            <option value="ALL">All Projects ({projectOptions.length})</option>
            {projectOptions.map((p) => (
              <option key={p.key} value={p.key}>
                {p.label}
              </option>
            ))}
          </select>

          <div className="inline-flex items-center p-1 bg-slate-100 rounded-md">
            {(
              [
                { id: 'ACTIVE', label: 'All Active Invoices' },
                { id: 'ISSUED_PAID', label: 'Issued & Paid Only' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setInvoiceScope(opt.id)}
                className={`px-3 py-1 text-xs font-medium rounded cursor-pointer whitespace-nowrap ${
                  invoiceScope === opt.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            disabled={!hasAnyData}
            onClick={() => exportGstReportExcel(workspace, summary)}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
            <span>Export Excel</span>
          </button>
          <button
            type="button"
            disabled={!hasAnyData}
            onClick={() => exportGstReportPdf(workspace, summary, exportSubtitle)}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap"
          >
            <FileDown className="w-3.5 h-3.5" />
            <span>Export GST PDF</span>
          </button>
        </div>
      </div>

      {/* Section 1: Project-wise Input vs Output GST Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Project-wise Input & Output GST Summary
            </h3>
            <p className="text-xs text-slate-500">
              Input GST from Vendor Ledger purchases (18%) vs Output GST from Tax Invoices (CGST + SGST)
            </p>
          </div>
          <span className="text-xs text-slate-500 whitespace-nowrap">
            Net GST = Output GST − Input GST
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                <th className="py-3 px-4">Project / Work Order</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Input Base Value</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Input GST (18%)</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Output Taxable</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Output CGST</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Output SGST</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Total Output GST</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Net GST (Out − In)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 px-4 text-center text-slate-500">
                    No GST records found for this selection. Add vendor purchases or tax invoices to view Input and Output GST.
                  </td>
                </tr>
              ) : (
                rows.map((r) => (
                  <tr
                    key={r.key}
                    className={`hover:bg-slate-50/70 transition-colors ${
                      projectFilter === r.key ? 'bg-blue-50/40' : ''
                    }`}
                  >
                    <td className="py-3 px-4">
                      <button
                        type="button"
                        onClick={() => setProjectFilter(projectFilter === r.key ? 'ALL' : r.key)}
                        className="text-left font-medium text-slate-900 hover:text-blue-700 cursor-pointer"
                      >
                        {r.workOrderNo}
                      </button>
                      <div className="text-xs text-slate-500 truncate max-w-xs">
                        {r.projectTitle}
                        {r.clientName ? ` · ${r.clientName}` : ''}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {formatCurrency(r.inputBase, currency)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-amber-700 font-medium whitespace-nowrap">
                      {formatCurrency(r.inputGst, currency)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {formatCurrency(r.outputTaxable, currency)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {formatCurrency(r.outputCgst, currency)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {formatCurrency(r.outputSgst, currency)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-blue-700 font-medium whitespace-nowrap">
                      {formatCurrency(r.outputGst, currency)}
                    </td>
                    <td
                      className={`py-3 px-4 text-right font-mono tabular-nums font-bold whitespace-nowrap ${
                        r.netGst > 0
                          ? 'text-red-700'
                          : r.netGst < 0
                            ? 'text-emerald-700'
                            : 'text-slate-600'
                      }`}
                    >
                      {formatCurrency(r.netGst, currency)}
                      <div className="text-[10px] font-sans font-medium text-slate-500">
                        {r.netGst > 0 ? 'Payable' : r.netGst < 0 ? 'ITC Credit' : 'Nil'}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            {rows.length > 0 && (
              <tfoot>
                <tr className="bg-slate-50 border-t border-slate-200 text-xs font-semibold text-slate-900">
                  <td className="py-3 px-4">Totals ({rows.length} Project{rows.length === 1 ? '' : 's'})</td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                    {formatCurrency(totals.inputBase, currency)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-amber-700 whitespace-nowrap">
                    {formatCurrency(totals.inputGst, currency)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                    {formatCurrency(totals.outputTaxable, currency)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                    {formatCurrency(totals.outputCgst, currency)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                    {formatCurrency(totals.outputSgst, currency)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-blue-700 whitespace-nowrap">
                    {formatCurrency(totals.outputGst, currency)}
                  </td>
                  <td
                    className={`py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap ${
                      totals.netGst > 0
                        ? 'text-red-700'
                        : totals.netGst < 0
                          ? 'text-emerald-700'
                          : 'text-slate-900'
                    }`}
                  >
                    {formatCurrency(totals.netGst, currency)}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>

      {/* Detail Tabs */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="inline-flex items-center p-1 bg-slate-200/70 rounded-md">
          {(
            [
              { id: 'ALL', label: 'All GST Entries' },
              { id: 'OUTPUT', label: `Output GST — Invoices (${outputInvoices.length})` },
              { id: 'INPUT', label: `Input GST — Purchases (${inputPurchases.length})` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setDetailTab(t.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded cursor-pointer whitespace-nowrap ${
                detailTab === t.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Output GST Detail Table (Tax Invoices) */}
      {(detailTab === 'ALL' || detailTab === 'OUTPUT') && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900">
              Output GST Register (Project Tax Invoices)
            </h3>
            <p className="text-xs text-slate-500">
              CGST and SGST collected across active project invoices
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                  <th className="py-3 px-4 whitespace-nowrap">Date</th>
                  <th className="py-3 px-4 whitespace-nowrap">Invoice No</th>
                  <th className="py-3 px-4 whitespace-nowrap">Work Order</th>
                  <th className="py-3 px-4">Billed To</th>
                  <th className="py-3 px-4 whitespace-nowrap">Status</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Taxable Amt</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">CGST</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">SGST</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Output GST</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Invoice Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {outputInvoices.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-8 px-4 text-center text-slate-500">
                      No matching tax invoices found.
                    </td>
                  </tr>
                ) : (
                  outputInvoices.map((inv) => {
                    const invGst = inv.totalCgstAmount + inv.totalSgstAmount;
                    return (
                      <tr key={inv.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="py-3 px-4 font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                          {inv.invoiceDate}
                        </td>
                        <td className="py-3 px-4 font-mono text-xs text-slate-900 font-medium whitespace-nowrap">
                          {inv.invoiceNo}
                        </td>
                        <td className="py-3 px-4 font-mono text-xs text-blue-700 whitespace-nowrap">
                          {inv.workOrderNo || 'Unallocated'}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-700">
                          <div className="font-medium text-slate-900">{inv.billedToName}</div>
                          {inv.billedToGstin && (
                            <div className="font-mono text-[11px] text-slate-500">
                              GSTIN: {inv.billedToGstin}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-xs font-medium text-slate-600 whitespace-nowrap">
                          {inv.status}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {formatCurrency(inv.totalTaxableAmount, currency)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                          {formatCurrency(inv.totalCgstAmount, currency)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                          {formatCurrency(inv.totalSgstAmount, currency)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-blue-700 font-medium whitespace-nowrap">
                          {formatCurrency(invGst, currency)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                          {formatCurrency(inv.totalInvoiceValue, currency)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
              {outputInvoices.length > 0 && (
                <tfoot>
                  <tr className="bg-slate-50 border-t border-slate-200 text-xs font-semibold text-slate-900">
                    <td colSpan={5} className="py-3 px-4">
                      Output GST Totals ({outputInvoices.length} Invoices)
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                      {formatCurrency(totals.outputTaxable, currency)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                      {formatCurrency(totals.outputCgst, currency)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                      {formatCurrency(totals.outputSgst, currency)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-blue-700 whitespace-nowrap">
                      {formatCurrency(totals.outputGst, currency)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                      {formatCurrency(totals.outputTotal, currency)}
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      )}

      {/* Input GST Detail Table (Vendor Purchases) */}
      {(detailTab === 'ALL' || detailTab === 'INPUT') && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900">
              Input GST Register (Vendor Purchases — 18% GST)
            </h3>
            <p className="text-xs text-slate-500">
              Base value and 18% GST recorded on purchase bills in the Vendor Ledger
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                  <th className="py-3 px-4 whitespace-nowrap">Date</th>
                  <th className="py-3 px-4 whitespace-nowrap">Bill / Ref No</th>
                  <th className="py-3 px-4 whitespace-nowrap">Work Order</th>
                  <th className="py-3 px-4">Vendor</th>
                  <th className="py-3 px-4">Description</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Base Value</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Input GST (18%)</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Total Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {inputPurchases.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 px-4 text-center text-slate-500">
                      No matching vendor purchase entries found.
                    </td>
                  </tr>
                ) : (
                  inputPurchases.map((tx) => (
                    <tr key={tx.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-4 font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                        {tx.txDate}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-900 font-medium whitespace-nowrap">
                        {tx.referenceNo}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-blue-700 whitespace-nowrap">
                        {tx.workOrderNo || 'Unallocated'}
                      </td>
                      <td className="py-3 px-4 font-medium text-slate-900">{tx.vendorName}</td>
                      <td className="py-3 px-4 text-xs text-slate-600 max-w-xs truncate">
                        {tx.description || '—'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {formatCurrency(tx.baseAmount, currency)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-amber-700 font-medium whitespace-nowrap">
                        {formatCurrency(tx.gstAmount, currency)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                        {formatCurrency(tx.amount, currency)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              {inputPurchases.length > 0 && (
                <tfoot>
                  <tr className="bg-slate-50 border-t border-slate-200 text-xs font-semibold text-slate-900">
                    <td colSpan={5} className="py-3 px-4">
                      Input GST Totals ({inputPurchases.length} Purchase Bills)
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                      {formatCurrency(totals.inputBase, currency)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-amber-700 whitespace-nowrap">
                      {formatCurrency(totals.inputGst, currency)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                      {formatCurrency(totals.inputTotal, currency)}
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
