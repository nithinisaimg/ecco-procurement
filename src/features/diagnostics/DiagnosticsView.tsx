import React, { useState, useCallback, useEffect, useMemo } from 'react';
import {
  Activity,
  Play,
  CheckCircle2,
  XCircle,
  Clock,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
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

import { API_BASE_URL, apiClient } from '../../services/api-client';
import { syntheticService, type SyntheticDataQuality, type SyntheticMeta } from '../../services/synthetic-service';

interface EndpointTest {
  path: string;
  method: 'GET';
  description: string;
  category: 'core' | 'procurement' | 'synthetic';
  status?: number;
  latencyMs?: number;
  response?: unknown;
  error?: string;
  isTesting?: boolean;
}

const INITIAL_ENDPOINTS: EndpointTest[] = [
  {
    path: '/api/v1/health',
    method: 'GET',
    category: 'core',
    description: 'FastAPI server and PostgreSQL connectivity',
  },
  {
    path: '/api/v1/overview/metrics',
    method: 'GET',
    category: 'core',
    description: 'Pipeline and data quality engine metrics',
  },
  {
    path: '/api/v1/pipelines',
    method: 'GET',
    category: 'core',
    description: 'Registered ETL pipelines',
  },
  {
    path: '/api/v1/data-quality/rules',
    method: 'GET',
    category: 'core',
    description: 'Configured data quality rules',
  },
  {
    path: '/api/v1/procurement/health',
    method: 'GET',
    category: 'procurement',
    description: 'Procurement reports directory availability',
  },
  {
    path: '/api/v1/procurement/overview',
    method: 'GET',
    category: 'procurement',
    description: 'Historical procurement and forecast analytics',
  },
  {
    path: '/api/commodities',
    method: 'GET',
    category: 'procurement',
    description: 'Raw material and commodity records',
  },
  {
    path: '/api/v1/suppliers',
    method: 'GET',
    category: 'procurement',
    description: 'Historical supplier records',
  },
  {
    path: '/api/v1/purchases',
    method: 'GET',
    category: 'procurement',
    description: 'Historical purchase transactions',
  },
  {
    path: '/api/v1/synthetic/meta',
    method: 'GET',
    category: 'synthetic',
    description: 'Synthetic demonstration dataset provenance & table counts',
  },
  {
    path: '/api/v1/synthetic/procurement-monthly',
    method: 'GET',
    category: 'synthetic',
    description: 'Synthetic monthly procurement facts aggregation',
  },
  {
    path: '/api/v1/synthetic/plants',
    method: 'GET',
    category: 'synthetic',
    description: 'Synthetic plant procurement footprint',
  },
  {
    path: '/api/v1/synthetic/vendors-performance',
    method: 'GET',
    category: 'synthetic',
    description: 'Synthetic quarterly vendor OTIF and defect rates',
  },
  {
    path: '/api/v1/synthetic/data-quality',
    method: 'GET',
    category: 'synthetic',
    description: '12 Data Quality Check Rules and Injected Issue Register',
  },
];

const getErrorDetails = (err: unknown) => {
  const error = err as {
    status?: number;
    message?: string;
    details?: unknown;
  };

  return {
    status: error.status ?? 0,
    message: error.message || 'Network failure',
    details: error.details,
  };
};

export const DiagnosticsView: React.FC = () => {
  const [endpoints, setEndpoints] = useState<EndpointTest[]>(INITIAL_ENDPOINTS);
  const [activePayload, setActivePayload] = useState<{
    path: string;
    data: unknown;
  } | null>(null);
  const [isTestingAll, setIsTestingAll] = useState(false);

  // Synthetic DQ state
  const [dqData, setDqData] = useState<SyntheticDataQuality | null>(null);
  const [metaData, setMetaData] = useState<SyntheticMeta | null>(null);
  const [dqLoading, setDqLoading] = useState(false);
  const [selectedIssueTab, setSelectedIssueTab] = useState<'rules' | 'samples'>('rules');
  const [dqChartSort, setDqChartSort] = useState<'count' | 'code'>('count');
  const [dqSeverityFilter, setDqSeverityFilter] = useState<'all' | 'CRITICAL' | 'WARNING'>('all');
  const [selectedRuleFilter, setSelectedRuleFilter] = useState<string | null>(null);

  const dqChartData = useMemo(() => {
    let list = [...(dqData?.by_code ?? [])];
    if (dqSeverityFilter !== 'all') {
      list = list.filter((r) => r.severity === dqSeverityFilter);
    }
    if (dqChartSort === 'count') {
      list.sort((a, b) => b.occurrence_count - a.occurrence_count);
    } else {
      list.sort((a, b) => a.issue_code.localeCompare(b.issue_code));
    }
    return list.map((r) => ({
      code: r.issue_code,
      name: r.issue_name,
      count: r.occurrence_count,
      severity: r.severity,
      target: `${r.target_table}.${r.target_column}`,
    }));
  }, [dqData, dqChartSort, dqSeverityFilter]);

  const updateEndpoint = (index: number, changes: Partial<EndpointTest>) => {
    setEndpoints((prev) =>
      prev.map((endpoint, i) => (i === index ? { ...endpoint, ...changes } : endpoint))
    );
  };

  const testEndpoint = useCallback(
    async (index: number) => {
      const endpoint = endpoints[index];

      updateEndpoint(index, {
        isTesting: true,
        status: undefined,
        latencyMs: undefined,
        error: undefined,
        response: undefined,
      });

      const startTime = performance.now();

      try {
        const response = await apiClient.get(endpoint.path, { timeoutMs: 8000 });
        const latencyMs = Math.round(performance.now() - startTime);

        updateEndpoint(index, {
          isTesting: false,
          status: 200,
          latencyMs,
          response,
          error: undefined,
        });
      } catch (err) {
        const latencyMs = Math.round(performance.now() - startTime);
        const details = getErrorDetails(err);

        updateEndpoint(index, {
          isTesting: false,
          status: details.status,
          latencyMs,
          error: details.message,
          response: details.details,
        });
      }
    },
    [endpoints]
  );

  const testAll = async () => {
    if (isTestingAll) return;
    setIsTestingAll(true);
    try {
      for (let i = 0; i < endpoints.length; i++) {
        await testEndpoint(i);
      }
    } finally {
      setIsTestingAll(false);
    }
  };

  // Load DQ data
  useEffect(() => {
    let isMounted = true;
    const loadDq = async () => {
      setDqLoading(true);
      try {
        const [dqRes, metaRes] = await Promise.allSettled([
          syntheticService.getDataQuality(),
          syntheticService.getMeta(),
        ]);
        if (isMounted) {
          if (dqRes.status === 'fulfilled') setDqData(dqRes.value);
          if (metaRes.status === 'fulfilled') setMetaData(metaRes.value);
        }
      } catch {
        // Fallback gracefully
      } finally {
        if (isMounted) setDqLoading(false);
      }
    };
    void loadDq();
    return () => {
      isMounted = false;
    };
  }, []);

  const testedCount = endpoints.filter((e) => e.status !== undefined).length;
  const passedCount = endpoints.filter(
    (e) => e.status !== undefined && e.status >= 200 && e.status < 300
  ).length;
  const failedCount = testedCount - passedCount;

  const averageLatency = endpoints
    .filter((e) => e.status !== undefined)
    .map((e) => e.latencyMs ?? 0);
  const avgLatency = averageLatency.length
    ? Math.round(averageLatency.reduce((a, b) => a + b, 0) / averageLatency.length)
    : 0;

  return (
    <div className="space-y-6">
      {/* Header Card */}
      <div className="card bg-[#FFFDF9] border border-[#E9E1D7] rounded-[18px] p-6 shadow-[0_14px_34px_rgba(37,31,25,0.07)] flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Activity className="w-5 h-5 text-[#E57825]" />
            <h2 className="text-base font-extrabold text-[#1F211F]">
              FastAPI Contract & Data Quality Diagnostic Suite
            </h2>
          </div>
          <p className="text-xs text-[#736E67] mt-1 max-w-xl">
            Live health verification across PostgreSQL persistence, ETL pipeline contracts, and isolated synthetic dataset endpoints.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <a
            href={`${API_BASE_URL}/docs`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-[#1F211F] bg-white hover:bg-[#F0EBE3] border border-[#E2DBD1] rounded-[12px] transition-colors"
          >
            <span>Swagger UI</span>
            <ExternalLink className="w-3.5 h-3.5 text-[#736E67]" />
          </a>

          <button
            onClick={testAll}
            disabled={isTestingAll}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#E57825] hover:bg-[#C95713] rounded-[12px] transition-colors disabled:opacity-50 cursor-pointer shadow-sm"
          >
            {isTestingAll ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Play className="w-3.5 h-3.5 fill-current" />
            )}
            <span>{isTestingAll ? 'Testing All...' : 'Test All Endpoints'}</span>
          </button>
        </div>
      </div>

      {/* KPI Counters */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="card bg-[#FFFDF9] border border-[#E9E1D7] rounded-[18px] p-5 shadow-[0_14px_34px_rgba(37,31,25,0.07)]">
          <label className="text-[11px] font-bold uppercase tracking-wider text-[#736E67] block mb-1">
            Total Endpoints
          </label>
          <strong className="text-2xl font-extrabold text-[#1F211F] block mt-1">
            {endpoints.length}
          </strong>
        </div>

        <div className="card bg-[#FFFDF9] border border-[#E9E1D7] rounded-[18px] p-5 shadow-[0_14px_34px_rgba(37,31,25,0.07)]">
          <label className="text-[11px] font-bold uppercase tracking-wider text-[#736E67] block mb-1">
            Passed Endpoints
          </label>
          <strong className="text-2xl font-extrabold text-[#3F8B66] block mt-1">
            {passedCount}
          </strong>
        </div>

        <div className="card bg-[#FFFDF9] border border-[#E9E1D7] rounded-[18px] p-5 shadow-[0_14px_34px_rgba(37,31,25,0.07)]">
          <label className="text-[11px] font-bold uppercase tracking-wider text-[#736E67] block mb-1">
            Offline / Failed
          </label>
          <strong className="text-2xl font-extrabold text-[#C35A54] block mt-1">
            {failedCount}
          </strong>
        </div>

        <div className="card bg-[#FFFDF9] border border-[#E9E1D7] rounded-[18px] p-5 shadow-[0_14px_34px_rgba(37,31,25,0.07)]">
          <label className="text-[11px] font-bold uppercase tracking-wider text-[#736E67] block mb-1">
            Average Latency
          </label>
          <strong className="text-2xl font-extrabold text-[#E57825] block mt-1">
            {testedCount ? `${avgLatency}ms` : '—'}
          </strong>
        </div>
      </div>

      {/* Endpoints Table */}
      <div className="card bg-[#FFFDF9] border border-[#E9E1D7] rounded-[18px] shadow-[0_14px_34px_rgba(37,31,25,0.07)] overflow-hidden">
        <div className="p-4 border-b border-[#E2DBD1] flex items-center justify-between">
          <h3 className="text-sm font-extrabold text-[#1F211F] m-0">
            Active REST API Contracts ({endpoints.length} routes)
          </h3>
          <span className="text-xs text-[#736E67]">
            {testedCount}/{endpoints.length} verified
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-[#E2DBD1] bg-[#F0EBE3] text-[#736E67] uppercase text-[10px] font-bold tracking-wider">
                <th className="p-3">Category</th>
                <th className="p-3">Endpoint Path</th>
                <th className="p-3">Description</th>
                <th className="p-3 text-center">Status</th>
                <th className="p-3 text-right">Latency</th>
                <th className="p-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEE7DF] text-[#1F211F]">
              {endpoints.map((endpoint, index) => (
                <tr key={endpoint.path} className="hover:bg-[#F0EBE3]/50 transition-colors">
                  <td className="p-3">
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                        endpoint.category === 'synthetic'
                          ? 'bg-[#E6EDF3] text-[#567E9F] border border-[#CCDCE8]'
                          : endpoint.category === 'procurement'
                          ? 'bg-[#F0EBE3] text-[#E57825] border border-[#E2DBD1]'
                          : 'bg-[#F0EBE3] text-[#1F211F] border border-[#E2DBD1]'
                      }`}
                    >
                      {endpoint.category.toUpperCase()}
                    </span>
                  </td>

                  <td className="p-3 font-mono font-bold text-[#1F211F]">{endpoint.path}</td>
                  <td className="p-3 text-[#736E67]">{endpoint.description}</td>

                  <td className="p-3 text-center">
                    {endpoint.isTesting ? (
                      <span className="text-[#CFA134] inline-flex items-center gap-1 font-semibold">
                        <Clock className="w-3.5 h-3.5 animate-spin" />
                        Testing
                      </span>
                    ) : endpoint.status !== undefined ? (
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                          endpoint.status >= 200 && endpoint.status < 300
                            ? 'bg-[#E7F2EB] text-[#3F8B66] border border-[#D0E5D8]'
                            : 'bg-[#F6E3E1] text-[#C35A54] border border-[#EDC5C3]'
                        }`}
                      >
                        {endpoint.status >= 200 && endpoint.status < 300 ? (
                          <CheckCircle2 className="w-3 h-3" />
                        ) : (
                          <XCircle className="w-3 h-3" />
                        )}
                        {endpoint.status === 0 ? 'OFFLINE' : endpoint.status}
                      </span>
                    ) : (
                      <span className="text-[#736E67]">Untested</span>
                    )}
                  </td>

                  <td className="p-3 text-right font-mono text-[#736E67]">
                    {endpoint.latencyMs !== undefined ? `${endpoint.latencyMs}ms` : '—'}
                  </td>

                  <td className="p-3 text-right">
                    <div className="flex items-center justify-end gap-1.5">
                      {endpoint.response !== undefined && (
                        <button
                          onClick={() =>
                            setActivePayload({ path: endpoint.path, data: endpoint.response })
                          }
                          className="px-2.5 py-1 text-[11px] font-bold text-[#736E67] hover:text-[#1F211F] bg-white border border-[#E2DBD1] rounded-[8px] transition-colors cursor-pointer"
                        >
                          Inspect
                        </button>
                      )}
                      <button
                        onClick={() => testEndpoint(index)}
                        disabled={endpoint.isTesting || isTestingAll}
                        className="px-2.5 py-1 text-[11px] font-bold text-white bg-[#E57825] hover:bg-[#C95713] rounded-[8px] disabled:opacity-40 transition-colors cursor-pointer"
                      >
                        Ping
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Payload Inspector Modal */}
      {activePayload && (
        <div className="card bg-[#FFFDF9] border border-[#E9E1D7] rounded-[18px] p-5 shadow-xl">
          <div className="flex items-center justify-between pb-3 border-b border-[#E2DBD1]">
            <span className="font-mono text-xs text-[#E57825] font-bold">
              Response Payload: {activePayload.path}
            </span>
            <button
              onClick={() => setActivePayload(null)}
              className="text-[#736E67] hover:text-[#1F211F] text-xs font-bold cursor-pointer"
            >
              ✕ Close
            </button>
          </div>
          <pre className="mt-3 p-3.5 rounded-[12px] bg-[#F6F2EB] border border-[#E2DBD1] font-mono text-[11px] text-[#1F211F] overflow-x-auto max-h-72">
            {JSON.stringify(activePayload.data, null, 2)}
          </pre>
        </div>
      )}

      {/* Synthetic Dataset Provenance & 12 Data Quality Check Rules Explorer */}
      <div className="card bg-[#FFFDF9] border border-[#E9E1D7] rounded-[18px] p-6 shadow-[0_14px_34px_rgba(37,31,25,0.07)]">
        <div className="flex flex-col md:flex-row md:items-center justify-between pb-4 border-b border-[#E2DBD1] gap-3">
          <div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-[#3F8B66]" />
              <h3 className="text-base font-extrabold text-[#1F211F] m-0">
                Synthetic Demonstration Package & 12 Data Quality Rules
              </h3>
            </div>
            <p className="text-xs text-[#736E67] mt-1">
              {metaData?.provenance || 'ECCO_Procurement_Synthetic_2020_2026'}: 1,200 SKUs, 95 vendors, 6 plants, 13 commodities (2020-01 to 2026-09).
            </p>
          </div>

          <div className="flex items-center gap-2">
            {dqLoading && <span className="text-xs text-[#736E67]">Loading DQ...</span>}
            <span className="text-[11px] font-bold px-3 py-1 rounded-full bg-[#F6EED5] text-[#8D6B11] border border-[#E9DCB3]">
              Isolated Namespace (Demo)
            </span>
          </div>
        </div>

        {/* Provenance Banner */}
        <div className="my-4 p-4 rounded-[14px] bg-[#FAF7F2] border border-[#E9E1D7] text-xs leading-relaxed text-[#736E67]">
          <b className="text-[#1F211F] block mb-1">Data Provenance & Isolation Guarantee:</b>
          This demonstration dataset provides simulated transaction and vendor records to test joins, ETL, and automated DQ detection. It is explicitly separated from production PostgreSQL tables (<code className="font-mono text-[#E57825]">public.sku</code>, <code className="font-mono text-[#E57825]">public.purchase</code>).
        </div>

        {/* Figure 9: Data Quality Check Rules Anomaly Distribution Chart */}
        <div className="my-5 p-5 rounded-[16px] bg-[#FAF7F2] border border-[#E9E1D7]">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-3 border-b border-[#E2DBD1] gap-2 mb-3">
            <div>
              <h4 className="text-sm font-extrabold text-[#1F211F] m-0">
                Data Quality Issue Frequency by Check Rule (Figure 9)
              </h4>
              <p className="text-[11px] text-[#736E67] mt-0.5">
                Frequency distribution across {dqData?.total_issues_in_register || 2054} cataloged anomalies in the demonstration registry. Click any bar to inspect samples.
              </p>
            </div>

            <div className="flex items-center gap-2">
              {/* Sort Toggle */}
              <div className="flex items-center bg-[#F0EBE3] p-0.5 rounded-[8px] border border-[#E2DBD1]">
                <button
                  onClick={() => setDqChartSort('count')}
                  className={`px-2 py-0.5 text-[10px] font-bold rounded-[6px] transition-all cursor-pointer ${
                    dqChartSort === 'count' ? 'bg-[#20231F] text-white shadow-xs' : 'text-[#736E67]'
                  }`}
                >
                  By Count
                </button>
                <button
                  onClick={() => setDqChartSort('code')}
                  className={`px-2 py-0.5 text-[10px] font-bold rounded-[6px] transition-all cursor-pointer ${
                    dqChartSort === 'code' ? 'bg-[#20231F] text-white shadow-xs' : 'text-[#736E67]'
                  }`}
                >
                  By Rule ID
                </button>
              </div>

              {/* Severity Filter */}
              <div className="flex items-center bg-[#F0EBE3] p-0.5 rounded-[8px] border border-[#E2DBD1]">
                <button
                  onClick={() => setDqSeverityFilter('all')}
                  className={`px-2 py-0.5 text-[10px] font-bold rounded-[6px] transition-all cursor-pointer ${
                    dqSeverityFilter === 'all' ? 'bg-white text-[#1F211F] shadow-xs' : 'text-[#736E67]'
                  }`}
                >
                  All
                </button>
                <button
                  onClick={() => setDqSeverityFilter('CRITICAL')}
                  className={`px-2 py-0.5 text-[10px] font-bold rounded-[6px] transition-all cursor-pointer ${
                    dqSeverityFilter === 'CRITICAL' ? 'bg-[#C35A54] text-white shadow-xs' : 'text-[#736E67]'
                  }`}
                >
                  Critical
                </button>
                <button
                  onClick={() => setDqSeverityFilter('WARNING')}
                  className={`px-2 py-0.5 text-[10px] font-bold rounded-[6px] transition-all cursor-pointer ${
                    dqSeverityFilter === 'WARNING' ? 'bg-[#8D6B11] text-white shadow-xs' : 'text-[#736E67]'
                  }`}
                >
                  Warning
                </button>
              </div>
            </div>
          </div>

          <div className="h-[240px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={dqChartData} margin={{ top: 10, right: 20, left: 10, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2DBD1" vertical={false} />
                <XAxis dataKey="code" stroke="#736E67" fontSize={11} tickLine={false} />
                <YAxis stroke="#736E67" fontSize={11} tickLine={false} axisLine={false} />
                <Tooltip
                  content={({ active, payload }) => {
                    if (active && payload && payload.length) {
                      const d = payload[0].payload;
                      return (
                        <div className="bg-[#FFFDF9] border border-[#E2DBD1] rounded-[12px] p-3 shadow-xl text-xs space-y-1">
                          <p className="font-bold text-[#E57825]">{d.code}: {d.name}</p>
                          <p className="text-[#1F211F] font-semibold">Anomalies Detected: {d.count}</p>
                          <p className="text-[#736E67]">Target: {d.target}</p>
                          <p className="text-[10px] font-bold text-[#8D6B11] uppercase">Severity: {d.severity}</p>
                        </div>
                      );
                    }
                    return null;
                  }}
                />
                <Bar
                  dataKey="count"
                  name="Detected Issues"
                  radius={[6, 6, 0, 0]}
                  maxBarSize={36}
                  onClick={(entry) => {
                    const code = (entry as unknown as { code?: string })?.code;
                    if (code) {
                      setSelectedRuleFilter(code);
                      setSelectedIssueTab('samples');
                    }
                  }}
                >
                  {dqChartData.map((entry, index) => (
                    <Cell
                      key={`dq-cell-${index}`}
                      fill={entry.severity === 'CRITICAL' ? '#C35A54' : '#567E9F'}
                      className="cursor-pointer hover:opacity-80 transition-opacity"
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Tab Selector */}
        <div className="flex items-center gap-2 mb-4 border-b border-[#EEE7DF] pb-2">
          <button
            onClick={() => setSelectedIssueTab('rules')}
            className={`px-3.5 py-1.5 rounded-[10px] text-xs font-bold transition-all cursor-pointer ${
              selectedIssueTab === 'rules'
                ? 'bg-[#20231F] text-white'
                : 'text-[#736E67] hover:text-[#1F211F] hover:bg-[#F0EBE3]'
            }`}
          >
            12 Injected DQ Rule Types ({dqData?.by_code?.length || 11})
          </button>
          <button
            onClick={() => setSelectedIssueTab('samples')}
            className={`px-3.5 py-1.5 rounded-[10px] text-xs font-bold transition-all cursor-pointer ${
              selectedIssueTab === 'samples'
                ? 'bg-[#20231F] text-white'
                : 'text-[#736E67] hover:text-[#1F211F] hover:bg-[#F0EBE3]'
            }`}
          >
            Sample Injected Issues ({dqData?.sample_issues?.length || 50})
          </button>
        </div>

        {selectedIssueTab === 'rules' ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-[#E2DBD1] bg-[#F0EBE3] text-[#736E67] uppercase text-[10px] font-bold tracking-wider">
                  <th className="p-3">Code</th>
                  <th className="p-3">Issue Name</th>
                  <th className="p-3">Severity</th>
                  <th className="p-3">Target Table & Column</th>
                  <th className="p-3 text-right">Injected Count</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEE7DF] text-[#1F211F]">
                {(dqData?.by_code || []).map((rule) => (
                  <tr key={rule.issue_code} className="hover:bg-[#F0EBE3]/50 transition-colors">
                    <td className="p-3 font-mono font-bold text-[#E57825]">{rule.issue_code}</td>
                    <td className="p-3 font-semibold">{rule.issue_name}</td>
                    <td className="p-3">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          rule.severity === 'CRITICAL'
                            ? 'bg-[#F6E3E1] text-[#C35A54]'
                            : rule.severity === 'WARNING'
                            ? 'bg-[#F6EED5] text-[#8D6B11]'
                            : 'bg-[#E6EDF3] text-[#567E9F]'
                        }`}
                      >
                        {rule.severity}
                      </span>
                    </td>
                    <td className="p-3 font-mono text-[11px] text-[#736E67]">
                      {rule.target_table}
                      {rule.target_column ? `.${rule.target_column}` : ''}
                    </td>
                    <td className="p-3 text-right font-mono font-bold text-[#1F211F]">
                      {rule.occurrence_count.toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div>
            {selectedRuleFilter && (
              <div className="mb-3 flex items-center justify-between p-2 rounded-[10px] bg-[#FFF8EF] border border-[#F1D7BB] text-xs">
                <span className="text-[#E57825] font-bold">
                  Filtered by check rule: <code className="font-mono">{selectedRuleFilter}</code>
                </span>
                <button
                  onClick={() => setSelectedRuleFilter(null)}
                  className="text-[#736E67] hover:text-[#1F211F] text-xs font-bold cursor-pointer"
                >
                  ✕ Show All Samples
                </button>
              </div>
            )}
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[#E2DBD1] bg-[#F0EBE3] text-[#736E67] uppercase text-[10px] font-bold tracking-wider">
                    <th className="p-3">Record ID</th>
                    <th className="p-3">Rule</th>
                    <th className="p-3">Description</th>
                    <th className="p-3">Suggested Remediation</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEE7DF] text-[#1F211F]">
                  {(dqData?.sample_issues || [])
                    .filter((s) => !selectedRuleFilter || s.issue_code === selectedRuleFilter)
                    .map((sample) => (
                      <tr key={sample.record_id} className="hover:bg-[#F0EBE3]/50 transition-colors">
                        <td className="p-3 font-mono font-bold text-[#736E67]">{sample.record_id}</td>
                        <td className="p-3 font-bold text-[#E57825]">{sample.issue_code}</td>
                        <td className="p-3 text-[11px]">{sample.description}</td>
                        <td className="p-3 text-[11px] text-[#3F8B66] font-medium">
                          {sample.suggested_remediation}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
