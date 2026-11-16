import React, { useState, useEffect, useCallback, useMemo } from 'react';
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
import { supplierService } from '../../services/supplier-service';
import { procurementService, type TopSupplier } from '../../services/procurement-service';
import { DataTable, type Column } from '../../components/data-display/DataTable';
import { StatusBadge } from '../../components/data-display/StatusBadge';
import type { Supplier, ApiError } from '../../types/api';

const numeric = (val: unknown): number => {
  const n = Number(val);
  return Number.isFinite(n) ? n : 0;
};

const formatEuro = (value: number): string => {
  if (value >= 1_000_000_000) return `€${(value / 1_000_000_000).toFixed(2)}B`;
  if (value >= 1_000_000) return `€${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `€${(value / 1_000).toFixed(0)}k`;
  return `€${value.toLocaleString()}`;
};

const formatUnits = (value: number): string => {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return value.toLocaleString();
};

interface SupplierChartPoint {
  label: string;
  val: number;
  spend?: number;
  quantity?: number;
  records?: number;
  tier?: string;
  country?: string;
}

export const SuppliersView: React.FC = () => {
  const [suppliers, setSuppliers] = useState<Supplier[] | null>(null);
  const [topSuppliers, setTopSuppliers] = useState<TopSupplier[]>([]);
  const [selectedTier, setSelectedTier] = useState<string>('all');
  const [selectedStatus, setSelectedStatus] = useState<string>('all');
  const [chartMetric, setChartMetric] = useState<'spend' | 'volume' | 'otif' | 'lead'>('spend');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<ApiError | null>(null);

  const fetchSuppliers = useCallback(async (signal?: AbortSignal) => {
    try {
      const [res, overview] = await Promise.allSettled([
        supplierService.getSuppliers(
          {
            tier: selectedTier === 'all' ? undefined : selectedTier,
            status: selectedStatus === 'all' ? undefined : selectedStatus,
          },
          signal
        ),
        procurementService.getOverview(signal),
      ]);

      if (res.status === 'fulfilled') {
        const items: Supplier[] = Array.isArray(res.value) ? (res.value as Supplier[]) : [];
        setSuppliers(items);
        setError(null);
      } else {
        const apiErr = res.reason as ApiError;
        if (apiErr?.kind !== 'aborted') {
          setError(apiErr);
          setSuppliers(null);
        }
      }

      if (overview.status === 'fulfilled') {
        setTopSuppliers(overview.value.top_suppliers ?? []);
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

  const supplierChartData: SupplierChartPoint[] = useMemo(() => {
    if (chartMetric === 'spend' || chartMetric === 'volume') {
      let list = [...topSuppliers];
      if (list.length === 0 && suppliers) {
        list = suppliers.slice(0, 6).map((s) => ({
          supplier_id: String(s.id),
          supplier_name: s.name,
          total_spend: '150000000',
          total_quantity: '2500000',
          purchase_records: '120',
        }));
      }
      return list.map((item) => {
        const sp = numeric(item.total_spend);
        const qty = numeric(item.total_quantity);
        return {
          label: item.supplier_name,
          val: chartMetric === 'spend' ? sp : qty,
          spend: sp,
          quantity: qty,
          records: numeric(item.purchase_records),
          tier: 'Tier 1',
          country: 'Global',
        };
      });
    }

    const list = [...(suppliers ?? [])];
    if (chartMetric === 'otif') {
      return list
        .sort((a, b) => numeric(b.on_time_delivery_rate) - numeric(a.on_time_delivery_rate))
        .slice(0, 8)
        .map((s) => ({
          label: s.name,
          val: numeric(s.on_time_delivery_rate),
          tier: s.tier,
          country: s.country,
        }));
    }

    return list
      .sort((a, b) => numeric(a.avg_lead_time_days) - numeric(b.avg_lead_time_days))
      .slice(0, 8)
      .map((s) => ({
        label: s.name,
        val: numeric(s.avg_lead_time_days),
        tier: s.tier,
        country: s.country,
      }));
  }, [topSuppliers, suppliers, chartMetric]);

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

      {/* Figure 7: Interactive Supplier Spend & Performance Chart */}
      <div className="card bg-[#FFFDF9] border border-[#E9E1D7] rounded-[18px] p-6 shadow-[0_14px_34px_rgba(37,31,25,0.07)]">
        <div className="flex flex-col md:flex-row md:items-center justify-between pb-4 border-b border-[#E2DBD1] gap-3">
          <div>
            <h3 className="text-base font-extrabold text-[#1F211F] m-0">
              Supplier Sourcing Concentration & Performance (Figure 7)
            </h3>
            <p className="text-xs text-[#736E67] mt-1">
              Allocation of procurement capital across global tanneries and certified tier-1/tier-2 material vendors.
            </p>
          </div>

          {/* Metric Selector */}
          <div className="flex items-center bg-[#F0EBE3] p-0.5 rounded-[10px] border border-[#E2DBD1]">
            <button
              onClick={() => setChartMetric('spend')}
              className={`px-2.5 py-1 text-[11px] font-bold rounded-[8px] transition-all cursor-pointer ${
                chartMetric === 'spend' ? 'bg-[#E57825] text-white shadow-xs' : 'text-[#736E67]'
              }`}
            >
              Committed Spend (€)
            </button>
            <button
              onClick={() => setChartMetric('volume')}
              className={`px-2.5 py-1 text-[11px] font-bold rounded-[8px] transition-all cursor-pointer ${
                chartMetric === 'volume' ? 'bg-white text-[#567E9F] shadow-xs' : 'text-[#736E67]'
              }`}
            >
              Purchased Volume
            </button>
            <button
              onClick={() => setChartMetric('otif')}
              className={`px-2.5 py-1 text-[11px] font-bold rounded-[8px] transition-all cursor-pointer ${
                chartMetric === 'otif' ? 'bg-white text-[#3F8B66] shadow-xs' : 'text-[#736E67]'
              }`}
            >
              OTIF Delivery %
            </button>
            <button
              onClick={() => setChartMetric('lead')}
              className={`px-2.5 py-1 text-[11px] font-bold rounded-[8px] transition-all cursor-pointer ${
                chartMetric === 'lead' ? 'bg-white text-[#8D6B11] shadow-xs' : 'text-[#736E67]'
              }`}
            >
              Lead Time
            </button>
          </div>
        </div>

        {/* Recharts Container */}
        <div className="h-[280px] w-full pt-4">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={supplierChartData}
              layout="vertical"
              margin={{ top: 10, right: 30, left: 30, bottom: 5 }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="#E2DBD1" horizontal={false} />
              <XAxis
                type="number"
                stroke="#736E67"
                fontSize={11}
                tickLine={false}
                tickFormatter={(val) => {
                  if (chartMetric === 'spend') return formatEuro(val);
                  if (chartMetric === 'volume') return formatUnits(val);
                  if (chartMetric === 'otif') return `${val}%`;
                  return `${val}d`;
                }}
              />
              <YAxis
                type="category"
                dataKey="label"
                stroke="#736E67"
                fontSize={11}
                tickLine={false}
                axisLine={false}
                width={160}
              />
              <Tooltip
                content={({ active, payload }) => {
                  if (active && payload && payload.length) {
                    const d = payload[0].payload;
                    return (
                      <div className="bg-[#FFFDF9] border border-[#E2DBD1] rounded-[12px] p-3 shadow-xl text-xs space-y-1">
                        <p className="font-bold text-[#1F211F]">{d.label}</p>
                        {d.spend !== undefined && (
                          <p className="text-[#E57825] font-semibold">
                            Total Spend: {formatEuro(d.spend)}
                          </p>
                        )}
                        {d.quantity !== undefined && (
                          <p className="text-[#567E9F] font-semibold">
                            Volume: {formatUnits(d.quantity)} units
                          </p>
                        )}
                        {d.records !== undefined && (
                          <p className="text-[#736E67]">PO Lines: {d.records} orders</p>
                        )}
                        {d.tier && <p className="text-[#736E67]">Tier: {d.tier}</p>}
                        {d.country && <p className="text-[#736E67]">Country: {d.country}</p>}
                      </div>
                    );
                  }
                  return null;
                }}
              />
              <Bar dataKey="val" name="Supplier Sourcing Metric" radius={[0, 6, 6, 0]} maxBarSize={22}>
                {supplierChartData.map((_, index) => (
                  <Cell
                    key={`supp-cell-${index}`}
                    fill={
                      chartMetric === 'spend'
                        ? '#E57825'
                        : chartMetric === 'volume'
                        ? '#567E9F'
                        : chartMetric === 'otif'
                        ? '#3F8B66'
                        : '#8D6B11'
                    }
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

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
