import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Layers, X } from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Cell,
} from 'recharts';

import { skuService, type HistoricalSKU } from '../../services/sku-service';
import { procurementService, type ProcurementGapRisk } from '../../services/procurement-service';
import { DataTable, type Column } from '../../components/data-display/DataTable';
import type { ApiError } from '../../types/api';

const numeric = (val: unknown): number => {
  const n = Number(val);
  return Number.isFinite(n) ? n : 0;
};

const formatUnits = (val: number): string => {
  if (Math.abs(val) >= 1_000_000) return `${(val / 1_000_000).toFixed(2)}M`;
  if (Math.abs(val) >= 1_000) return `${(val / 1_000).toFixed(1)}k`;
  return val.toLocaleString();
};

export const SkusView: React.FC = () => {
  const [skus, setSkus] = useState<HistoricalSKU[] | null>(null);
  const [gapRisks, setGapRisks] = useState<ProcurementGapRisk[]>([]);
  const [gapDirectionFilter, setGapDirectionFilter] = useState<'all' | 'shortfall' | 'surplus'>('all');
  const [gapYearFilter, setGapYearFilter] = useState<string>('all');
  const [gapMetric, setGapMetric] = useState<'quantity' | 'percentage'>('quantity');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<ApiError | null>(null);
  const [selectedSku, setSelectedSku] = useState<HistoricalSKU | null>(null);

  const fetchSkus = useCallback(async (signal?: AbortSignal) => {
    try {
      const [items, gapRes] = await Promise.allSettled([
        skuService.getSKUs(signal),
        procurementService.getGapRisk(signal),
      ]);

      if (items.status === 'fulfilled') {
        setSkus(items.value);
        setError(null);
      } else {
        const apiErr = items.reason as ApiError;
        if (apiErr?.kind !== 'aborted') {
          setError(apiErr);
          setSkus(null);
        }
      }

      if (gapRes.status === 'fulfilled') {
        setGapRisks(gapRes.value.gap_risk ?? []);
      }
    } finally {
      if (!signal?.aborted) {
        setIsLoading(false);
      }
    }
  }, []);

  const handleManualRefresh = useCallback(() => {
    setIsLoading(true);
    void fetchSkus();
  }, [fetchSkus]);

  useEffect(() => {
    const controller = new AbortController();
    fetchSkus(controller.signal);

    const handleExternalRefresh = () => handleManualRefresh();
    window.addEventListener('ecco:refresh-data', handleExternalRefresh);

    return () => {
      controller.abort();
      window.removeEventListener('ecco:refresh-data', handleExternalRefresh);
    };
  }, [fetchSkus, handleManualRefresh]);

  useEffect(() => {
    if (!selectedSku) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedSku(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedSku]);

  const columns: Column<HistoricalSKU>[] = [
    {
      key: 'sku_code',
      header: 'SKU Code',
      sortable: true,
      render: (item) => (
        <span className="font-mono font-semibold text-[#F47721]">
          {item.sku_code}
        </span>
      ),
    },
    {
      key: 'name',
      header: 'Material / SKU Name',
      sortable: true,
      render: (item) => (
        <div>
          <span className="font-medium text-[#17232B] block">{item.name}</span>
          <p className="text-[11px] text-[#71808A]">
            Material Group: {item.category}
          </p>
        </div>
      ),
    },
    {
      key: 'category',
      header: 'Category',
      sortable: true,
      render: (item) => (
        <span className="capitalize text-[#71808A] font-medium">{item.category}</span>
      ),
    },
    {
      key: 'year',
      header: 'Observation Year',
      sortable: true,
      align: 'right',
      render: (item) => (
        <span className="font-mono text-[#71808A] tabular-nums">{item.year}</span>
      ),
    },
    {
      key: 'demand_quantity',
      header: 'Historical Demand',
      sortable: true,
      align: 'right',
      render: (item) => (
        <span className="font-mono font-medium text-[#17232B] tabular-nums">
          {item.demand_quantity.toLocaleString(undefined, {
            maximumFractionDigits: 1,
          })}
        </span>
      ),
    },
    {
      key: 'purchased_quantity',
      header: 'Purchased Qty',
      sortable: true,
      align: 'right',
      render: (item) => (
        <span className="font-mono font-medium text-[#17232B] tabular-nums">
          {item.purchased_quantity.toLocaleString(undefined, {
            maximumFractionDigits: 1,
          })}
        </span>
      ),
    },
    {
      key: 'quantity_difference',
      header: 'Demand − Purchase',
      sortable: true,
      align: 'right',
      render: (item) => (
        <span
          className={`font-mono font-semibold tabular-nums ${
            item.quantity_difference > 0
              ? 'text-[#D13939]'
              : item.quantity_difference < 0
              ? 'text-[#16A77A]'
              : 'text-[#71808A]'
          }`}
        >
          {item.quantity_difference.toLocaleString(undefined, {
            maximumFractionDigits: 1,
          })}
        </span>
      ),
    },
    {
      key: 'gap_percentage',
      header: 'Gap Ratio %',
      sortable: true,
      align: 'right',
      render: (item) => (
        <span
          className={`font-mono font-semibold tabular-nums ${
            item.gap_percentage > 0
              ? 'text-[#D13939]'
              : item.gap_percentage < 0
              ? 'text-[#16A77A]'
              : 'text-[#71808A]'
          }`}
        >
          {item.gap_percentage.toFixed(1)}%
        </span>
      ),
    },
    {
      key: 'actions',
      header: 'BOM Status',
      align: 'right',
      render: (item) => (
        <button
          onClick={() => setSelectedSku(item)}
          className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#FCDDC8] bg-[#FFF5EE] px-2.5 py-1 text-xs font-medium text-[#B84F0B] hover:bg-[#FEF3EC] transition-colors cursor-pointer"
        >
          <Layers className="h-3.5 w-3.5" />
          BOM review
        </button>
      ),
    },
  ];

  const totalDemand = useMemo(
    () => (skus ?? []).reduce((sum, sku) => sum + sku.demand_quantity, 0),
    [skus]
  );
  const totalPurchased = useMemo(
    () => (skus ?? []).reduce((sum, sku) => sum + sku.purchased_quantity, 0),
    [skus]
  );
  const netGap = totalDemand - totalPurchased;

  const availableYears = useMemo(() => {
    const yrs = Array.from(new Set(gapRisks.map((g) => String(g.year)))).filter(Boolean);
    return yrs.sort((a, b) => Number(b) - Number(a));
  }, [gapRisks]);

  const gapChartData = useMemo(() => {
    let items = [...gapRisks];

    if (gapYearFilter !== 'all') {
      items = items.filter((x) => String(x.year) === gapYearFilter);
    }

    if (gapDirectionFilter === 'shortfall') {
      items = items
        .filter((x) => x.gap_direction?.toLowerCase().includes('shortfall') || x.gap_direction?.toLowerCase().includes('below') || numeric(x.quantity_difference) < 0)
        .sort((a, b) => numeric(a.quantity_difference) - numeric(b.quantity_difference))
        .slice(0, 10);
    } else if (gapDirectionFilter === 'surplus') {
      items = items
        .filter((x) => x.gap_direction?.toLowerCase().includes('surplus') || x.gap_direction?.toLowerCase().includes('above') || numeric(x.quantity_difference) > 0)
        .sort((a, b) => numeric(b.quantity_difference) - numeric(a.quantity_difference))
        .slice(0, 10);
    } else {
      const shortfalls = items
        .filter((x) => numeric(x.quantity_difference) < 0)
        .sort((a, b) => numeric(a.quantity_difference) - numeric(b.quantity_difference))
        .slice(0, 5);
      const surpluses = items
        .filter((x) => numeric(x.quantity_difference) > 0)
        .sort((a, b) => numeric(b.quantity_difference) - numeric(a.quantity_difference))
        .slice(0, 5);
      items = [...shortfalls, ...surpluses];
    }

    return items.map((x) => {
      const qDiff = numeric(x.quantity_difference);
      const pct = numeric(x.gap_percentage);
      return {
        label: `${x.sku_id} (${x.year})`,
        sku_id: x.sku_id,
        year: x.year,
        diff: qDiff,
        pct: pct,
        val: gapMetric === 'quantity' ? qDiff : pct,
        demand: numeric(x.demand_quantity),
        purchased: numeric(x.purchased_quantity),
        isShortfall: qDiff < 0,
        priority: x.review_priority || 'Review',
      };
    });
  }, [gapRisks, gapDirectionFilter, gapYearFilter, gapMetric]);

  return (
    <div className="space-y-5">
      {/* Unified 3-Column SKU Balance Strip */}
      <div className="rounded-[8px] bg-white border border-[#E2E7EB] shadow-[0_1px_2px_rgba(23,35,43,0.04)] grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-[#E2E7EB]">
        <div className="p-4">
          <span className="text-xs font-medium text-[#55646E] block">
            Total Material Demand
          </span>
          <strong className="text-[22px] font-semibold tracking-tight text-[#17232B] block mt-1 tabular-nums">
            {totalDemand.toLocaleString(undefined, { maximumFractionDigits: 0 })} units
          </strong>
          <span className="text-[11px] text-[#55646E] mt-0.5 block">
            Across {(skus ?? []).length} catalog materials
          </span>
        </div>

        <div className="p-4">
          <span className="text-xs font-medium text-[#55646E] block">
            Total Purchased Quantity
          </span>
          <strong className="text-[22px] font-semibold tracking-tight text-[#17232B] block mt-1 tabular-nums">
            {totalPurchased.toLocaleString(undefined, { maximumFractionDigits: 0 })} units
          </strong>
          <span className="text-[11px] text-[#117A5A] font-medium mt-0.5 block tabular-nums">
            {totalDemand > 0 ? `${((totalPurchased / totalDemand) * 100).toFixed(1)}%` : '—'} fulfillment
          </span>
        </div>

        <div className="p-4">
          <span className="text-xs font-medium text-[#55646E] block">
            Net Procurement Gap
          </span>
          <strong
            className={`text-[22px] font-semibold tracking-tight block mt-1 tabular-nums ${
              netGap > 0 ? 'text-[#B32828]' : 'text-[#117A5A]'
            }`}
          >
            {netGap > 0 ? '+' : ''}
            {netGap.toLocaleString(undefined, { maximumFractionDigits: 0 })} units
          </strong>
          <span className="text-[11px] text-[#55646E] mt-0.5 block">
            {netGap > 0 ? 'Shortfall requiring buffer' : 'Balanced procurement'}
          </span>
        </div>
      </div>

      {/* Procurement Gap Risk Ranking Chart */}
      <div className="crm-card p-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between pb-4 border-b border-[#E2E7EB] gap-3">
          <div>
            <h3 className="text-[15px] font-semibold text-[#17232B] m-0">
              Procurement Gap Risk Ranking by Material SKU
            </h3>
            <p className="text-xs text-[#55646E] mt-0.5">
              Largest variances between factory demand and purchased volume (shortfalls vs. surpluses).
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* Direction Filter */}
            <div className="flex items-center bg-[#F4F6F7] p-0.5 rounded-[6px] border border-[#E2E7EB]">
              <button
                onClick={() => setGapDirectionFilter('all')}
                className={`px-2.5 py-1 text-xs font-medium rounded-[4px] transition-colors cursor-pointer ${
                  gapDirectionFilter === 'all' ? 'bg-[#202B32] text-white' : 'text-[#55646E] hover:text-[#17232B]'
                }`}
              >
                All Gaps
              </button>
              <button
                onClick={() => setGapDirectionFilter('shortfall')}
                className={`px-2.5 py-1 text-xs font-medium rounded-[4px] transition-colors cursor-pointer ${
                  gapDirectionFilter === 'shortfall' ? 'bg-[#D13939] text-white' : 'text-[#55646E] hover:text-[#17232B]'
                }`}
              >
                Shortfalls
              </button>
              <button
                onClick={() => setGapDirectionFilter('surplus')}
                className={`px-2.5 py-1 text-xs font-medium rounded-[4px] transition-colors cursor-pointer ${
                  gapDirectionFilter === 'surplus' ? 'bg-[#16A77A] text-white' : 'text-[#55646E] hover:text-[#17232B]'
                }`}
              >
                Surpluses
              </button>
            </div>

            {/* Metric Toggle */}
            <div className="flex items-center bg-[#F4F6F7] p-0.5 rounded-[6px] border border-[#E2E7EB]">
              <button
                onClick={() => setGapMetric('quantity')}
                className={`px-2.5 py-1 text-xs font-medium rounded-[4px] transition-colors cursor-pointer ${
                  gapMetric === 'quantity' ? 'bg-white text-[#17232B] border border-[#E2E7EB]' : 'text-[#55646E]'
                }`}
              >
                Units
              </button>
              <button
                onClick={() => setGapMetric('percentage')}
                className={`px-2.5 py-1 text-xs font-medium rounded-[4px] transition-colors cursor-pointer ${
                  gapMetric === 'percentage' ? 'bg-white text-[#17232B] border border-[#E2E7EB]' : 'text-[#55646E]'
                }`}
              >
                Gap %
              </button>
            </div>

            {/* Year Selector */}
            <select
              value={gapYearFilter}
              onChange={(e) => setGapYearFilter(e.target.value)}
              aria-label="Filter gap chart year"
              className="crm-input px-2.5 py-1 text-xs font-medium cursor-pointer"
            >
              <option value="all">All Years</option>
              {(availableYears.length > 0 ? availableYears : ['2026', '2025', '2024', '2023', '2022', '2021', '2020']).map((yr) => (
                <option key={yr} value={yr}>Year {yr}</option>
              ))}
            </select>
          </div>
        </div>

        {/* Recharts Container */}
        <div className="h-[300px] w-full pt-4">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={gapChartData}
              layout="vertical"
              margin={{ top: 10, right: 30, left: 40, bottom: 5 }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E7EB" horizontal={false} />
              <XAxis
                type="number"
                stroke="#55646E"
                fontSize={11}
                tickLine={false}
                axisLine={false}
                tickFormatter={(val) => (gapMetric === 'quantity' ? formatUnits(val) : `${val}%`)}
              />
              <YAxis
                type="category"
                dataKey="label"
                stroke="#55646E"
                fontSize={11}
                tickLine={false}
                axisLine={false}
                width={150}
              />
              <Tooltip
                content={({ active, payload }) => {
                  if (active && payload && payload.length) {
                    const d = payload[0].payload;
                    return (
                      <div className="bg-white border border-[#CBD4DA] rounded-[6px] p-3 shadow-[0_8px_20px_-4px_rgba(23,35,43,0.12)] text-xs space-y-1">
                        <p className="font-semibold text-[#17232B]">{d.label}</p>
                        <p className="text-[#55646E]">Demand: {formatUnits(d.demand)} units</p>
                        <p className="text-[#55646E]">Purchases: {formatUnits(d.purchased)} units</p>
                        <p className={`font-semibold ${d.isShortfall ? 'text-[#B32828]' : 'text-[#117A5A]'}`}>
                          Net Gap: {d.diff >= 0 ? `+${formatUnits(d.diff)}` : formatUnits(d.diff)} units ({d.pct.toFixed(1)}%)
                        </p>
                        <p className="text-[11px] text-[#55646E] font-medium">Priority: {d.priority}</p>
                      </div>
                    );
                  }
                  return null;
                }}
              />
              <Bar dataKey="val" name="Sourcing Discrepancy" radius={[0, 4, 4, 0]} maxBarSize={20}>
                {gapChartData.map((entry, index) => (
                  <Cell
                    key={`cell-${index}`}
                    fill={entry.isShortfall ? '#D13939' : '#16A77A'}
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      <DataTable
        columns={columns as unknown as Column<Record<string, unknown>>[]}
        data={skus as unknown as Record<string, unknown>[] | null}
        isLoading={isLoading}
        error={error}
        onRetry={handleManualRefresh}
        searchPlaceholder="Search materials by SKU code, footwear model, category..."
        searchKey={(item: Record<string, unknown>) =>
          `${item.sku_code || ''} ${item.name || ''} ${item.category || ''} ${item.year || ''} ${item.id || ''}`
        }
        emptyTitle="No SKU records found"
        emptyDescription="No material records are available in the catalog."
      />

      {/* BOM Detail Modal */}
      {selectedSku && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`BOM Specifications for ${selectedSku.sku_code}`}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#17232B]/55"
        >
          <div className="w-full max-w-lg rounded-[8px] bg-white border border-[#CBD4DA] shadow-[0_16px_40px_-8px_rgba(23,35,43,0.22)] overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#E2E7EB] bg-[#F8FAFB]">
              <div className="flex items-center gap-2">
                <Layers className="h-4 w-4 text-[#F47721]" />
                <h3 className="text-sm font-semibold text-[#17232B] m-0">
                  BOM Specifications: {selectedSku.sku_code}
                </h3>
              </div>
              <button
                onClick={() => setSelectedSku(null)}
                aria-label="Close BOM details"
                className="rounded-[6px] p-1.5 text-[#55646E] hover:bg-white hover:text-[#17232B] transition-colors cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="divide-y divide-[#E2E7EB] text-xs">
              <div className="p-5">
                <span className="font-semibold text-[#17232B] block text-[13px]">
                  {selectedSku.name}
                </span>
                <span className="text-[#55646E] block mt-0.5">
                  Material Group: {selectedSku.category}
                </span>
              </div>

              <div className="grid grid-cols-2 divide-x divide-[#E2E7EB]">
                <div className="p-4">
                  <span className="text-[#55646E] text-[11px] block">Historical Demand</span>
                  <strong className="text-[16px] font-semibold text-[#17232B] block mt-0.5 tabular-nums">
                    {selectedSku.demand_quantity.toLocaleString()} units
                  </strong>
                </div>
                <div className="p-4">
                  <span className="text-[#55646E] text-[11px] block">Purchased Volume</span>
                  <strong className="text-[16px] font-semibold text-[#117A5A] block mt-0.5 tabular-nums">
                    {selectedSku.purchased_quantity.toLocaleString()} units
                  </strong>
                </div>
              </div>

              <div className="p-5 space-y-1">
                <b className="text-xs font-semibold text-[#17232B] block">
                  Supplier Coverage & Specifications
                </b>
                <p className="text-xs text-[#55646E] leading-relaxed m-0">
                  Material <span className="font-mono font-semibold text-[#17232B]">{selectedSku.id}</span> ({selectedSku.product_category || 'Footwear'}, Base UOM: <span className="font-mono font-medium">{selectedSku.base_uom || 'PAA'}</span>) is mapped to{' '}
                  <strong className="text-[#17232B] font-semibold">{selectedSku.supplier_count ?? 0} sourcing partner(s)</strong>
                  {selectedSku.avg_lead_time_days ? ` with ${selectedSku.avg_lead_time_days} days average contracted lead time.` : '.'}
                </p>
              </div>
            </div>

            <div className="flex justify-end px-5 py-3 bg-[#F8FAFB] border-t border-[#E2E7EB]">
              <button
                onClick={() => setSelectedSku(null)}
                className="crm-btn-secondary"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
