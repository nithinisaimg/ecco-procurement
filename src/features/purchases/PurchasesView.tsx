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
    fetchPurchases(controller.signal);

    const handleExternalRefresh = () => handleManualRefresh();
    window.addEventListener('ecco:refresh-data', handleExternalRefresh);
    return () => {
      controller.abort();
      window.removeEventListener('ecco:refresh-data', handleExternalRefresh);
    };
  }, [fetchPurchases, handleManualRefresh]);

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
        <span className="font-mono font-bold text-[#E57825]">
          {item.po_number}
        </span>
      ),
    },
    {
      key: 'supplier_name',
      header: 'Supplier / Tannery',
      sortable: true,
      render: (item) => (
        <span className="font-semibold text-[#1F211F]">
          {item.supplier_name || `Supplier #${item.supplier_id}`}
        </span>
      ),
    },
    {
      key: 'commodity_name',
      header: 'Material / Commodity',
      sortable: true,
      render: (item) => (
        <span className="text-[#736E67] font-medium">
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
        <span className="font-mono font-medium text-[#1F211F]">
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
        <span className="font-mono text-[#736E67]">
          {item.currency || 'EUR'} {Number(item.unit_price || 0).toFixed(2)}
        </span>
      ),
    },
    {
      key: 'total_amount',
      header: 'Total Purchase Value',
      sortable: true,
      align: 'right',
      render: (item) => (
        <span className="font-mono font-bold text-[#3F8B66]">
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
        <span className="font-mono text-[#736E67]">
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
    <div className="space-y-6">
      {/* Historical Data Notice */}
      <div className="card rounded-[18px] border border-[#F1D7BB] bg-[#FFF8EF] px-5 py-4 shadow-[0_14px_34px_rgba(37,31,25,0.07)]">
        <p className="text-sm text-[#E57825] font-extrabold">
          Authoritative PostgreSQL Procurement Ledger
        </p>
        <p className="text-xs text-[#736E67] mt-1 leading-relaxed">
          Historical material procurement transactions from 2020–2024. All order amounts and unit costs are grounded in genuine database records.
        </p>
      </div>

      {/* Status Filter Tabs */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {statusFilters.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setSelectedStatus(tab.id)}
            className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition-all shrink-0 cursor-pointer ${
              selectedStatus === tab.id
                ? 'bg-[#20231F] text-white shadow-sm'
                : 'bg-white text-[#736E67] hover:text-[#1F211F] hover:bg-[#F0EBE3] border border-[#E2DBD1]'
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
        emptyDescription="No purchase records were found matching your current filter in the PostgreSQL database."
      />
    </div>
  );
};
