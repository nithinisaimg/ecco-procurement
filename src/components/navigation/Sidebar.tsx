import React, { useState, useEffect } from 'react';
import { NavLink } from 'react-router-dom';
import {
  LayoutDashboard,
  Layers,
  Box,
  Truck,
  ShoppingCart,
  TrendingUp,
  Sparkles,
  Activity,
  ChevronLeft,
  Database,
} from 'lucide-react';
import { healthService } from '../../services/health-service';
import { API_BASE_URL } from '../../services/api-client';
import type { HealthStatus } from '../../types/api';

interface SidebarProps {
  isCollapsed: boolean;
  onToggleCollapse: () => void;
}

const isHealthOk = (health: HealthStatus | null): boolean => {
  return health?.status === 'ok' || health?.status === 'healthy';
};

export const Sidebar: React.FC<SidebarProps> = ({
  isCollapsed,
  onToggleCollapse,
}) => {
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [isChecking, setIsChecking] = useState<boolean>(true);

  useEffect(() => {
    let isMounted = true;

    const check = async () => {
      try {
        setIsChecking(true);
        const res = await healthService.checkHealth();
        if (isMounted) {
          setHealth(res);
        }
      } catch {
        if (isMounted) {
          setHealth({
            status: 'offline',
            database: {
              connected: false,
              dialect: 'unknown',
              pool_active: 0,
              pool_idle: 0,
            },
            scheduler: {
              active: false,
              active_workers: 0,
            },
          });
        }
      } finally {
        if (isMounted) {
          setIsChecking(false);
        }
      }
    };

    void check();

    const interval = setInterval(() => {
      void check();
    }, 30000);

    return () => {
      isMounted = false;
      clearInterval(interval);
    };
  }, []);

  const navItems = [
    { name: 'Dashboard', path: '/', icon: LayoutDashboard },
    { name: 'Commodities', path: '/commodities', icon: Layers },
    { name: 'SKUs & BOM', path: '/skus', icon: Box },
    { name: 'Suppliers', path: '/suppliers', icon: Truck },
    { name: 'Purchases', path: '/purchases', icon: ShoppingCart },
    { name: 'Forecasts', path: '/forecasts', icon: TrendingUp },
    { name: 'Recommendations', path: '/recommendations', icon: Sparkles },
    { name: 'API Diagnostics', path: '/diagnostics', icon: Activity },
  ];

  const backendHealthy = isHealthOk(health);

  return (
    <aside
      className={`fixed top-0 left-0 z-40 h-screen transition-all duration-300 ease-in-out bg-white border-r border-[#EAEAEA] flex flex-col justify-between ${
        isCollapsed ? 'w-20' : 'w-64'
      }`}
    >
      <div>
        {/* Top Branding Section */}
        <div
          className={`h-16 flex items-center border-b border-[#EAEAEA] transition-all ${
            isCollapsed ? 'justify-center px-2' : 'justify-between px-5'
          }`}
        >
          {isCollapsed ? (
            <button
              onClick={onToggleCollapse}
              className="w-10 h-10 flex items-center justify-center rounded-lg hover:bg-[#FFF1E7] transition-colors focus:outline-none cursor-pointer"
              title="Expand sidebar"
              aria-label="Expand sidebar"
            >
              <span className="text-[#E87524] font-bold text-lg tracking-wider font-sans">
                E
              </span>
            </button>
          ) : (
            <>
              <div className="flex flex-col min-w-0">
                <span className="font-bold text-lg tracking-wider text-[#E87524] font-sans">
                  ECCO
                </span>
                <span className="text-[11px] text-[#555555] font-medium tracking-tight truncate">
                  Procurement Intelligence
                </span>
              </div>
              <button
                onClick={onToggleCollapse}
                className="p-1.5 rounded-lg text-[#888888] hover:text-[#171717] hover:bg-[#F8F8F8] transition-colors"
                title="Collapse sidebar"
                aria-label="Collapse sidebar"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
            </>
          )}
        </div>

        {/* Navigation Items */}
        <nav className="p-3 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;

            return (
              <div key={item.path} className="relative group flex items-center">
                <NavLink
                  to={item.path}
                  className={({ isActive }) =>
                    `flex items-center rounded-lg text-xs font-medium transition-all w-full ${
                      isCollapsed
                        ? 'justify-center p-3 h-10'
                        : 'gap-3 px-3 py-2.5'
                    } ${
                      isActive
                        ? 'bg-[#FFF1E7] text-[#C95713] font-semibold border-l-2 border-[#E87524]'
                        : 'text-[#555555] hover:text-[#171717] hover:bg-[#F8F8F8]'
                    }`
                  }
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  {!isCollapsed && (
                    <span className="truncate">{item.name}</span>
                  )}
                </NavLink>

                {/* Clean flyout tooltip when the sidebar is collapsed */}
                {isCollapsed && (
                  <div className="pointer-events-none absolute left-full ml-3 px-2.5 py-1 rounded-md bg-[#171717] text-white text-[11px] font-medium shadow-md opacity-0 -translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 transition-all duration-150 whitespace-nowrap z-50">
                    <span>{item.name}</span>
                  </div>
                )}
              </div>
            );
          })}
        </nav>
      </div>

      {/* Backend Status Footer */}
      <div className="p-3 border-t border-[#EAEAEA] bg-white">
        {!isCollapsed ? (
          <div className="p-2.5 rounded-lg bg-[#F8F8F8] border border-[#EAEAEA] text-xs">
            <div className="flex items-center justify-between mb-1">
              <span className="text-[11px] font-semibold text-[#171717] flex items-center gap-1.5">
                <Database className="w-3.5 h-3.5 text-[#E87524]" />
                FastAPI Backend
              </span>

              <span
                className={`w-2 h-2 rounded-full ${
                  isChecking
                    ? 'bg-[#946200] animate-ping'
                    : backendHealthy
                      ? 'bg-[#237A45]'
                      : 'bg-[#B42318]'
                }`}
                title={
                  isChecking
                    ? 'Checking backend'
                    : backendHealthy
                      ? 'Backend connected'
                      : 'Backend offline'
                }
              />
            </div>

            <div className="flex items-center justify-between text-[10px] text-[#555555] font-mono truncate">
              <span>{API_BASE_URL.replace(/^https?:\/\//, '')}</span>

              <span
                className={`font-semibold capitalize ${
                  isChecking
                    ? 'text-[#946200]'
                    : backendHealthy
                      ? 'text-[#237A45]'
                      : 'text-[#B42318]'
                }`}
              >
                {isChecking
                  ? 'checking'
                  : backendHealthy
                    ? 'connected'
                    : 'offline'}
              </span>
            </div>

            {health?.database && (
              <div className="mt-1 flex items-center justify-between text-[10px] text-[#555555]">
                <span>PostgreSQL</span>
                <span
                  className={
                    health.database.connected
                      ? 'text-[#237A45] font-medium'
                      : 'text-[#B42318] font-medium'
                  }
                >
                  {health.database.connected ? 'Connected' : 'Disconnected'}
                </span>
              </div>
            )}
          </div>
        ) : (
          <div className="relative group flex justify-center py-1">
            <span
              className={`w-2.5 h-2.5 rounded-full cursor-pointer transition-transform group-hover:scale-125 ${
                isChecking
                  ? 'bg-[#946200] animate-ping'
                  : backendHealthy
                    ? 'bg-[#237A45]'
                    : 'bg-[#B42318]'
              }`}
            />

            {/* Tooltip for collapsed sidebar */}
            <div className="pointer-events-none absolute left-full ml-2 bottom-0 px-2.5 py-1.5 rounded-md bg-white border border-[#EAEAEA] text-xs text-[#555555] font-mono shadow-sm opacity-0 -translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 transition-all duration-150 whitespace-nowrap z-50">
              FastAPI:{' '}
              {isChecking
                ? 'checking'
                : backendHealthy
                  ? 'connected'
                  : 'offline'}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
