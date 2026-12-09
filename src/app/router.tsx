import React, { Suspense, lazy } from 'react';
import { createBrowserRouter, Navigate } from 'react-router-dom';
import { MainLayout } from '../components/layout/MainLayout';

const DashboardView = lazy(() =>
  import('../features/dashboard/DashboardView').then((m) => ({ default: m.DashboardView }))
);
const ForecastsView = lazy(() =>
  import('../features/forecasts/ForecastsView').then((m) => ({ default: m.ForecastsView }))
);
const RecommendationsView = lazy(() =>
  import('../features/recommendations/RecommendationsView').then((m) => ({
    default: m.RecommendationsView,
  }))
);
const PurchasesView = lazy(() =>
  import('../features/purchases/PurchasesView').then((m) => ({ default: m.PurchasesView }))
);
const SuppliersView = lazy(() =>
  import('../features/suppliers/SuppliersView').then((m) => ({ default: m.SuppliersView }))
);
const SkusView = lazy(() =>
  import('../features/skus/SkusView').then((m) => ({ default: m.SkusView }))
);
const CommodityIntelligenceView = lazy(() =>
  import('../features/commodity-intel/CommodityIntelligenceView').then((m) => ({
    default: m.CommodityIntelligenceView,
  }))
);
const DiagnosticsView = lazy(() =>
  import('../features/diagnostics/DiagnosticsView').then((m) => ({ default: m.DiagnosticsView }))
);
const SettingsView = lazy(() =>
  import('../features/settings/SettingsView').then((m) => ({ default: m.SettingsView }))
);

const RouteLoadingFallback: React.FC = () => (
  <div className="p-8 text-xs font-semibold text-[#71808A]">Loading workspace module...</div>
);

const withSuspense = (node: React.ReactNode) => (
  <Suspense fallback={<RouteLoadingFallback />}>{node}</Suspense>
);

export const router = createBrowserRouter([
  {
    path: '/',
    element: <MainLayout />,
    children: [
      {
        index: true,
        element: withSuspense(<DashboardView />),
      },
      {
        path: 'forecasts',
        element: withSuspense(<ForecastsView />),
      },
      {
        path: 'insights',
        element: withSuspense(<RecommendationsView />),
      },
      {
        path: 'purchases',
        element: withSuspense(<PurchasesView />),
      },
      {
        path: 'suppliers',
        element: withSuspense(<SuppliersView />),
      },
      {
        path: 'skus',
        element: withSuspense(<SkusView />),
      },
      {
        path: 'commodity-intelligence',
        element: withSuspense(<CommodityIntelligenceView />),
      },
      {
        path: 'diagnostics',
        element: withSuspense(<DiagnosticsView />),
      },
      {
        path: 'settings',
        element: withSuspense(<SettingsView />),
      },
      // Preserve clean redirects from legacy technical or alternate paths
      {
        path: 'recommendations',
        element: <Navigate to="/insights" replace />,
      },
      {
        path: 'commodities',
        element: <Navigate to="/commodity-intelligence" replace />,
      },
      {
        path: 'data-analysis',
        element: <Navigate to="/diagnostics?tab=eda" replace />,
      },
      {
        path: 'mlops',
        element: <Navigate to="/diagnostics?tab=mlops" replace />,
      },
      {
        path: 'evaluation',
        element: <Navigate to="/forecasts" replace />,
      },
      {
        path: 'explainability',
        element: <Navigate to="/forecasts" replace />,
      },
      {
        path: 'fundamentals',
        element: <Navigate to="/forecasts" replace />,
      },
      {
        path: 'rag-assistant',
        element: <Navigate to="/" replace />,
      },
      {
        path: '*',
        element: <Navigate to="/" replace />,
      },
    ],
  },
]);
