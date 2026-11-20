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
    <div className="relative overflow-hidden rounded-xl bg-white border border-[#E5EAED] p-4 sm:p-4.5 shadow-[0_1px_3px_rgba(0,0,0,0.05)] flex flex-col justify-between">
      <div>
        <div className="flex items-center justify-between gap-2 mb-1">
          <label className="text-[10px] md:text-[11px] font-bold text-[#71808A] tracking-wider uppercase truncate">
            {title}
          </label>
          {icon && (
            <div className="p-1.5 rounded-lg bg-[#F4F6F7] text-[#F47721] shrink-0 border border-[#E5EAED]/50">
              {icon}
            </div>
          )}
        </div>

        <div className="flex items-baseline gap-2">
          {isLoading ? (
            <div className="h-8 w-28 bg-[#F4F6F7] animate-pulse rounded my-1" />
          ) : isAvailable ? (
            <strong className="text-2xl md:text-[26px] font-extrabold tracking-tight text-[#17232B] font-sans block my-0.5 truncate">
              {typeof value === 'number' ? value.toLocaleString() : value}
            </strong>
          ) : (
            <span className="text-sm font-medium text-[#71808A] italic my-1 block">
              Not available
            </span>
          )}

          {badge && (
            <span className="ml-auto text-[10px] font-semibold px-2 py-0.5 rounded-md bg-[#F4F6F7] text-[#17232B] border border-[#E5EAED]">
              {badge}
            </span>
          )}
        </div>
      </div>

      <div className="mt-2.5 flex items-center justify-between text-xs text-[#71808A] pt-2.5 border-t border-[#F0F3F5]">
        {subtitle && <span className="truncate text-[11px] text-[#71808A]">{subtitle}</span>}

        {trend && (
          <div
            className={`inline-flex items-center gap-1 font-semibold text-[11px] px-2 py-0.5 rounded-md ${
              trend.value === 0
                ? 'text-[#71808A] bg-[#F4F6F7]'
                : (trend.value > 0 && (trend.isPositiveGood ?? true)) ||
                  (trend.value < 0 && !(trend.isPositiveGood ?? true))
                ? 'text-[#16A77A] bg-[#EBF7F2]'
                : 'text-[#D13939] bg-[#FDEEEE]'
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
