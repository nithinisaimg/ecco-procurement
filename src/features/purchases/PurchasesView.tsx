import React, { useState, useEffect, useCallback } from 'react';

import { purchaseService } from '../../services/purchase-service';
import { DataTable, type Column } from '../../components/data-display/DataTable';
import { StatusBadge } from '../../components/data-display/StatusBadge';
import type { PurchaseOrder, ApiError } from '../../types/api';

export const PurchasesView: React.FC = () => {
  const [purchases, setPurchases] = useState<PurchaseOrder[] | null>(null);
  const [selectedStatus, setSelectedStatus] = useState<string>('all');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<ApiError | null>(null);

  const fetchPurchases = useCallback(async (signal?: AbortSignal) => {
    try {
      // Fetch historical purchases without applying operational
      // status filters that are not available in the database.
      const res = await purchaseService.getPurchases(
        { page: 1, limit: 100 },
        signal
      );

      const items: PurchaseOrder[] = Array.isArray(res)
        ? (res as PurchaseOrder[])
        : [];

      setPurchases(items);
      setError(null);
    } catch (err) {
      const apiErr = err as ApiError;

      if (apiErr?.kind !== 'aborted') {
        setError(apiErr);
        setPurchases(null);
      }
    } finally {
      setIsLoading(false);
    }
  }, []);

  const handleManualRefresh = useCallback(() => {
    setIsLoading(true);
    fetchPurchases();
  }, [fetchPurchases]);

  useEffect(() => {
    const controller = new AbortController();

    Promise.resolve().then(() => {
      fetchPurchases(controller.signal);
    });

    const handleExternalRefresh = () => handleManualRefresh();

    window.addEventListener('ecco:refresh-data', handleExternalRefresh);

    return () => {
      controller.abort();
      window.removeEventListener('ecco:refresh-data', handleExternalRefresh);
    };
  }, [fetchPurchases, handleManualRefresh]);

  // Historical records are not assigned operational PO statuses.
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
        <span className="font-mono font-semibold text-[#E87524]">
          {item.po_number}
        </span>
      ),
    },
    {
      key: 'supplier_name',
      header: 'Supplier / Tannery',
      sortable: true,
      render: (item) => (
        <span className="font-medium text-[#171717]">
          {item.supplier_name || `Supplier #${item.supplier_id}`}
        </span>
      ),
    },
    {
      key: 'commodity_name',
      header: 'Material / Commodity',
      sortable: true,
      render: (item) => (
        <span className="text-[#555555]">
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
        <span className="font-mono font-medium text-[#171717]">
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
        <span className="font-mono text-[#555555]">
          {item.currency || 'EUR'}{' '}
          {Number(item.unit_price || 0).toFixed(2)}
        </span>
      ),
    },
    {
      key: 'total_amount',
      header: 'Total Purchase Value',
      sortable: true,
      align: 'right',
      render: (item) => (
        <span className="font-mono font-bold text-[#237A45]">
          {item.currency || 'EUR'}{' '}
          {Number(item.total_amount || 0).toLocaleString(undefined, {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          })}
        </span>
      ),
    },
    {
      key: 'order_date',
      header: 'Purchase Date',
      sortable: true,
      render: (item) => (
        <span className="font-mono text-[#888888]">
          {item.order_date || '—'}
        </span>
      ),
    },
    {
      key: 'expected_delivery_date',
      header: 'Expected Delivery',
      sortable: true,
      render: (item) => (
        <span className="font-mono text-[#888888]">
          {item.expected_delivery_date || '—'}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Record Type',
      sortable: true,
      render: (item) => (
        <StatusBadge status={item.status} type="po" />
      ),
    },
  ];

  const statusFilters = [
    { id: 'all', label: 'All Orders' },
    { id: 'ordered', label: 'Ordered' },
    { id: 'in_transit', label: 'In Transit' },
    { id: 'delivered', label: 'Delivered' },
    { id: 'draft', label: 'Draft' },
  ];

  return (
    <div className="space-y-6">
      {/* Historical Data Notice */}
      <div className="rounded-lg border border-[#F2C6A6] bg-[#FFF1E7] px-4 py-3">
        <p className="text-sm text-[#A94F16] font-semibold">
          Historical Procurement Records
        </p>
        <p className="text-xs text-[#555555] mt-1 leading-relaxed">
          These records represent historical purchases from 2020–2024.
          Live order statuses and expected delivery dates are not
          available in the source database.
        </p>
      </div>

      {/* Status Filter Tabs */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {statusFilters.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setSelectedStatus(tab.id)}
            className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors shrink-0 cursor-pointer ${
              selectedStatus === tab.id
                ? 'bg-[#FFF1E7] text-[#C95713] border border-[#E87524] font-semibold'
                : 'bg-white text-[#555555] hover:text-[#171717] hover:bg-[#F8F8F8] border border-[#EAEAEA]'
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
        searchPlaceholder="Search by reference or supplier name..."
        searchKey="po_number"
        emptyTitle={
          selectedStatus === 'all'
            ? 'No purchase records found'
            : `No ${statusFilters.find((tab) => tab.id === selectedStatus)?.label} records found`
        }
        emptyDescription={
          selectedStatus === 'all'
            ? 'No historical purchase records were found in the PostgreSQL database.'
            : 'The historical dataset does not contain operational order statuses. Only historical purchase records are currently available.'
        }
      />
    </div>
  );
};
