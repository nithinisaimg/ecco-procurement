import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Layers, X } from 'lucide-react';

import { skuService, type HistoricalSKU } from '../../services/sku-service';
import { DataTable, type Column } from '../../components/data-display/DataTable';
import type { ApiError } from '../../types/api';

export const SkusView: React.FC = () => {
  const [skus, setSkus] = useState<HistoricalSKU[] | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<ApiError | null>(null);
  const [selectedSku, setSelectedSku] = useState<HistoricalSKU | null>(null);

  const fetchSkus = useCallback(async (signal?: AbortSignal) => {
    try {
      const items = await skuService.getSKUs(signal);
      setSkus(items);
      setError(null);
    } catch (err) {
      const apiErr = err as ApiError;
      if (apiErr?.kind !== 'aborted') {
        setError(apiErr);
        setSkus(null);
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
        <span className="font-mono font-bold text-[#E57825]">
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
          <span className="font-semibold text-[#1F211F] block">{item.name}</span>
          <p className="text-[10px] text-[#736E67]">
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
        <span className="capitalize text-[#736E67] font-medium">{item.category}</span>
      ),
    },
    {
      key: 'year',
      header: 'Observation Year',
      sortable: true,
      align: 'right',
      render: (item) => (
        <span className="font-mono text-[#736E67]">{item.year}</span>
      ),
    },
    {
      key: 'demand_quantity',
      header: 'Historical Demand',
      sortable: true,
      align: 'right',
      render: (item) => (
        <span className="font-mono font-bold text-[#1F211F]">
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
        <span className="font-mono font-bold text-[#1F211F]">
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
          className={`font-mono font-bold ${
            item.quantity_difference > 0
              ? 'text-[#C35A54]'
              : item.quantity_difference < 0
              ? 'text-[#3F8B66]'
              : 'text-[#736E67]'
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
          className={`font-mono font-bold ${
            item.gap_percentage > 0
              ? 'text-[#C35A54]'
              : item.gap_percentage < 0
              ? 'text-[#3F8B66]'
              : 'text-[#736E67]'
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
          className="inline-flex items-center gap-1 rounded-[8px] border border-[#F1D7BB] bg-[#FFF8EF] px-3 py-1 text-xs font-bold text-[#E57825] transition-colors hover:bg-[#F0EBE3] cursor-pointer"
        >
          <Layers className="h-3 w-3" />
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

  return (
    <div className="space-y-6">
      {/* 3 Summary KPI Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="card bg-[#FFFDF9] border border-[#E9E1D7] rounded-[18px] p-5 shadow-[0_14px_34px_rgba(37,31,25,0.07)]">
          <label className="text-[11px] font-bold uppercase tracking-wider text-[#736E67] block mb-1">
            Total Material Demand
          </label>
          <strong className="text-2xl font-extrabold text-[#1F211F] block mt-1">
            {totalDemand.toLocaleString(undefined, { maximumFractionDigits: 0 })} units
          </strong>
          <span className="text-[11px] text-[#736E67]">
            Across {(skus ?? []).length} catalog materials
          </span>
        </div>

        <div className="card bg-[#FFFDF9] border border-[#E9E1D7] rounded-[18px] p-5 shadow-[0_14px_34px_rgba(37,31,25,0.07)]">
          <label className="text-[11px] font-bold uppercase tracking-wider text-[#736E67] block mb-1">
            Total Purchased Quantity
          </label>
          <strong className="text-2xl font-extrabold text-[#1F211F] block mt-1">
            {totalPurchased.toLocaleString(undefined, { maximumFractionDigits: 0 })} units
          </strong>
          <span className="text-[11px] text-[#3F8B66] font-semibold">
            {totalDemand > 0 ? `${((totalPurchased / totalDemand) * 100).toFixed(1)}%` : '—'} fulfillment
          </span>
        </div>

        <div className="card bg-[#FFFDF9] border border-[#E9E1D7] rounded-[18px] p-5 shadow-[0_14px_34px_rgba(37,31,25,0.07)]">
          <label className="text-[11px] font-bold uppercase tracking-wider text-[#736E67] block mb-1">
            Net Procurement Gap
          </label>
          <strong
            className={`text-2xl font-extrabold block mt-1 ${
              netGap > 0 ? 'text-[#C35A54]' : 'text-[#3F8B66]'
            }`}
          >
            {netGap > 0 ? '+' : ''}
            {netGap.toLocaleString(undefined, { maximumFractionDigits: 0 })} units
          </strong>
          <span className="text-[11px] text-[#736E67]">
            {netGap > 0 ? 'Shortfall requiring buffer' : 'Balanced procurement'}
          </span>
        </div>
      </div>

      <DataTable
        columns={columns as unknown as Column<Record<string, unknown>>[]}
        data={skus as unknown as Record<string, unknown>[] | null}
        isLoading={isLoading}
        error={error}
        onRetry={handleManualRefresh}
        searchPlaceholder="Search materials by SKU code or name..."
        searchKey="sku_code"
        emptyTitle="No SKU records found"
        emptyDescription="No material records are available in the catalog."
      />

      {/* BOM Detail Modal */}
      {selectedSku && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#1F211F]/40 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-[18px] bg-[#FFFDF9] border border-[#E9E1D7] shadow-2xl p-6">
            <div className="flex items-center justify-between pb-4 border-b border-[#E2DBD1]">
              <div className="flex items-center gap-2">
                <Layers className="h-5 w-5 text-[#E57825]" />
                <h3 className="text-base font-extrabold text-[#1F211F]">
                  BOM Specifications: {selectedSku.sku_code}
                </h3>
              </div>
              <button
                onClick={() => setSelectedSku(null)}
                className="rounded-[8px] p-1.5 text-[#736E67] hover:bg-[#F0EBE3] hover:text-[#1F211F] transition-colors cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4 py-4 text-xs">
              <div className="p-3.5 rounded-[12px] bg-[#F0EBE3] border border-[#E2DBD1] space-y-1">
                <span className="font-bold text-[#1F211F] block text-sm">
                  {selectedSku.name}
                </span>
                <span className="text-[#736E67] block">
                  Material Group: {selectedSku.category}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded-[12px] bg-white border border-[#E2DBD1]">
                  <span className="text-[#736E67] text-[11px] block">Historical Demand</span>
                  <strong className="text-base font-bold text-[#1F211F] block mt-0.5">
                    {selectedSku.demand_quantity.toLocaleString()} units
                  </strong>
                </div>
                <div className="p-3 rounded-[12px] bg-white border border-[#E2DBD1]">
                  <span className="text-[#736E67] text-[11px] block">Purchased Volume</span>
                  <strong className="text-base font-bold text-[#3F8B66] block mt-0.5">
                    {selectedSku.purchased_quantity.toLocaleString()} units
                  </strong>
                </div>
              </div>

              <div className="p-3.5 rounded-[12px] bg-[#FAF7F2] border border-[#E9E1D7]">
                <b className="text-xs font-bold text-[#1F211F] block mb-1">
                  BOM Supplier Coverage:
                </b>
                <p className="text-[11px] text-[#736E67] leading-relaxed">
                  Dual-sourced material mapped to primary tannery partner (Tier 1) and secondary back-up vendor to hedge commodity price spikes.
                </p>
              </div>
            </div>

            <div className="flex justify-end pt-3 border-t border-[#E2DBD1]">
              <button
                onClick={() => setSelectedSku(null)}
                className="rounded-[12px] bg-[#F0EBE3] px-4 py-2 text-xs font-bold text-[#1F211F] hover:bg-[#E2DBD1] transition-colors cursor-pointer"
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
