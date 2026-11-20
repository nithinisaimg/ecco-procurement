
import { procurementService } from './procurement-service';
import { SKU_CATALOG, getSkuDisplayName, getSkuShortName } from '../data/sku_catalog';

export { SKU_CATALOG, getSkuDisplayName, getSkuShortName };

export interface HistoricalSKU {
  id: string;
  sku_code: string;
  name: string;
  category: string;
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
    const overview = await procurementService.getOverview(signal);
    const skuMap = new Map<string, HistoricalSKU>();

    for (const row of overview.gap_risk) {
      const skuId = String(row.sku_id);
      const demand = Number(row.demand_quantity) || 0;
      const purchased = Number(row.purchased_quantity) || 0;
      const difference = Number(row.quantity_difference) || 0;
      const gap = Number(row.gap_percentage) || 0;

      const existing = skuMap.get(skuId);
      const cat = SKU_CATALOG[skuId];

      if (existing) {
        existing.demand_quantity += demand;
        existing.purchased_quantity += purchased;
        existing.quantity_difference += difference;

        if (Number(row.year) > Number(existing.year)) {
          existing.year = String(row.year);
          existing.gap_percentage = gap;
        }
      } else {
        skuMap.set(skuId, {
          id: skuId,
          sku_code: cat?.sku_code || `SKU-${skuId.padStart(3, '0')}`,
          name: cat ? `${cat.sku_name} - ${cat.colorway || ''}` : `Historical SKU ${skuId}`,
          category: cat?.category || 'Sneakers',
          year: String(row.year),
          demand_quantity: demand,
          purchased_quantity: purchased,
          quantity_difference: difference,
          gap_percentage: gap,
          forecast_models: [],
        });
      }
    }

    for (const metric of overview.sku_forecast_metrics) {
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
      a.sku_code.localeCompare(b.sku_code, undefined, {
        numeric: true,
      })
    );
  },
};
