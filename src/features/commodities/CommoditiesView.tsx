import React, { useState, useEffect, useCallback } from 'react';
import { Layers, TrendingUp, X } from 'lucide-react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import { commodityService } from '../../services/commodity-service';
import { DataTable, type Column } from '../../components/data-display/DataTable';
import { StatusBadge } from '../../components/data-display/StatusBadge';
import { LoadingSpinner } from '../../components/feedback/LoadingSpinner';
import { EmptyState } from '../../components/feedback/EmptyState';
import type { Commodity, CommodityPriceHistory, ApiError } from '../../types/api';

export const CommoditiesView: React.FC = () => {
  const [commodities, setCommodities] = useState<Commodity[] | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<ApiError | null>(null);

  // Price history modal state
  const [activeCommodity, setActiveCommodity] = useState<Commodity | null>(null);
  const [priceHistory, setPriceHistory] = useState<CommodityPriceHistory[] | null>(null);
  const [isLoadingHistory, setIsLoadingHistory] = useState<boolean>(false);
  const [historyError, setHistoryError] = useState<ApiError | null>(null);

  const fetchCommodities = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await commodityService.getCommodities(
        {
          category: selectedCategory === 'all' ? undefined : selectedCategory,
        },
        signal
      );
      const items = Array.isArray(res) ? res : res?.items || [];
      setCommodities(items);
      setError(null);
    } catch (err) {
      const apiErr = err as ApiError;
      if (apiErr?.kind !== 'aborted') {
        setError(apiErr);
        setCommodities(null);
      }
    } finally {
      setIsLoading(false);
    }
  }, [selectedCategory]);

  const handleManualRefresh = useCallback(() => {
    setIsLoading(true);
    fetchCommodities();
  }, [fetchCommodities]);

  useEffect(() => {
    const controller = new AbortController();
    fetchCommodities(controller.signal);

    const handleExternalRefresh = () => handleManualRefresh();
    window.addEventListener('ecco:refresh-data', handleExternalRefresh);
    return () => {
      controller.abort();
      window.removeEventListener('ecco:refresh-data', handleExternalRefresh);
    };
  }, [fetchCommodities, handleManualRefresh]);

  const handleOpenPriceHistory = async (commodity: Commodity) => {
    setActiveCommodity(commodity);
    setIsLoadingHistory(true);
    setHistoryError(null);
    try {
      const history = await commodityService.getPriceHistory(commodity.id);
      setPriceHistory(history);
    } catch (err) {
      setHistoryError(err as ApiError);
      setPriceHistory(null);
    } finally {
      setIsLoadingHistory(false);
    }
  };

  const categories = [
    { id: 'all', label: 'All Commodities' },
    { id: 'leather', label: 'Leather & Hides' },
    { id: 'rubber', label: 'Rubber & Polymers' },
    { id: 'textiles', label: 'Textiles & Linings' },
    { id: 'hardware', label: 'Hardware & Eyelets' },
  ];

  const columns: Column<Commodity>[] = [
    {
      key: 'code',
      header: 'Commodity Code',
      sortable: true,
      render: (item) => (
        <span className="font-mono font-bold text-[#E57825]">{item.code}</span>
      ),
    },
    {
      key: 'name',
      header: 'Material Name',
      sortable: true,
      render: (item) => (
        <span className="font-semibold text-[#1F211F]">{item.name}</span>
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
      key: 'unit_of_measure',
      header: 'Unit',
      sortable: true,
      render: (item) => (
        <span className="font-mono text-[#736E67]">{item.unit_of_measure}</span>
      ),
    },
    {
      key: 'current_price',
      header: 'Current Price',
      sortable: true,
      align: 'right',
      render: (item) =>
        item.current_price !== undefined && item.current_price !== null ? (
          <span className="font-mono font-bold text-[#3F8B66]">
            {item.currency || '€'}{Number(item.current_price).toFixed(2)}
          </span>
        ) : (
          <span className="text-[#736E67] italic text-[11px]">Unavailable</span>
        ),
    },
    {
      key: 'lead_time_days',
      header: 'Lead Time',
      sortable: true,
      align: 'center',
      render: (item) =>
        item.lead_time_days !== undefined && item.lead_time_days !== null ? (
          <span className="text-[#736E67] font-medium">{item.lead_time_days} days</span>
        ) : (
          <span className="text-[#736E67] italic text-[11px]">Unavailable</span>
        ),
    },
    {
      key: 'risk_level',
      header: 'Risk Level',
      sortable: true,
      render: (item) =>
        item.risk_level ? (
          <StatusBadge status={item.risk_level} />
        ) : (
          <span className="text-[#736E67]">—</span>
        ),
    },
    {
      key: 'actions',
      header: 'History',
      align: 'right',
      render: (item) => (
        <button
          onClick={() => handleOpenPriceHistory(item)}
          className="inline-flex items-center gap-1 px-3 py-1 text-xs font-bold text-[#E57825] bg-[#FFF8EF] hover:bg-[#F0EBE3] border border-[#F1D7BB] rounded-[8px] transition-colors cursor-pointer"
        >
          <TrendingUp className="w-3 h-3" />
          Prices
        </button>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      {/* Category Filter Pills */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {categories.map((cat) => (
          <button
            key={cat.id}
            onClick={() => {
              setIsLoading(true);
              setSelectedCategory(cat.id);
            }}
            className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition-all shrink-0 cursor-pointer ${
              selectedCategory === cat.id
                ? 'bg-[#20231F] text-white shadow-sm'
                : 'bg-white text-[#736E67] hover:text-[#1F211F] hover:bg-[#F0EBE3] border border-[#E2DBD1]'
            }`}
          >
            {cat.label}
          </button>
        ))}
      </div>

      {/* Main Table */}
      <DataTable
        columns={columns as unknown as Column<Record<string, unknown>>[]}
        data={commodities as unknown as Record<string, unknown>[] | null}
        isLoading={isLoading}
        error={error}
        onRetry={handleManualRefresh}
        searchPlaceholder="Search materials by name or code..."
        searchKey="name"
        emptyTitle="No commodity records found"
        emptyDescription="No raw material records are available in the PostgreSQL database for this category."
      />

      {/* Price History Modal */}
      {activeCommodity && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#1F211F]/40 backdrop-blur-xs">
          <div className="w-full max-w-2xl rounded-[18px] bg-[#FFFDF9] border border-[#E9E1D7] shadow-2xl p-6 overflow-hidden">
            <div className="flex items-center justify-between pb-4 border-b border-[#E2DBD1]">
              <div>
                <h3 className="text-base font-extrabold text-[#1F211F] flex items-center gap-2">
                  <Layers className="w-4 h-4 text-[#E57825]" />
                  {activeCommodity.name} ({activeCommodity.code})
                </h3>
                <p className="text-xs text-[#736E67] mt-0.5">
                  Historical price recordings from PostgreSQL database
                </p>
              </div>
              <button
                onClick={() => setActiveCommodity(null)}
                className="p-1.5 rounded-[8px] text-[#736E67] hover:text-[#1F211F] hover:bg-[#F0EBE3] transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="py-4">
              {isLoadingHistory ? (
                <LoadingSpinner message="Querying price records..." />
              ) : historyError ? (
                <EmptyState
                  title="Unable to load price history"
                  description={historyError.message}
                />
              ) : !priceHistory || priceHistory.length === 0 ? (
                <EmptyState
                  title="No price history recorded"
                  description="No historical pricing points found for this commodity in the database."
                />
              ) : (
                <div className="space-y-4">
                  {/* Visual Price Trend Chart */}
                  <div className="p-3 bg-[#F0EBE3]/40 border border-[#E2DBD1] rounded-[14px]">
                    <div className="flex items-center justify-between pb-2 mb-2 border-b border-[#E2DBD1]">
                      <span className="text-xs font-bold text-[#1F211F]">Price Trend Over Time</span>
                      <span className="text-[11px] font-mono font-bold text-[#3F8B66]">
                        Latest: {activeCommodity.currency || '€'}
                        {Number(priceHistory[0]?.price ?? activeCommodity.current_price ?? 0).toFixed(2)}
                      </span>
                    </div>
                    <div className="h-44 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <LineChart
                          data={[...priceHistory]
                            .sort((a, b) => a.date.localeCompare(b.date))
                            .map((p) => ({
                              date: p.date.substring(0, 7),
                              price: Number(p.price) || 0,
                              currency: p.currency || '€',
                            }))}
                          margin={{ top: 10, right: 15, left: 0, bottom: 5 }}
                        >
                          <CartesianGrid strokeDasharray="3 3" stroke="#E2DBD1" vertical={false} />
                          <XAxis
                            dataKey="date"
                            stroke="#736E67"
                            fontSize={10}
                            tickLine={false}
                            axisLine={{ stroke: '#E2DBD1' }}
                          />
                          <YAxis
                            stroke="#736E67"
                            fontSize={10}
                            tickLine={false}
                            axisLine={false}
                            domain={['auto', 'auto']}
                            tickFormatter={(v) => `€${Number(v).toFixed(1)}`}
                          />
                          <Tooltip
                            content={({ active, payload, label }) => {
                              if (active && payload && payload.length) {
                                return (
                                  <div className="bg-[#FFFDF9] border border-[#E2DBD1] rounded-[8px] p-2 shadow-md text-xs">
                                    <div className="font-semibold text-[#736E67]">{label}</div>
                                    <div className="font-bold text-[#E57825]">
                                      €{Number(payload[0].value).toFixed(2)}
                                    </div>
                                  </div>
                                );
                              }
                              return null;
                            }}
                          />
                          <Line
                            type="monotone"
                            dataKey="price"
                            name="Price"
                            stroke="#E57825"
                            strokeWidth={2.5}
                            dot={{ r: 3, fill: '#E57825' }}
                            activeDot={{ r: 5, fill: '#E57825' }}
                          />
                        </LineChart>
                      </ResponsiveContainer>
                    </div>
                  </div>

                  <div className="max-h-52 overflow-y-auto border border-[#E2DBD1] rounded-[12px]">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-[#E2DBD1] bg-[#F0EBE3] text-[#736E67] uppercase text-[10px] font-bold">
                          <th className="p-2.5">Date</th>
                          <th className="p-2.5 text-right">Price</th>
                          <th className="p-2.5 text-right">Volume</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EEE7DF] font-mono text-[#1F211F]">
                        {priceHistory.map((rec) => (
                          <tr key={rec.id} className="hover:bg-[#F0EBE3]/50">
                            <td className="p-2.5 text-[#736E67]">{rec.date}</td>
                            <td className="p-2.5 text-right font-bold text-[#3F8B66]">
                              {rec.currency || '€'}{Number(rec.price).toFixed(2)}
                            </td>
                            <td className="p-2.5 text-right text-[#736E67]">{rec.volume ?? '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>

            <div className="flex justify-end pt-3 border-t border-[#E2DBD1]">
              <button
                onClick={() => setActiveCommodity(null)}
                className="px-4 py-2 text-xs font-bold text-[#1F211F] bg-[#F0EBE3] hover:bg-[#E2DBD1] border border-[#E2DBD1] rounded-[12px] transition-colors cursor-pointer"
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
