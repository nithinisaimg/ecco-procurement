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
          className="inline-flex items-center gap-1.5 rounded-[8px] border border-[#E5EAED] bg-[#FEF3EC] px-2.5 py-1 text-[12px] font-medium text-[#F47721] hover:bg-[#FCDDC8]/60 transition-colors cursor-pointer"
        >
          <Layers className="h-3.5 w-3.5" />
          BOM Review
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
      {/* 3 Summary KPI Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="crm-card p-4">
          <label className="text-[12px] font-medium text-[#71808A] block">
            Total Material Demand
          </label>
          <strong className="text-[22px] font-semibold tracking-tight text-[#17232B] block mt-1.5 tabular-nums">
            {totalDemand.toLocaleString(undefined, { maximumFractionDigits: 0 })} units
          </strong>
          <span className="text-[11px] text-[#71808A] mt-0.5 block">
            Across {(skus ?? []).length} catalog materials
          </span>
        </div>

        <div className="crm-card p-4">
          <label className="text-[12px] font-medium text-[#71808A] block">
            Total Purchased Quantity
          </label>
          <strong className="text-[22px] font-semibold tracking-tight text-[#17232B] block mt-1.5 tabular-nums">
            {totalPurchased.toLocaleString(undefined, { maximumFractionDigits: 0 })} units
          </strong>
          <span className="text-[11px] text-[#16A77A] font-medium mt-0.5 block">
            {totalDemand > 0 ? `${((totalPurchased / totalDemand) * 100).toFixed(1)}%` : '—'} fulfillment
          </span>
        </div>

        <div className="crm-card p-4">
          <label className="text-[12px] font-medium text-[#71808A] block">
            Net Procurement Gap
          </label>
          <strong
            className={`text-[22px] font-semibold tracking-tight block mt-1.5 tabular-nums ${
              netGap > 0 ? 'text-[#D13939]' : 'text-[#16A77A]'
            }`}
          >
            {netGap > 0 ? '+' : ''}
            {netGap.toLocaleString(undefined, { maximumFractionDigits: 0 })} units
          </strong>
          <span className="text-[11px] text-[#71808A] mt-0.5 block">
            {netGap > 0 ? 'Shortfall requiring buffer' : 'Balanced procurement'}
          </span>
        </div>
      </div>

      {/* Figure 4: Procurement Gap Risk Ranking by Material SKU */}
      <div className="crm-card p-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between pb-4 border-b border-[#E5EAED] gap-3">
          <div>
            <h3 className="text-[14px] font-semibold text-[#17232B] m-0">
              Procurement Gap Risk Ranking by Material SKU
            </h3>
            <p className="text-[12px] text-[#71808A] mt-0.5">
              Top material discrepancies between manufacturing demand and purchased volume. Critical shortfalls (<span className="text-[#D13939] font-semibold">Crimson</span>) vs Excess surplus (<span className="text-[#16A77A] font-semibold">Green</span>).
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* Direction Filter */}
            <div className="flex items-center bg-[#F4F6F7] p-0.5 rounded-[8px] border border-[#E5EAED]">
              <button
                onClick={() => setGapDirectionFilter('all')}
                className={`px-2.5 py-1 text-[11px] font-medium rounded-[6px] transition-all cursor-pointer ${
                  gapDirectionFilter === 'all' ? 'bg-[#202B32] text-white shadow-xs' : 'text-[#71808A] hover:text-[#17232B]'
                }`}
              >
                All Gaps
              </button>
              <button
                onClick={() => setGapDirectionFilter('shortfall')}
                className={`px-2.5 py-1 text-[11px] font-medium rounded-[6px] transition-all cursor-pointer ${
                  gapDirectionFilter === 'shortfall' ? 'bg-[#D13939] text-white shadow-xs' : 'text-[#71808A] hover:text-[#17232B]'
                }`}
              >
                Shortfalls Only
              </button>
              <button
                onClick={() => setGapDirectionFilter('surplus')}
                className={`px-2.5 py-1 text-[11px] font-medium rounded-[6px] transition-all cursor-pointer ${
                  gapDirectionFilter === 'surplus' ? 'bg-[#16A77A] text-white shadow-xs' : 'text-[#71808A] hover:text-[#17232B]'
                }`}
              >
                Surpluses Only
              </button>
            </div>

            {/* Metric Toggle */}
            <div className="flex items-center bg-[#F4F6F7] p-0.5 rounded-[8px] border border-[#E5EAED]">
              <button
                onClick={() => setGapMetric('quantity')}
                className={`px-2.5 py-1 text-[11px] font-medium rounded-[6px] transition-all cursor-pointer ${
                  gapMetric === 'quantity' ? 'bg-white text-[#17232B] shadow-xs' : 'text-[#71808A]'
                }`}
              >
                Units
              </button>
              <button
                onClick={() => setGapMetric('percentage')}
                className={`px-2.5 py-1 text-[11px] font-medium rounded-[6px] transition-all cursor-pointer ${
                  gapMetric === 'percentage' ? 'bg-white text-[#17232B] shadow-xs' : 'text-[#71808A]'
                }`}
              >
                Gap %
              </button>
            </div>

            {/* Year Selector */}
            <select
              value={gapYearFilter}
              onChange={(e) => setGapYearFilter(e.target.value)}
              className="crm-input px-2.5 py-1 text-[12px] font-medium cursor-pointer"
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
              <CartesianGrid strokeDasharray="3 3" stroke="#E5EAED" horizontal={false} />
              <XAxis
                type="number"
                stroke="#71808A"
                fontSize={11}
                tickLine={false}
                axisLine={false}
                tickFormatter={(val) => (gapMetric === 'quantity' ? formatUnits(val) : `${val}%`)}
              />
              <YAxis
                type="category"
                dataKey="label"
                stroke="#71808A"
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
                      <div className="bg-white border border-[#E5EAED] rounded-[10px] p-3 shadow-[0_10px_25px_-5px_rgba(23,35,43,0.1)] text-[12px] space-y-1">
                        <p className="font-semibold text-[#17232B]">{d.label}</p>
                        <p className="text-[#71808A]">Demand: {formatUnits(d.demand)} units</p>
                        <p className="text-[#71808A]">Purchases: {formatUnits(d.purchased)} units</p>
                        <p className={`font-semibold ${d.isShortfall ? 'text-[#D13939]' : 'text-[#16A77A]'}`}>
                          Net Gap: {d.diff >= 0 ? `+${formatUnits(d.diff)}` : formatUnits(d.diff)} units ({d.pct.toFixed(1)}%)
                        </p>
                        <p className="text-[10px] text-[#71808A] uppercase font-medium">Priority: {d.priority}</p>
                      </div>
                    );
                  }
                  return null;
                }}
              />
              <Bar dataKey="val" name="Sourcing Discrepancy" radius={[0, 6, 6, 0]} maxBarSize={20}>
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
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#202B32]/50 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-[14px] bg-white border border-[#E5EAED] shadow-2xl p-6">
            <div className="flex items-center justify-between pb-4 border-b border-[#E5EAED]">
              <div className="flex items-center gap-2">
                <Layers className="h-4 w-4 text-[#F47721]" />
                <h3 className="text-[15px] font-semibold text-[#17232B]">
                  BOM Specifications: {selectedSku.sku_code}
                </h3>
              </div>
              <button
                onClick={() => setSelectedSku(null)}
                className="rounded-[8px] p-1.5 text-[#71808A] hover:bg-[#F4F6F7] hover:text-[#17232B] transition-colors cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4 py-4 text-[12px]">
              <div className="p-3.5 rounded-[10px] bg-[#F4F6F7] border border-[#E5EAED] space-y-1">
                <span className="font-semibold text-[#17232B] block text-[13px]">
                  {selectedSku.name}
                </span>
                <span className="text-[#71808A] block">
                  Material Group: {selectedSku.category}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="p-3 rounded-[10px] bg-white border border-[#E5EAED]">
                  <span className="text-[#71808A] text-[11px] block">Historical Demand</span>
                  <strong className="text-[16px] font-semibold text-[#17232B] block mt-0.5 tabular-nums">
                    {selectedSku.demand_quantity.toLocaleString()} units
                  </strong>
                </div>
                <div className="p-3 rounded-[10px] bg-white border border-[#E5EAED]">
                  <span className="text-[#71808A] text-[11px] block">Purchased Volume</span>
                  <strong className="text-[16px] font-semibold text-[#16A77A] block mt-0.5 tabular-nums">
                    {selectedSku.purchased_quantity.toLocaleString()} units
                  </strong>
                </div>
              </div>

              <div className="p-3.5 rounded-[10px] bg-[#F4F6F7] border border-[#E5EAED]">
                <b className="text-[12px] font-semibold text-[#17232B] block mb-1">
                  BOM Supplier Coverage & Specifications:
                </b>
                <p className="text-[11px] text-[#71808A] leading-relaxed">
                  Material <span className="font-mono font-semibold text-[#17232B]">{selectedSku.id}</span> ({selectedSku.product_category || 'Footwear'}, Base UOM: <span className="font-mono font-medium">{selectedSku.base_uom || 'PAA'}</span>) is mapped to{' '}
                  <strong className="text-[#17232B] font-semibold">{selectedSku.supplier_count ?? 0} qualified sourcing partner(s)</strong>
                  {selectedSku.avg_lead_time_days ? ` with ${selectedSku.avg_lead_time_days} days average contracted lead time.` : '.'}
                </p>
              </div>
            </div>

            <div className="flex justify-end pt-3 border-t border-[#E5EAED]">
              <button
                onClick={() => setSelectedSku(null)}
                className="crm-btn-secondary px-4 py-2 text-[12px] font-medium cursor-pointer"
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
