import React, { useState, useEffect, useCallback } from 'react';
import {
  Box,
  Layers,
  X,
  TrendingUp,
  ShoppingCart,
  BarChart3,
} from 'lucide-react';

import {
  skuService,
  type HistoricalSKU,
} from '../../services/sku-service';

import {
  DataTable,
  type Column,
} from '../../components/data-display/DataTable';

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

    void fetchSkus(controller.signal);

    const handleExternalRefresh = () => {
      handleManualRefresh();
    };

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
        <span className="font-mono font-semibold text-[#E87524]">
          {item.sku_code}
        </span>
      ),
    },
    {
      key: 'name',
      header: 'SKU Record',
      sortable: true,
      render: (item) => (
        <div>
          <span className="font-medium text-[#171717]">{item.name}</span>
          <p className="mt-0.5 text-[10px] text-[#888888]">
            Historical identifier — not a verified shoe model
          </p>
        </div>
      ),
    },
    {
      key: 'category',
      header: 'Category',
      sortable: true,
      render: (item) => (
        <span className="capitalize text-[#555555]">{item.category}</span>
      ),
    },
    {
      key: 'year',
      header: 'Latest Year',
      sortable: true,
      align: 'right',
      render: (item) => (
        <span className="font-mono text-[#555555]">{item.year}</span>
      ),
    },
    {
      key: 'demand_quantity',
      header: 'Historical Demand',
      sortable: true,
      align: 'right',
      render: (item) => (
        <span className="font-mono text-[#171717]">
          {item.demand_quantity.toLocaleString(undefined, {
            maximumFractionDigits: 2,
          })}
        </span>
      ),
    },
    {
      key: 'purchased_quantity',
      header: 'Purchased',
      sortable: true,
      align: 'right',
      render: (item) => (
        <span className="font-mono text-[#171717]">
          {item.purchased_quantity.toLocaleString(undefined, {
            maximumFractionDigits: 2,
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
          className={`font-mono font-medium ${
            item.quantity_difference > 0
              ? 'text-[#C95713]'
              : item.quantity_difference < 0
              ? 'text-[#237A45]'
              : 'text-[#555555]'
          }`}
        >
          {item.quantity_difference.toLocaleString(undefined, {
            maximumFractionDigits: 2,
          })}
        </span>
      ),
    },
    {
      key: 'gap_percentage',
      header: 'Latest Gap %',
      sortable: true,
      align: 'right',
      render: (item) => (
        <span
          className={`font-mono font-medium ${
            item.gap_percentage > 0
              ? 'text-[#C95713]'
              : item.gap_percentage < 0
              ? 'text-[#237A45]'
              : 'text-[#555555]'
          }`}
        >
          {item.gap_percentage.toFixed(2)}%
        </span>
      ),
    },
    {
      key: 'actions',
      header: 'Materials (BOM)',
      align: 'right',
      render: (item) => (
        <button
          onClick={() => setSelectedSku(item)}
          className="inline-flex items-center gap-1 rounded-md border border-[#F2B184] bg-[#FFF1E7] px-2.5 py-1 text-xs font-medium text-[#C95713] transition-colors hover:bg-[#FFE5D3] cursor-pointer"
        >
          <Layers className="h-3 w-3" />
          BOM Status
        </button>
      ),
    },
  ];

  const totalDemand = (skus ?? []).reduce(
    (sum, sku) => sum + sku.demand_quantity,
    0
  );

  const totalPurchased = (skus ?? []).reduce(
    (sum, sku) => sum + sku.purchased_quantity,
    0
  );

  const skuCount = skus?.length ?? 0;

  return (
    <div className="space-y-6">
      {/* Historical data notice */}
      <div className="rounded-lg border border-[#F2C6A6] bg-[#FFF1E7] px-4 py-3">
        <div className="flex items-start gap-3">
          <BarChart3 className="mt-0.5 h-5 w-5 shrink-0 text-[#A94F16]" />

          <div>
            <p className="text-sm font-semibold text-[#A94F16]">
              Historical procurement SKU analysis
            </p>

            <p className="mt-1 text-xs leading-relaxed text-[#555555]">
              Records are derived from historical demand, purchase, and
              procurement gap reports. SKU names and codes are generated
              identifiers, not verified product master data. Current stock,
              product costs, and BOM mappings are not available from this
              data source.
            </p>
          </div>
        </div>
      </div>

      {/* Summary cards */}
      {!error && !isLoading && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="rounded-lg border border-[#EAEAEA] bg-white p-4">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold uppercase tracking-wider text-[#888888]">
                Historical SKU Records
              </p>
              <div className="p-1 rounded bg-[#FFF1E7] text-[#E87524]">
                <Box className="h-4 w-4" />
              </div>
            </div>

            <p className="mt-2 text-2xl font-bold text-[#171717] font-sans">
              {skuCount.toLocaleString()}
            </p>

            <p className="mt-1 text-[11px] text-[#888888]">
              Unique identifiers in the gap-risk report
            </p>
          </div>

          <div className="rounded-lg border border-[#EAEAEA] bg-white p-4">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold uppercase tracking-wider text-[#888888]">
                Aggregated Demand
              </p>
              <div className="p-1 rounded bg-[#F8F8F8] text-[#555555]">
                <TrendingUp className="h-4 w-4" />
              </div>
            </div>

            <p className="mt-2 text-2xl font-bold text-[#171717] font-sans">
              {totalDemand.toLocaleString(undefined, {
                maximumFractionDigits: 0,
              })}
            </p>

            <p className="mt-1 text-[11px] text-[#888888]">
              Sum of available historical report rows
            </p>
          </div>

          <div className="rounded-lg border border-[#EAEAEA] bg-white p-4">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold uppercase tracking-wider text-[#888888]">
                Aggregated Purchases
              </p>
              <div className="p-1 rounded bg-[#EAF6EE] text-[#237A45]">
                <ShoppingCart className="h-4 w-4" />
              </div>
            </div>

            <p className="mt-2 text-2xl font-bold text-[#171717] font-sans">
              {totalPurchased.toLocaleString(undefined, {
                maximumFractionDigits: 0,
              })}
            </p>

            <p className="mt-1 text-[11px] text-[#888888]">
              Sum of available historical report rows
            </p>
          </div>
        </div>
      )}

      <DataTable
        columns={columns as unknown as Column<Record<string, unknown>>[]}
        data={skus as unknown as Record<string, unknown>[] | null}
        isLoading={isLoading}
        error={error}
        onRetry={handleManualRefresh}
        searchPlaceholder="Search historical SKU codes or records..."
        searchKey="name"
        emptyTitle="No historical SKU records found"
        emptyDescription="No SKU records were derived from the available procurement gap-risk report."
      />

      {/* BOM status modal */}
      {selectedSku && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#171717]/40 p-4 backdrop-blur-xs"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              setSelectedSku(null);
            }
          }}
        >
          <div className="w-full max-w-2xl overflow-hidden rounded-lg border border-[#EAEAEA] bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between border-b border-[#EAEAEA] pb-4">
              <div>
                <h3 className="flex items-center gap-2 text-base font-bold text-[#171717]">
                  <Box className="h-4 w-4 text-[#E87524]" />
                  {selectedSku.name} — BOM Availability
                </h3>

                <p className="mt-1 text-xs text-[#888888]">
                  Historical identifier:{' '}
                  <span className="font-mono text-[#E87524] font-medium">
                    {selectedSku.sku_code}
                  </span>
                </p>
              </div>

              <button
                onClick={() => setSelectedSku(null)}
                aria-label="Close BOM status modal"
                className="rounded-md p-1.5 text-[#888888] transition-colors hover:bg-[#F8F8F8] hover:text-[#171717] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="py-5">
              <div className="rounded-lg border border-[#EAEAEA] bg-[#F8F8F8] p-4">
                <div className="flex items-start gap-3">
                  <Layers className="mt-0.5 h-5 w-5 shrink-0 text-[#E87524]" />

                  <div>
                    <h4 className="text-sm font-semibold text-[#171717]">
                      Bill of Materials data unavailable
                    </h4>

                    <p className="mt-1.5 text-xs leading-relaxed text-[#555555]">
                      The current backend provides historical procurement
                      demand, purchases, gap-risk records, and forecast
                      evaluation metrics. It does not provide verified SKU
                      master records or SKU-to-commodity mappings.
                    </p>

                    <p className="mt-1.5 text-xs leading-relaxed text-[#555555]">
                      Material names, required quantities, units, and
                      per-pair requirements cannot be displayed reliably
                      until a BOM mapping endpoint and its data are available.
                    </p>
                  </div>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-md border border-[#EAEAEA] bg-white p-3">
                  <p className="text-[10px] uppercase font-semibold tracking-wide text-[#888888]">
                    Latest report year
                  </p>
                  <p className="mt-1 font-mono text-sm font-medium text-[#171717]">
                    {selectedSku.year}
                  </p>
                </div>

                <div className="rounded-md border border-[#EAEAEA] bg-white p-3">
                  <p className="text-[10px] uppercase font-semibold tracking-wide text-[#888888]">
                    Historical demand
                  </p>
                  <p className="mt-1 font-mono text-sm font-medium text-[#171717]">
                    {selectedSku.demand_quantity.toLocaleString(undefined, {
                      maximumFractionDigits: 2,
                    })}
                  </p>
                </div>

                <div className="rounded-md border border-[#EAEAEA] bg-white p-3">
                  <p className="text-[10px] uppercase font-semibold tracking-wide text-[#888888]">
                    Historical purchases
                  </p>
                  <p className="mt-1 font-mono text-sm font-medium text-[#171717]">
                    {selectedSku.purchased_quantity.toLocaleString(undefined, {
                      maximumFractionDigits: 2,
                    })}
                  </p>
                </div>
              </div>
            </div>

            <div className="flex justify-end border-t border-[#EAEAEA] pt-3">
              <button
                onClick={() => setSelectedSku(null)}
                className="rounded-md bg-[#F8F8F8] hover:bg-[#EAEAEA] border border-[#EAEAEA] px-4 py-2 text-xs font-medium text-[#171717] transition-colors cursor-pointer"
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
