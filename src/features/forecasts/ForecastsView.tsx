import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Target,
  Search,
  X,
} from 'lucide-react';
import {
  ResponsiveContainer,
  ComposedChart,
  Line,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ReferenceLine,
  Cell,
} from 'recharts';

import {
  forecastService,
  type ForecastMetric,
  type SkuForecastMetric,
  type SkuForecastPrediction,
  type ForecastPredictionPoint,
  type MonthlyDemandPoint,
} from '../../services/forecast-service';
import { apiClient } from '../../services/api-client';
import { LoadingSpinner } from '../../components/feedback/LoadingSpinner';
import { ErrorBanner } from '../../components/feedback/ErrorBanner';
import {
  ForecastingMlopsWorkspace,
  type WorkspaceSubTab,
} from './ForecastingMlopsWorkspace';

const formatUnits = (value: number | string | undefined | null) => {
  if (value === undefined || value === null) return '—';
  const num = Number(value);
  if (!Number.isFinite(num)) return '—';
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}k`;
  return num.toLocaleString();
};

const formatFullNumber = (value: number | string | undefined | null) => {
  if (value === undefined || value === null) return '—';
  const num = Number(value);
  return Number.isFinite(num) ? num.toLocaleString(undefined, { maximumFractionDigits: 1 }) : '—';
};

const formatWape = (value: number | string | undefined | null) => {
  const number = Number(value);
  return Number.isFinite(number) ? `${number.toFixed(2)}%` : '—';
};

const modelLabel = (model: string) => {
  if (model === 'holt_winters') return 'Holt-Winters (Additive)';
  if (model === 'seasonal_naive') return 'Seasonal Naive (Prior Year)';
  if (model === 'moving_average_3') return '3-Month Moving Average';
  return model.replaceAll('_', ' ').replace(/\b\w/g, (char) => char.toUpperCase());
};

interface ForecastChartPoint {
  month: string;
  actual?: number;
  forecast?: number;
  holt_winters?: number;
  seasonal_naive?: number;
  moving_average_3?: number;
  periodType: string;
}

export const ForecastsView: React.FC = () => {
  const [metrics, setMetrics] = useState<ForecastMetric[]>([]);
  const [predictions, setPredictions] = useState<ForecastPredictionPoint[]>([]);
  const [monthlyDemand, setMonthlyDemand] = useState<MonthlyDemandPoint[]>([]);
  const [skuMetrics, setSkuMetrics] = useState<SkuForecastMetric[]>([]);
  const [skuPredictions, setSkuPredictions] = useState<SkuForecastPrediction[]>([]);
  const [skuLabels, setSkuLabels] = useState<Record<string, string>>({});
  const [forecastWindow, setForecastWindow] = useState<{
    train_period: string;
    train_months: number;
    holdout_period: string;
    holdout_months: number;
    origin_month: string;
    evaluated_skus: number;
  } | null>(null);

  const [activeModel, setActiveModel] = useState<string>('holt_winters');
  const [horizonMonths, setHorizonMonths] = useState<number>(12);
  const [selectedSku, setSelectedSku] = useState<string>('all');
  const [selectedSkuPreds, setSelectedSkuPreds] = useState<SkuForecastPrediction[]>([]);
  const [forecastViewMode, setForecastViewMode] = useState<'trajectory' | 'benchmark' | 'residuals'>('trajectory');
  const [workspaceTab, setWorkspaceTab] = useState<'legacy_holdout' | WorkspaceSubTab>('legacy_holdout');
  const [showAllModels, setShowAllModels] = useState<boolean>(false);
  const [benchmarkMetric, setBenchmarkMetric] = useState<'wape' | 'mae' | 'rmse'>('wape');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchForecasts = useCallback(async (signal?: AbortSignal) => {
    try {
      const [response, skusList] = await Promise.all([
        forecastService.getForecastAnalytics(signal),
        apiClient.get<Array<{ sku_id: string; sku_name?: string; material_group_name?: string }>>('/api/v1/skus', { signal }).catch(() => []),
      ]);

      const labelMap: Record<string, string> = {};
      for (const item of skusList) {
        const id = String(item.sku_id);
        labelMap[id] = item.sku_name ? `${item.sku_name} (${id})` : id;
      }
      setSkuLabels(labelMap);

      setMetrics(response.forecast_metrics || []);
      setPredictions(response.forecast_predictions || []);
      setSkuMetrics(response.sku_forecast_metrics || []);
      setMonthlyDemand(response.monthly_demand || []);
      setForecastWindow(response.forecast_window || null);
      if (response.sku_forecast_predictions) {
        setSkuPredictions(response.sku_forecast_predictions);
      }
      setError(null);
    } catch (err) {
      const apiError = err as { message?: string; kind?: string };
      if (apiError?.kind !== 'aborted') {
        setError(apiError?.message || 'Unable to load forecast analytics.');
      }
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (selectedSku === 'all') {
      setSelectedSkuPreds([]);
      return;
    }
    const existing = skuPredictions.filter((p) => String(p.sku_id) === selectedSku);
    if (existing.length > 0) {
      setSelectedSkuPreds(existing);
      return;
    }
    const controller = new AbortController();
    void forecastService
      .getSkuForecast(selectedSku, controller.signal)
      .then((res) => setSelectedSkuPreds(res.predictions || []))
      .catch(() => setSelectedSkuPreds([]));
    return () => controller.abort();
  }, [selectedSku, skuPredictions]);

  useEffect(() => {
    const controller = new AbortController();
    void fetchForecasts(controller.signal);

    const handleExternalRefresh = () => {
      setIsLoading(true);
      void fetchForecasts();
    };

    window.addEventListener('ecco:refresh-data', handleExternalRefresh);
    return () => {
      controller.abort();
      window.removeEventListener('ecco:refresh-data', handleExternalRefresh);
    };
  }, [fetchForecasts]);

  // Model benchmark ranking
  const sortedMetrics = useMemo(
    () => [...metrics].sort((a, b) => Number(a.WAPE_pct) - Number(b.WAPE_pct)),
    [metrics]
  );
  const bestModel = sortedMetrics[0];

  const [skuSearchQuery, setSkuSearchQuery] = useState<string>('');

  // Unique SKUs
  const skuCount = useMemo(() => new Set(skuMetrics.map((item) => item.sku_id)).size, [skuMetrics]);

  const skuOptions = useMemo(() => {
    return Array.from(new Set(skuMetrics.map((item) => String(item.sku_id)))).sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true })
    );
  }, [skuMetrics]);

  const formatSkuLabel = useCallback(
    (id: string) => skuLabels[id] || id,
    [skuLabels]
  );

  const filteredSkuOptions = useMemo(() => {
    if (!skuSearchQuery.trim()) return skuOptions;
    const term = skuSearchQuery.toLowerCase();
    return skuOptions.filter(
      (id) => formatSkuLabel(id).toLowerCase().includes(term) || id.toLowerCase().includes(term)
    );
  }, [skuOptions, skuSearchQuery, formatSkuLabel]);

  const handleSkuSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (filteredSkuOptions.length > 0) {
      setSelectedSku(filteredSkuOptions[0]);
    }
  };

  const firstPredMonth = predictions[0]?.month ? String(predictions[0].month) : '2025-10-01';
  const originMonth = forecastWindow?.origin_month || '2025-09';

  // Build chart dataset with unified type
  const chartData: ForecastChartPoint[] = useMemo(() => {
    if (selectedSku !== 'all') {
      const source = selectedSkuPreds.length > 0
        ? selectedSkuPreds
        : skuPredictions.filter((item) => String(item.sku_id) === selectedSku);
      return source.slice(0, horizonMonths).map((item) => ({
        month: String(item.month).substring(0, 7),
        actual: item.actual !== undefined ? Number(item.actual) : undefined,
        forecast:
          activeModel === 'seasonal_naive'
            ? Number(item.seasonal_naive)
            : Number(item.holt_winters),
        holt_winters: Number(item.holt_winters),
        seasonal_naive: Number(item.seasonal_naive),
        periodType: 'Forecast Evaluation',
      }));
    }

    const slicedPreds = predictions.slice(0, horizonMonths);

    // Prior 6 months of historical observations immediately preceding holdout start
    const priorHistory: ForecastChartPoint[] = [...monthlyDemand]
      .filter((d) => String(d.month) < firstPredMonth)
      .sort((a, b) => String(a.month).localeCompare(String(b.month)))
      .slice(-6)
      .map((d) => ({
        month: String(d.month).substring(0, 7),
        actual: Number(d.total_demand),
        forecast: undefined,
        periodType: 'Historical Actual',
      }));

    const forecastPoints: ForecastChartPoint[] = slicedPreds.map((p) => {
      const monthStr = String(p.month).substring(0, 7);
      const hw = p.holt_winters !== undefined ? Number(p.holt_winters) : undefined;
      const sn = p.seasonal_naive !== undefined ? Number(p.seasonal_naive) : undefined;
      const ma = p.moving_average_3 !== undefined ? Number(p.moving_average_3) : undefined;

      let chosenForecast = hw;
      if (activeModel === 'seasonal_naive') chosenForecast = sn;
      else if (activeModel === 'moving_average_3') chosenForecast = ma;

      return {
        month: monthStr,
        actual: p.actual !== undefined ? Number(p.actual) : undefined,
        forecast: chosenForecast,
        holt_winters: hw,
        seasonal_naive: sn,
        moving_average_3: ma,
        periodType: 'Holdout Forecast',
      };
    });

    return [...priorHistory, ...forecastPoints];
  }, [predictions, monthlyDemand, skuPredictions, selectedSkuPreds, selectedSku, activeModel, horizonMonths, firstPredMonth]);

  // Derived KPI values over selected horizon (supports both Portfolio and individual SKU drilldown)
  const horizonPredictions = useMemo<ForecastPredictionPoint[]>(() => {
    if (selectedSku !== 'all') {
      const source = selectedSkuPreds.length > 0
        ? selectedSkuPreds
        : skuPredictions.filter((item) => String(item.sku_id) === selectedSku);
      return source.slice(0, horizonMonths).map((item) => ({
        month: String(item.month),
        actual: item.actual,
        seasonal_naive: item.seasonal_naive,
        holt_winters: item.holt_winters,
      }));
    }
    return predictions.slice(0, horizonMonths);
  }, [predictions, skuPredictions, selectedSkuPreds, selectedSku, horizonMonths]);

  const totalForecastDemand = useMemo(() => {
    return horizonPredictions.reduce((sum, item) => {
      const val =
        activeModel === 'seasonal_naive'
          ? Number(item.seasonal_naive)
          : activeModel === 'moving_average_3'
          ? Number(item.moving_average_3)
          : Number(item.holt_winters);
      return sum + (Number.isFinite(val) ? val : 0);
    }, 0);
  }, [horizonPredictions, activeModel]);

  const totalActualDemand = useMemo(() => {
    return horizonPredictions.reduce((sum, item) => {
      const val = Number(item.actual);
      return sum + (Number.isFinite(val) ? val : 0);
    }, 0);
  }, [horizonPredictions]);

  const residualsData = useMemo(() => {
    return horizonPredictions.map((pt) => {
      const actual = Number(pt.actual) || 0;
      const hw = Number(pt.holt_winters) || 0;
      const sn = Number(pt.seasonal_naive) || 0;
      const ma = Number(pt.moving_average_3) || 0;
      const pred = activeModel === 'seasonal_naive' ? sn : activeModel === 'moving_average_3' ? ma : hw;
      const err = pred - actual;
      return {
        month: pt.month,
        actual,
        predicted: pred,
        residual: err,
        isOver: err >= 0,
      };
    });
  }, [horizonPredictions, activeModel]);

  const benchmarkChartData = useMemo(() => {
    return metrics.map((m) => ({
      model: m.model.replaceAll('_', ' ').replace(/\b\w/g, (char) => char.toUpperCase()),
      rawModel: m.model,
      wape: Number(m.WAPE_pct) || 0,
      mae: Number(m.MAE) || 0,
      rmse: Number(m.RMSE) || 0,
    }));
  }, [metrics]);

  if (isLoading && metrics.length === 0) {
    return <LoadingSpinner message="Loading historical forecast models and prediction curves..." />;
  }

  return (
    <div className="space-y-6">
      {error && (
        <ErrorBanner error={error} onRetry={() => void fetchForecasts()} />
      )}

      {/* Multi-Capability Forecasting & MLOps Suite Navigation */}
      <div className="card bg-white border border-[#E5EAED] rounded-[16px] p-2.5 shadow-[0_1px_3px_rgba(16,24,40,0.05)] flex flex-wrap items-center gap-2">
        {(
          [
            { id: 'legacy_holdout', label: 'Holdout Backtest Overview' },
            { id: 'workbench', label: 'Multi-Task & Walk-Forward' },
            { id: 'eda', label: 'Forecast Data Explorer (EDA)' },
            { id: 'explainability', label: 'Explainability (SHAP)' },
            { id: 'mlops', label: 'MLOps Registry & Drift' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            onClick={() => setWorkspaceTab(tab.id)}
            className={`px-3.5 py-2 rounded-[10px] text-xs font-bold transition-all cursor-pointer ${
              workspaceTab === tab.id
                ? 'bg-[#F47721] text-white shadow-xs'
                : 'bg-[#F4F6F7] text-[#17232B] hover:bg-[#E5EAED]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {workspaceTab !== 'legacy_holdout' ? (
        <ForecastingMlopsWorkspace activeTab={workspaceTab} />
      ) : (
        <>
      {/* Forecast Controls Bar */}
      <div className="card bg-white border border-[#E5EAED] rounded-[16px] p-4 md:p-5 shadow-[0_1px_3px_rgba(16,24,40,0.05)] flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
        {/* Model Tabs */}
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-xs font-bold text-[#71808A] uppercase tracking-wider mr-1">
            Model:
          </span>
          <button
            onClick={() => setActiveModel('holt_winters')}
            className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition-all cursor-pointer ${
              activeModel === 'holt_winters'
                ? 'bg-[#202B32] text-white shadow-sm'
                : 'bg-white border border-[#E5EAED] text-[#17232B] hover:bg-[#F4F6F7]'
            }`}
          >
            Holt-Winters (Best)
          </button>
          <button
            onClick={() => setActiveModel('seasonal_naive')}
            className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition-all cursor-pointer ${
              activeModel === 'seasonal_naive'
                ? 'bg-[#202B32] text-white shadow-sm'
                : 'bg-white border border-[#E5EAED] text-[#17232B] hover:bg-[#F4F6F7]'
            }`}
          >
            Seasonal Naive
          </button>
          <button
            onClick={() => setActiveModel('moving_average_3')}
            className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition-all cursor-pointer ${
              activeModel === 'moving_average_3'
                ? 'bg-[#202B32] text-white shadow-sm'
                : 'bg-white border border-[#E5EAED] text-[#17232B] hover:bg-[#F4F6F7]'
            }`}
          >
            3M Moving Average
          </button>
        </div>

        {/* Horizon and SKU Drilldown Filter */}
        <div className="flex items-center gap-3 w-full lg:w-auto justify-end flex-wrap">
          {/* Forecast Horizon */}
          <div className="flex items-center gap-1.5 bg-white border border-[#E5EAED] rounded-[12px] p-1 shadow-sm">
            <span className="text-[11px] font-bold text-[#71808A] px-2 uppercase">Horizon:</span>
            {[3, 6, 12].map((months) => (
              <button
                key={months}
                onClick={() => setHorizonMonths(months)}
                className={`px-2.5 py-1 text-xs font-bold rounded-[8px] transition-colors cursor-pointer ${
                  horizonMonths === months
                    ? 'bg-[#F47721] text-white'
                    : 'text-[#17232B] hover:bg-[#F4F6F7]'
                }`}
              >
                {months}M
              </button>
            ))}
          </div>

          {/* SKU Drilldown Search & Selector */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <form onSubmit={handleSkuSearchSubmit} className="flex items-center gap-1.5">
              <div className="relative">
                <input
                  type="text"
                  value={skuSearchQuery}
                  onChange={(e) => setSkuSearchQuery(e.target.value)}
                  placeholder="Search footwear SKU..."
                  className="bg-white border border-[#E5EAED] rounded-lg pl-7 pr-6 py-1.5 text-xs text-[#17232B] placeholder:text-[#8C9BA5] focus:outline-none focus:border-[#F47721] shadow-xs w-36 sm:w-44"
                />
                <Search className="w-3.5 h-3.5 text-[#8C9BA5] absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                {skuSearchQuery && (
                  <button
                    type="button"
                    onClick={() => setSkuSearchQuery('')}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[#8C9BA5] hover:text-[#17232B] p-0.5 rounded cursor-pointer"
                    title="Clear SKU search"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
              <button
                type="submit"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-[#202B32] hover:bg-[#2C3842] rounded-lg transition-colors cursor-pointer shadow-xs shrink-0"
                title="Filter SKU options"
              >
                <Search className="w-3 h-3" />
                <span>Search</span>
              </button>
            </form>

            <select
              value={selectedSku}
              onChange={(e) => setSelectedSku(e.target.value)}
              className="bg-white border border-[#E5EAED] rounded-lg px-3 py-1.5 text-xs text-[#17232B] font-medium focus:outline-none focus:border-[#F47721] shadow-xs cursor-pointer max-w-[200px] md:max-w-[260px] truncate"
              title="Select SKU for item-level demand forecast drilldown"
            >
              <option value="all">Portfolio Total (All SKUs)</option>
              {filteredSkuOptions.map((id) => (
                <option key={id} value={id}>
                  {formatSkuLabel(id)}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Forecast Summary KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="card bg-white border border-[#E5EAED] rounded-[16px] p-5 shadow-[0_1px_3px_rgba(16,24,40,0.05)]">
          <label className="text-[11px] font-bold uppercase tracking-wider text-[#71808A] block mb-1">
            Total {horizonMonths}M Forecast
          </label>
          <strong className="text-2xl md:text-3xl font-extrabold text-[#17232B] block my-1">
            {formatUnits(totalForecastDemand)} units
          </strong>
          <span className="text-[11px] text-[#71808A]">
            Actual: {formatUnits(totalActualDemand)} units
          </span>
        </div>

        <div className="card bg-white border border-[#E5EAED] rounded-[16px] p-5 shadow-[0_1px_3px_rgba(16,24,40,0.05)]">
          <label className="text-[11px] font-bold uppercase tracking-wider text-[#71808A] block mb-1">
            Model WAPE Accuracy
          </label>
          <strong className="text-2xl md:text-3xl font-extrabold text-[#16A77A] block my-1">
            {bestModel ? formatWape(bestModel.WAPE_pct) : '—'}
          </strong>
          <span className="text-[11px] text-[#16A77A] font-semibold">
            {modelLabel(activeModel)}
          </span>
        </div>

        <div className="card bg-white border border-[#E5EAED] rounded-[16px] p-5 shadow-[0_1px_3px_rgba(16,24,40,0.05)]">
          <label className="text-[11px] font-bold uppercase tracking-wider text-[#71808A] block mb-1">
            Next Period (M+1) Volume
          </label>
          <strong className="text-2xl md:text-3xl font-extrabold text-[#F47721] block my-1">
            {predictions.length > 0 ? formatUnits(predictions[0].holt_winters) : '—'} units
          </strong>
          <span className="text-[11px] text-[#71808A]">
            {firstPredMonth.substring(0, 7)} Holdout Start
          </span>
        </div>

        <div className="card bg-white border border-[#E5EAED] rounded-[16px] p-5 shadow-[0_1px_3px_rgba(16,24,40,0.05)]">
          <label className="text-[11px] font-bold uppercase tracking-wider text-[#71808A] block mb-1">
            Holdout Evaluation Window
          </label>
          <strong className="text-xl md:text-2xl font-extrabold text-[#17232B] block my-1">
            {forecastWindow?.holdout_period ?? '2025-10 to 2026-09'}
          </strong>
          <span className="text-[11px] text-[#71808A]">
            {forecastWindow?.train_months ?? 69}M Training ({forecastWindow?.train_period ?? '2020-01 to 2025-09'})
          </span>
        </div>
      </div>

      {/* Main Forecast Visualization Chart */}
      <div className="card bg-white border border-[#E5EAED] rounded-[16px] p-6 shadow-[0_1px_3px_rgba(16,24,40,0.05)]">
        <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between pb-4 border-b border-[#E5EAED] gap-4">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <h3 className="text-base font-extrabold text-[#17232B] m-0">
                {forecastViewMode === 'trajectory'
                  ? 'Demand Forecasting Trajectory — Actuals vs Model Predictions'
                  : forecastViewMode === 'benchmark'
                  ? 'Candidate Model Benchmark Comparison'
                  : 'Holdout Residual Error Distribution (Monthly Prediction Gap)'}
              </h3>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#EBF7F2] text-[#16A77A] border border-[#CDEEDB]">
                Holt-Winters Verified
              </span>
            </div>
            <p className="text-xs text-[#71808A]">
              {forecastViewMode === 'trajectory'
                ? `Holdout evaluation displaying historical observations against ${showAllModels ? 'all 3 candidate forecasting models simultaneously' : modelLabel(activeModel)}.`
                : forecastViewMode === 'benchmark'
                ? 'Comparative evaluation of Holt-Winters, Seasonal Naive, and 3M Moving Average across error loss functions.'
                : 'Month-by-month prediction delta (Forecast - Actual Demand) identifying over/under-planning variance.'}
            </p>
          </div>

          {/* Mode Switcher & Chart Controls */}
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center gap-1 bg-[#F4F6F7] p-1 rounded-[12px] border border-[#E5EAED]">
              <button
                onClick={() => setForecastViewMode('trajectory')}
                className={`px-3 py-1 text-xs font-bold rounded-[8px] transition-colors cursor-pointer ${
                  forecastViewMode === 'trajectory'
                    ? 'bg-[#202B32] text-white shadow-xs'
                    : 'text-[#71808A] hover:text-[#17232B]'
                }`}
              >
                Trajectory
              </button>
              <button
                onClick={() => setForecastViewMode('benchmark')}
                className={`px-3 py-1 text-xs font-bold rounded-[8px] transition-colors cursor-pointer ${
                  forecastViewMode === 'benchmark'
                    ? 'bg-[#202B32] text-white shadow-xs'
                    : 'text-[#71808A] hover:text-[#17232B]'
                }`}
              >
                Benchmark
              </button>
              <button
                onClick={() => setForecastViewMode('residuals')}
                className={`px-3 py-1 text-xs font-bold rounded-[8px] transition-colors cursor-pointer ${
                  forecastViewMode === 'residuals'
                    ? 'bg-[#202B32] text-white shadow-xs'
                    : 'text-[#71808A] hover:text-[#17232B]'
                }`}
              >
                Residuals
              </button>
            </div>

            {forecastViewMode === 'trajectory' && (
              <button
                onClick={() => setShowAllModels(!showAllModels)}
                className={`px-3 py-1.5 text-xs font-bold rounded-[10px] border transition-colors cursor-pointer ${
                  showAllModels
                    ? 'bg-[#F47721] text-white border-[#F47721]'
                    : 'bg-white text-[#17232B] border-[#E5EAED] hover:bg-[#F4F6F7]'
                }`}
              >
                {showAllModels ? 'Showing All 3 Models' : '+ Overlay All 3 Models'}
              </button>
            )}

            {forecastViewMode === 'benchmark' && (
              <div className="flex items-center gap-1 bg-white p-1 rounded-[10px] border border-[#E5EAED]">
                {(['wape', 'mae', 'rmse'] as const).map((m) => (
                  <button
                    key={m}
                    onClick={() => setBenchmarkMetric(m)}
                    className={`px-2.5 py-1 text-xs font-bold rounded-[6px] transition-colors cursor-pointer uppercase ${
                      benchmarkMetric === m ? 'bg-[#F47721] text-white' : 'text-[#71808A] hover:text-[#17232B]'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Dynamic Chart Container */}
        <div className="h-[380px] w-full pt-4">
          {forecastViewMode === 'trajectory' ? (
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart
                data={chartData}
                margin={{ top: 15, right: 25, left: 15, bottom: 15 }}
              >
                <defs>
                  <linearGradient id="actualGradient" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#2867E8" stopOpacity={0.15} />
                    <stop offset="95%" stopColor="#2867E8" stopOpacity={0.0} />
                  </linearGradient>
                </defs>

                <CartesianGrid strokeDasharray="3 3" stroke="#E5EAED" vertical={false} />

                <XAxis
                  dataKey="month"
                  stroke="#71808A"
                  fontSize={11}
                  tickLine={false}
                  axisLine={{ stroke: '#E5EAED' }}
                />

                <YAxis
                  stroke="#71808A"
                  fontSize={11}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(val) => formatUnits(val)}
                  domain={['auto', 'auto']}
                />

                <Tooltip
                  content={({ active, payload, label }) => {
                    if (active && payload && payload.length) {
                      return (
                        <div className="bg-white border border-[#E5EAED] rounded-[12px] p-3 shadow-xl text-xs space-y-1.5">
                          <p className="font-bold text-[#17232B] border-b border-[#E5EAED] pb-1">
                            Month: {label}
                          </p>
                          {payload.map((entry) => (
                            <div
                              key={entry.name}
                              className="flex items-center justify-between gap-4 text-[11px]"
                            >
                              <span style={{ color: entry.color }} className="font-semibold">
                                {entry.name}:
                              </span>
                              <span className="font-mono text-[#17232B] font-bold">
                                {formatFullNumber(entry.value as number)} units
                              </span>
                            </div>
                          ))}
                        </div>
                      );
                    }
                    return null;
                  }}
                />

                <Legend
                  verticalAlign="top"
                  align="right"
                  wrapperStyle={{ paddingBottom: '12px', fontSize: '11px' }}
                />

                <ReferenceLine
                  x={originMonth}
                  stroke="#D13939"
                  strokeDasharray="4 4"
                  label={{
                    value: `Holdout Origin (${firstPredMonth.substring(0, 7)})`,
                    position: 'insideTopLeft',
                    fill: '#D13939',
                    fontSize: 10,
                    fontWeight: 'bold',
                  }}
                />

                {/* Actuals Area & Line */}
                <Area
                  type="monotone"
                  dataKey="actual"
                  name="Historical Actual Demand"
                  stroke="#17232B"
                  strokeWidth={2.5}
                  fill="url(#actualGradient)"
                  activeDot={{ r: 5, fill: '#17232B' }}
                />

                {showAllModels ? (
                  <>
                    <Line
                      type="monotone"
                      dataKey="holt_winters"
                      name="Holt-Winters Additive (Best)"
                      stroke="#2867E8"
                      strokeWidth={2.5}
                      strokeDasharray="5 5"
                      dot={{ r: 3, fill: '#2867E8' }}
                    />
                    <Line
                      type="monotone"
                      dataKey="seasonal_naive"
                      name="Seasonal Naive (Prior Yr)"
                      stroke="#F47721"
                      strokeWidth={2}
                      strokeDasharray="3 3"
                      dot={{ r: 3, fill: '#F47721' }}
                    />
                    <Line
                      type="monotone"
                      dataKey="moving_average_3"
                      name="3M Moving Average"
                      stroke="#16A77A"
                      strokeWidth={2}
                      strokeDasharray="2 2"
                      dot={{ r: 3, fill: '#16A77A' }}
                    />
                  </>
                ) : (
                  <Line
                    type="monotone"
                    dataKey="forecast"
                    name={`Forecast (${modelLabel(activeModel)})`}
                    stroke="#2867E8"
                    strokeWidth={3}
                    strokeDasharray="5 5"
                    dot={{ r: 4, fill: '#2867E8', strokeWidth: 1 }}
                    activeDot={{ r: 6, fill: '#2867E8' }}
                  />
                )}
              </ComposedChart>
            </ResponsiveContainer>
          ) : forecastViewMode === 'benchmark' ? (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={benchmarkChartData}
                margin={{ top: 20, right: 30, left: 20, bottom: 20 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E5EAED" vertical={false} />
                <XAxis
                  dataKey="model"
                  stroke="#71808A"
                  fontSize={12}
                  tickLine={false}
                  axisLine={{ stroke: '#E5EAED' }}
                />
                <YAxis
                  stroke="#71808A"
                  fontSize={11}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(val) =>
                    benchmarkMetric === 'wape' ? `${Number(val).toFixed(1)}%` : formatUnits(val)
                  }
                />
                <Tooltip
                  content={({ active, payload }) => {
                    if (active && payload && payload.length) {
                      const data = payload[0].payload as {
                        model: string;
                        wape: number;
                        mae: number;
                        rmse: number;
                      };
                      return (
                        <div className="bg-white border border-[#E5EAED] rounded-[12px] p-3 shadow-xl text-xs space-y-1">
                          <p className="font-bold text-[#17232B]">{data.model}</p>
                          <div className="flex justify-between gap-4 text-[#16A77A] font-semibold">
                            <span>WAPE Loss:</span>
                            <span className="font-mono">{data.wape.toFixed(2)}%</span>
                          </div>
                          <div className="flex justify-between gap-4 text-[#71808A]">
                            <span>MAE:</span>
                            <span className="font-mono">{data.mae.toLocaleString()} units</span>
                          </div>
                          <div className="flex justify-between gap-4 text-[#71808A]">
                            <span>RMSE:</span>
                            <span className="font-mono">{data.rmse.toLocaleString()} units</span>
                          </div>
                        </div>
                      );
                    }
                    return null;
                  }}
                />
                <Bar dataKey={benchmarkMetric} radius={[8, 8, 0, 0]} maxBarSize={60}>
                  {benchmarkChartData.map((entry) => (
                    <Cell
                      key={entry.rawModel}
                      fill={
                        entry.rawModel === 'holt_winters'
                          ? '#16A77A'
                          : entry.rawModel === 'seasonal_naive'
                          ? '#2867E8'
                          : '#F47721'
                      }
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={residualsData}
                margin={{ top: 20, right: 30, left: 20, bottom: 20 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E5EAED" vertical={false} />
                <XAxis
                  dataKey="month"
                  stroke="#71808A"
                  fontSize={11}
                  tickLine={false}
                  axisLine={{ stroke: '#E5EAED' }}
                />
                <YAxis
                  stroke="#71808A"
                  fontSize={11}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(val) => `${Number(val) > 0 ? '+' : ''}${formatUnits(val)}`}
                />
                <Tooltip
                  content={({ active, payload }) => {
                    if (active && payload && payload.length) {
                      const data = payload[0].payload as {
                        month: string;
                        actual: number;
                        predicted: number;
                        residual: number;
                        isOver: boolean;
                      };
                      return (
                        <div className="bg-white border border-[#E5EAED] rounded-[12px] p-3 shadow-xl text-xs space-y-1">
                          <p className="font-bold text-[#17232B]">Month: {data.month}</p>
                          <div className="flex justify-between gap-4 text-[#71808A]">
                            <span>Actual Demand:</span>
                            <span className="font-mono">{data.actual.toLocaleString()} units</span>
                          </div>
                          <div className="flex justify-between gap-4 text-[#71808A]">
                            <span>Forecast ({modelLabel(activeModel)}):</span>
                            <span className="font-mono">{data.predicted.toLocaleString()} units</span>
                          </div>
                          <div
                            className={`flex justify-between gap-4 font-bold ${
                              data.isOver ? 'text-[#2867E8]' : 'text-[#F47721]'
                            }`}
                          >
                            <span>Residual Error:</span>
                            <span className="font-mono">
                              {data.residual > 0 ? '+' : ''}
                              {data.residual.toLocaleString()} units ({data.isOver ? 'Over' : 'Under'})
                            </span>
                          </div>
                        </div>
                      );
                    }
                    return null;
                  }}
                />
                <ReferenceLine y={0} stroke="#71808A" strokeWidth={1} />
                <Bar dataKey="residual" radius={[4, 4, 0, 0]} maxBarSize={40}>
                  {residualsData.map((entry) => (
                    <Cell
                      key={entry.month}
                      fill={entry.residual >= 0 ? '#2867E8' : '#F47721'}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      {/* Model Accuracy Comparison & Holdout Benchmark */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 card bg-white border border-[#E5EAED] rounded-[16px] p-6 shadow-[0_1px_3px_rgba(16,24,40,0.05)]">
          <div className="flex items-center justify-between pb-3 border-b border-[#E5EAED] mb-4">
            <h3 className="text-sm font-extrabold text-[#17232B] m-0 flex items-center gap-2">
              <Target className="w-4 h-4 text-[#F47721]" />
              Model Benchmark Performance (Holdout Evaluation)
            </h3>
            <span className="text-[11px] text-[#71808A]">Sorted by lowest WAPE</span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-[#E5EAED] bg-[#F8FAFB] text-[#71808A] uppercase text-[10px] font-bold tracking-wider">
                  <th className="p-3">Rank & Model</th>
                  <th className="p-3 text-right">WAPE (%)</th>
                  <th className="p-3 text-right">MAE</th>
                  <th className="p-3 text-right">RMSE</th>
                  <th className="p-3 text-center">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5EAED] text-[#17232B]">
                {sortedMetrics.map((item, idx) => (
                  <tr
                    key={item.model}
                    className={`hover:bg-[#F8FAFB] transition-colors ${
                      item.model === activeModel ? 'bg-[#FEF3EC]/50' : ''
                    }`}
                  >
                    <td className="p-3 font-semibold flex items-center gap-2">
                      <span className="w-5 h-5 rounded-full bg-[#202B32] text-white flex items-center justify-center text-[10px] font-bold">
                        {idx + 1}
                      </span>
                      <span>{modelLabel(item.model)}</span>
                      {idx === 0 && (
                        <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-[#EBF7F2] text-[#16A77A]">
                          Best Model
                        </span>
                      )}
                    </td>
                    <td className="p-3 text-right font-mono font-bold text-[#16A77A]">
                      {formatWape(item.WAPE_pct)}
                    </td>
                    <td className="p-3 text-right font-mono text-[#71808A]">
                      {formatFullNumber(item.MAE)}
                    </td>
                    <td className="p-3 text-right font-mono text-[#71808A]">
                      {formatFullNumber(item.RMSE)}
                    </td>
                    <td className="p-3 text-center">
                      <button
                        onClick={() => setActiveModel(item.model)}
                        className="text-[11px] font-bold text-[#F47721] hover:underline cursor-pointer"
                      >
                        {item.model === activeModel ? 'Active' : 'Select'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Data Science & Methodology Safeguard Card */}
        <div className="card bg-white border border-[#E5EAED] rounded-[16px] p-6 shadow-[0_1px_3px_rgba(16,24,40,0.05)] flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2 pb-3 border-b border-[#E5EAED] mb-3">
              <h3 className="text-sm font-extrabold text-[#17232B] m-0">
                Forecasting Safeguards
              </h3>
            </div>

            <p className="text-xs text-[#71808A] leading-relaxed mb-3">
              Models are evaluated chronologically on synthetic historical holdout observations ({forecastWindow?.holdout_period ?? '2025-10 to 2026-09'}) strictly using information prior to the origin. No actual future material price predictions are claimed.
            </p>

            <div className="space-y-2 text-xs">
              <div className="p-2.5 rounded-[12px] bg-[#F4F6F7] border border-[#E5EAED]">
                <b className="text-[#17232B] block mb-0.5">Zero Data Leakage:</b>
                <span className="text-[#71808A] text-[11px]">
                  Future vendor performance and spot commodities are not leaked into the training period.
                </span>
              </div>

              <div className="p-2.5 rounded-[12px] bg-[#F4F6F7] border border-[#E5EAED]">
                <b className="text-[#17232B] block mb-0.5">Target Specificity:</b>
                <span className="text-[#71808A] text-[11px]">
                  Demand forecasting is modeled on material requirements; purchase prices are modeled conditionally on positive purchase quantities.
                </span>
              </div>
            </div>
          </div>

          <div className="pt-4 border-t border-[#E5EAED] text-[11px] text-[#71808A] flex items-center justify-between">
            <span>Evaluated SKUs: {skuCount || 0}</span>
            <span className="text-[#16A77A] font-bold">Validated</span>
          </div>
        </div>
      </div>
        </>
      )}
    </div>
  );
};
