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

  const content = (
    <>
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            {icon && <span className="shrink-0 text-[#55646E]">{icon}</span>}
            <span className="text-xs font-medium text-[#55646E] truncate">
              {title}
            </span>
          </div>
          {badge ? (
            <span className="text-[11px] font-medium px-1.5 py-0.5 rounded-[4px] bg-[#F4F6F7] text-[#55646E] border border-[#E2E7EB] truncate max-w-[140px]">
              {badge}
            </span>
          ) : onClick ? (
            <ChevronRight className="w-3.5 h-3.5 text-[#6E7E88] shrink-0" />
          ) : null}
        </div>

        <div className="flex items-baseline gap-2">
          {isLoading ? (
            <div className="h-7 w-28 bg-[#EDF1F3] rounded-[4px] my-0.5" />
          ) : isAvailable ? (
            <strong className="text-[22px] md:text-[24px] leading-tight font-semibold tracking-[-0.02em] text-[#17232B] tabular-nums block truncate">
              {typeof value === 'number' ? value.toLocaleString() : value}
            </strong>
          ) : (
            <span className="text-xs font-medium text-[#55646E] italic block">
              Unavailable
            </span>
          )}

          {trend && (
            <span
              className={`inline-flex items-center gap-1 font-medium text-[11px] px-1.5 py-0.5 rounded-[4px] shrink-0 ${
                trend.value === 0
                  ? 'text-[#55646E] bg-[#F4F6F7]'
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

      {subtitle && (
        <div className="mt-2.5 pt-2 border-t border-[#E2E7EB] text-[11px] text-[#55646E] truncate">
          {subtitle}
        </div>
      )}
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="w-full text-left rounded-[8px] bg-white border border-[#E2E7EB] p-4 shadow-[0_1px_2px_rgba(23,35,43,0.04)] flex flex-col justify-between transition-colors cursor-pointer hover:border-[#CBD4DA] hover:bg-[#F8FAFB]"
      >
        {content}
      </button>
    );
  }

  return (
    <div className="rounded-[8px] bg-white border border-[#E2E7EB] p-4 shadow-[0_1px_2px_rgba(23,35,43,0.04)] flex flex-col justify-between">
      {content}
    </div>
  );
};
