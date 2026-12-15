import { apiClient } from './api-client';
import { procurementService } from './procurement-service';
import { SKU_CATALOG, getSkuDisplayName, getSkuShortName } from '../data/sku_catalog';

export { SKU_CATALOG, getSkuDisplayName, getSkuShortName };

interface BackendSkuRecord {
  sku_id: string;
  material_id?: string;
  sku_code: string;
  sku_name: string;
  material_group_name?: string;
  base_uom?: string;
  product_category?: string;
  category: string;
  supplier_count?: number;
  avg_lead_time_days?: number | null;
  total_po_qty?: number;
  total_gr_qty?: number;
  total_spend_eur?: number;
  display_name?: string;
}

export interface HistoricalSKU {
  id: string;
  sku_code: string;
  name: string;
  category: string;
  base_uom?: string;
  product_category?: string;
  supplier_count?: number;
  avg_lead_time_days?: number | null;
  total_spend_eur?: number;
  year: string;
  demand_quantity: number;
  purchased_quantity: number;
  quantity_difference: number;
  gap_percentage: number;
  forecast_models: Array<{
    model: string;
    mae: number;
    rmse: number;
    wape_pct: number;
  }>;
}

export const skuService = {
  getSKUs: async (signal?: AbortSignal): Promise<HistoricalSKU[]> => {
    const [catalogRows, metricsRes] = await Promise.all([
      apiClient.get<BackendSkuRecord[]>('/api/v1/skus', { signal }),
      procurementService.getSkuForecastMetrics(signal),
    ]);

    const skuMap = new Map<string, HistoricalSKU>();

    for (const item of catalogRows) {
      const id = String(item.material_id || item.sku_id);
      const poQty = Number(item.total_po_qty) || 0;
      const grQty = Number(item.total_gr_qty) || 0;
      const diff = grQty - poQty;
      const gapPct = poQty > 0 ? (diff / poQty) * 100 : 0;

      skuMap.set(id, {
        id,
        sku_code: item.sku_code || id,
        name: item.sku_name || `Material ${id}`,
        category: item.material_group_name || item.category || 'Material',
        base_uom: item.base_uom || 'PAA',
        product_category: item.product_category || 'Footwear',
        supplier_count: item.supplier_count ?? 0,
        avg_lead_time_days: item.avg_lead_time_days ?? null,
        total_spend_eur: Number(item.total_spend_eur) || 0,
        year: '2020–2026',
        demand_quantity: poQty,
        purchased_quantity: grQty,
        quantity_difference: diff,
        gap_percentage: gapPct,
        forecast_models: [],
      });
    }

    for (const metric of metricsRes.sku_forecast_metrics) {
      const sku = skuMap.get(String(metric.sku_id));
      if (!sku) continue;

      sku.forecast_models.push({
        model: metric.model,
        mae: Number(metric.MAE) || 0,
        rmse: Number(metric.RMSE) || 0,
        wape_pct: Number(metric.WAPE_pct) || 0,
      });
    }

    return Array.from(skuMap.values()).sort((a, b) =>
      a.id.localeCompare(b.id, undefined, { numeric: true })
    );
  },
};
