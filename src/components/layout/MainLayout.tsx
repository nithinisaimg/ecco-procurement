import React, { useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { Sidebar } from '../navigation/Sidebar';
import { Header } from '../navigation/Header';
import { FloatingRagAssistant } from '../assistant/FloatingRagAssistant';

const routeHeaders: Record<string, { title: string; subtitle: string }> = {
  '/': {
    title: 'Overview',
    subtitle: 'Executive procurement summary, spend trends, and key risk signals',
  },
  '/forecasts': {
    title: 'Forecasting',
    subtitle: 'Automatic best-model demand forecasting with optional advanced model evaluation',
  },
  '/insights': {
    title: 'Procurement Insights',
    subtitle: 'Automated stockout alerts, demand shifts, supplier risks, and advisory actions',
  },
  '/purchases': {
    title: 'Purchases',
    subtitle: 'Authoritative purchase order ledger, receipts, and historical demand alignment',
  },
  '/suppliers': {
    title: 'Suppliers',
    subtitle: 'Vendor directory, on-time delivery performance, lead times, and spend allocation',
  },
  '/skus': {
    title: 'Products & SKUs',
    subtitle: 'Material groups, footwear specifications, and SKU gap tracking',
  },
  '/commodity-intelligence': {
    title: 'Commodity Intelligence',
    subtitle: 'Commodity market prices, raw material mappings, and supplier relationships',
  },
  '/diagnostics': {
    title: 'Data & Diagnostics',
    subtitle: 'Data quality audit, EDA readiness, drift monitoring, MLflow registry, and retraining',
  },
  '/settings': {
    title: 'Settings',
    subtitle: 'Display currency, data source status, and platform governance preferences',
  },
};

export const MainLayout: React.FC = () => {
  const [isCollapsed, setIsCollapsed] = useState<boolean>(false);
  const [mobileOpen, setMobileOpen] = useState<boolean>(false);
  const location = useLocation();

  const currentRoute = routeHeaders[location.pathname] || routeHeaders['/'];

  const handleRefresh = () => {
    window.dispatchEvent(new CustomEvent('ecco:refresh-data'));
  };

  return (
    <div className="min-h-screen bg-[#F4F6F7] text-[#17232B] flex font-sans">
      <Sidebar
        isCollapsed={isCollapsed}
        onToggleCollapse={() => setIsCollapsed(!isCollapsed)}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
      />

      <div
        className={`flex-1 flex flex-col min-h-screen min-w-0 overflow-x-hidden transition-[margin] duration-150 ml-0 ${
          isCollapsed ? 'md:ml-16' : 'md:ml-60'
        }`}
      >
        <Header
          title={currentRoute.title}
          subtitle={currentRoute.subtitle}
          onRefresh={handleRefresh}
          onOpenMobileSidebar={() => setMobileOpen(true)}
        />

        <main className="flex-1 px-4 py-5 sm:px-6 lg:px-8 w-full min-w-0 pb-24 max-w-[1520px]">
          <div className="pb-4 mb-5 border-b border-[#E2E7EB] flex flex-col sm:flex-row sm:items-baseline justify-between gap-1">
            <h1 className="text-[20px] sm:text-[22px] font-semibold tracking-[-0.02em] text-[#17232B] m-0">
              {currentRoute.title}
            </h1>
            <p className="text-xs text-[#55646E] m-0">{currentRoute.subtitle}</p>
          </div>
          <Outlet />
        </main>
      </div>

      <FloatingRagAssistant />
    </div>
  );
};
