import React from 'react';

export type BadgeVariant =
  | 'success'
  | 'warning'
  | 'danger'
  | 'info'
  | 'violet'
  | 'neutral'
  | 'active'
  | 'historical'
  | 'delivered'
  | 'ordered'
  | 'cancelled'
  | 'draft'
  | string;

export interface StatusBadgeProps {
  status: string;
  variant?: BadgeVariant;
  size?: 'sm' | 'md';
  type?: string;
}

const getVariantStyle = (variant: BadgeVariant) => {
  switch (variant) {
    case 'success':
    case 'delivered':
    case 'preferred':
      return {
        wrapper: 'bg-[#EBF7F2] text-[#117A5A] border border-[#CDEEDF]',
        dot: 'bg-[#16A77A]',
      };
    case 'warning':
    case 'under_review':
      return {
        wrapper: 'bg-[#FFF5EE] text-[#B84F0B] border border-[#FCDDC8]',
        dot: 'bg-[#F47721]',
      };
    case 'danger':
    case 'cancelled':
      return {
        wrapper: 'bg-[#FDECEC] text-[#B32828] border border-[#F9C9C9]',
        dot: 'bg-[#D13939]',
      };
    case 'info':
    case 'active':
    case 'ordered':
    case 'approved':
      return {
        wrapper: 'bg-[#EDF4FF] text-[#1D54C4] border border-[#CDE0FC]',
        dot: 'bg-[#2867E8]',
      };
    case 'violet':
      return {
        wrapper: 'bg-[#FEF3EC] text-[#B84F0B] border border-[#FCDDC8]',
        dot: 'bg-[#F47721]',
      };
    case 'historical':
    case 'draft':
    case 'neutral':
    default:
      return {
        wrapper: 'bg-[#F4F6F7] text-[#55646E] border border-[#E2E7EB]',
        dot: 'bg-[#6E7E88]',
      };
  }
};

const mapStatusToVariant = (status: string): BadgeVariant => {
  const s = status.toLowerCase();
  if (
    ['active', 'ordered', 'in_transit', 'running', 'approved'].includes(s)
  ) {
    return 'info';
  }
  if (
    ['delivered', 'synced', 'live', 'healthy', 'low', 'strong', 'good', 'success', 'passed', 'preferred'].includes(s)
  ) {
    return 'success';
  }
  if (
    ['pending', 'watch', 'review', 'warning', 'medium', 'price drift', 'under_review', 'lead'].includes(s)
  ) {
    return 'warning';
  }
  if (
    ['failed', 'danger', 'risk', 'critical', 'error', 'high', 'offline', 'stockout'].includes(s)
  ) {
    return 'danger';
  }
  if (['historical', 'draft', 'untested', 'stable', 'inactive'].includes(s)) {
    return 'neutral';
  }
  return 'neutral';
};

export const StatusBadge: React.FC<StatusBadgeProps> = ({
  status,
  variant,
  size = 'md',
}) => {
  const resolvedVariant = variant || mapStatusToVariant(status);
  const style = getVariantStyle(resolvedVariant);
  const sizeClasses =
    size === 'sm' ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-0.5 text-[11px]';

  return (
    <span
      className={`inline-flex items-center gap-1.5 font-medium rounded-[4px] capitalize whitespace-nowrap ${style.wrapper} ${sizeClasses}`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${style.dot}`} />
      {status.replace(/_/g, ' ')}
    </span>
  );
};
