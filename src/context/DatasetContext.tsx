import React, { createContext, useContext, useState } from 'react';
import type {
  UploadedDatasetAnalysisResponse,
  UploadedDatasetInspectResponse,
} from '../services/mlops-forecast-service';

export interface DatasetColumnMapping {
  date_col: string;
  target_col: string;
  entity_col: string;
  supplier_col: string;
  commodity_col: string;
}

interface DatasetContextValue {
  uploadedInspection: UploadedDatasetInspectResponse | null;
  uploadedMapping: DatasetColumnMapping | null;
  uploadedAnalysis: UploadedDatasetAnalysisResponse | null;
  setUploadedSession: (
    inspection: UploadedDatasetInspectResponse,
    mapping: DatasetColumnMapping,
    analysis: UploadedDatasetAnalysisResponse
  ) => void;
  updateUploadedAnalysis: (
    mapping: DatasetColumnMapping,
    analysis: UploadedDatasetAnalysisResponse
  ) => void;
  clearUploadedDataset: () => void;
}

const DatasetContext = createContext<DatasetContextValue | undefined>(undefined);

export const DatasetProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [uploadedInspection, setUploadedInspection] = useState<UploadedDatasetInspectResponse | null>(null);
  const [uploadedMapping, setUploadedMapping] = useState<DatasetColumnMapping | null>(null);
  const [uploadedAnalysis, setUploadedAnalysis] = useState<UploadedDatasetAnalysisResponse | null>(null);

  const setUploadedSession = (
    inspection: UploadedDatasetInspectResponse,
    mapping: DatasetColumnMapping,
    analysis: UploadedDatasetAnalysisResponse
  ) => {
    setUploadedInspection(inspection);
    setUploadedMapping(mapping);
    setUploadedAnalysis(analysis);
  };

  const updateUploadedAnalysis = (
    mapping: DatasetColumnMapping,
    analysis: UploadedDatasetAnalysisResponse
  ) => {
    setUploadedMapping(mapping);
    setUploadedAnalysis(analysis);
  };

  const clearUploadedDataset = () => {
    setUploadedInspection(null);
    setUploadedMapping(null);
    setUploadedAnalysis(null);
  };

  return (
    <DatasetContext.Provider
      value={{
        uploadedInspection,
        uploadedMapping,
        uploadedAnalysis,
        setUploadedSession,
        updateUploadedAnalysis,
        clearUploadedDataset,
      }}
    >
      {children}
    </DatasetContext.Provider>
  );
};

// eslint-disable-next-line react-refresh/only-export-components
export const useDatasetContext = (): DatasetContextValue => {
  const ctx = useContext(DatasetContext);
  if (!ctx) {
    throw new Error('useDatasetContext must be used inside DatasetProvider');
  }
  return ctx;
};
