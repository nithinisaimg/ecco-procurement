
import { apiClient } from './api-client';
import {
  API_ENDPOINTS,
  type Supplier,
} from '../types/api';

interface SupplierQuery {
  status?: string;
  tier?: string;
  page?: number;
  limit?: number;
}

export const supplierService = {
  getSuppliers: async (
    params?: SupplierQuery,
    signal?: AbortSignal
  ): Promise<Supplier[]> => {
    const query = new URLSearchParams();

    if (params?.status && params.status !== 'all') {
      query.set('status', params.status);
    }

    if (params?.tier && params.tier !== 'all') {
      query.set('tier', params.tier);
    }

    if (params?.page) {
      query.set('page', String(params.page));
    }

    if (params?.limit) {
      query.set('limit', String(params.limit));
    }

    const queryString = query.toString();
    const url = `${API_ENDPOINTS.SUPPLIERS}${queryString ? `?${queryString}` : ''
      }`;

    return apiClient.get<Supplier[]>(url, { signal });
  },
};
