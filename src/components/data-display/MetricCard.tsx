import React from 'react';
import { TrendingUp, TrendingDown, Minus, ChevronRight } from 'lucide-react';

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
  onClick?: () => void;
}

export const MetricCard: React.FC<MetricCardProps> = ({
  title,
  value,
  subtitle,
  icon,
  trend,
  badge,
  isLoading = false,
  onClick,
}) => {
  const isAvailable = value !== null && value !== undefined;

  return (
    <div
      onClick={onClick}
      className={`rounded-[12px] bg-white border border-[#E5EAED] p-4 shadow-[0_1px_2px_rgba(23,35,43,0.03)] flex flex-col justify-between transition-colors ${
        onClick ? 'cursor-pointer hover:border-[#F47721]/50 hover:bg-[#F8FAFB]' : ''
      }`}
    >
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="w-7 h-7 rounded-[8px] bg-[#F4F6F7] border border-[#E5EAED] flex items-center justify-center text-[#17232B] shrink-0">
            {icon}
          </div>
          {badge ? (
            <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-[#FEF3EC] text-[#D86211] border border-[#FCDDC8] truncate max-w-[140px]">
              {badge}
            </span>
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-[#8C9BA5] shrink-0" />
          )}
        </div>

        <div>
          <label className="text-xs font-medium text-[#71808A] block truncate">
            {title}
          </label>

          <div className="flex items-baseline gap-2 mt-1">
            {isLoading ? (
              <div className="h-7 w-28 bg-[#F4F6F7] animate-pulse rounded-[6px] my-0.5" />
            ) : isAvailable ? (
              <strong className="text-[22px] md:text-[24px] leading-tight font-semibold tracking-[-0.02em] text-[#17232B] tabular-nums block truncate">
                {typeof value === 'number' ? value.toLocaleString() : value}
              </strong>
            ) : (
              <span className="text-xs font-medium text-[#71808A] italic block">
                Not available
              </span>
            )}

            {trend && (
              <span
                className={`inline-flex items-center gap-1 font-medium text-[11px] px-1.5 py-0.5 rounded-full shrink-0 ${
                  trend.value === 0
                    ? 'text-[#71808A] bg-[#F4F6F7]'
                    : (trend.value > 0 && (trend.isPositiveGood ?? true)) ||
                      (trend.value < 0 && !(trend.isPositiveGood ?? true))
                    ? 'text-[#16A77A] bg-[#EBF7F2]'
                    : 'text-[#D13939] bg-[#FDECEC]'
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
                  {trend.value}%{trend.label ? ` ${trend.label}` : ''}
                </span>
              </span>
            )}
          </div>
        </div>
      </div>

      {subtitle && (
        <div className="mt-3 pt-2.5 border-t border-[#E5EAED] text-[11px] text-[#71808A] truncate">
          {subtitle}
        </div>
      )}
    </div>
  );
};
