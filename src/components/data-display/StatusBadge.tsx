import React from 'react';

type BadgeType =
  | 'risk'
  | 'po'
  | 'supplier'
  | 'priority'
  | 'recommendation';

interface StatusBadgeProps {
  status: string;
  type?: BadgeType;
  size?: 'sm' | 'md';
}

export const StatusBadge: React.FC<StatusBadgeProps> = ({
  status,
  size = 'sm',
}) => {
  const norm = (status || '').toLowerCase().replace(/_/g, ' ');

  let colorClasses = 'bg-[#F8F8F8] text-[#555555] border-[#EAEAEA]';

  // Critical / High / Danger / Error
  if (['critical', 'cancelled', 'inactive', 'rejected', 'high', 'failed', 'offline'].includes(norm)) {
    colorClasses = 'bg-[#FDECEC] text-[#B42318] border-[#F5C2C0]';
  }
  // Warning / Medium / In Transit / Under Review / Pending
  else if (['medium', 'in transit', 'under review', 'pending', 'pending approval', 'warning'].includes(norm)) {
    colorClasses = 'bg-[#FFF6D9] text-[#946200] border-[#F0D98C]';
  }
  // Success / Preferred / Delivered / Approved / Low / Healthy / Completed
  else if (['preferred', 'approved', 'delivered', 'low', 'applied', 'healthy', 'completed', 'active', 'ok'].includes(norm)) {
    colorClasses = 'bg-[#EAF6EE] text-[#237A45] border-[#B9E2C5]';
  }
  // Info / Ordered / Draft / Tier
  else if (['ordered', 'draft', 'tier 1', 'tier 2', 'tier 3', 'info'].includes(norm)) {
    colorClasses = 'bg-[#FFF1E7] text-[#A94F16] border-[#F2C6A6]';
  }

  const sizeClasses = size === 'sm' ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-1 text-xs';

  return (
    <span
      className={`inline-flex items-center font-medium rounded-full border capitalize whitespace-nowrap ${sizeClasses} ${colorClasses}`}
    >
      <span className="w-1.5 h-1.5 rounded-full mr-1.5 bg-current opacity-80" />
      {norm}
    </span>
  );
};
