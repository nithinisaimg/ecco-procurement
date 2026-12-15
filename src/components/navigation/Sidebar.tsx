import React, { useState, useEffect } from 'react';
import { NavLink } from 'react-router-dom';
import {
  LayoutDashboard,
  TrendingUp,
  ChevronRight,
  ChevronsLeftRight,
  Database,
  ShieldCheck,
  Globe,
  Lightbulb,
  ShoppingCart,
  Truck,
  Box,
  X,
} from 'lucide-react';
import { healthService } from '../../services/health-service';
import type { HealthStatus } from '../../types/api';

interface SidebarProps {
  isCollapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
}

const isHealthOk = (health: HealthStatus | null): boolean => {
  return health?.status === 'ok' || health?.status === 'healthy';
};

export const Sidebar: React.FC<SidebarProps> = ({
  isCollapsed,
  onToggleCollapse,
  mobileOpen = false,
  onCloseMobile,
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
      showHeader: false,
      items: [
        { name: 'Overview', path: '/', icon: LayoutDashboard },
        { name: 'Forecasting', path: '/forecasts', icon: TrendingUp },
        { name: 'Procurement Insights', path: '/insights', icon: Lightbulb },
        { name: 'Purchases', path: '/purchases', icon: ShoppingCart },
      ],
    },
    {
      title: 'PROCUREMENT MANAGEMENT',
      showHeader: true,
      items: [
        { name: 'Suppliers', path: '/suppliers', icon: Truck },
        { name: 'Products & SKUs', path: '/skus', icon: Box },
      ],
    },
    {
      title: 'MARKET INTELLIGENCE',
      showHeader: true,
      items: [
        { name: 'Commodity Intelligence', path: '/commodity-intelligence', icon: Globe },
      ],
    },
    {
      title: 'SYSTEM',
      showHeader: true,
      items: [
        { name: 'Data & Diagnostics', path: '/diagnostics', icon: ShieldCheck },
      ],
    },
  ];

  const backendHealthy = isHealthOk(health);

  const wordmarkStyle: React.CSSProperties = {
    background: 'linear-gradient(135deg, #F47721 0%, #FF8A00 45%, #FFCE20 100%)',
    WebkitBackgroundClip: 'text',
    WebkitTextFillColor: 'transparent',
  };

  return (
    <>
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-[#17232B]/50 md:hidden"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}

      <aside
        className={`fixed top-0 left-0 z-50 md:z-40 h-screen bg-[#202B32] text-white flex flex-col justify-between border-r border-[#2C3A42] transition-[width,transform] duration-150 ${
          isCollapsed ? 'md:w-16' : 'md:w-60'
        } w-60 ${mobileOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'}`}
      >
        <div className="flex-1 overflow-y-auto overflow-x-hidden">
          {/* Top Brand Bar */}
          <div
            className={`h-14 flex items-center border-b border-[#2C3A42] ${
              isCollapsed ? 'md:justify-center md:px-2 px-4 justify-between' : 'justify-between px-4'
            }`}
          >
            {isCollapsed ? (
              <>
                <button
                  onClick={onToggleCollapse}
                  className="hidden md:flex p-1.5 rounded-[6px] hover:bg-[#2A3740] cursor-pointer items-center justify-center"
                  title="Expand sidebar"
                  aria-label="Expand sidebar"
                >
                  <span
                    className="font-black text-xs tracking-[0.12em] uppercase font-sans select-none"
                    style={wordmarkStyle}
                  >
                    ECCO
                  </span>
                </button>
                <div className="flex md:hidden items-center justify-between w-full">
                  <span
                    className="font-black text-[22px] tracking-[0.14em] uppercase font-sans select-none"
                    style={wordmarkStyle}
                  >
                    ECCO
                  </span>
                  <button
                    onClick={onCloseMobile}
                    className="p-1.5 rounded-[6px] text-[#9BA9B2] hover:text-white hover:bg-[#2A3740] cursor-pointer"
                    aria-label="Close navigation"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </>
            ) : (
              <>
                <span
                  className="font-black text-[22px] tracking-[0.14em] uppercase font-sans select-none"
                  style={wordmarkStyle}
                >
                  ECCO
                </span>
                <div className="flex items-center gap-1">
                  <button
                    onClick={onToggleCollapse}
                    className="hidden md:inline-flex items-center justify-center w-6 h-6 rounded-[6px] text-[#9BA9B2] hover:text-white hover:bg-[#2A3740] cursor-pointer"
                    title="Collapse sidebar"
                    aria-label="Collapse sidebar"
                  >
                    <ChevronsLeftRight className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={onCloseMobile}
                    className="md:hidden p-1.5 rounded-[6px] text-[#9BA9B2] hover:text-white hover:bg-[#2A3740] cursor-pointer"
                    aria-label="Close navigation"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </>
            )}
          </div>

          {/* Navigation Groups */}
          <nav className="p-2.5 space-y-3" aria-label="Primary Navigation">
            {navGroups.map((group, groupIdx) => (
              <div
                key={group.title}
                className={groupIdx > 0 ? 'pt-3 border-t border-[#2C3A42]' : ''}
              >
                {group.showHeader && !isCollapsed && (
                  <div className="text-[10px] text-[#8C9BA5] uppercase tracking-[0.06em] font-semibold px-2.5 pb-1.5">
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
                          onClick={onCloseMobile}
                          className={({ isActive }) =>
                            `flex items-center rounded-[6px] text-[13px] w-full transition-colors ${
                              isCollapsed
                                ? 'md:justify-center md:p-2 md:h-9 gap-2.5 px-2.5 py-2'
                                : 'gap-2.5 px-2.5 py-2'
                            } ${
                              isActive
                                ? 'bg-[#2A3740] text-white font-semibold border-l-2 border-l-[#F47721]'
                                : 'text-[#B2BEC6] font-medium hover:text-white hover:bg-[#2A3740]/60'
                            }`
                          }
                        >
                          {({ isActive }) => (
                            <>
                              <Icon
                                className={`w-4 h-4 shrink-0 ${
                                  isActive
                                    ? 'text-[#F47721]'
                                    : 'text-[#8C9BA5] group-hover:text-white'
                                }`}
                                strokeWidth={1.75}
                              />
                              <span
                                className={`truncate ${isCollapsed ? 'md:hidden' : ''}`}
                              >
                                {item.name}
                              </span>
                            </>
                          )}
                        </NavLink>

                        {/* Tooltip when collapsed on desktop */}
                        {isCollapsed && (
                          <div className="hidden md:block pointer-events-none absolute left-full ml-2 top-1/2 -translate-y-1/2 px-2.5 py-1 rounded-[6px] bg-[#202B32] border border-[#3A4A54] text-white text-xs font-medium shadow-md opacity-0 group-hover:opacity-100 whitespace-nowrap z-50 transition-opacity">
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

        {/* Quiet Connection Status Footer */}
        <div className="px-3.5 py-3 border-t border-[#2C3A42] bg-[#1B242A]">
          {!isCollapsed ? (
            <div className="flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 min-w-0 text-[#9BA9B2]">
                <Database className="w-3.5 h-3.5 text-[#8C9BA5] shrink-0" />
                <span className="truncate">
                  {isChecking
                    ? 'Checking database...'
                    : backendHealthy
                    ? 'PostgreSQL connected'
                    : 'Database offline'}
                </span>
              </div>
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  isChecking
                    ? 'bg-[#D9822B]'
                    : backendHealthy
                    ? 'bg-[#16A77A]'
                    : 'bg-[#D13939]'
                }`}
                aria-label={backendHealthy ? 'Database connected' : 'Database offline'}
              />
            </div>
          ) : (
            <div className="hidden md:flex flex-col items-center gap-2">
              <span
                className={`w-2 h-2 rounded-full ${
                  isChecking
                    ? 'bg-[#D9822B]'
                    : backendHealthy
                    ? 'bg-[#16A77A]'
                    : 'bg-[#D13939]'
                }`}
                title={backendHealthy ? 'PostgreSQL connected' : 'Database offline'}
              />
              <button
                onClick={onToggleCollapse}
                className="p-1.5 text-[#9BA9B2] hover:text-white rounded-[6px] hover:bg-[#2A3740] cursor-pointer"
                title="Expand sidebar"
                aria-label="Expand sidebar"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      </aside>
    </>
  );
};
