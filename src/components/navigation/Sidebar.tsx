import React, { useState, useEffect } from 'react';
import { NavLink } from 'react-router-dom';
import {
  LayoutDashboard,
  TrendingUp,
  ChevronLeft,
  ChevronRight,
  Database,
  ShieldCheck,
  Globe,
  Lightbulb,
  ShoppingCart,
  Truck,
  Box,
  Settings,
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
      title: 'WORKSPACE',
      items: [
        { name: 'Overview', path: '/', icon: LayoutDashboard },
        { name: 'Forecasting', path: '/forecasts', icon: TrendingUp },
        { name: 'Procurement Insights', path: '/insights', icon: Lightbulb },
        { name: 'Purchases', path: '/purchases', icon: ShoppingCart },
      ],
    },
    {
      title: 'PROCUREMENT MANAGEMENT',
      items: [
        { name: 'Suppliers', path: '/suppliers', icon: Truck },
        { name: 'Products & SKUs', path: '/skus', icon: Box },
      ],
    },
    {
      title: 'MARKET INTELLIGENCE',
      items: [
        { name: 'Commodity Intelligence', path: '/commodity-intelligence', icon: Globe },
      ],
    },
    {
      title: 'SYSTEM',
      items: [
        { name: 'Data & Diagnostics', path: '/diagnostics', icon: ShieldCheck },
        { name: 'Settings', path: '/settings', icon: Settings },
      ],
    },
  ];

  const backendHealthy = isHealthOk(health);

  return (
    <aside
      className={`fixed top-0 left-0 z-40 h-screen bg-[#202B32] text-white flex flex-col justify-between border-r border-[#2C3A42] transition-[width] duration-200 ${
        isCollapsed ? 'w-16' : 'w-60'
      }`}
    >
      <div className="flex-1 overflow-y-auto overflow-x-hidden">
        {/* Top Brand Section */}
        <div
          className={`h-14 flex items-center border-b border-[#2C3A42] ${
            isCollapsed ? 'justify-center px-2' : 'justify-between px-4'
          }`}
        >
          {isCollapsed ? (
            <button
              onClick={onToggleCollapse}
              className="px-2 py-1.5 rounded hover:bg-[#2A3740] cursor-pointer flex items-center justify-center"
              title="Expand sidebar"
              aria-label="Expand sidebar"
            >
              <span
                className="font-black text-sm tracking-wider uppercase font-sans select-none"
                style={{
                  background: 'linear-gradient(135deg, #F47721 0%, #FF8A00 45%, #FFCE20 100%)',
                  WebkitBackgroundClip: 'text',
                  WebkitTextFillColor: 'transparent',
                }}
              >
                ECCO
              </span>
            </button>
          ) : (
            <>
              <div className="flex items-center min-w-0">
                <span
                  className="font-black text-2xl tracking-[0.16em] uppercase font-sans select-none"
                  style={{
                    background: 'linear-gradient(135deg, #F47721 0%, #FF8A00 45%, #FFCE20 100%)',
                    WebkitBackgroundClip: 'text',
                    WebkitTextFillColor: 'transparent',
                  }}
                >
                  ECCO
                </span>
              </div>
              <button
                onClick={onToggleCollapse}
                className="p-1 rounded-md text-[#71808A] hover:text-white hover:bg-[#2A3740] cursor-pointer"
                title="Collapse sidebar"
                aria-label="Collapse sidebar"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
            </>
          )}
        </div>

        {/* Navigation Groups */}
        <nav className="p-2 space-y-4">
          {navGroups.map((group) => (
            <div key={group.title}>
              {!isCollapsed && (
                <div className="text-[10px] text-[#71808A] uppercase tracking-[0.12em] font-semibold px-2.5 py-1 mb-1">
                  {group.title}
                </div>
              )}
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <div key={item.path} className="relative group">
                      <NavLink
                        to={item.path}
                        end={item.path === '/'}
                        className={({ isActive }) =>
                          `flex items-center rounded-md text-xs w-full ${
                            isCollapsed
                              ? 'justify-center p-2.5 h-10'
                              : 'gap-2.5 px-3 py-2'
                          } ${
                            isActive
                              ? 'bg-[#2A3740] text-white font-bold border-l-4 border-[#F47721] shadow-xs'
                              : 'text-[#9BA9B2] hover:text-white hover:bg-[#2A3740]/60'
                          }`
                        }
                      >
                        {({ isActive }) => (
                          <>
                            <Icon
                              className={`w-4 h-4 shrink-0 ${
                                isActive ? 'text-[#F47721]' : 'text-[#71808A] group-hover:text-white'
                              }`}
                            />
                            {!isCollapsed && (
                              <span className="truncate">{item.name}</span>
                            )}
                          </>
                        )}
                      </NavLink>

                      {/* Tooltip when collapsed */}
                      {isCollapsed && (
                        <div className="pointer-events-none absolute left-full ml-2 px-2.5 py-1 rounded bg-[#2A3740] text-white text-xs font-medium shadow-lg opacity-0 -translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 whitespace-nowrap z-50 border border-[#3A4A54]">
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

      {/* Bottom User / Status Footer */}
      <div className="p-2.5 border-t border-[#2C3A42] bg-[#1B242A]">
        {!isCollapsed ? (
          <div className="space-y-1.5">
            <div className="p-2 rounded bg-[#243038] border border-[#2E3C45] text-xs">
              <div className="flex items-center justify-between mb-0.5">
                <span className="text-[10px] font-semibold text-[#D3DDE3] flex items-center gap-1">
                  <Database className="w-3 h-3 text-[#F47721]" />
                  PostgreSQL Persistence
                </span>
                <span
                  className={`w-2 h-2 rounded-full ${
                    isChecking
                      ? 'bg-[#D9822B]'
                      : backendHealthy
                      ? 'bg-[#16A77A]'
                      : 'bg-[#D13939]'
                  }`}
                  title={backendHealthy ? 'Database connected' : 'Database offline'}
                />
              </div>
              <div className="text-[9px] text-[#8C9BA5] flex items-center justify-between">
                <span>{backendHealthy ? 'Authoritative Active' : 'Offline / Standby'}</span>
                <span className="text-[#16A77A] font-semibold flex items-center gap-0.5">
                  <ShieldCheck className="w-2.5 h-2.5" />
                  Verified
                </span>
              </div>
            </div>

            <div className="px-1.5 py-0.5 flex items-center justify-between text-[10px] text-[#71808A]">
              <span className="truncate font-medium">ECCO Enterprise v2.4</span>
              <span className="text-[9px] bg-[#2A3740] px-1 py-0.5 rounded text-[#9BA9B2]">PROD</span>
            </div>
          </div>
        ) : (
          <div className="flex justify-center">
            <button
              onClick={onToggleCollapse}
              className="p-1.5 text-[#71808A] hover:text-white rounded hover:bg-[#2A3740]"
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
