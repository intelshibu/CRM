import { useMemo, useState } from 'react';
import { formatCurrency } from '../lib/format';
import { buildGstSummary, getGstProjectKey } from '../lib/gstSummary';
import { round2 } from '../lib/validation';
import type {
  CurrencyCode,
  EarnestMoney,
  GstPayment,
  InventoryItem,
  Invoice,
  LabourPayment,
  ProjectExpense,
  SecurityDeposit,
  VendorTransaction,
  WorkOrder,
} from '../types/domain';

interface BarDatum {
  id: string;
  label: string;
  value: number;
  color: string;
  detail: string;
}

type AnalysisMode = 'overall' | 'expenses';

interface CostAnalysisBarChartProps {
  currency: CurrencyCode;
  workOrders: WorkOrder[];
  earnestMoney: EarnestMoney[];
  securityDeposits: SecurityDeposit[];
  labourPayments: LabourPayment[];
  projectExpenses: ProjectExpense[];
  inventoryItems: InventoryItem[];
  invoices: Invoice[];
  vendorTransactions: VendorTransaction[];
  gstPayments: GstPayment[];
}

const EXPENSE_PALETTE = [
  '#1d4ed8', // blue-700
  '#d97706', // amber-600
  '#059669', // emerald-600
  '#dc2626', // red-600
  '#7c3aed', // violet-600
  '#0891b2', // cyan-600
  '#475569', // slate-600
  '#db2777', // pink-600
];

function formatCompactAxis(value: number, currency: CurrencyCode): string {
  if (!Number.isFinite(value) || value === 0) return '0';
  try {
    return new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', {
      style: 'currency',
      currency,
      notation: 'compact',
      maximumFractionDigits: 1,
    }).format(value);
  } catch {
    if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
    if (value >= 1_000) return `${(value / 1_000).toFixed(0)}k`;
    return String(Math.round(value));
  }
}

function truncateAxisLabel(label: string, maxLen: number): string {
  if (label.length <= maxLen) return label;
  return `${label.slice(0, maxLen - 1)}…`;
}

export function CostAnalysisBarChart({
  currency,
  workOrders,
  earnestMoney,
  securityDeposits,
  labourPayments,
  projectExpenses,
  inventoryItems,
  invoices,
  vendorTransactions,
  gstPayments,
}: CostAnalysisBarChartProps) {
  const [mode, setMode] = useState<AnalysisMode>('overall');
  const [selectedWoId, setSelectedWoId] = useState<string>('ALL');
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const selectedWo = useMemo(
    () => (selectedWoId === 'ALL' ? null : (workOrders.find((w) => w.id === selectedWoId) ?? null)),
    [selectedWoId, workOrders],
  );

  const scopedData = useMemo(() => {
    const gstSummary = buildGstSummary({
      workOrders,
      invoices,
      vendorTransactions,
      gstPayments,
      invoiceScope: 'ACTIVE',
      projectFilter: selectedWo ? getGstProjectKey(selectedWo.workOrderNo) : 'ALL',
    }).totals;

    if (!selectedWo) {
      return {
        contractValue: workOrders.reduce((s, w) => s + w.contractValue, 0),
        billedTotal: gstSummary.outputTotal,
        labourPaid: labourPayments.reduce((s, l) => s + l.netPaid, 0),
        labourCount: labourPayments.length,
        expenses: projectExpenses,
        emdHeld: earnestMoney.reduce(
          (s, e) => s + Math.max(0, e.depositedAmount - e.withdrawnAmount),
          0,
        ),
        emdCount: earnestMoney.length,
        sdHeld: securityDeposits
          .filter((sd) => sd.status === 'Held')
          .reduce((s, sd) => s + sd.securityAmount, 0),
        sdCount: securityDeposits.filter((sd) => sd.status === 'Held').length,
        stockValue: inventoryItems.reduce((s, i) => s + i.quantity * i.unitCost, 0),
        stockCount: inventoryItems.length,
        gst: gstSummary,
      };
    }

    const matchWo = (item: { workOrderId: string; workOrderNo: string }) =>
      item.workOrderId === selectedWo.id ||
      (Boolean(selectedWo.workOrderNo) && item.workOrderNo === selectedWo.workOrderNo);

    const scopedLabour = labourPayments.filter(matchWo);
    const scopedExpenses = projectExpenses.filter(matchWo);
    const scopedEmd = earnestMoney.filter(matchWo);
    const scopedSd = securityDeposits.filter((sd) => matchWo(sd) && sd.status === 'Held');
    const scopedStock = inventoryItems.filter((item) => item.workOrderNo === selectedWo.workOrderNo);

    return {
      contractValue: selectedWo.contractValue,
      billedTotal: gstSummary.outputTotal,
      labourPaid: scopedLabour.reduce((s, l) => s + l.netPaid, 0),
      labourCount: scopedLabour.length,
      expenses: scopedExpenses,
      emdHeld: scopedEmd.reduce(
        (s, e) => s + Math.max(0, e.depositedAmount - e.withdrawnAmount),
        0,
      ),
      emdCount: scopedEmd.length,
      sdHeld: scopedSd.reduce((s, sd) => s + sd.securityAmount, 0),
      sdCount: scopedSd.length,
      stockValue: scopedStock.reduce((s, i) => s + i.quantity * i.unitCost, 0),
      stockCount: scopedStock.length,
      gst: gstSummary,
    };
  }, [
    selectedWo,
    workOrders,
    labourPayments,
    projectExpenses,
    earnestMoney,
    securityDeposits,
    inventoryItems,
    invoices,
    vendorTransactions,
    gstPayments,
  ]);

  const gstPayable = useMemo(
    () => (scopedData.gst.netGst > 0 ? round2(scopedData.gst.netGst) : 0),
    [scopedData.gst.netGst],
  );
  const gstItcCredit = useMemo(
    () => (scopedData.gst.netGst < 0 ? round2(Math.abs(scopedData.gst.netGst)) : 0),
    [scopedData.gst.netGst],
  );

  const bars = useMemo<BarDatum[]>(() => {
    if (mode === 'expenses') {
      const byCategory = new Map<string, { total: number; count: number }>();
      for (const exp of scopedData.expenses) {
        if (exp.amount <= 0) continue;
        const key = exp.category || 'Miscellaneous';
        const cur = byCategory.get(key) ?? { total: 0, count: 0 };
        byCategory.set(key, { total: cur.total + exp.amount, count: cur.count + 1 });
      }
      return Array.from(byCategory.entries())
        .sort((a, b) => b[1].total - a[1].total)
        .map(([category, info], idx) => ({
          id: `cat-${category}`,
          label: category,
          value: info.total,
          color: EXPENSE_PALETTE[idx % EXPENSE_PALETTE.length],
          detail: `${info.count} ${info.count === 1 ? 'entry' : 'entries'}`,
        }));
    }

    const expTotal = scopedData.expenses.reduce((s, e) => s + e.amount, 0);
    const raw: BarDatum[] = [
      {
        id: 'labour',
        label: 'Labour Paid',
        value: scopedData.labourPaid,
        color: '#1d4ed8',
        detail: `${scopedData.labourCount} ${scopedData.labourCount === 1 ? 'payment' : 'payments'}`,
      },
      {
        id: 'expenses',
        label: 'Project Expenses',
        value: expTotal,
        color: '#d97706',
        detail: `${scopedData.expenses.length} ${scopedData.expenses.length === 1 ? 'entry' : 'entries'}`,
      },
      {
        id: 'gst-payable',
        label: 'GST Payable',
        value: gstPayable,
        color: '#7c3aed',
        detail:
          scopedData.gst.gstPaid > 0
            ? `Due ${formatCurrency(scopedData.gst.gstBalanceDue, currency)} · Paid ${formatCurrency(scopedData.gst.gstPaid, currency)}`
            : `Out ${formatCompactAxis(scopedData.gst.outputGst, currency)} − In ${formatCompactAxis(scopedData.gst.inputGst, currency)}`,
      },
      {
        id: 'stock',
        label: 'Site Inventory',
        value: scopedData.stockValue,
        color: '#475569',
        detail: `${scopedData.stockCount} ${scopedData.stockCount === 1 ? 'SKU' : 'SKUs'}`,
      },
      {
        id: 'sd',
        label: 'SD Money Held',
        value: scopedData.sdHeld,
        color: '#059669',
        detail: `${scopedData.sdCount} held`,
      },
      {
        id: 'emd',
        label: 'EMD Held',
        value: scopedData.emdHeld,
        color: '#0891b2',
        detail: `${scopedData.emdCount} ${scopedData.emdCount === 1 ? 'entry' : 'entries'}`,
      },
    ];
    return raw.filter((b) => b.value > 0).sort((a, b) => b.value - a.value);
  }, [mode, scopedData, gstPayable, currency]);

  const totalValue = useMemo(() => bars.reduce((s, b) => s + b.value, 0), [bars]);
  const maxValue = useMemo(() => bars.reduce((m, b) => Math.max(m, b.value), 0), [bars]);

  const directExpensesTotal = useMemo(
    () => round2(scopedData.expenses.reduce((s, e) => s + e.amount, 0)),
    [scopedData.expenses],
  );

  // Total Cost (non-refundable operating outflow): Labour + Project Expenses + Net GST Payable
  const totalCostOutflow = useMemo(
    () => round2(scopedData.labourPaid + directExpensesTotal + gstPayable),
    [scopedData.labourPaid, directExpensesTotal, gstPayable],
  );

  const revenueBase = scopedData.contractValue;
  const netProfitLoss = useMemo(
    () => round2(revenueBase - totalCostOutflow),
    [revenueBase, totalCostOutflow],
  );
  const profitLossPct = revenueBase > 0 ? (netProfitLoss / revenueBase) * 100 : null;
  const costRatioPct = revenueBase > 0 ? (totalCostOutflow / revenueBase) * 100 : null;
  const recoverableDeposits = useMemo(
    () => round2(scopedData.sdHeld + scopedData.emdHeld),
    [scopedData.sdHeld, scopedData.emdHeld],
  );
  const savingsPct = profitLossPct !== null && profitLossPct > 0 ? profitLossPct : null;

  const activeBar = useMemo(
    () => (hoveredId ? (bars.find((b) => b.id === hoveredId) ?? null) : null),
    [hoveredId, bars],
  );

  // SVG chart layout geometry
  const svgW = 620;
  const svgH = 270;
  const padLeft = 68;
  const padRight = 20;
  const padTop = 30;
  const padBottom = 50;
  const plotW = svgW - padLeft - padRight;
  const plotH = svgH - padTop - padBottom;
  const tickCount = 4;
  const axisMax = maxValue > 0 ? maxValue * 1.12 : 1;

  const yTicks = useMemo(
    () =>
      Array.from({ length: tickCount + 1 }, (_, i) => {
        const ratio = i / tickCount;
        const val = axisMax * ratio;
        const y = padTop + plotH - plotH * ratio;
        return { val, y };
      }),
    [axisMax, plotH],
  );

  const barGeometry = useMemo(() => {
    if (bars.length === 0) return [];
    const slotW = plotW / bars.length;
    const barW = Math.min(64, Math.max(22, slotW * 0.56));
    const maxChars = bars.length <= 3 ? 16 : bars.length <= 5 ? 13 : 10;
    return bars.map((bar, idx) => {
      const centerX = padLeft + slotW * idx + slotW / 2;
      const x = centerX - barW / 2;
      const h = Math.max(3, (bar.value / axisMax) * plotH);
      const y = padTop + plotH - h;
      const pct = totalValue > 0 ? (bar.value / totalValue) * 100 : 0;
      return {
        bar,
        centerX,
        x,
        y,
        w: barW,
        h,
        pct,
        axisLabel: truncateAxisLabel(bar.label, maxChars),
      };
    });
  }, [bars, axisMax, plotW, plotH, totalValue]);

  return (
    <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
      <div className="px-6 py-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Cost Analysis & Profitability</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {mode === 'overall'
              ? 'Direct costs, GST payable, recoverable deposits, net savings, and profit/loss margin'
              : 'Breakdown of logged project expenses by category with overall profit/loss summary'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => {
                setMode('overall');
                setHoveredId(null);
              }}
              className={`px-3 py-1.5 rounded font-medium transition-colors cursor-pointer whitespace-nowrap ${
                mode === 'overall'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Cost Mix
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('expenses');
                setHoveredId(null);
              }}
              className={`px-3 py-1.5 rounded font-medium transition-colors cursor-pointer whitespace-nowrap ${
                mode === 'expenses'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Expense Categories
            </button>
          </div>

          <select
            value={selectedWoId}
            onChange={(e) => {
              setSelectedWoId(e.target.value);
              setHoveredId(null);
            }}
            aria-label="Filter cost analysis by client"
            className="w-full sm:w-auto sm:max-w-[240px] min-w-0 px-3 py-1.5 text-xs border border-slate-200 rounded-md bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
          >
            <option value="ALL">All Clients / Projects</option>
            {workOrders.map((wo) => (
              <option key={wo.id} value={wo.id}>
                {wo.clientName || wo.workOrderNo}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Financial Health Strip: Contract Value, Total Cost, GST Payable, Profit/Loss %, Savings */}
      <div className="px-6 py-4 bg-slate-50/70 border-b border-slate-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="space-y-0.5 min-w-0">
          <div className="text-[11px] font-medium text-slate-500">Contract Value</div>
          <div className="text-base font-bold font-mono tabular-nums text-slate-900">
            {formatCurrency(revenueBase, currency)}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-500 truncate">
            Billed: {formatCurrency(scopedData.billedTotal, currency)}
          </div>
        </div>

        <div className="space-y-0.5 min-w-0">
          <div className="text-[11px] font-medium text-slate-500">Total Cost (Outflow)</div>
          <div className="text-base font-bold font-mono tabular-nums text-slate-900">
            {formatCurrency(totalCostOutflow, currency)}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-500 truncate">
            {costRatioPct !== null ? `${costRatioPct.toFixed(1)}% of contract` : 'Labour + Exp. + GST'}
          </div>
        </div>

        <div className="space-y-0.5 min-w-0">
          <div className="text-[11px] font-medium text-slate-500">
            {gstItcCredit > 0 ? 'GST Credit (ITC)' : 'GST Payable Amount'}
          </div>
          <div
            className={`text-base font-bold font-mono tabular-nums ${
              gstItcCredit > 0
                ? 'text-emerald-700'
                : scopedData.gst.gstBalanceDue > 0
                  ? 'text-violet-700'
                  : 'text-slate-900'
            }`}
          >
            {formatCurrency(gstItcCredit > 0 ? gstItcCredit : gstPayable, currency)}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-500 truncate">
            {gstItcCredit > 0
              ? 'Available credit'
              : `Paid: ${formatCurrency(scopedData.gst.gstPaid, currency)} · Due: ${formatCurrency(scopedData.gst.gstBalanceDue, currency)}`}
          </div>
        </div>

        <div className="space-y-0.5 min-w-0">
          <div className="text-[11px] font-medium text-slate-500">
            {netProfitLoss >= 0 ? 'Net Profit / Saving' : 'Net Loss'}
          </div>
          <div
            className={`text-base font-bold font-mono tabular-nums ${
              netProfitLoss >= 0 ? 'text-emerald-700' : 'text-red-700'
            }`}
          >
            {netProfitLoss > 0 ? '+' : netProfitLoss < 0 ? '−' : ''}
            {formatCurrency(Math.abs(netProfitLoss), currency)}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-500 truncate">
            {recoverableDeposits > 0
              ? `EMD+SD Held: ${formatCurrency(recoverableDeposits, currency)}`
              : 'Contract − Total Cost'}
          </div>
        </div>

        <div className="space-y-0.5 min-w-0">
          <div className="text-[11px] font-medium text-slate-500">
            {profitLossPct === null
              ? 'Profit / Loss %'
              : profitLossPct >= 0
                ? 'Profit & Saving %'
                : 'Loss %'}
          </div>
          <div
            className={`text-base font-bold font-mono tabular-nums ${
              profitLossPct === null
                ? 'text-slate-500'
                : profitLossPct >= 0
                  ? 'text-emerald-700'
                  : 'text-red-700'
            }`}
          >
            {profitLossPct !== null
              ? `${profitLossPct > 0 ? '+' : profitLossPct < 0 ? '−' : ''}${Math.abs(profitLossPct).toFixed(1)}%`
              : '—'}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-500 truncate">
            {savingsPct !== null
              ? `Saving rate: ${savingsPct.toFixed(1)}%`
              : profitLossPct !== null && profitLossPct < 0
                ? `Over budget by ${Math.abs(profitLossPct).toFixed(1)}%`
                : 'Add work order value'}
          </div>
        </div>
      </div>

      {totalValue <= 0 ? (
        <div className="p-10 text-center">
          <div className="text-sm font-medium text-slate-700">No cost data available yet</div>
          <p className="text-xs text-slate-500 mt-1">
            {mode === 'expenses'
              ? 'Log project expenses to visualize spending by category.'
              : 'Add labour payments, project expenses, tax invoices, inventory, or deposits to view cost analysis.'}
          </p>
        </div>
      ) : (
        <div className="p-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Interactive Bar Chart */}
          <div className="lg:col-span-7 space-y-3">
            <div className="rounded-md border border-slate-100 bg-slate-50/50 px-4 py-2.5 flex items-center justify-between gap-4 min-h-[44px]">
              {activeBar ? (
                <>
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-xs shrink-0"
                      style={{ backgroundColor: activeBar.color }}
                    />
                    <span className="text-xs font-semibold text-slate-900 truncate">
                      {activeBar.label}
                    </span>
                    <span className="text-[11px] text-slate-500 truncate">
                      ({activeBar.detail})
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 font-mono tabular-nums text-xs">
                    <span className="font-bold text-slate-900">
                      {formatCurrency(activeBar.value, currency)}
                    </span>
                    <span className="text-blue-700 font-semibold">
                      {((activeBar.value / totalValue) * 100).toFixed(1)}%
                    </span>
                  </div>
                </>
              ) : (
                <>
                  <span className="text-xs font-medium text-slate-500">
                    {mode === 'overall' ? 'Total Analyzed' : 'Total Expenses'} ({bars.length}{' '}
                    {bars.length === 1 ? 'category' : 'categories'})
                  </span>
                  <span className="text-xs font-bold font-mono tabular-nums text-slate-900">
                    {formatCurrency(totalValue, currency)}
                  </span>
                </>
              )}
            </div>

            <div className="w-full overflow-x-auto">
              <svg
                viewBox={`0 0 ${svgW} ${svgH}`}
                className="w-full min-w-[440px] h-auto"
                role="img"
                aria-label={mode === 'overall' ? 'Cost mix bar chart' : 'Expense categories bar chart'}
              >
                {/* Horizontal gridlines and Y-axis ticks */}
                {yTicks.map((tick, i) => (
                  <g key={i}>
                    <line
                      x1={padLeft}
                      y1={tick.y}
                      x2={svgW - padRight}
                      y2={tick.y}
                      stroke={i === 0 ? '#cbd5e1' : '#e2e8f0'}
                      strokeWidth={i === 0 ? 1.2 : 1}
                      strokeDasharray={i === 0 ? undefined : '4 4'}
                    />
                    <text
                      x={padLeft - 8}
                      y={tick.y + 4}
                      textAnchor="end"
                      fill="#64748b"
                      fontSize="10.5"
                      fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                    >
                      {formatCompactAxis(tick.val, currency)}
                    </text>
                  </g>
                ))}

                {/* Bars */}
                {barGeometry.map(({ bar, centerX, x, y, w, h, pct, axisLabel }) => {
                  const isHovered = hoveredId === bar.id;
                  const dimmed = hoveredId !== null && !isHovered;
                  return (
                    <g
                      key={bar.id}
                      className="cursor-pointer"
                      onMouseEnter={() => setHoveredId(bar.id)}
                      onMouseLeave={() => setHoveredId(null)}
                    >
                      {/* Hover column hit target */}
                      <rect
                        x={centerX - w / 2 - 8}
                        y={padTop}
                        width={w + 16}
                        height={plotH}
                        fill="transparent"
                      />
                      <rect
                        x={x}
                        y={y}
                        width={w}
                        height={h}
                        rx={4}
                        ry={4}
                        fill={bar.color}
                        opacity={dimmed ? 0.35 : 1}
                        className="transition-opacity duration-150"
                      />
                      {/* Value label above bar */}
                      <text
                        x={centerX}
                        y={Math.max(14, y - 6)}
                        textAnchor="middle"
                        fill={isHovered ? '#0f172a' : '#475569'}
                        fontSize="10"
                        fontWeight={isHovered ? 700 : 600}
                        fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                        opacity={dimmed ? 0.45 : 1}
                      >
                        {formatCompactAxis(bar.value, currency)}
                      </text>
                      {/* X-axis category label */}
                      <text
                        x={centerX}
                        y={padTop + plotH + 17}
                        textAnchor="middle"
                        fill={isHovered ? '#0f172a' : '#475569'}
                        fontSize="10.5"
                        fontWeight={isHovered ? 600 : 500}
                      >
                        {axisLabel}
                      </text>
                      <text
                        x={centerX}
                        y={padTop + plotH + 31}
                        textAnchor="middle"
                        fill="#64748b"
                        fontSize="9.5"
                        fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                      >
                        {pct.toFixed(1)}%
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
          </div>

          {/* Interactive Breakdown Legend */}
          <div className="lg:col-span-5 space-y-2">
            {barGeometry.map(({ bar, pct }) => {
              const isHovered = hoveredId === bar.id;
              return (
                <div
                  key={bar.id}
                  onMouseEnter={() => setHoveredId(bar.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  className={`rounded-md border px-3 py-2 transition-colors cursor-default ${
                    isHovered
                      ? 'border-slate-300 bg-slate-50'
                      : 'border-slate-100 bg-white hover:bg-slate-50/70'
                  }`}
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-xs shrink-0"
                        style={{ backgroundColor: bar.color }}
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 truncate">
                          {bar.label}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate">{bar.detail}</div>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-xs font-bold font-mono tabular-nums text-slate-900">
                        {formatCurrency(bar.value, currency)}
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-500">
                        {pct.toFixed(1)}%
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}

            {/* Formula Footnote */}
            <div className="pt-2.5 mt-2 border-t border-slate-100 text-[11px] text-slate-500">
              Profit / Saving = Contract Value − (Labour + Project Expenses + Net GST Payable). EMD & SD Money are excluded from cost as recoverable deposits.
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
