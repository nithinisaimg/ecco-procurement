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
  ChevronRight,
  Database,
  ShieldCheck,
} from 'lucide-react';
import { healthService } from '../../services/health-service';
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
        if (isMounted) setHealth(res);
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
        if (isMounted) setIsChecking(false);
      }
    };

    void check();
    const interval = setInterval(() => void check(), 30000);

    return () => {
      isMounted = false;
      clearInterval(interval);
    };
  }, []);

  const navGroups = [
    {
      title: 'Procurement',
      items: [
        { name: 'Global Overview', path: '/', icon: LayoutDashboard },
        { name: 'Forecasting', path: '/forecasts', icon: TrendingUp },
        { name: 'Purchases', path: '/purchases', icon: ShoppingCart },
        { name: 'Suppliers', path: '/suppliers', icon: Truck },
        { name: 'SKUs & BOM', path: '/skus', icon: Box },
        { name: 'Commodities', path: '/commodities', icon: Layers },
        { name: 'Recommendations', path: '/recommendations', icon: Sparkles },
      ],
    },
    {
      title: 'Trust & Operations',
      items: [
        { name: 'Data Quality & Diagnostics', path: '/diagnostics', icon: Activity },
      ],
    },
  ];

  const backendHealthy = isHealthOk(health);

  return (
    <aside
      className={`fixed top-0 left-0 z-40 h-screen transition-all duration-300 ease-in-out bg-[#20231F] text-white flex flex-col justify-between border-r border-[#2C302B] ${
        isCollapsed ? 'w-20' : 'w-64'
      }`}
    >
      <div className="flex-1 overflow-y-auto overflow-x-hidden">
        {/* Top Brand Section */}
        <div
          className={`h-20 flex items-center border-b border-[#2C302B] transition-all ${
            isCollapsed ? 'justify-center px-2' : 'justify-between px-5'
          }`}
        >
          {isCollapsed ? (
            <button
              onClick={onToggleCollapse}
              className="w-11 h-11 rounded-[13px] bg-[#E57825] flex items-center justify-center font-black text-white text-lg tracking-wider hover:opacity-90 transition-opacity cursor-pointer"
              title="Expand sidebar"
              aria-label="Expand sidebar"
            >
              E
            </button>
          ) : (
            <>
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-[13px] bg-[#E57825] flex items-center justify-center font-black text-white text-base tracking-wider shrink-0 shadow-sm">
                  E
                </div>
                <div className="flex flex-col min-w-0">
                  <span className="font-bold text-[15px] tracking-wide text-white font-sans leading-tight">
                    ECCO
                  </span>
                  <span className="text-[11px] text-[#AAA69F] font-normal truncate">
                    Procurement Intelligence
                  </span>
                </div>
              </div>
              <button
                onClick={onToggleCollapse}
                className="p-1.5 rounded-lg text-[#777B74] hover:text-white hover:bg-[#343833] transition-colors cursor-pointer"
                title="Collapse sidebar"
                aria-label="Collapse sidebar"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
            </>
          )}
        </div>

        {/* Navigation Groups */}
        <nav className="p-3 space-y-4">
          {navGroups.map((group) => (
            <div key={group.title}>
              {!isCollapsed && (
                <div className="text-[10px] text-[#777B74] uppercase tracking-[0.14em] font-semibold px-3 py-1.5">
                  {group.title}
                </div>
              )}
              <div className="space-y-1">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <div key={item.path} className="relative group">
                      <NavLink
                        to={item.path}
                        className={({ isActive }) =>
                          `flex items-center rounded-[12px] text-xs transition-all w-full ${
                            isCollapsed
                              ? 'justify-center p-3 h-11'
                              : 'gap-3 px-3.5 py-2.5'
                          } ${
                            isActive
                              ? 'bg-[#343833] text-white font-bold shadow-sm'
                              : 'text-[#D9D6D0] hover:text-white hover:bg-[#343833]/60'
                          }`
                        }
                      >
                        <Icon className="w-4 h-4 shrink-0 text-[#F0A36A]" />
                        {!isCollapsed && (
                          <span className="truncate">{item.name}</span>
                        )}
                      </NavLink>

                      {/* Tooltip when collapsed */}
                      {isCollapsed && (
                        <div className="pointer-events-none absolute left-full ml-3 px-3 py-1.5 rounded-[8px] bg-[#343833] text-white text-xs font-medium shadow-xl opacity-0 -translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 transition-all duration-150 whitespace-nowrap z-50 border border-[#444843]">
                          <span>{item.name}</span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>
      </div>

      {/* Bottom Status Footer */}
      <div className="p-3 border-t border-[#2C302B] bg-[#1B1E1A]">
        {!isCollapsed ? (
          <div className="p-2.5 rounded-[12px] bg-[#242823] border border-[#2E332D] text-xs">
            <div className="flex items-center justify-between mb-1">
              <span className="text-[11px] font-semibold text-[#D9D6D0] flex items-center gap-1.5">
                <Database className="w-3.5 h-3.5 text-[#F0A36A]" />
                FastAPI Backend
              </span>
              <span
                className={`w-2 h-2 rounded-full ${
                  isChecking
                    ? 'bg-[#CFA134] animate-ping'
                    : backendHealthy
                    ? 'bg-[#3F8B66]'
                    : 'bg-[#C35A54]'
                }`}
                title={backendHealthy ? 'Backend connected' : 'Backend offline'}
              />
            </div>
            <div className="text-[10px] text-[#AAA69F] flex items-center justify-between">
              <span>{backendHealthy ? 'PostgreSQL Active' : 'Offline / Standby'}</span>
              <span className="text-[#3F8B66] font-semibold flex items-center gap-0.5">
                <ShieldCheck className="w-3 h-3" />
                Verified
              </span>
            </div>
          </div>
        ) : (
          <div className="flex justify-center">
            <button
              onClick={onToggleCollapse}
              className="p-2 text-[#777B74] hover:text-white rounded-lg hover:bg-[#343833] transition-colors"
              title="Expand sidebar"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>
    </aside>
  );
};
