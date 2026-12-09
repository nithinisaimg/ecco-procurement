import React, { useState } from 'react';
import { Upload, X, CheckCircle2, AlertTriangle, FileSpreadsheet, Play } from 'lucide-react';
import {
  mlopsForecastService,
  type UploadedDatasetInspectResponse,
} from '../../services/mlops-forecast-service';
import { useDatasetContext, type DatasetColumnMapping } from '../../context/DatasetContext';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
}

export const DatasetUploadModal: React.FC<Props> = ({ isOpen, onClose, onSuccess }) => {
  const { setUploadedSession } = useDatasetContext();
  const [inspectData, setInspectData] = useState<UploadedDatasetInspectResponse | null>(null);
  const [mapping, setMapping] = useState<DatasetColumnMapping>({
    date_col: '',
    target_col: '',
    entity_col: '',
    supplier_col: '',
    commodity_col: '',
  });
  const [horizonMonths, setHorizonMonths] = useState<number>(6);
  const [isUploading, setIsUploading] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleFileChange = async (file: File | null) => {
    if (!file) return;
    setError(null);
    const lowerName = file.name.toLowerCase();
    if (!lowerName.endsWith('.csv') && !lowerName.endsWith('.xlsx')) {
      setError('Unsupported file format. Please upload a .csv or .xlsx spreadsheet.');
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setError('File exceeds the 15 MB upload limit.');
      return;
    }
    setIsUploading(true);
    try {
      const inspected = await mlopsForecastService.inspectDatasetUpload(file);
      setInspectData(inspected);
      setMapping({
        date_col: inspected.suggested_mapping.date_col || '',
        target_col: inspected.suggested_mapping.target_col || '',
        entity_col: inspected.suggested_mapping.entity_col || '',
        supplier_col: inspected.suggested_mapping.supplier_col || '',
        commodity_col: inspected.suggested_mapping.commodity_col || '',
      });
    } catch (err) {
      const apiErr = err as { status?: number; message?: string };
      if (apiErr?.status === 401 || apiErr?.status === 403) {
        setError('Analyst or Administrator sign-in is required to upload and inspect external datasets.');
      } else {
        setError(apiErr?.message || 'Unable to parse uploaded file.');
      }
    } finally {
      setIsUploading(false);
    }
  };

  const handleAnalyze = async () => {
    if (!inspectData) return;
    if (!mapping.date_col || !mapping.target_col) {
      setError('Please select both a Date column and a numeric Target column.');
      return;
    }
    setError(null);
    setIsAnalyzing(true);
    try {
      const analysis = await mlopsForecastService.analyzeUploadedDataset({
        dataset_id: inspectData.dataset_id,
        date_col: mapping.date_col,
        target_col: mapping.target_col,
        entity_col: mapping.entity_col || null,
        entity_value: '__ALL__',
        supplier_col: mapping.supplier_col || null,
        commodity_col: mapping.commodity_col || null,
        horizon_months: horizonMonths,
      });
      setUploadedSession(inspectData, mapping, analysis);
      onSuccess?.();
      onClose();
    } catch (err) {
      setError((err as { message?: string })?.message || 'Backend dataset analysis failed.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const colNames = inspectData?.columns.map((c) => c.name) || [];

  return (
    <div className="fixed inset-0 z-50 bg-[#202B32]/55 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-2xl bg-white rounded-[16px] border border-[#E5EAED] shadow-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#E5EAED] bg-[#F8FAFB] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 text-[#F47721]" />
            <h3 className="text-sm font-extrabold text-[#17232B] m-0">
              Upload Dataset for Automatic Backend Analysis
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-[#71808A] hover:text-[#17232B] hover:bg-white cursor-pointer"
            aria-label="Close upload dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          <p className="text-[#71808A] m-0">
            Upload any CSV or Excel file. The backend automatically validates dates and duplicates, prepares the series, runs EDA, selects the best forecasting model via validation, and generates insights.
          </p>

          <label className="flex flex-col items-center justify-center gap-2 p-6 border-2 border-dashed border-[#CBD5E1] hover:border-[#F47721] rounded-[14px] bg-[#F8FAFB] cursor-pointer transition-colors">
            <Upload className="w-6 h-6 text-[#F47721]" />
            <span className="font-bold text-[#17232B]">
              {isUploading
                ? 'Inspecting dataset structure...'
                : inspectData
                ? `Loaded: ${inspectData.filename} (${inspectData.row_count.toLocaleString()} rows • ${inspectData.column_count} cols)`
                : 'Choose a CSV or Excel (.xlsx) file'}
            </span>
            <input
              type="file"
              accept=".csv,.xlsx,.xls"
              onChange={(e) => void handleFileChange(e.target.files?.[0] || null)}
              className="hidden"
            />
          </label>

          {error && (
            <div className="p-3 rounded-[10px] bg-[#FEF2F2] border border-[#D13939]/30 text-[#D13939] font-medium">
              {error}
            </div>
          )}

          {inspectData && (
            <div className="space-y-4">
              <div className="p-3 rounded-[12px] bg-[#EBF7F2] border border-[#16A77A]/25 flex items-center gap-2 text-[#17232B]">
                <CheckCircle2 className="w-4 h-4 text-[#16A77A] shrink-0" />
                <span>
                  Columns automatically detected. Review or adjust any mapping below before processing.
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-[#71808A] mb-1">
                    Date / Period Column *
                  </label>
                  <select
                    value={mapping.date_col}
                    onChange={(e) => setMapping({ ...mapping, date_col: e.target.value })}
                    className="w-full border border-[#E5EAED] rounded-lg px-2.5 py-2 bg-white text-[#17232B]"
                  >
                    <option value="">-- Select Date Column --</option>
                    {colNames.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-[#71808A] mb-1">
                    Demand / Price / Value Column *
                  </label>
                  <select
                    value={mapping.target_col}
                    onChange={(e) => setMapping({ ...mapping, target_col: e.target.value })}
                    className="w-full border border-[#E5EAED] rounded-lg px-2.5 py-2 bg-white text-[#17232B]"
                  >
                    <option value="">-- Select Target Metric --</option>
                    {colNames.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-[#71808A] mb-1">
                    SKU / Product Column (Optional)
                  </label>
                  <select
                    value={mapping.entity_col}
                    onChange={(e) => setMapping({ ...mapping, entity_col: e.target.value })}
                    className="w-full border border-[#E5EAED] rounded-lg px-2.5 py-2 bg-white text-[#17232B]"
                  >
                    <option value="">None (Aggregate Whole Dataset)</option>
                    {colNames.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-[#71808A] mb-1">
                    Supplier Column (Optional)
                  </label>
                  <select
                    value={mapping.supplier_col}
                    onChange={(e) => setMapping({ ...mapping, supplier_col: e.target.value })}
                    className="w-full border border-[#E5EAED] rounded-lg px-2.5 py-2 bg-white text-[#17232B]"
                  >
                    <option value="">None</option>
                    {colNames.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-[#71808A] mb-1">
                    Commodity / Category Column (Optional)
                  </label>
                  <select
                    value={mapping.commodity_col}
                    onChange={(e) => setMapping({ ...mapping, commodity_col: e.target.value })}
                    className="w-full border border-[#E5EAED] rounded-lg px-2.5 py-2 bg-white text-[#17232B]"
                  >
                    <option value="">None</option>
                    {colNames.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-[#71808A] mb-1">
                    Forecast Period
                  </label>
                  <select
                    value={horizonMonths}
                    onChange={(e) => setHorizonMonths(Number(e.target.value))}
                    className="w-full border border-[#E5EAED] rounded-lg px-2.5 py-2 bg-white text-[#17232B]"
                  >
                    <option value={3}>Next 3 Months</option>
                    <option value={6}>Next 6 Months</option>
                    <option value={12}>Next 12 Months</option>
                  </select>
                </div>
              </div>

              {inspectData.disabled_notes.length > 0 && (
                <div className="p-3 rounded-[10px] bg-[#FEF3EC] border border-[#F47721]/30 space-y-1 text-[11px] text-[#17232B]">
                  <div className="font-bold flex items-center gap-1.5 text-[#F47721]">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    Adaptive Feature Scope
                  </div>
                  {inspectData.disabled_notes.map((n, idx) => (
                    <div key={idx} className="text-[#71808A]">• {n}</div>
                  ))}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E5EAED]">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3.5 py-2 rounded-lg border border-[#E5EAED] text-[#17232B] font-semibold hover:bg-[#F4F6F7] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isAnalyzing}
                  onClick={() => void handleAnalyze()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#F47721] hover:bg-[#D9610E] text-white font-bold cursor-pointer disabled:opacity-50"
                >
                  <Play className="w-3.5 h-3.5" />
                  {isAnalyzing ? 'Processing in Backend...' : 'Process & Generate Forecast'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
