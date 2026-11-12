import React, { useState, useMemo } from 'react';
import { Search, ChevronDown, ChevronUp, ChevronLeft, ChevronRight } from 'lucide-react';
import { LoadingSpinner } from '../feedback/LoadingSpinner';
import { EmptyState } from '../feedback/EmptyState';
import { ErrorBanner } from '../feedback/ErrorBanner';
import type { ApiError } from '../../types/api';

export interface Column<T> {
  key: string;
  header: string;
  render?: (item: T) => React.ReactNode;
  sortable?: boolean;
  align?: 'left' | 'center' | 'right';
  width?: string;
}

interface DataTableProps<T> {
  columns: Column<T>[];
  data: T[] | null;
  isLoading?: boolean;
  error?: ApiError | string | null;
  onRetry?: () => void;
  searchPlaceholder?: string;
  searchKey?: keyof T | ((item: T) => string);
  emptyTitle?: string;
  emptyDescription?: string;
  pageSize?: number;
  headerAction?: React.ReactNode;
}

export function DataTable<T extends Record<string, unknown>>({
  columns,
  data,
  isLoading = false,
  error = null,
  onRetry,
  searchPlaceholder = 'Search records...',
  searchKey,
  emptyTitle = 'No records found',
  emptyDescription = 'There are currently no records available in the dataset.',
  pageSize = 10,
  headerAction,
}: DataTableProps<T>) {
  const [searchTerm, setSearchTerm] = useState('');
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('asc');
  const [currentPage, setCurrentPage] = useState(1);

  // Filter
  const filteredData = useMemo(() => {
    if (!data) return [];
    if (!searchTerm.trim()) return data;

    const term = searchTerm.toLowerCase();
    return data.filter((item) => {
      if (typeof searchKey === 'function') {
        return searchKey(item).toLowerCase().includes(term);
      }
      if (searchKey && item[searchKey] !== undefined) {
        return String(item[searchKey]).toLowerCase().includes(term);
      }
      return Object.values(item).some(
        (val) => val !== null && val !== undefined && String(val).toLowerCase().includes(term)
      );
    });
  }, [data, searchTerm, searchKey]);

  // Sort
  const sortedData = useMemo(() => {
    if (!sortKey) return filteredData;

    return [...filteredData].sort((a, b) => {
      const aVal = a[sortKey];
      const bVal = b[sortKey];

      if (aVal === bVal) return 0;
      if (aVal === null || aVal === undefined) return 1;
      if (bVal === null || bVal === undefined) return -1;

      if (typeof aVal === 'number' && typeof bVal === 'number') {
        return sortDirection === 'asc' ? aVal - bVal : bVal - aVal;
      }

      const strA = String(aVal).toLowerCase();
      const strB = String(bVal).toLowerCase();
      return sortDirection === 'asc'
        ? strA.localeCompare(strB)
        : strB.localeCompare(strA);
    });
  }, [filteredData, sortKey, sortDirection]);

  // Paginate
  const totalPages = Math.max(1, Math.ceil(sortedData.length / pageSize));
  const paginatedData = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return sortedData.slice(start, start + pageSize);
  }, [sortedData, currentPage, pageSize]);

  const handleSort = (key: string) => {
    if (sortKey === key) {
      if (sortDirection === 'asc') setSortDirection('desc');
      else {
        setSortKey(null);
        setSortDirection('asc');
      }
    } else {
      setSortKey(key);
      setSortDirection('asc');
    }
  };

  if (error) {
    return (
      <div className="rounded-[18px] bg-[#FFFDF9] border border-[#E9E1D7] p-6 shadow-[0_14px_34px_rgba(37,31,25,0.07)]">
        <ErrorBanner error={error} onRetry={onRetry} />
      </div>
    );
  }

  return (
    <div className="rounded-[18px] bg-[#FFFDF9] border border-[#E9E1D7] shadow-[0_14px_34px_rgba(37,31,25,0.07)] overflow-hidden">
      {/* Table Header Controls */}
      <div className="p-4 border-b border-[#E2DBD1] flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#FFFDF9]">
        <div className="relative flex-1 max-w-sm">
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => {
              setSearchTerm(e.target.value);
              setCurrentPage(1);
            }}
            placeholder={searchPlaceholder}
            className="w-full bg-white border border-[#E2DBD1] rounded-[12px] pl-9 pr-3.5 py-2 text-xs text-[#1F211F] placeholder:text-[#736E67] focus:outline-none focus:border-[#E57825] transition-colors"
          />
          <Search className="w-4 h-4 text-[#736E67] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        </div>

        {headerAction && <div className="flex items-center gap-2">{headerAction}</div>}
      </div>

      {/* Table Body */}
      <div className="overflow-x-auto min-h-[300px] relative">
        {isLoading ? (
          <div className="py-20 flex justify-center items-center">
            <LoadingSpinner message="Querying dataset records..." />
          </div>
        ) : paginatedData.length === 0 ? (
          <div className="py-12">
            <EmptyState
              title={emptyTitle}
              description={emptyDescription}
              onAction={searchTerm ? () => setSearchTerm('') : onRetry}
              actionLabel={searchTerm ? 'Clear Search' : onRetry ? 'Retry' : undefined}
            />
          </div>
        ) : (
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-[#E2DBD1] bg-[#F0EBE3] text-[#736E67] uppercase text-[10px] font-bold tracking-wider">
                {columns.map((col) => (
                  <th
                    key={col.key}
                    style={{ width: col.width }}
                    className={`p-3.5 ${
                      col.align === 'right'
                        ? 'text-right'
                        : col.align === 'center'
                        ? 'text-center'
                        : 'text-left'
                    } ${col.sortable ? 'cursor-pointer select-none hover:text-[#1F211F]' : ''}`}
                    onClick={() => col.sortable && handleSort(col.key)}
                  >
                    <div
                      className={`inline-flex items-center gap-1 ${
                        col.align === 'right' ? 'justify-end' : ''
                      }`}
                    >
                      <span>{col.header}</span>
                      {col.sortable && sortKey === col.key && (
                        <span className="text-[#E57825]">
                          {sortDirection === 'asc' ? (
                            <ChevronUp className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5" />
                          )}
                        </span>
                      )}
                    </div>
                  </th>
                ))}
              </tr>
            </thead>

            <tbody className="divide-y divide-[#EEE7DF] text-[#1F211F]">
              {paginatedData.map((item, rowIdx) => (
                <tr
                  key={rowIdx}
                  className="hover:bg-[#F0EBE3]/50 transition-colors"
                >
                  {columns.map((col) => (
                    <td
                      key={col.key}
                      className={`p-3.5 text-xs ${
                        col.align === 'right'
                          ? 'text-right'
                          : col.align === 'center'
                          ? 'text-center'
                          : 'text-left'
                      }`}
                    >
                      {col.render
                        ? col.render(item)
                        : (item[col.key] as React.ReactNode) ?? '—'}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Pagination Footer */}
      {!isLoading && sortedData.length > 0 && (
        <div className="p-3.5 border-t border-[#E2DBD1] bg-[#FFFDF9] flex items-center justify-between text-xs text-[#736E67]">
          <div>
            Showing{' '}
            <strong className="text-[#1F211F] font-bold">
              {(currentPage - 1) * pageSize + 1}
            </strong>{' '}
            to{' '}
            <strong className="text-[#1F211F] font-bold">
              {Math.min(currentPage * pageSize, sortedData.length)}
            </strong>{' '}
            of{' '}
            <strong className="text-[#1F211F] font-bold">
              {sortedData.length.toLocaleString()}
            </strong>{' '}
            entries
          </div>

          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              disabled={currentPage === 1}
              className="p-1.5 rounded-[8px] border border-[#E2DBD1] bg-white text-[#1F211F] hover:bg-[#F0EBE3] disabled:opacity-40 transition-colors cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <span className="px-2 text-xs font-semibold text-[#1F211F]">
              {currentPage} / {totalPages}
            </span>

            <button
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              disabled={currentPage === totalPages}
              className="p-1.5 rounded-[8px] border border-[#E2DBD1] bg-white text-[#1F211F] hover:bg-[#F0EBE3] disabled:opacity-40 transition-colors cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
