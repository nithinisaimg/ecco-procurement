import React from 'react';
import { TrendingUp, TrendingDown, Minus } from 'lucide-react';

interface MetricCardProps {
  title: string;
  value: string | number | null | undefined;
  subtitle?: string;
  icon?: React.ReactNode;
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
    <div className="relative overflow-hidden rounded-[18px] bg-[#FFFDF9] border border-[#E9E1D7] p-5 shadow-[0_14px_34px_rgba(37,31,25,0.07)] transition-all duration-200 hover:border-[#E57825]/40 flex flex-col justify-between">
      <div>
        <div className="flex items-center justify-between gap-3 mb-1.5">
          <label className="text-[11px] font-medium text-[#736E67] tracking-wide uppercase">
            {title}
          </label>
          {icon && (
            <div className="p-1.5 rounded-[10px] bg-[#F0EBE3] text-[#E57825] shrink-0">
              {icon}
            </div>
          )}
        </div>

        <div className="flex items-baseline gap-2">
          {isLoading ? (
            <div className="h-8 w-24 bg-[#F0EBE3] animate-pulse rounded my-1" />
          ) : isAvailable ? (
            <strong className="text-[25px] md:text-[27px] font-extrabold tracking-tight text-[#1F211F] font-sans block my-1">
              {typeof value === 'number' ? value.toLocaleString() : value}
            </strong>
          ) : (
            <span className="text-sm font-medium text-[#736E67] italic my-1 block">
              Not available
            </span>
          )}

          {badge && (
            <span className="ml-auto text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#F0EBE3] text-[#1F211F] border border-[#E2DBD1]">
              {badge}
            </span>
          )}
        </div>
      </div>

      <div className="mt-2 flex items-center justify-between text-xs text-[#736E67] pt-2 border-t border-[#EEE7DF]">
        {subtitle && <span className="truncate text-[11px]">{subtitle}</span>}

        {trend && (
          <div
            className={`inline-flex items-center gap-1 font-semibold text-[11px] px-2 py-0.5 rounded-full ${
              trend.value === 0
                ? 'text-[#736E67] bg-[#F0EBE3]'
                : (trend.value > 0 && (trend.isPositiveGood ?? true)) ||
                  (trend.value < 0 && !(trend.isPositiveGood ?? true))
                ? 'text-[#3F8B66] bg-[#E7F2EB]'
                : 'text-[#C35A54] bg-[#F6E3E1]'
            }`}
          >
            {trend.value > 0 ? (
              <TrendingUp className="w-3 h-3" />
            ) : trend.value < 0 ? (
              <TrendingDown className="w-3 h-3" />
            ) : (
              <Minus className="w-3 h-3" />
            )}
            <span>
              {trend.value > 0 ? '+' : ''}
              {trend.value}% {trend.label || ''}
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
