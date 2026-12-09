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
import { useCurrency } from '../../context/CurrencyContext';
import type { Supplier, ApiError } from '../../types/api';

const numeric = (val: unknown): number => {
  const n = Number(val);
  return Number.isFinite(n) ? n : 0;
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
  const { formatCurrency, config } = useCurrency();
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
        procurementService.getTopSuppliers(signal),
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
    const withOtif = suppliers.filter((s) => s.on_time_delivery_rate !== null && s.on_time_delivery_rate !== undefined);
    const avgOTIF = withOtif.length
      ? withOtif.reduce((acc, s) => acc + Number(s.on_time_delivery_rate), 0) / withOtif.length
      : 0;
    const withEsg = suppliers.filter((s) => s.esg_compliance_score !== null && s.esg_compliance_score !== undefined);
    const avgESG = withEsg.length
      ? (withEsg.reduce((acc, s) => acc + Number(s.esg_compliance_score), 0) / withEsg.length).toFixed(1)
      : null;
    return { total, tier1Count, avgOTIF: avgOTIF.toFixed(1), avgESG };
  }, [suppliers]);

  const supplierChartData: SupplierChartPoint[] = useMemo(() => {
    if (chartMetric === 'spend' || chartMetric === 'volume') {
      const suppMap = new Map((suppliers ?? []).map((s) => [String(s.id), s]));
      return [...topSuppliers].slice(0, 8).map((item) => {
        const sp = numeric(item.total_spend);
        const qty = numeric(item.total_quantity);
        const matched = suppMap.get(String(item.supplier_id));
        return {
          label: item.supplier_name,
          val: chartMetric === 'spend' ? sp : qty,
          spend: sp,
          quantity: qty,
          records: numeric(item.purchase_records),
          tier: matched?.tier || item.vendor_tier || 'Strategic',
          country: matched?.country || item.vendor_country || '—',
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
        <span className="font-mono font-bold text-[#F47721]">{item.code}</span>
      ),
    },
    {
      key: 'name',
      header: 'Tannery / Supplier Name',
      sortable: true,
      render: (item) => (
        <div>
          <span className="font-semibold text-[#17232B] block">{item.name}</span>
          {item.contact_email && (
            <span className="text-[11px] text-[#71808A] font-mono">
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
      render: (item) => <span className="text-[#71808A] font-medium">{item.country}</span>,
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
          <span className="font-mono font-bold text-[#F47721]">
            {item.rating} / 5.0
          </span>
        ) : (
          <span className="text-[#71808A] italic text-[11px]">Unavailable</span>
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
                ? 'text-[#16A77A]'
                : item.on_time_delivery_rate >= 80
                ? 'text-[#F47721]'
                : 'text-[#D13939]'
            }`}
          >
            {item.on_time_delivery_rate}%
          </span>
        ) : (
          <span className="text-[#71808A] italic text-[11px]">Unavailable</span>
        ),
    },
    {
      key: 'esg_compliance_score',
      header: 'ESG Score',
      sortable: true,
      align: 'right',
      render: (item) =>
        item.esg_compliance_score !== undefined && item.esg_compliance_score !== null ? (
          <span className="font-mono font-bold text-[#16A77A]">
            {item.esg_compliance_score}/100
          </span>
        ) : (
          <span className="text-[#71808A] italic text-[11px]">Unavailable</span>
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
          <div className="card bg-white border border-[#E5EAED] rounded-[16px] p-5 shadow-[0_1px_3px_rgba(16,24,40,0.05)]">
            <label className="text-[11px] font-bold uppercase tracking-wider text-[#71808A] block mb-1">
              Total Qualified Suppliers
            </label>
            <strong className="text-2xl font-extrabold text-[#17232B] block mt-1">
              {supplierStats.total}
            </strong>
            <span className="text-[11px] text-[#16A77A] font-semibold">
              Global Sourcing Network
            </span>
          </div>

          <div className="card bg-white border border-[#E5EAED] rounded-[16px] p-5 shadow-[0_1px_3px_rgba(16,24,40,0.05)]">
            <label className="text-[11px] font-bold uppercase tracking-wider text-[#71808A] block mb-1">
              Tier 1 Tanneries & Vendors
            </label>
            <strong className="text-2xl font-extrabold text-[#F47721] block mt-1">
              {supplierStats.tier1Count}
            </strong>
            <span className="text-[11px] text-[#71808A]">
              Strategic Primary Partners
            </span>
          </div>

          <div className="card bg-white border border-[#E5EAED] rounded-[16px] p-5 shadow-[0_1px_3px_rgba(16,24,40,0.05)]">
            <label className="text-[11px] font-bold uppercase tracking-wider text-[#71808A] block mb-1">
              Average Network OTIF
            </label>
            <strong className="text-2xl font-extrabold text-[#16A77A] block mt-1">
              {supplierStats.avgOTIF}%
            </strong>
            <span className="text-[11px] text-[#16A77A] font-semibold">
              Target ≥ 95.0%
            </span>
          </div>

          <div className="card bg-white border border-[#E5EAED] rounded-[16px] p-5 shadow-[0_1px_3px_rgba(16,24,40,0.05)]">
            <label className="text-[11px] font-bold uppercase tracking-wider text-[#71808A] block mb-1">
              Average ESG Rating
            </label>
            <strong className="text-2xl font-extrabold text-[#16A77A] block mt-1">
              {supplierStats.avgESG !== null ? `${supplierStats.avgESG}/100` : 'N/A'}
            </strong>
            <span className="text-[11px] text-[#71808A] font-semibold">
              {supplierStats.avgESG !== null ? 'Verified Compliance Score' : 'Not recorded in synthetic dataset'}
            </span>
          </div>
        </div>
      )}

      {/* Interactive Supplier Spend & Performance Chart */}
      <div className="card bg-white border border-[#E5EAED] rounded-[16px] p-6 shadow-[0_1px_3px_rgba(16,24,40,0.05)]">
        <div className="flex flex-col md:flex-row md:items-center justify-between pb-4 border-b border-[#E5EAED] gap-3">
          <div>
            <h3 className="text-base font-extrabold text-[#17232B] m-0">
              Supplier Sourcing Concentration & Performance
            </h3>
            <p className="text-xs text-[#71808A] mt-1">
              Allocation of procurement capital across global tanneries and certified tier-1/tier-2 material vendors.
            </p>
          </div>

          {/* Metric Selector */}
          <div className="flex items-center bg-[#F4F6F7] p-0.5 rounded-[10px] border border-[#E5EAED]">
            <button
              onClick={() => setChartMetric('spend')}
              className={`px-2.5 py-1 text-[11px] font-bold rounded-[8px] transition-all cursor-pointer ${
                chartMetric === 'spend' ? 'bg-[#2867E8] text-white shadow-xs' : 'text-[#71808A]'
              }`}
            >
              Committed Spend ({config.symbol})
            </button>
            <button
              onClick={() => setChartMetric('volume')}
              className={`px-2.5 py-1 text-[11px] font-bold rounded-[8px] transition-all cursor-pointer ${
                chartMetric === 'volume' ? 'bg-[#202B32] text-white shadow-xs' : 'text-[#71808A]'
              }`}
            >
              Purchased Volume
            </button>
            <button
              onClick={() => setChartMetric('otif')}
              className={`px-2.5 py-1 text-[11px] font-bold rounded-[8px] transition-all cursor-pointer ${
                chartMetric === 'otif' ? 'bg-[#16A77A] text-white shadow-xs' : 'text-[#71808A]'
              }`}
            >
              OTIF Delivery %
            </button>
            <button
              onClick={() => setChartMetric('lead')}
              className={`px-2.5 py-1 text-[11px] font-bold rounded-[8px] transition-all cursor-pointer ${
                chartMetric === 'lead' ? 'bg-[#F47721] text-white shadow-xs' : 'text-[#71808A]'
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
              <CartesianGrid strokeDasharray="3 3" stroke="#E5EAED" horizontal={false} />
              <XAxis
                type="number"
                stroke="#71808A"
                fontSize={11}
                tickLine={false}
                tickFormatter={(val) => {
                  if (chartMetric === 'spend') return formatCurrency(val);
                  if (chartMetric === 'volume') return formatUnits(val);
                  if (chartMetric === 'otif') return `${val}%`;
                  return `${val}d`;
                }}
              />
              <YAxis
                type="category"
                dataKey="label"
                stroke="#71808A"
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
                      <div className="bg-white border border-[#E5EAED] rounded-[12px] p-3 shadow-xl text-xs space-y-1">
                        <p className="font-bold text-[#17232B]">{d.label}</p>
                        {d.spend !== undefined && (
                          <p className="text-[#2867E8] font-semibold">
                            Total Spend: {formatCurrency(d.spend)}
                          </p>
                        )}
                        {d.quantity !== undefined && (
                          <p className="text-[#71808A] font-semibold">
                            Volume: {formatUnits(d.quantity)} units
                          </p>
                        )}
                        {d.records !== undefined && (
                          <p className="text-[#71808A]">PO Lines: {d.records} orders</p>
                        )}
                        {d.tier && <p className="text-[#71808A]">Tier: {d.tier}</p>}
                        {d.country && <p className="text-[#71808A]">Country: {d.country}</p>}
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
                        ? '#2867E8'
                        : chartMetric === 'volume'
                        ? '#71808A'
                        : chartMetric === 'otif'
                        ? '#16A77A'
                        : '#F47721'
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
        <div className="flex items-center gap-1.5 bg-white border border-[#E5EAED] p-1 rounded-[12px] shadow-sm">
          {['all', 'Tier 1', 'Tier 2', 'Tier 3'].map((tier) => (
            <button
              key={tier}
              onClick={() => {
                setIsLoading(true);
                setSelectedTier(tier);
              }}
              className={`px-3 py-1.5 rounded-[8px] text-xs font-bold transition-all cursor-pointer ${
                selectedTier === tier
                  ? 'bg-[#202B32] text-white shadow-sm'
                  : 'text-[#71808A] hover:text-[#17232B] hover:bg-[#F4F6F7]'
              }`}
            >
              {tier === 'all' ? 'All Tiers' : tier}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5 bg-white border border-[#E5EAED] p-1 rounded-[12px] shadow-sm">
          {['all', 'preferred', 'approved', 'under_review', 'inactive'].map((st) => (
            <button
              key={st}
              onClick={() => {
                setIsLoading(true);
                setSelectedStatus(st);
              }}
              className={`px-3 py-1.5 rounded-[8px] text-xs font-bold capitalize transition-all cursor-pointer ${
                selectedStatus === st
                  ? 'bg-[#202B32] text-white shadow-sm'
                  : 'text-[#71808A] hover:text-[#17232B] hover:bg-[#F4F6F7]'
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
        searchPlaceholder="Search suppliers by name, vendor code, country, or tier..."
        searchKey={(item: Record<string, unknown>) =>
          `${item.name || ''} ${item.code || ''} ${item.location || ''} ${item.country || ''} ${item.tier || ''} ${item.status || ''} ${item.preferred_currency || ''}`
        }
        emptyTitle="No supplier records found"
        emptyDescription="No tannery or vendor records exist in the PostgreSQL database matching your filter."
      />
    </div>
  );
};
