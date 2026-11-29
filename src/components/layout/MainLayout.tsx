import React, { useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { Sidebar } from '../navigation/Sidebar';
import { Header } from '../navigation/Header';

const routeHeaders: Record<string, { title: string; subtitle: string; category?: string }> = {
  '/': {
    title: 'Executive Procurement Overview',
    subtitle: 'Enterprise multi-tier raw material forecasting, spend trajectory, and supplier demand alignment',
    category: 'Workspace Navigation',
  },
  '/forecasts': {
    title: 'Price Forecasts',
    subtitle: 'Machine learning time-series projections, actual vs predicted trends, and model accuracy benchmarks',
    category: 'Workspace Navigation',
  },
  '/suppliers': {
    title: 'Vendor Intelligence',
    subtitle: 'Global vendor directory, quarterly OTIF ratings, defect rates, and lead time metrics',
    category: 'Workspace Navigation',
  },
  '/skus': {
    title: 'Material Groups',
    subtitle: 'Footwear collections, raw material specifications, and supplier coverage matrix',
    category: 'Analytics & Governance',
  },
  '/commodities': {
    title: 'Commodity Exposure',
    subtitle: 'Leather hides, synthetic polymers, rubber, and macro commodity market risk indices',
    category: 'Analytics & Governance',
  },
  '/commodity-intelligence': {
    title: 'Commodity Intelligence',
    subtitle: 'Raw material commodity mappings, LangGraph external market agent & hybrid RAG assistant',
    category: 'Analytics & Governance',
  },
  '/diagnostics': {
    title: 'Data Quality Audit',
    subtitle: 'FastAPI contract verification, ETL pipeline status, and synthetic dataset issue register',
    category: 'Analytics & Governance',
  },
  '/recommendations': {
    title: 'Model Backtesting',
    subtitle: 'Algorithmic purchase timing, gap shortfall rankings, and supply assurance recommendations',
    category: 'Analytics & Governance',
  },
  '/purchases': {
    title: 'Purchases Ledger',
    subtitle: 'Authoritative transaction ledger, PO quantities, goods receipts, and spend summaries',
    category: 'Analytics & Governance',
  },
};

export const MainLayout: React.FC = () => {
  const [isCollapsed, setIsCollapsed] = useState<boolean>(false);
  const location = useLocation();

  const currentRoute = routeHeaders[location.pathname] || {
    title: 'Executive Procurement Overview',
    subtitle: 'Raw Material Forecasting and Strategic Procurement',
    category: 'Workspace',
  };

  const handleRefresh = () => {
    window.dispatchEvent(new CustomEvent('ecco:refresh-data'));
  };

  return (
    <div className="min-h-screen bg-[#F4F6F7] text-[#17232B] flex font-sans">
      <Sidebar
        isCollapsed={isCollapsed}
        onToggleCollapse={() => setIsCollapsed(!isCollapsed)}
      />

      <div
        className={`flex-1 flex flex-col min-h-screen min-w-0 overflow-x-hidden ${
          isCollapsed ? 'ml-16' : 'ml-60'
        }`}
      >
        <Header
          title={currentRoute.title}
          subtitle={currentRoute.subtitle}
          onRefresh={handleRefresh}
        />

        <main className="flex-1 p-3.5 md:p-5 w-full min-w-0">
          <Outlet />
        </main>
      </div>
    </div>
  );
};
