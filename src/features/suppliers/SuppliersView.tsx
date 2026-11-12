import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { supplierService } from '../../services/supplier-service';
import { DataTable, type Column } from '../../components/data-display/DataTable';
import { StatusBadge } from '../../components/data-display/StatusBadge';
import type { Supplier, ApiError } from '../../types/api';

export const SuppliersView: React.FC = () => {
  const [suppliers, setSuppliers] = useState<Supplier[] | null>(null);
  const [selectedTier, setSelectedTier] = useState<string>('all');
  const [selectedStatus, setSelectedStatus] = useState<string>('all');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<ApiError | null>(null);

  const fetchSuppliers = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await supplierService.getSuppliers(
        {
          tier: selectedTier === 'all' ? undefined : selectedTier,
          status: selectedStatus === 'all' ? undefined : selectedStatus,
        },
        signal
      );
      const items: Supplier[] = Array.isArray(res) ? (res as Supplier[]) : [];
      setSuppliers(items);
      setError(null);
    } catch (err) {
      const apiErr = err as ApiError;
      if (apiErr?.kind !== 'aborted') {
        setError(apiErr);
        setSuppliers(null);
      }
    } finally {
      setIsLoading(false);
    }
  }, [selectedTier, selectedStatus]);

  const handleManualRefresh = useCallback(() => {
    setIsLoading(true);
    fetchSuppliers();
  }, [fetchSuppliers]);

  useEffect(() => {
    const controller = new AbortController();
    fetchSuppliers(controller.signal);

    const handleExternalRefresh = () => handleManualRefresh();
    window.addEventListener('ecco:refresh-data', handleExternalRefresh);
    return () => {
      controller.abort();
      window.removeEventListener('ecco:refresh-data', handleExternalRefresh);
    };
  }, [fetchSuppliers, handleManualRefresh]);

  // Derived metrics
  const supplierStats = useMemo(() => {
    if (!suppliers || suppliers.length === 0) return null;
    const total = suppliers.length;
    const tier1Count = suppliers.filter((s) => s.tier === 'Tier 1').length;
    const avgOTIF =
      suppliers.reduce((acc, s) => acc + (Number(s.on_time_delivery_rate) || 0), 0) / (total || 1);
    const avgESG =
      suppliers.reduce((acc, s) => acc + (Number(s.esg_compliance_score) || 0), 0) / (total || 1);
    return { total, tier1Count, avgOTIF: avgOTIF.toFixed(1), avgESG: avgESG.toFixed(1) };
  }, [suppliers]);

  const columns: Column<Supplier>[] = [
    {
      key: 'code',
      header: 'Supplier Code',
      sortable: true,
      render: (item) => (
        <span className="font-mono font-bold text-[#E57825]">{item.code}</span>
      ),
    },
    {
      key: 'name',
      header: 'Tannery / Supplier Name',
      sortable: true,
      render: (item) => (
        <div>
          <span className="font-semibold text-[#1F211F] block">{item.name}</span>
          {item.contact_email && (
            <span className="text-[11px] text-[#736E67] font-mono">
              {item.contact_email}
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'country',
      header: 'Location',
      sortable: true,
      render: (item) => <span className="text-[#736E67] font-medium">{item.country}</span>,
    },
    {
      key: 'tier',
      header: 'Supply Tier',
      sortable: true,
      render: (item) => <StatusBadge status={item.tier} size="sm" />,
    },
    {
      key: 'rating',
      header: 'Score Rating',
      sortable: true,
      align: 'center',
      render: (item) =>
        item.rating !== undefined && item.rating !== null ? (
          <span className="font-mono font-bold text-[#E57825]">
            {item.rating} / 5.0
          </span>
        ) : (
          <span className="text-[#736E67] italic text-[11px]">Unavailable</span>
        ),
    },
    {
      key: 'on_time_delivery_rate',
      header: 'On-Time (OTIF)',
      sortable: true,
      align: 'right',
      render: (item) =>
        item.on_time_delivery_rate !== undefined && item.on_time_delivery_rate !== null ? (
          <span
            className={`font-mono font-bold ${
              item.on_time_delivery_rate >= 90
                ? 'text-[#3F8B66]'
                : item.on_time_delivery_rate >= 80
                ? 'text-[#8D6B11]'
                : 'text-[#C35A54]'
            }`}
          >
            {item.on_time_delivery_rate}%
          </span>
        ) : (
          <span className="text-[#736E67] italic text-[11px]">Unavailable</span>
        ),
    },
    {
      key: 'esg_compliance_score',
      header: 'ESG Score',
      sortable: true,
      align: 'right',
      render: (item) =>
        item.esg_compliance_score !== undefined && item.esg_compliance_score !== null ? (
          <span className="font-mono font-bold text-[#3F8B66]">
            {item.esg_compliance_score}/100
          </span>
        ) : (
          <span className="text-[#736E67] italic text-[11px]">Unavailable</span>
        ),
    },
    {
      key: 'status',
      header: 'Status',
      sortable: true,
      render: (item) => <StatusBadge status={item.status} />,
    },
  ];

  return (
    <div className="space-y-6">
      {/* 4 Quick Supplier KPI Cards */}
      {supplierStats && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="card bg-[#FFFDF9] border border-[#E9E1D7] rounded-[18px] p-5 shadow-[0_14px_34px_rgba(37,31,25,0.07)]">
            <label className="text-[11px] font-bold uppercase tracking-wider text-[#736E67] block mb-1">
              Total Qualified Suppliers
            </label>
            <strong className="text-2xl font-extrabold text-[#1F211F] block mt-1">
              {supplierStats.total}
            </strong>
            <span className="text-[11px] text-[#3F8B66] font-semibold">
              Global Sourcing Network
            </span>
          </div>

          <div className="card bg-[#FFFDF9] border border-[#E9E1D7] rounded-[18px] p-5 shadow-[0_14px_34px_rgba(37,31,25,0.07)]">
            <label className="text-[11px] font-bold uppercase tracking-wider text-[#736E67] block mb-1">
              Tier 1 Tanneries & Vendors
            </label>
            <strong className="text-2xl font-extrabold text-[#E57825] block mt-1">
              {supplierStats.tier1Count}
            </strong>
            <span className="text-[11px] text-[#736E67]">
              Strategic Primary Partners
            </span>
          </div>

          <div className="card bg-[#FFFDF9] border border-[#E9E1D7] rounded-[18px] p-5 shadow-[0_14px_34px_rgba(37,31,25,0.07)]">
            <label className="text-[11px] font-bold uppercase tracking-wider text-[#736E67] block mb-1">
              Average Network OTIF
            </label>
            <strong className="text-2xl font-extrabold text-[#3F8B66] block mt-1">
              {supplierStats.avgOTIF}%
            </strong>
            <span className="text-[11px] text-[#3F8B66] font-semibold">
              Target ≥ 95.0%
            </span>
          </div>

          <div className="card bg-[#FFFDF9] border border-[#E9E1D7] rounded-[18px] p-5 shadow-[0_14px_34px_rgba(37,31,25,0.07)]">
            <label className="text-[11px] font-bold uppercase tracking-wider text-[#736E67] block mb-1">
              Average ESG Rating
            </label>
            <strong className="text-2xl font-extrabold text-[#3F8B66] block mt-1">
              {supplierStats.avgESG}/100
            </strong>
            <span className="text-[11px] text-[#3F8B66] font-semibold">
              Leather Working Group Gold
            </span>
          </div>
        </div>
      )}

      {/* Tier & Status Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 bg-white border border-[#E2DBD1] p-1 rounded-[12px] shadow-sm">
          {['all', 'Tier 1', 'Tier 2', 'Tier 3'].map((tier) => (
            <button
              key={tier}
              onClick={() => {
                setIsLoading(true);
                setSelectedTier(tier);
              }}
              className={`px-3 py-1.5 rounded-[8px] text-xs font-bold transition-all cursor-pointer ${
                selectedTier === tier
                  ? 'bg-[#20231F] text-white shadow-sm'
                  : 'text-[#736E67] hover:text-[#1F211F] hover:bg-[#F0EBE3]'
              }`}
            >
              {tier === 'all' ? 'All Tiers' : tier}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5 bg-white border border-[#E2DBD1] p-1 rounded-[12px] shadow-sm">
          {['all', 'preferred', 'approved', 'under_review', 'inactive'].map((st) => (
            <button
              key={st}
              onClick={() => {
                setIsLoading(true);
                setSelectedStatus(st);
              }}
              className={`px-3 py-1.5 rounded-[8px] text-xs font-bold capitalize transition-all cursor-pointer ${
                selectedStatus === st
                  ? 'bg-[#20231F] text-white shadow-sm'
                  : 'text-[#736E67] hover:text-[#1F211F] hover:bg-[#F0EBE3]'
              }`}
            >
              {st === 'all' ? 'All Statuses' : st.replace('_', ' ')}
            </button>
          ))}
        </div>
      </div>

      <DataTable
        columns={columns as unknown as Column<Record<string, unknown>>[]}
        data={suppliers as unknown as Record<string, unknown>[] | null}
        isLoading={isLoading}
        error={error}
        onRetry={handleManualRefresh}
        searchPlaceholder="Search suppliers by name, code or location..."
        searchKey="name"
        emptyTitle="No supplier records found"
        emptyDescription="No tannery or vendor records exist in the PostgreSQL database matching your filter."
      />
    </div>
  );
};
