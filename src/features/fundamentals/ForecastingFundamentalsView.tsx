import React, { useState } from 'react';
import { BookOpen, ChevronDown, ChevronUp, Info } from 'lucide-react';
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
} from 'recharts';

interface TopicSpec {
  id: string;
  number: string;
  title: string;
  summary: string;
  plainEnglish: string;
  eccoExample: string;
  keyTakeaway: string;
  visual?: 'trend_seasonal' | 'acf_lags' | 'confidence_band' | 'overfitting';
}

const TREND_SEASONAL_DATA = Array.from({ length: 24 }, (_, i) => {
  const trend = 100 + i * 2.2;
  const seasonal = Math.sin((i / 12) * Math.PI * 2) * 18;
  const noise = ((i * 7) % 9) - 4;
  return {
    m: `M${i + 1}`,
    trend: Math.round(trend),
    actual: Math.round(trend + seasonal + noise),
  };
});

const ACF_SAMPLE_DATA = [
  { lag: 'Lag 1', acf: 0.78 },
  { lag: 'Lag 2', acf: 0.54 },
  { lag: 'Lag 3', acf: 0.36 },
  { lag: 'Lag 6', acf: 0.14 },
  { lag: 'Lag 9', acf: 0.22 },
  { lag: 'Lag 12', acf: 0.69 },
];

const CONFIDENCE_DATA = [
  { p: 'M-3', actual: 420, forecast: null as number | null, low95: null as number | null, high95: null as number | null },
  { p: 'M-2', actual: 445, forecast: null, low95: null, high95: null },
  { p: 'M-1', actual: 432, forecast: 432, low95: 432, high95: 432 },
  { p: 'H+1', actual: null, forecast: 455, low95: 420, high95: 490 },
  { p: 'H+2', actual: null, forecast: 468, low95: 410, high95: 526 },
  { p: 'H+3', actual: null, forecast: 482, low95: 398, high95: 566 },
];

const OVERFIT_DATA = [
  { complexity: 'Simple Mean', trainErr: 22, testErr: 24 },
  { complexity: 'Tuned Holt-Winters', trainErr: 9, testErr: 10 },
  { complexity: 'Regularized XGBoost', trainErr: 5, testErr: 7 },
  { complexity: 'Unconstrained Deep Tree', trainErr: 0.5, testErr: 28 },
];

const FUNDAMENTAL_TOPICS: TopicSpec[] = [
  {
    id: 'what-is-ts',
    number: '01',
    title: 'What Is Time-Series Forecasting?',
    summary: 'Predicting future quantities or prices using ordered historical time steps.',
    plainEnglish:
      'Unlike spreadsheets where row order does not matter, time-series data flows strictly chronologically (Month 1 -> Month 2 -> Month 3). Forecasting learns patterns from past observations to estimate what happens next without peeking into the future.',
    eccoExample:
      'Using monthly PO quantities of PU Foam and Leather Hides from 2020–2025 to project factory demand for the next 3 to 12 months.',
    keyTakeaway: 'Order matters: every training window must strictly precede the forecast origin.',
  },
  {
    id: 'why-procurement',
    number: '02',
    title: 'Why Forecasting Matters in Procurement',
    summary: 'Prevents both costly stockouts and trapped working capital.',
    plainEnglish:
      'Buying too little delays shoe assembly lines (shortfalls & expedite freight costs). Buying too much locks cash into warehouse inventory and increases obsolescence risk when seasonal styles change.',
    eccoExample:
      'Anticipating Q3/Q4 leather upper spikes 3 months ahead so Category Managers lock favorable supplier capacity at steady lead times.',
    keyTakeaway: 'Forecast accuracy directly translates into fewer emergency POs and leaner safety buffers.',
  },
  {
    id: 'patterns',
    number: '03',
    title: 'Trend, Seasonality, Cycles & Irregular Noise',
    summary: 'Four building blocks inside almost every demand and commodity series.',
    plainEnglish:
      'Trend is the long-term upward or downward drift. Seasonality is the predictable calendar rhythm repeating every 12 months. Cycles reflect multi-year macro swings (like oil/polymer cycles), while irregular noise captures sudden one-off shocks.',
    eccoExample:
      'Soling compounds show clear 12-month factory production seasonality layered on top of multi-year resin price cycles.',
    keyTakeaway: 'STL decomposition separates signal (Trend + Seasonal) from random noise.',
    visual: 'trend_seasonal',
  },
  {
    id: 'stationarity',
    number: '04',
    title: 'Stationarity and Differencing',
    summary: 'Stabilizing a drifting series so statistical models can generalize.',
    plainEnglish:
      'A series is stationary when its average and spread remain stable over time rather than trending endlessly upward. If a series drifts (non-stationary), ARIMA applies differencing (today minus last month) to model month-to-month changes cleanly.',
    eccoExample:
      'Crude oil or adipic acid indices drift over years (non-stationary), whereas their monthly percentage changes fluctuate around zero (stationary).',
    keyTakeaway: 'ADF (p < 0.05 = stationary) and KPSS tests tell us whether differencing is needed.',
  },
  {
    id: 'acf-pacf',
    number: '05',
    title: 'Autocorrelation (ACF) and Partial Autocorrelation (PACF)',
    summary: 'Measuring how strongly today correlates with prior months.',
    plainEnglish:
      'ACF shows total correlation between this month and k months ago (Lag 1, Lag 2, Lag 12). PACF isolates direct memory at lag k after stripping intermediate months — helping choose ARIMA parameters and lag features.',
    eccoExample:
      'A tall bar at Lag 12 in the EDA correlogram proves strong year-over-year footwear demand repetition.',
    keyTakeaway: 'Spikes beyond the ±95% dashed line signal genuine repeatable memory.',
    visual: 'acf_lags',
  },
  {
    id: 'lags-rolling',
    number: '06',
    title: 'Lag Features and Rolling Averages',
    summary: 'Turning raw time curves into leakage-safe tabular predictors.',
    plainEnglish:
      'Instead of only knowing the month number, ML models inspect engineered history: what demand was 1 month ago (lag_1), last year (lag_12), the average over the last 3 months (roll_mean_3), plus lagged FX rates and supplier OTIF.',
    eccoExample:
      'Using strictly prior-month energy index (`comm_index_lag1`) and 3-month rolling demand momentum (`roll_mean_3`) to predict next month order spend.',
    keyTakeaway: 'Causal lag >= 1M guarantees zero future information leaks into training.',
  },
  {
    id: 'stat-vs-ml',
    number: '07',
    title: 'Statistical vs Machine Learning Forecasting',
    summary: 'Why simple baselines still compete fiercely with XGBoost and LightGBM.',
    plainEnglish:
      'Statistical models (Holt-Winters, SARIMA, TSB) model one series directly with strong smoothness assumptions — ideal for short or intermittent SKUs. ML models (XGBoost, LightGBM, Ridge) excel when external drivers like commodity indices, FX, and calendar interactions shape volume.',
    eccoExample:
      'XGBoost wins portfolio unit demand (`~4.0%` WAPE) while TSB/SBA outperforms tree models on sparse zero-heavy SKUs (`27%+` zero months).',
    keyTakeaway: 'Never force one model everywhere — benchmark across families on rolling splits.',
  },
  {
    id: 'metrics',
    number: '08',
    title: 'Forecast Accuracy & Evaluation Metrics',
    summary: 'Translating MAE, RMSE, WAPE, sMAPE, MASE, and Bias into plain decisions.',
    plainEnglish:
      'MAE is average error in units. RMSE penalizes big misses heavily. WAPE weights error by total volume so zeros never blow up ratios. MASE compares your model against a naive baseline (< 1.0 beats naive). Forecast Bias tells you if forecasts systematically overshoot (+) or undershoot (-).',
    eccoExample:
      'A SKU with 0 units in February would produce infinite standard MAPE; WAPE and non-zero MAPE handle sparse months safely.',
    keyTakeaway: 'Evaluate both magnitude (WAPE/RMSE) and direction (Bias) before promotion.',
  },
  {
    id: 'overfitting',
    number: '09',
    title: 'Overfitting vs Underfitting',
    summary: 'Balancing memorization against real out-of-sample generalization.',
    plainEnglish:
      'Underfitting happens when a model is too rigid (e.g., flat constant average missing seasonal peaks). Overfitting happens when a complex model memorizes random historical quirks and fails badly on unseen future months.',
    eccoExample:
      'Deep unconstrained trees score near 0% training error but spike on walk-forward holdouts — prevented via regularization and chronological TimeSeriesSplit validation.',
    keyTakeaway: 'Judge models strictly by unseen walk-forward and holdout performance.',
    visual: 'overfitting',
  },
  {
    id: 'intervals',
    number: '10',
    title: 'Forecast Confidence Intervals (80% & 95%)',
    summary: 'Communicating realistic planning ranges rather than fragile single numbers.',
    plainEnglish:
      'A point forecast is only the central expectation. Confidence intervals (80% planning band and 95% risk band) show how wide uncertainty grows further into the future based on observed historical errors or state-space variance.',
    eccoExample:
      'Procurement uses the central prediction for budget baseline and the Upper 80% / 95% bound to size contingency safety stocks.',
    keyTakeaway: 'Wider intervals further out reflect natural compounding forecast uncertainty.',
    visual: 'confidence_band',
  },
];

export const ForecastingFundamentalsView: React.FC = () => {
  const [openIds, setOpenIds] = useState<Record<string, boolean>>({
    'what-is-ts': true,
    patterns: true,
    intervals: true,
  });

  const toggleTopic = (id: string) => {
    setOpenIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const expandAll = () => {
    const next: Record<string, boolean> = {};
    FUNDAMENTAL_TOPICS.forEach((t) => {
      next[t.id] = true;
    });
    setOpenIds(next);
  };

  return (
    <div className="space-y-6">
      <div className="card bg-white border border-[#E5EAED] rounded-[16px] p-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-[12px] bg-[#FEF3EC] text-[#F47721] flex items-center justify-center shrink-0">
            <BookOpen className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-extrabold text-[#17232B] m-0">
              Forecasting Fundamentals — Plain-English Guide
            </h2>
            <p className="text-xs text-[#71808A] m-0 mt-1">
              Compact procurement-focused explanations of time-series concepts, statistical vs ML trade-offs, accuracy metrics, and uncertainty bands.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={expandAll}
            className="px-3 py-1.5 rounded-lg text-xs font-bold bg-[#F4F6F7] hover:bg-[#E5EAED] text-[#17232B] cursor-pointer"
          >
            Expand All Topics
          </button>
          <button
            type="button"
            onClick={() => setOpenIds({})}
            className="px-3 py-1.5 rounded-lg text-xs font-bold border border-[#E5EAED] text-[#71808A] hover:text-[#17232B] cursor-pointer"
          >
            Collapse All
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {FUNDAMENTAL_TOPICS.map((topic) => {
          const isOpen = !!openIds[topic.id];
          return (
            <div
              key={topic.id}
              className="card bg-white border border-[#E5EAED] rounded-[16px] p-5 shadow-xs flex flex-col justify-between"
            >
              <div>
                <button
                  type="button"
                  onClick={() => toggleTopic(topic.id)}
                  className="w-full flex items-start justify-between gap-3 text-left cursor-pointer"
                >
                  <div className="flex items-start gap-3">
                    <span className="px-2 py-0.5 rounded-md bg-[#202B32] text-white font-mono text-[11px] font-bold shrink-0 mt-0.5">
                      {topic.number}
                    </span>
                    <div>
                      <h3 className="text-sm font-extrabold text-[#17232B] m-0">
                        {topic.title}
                      </h3>
                      <p className="text-xs text-[#71808A] m-0 mt-0.5">{topic.summary}</p>
                    </div>
                  </div>
                  {isOpen ? (
                    <ChevronUp className="w-4 h-4 text-[#71808A] shrink-0 mt-1" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-[#71808A] shrink-0 mt-1" />
                  )}
                </button>

                {isOpen && (
                  <div className="mt-4 pt-3 border-t border-[#E5EAED] space-y-3 text-xs">
                    <p className="text-[#17232B]/90 leading-relaxed m-0">{topic.plainEnglish}</p>

                    <div className="p-3 rounded-[10px] bg-[#F4F6F7] border border-[#E5EAED] space-y-1">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[#F47721] block">
                        ECCO Procurement Example
                      </span>
                      <span className="text-[#17232B] leading-relaxed block">{topic.eccoExample}</span>
                    </div>

                    {topic.visual === 'trend_seasonal' && (
                      <div className="h-[150px] pt-1">
                        <ResponsiveContainer width="100%" height="100%">
                          <ComposedChart data={TREND_SEASONAL_DATA}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#E5EAED" />
                            <XAxis dataKey="m" tick={{ fontSize: 10, fill: '#71808A' }} />
                            <YAxis tick={{ fontSize: 10, fill: '#71808A' }} />
                            <Tooltip />
                            <Line type="monotone" dataKey="actual" name="Observed Demand" stroke="#2867E8" strokeWidth={1.8} dot={false} />
                            <Line type="monotone" dataKey="trend" name="Long-Term Trend" stroke="#F47721" strokeWidth={2.2} dot={false} />
                          </ComposedChart>
                        </ResponsiveContainer>
                      </div>
                    )}

                    {topic.visual === 'acf_lags' && (
                      <div className="h-[140px] pt-1">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={ACF_SAMPLE_DATA}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#E5EAED" />
                            <XAxis dataKey="lag" tick={{ fontSize: 10, fill: '#71808A' }} />
                            <YAxis domain={[0, 1]} tick={{ fontSize: 10, fill: '#71808A' }} />
                            <Tooltip />
                            <Bar dataKey="acf" name="Autocorrelation" fill="#16A77A" radius={[4, 4, 0, 0]} />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    )}

                    {topic.visual === 'overfitting' && (
                      <div className="h-[140px] pt-1">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={OVERFIT_DATA}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#E5EAED" />
                            <XAxis dataKey="complexity" tick={{ fontSize: 9, fill: '#71808A' }} />
                            <YAxis tick={{ fontSize: 10, fill: '#71808A' }} unit="%" />
                            <Tooltip />
                            <Bar dataKey="trainErr" name="Training Error %" fill="#2867E8" radius={[4, 4, 0, 0]} />
                            <Bar dataKey="testErr" name="Holdout Error %" fill="#F47721" radius={[4, 4, 0, 0]} />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    )}

                    {topic.visual === 'confidence_band' && (
                      <div className="h-[145px] pt-1">
                        <ResponsiveContainer width="100%" height="100%">
                          <ComposedChart data={CONFIDENCE_DATA}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#E5EAED" />
                            <XAxis dataKey="p" tick={{ fontSize: 10, fill: '#71808A' }} />
                            <YAxis domain={[360, 580]} tick={{ fontSize: 10, fill: '#71808A' }} />
                            <Tooltip />
                            <Area type="monotone" dataKey="high95" name="Upper 95%" stroke="#F47721" strokeOpacity={0.3} fill="#F47721" fillOpacity={0.1} />
                            <Line type="monotone" dataKey="low95" name="Lower 95%" stroke="#9AA5B1" strokeDasharray="3 3" dot={false} />
                            <Line type="monotone" dataKey="actual" name="Actual" stroke="#2867E8" strokeWidth={2} />
                            <Line type="monotone" dataKey="forecast" name="Forecast" stroke="#F47721" strokeWidth={2} />
                          </ComposedChart>
                        </ResponsiveContainer>
                      </div>
                    )}

                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#16A77A]">
                      <Info className="w-3.5 h-3.5 shrink-0" />
                      <span>Takeaway: {topic.keyTakeaway}</span>
                    </div>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
