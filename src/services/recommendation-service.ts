
import { apiClient } from './api-client';
import { procurementService } from './procurement-service';

export interface ProcurementInsightsResponse {
  increasing_demand: Array<{
    material_id: string;
    description: string;
    material_group: string;
    recent_6m_avg: number;
    prior_6m_avg: number;
    change_pct: number;
    annual_spend_eur: number;
    evidence: string;
  }>;
  declining_demand: Array<{
    material_id: string;
    description: string;
    material_group: string;
    recent_6m_avg: number;
    prior_6m_avg: number;
    change_pct: number;
    annual_spend_eur: number;
    evidence: string;
  }>;
  stockout_risks: Array<{
    material_id: string;
    description: string;
    material_group: string;
    po_qty_12m: number;
    gr_qty_12m: number;
    shortfall_pct: number;
    annual_spend_eur: number;
    risk_level: string;
    evidence: string;
  }>;
  unusual_spikes: Array<{
    material_id: string;
    description: string;
    material_group: string;
    recent_peak: number;
    historical_mean: number;
    z_score: number;
    evidence: string;
  }>;
  commodity_fluctuations: Array<{
    commodity_key: string;
    commodity_name: string;
    category: string;
    source_type: string;
    latest_value: number;
    yoy_change_pct: number;
    alert_level: string;
  }>;
  supplier_concerns: Array<{
    vendor_id: string;
    vendor_name: string;
    country: string;
    tier: string;
    avg_otif_pct: number;
    avg_defect_pct: number;
    avg_lead_days: number;
    severity: string;
    recommendation: string;
  }>;
  insufficient_data_skus: Array<{
    material_id: string;
    description: string;
    material_group: string;
    active_months: number;
    status: string;
    reason: string;
  }>;
  confirmation_policy: string;
}

export interface HistoricalRecommendation {
  id: string;
  priority: string;
  title: string;
  description: string;
  recommendation_type: string;
  target_name: string;
  target_type: string;
  expected_cost_impact: null;
  status: 'historical_review';
  year: string;
  gap_percentage: number;
  gap_direction: string;
  demand_quantity: number;
  purchased_quantity: number;
  quantity_difference: number;
}

export const recommendationService = {
  getRecommendations: async (
    params?: {
      priority?: string;
      status?: string;
      page?: number;
      limit?: number;
    },
    signal?: AbortSignal
  ): Promise<HistoricalRecommendation[]> => {
    const gapRes = await procurementService.getGapRisk(signal);

    let items: HistoricalRecommendation[] = gapRes.gap_risk.map(
      (row, index) => {
        const gap = Number(row.gap_percentage) || 0;

        // Normalize backend values such as "High Review Priority"
        // into the lowercase values used by the frontend filters.
        const rawPriority = (row.review_priority || '').toLowerCase();

        const priority = rawPriority.includes('critical')
          ? 'critical'
          : rawPriority.includes('high')
            ? 'high'
            : rawPriority.includes('medium')
              ? 'medium'
              : rawPriority.includes('low')
                ? 'low'
                : 'review';

        const direction =
          row.gap_direction || 'Gap direction unavailable';

        const demandQuantity = Number(row.demand_quantity) || 0;
        const purchasedQuantity = Number(row.purchased_quantity) || 0;
        const quantityDifference = Number(row.quantity_difference) || 0;

        return {
          id: `${row.sku_id}-${row.year}-${index}`,
          priority,
          title: `Review procurement gap for SKU ${row.sku_id}`,
          description:
            `${direction}. Historical demand: ${demandQuantity.toLocaleString()}; ` +
            `purchases: ${purchasedQuantity.toLocaleString()}; ` +
            `gap: ${gap.toFixed(2)}%. Review the historical pattern before changing purchasing decisions.`,
          recommendation_type: 'historical_gap_review',
          target_name: `SKU ${row.sku_id}`,
          target_type: 'sku',
          expected_cost_impact: null,
          status: 'historical_review',
          year: String(row.year),
          gap_percentage: gap,
          gap_direction: direction,
          demand_quantity: demandQuantity,
          purchased_quantity: purchasedQuantity,
          quantity_difference: quantityDifference,
        };
      }
    );

    // Apply the selected priority filter.
    if (params?.priority && params.priority.toLowerCase() !== 'all') {
      const selectedPriority = params.priority.toLowerCase();

      items = items.filter(
        (item) => item.priority === selectedPriority
      );
    }

    // Only historical review records exist; workflow statuses
    // such as pending, approved, rejected, and applied are unsupported.
    if (params?.status && params.status.toLowerCase() !== 'all') {
      items = [];
    }

    // Optional pagination, while keeping the existing service contract.
    if (params?.limit && params.limit > 0) {
      const page = Math.max(1, params.page ?? 1);
      const startIndex = (page - 1) * params.limit;

      items = items.slice(startIndex, startIndex + params.limit);
    }

    return items;
  },

  getInsights: async (signal?: AbortSignal): Promise<ProcurementInsightsResponse> => {
    return apiClient.get<ProcurementInsightsResponse>('/api/v1/procurement/insights', {
      signal,
      timeoutMs: 30000,
    });
  },
};
