import { useMemo, useState } from 'react';
import { formatCurrency } from '../lib/format';
import type {
  CurrencyCode,
  EarnestMoney,
  InventoryItem,
  LabourPayment,
  ProjectExpense,
  SecurityDeposit,
  WorkOrder,
} from '../types/domain';

interface PieSlice {
  id: string;
  label: string;
  value: number;
  color: string;
  detail: string;
}

type AnalysisMode = 'overall' | 'expenses';

interface CostAnalysisPieChartProps {
  currency: CurrencyCode;
  workOrders: WorkOrder[];
  earnestMoney: EarnestMoney[];
  securityDeposits: SecurityDeposit[];
  labourPayments: LabourPayment[];
  projectExpenses: ProjectExpense[];
  inventoryItems: InventoryItem[];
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

function polarToCartesian(cx: number, cy: number, r: number, angleRad: number) {
  return {
    x: cx + r * Math.cos(angleRad),
    y: cy + r * Math.sin(angleRad),
  };
}

function buildDonutArcPath(
  cx: number,
  cy: number,
  innerR: number,
  outerR: number,
  startAngle: number,
  endAngle: number,
): string {
  const outerStart = polarToCartesian(cx, cy, outerR, startAngle);
  const outerEnd = polarToCartesian(cx, cy, outerR, endAngle);
  const innerEnd = polarToCartesian(cx, cy, innerR, endAngle);
  const innerStart = polarToCartesian(cx, cy, innerR, startAngle);
  const largeArc = endAngle - startAngle > Math.PI ? 1 : 0;

  return [
    `M ${outerStart.x.toFixed(3)} ${outerStart.y.toFixed(3)}`,
    `A ${outerR} ${outerR} 0 ${largeArc} 1 ${outerEnd.x.toFixed(3)} ${outerEnd.y.toFixed(3)}`,
    `L ${innerEnd.x.toFixed(3)} ${innerEnd.y.toFixed(3)}`,
    `A ${innerR} ${innerR} 0 ${largeArc} 0 ${innerStart.x.toFixed(3)} ${innerStart.y.toFixed(3)}`,
    'Z',
  ].join(' ');
}

function buildFullRingPath(cx: number, cy: number, innerR: number, outerR: number): string {
  return [
    `M ${cx - outerR} ${cy}`,
    `a ${outerR} ${outerR} 0 1 0 ${outerR * 2} 0`,
    `a ${outerR} ${outerR} 0 1 0 -${outerR * 2} 0`,
    `M ${cx - innerR} ${cy}`,
    `a ${innerR} ${innerR} 0 1 1 ${innerR * 2} 0`,
    `a ${innerR} ${innerR} 0 1 1 -${innerR * 2} 0`,
  ].join(' ');
}

export function CostAnalysisPieChart({
  currency,
  workOrders,
  earnestMoney,
  securityDeposits,
  labourPayments,
  projectExpenses,
  inventoryItems,
}: CostAnalysisPieChartProps) {
  const [mode, setMode] = useState<AnalysisMode>('overall');
  const [selectedWoId, setSelectedWoId] = useState<string>('ALL');
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const selectedWo = useMemo(
    () => (selectedWoId === 'ALL' ? null : workOrders.find((w) => w.id === selectedWoId) ?? null),
    [selectedWoId, workOrders],
  );

  const scopedData = useMemo(() => {
    if (!selectedWo) {
      return {
        contractValue: workOrders.reduce((s, w) => s + w.contractValue, 0),
        labourPaid: labourPayments.reduce((s, l) => s + l.netPaid, 0),
        labourCount: labourPayments.length,
        expenses: projectExpenses,
        emdHeld: earnestMoney.reduce((s, e) => s + Math.max(0, e.depositedAmount - e.withdrawnAmount), 0),
        emdCount: earnestMoney.length,
        sdHeld: securityDeposits
          .filter((sd) => sd.status === 'Held')
          .reduce((s, sd) => s + sd.securityAmount, 0),
        sdCount: securityDeposits.filter((sd) => sd.status === 'Held').length,
        stockValue: inventoryItems.reduce((s, i) => s + i.quantity * i.unitCost, 0),
        stockCount: inventoryItems.length,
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
      labourPaid: scopedLabour.reduce((s, l) => s + l.netPaid, 0),
      labourCount: scopedLabour.length,
      expenses: scopedExpenses,
      emdHeld: scopedEmd.reduce((s, e) => s + Math.max(0, e.depositedAmount - e.withdrawnAmount), 0),
      emdCount: scopedEmd.length,
      sdHeld: scopedSd.reduce((s, sd) => s + sd.securityAmount, 0),
      sdCount: scopedSd.length,
      stockValue: scopedStock.reduce((s, i) => s + i.quantity * i.unitCost, 0),
      stockCount: scopedStock.length,
    };
  }, [selectedWo, workOrders, labourPayments, projectExpenses, earnestMoney, securityDeposits, inventoryItems]);

  const slices = useMemo<PieSlice[]>(() => {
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
    const raw: PieSlice[] = [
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
        id: 'stock',
        label: 'Site Inventory Stock',
        value: scopedData.stockValue,
        color: '#475569',
        detail: `${scopedData.stockCount} ${scopedData.stockCount === 1 ? 'SKU' : 'SKUs'}`,
      },
      {
        id: 'sd',
        label: 'Security Money Held',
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
    return raw.filter((s) => s.value > 0).sort((a, b) => b.value - a.value);
  }, [mode, scopedData]);

  const totalValue = useMemo(() => slices.reduce((s, sl) => s + sl.value, 0), [slices]);

  const directOutflowTotal = useMemo(
    () => scopedData.labourPaid + scopedData.expenses.reduce((s, e) => s + e.amount, 0),
    [scopedData],
  );

  const costToContractPct =
    scopedData.contractValue > 0 ? (totalValue / scopedData.contractValue) * 100 : null;

  const activeSlice = useMemo(
    () => (hoveredId ? slices.find((s) => s.id === hoveredId) ?? null : null),
    [hoveredId, slices],
  );

  const geometry = useMemo(() => {
    if (totalValue <= 0) return [];
    let angle = -Math.PI / 2;
    return slices.map((slice) => {
      const sweep = (slice.value / totalValue) * Math.PI * 2;
      const startAngle = angle;
      const endAngle = angle + sweep;
      angle = endAngle;
      return {
        slice,
        startAngle,
        endAngle,
        pct: (slice.value / totalValue) * 100,
      };
    });
  }, [slices, totalValue]);

  const cx = 120;
  const cy = 120;
  const innerR = 58;
  const baseOuterR = 96;
  const hoverOuterR = 104;

  return (
    <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
      <div className="px-6 py-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Cost Analysis</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {mode === 'overall'
              ? 'Distribution of direct project costs, site inventory, and deposits held'
              : 'Breakdown of logged project expenses by category'}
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
            className="px-3 py-1.5 text-xs border border-slate-200 rounded-md bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 max-w-[240px]"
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

      {totalValue <= 0 ? (
        <div className="p-10 text-center">
          <div className="text-sm font-medium text-slate-700">No cost data available yet</div>
          <p className="text-xs text-slate-500 mt-1">
            {mode === 'expenses'
              ? 'Log project expenses to visualize spending by category.'
              : 'Add labour payments, project expenses, inventory, or deposits to view cost analysis.'}
          </p>
        </div>
      ) : (
        <div className="p-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
          {/* Interactive Donut / Pie Chart */}
          <div className="lg:col-span-5 flex flex-col items-center justify-center">
            <div className="relative w-[240px] h-[240px]">
              <svg
                viewBox="0 0 240 240"
                className="w-full h-full overflow-visible"
                role="img"
                aria-label={mode === 'overall' ? 'Cost mix pie chart' : 'Expense categories pie chart'}
              >
                {geometry.length === 1 ? (
                  <path
                    d={buildFullRingPath(
                      cx,
                      cy,
                      innerR,
                      hoveredId === geometry[0].slice.id ? hoverOuterR : baseOuterR,
                    )}
                    fill={geometry[0].slice.color}
                    fillRule="evenodd"
                    className="transition-all duration-150 cursor-pointer"
                    onMouseEnter={() => setHoveredId(geometry[0].slice.id)}
                    onMouseLeave={() => setHoveredId(null)}
                  />
                ) : (
                  geometry.map(({ slice, startAngle, endAngle }) => {
                    const isHovered = hoveredId === slice.id;
                    const dimmed = hoveredId !== null && !isHovered;
                    return (
                      <path
                        key={slice.id}
                        d={buildDonutArcPath(
                          cx,
                          cy,
                          innerR,
                          isHovered ? hoverOuterR : baseOuterR,
                          startAngle,
                          endAngle,
                        )}
                        fill={slice.color}
                        stroke="#ffffff"
                        strokeWidth={2}
                        style={{ opacity: dimmed ? 0.45 : 1 }}
                        className="transition-all duration-150 cursor-pointer"
                        onMouseEnter={() => setHoveredId(slice.id)}
                        onMouseLeave={() => setHoveredId(null)}
                      />
                    );
                  })
                )}
              </svg>

              {/* Center Readout */}
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-6 text-center">
                {activeSlice ? (
                  <>
                    <span className="text-[11px] font-medium text-slate-500 leading-tight line-clamp-2">
                      {activeSlice.label}
                    </span>
                    <span className="mt-1 text-sm font-bold font-mono tabular-nums text-slate-900 leading-tight">
                      {formatCurrency(activeSlice.value, currency)}
                    </span>
                    <span className="mt-0.5 text-xs font-semibold font-mono tabular-nums text-blue-700">
                      {((activeSlice.value / totalValue) * 100).toFixed(1)}%
                    </span>
                  </>
                ) : (
                  <>
                    <span className="text-[11px] font-medium text-slate-500">
                      {mode === 'overall' ? 'Total Analyzed' : 'Total Expenses'}
                    </span>
                    <span className="mt-1 text-sm font-bold font-mono tabular-nums text-slate-900 leading-tight">
                      {formatCurrency(totalValue, currency)}
                    </span>
                    <span className="mt-0.5 text-[11px] text-slate-500 font-mono tabular-nums">
                      {slices.length} {slices.length === 1 ? 'category' : 'categories'}
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Interactive Breakdown Legend & Summary */}
          <div className="lg:col-span-7 space-y-4">
            <div className="space-y-2.5">
              {geometry.map(({ slice, pct }) => {
                const isHovered = hoveredId === slice.id;
                return (
                  <div
                    key={slice.id}
                    onMouseEnter={() => setHoveredId(slice.id)}
                    onMouseLeave={() => setHoveredId(null)}
                    className={`rounded-md border px-3.5 py-2.5 transition-colors cursor-default ${
                      isHovered
                        ? 'border-slate-300 bg-slate-50'
                        : 'border-slate-100 bg-white hover:bg-slate-50/70'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className="w-3 h-3 rounded-xs shrink-0"
                          style={{ backgroundColor: slice.color }}
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 truncate">
                            {slice.label}
                          </div>
                          <div className="text-[11px] text-slate-500">{slice.detail}</div>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-xs font-bold font-mono tabular-nums text-slate-900">
                          {formatCurrency(slice.value, currency)}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-slate-500">
                          {pct.toFixed(1)}%
                        </div>
                      </div>
                    </div>
                    <div className="mt-2 h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-200"
                        style={{
                          width: `${Math.max(2, pct)}%`,
                          backgroundColor: slice.color,
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Key Ratio Strip */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-slate-200">
              <div>
                <div className="text-[11px] text-slate-500">Contract Value</div>
                <div className="text-xs font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                  {formatCurrency(scopedData.contractValue, currency)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">Direct Outflow (Labour + Exp.)</div>
                <div className="text-xs font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                  {formatCurrency(directOutflowTotal, currency)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">
                  {mode === 'overall' ? 'Analyzed % of Contract' : 'Expenses % of Contract'}
                </div>
                <div className="text-xs font-bold font-mono tabular-nums text-blue-700 mt-0.5">
                  {costToContractPct !== null ? `${costToContractPct.toFixed(1)}%` : '—'}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
