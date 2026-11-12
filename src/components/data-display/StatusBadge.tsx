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
      return 'bg-[#E7F2EB] text-[#3F8B66] border border-[#D0E5D8]';
    case 'warning':
      return 'bg-[#F6EED5] text-[#8D6B11] border border-[#E9DCB3]';
    case 'danger':
    case 'cancelled':
      return 'bg-[#F6E3E1] text-[#C35A54] border border-[#EDC5C3]';
    case 'info':
    case 'ordered':
      return 'bg-[#E6EDF3] text-[#567E9F] border border-[#CCDCE8]';
    case 'historical':
    case 'draft':
    case 'neutral':
    default:
      return 'bg-[#F0EBE3] text-[#736E67] border border-[#E2DBD1]';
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
    size === 'sm' ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-1 text-[11px]';

  return (
    <span
      className={`inline-flex items-center gap-1 font-semibold rounded-full capitalize tracking-tight whitespace-nowrap ${variantClasses} ${sizeClasses}`}
    >
      <span
        className={`w-1.5 h-1.5 rounded-full ${
          resolvedVariant === 'success' || resolvedVariant === 'active' || resolvedVariant === 'delivered'
            ? 'bg-[#3F8B66]'
            : resolvedVariant === 'warning'
            ? 'bg-[#CFA134]'
            : resolvedVariant === 'danger' || resolvedVariant === 'cancelled'
            ? 'bg-[#C35A54]'
            : resolvedVariant === 'info' || resolvedVariant === 'ordered'
            ? 'bg-[#567E9F]'
            : 'bg-[#736E67]'
        }`}
      />
      {status}
    </span>
  );
};
