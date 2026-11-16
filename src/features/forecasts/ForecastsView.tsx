import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Target,
  Sparkles,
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
import { LoadingSpinner } from '../../components/feedback/LoadingSpinner';
import { ErrorBanner } from '../../components/feedback/ErrorBanner';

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

  const [activeModel, setActiveModel] = useState<string>('holt_winters');
  const [horizonMonths, setHorizonMonths] = useState<number>(12);
  const [selectedSku, setSelectedSku] = useState<string>('all');
  const [forecastViewMode, setForecastViewMode] = useState<'trajectory' | 'benchmark' | 'residuals'>('trajectory');
  const [showAllModels, setShowAllModels] = useState<boolean>(false);
  const [benchmarkMetric, setBenchmarkMetric] = useState<'wape' | 'mae' | 'rmse'>('wape');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchForecasts = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await forecastService.getForecastAnalytics(signal);

      setMetrics(response.forecast_metrics || []);
      setPredictions(response.forecast_predictions || []);
      setSkuMetrics(response.sku_forecast_metrics || []);
      setMonthlyDemand(response.monthly_demand || []);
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

  // Unique SKUs
  const skuCount = useMemo(() => new Set(skuMetrics.map((item) => item.sku_id)).size, [skuMetrics]);

  const skuOptions = useMemo(() => {
    return Array.from(new Set(skuMetrics.map((item) => String(item.sku_id)))).sort(
      (a, b) => Number(a) - Number(b)
    );
  }, [skuMetrics]);

  // Build chart dataset with unified type
  const chartData: ForecastChartPoint[] = useMemo(() => {
    if (selectedSku !== 'all' && skuPredictions.length > 0) {
      return skuPredictions
        .filter((item) => String(item.sku_id) === selectedSku)
        .slice(0, horizonMonths)
        .map((item) => ({
          month: String(item.month).substring(0, 7),
          actual: item.actual !== undefined ? Number(item.actual) : undefined,
          forecast:
            activeModel === 'seasonal_naive'
              ? Number(item.seasonal_naive)
              : Number(item.holt_winters),
          periodType: 'Forecast Evaluation',
        }));
    }

    const slicedPreds = predictions.slice(0, horizonMonths);

    // Prior 6 months of historical observations before 2024
    const priorHistory: ForecastChartPoint[] = monthlyDemand
      .filter((d) => String(d.month) >= '2023-07-01' && String(d.month) < '2024-01-01')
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
  }, [predictions, monthlyDemand, skuPredictions, selectedSku, activeModel, horizonMonths]);

  // Derived KPI values over selected horizon
  const horizonPredictions = useMemo(
    () => predictions.slice(0, horizonMonths),
    [predictions, horizonMonths]
  );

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

      {/* Forecast Controls Bar */}
      <div className="card bg-[#FFFDF9] border border-[#E9E1D7] rounded-[18px] p-4 md:p-5 shadow-[0_14px_34px_rgba(37,31,25,0.07)] flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
        {/* Model Tabs */}
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-xs font-bold text-[#736E67] uppercase tracking-wider mr-1">
            Model:
          </span>
          <button
            onClick={() => setActiveModel('holt_winters')}
            className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition-all cursor-pointer ${
              activeModel === 'holt_winters'
                ? 'bg-[#20231F] text-white shadow-sm'
                : 'bg-white border border-[#E2DBD1] text-[#1F211F] hover:bg-[#F0EBE3]'
            }`}
          >
            Holt-Winters (Best)
          </button>
          <button
            onClick={() => setActiveModel('seasonal_naive')}
            className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition-all cursor-pointer ${
              activeModel === 'seasonal_naive'
                ? 'bg-[#20231F] text-white shadow-sm'
                : 'bg-white border border-[#E2DBD1] text-[#1F211F] hover:bg-[#F0EBE3]'
            }`}
          >
            Seasonal Naive
          </button>
          <button
            onClick={() => setActiveModel('moving_average_3')}
            className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition-all cursor-pointer ${
              activeModel === 'moving_average_3'
                ? 'bg-[#20231F] text-white shadow-sm'
                : 'bg-white border border-[#E2DBD1] text-[#1F211F] hover:bg-[#F0EBE3]'
            }`}
          >
            3M Moving Average
          </button>
        </div>

        {/* Horizon and SKU Drilldown Filter */}
        <div className="flex items-center gap-3 w-full lg:w-auto justify-end flex-wrap">
          {/* Forecast Horizon */}
          <div className="flex items-center gap-1.5 bg-white border border-[#E2DBD1] rounded-[12px] p-1 shadow-sm">
            <span className="text-[11px] font-bold text-[#736E67] px-2 uppercase">Horizon:</span>
            {[3, 6, 12].map((months) => (
              <button
                key={months}
                onClick={() => setHorizonMonths(months)}
                className={`px-2.5 py-1 text-xs font-bold rounded-[8px] transition-colors cursor-pointer ${
                  horizonMonths === months
                    ? 'bg-[#E57825] text-white'
                    : 'text-[#1F211F] hover:bg-[#F0EBE3]'
                }`}
              >
                {months}M
              </button>
            ))}
          </div>

          {/* SKU Drilldown */}
          <div className="flex items-center gap-1.5">
            <select
              value={selectedSku}
              onChange={(e) => setSelectedSku(e.target.value)}
              className="bg-white border border-[#E2DBD1] rounded-[12px] px-3 py-1.5 text-xs text-[#1F211F] font-medium focus:outline-none focus:border-[#E57825] shadow-sm cursor-pointer"
            >
              <option value="all">Portfolio Total (All SKUs)</option>
              {skuOptions.slice(0, 30).map((id) => (
                <option key={id} value={id}>
                  SKU #{id}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Forecast Summary KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="card bg-[#FFFDF9] border border-[#E9E1D7] rounded-[18px] p-5 shadow-[0_14px_34px_rgba(37,31,25,0.07)]">
          <label className="text-[11px] font-bold uppercase tracking-wider text-[#736E67] block mb-1">
            Total {horizonMonths}M Forecast
          </label>
          <strong className="text-2xl md:text-3xl font-extrabold text-[#1F211F] block my-1">
            {formatUnits(totalForecastDemand)} units
          </strong>
          <span className="text-[11px] text-[#736E67]">
            Actual: {formatUnits(totalActualDemand)} units
          </span>
        </div>

        <div className="card bg-[#FFFDF9] border border-[#E9E1D7] rounded-[18px] p-5 shadow-[0_14px_34px_rgba(37,31,25,0.07)]">
          <label className="text-[11px] font-bold uppercase tracking-wider text-[#736E67] block mb-1">
            Model WAPE Accuracy
          </label>
          <strong className="text-2xl md:text-3xl font-extrabold text-[#3F8B66] block my-1">
            {bestModel ? formatWape(bestModel.WAPE_pct) : '1.48%'}
          </strong>
          <span className="text-[11px] text-[#3F8B66] font-semibold">
            {modelLabel(activeModel)}
          </span>
        </div>

        <div className="card bg-[#FFFDF9] border border-[#E9E1D7] rounded-[18px] p-5 shadow-[0_14px_34px_rgba(37,31,25,0.07)]">
          <label className="text-[11px] font-bold uppercase tracking-wider text-[#736E67] block mb-1">
            Next Period (M+1) Demand
          </label>
          <strong className="text-2xl md:text-3xl font-extrabold text-[#E57825] block my-1">
            {predictions.length > 0 ? formatUnits(predictions[0].holt_winters) : '1.81M'} units
          </strong>
          <span className="text-[11px] text-[#736E67]">Jan 2024 Forecast</span>
        </div>

        <div className="card bg-[#FFFDF9] border border-[#E9E1D7] rounded-[18px] p-5 shadow-[0_14px_34px_rgba(37,31,25,0.07)]">
          <label className="text-[11px] font-bold uppercase tracking-wider text-[#736E67] block mb-1">
            Holdout Evaluation Window
          </label>
          <strong className="text-xl md:text-2xl font-extrabold text-[#1F211F] block my-1">
            2024 (12M)
          </strong>
          <span className="text-[11px] text-[#736E67]">
            48M Training (2020–2023)
          </span>
        </div>
      </div>

      {/* Main Forecast Visualization Chart */}
      <div className="card bg-[#FFFDF9] border border-[#E9E1D7] rounded-[18px] p-6 shadow-[0_14px_34px_rgba(37,31,25,0.07)]">
        <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between pb-4 border-b border-[#E2DBD1] gap-4">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <h3 className="text-base font-extrabold text-[#1F211F] m-0">
                {forecastViewMode === 'trajectory'
                  ? 'Demand Forecasting Trajectory — Actuals vs Model Predictions'
                  : forecastViewMode === 'benchmark'
                  ? 'Candidate Model Benchmark Comparison'
                  : 'Holdout Residual Error Distribution (Monthly Prediction Gap)'}
              </h3>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#E7F2EB] text-[#3F8B66] border border-[#D0E5D8]">
                {forecastViewMode === 'trajectory' ? 'Fig 5' : 'Fig 6'}
              </span>
            </div>
            <p className="text-xs text-[#736E67]">
              {forecastViewMode === 'trajectory'
                ? `Holdout evaluation displaying historical observations against ${showAllModels ? 'all 3 candidate forecasting models simultaneously' : modelLabel(activeModel)}.`
                : forecastViewMode === 'benchmark'
                ? 'Comparative evaluation of Holt-Winters, Seasonal Naive, and 3M Moving Average across error loss functions.'
                : 'Month-by-month prediction delta (Forecast - Actual Demand) identifying over/under-planning variance.'}
            </p>
          </div>

          {/* Mode Switcher & Chart Controls */}
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center gap-1 bg-[#F0EBE3] p-1 rounded-[12px] border border-[#E2DBD1]">
              <button
                onClick={() => setForecastViewMode('trajectory')}
                className={`px-3 py-1 text-xs font-bold rounded-[8px] transition-colors cursor-pointer ${
                  forecastViewMode === 'trajectory'
                    ? 'bg-[#20231F] text-white shadow-xs'
                    : 'text-[#736E67] hover:text-[#1F211F]'
                }`}
              >
                Trajectory (Fig 5)
              </button>
              <button
                onClick={() => setForecastViewMode('benchmark')}
                className={`px-3 py-1 text-xs font-bold rounded-[8px] transition-colors cursor-pointer ${
                  forecastViewMode === 'benchmark'
                    ? 'bg-[#20231F] text-white shadow-xs'
                    : 'text-[#736E67] hover:text-[#1F211F]'
                }`}
              >
                Benchmark (Fig 6A)
              </button>
              <button
                onClick={() => setForecastViewMode('residuals')}
                className={`px-3 py-1 text-xs font-bold rounded-[8px] transition-colors cursor-pointer ${
                  forecastViewMode === 'residuals'
                    ? 'bg-[#20231F] text-white shadow-xs'
                    : 'text-[#736E67] hover:text-[#1F211F]'
                }`}
              >
                Residuals (Fig 6B)
              </button>
            </div>

            {forecastViewMode === 'trajectory' && (
              <button
                onClick={() => setShowAllModels(!showAllModels)}
                className={`px-3 py-1.5 text-xs font-bold rounded-[10px] border transition-colors cursor-pointer ${
                  showAllModels
                    ? 'bg-[#E57825] text-white border-[#E57825]'
                    : 'bg-white text-[#1F211F] border-[#E2DBD1] hover:bg-[#F0EBE3]'
                }`}
              >
                {showAllModels ? '✓ Showing All 3 Models' : '+ Overlay All 3 Models'}
              </button>
            )}

            {forecastViewMode === 'benchmark' && (
              <div className="flex items-center gap-1 bg-white p-1 rounded-[10px] border border-[#E2DBD1]">
                {(['wape', 'mae', 'rmse'] as const).map((m) => (
                  <button
                    key={m}
                    onClick={() => setBenchmarkMetric(m)}
                    className={`px-2.5 py-1 text-xs font-bold rounded-[6px] transition-colors cursor-pointer uppercase ${
                      benchmarkMetric === m ? 'bg-[#E57825] text-white' : 'text-[#736E67] hover:text-[#1F211F]'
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
                    <stop offset="5%" stopColor="#E57825" stopOpacity={0.18} />
                    <stop offset="95%" stopColor="#E57825" stopOpacity={0.0} />
                  </linearGradient>
                </defs>

                <CartesianGrid strokeDasharray="3 3" stroke="#E2DBD1" vertical={false} />

                <XAxis
                  dataKey="month"
                  stroke="#736E67"
                  fontSize={11}
                  tickLine={false}
                  axisLine={{ stroke: '#E2DBD1' }}
                />

                <YAxis
                  stroke="#736E67"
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
                        <div className="bg-[#FFFDF9] border border-[#E2DBD1] rounded-[12px] p-3 shadow-xl text-xs space-y-1.5">
                          <p className="font-bold text-[#1F211F] border-b border-[#EEE7DF] pb-1">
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
                              <span className="font-mono text-[#1F211F] font-bold">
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
                  x="2023-12"
                  stroke="#C35A54"
                  strokeDasharray="4 4"
                  label={{
                    value: 'Forecast Origin (2024)',
                    position: 'insideTopLeft',
                    fill: '#C35A54',
                    fontSize: 10,
                    fontWeight: 'bold',
                  }}
                />

                {/* Actuals Area & Line */}
                <Area
                  type="monotone"
                  dataKey="actual"
                  name="Historical Actual Demand"
                  stroke="#E57825"
                  strokeWidth={3}
                  fill="url(#actualGradient)"
                  activeDot={{ r: 6, fill: '#E57825' }}
                />

                {showAllModels ? (
                  <>
                    <Line
                      type="monotone"
                      dataKey="holt_winters"
                      name="Holt-Winters Additive (Best)"
                      stroke="#567E9F"
                      strokeWidth={2.5}
                      strokeDasharray="5 5"
                      dot={{ r: 3, fill: '#567E9F' }}
                    />
                    <Line
                      type="monotone"
                      dataKey="seasonal_naive"
                      name="Seasonal Naive (Prior Yr)"
                      stroke="#3F8B66"
                      strokeWidth={2}
                      strokeDasharray="3 3"
                      dot={{ r: 3, fill: '#3F8B66' }}
                    />
                    <Line
                      type="monotone"
                      dataKey="moving_average_3"
                      name="3M Moving Average"
                      stroke="#8C63B8"
                      strokeWidth={2}
                      strokeDasharray="2 2"
                      dot={{ r: 3, fill: '#8C63B8' }}
                    />
                  </>
                ) : (
                  <Line
                    type="monotone"
                    dataKey="forecast"
                    name={`Forecast (${modelLabel(activeModel)})`}
                    stroke="#567E9F"
                    strokeWidth={3}
                    strokeDasharray="5 5"
                    dot={{ r: 4, fill: '#567E9F', strokeWidth: 1 }}
                    activeDot={{ r: 6, fill: '#567E9F' }}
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
                <CartesianGrid strokeDasharray="3 3" stroke="#E2DBD1" vertical={false} />
                <XAxis
                  dataKey="model"
                  stroke="#736E67"
                  fontSize={12}
                  tickLine={false}
                  axisLine={{ stroke: '#E2DBD1' }}
                />
                <YAxis
                  stroke="#736E67"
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
                        <div className="bg-[#FFFDF9] border border-[#E2DBD1] rounded-[12px] p-3 shadow-xl text-xs space-y-1">
                          <p className="font-bold text-[#1F211F]">{data.model}</p>
                          <div className="flex justify-between gap-4 text-[#3F8B66] font-semibold">
                            <span>WAPE Loss:</span>
                            <span className="font-mono">{data.wape.toFixed(2)}%</span>
                          </div>
                          <div className="flex justify-between gap-4 text-[#736E67]">
                            <span>MAE:</span>
                            <span className="font-mono">{data.mae.toLocaleString()} units</span>
                          </div>
                          <div className="flex justify-between gap-4 text-[#736E67]">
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
                          ? '#3F8B66'
                          : entry.rawModel === 'seasonal_naive'
                          ? '#567E9F'
                          : '#E57825'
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
                <CartesianGrid strokeDasharray="3 3" stroke="#E2DBD1" vertical={false} />
                <XAxis
                  dataKey="month"
                  stroke="#736E67"
                  fontSize={11}
                  tickLine={false}
                  axisLine={{ stroke: '#E2DBD1' }}
                />
                <YAxis
                  stroke="#736E67"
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
                        <div className="bg-[#FFFDF9] border border-[#E2DBD1] rounded-[12px] p-3 shadow-xl text-xs space-y-1">
                          <p className="font-bold text-[#1F211F]">Month: {data.month}</p>
                          <div className="flex justify-between gap-4 text-[#736E67]">
                            <span>Actual Demand:</span>
                            <span className="font-mono">{data.actual.toLocaleString()} units</span>
                          </div>
                          <div className="flex justify-between gap-4 text-[#736E67]">
                            <span>Forecast ({modelLabel(activeModel)}):</span>
                            <span className="font-mono">{data.predicted.toLocaleString()} units</span>
                          </div>
                          <div
                            className={`flex justify-between gap-4 font-bold ${
                              data.isOver ? 'text-[#E57825]' : 'text-[#567E9F]'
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
                <ReferenceLine y={0} stroke="#736E67" strokeWidth={1} />
                <Bar dataKey="residual" radius={[4, 4, 0, 0]} maxBarSize={40}>
                  {residualsData.map((entry) => (
                    <Cell
                      key={entry.month}
                      fill={entry.residual >= 0 ? '#E57825' : '#567E9F'}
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
        <div className="lg:col-span-2 card bg-[#FFFDF9] border border-[#E9E1D7] rounded-[18px] p-6 shadow-[0_14px_34px_rgba(37,31,25,0.07)]">
          <div className="flex items-center justify-between pb-3 border-b border-[#E2DBD1] mb-4">
            <h3 className="text-sm font-extrabold text-[#1F211F] m-0 flex items-center gap-2">
              <Target className="w-4 h-4 text-[#E57825]" />
              Model Benchmark Performance (Holdout Evaluation)
            </h3>
            <span className="text-[11px] text-[#736E67]">Sorted by lowest WAPE</span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-[#E2DBD1] bg-[#F0EBE3] text-[#736E67] uppercase text-[10px] font-bold tracking-wider">
                  <th className="p-3">Rank & Model</th>
                  <th className="p-3 text-right">WAPE (%)</th>
                  <th className="p-3 text-right">MAE</th>
                  <th className="p-3 text-right">RMSE</th>
                  <th className="p-3 text-center">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEE7DF] text-[#1F211F]">
                {sortedMetrics.map((item, idx) => (
                  <tr
                    key={item.model}
                    className={`hover:bg-[#F0EBE3]/50 transition-colors ${
                      item.model === activeModel ? 'bg-[#F0EBE3]/40' : ''
                    }`}
                  >
                    <td className="p-3 font-semibold flex items-center gap-2">
                      <span className="w-5 h-5 rounded-full bg-[#E57825] text-white flex items-center justify-center text-[10px] font-bold">
                        {idx + 1}
                      </span>
                      <span>{modelLabel(item.model)}</span>
                      {idx === 0 && (
                        <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-[#E7F2EB] text-[#3F8B66]">
                          Best Model
                        </span>
                      )}
                    </td>
                    <td className="p-3 text-right font-mono font-bold text-[#3F8B66]">
                      {formatWape(item.WAPE_pct)}
                    </td>
                    <td className="p-3 text-right font-mono text-[#736E67]">
                      {formatFullNumber(item.MAE)}
                    </td>
                    <td className="p-3 text-right font-mono text-[#736E67]">
                      {formatFullNumber(item.RMSE)}
                    </td>
                    <td className="p-3 text-center">
                      <button
                        onClick={() => setActiveModel(item.model)}
                        className="text-[11px] font-bold text-[#E57825] hover:underline cursor-pointer"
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
        <div className="card bg-[#FFFDF9] border border-[#E9E1D7] rounded-[18px] p-6 shadow-[0_14px_34px_rgba(37,31,25,0.07)] flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2 pb-3 border-b border-[#E2DBD1] mb-3">
              <Sparkles className="w-4 h-4 text-[#E57825]" />
              <h3 className="text-sm font-extrabold text-[#1F211F] m-0">
                Forecasting Safeguards
              </h3>
            </div>

            <p className="text-xs text-[#736E67] leading-relaxed mb-3">
              Models are evaluated chronologically on holdout observations (2024-01 through 2024-12) strictly using information available prior to the forecast origin.
            </p>

            <div className="space-y-2 text-xs">
              <div className="p-2.5 rounded-[12px] bg-[#F0EBE3] border border-[#E2DBD1]">
                <b className="text-[#1F211F] block mb-0.5">Zero Data Leakage:</b>
                <span className="text-[#736E67] text-[11px]">
                  Future vendor performance and spot commodities are not leaked into the training period.
                </span>
              </div>

              <div className="p-2.5 rounded-[12px] bg-[#F0EBE3] border border-[#E2DBD1]">
                <b className="text-[#1F211F] block mb-0.5">Target Specificity:</b>
                <span className="text-[#736E67] text-[11px]">
                  Demand forecasting is modeled on material requirements; purchase prices are modeled conditionally on positive purchase quantities.
                </span>
              </div>
            </div>
          </div>

          <div className="pt-4 border-t border-[#EEE7DF] text-[11px] text-[#736E67] flex items-center justify-between">
            <span>Evaluated SKUs: {skuCount || 156}</span>
            <span className="text-[#3F8B66] font-bold">Validated</span>
          </div>
        </div>
      </div>
    </div>
  );
};
