import React from 'react';
import { TrendingUp, TrendingDown, Minus } from 'lucide-react';

interface MetricCardProps {
  title: string;
  value: string | number | null | undefined;
  subtitle?: string;
  icon: React.ReactNode;
  trend?: {
    value: number;
    label?: string;
    isPositiveGood?: boolean;
  };
  badge?: string;
  isLoading?: boolean;
}

export const MetricCard: React.FC<MetricCardProps> = ({
  title,
  value,
  subtitle,
  icon,
  trend,
  badge,
  isLoading = false,
}) => {
  const isAvailable = value !== null && value !== undefined;

  return (
    <div className="relative overflow-hidden rounded-lg bg-white border border-[#EAEAEA] p-5 transition-all duration-200 hover:border-[#F2B184]">
      <div className="flex items-center justify-between gap-3 mb-2.5">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-[#888888]">
          {title}
        </span>
        <div className="p-1.5 rounded-md bg-[#FFF1E7] text-[#E87524]">
          {icon}
        </div>
      </div>

      <div className="flex items-baseline gap-2">
        {isLoading ? (
          <div className="h-8 w-24 bg-[#F8F8F8] animate-pulse rounded my-1" />
        ) : isAvailable ? (
          <span className="text-2xl font-bold tracking-tight text-[#171717] font-sans">
            {typeof value === 'number' ? value.toLocaleString() : value}
          </span>
        ) : (
          <span className="text-sm font-medium text-[#888888] italic">Not available</span>
        )}

        {badge && (
          <span className="ml-auto text-[10px] font-medium px-2 py-0.5 rounded bg-[#F8F8F8] text-[#555555] border border-[#EAEAEA]">
            {badge}
          </span>
        )}
      </div>

      <div className="mt-3 flex items-center justify-between text-xs text-[#888888] pt-2.5 border-t border-[#EAEAEA]">
        {subtitle && <span className="truncate">{subtitle}</span>}

        {trend && isAvailable && (
          <div
            className={`flex items-center gap-1 font-medium shrink-0 ml-2 ${
              trend.value > 0
                ? trend.isPositiveGood !== false
                  ? 'text-[#237A45]'
                  : 'text-[#B42318]'
                : trend.value < 0
                ? trend.isPositiveGood !== false
                  ? 'text-[#B42318]'
                  : 'text-[#237A45]'
                : 'text-[#555555]'
            }`}
          >
            {trend.value > 0 ? (
              <TrendingUp className="w-3.5 h-3.5" />
            ) : trend.value < 0 ? (
              <TrendingDown className="w-3.5 h-3.5" />
            ) : (
              <Minus className="w-3.5 h-3.5" />
            )}
            <span>
              {trend.value > 0 ? `+${trend.value}%` : `${trend.value}%`} {trend.label || ''}
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
