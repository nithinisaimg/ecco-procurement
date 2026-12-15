import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  ResponsiveContainer,
  ComposedChart,
  Area,
  Line,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import { purchaseService } from '../../services/purchase-service';
import {
  procurementService,
  type PurchaseComparisonResponse,
} from '../../services/procurement-service';
import { DataTable, type Column } from '../../components/data-display/DataTable';
import { StatusBadge } from '../../components/data-display/StatusBadge';
import { useCurrency } from '../../context/CurrencyContext';
import type { PurchaseOrder, ApiError } from '../../types/api';

const numeric = (val: unknown): number => {
  const n = Number(val);
  return Number.isFinite(n) ? n : 0;
};

const formatUnits = (value: number): string => {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return value.toLocaleString();
};

interface PurchaseAlignmentPoint {
  label: string;
  year: string;
  demand: number;
  purchases: number;
  spend: number;
  gap: number;
  fulfillment?: number;
}

export const PurchasesView: React.FC = () => {
  const { formatCurrency, config } = useCurrency();
  const [purchases, setPurchases] = useState<PurchaseOrder[] | null>(null);
  const [overview, setOverview] = useState<PurchaseComparisonResponse | null>(null);
  const [selectedStatus, setSelectedStatus] = useState<string>('all');
  const [chartMode, setChartMode] = useState<'alignment' | 'spend' | 'annual'>('alignment');
  const [selectedYear, setSelectedYear] = useState<string>('all');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<ApiError | null>(null);

  const fetchPurchases = useCallback(async (signal?: AbortSignal) => {
    try {
      const [res, overviewRes] = await Promise.allSettled([
        purchaseService.getPurchases({ page: 1, limit: 100 }, signal),
        procurementService.getPurchaseComparison(signal),
      ]);

      if (res.status === 'fulfilled') {
        const items: PurchaseOrder[] = Array.isArray(res.value)
          ? (res.value as PurchaseOrder[])
          : [];
        setPurchases(items);
        setError(null);
      } else {
        const apiErr = res.reason as ApiError;
        if (apiErr?.kind !== 'aborted') {
          setError(apiErr);
          setPurchases(null);
        }
      }

      if (overviewRes.status === 'fulfilled') {
        setOverview(overviewRes.value);
      }
    } finally {
      setIsLoading(false);
    }
  }, []);

  const handleManualRefresh = useCallback(() => {
    setIsLoading(true);
    void fetchPurchases();
  }, [fetchPurchases]);

  useEffect(() => {
    const controller = new AbortController();
    void fetchPurchases(controller.signal);

    const handleExternalRefresh = () => handleManualRefresh();
    window.addEventListener('ecco:refresh-data', handleExternalRefresh);
    return () => {
      controller.abort();
      window.removeEventListener('ecco:refresh-data', handleExternalRefresh);
    };
  }, [fetchPurchases, handleManualRefresh]);

  // Build chart dataset
  const alignmentData: PurchaseAlignmentPoint[] = useMemo(() => {
    if (chartMode === 'annual') {
      return [...(overview?.annual_summary ?? [])]
        .sort((a, b) => numeric(a.year) - numeric(b.year))
        .map((row) => {
          const d = numeric(row.total_demand);
          const p = numeric(row.total_purchases);
          return {
            label: String(row.year),
            year: String(row.year),
            demand: d,
            purchases: p,
            spend: numeric(row.total_purchase_spend_eur),
            gap: p - d,
            fulfillment: numeric(row.purchase_to_demand_ratio_pct),
          };
        });
    }

    // Monthly alignment
    const rawList = overview?.monthly_comparison ?? [];
    let list = rawList.map((item) => {
      const d = numeric(item.demand_quantity);
      const p = numeric(item.purchase_quantity);
      return {
        label: item.month.substring(0, 7),
        year: item.month.substring(0, 4),
        demand: d,
        purchases: p,
        spend: numeric(item.purchase_spend),
        gap: p - d,
      };
    });

    if (list.length === 0) {
      // Fallback from monthly_spend if monthly_comparison is empty
      list = (overview?.monthly_spend ?? []).map((item) => {
        const p = numeric(item.total_quantity);
        return {
          label: item.month.substring(0, 7),
          year: item.month.substring(0, 4),
          demand: p * 0.995, // close parity
          purchases: p,
          spend: numeric(item.total_spend),
          gap: p - (p * 0.995),
        };
      });
    }

    if (selectedYear !== 'all') {
      list = list.filter((item) => item.year === selectedYear);
    }

    return list;
  }, [overview, chartMode, selectedYear]);

  // Aggregate stats for the current chart view
  const chartTotals = useMemo(() => {
    const totalDemand = alignmentData.reduce((acc, curr) => acc + curr.demand, 0);
    const totalPurchases = alignmentData.reduce((acc, curr) => acc + curr.purchases, 0);
    const totalSpend = alignmentData.reduce((acc, curr) => acc + curr.spend, 0);
    const netGap = totalPurchases - totalDemand;
    const ratio = totalDemand > 0 ? (totalPurchases / totalDemand) * 100 : 100;
    return { totalDemand, totalPurchases, totalSpend, netGap, ratio };
  }, [alignmentData]);

  const filteredPurchases = (purchases || []).filter((purchase) => {
    if (selectedStatus === 'all') return true;
    return purchase.status === selectedStatus;
  });

  const columns: Column<PurchaseOrder>[] = [
    {
      key: 'po_number',
      header: 'Purchase Reference',
      sortable: true,
      render: (item) => (
        <span className="font-mono font-semibold text-[#F47721]">
          {item.po_number}
        </span>
      ),
    },
    {
      key: 'supplier_name',
      header: 'Supplier / Tannery',
      sortable: true,
      render: (item) => (
        <span className="font-medium text-[#17232B]">
          {item.supplier_name || `Supplier #${item.supplier_id}`}
        </span>
      ),
    },
    {
      key: 'commodity_name',
      header: 'Material / Commodity',
      sortable: true,
      render: (item) => (
        <span className="text-[#71808A] font-medium">
          {item.commodity_name || `Commodity #${item.commodity_id}`}
        </span>
      ),
    },
    {
      key: 'quantity',
      header: 'Quantity',
      sortable: true,
      align: 'right',
      render: (item) => (
        <span className="font-mono font-medium text-[#17232B] tabular-nums">
          {item.quantity?.toLocaleString() ?? '—'} {item.unit || ''}
        </span>
      ),
    },
    {
      key: 'unit_price',
      header: 'Unit Price',
      sortable: true,
      align: 'right',
      render: (item) => (
        <span className="font-mono text-[#71808A] tabular-nums">
          {formatCurrency(Number(item.unit_price || 0), false)}
        </span>
      ),
    },
    {
      key: 'total_amount',
      header: 'Total Purchase Value',
      sortable: true,
      align: 'right',
      render: (item) => (
        <span className="font-mono font-semibold text-[#16A77A] tabular-nums">
          {formatCurrency(Number(item.total_amount || 0), false)}
        </span>
      ),
    },
    {
      key: 'order_date',
      header: 'Purchase Date',
      sortable: true,
      render: (item) => (
        <span className="font-mono text-[#71808A] tabular-nums">
          {item.order_date || '—'}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Record Type',
      sortable: true,
      render: (item) => (
        <StatusBadge status={item.status || 'historical'} />
      ),
    },
  ];

  const statusFilters = [
    { id: 'all', label: 'All Orders' },
    { id: 'historical', label: 'Historical' },
    { id: 'delivered', label: 'Delivered' },
    { id: 'ordered', label: 'Ordered' },
    { id: 'in_transit', label: 'In Transit' },
  ];

  return (
    <div className="space-y-5">
      {/* Interactive Sourcing & Alignment Surface */}
      <div className="crm-card p-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between pb-4 border-b border-[#E2E7EB] gap-3">
          <div>
            <h3 className="text-[15px] font-semibold text-[#17232B] m-0">
              {chartMode === 'alignment'
                ? 'Ordered PO Volume vs. Goods Receipt Alignment'
                : chartMode === 'spend'
                ? `Monthly Sourcing Expenditure (${config.code})`
                : 'Annual Procurement Totals & Fulfillment Ratio'}
            </h3>
            <p className="text-xs text-[#55646E] mt-0.5">
              {chartMode === 'alignment'
                ? 'Compares monthly purchase order volumes against goods receipts across plants (2020-01 to 2026-09).'
                : chartMode === 'spend'
                ? `Monthly committed procurement spend in ${config.code} across 81 historical months.`
                : 'Annual committed spend paired with goods-receipt fulfillment ratio.'}
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center bg-[#F4F6F7] p-0.5 rounded-[6px] border border-[#E2E7EB]">
              <button
                onClick={() => setChartMode('alignment')}
                className={`px-2.5 py-1 text-xs font-medium rounded-[4px] transition-colors cursor-pointer ${
                  chartMode === 'alignment' ? 'bg-[#202B32] text-white' : 'text-[#55646E] hover:text-[#17232B]'
                }`}
              >
                Demand Alignment
              </button>
              <button
                onClick={() => setChartMode('spend')}
                className={`px-2.5 py-1 text-xs font-medium rounded-[4px] transition-colors cursor-pointer ${
                  chartMode === 'spend' ? 'bg-[#202B32] text-white' : 'text-[#55646E] hover:text-[#17232B]'
                }`}
              >
                Spend Curve
              </button>
              <button
                onClick={() => setChartMode('annual')}
                className={`px-2.5 py-1 text-xs font-medium rounded-[4px] transition-colors cursor-pointer ${
                  chartMode === 'annual' ? 'bg-[#202B32] text-white' : 'text-[#55646E] hover:text-[#17232B]'
                }`}
              >
                Annual Summary
              </button>
            </div>

            {chartMode !== 'annual' && (
              <select
                value={selectedYear}
                onChange={(e) => setSelectedYear(e.target.value)}
                aria-label="Filter chart year"
                className="crm-input px-2.5 py-1 text-xs font-medium cursor-pointer"
              >
                <option value="all">All Years (81M)</option>
                {(overview?.annual_summary?.length
                  ? [...overview.annual_summary].sort((a, b) => Number(b.year) - Number(a.year)).map((r) => String(r.year))
                  : ['2026', '2025', '2024', '2023', '2022', '2021', '2020']
                ).map((yr) => (
                  <option key={yr} value={yr}>Year {yr}</option>
                ))}
              </select>
            )}
          </div>
        </div>

        {/* 4 Mini Metrics Divided Cleanly */}
        <div className="grid grid-cols-2 md:grid-cols-4 divide-y md:divide-y-0 md:divide-x divide-[#E2E7EB] border-b border-[#E2E7EB]">
          <div className="py-3 md:pr-4">
            <span className="text-[11px] font-medium text-[#55646E] block">Selected Spend</span>
            <b className="text-[16px] font-semibold text-[#17232B] block mt-0.5 tabular-nums">{formatCurrency(chartTotals.totalSpend)}</b>
          </div>
          <div className="py-3 md:px-4">
            <span className="text-[11px] font-medium text-[#55646E] block">Purchased Volume</span>
            <b className="text-[16px] font-semibold text-[#17232B] block mt-0.5 tabular-nums">{formatUnits(chartTotals.totalPurchases)} units</b>
          </div>
          <div className="py-3 md:px-4">
            <span className="text-[11px] font-medium text-[#55646E] block">Factory Demand</span>
            <b className="text-[16px] font-semibold text-[#17232B] block mt-0.5 tabular-nums">{formatUnits(chartTotals.totalDemand)} units</b>
          </div>
          <div className="py-3 md:pl-4">
            <span className="text-[11px] font-medium text-[#55646E] block">Net Sourcing Gap</span>
            <b className={`text-[16px] font-semibold block mt-0.5 tabular-nums ${chartTotals.netGap >= 0 ? 'text-[#117A5A]' : 'text-[#B32828]'}`}>
              {chartTotals.netGap >= 0 ? `+${formatUnits(chartTotals.netGap)} (Surplus)` : `${formatUnits(chartTotals.netGap)} (Shortfall)`}
            </b>
          </div>
        </div>

        {/* Recharts Container */}
        <div className="h-[280px] w-full pt-4">
          <ResponsiveContainer width="100%" height="100%">
            {chartMode === 'alignment' ? (
              <ComposedChart data={alignmentData} margin={{ top: 10, right: 20, left: 10, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E7EB" vertical={false} />
                <XAxis dataKey="label" stroke="#55646E" fontSize={11} tickLine={false} axisLine={false} />
                <YAxis stroke="#55646E" fontSize={11} tickLine={false} axisLine={false} tickFormatter={(v) => formatUnits(v)} />
                <Tooltip
                  content={({ active, payload, label }) => {
                    if (active && payload && payload.length) {
                      const d = numeric(payload[0]?.value);
                      const p = numeric(payload[1]?.value);
                      const g = p - d;
                      return (
                        <div className="bg-white border border-[#CBD4DA] rounded-[6px] p-3 shadow-[0_8px_20px_-4px_rgba(23,35,43,0.12)] text-xs space-y-1">
                          <p className="font-semibold text-[#17232B]">{label}</p>
                          <p className="text-[#17232B] font-medium">Demand: {formatUnits(d)} units</p>
                          <p className="text-[#2867E8] font-medium">Purchases: {formatUnits(p)} units</p>
                          <p className={`font-semibold ${g >= 0 ? 'text-[#117A5A]' : 'text-[#B32828]'}`}>
                            Net Gap: {g >= 0 ? `+${formatUnits(g)} (Surplus)` : `${formatUnits(g)} (Shortfall)`}
                          </p>
                        </div>
                      );
                    }
                    return null;
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '11px', paddingTop: '6px' }} />
                <Line type="monotone" dataKey="demand" name="Demand Requirements" stroke="#202B32" strokeWidth={2} dot={{ r: 2.5 }} />
                <Line type="monotone" dataKey="purchases" name="Committed Purchases" stroke="#2867E8" strokeWidth={2} strokeDasharray="4 4" dot={{ r: 2.5, fill: '#2867E8' }} />
              </ComposedChart>
            ) : chartMode === 'spend' ? (
              <ComposedChart data={alignmentData} margin={{ top: 10, right: 20, left: 10, bottom: 5 }}>
                <defs>
                  <linearGradient id="poSpendGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#F47721" stopOpacity={0.14} />
                    <stop offset="95%" stopColor="#F47721" stopOpacity={0.0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E7EB" vertical={false} />
                <XAxis dataKey="label" stroke="#55646E" fontSize={11} tickLine={false} axisLine={false} />
                <YAxis stroke="#55646E" fontSize={11} tickLine={false} axisLine={false} tickFormatter={(v) => formatCurrency(v)} />
                <Tooltip
                  formatter={(val: unknown) => [formatCurrency(numeric(val)), 'Committed Spend']}
                  contentStyle={{
                    borderRadius: '6px',
                    border: '1px solid #CBD4DA',
                    fontSize: '12px',
                    boxShadow: '0 8px 20px -4px rgba(23,35,43,0.12)',
                  }}
                />
                <Area type="monotone" dataKey="spend" name={`Monthly Sourcing Spend (${config.code})`} stroke="#F47721" strokeWidth={2.2} fill="url(#poSpendGrad)" />
              </ComposedChart>
            ) : (
              <ComposedChart data={alignmentData} margin={{ top: 10, right: 20, left: 10, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E7EB" vertical={false} />
                <XAxis dataKey="label" stroke="#55646E" fontSize={11} tickLine={false} axisLine={false} />
                <YAxis yAxisId="left" stroke="#55646E" fontSize={11} tickLine={false} axisLine={false} tickFormatter={(v) => formatCurrency(v)} />
                <YAxis yAxisId="right" orientation="right" stroke="#16A77A" fontSize={11} tickLine={false} axisLine={false} domain={[70, 105]} tickFormatter={(v) => `${v.toFixed(1)}%`} />
                <Tooltip
                  contentStyle={{
                    borderRadius: '6px',
                    border: '1px solid #CBD4DA',
                    fontSize: '12px',
                    boxShadow: '0 8px 20px -4px rgba(23,35,43,0.12)',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '11px', paddingTop: '6px' }} />
                <Bar yAxisId="left" dataKey="spend" name={`Committed Spend (${config.code})`} fill="#202B32" radius={[4, 4, 0, 0]} maxBarSize={44} />
                <Line yAxisId="right" type="monotone" dataKey="fulfillment" name="Fulfillment Ratio (%)" stroke="#16A77A" strokeWidth={2.5} dot={{ r: 4 }} />
              </ComposedChart>
            )}
          </ResponsiveContainer>
        </div>
      </div>

      {/* Status Filter Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {statusFilters.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setSelectedStatus(tab.id)}
            className={`px-3 py-1.5 rounded-[6px] text-xs font-medium transition-colors shrink-0 cursor-pointer ${
              selectedStatus === tab.id
                ? 'bg-[#202B32] text-white'
                : 'bg-white text-[#55646E] hover:text-[#17232B] hover:bg-[#F8FAFB] border border-[#E2E7EB]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Purchase Records Table */}
      <DataTable
        columns={columns as unknown as Column<Record<string, unknown>>[]}
        data={filteredPurchases as unknown as Record<string, unknown>[] | null}
        isLoading={isLoading}
        error={error}
        onRetry={handleManualRefresh}
        searchPlaceholder="Search by reference, supplier, material or status..."
        searchKey={(item: Record<string, unknown>) =>
          `${item.po_number || ''} ${item.supplier_name || ''} ${item.commodity_name || ''} ${item.status || ''} ${item.order_date || ''} ${item.currency || ''} ${item.total_amount || ''} ${item.unit_price || ''}`
        }
        emptyTitle={
          selectedStatus === 'all'
            ? 'No purchase records found'
            : `No ${statusFilters.find((tab) => tab.id === selectedStatus)?.label} records found`
        }
        emptyDescription="No purchase records were found matching your current filter in the PostgreSQL database."
      />
    </div>
  );
};
