import React, { useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { Sidebar } from '../navigation/Sidebar';
import { Header } from '../navigation/Header';

const routeHeaders: Record<string, { title: string; subtitle: string }> = {
  '/': {
    title: 'Global Procurement Overview',
    subtitle: 'Consolidated procurement intelligence across materials, suppliers, plants and supply chain',
  },
  '/forecasts': {
    title: 'Demand & Price Forecasting',
    subtitle: 'Machine learning time-series projections, actual vs predicted trends, and model accuracy',
  },
  '/purchases': {
    title: 'Procurement Transactions & Orders',
    subtitle: 'Authoritative transaction ledger, PO quantities, goods receipts, and spend summaries',
  },
  '/suppliers': {
    title: 'Supplier & Vendor Performance',
    subtitle: 'Global vendor directory, quarterly OTIF ratings, defect rates, and lead time metrics',
  },
  '/skus': {
    title: 'Materials & Bill of Materials (BOM)',
    subtitle: 'Footwear collections, raw material specifications, and supplier coverage matrix',
  },
  '/commodities': {
    title: 'Raw Materials & Commodity Intelligence',
    subtitle: 'Leather hides, synthetic polymers, rubber, and macro commodity market risk indices',
  },
  '/recommendations': {
    title: 'Procurement Action Center & Optimization',
    subtitle: 'Algorithmic purchase timing, gap shortfall rankings, and supply assurance recommendations',
  },
  '/diagnostics': {
    title: 'Data Quality, Pipeline Health & Diagnostics',
    subtitle: 'FastAPI contract verification, ETL pipeline status, and synthetic dataset issue register',
  },
};

export const MainLayout: React.FC = () => {
  const [isCollapsed, setIsCollapsed] = useState<boolean>(false);
  const location = useLocation();

  const currentRoute = routeHeaders[location.pathname] || {
    title: 'ECCO Shoes Procurement Intelligence',
    subtitle: 'Raw Material Forecasting and Strategic Procurement',
  };

  const handleRefresh = () => {
    window.dispatchEvent(new CustomEvent('ecco:refresh-data'));
  };

  return (
    <div className="min-h-screen bg-[#F6F2EB] text-[#1F211F] flex font-sans">
      <Sidebar
        isCollapsed={isCollapsed}
        onToggleCollapse={() => setIsCollapsed(!isCollapsed)}
      />

      <div
        className={`flex-1 flex flex-col min-h-screen transition-all duration-300 ease-in-out ${
          isCollapsed ? 'ml-20' : 'ml-64'
        }`}
      >
        <Header
          title={currentRoute.title}
          subtitle={currentRoute.subtitle}
          onRefresh={handleRefresh}
        />

        <main className="flex-1 p-6 md:p-8 max-w-[1600px] w-full mx-auto min-w-0">
          <Outlet />
        </main>
      </div>
    </div>
  );
};
