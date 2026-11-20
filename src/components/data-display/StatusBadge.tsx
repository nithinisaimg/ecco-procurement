import React from 'react';

export type BadgeVariant =
  | 'success'
  | 'warning'
  | 'danger'
  | 'info'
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
    case 'active':
    case 'delivered':
      return 'bg-[#EBF7F2] text-[#16A77A] border border-[#CDEEDF]';
    case 'warning':
      return 'bg-[#FFF5EE] text-[#D86211] border border-[#FAD3B8]';
    case 'danger':
    case 'cancelled':
      return 'bg-[#FDEEEE] text-[#D13939] border border-[#F9C9C9]';
    case 'info':
    case 'ordered':
      return 'bg-[#EDF4FF] text-[#2867E8] border border-[#CDE0FC]';
    case 'historical':
    case 'draft':
    case 'neutral':
    default:
      return 'bg-[#F4F6F7] text-[#71808A] border border-[#E5EAED]';
  }
};

const mapStatusToVariant = (status: string): BadgeVariant => {
  const s = status.toLowerCase();
  if (['active', 'delivered', 'synced', 'live', 'healthy', 'low', 'strong', 'good', 'success', 'passed'].includes(s)) return 'success';
  if (['pending', 'watch', 'review', 'warning', 'medium', 'price drift'].includes(s)) return 'warning';
  if (['failed', 'danger', 'risk', 'critical', 'error', 'high', 'offline', 'stockout'].includes(s)) return 'danger';
  if (['ordered', 'in_transit', 'info', 'running'].includes(s)) return 'info';
  if (['historical', 'draft', 'untested', 'stable'].includes(s)) return 'neutral';
  return 'neutral';
};

export const StatusBadge: React.FC<StatusBadgeProps> = ({
  status,
  variant,
  size = 'md',
}) => {
  const resolvedVariant = variant || mapStatusToVariant(status);
  const variantClasses = getVariantStyle(resolvedVariant);
  const sizeClasses =
    size === 'sm' ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-0.5 text-[11px]';

  return (
    <span
      className={`inline-flex items-center gap-1.5 font-semibold rounded-full capitalize tracking-tight whitespace-nowrap ${variantClasses} ${sizeClasses}`}
    >
      <span
        className={`w-1.5 h-1.5 rounded-full ${
          resolvedVariant === 'success' || resolvedVariant === 'active' || resolvedVariant === 'delivered'
            ? 'bg-[#16A77A]'
            : resolvedVariant === 'warning'
            ? 'bg-[#F47721]'
            : resolvedVariant === 'danger' || resolvedVariant === 'cancelled'
            ? 'bg-[#D13939]'
            : resolvedVariant === 'info' || resolvedVariant === 'ordered'
            ? 'bg-[#2867E8]'
            : 'bg-[#8C9BA5]'
        }`}
      />
      {status}
    </span>
  );
};
