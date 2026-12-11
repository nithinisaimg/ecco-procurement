import React, { useState, useMemo } from 'react';
import {
  Search,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  ArrowUpDown,
  X,
} from 'lucide-react';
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
  title?: string;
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
  title,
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
      <div className="rounded-[12px] bg-white border border-[#E5EAED] p-5 shadow-[0_1px_2px_rgba(23,35,43,0.03)]">
        <ErrorBanner error={error} onRetry={onRetry} />
      </div>
    );
  }

  return (
    <div className="rounded-[12px] bg-white border border-[#E5EAED] shadow-[0_1px_2px_rgba(23,35,43,0.03)] overflow-hidden">
      {/* CRM Table Toolbar */}
      <div className="px-4 py-3.5 border-b border-[#E5EAED] flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white">
        <div className="flex items-center gap-3">
          {title && (
            <h3 className="text-sm font-semibold text-[#17232B] m-0">{title}</h3>
          )}
          <span className="text-[11px] font-medium text-[#71808A] bg-[#F8FAFB] border border-[#E5EAED] px-2 py-0.5 rounded-full">
            {sortedData.length.toLocaleString()} {sortedData.length === 1 ? 'record' : 'records'}
          </span>
        </div>

        <div className="flex items-center gap-2 flex-wrap justify-end flex-1 sm:flex-initial">
          <div className="relative w-full sm:w-64">
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                setCurrentPage(1);
              }}
              placeholder={searchPlaceholder}
              className="w-full bg-white border border-[#E5EAED] rounded-[8px] pl-8 pr-12 py-1.5 text-xs text-[#17232B] placeholder:text-[#8C9BA5] focus:outline-none focus:border-[#F47721] transition-colors"
            />
            <Search className="w-3.5 h-3.5 text-[#8C9BA5] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            {searchTerm ? (
              <button
                type="button"
                onClick={() => {
                  setSearchTerm('');
                  setCurrentPage(1);
                }}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[#8C9BA5] hover:text-[#17232B] p-0.5 rounded cursor-pointer"
                title="Clear search"
              >
                <X className="w-3 h-3" />
              </button>
            ) : (
              <span className="pointer-events-none hidden sm:inline-flex items-center gap-0.5 absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-mono text-[#8C9BA5] bg-[#F4F6F7] border border-[#E5EAED] px-1 rounded">
                ⌘F
              </span>
            )}
          </div>

          {sortKey && (
            <button
              type="button"
              onClick={() => setSortKey(null)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[8px] border border-[#E5EAED] bg-[#F8FAFB] hover:bg-[#F4F6F7] text-[11px] font-medium text-[#17232B] cursor-pointer"
            >
              <span>Reset Sort</span>
              <X className="w-3 h-3 text-[#71808A]" />
            </button>
          )}

          {headerAction && <div className="flex items-center gap-2">{headerAction}</div>}
        </div>
      </div>

      {/* Table Body */}
      <div className="overflow-x-auto min-h-[260px] relative">
        {isLoading ? (
          <div className="py-16 flex justify-center items-center">
            <LoadingSpinner message="Querying dataset records..." />
          </div>
        ) : paginatedData.length === 0 ? (
          <div className="py-10">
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
              <tr className="border-b border-[#E5EAED] bg-[#F8FAFB] text-[#71808A] text-[11px] font-medium">
                {columns.map((col) => (
                  <th
                    key={col.key}
                    style={{ width: col.width }}
                    className={`px-4 py-2.5 whitespace-nowrap ${
                      col.align === 'right'
                        ? 'text-right'
                        : col.align === 'center'
                        ? 'text-center'
                        : 'text-left'
                    } ${col.sortable ? 'cursor-pointer select-none hover:text-[#17232B]' : ''}`}
                    onClick={() => col.sortable && handleSort(col.key)}
                  >
                    <div
                      className={`inline-flex items-center gap-1 ${
                        col.align === 'right' ? 'justify-end' : ''
                      }`}
                    >
                      <span>{col.header}</span>
                      {col.sortable && (
                        <span className={sortKey === col.key ? 'text-[#F47721]' : 'text-[#8C9BA5]'}>
                          {sortKey === col.key ? (
                            sortDirection === 'asc' ? (
                              <ChevronUp className="w-3 h-3" />
                            ) : (
                              <ChevronDown className="w-3 h-3" />
                            )
                          ) : (
                            <ArrowUpDown className="w-3 h-3 opacity-60" />
                          )}
                        </span>
                      )}
                    </div>
                  </th>
                ))}
              </tr>
            </thead>

            <tbody className="divide-y divide-[#E5EAED] text-[#17232B]">
              {paginatedData.map((item, rowIdx) => (
                <tr
                  key={rowIdx}
                  className="hover:bg-[#F8FAFB] transition-colors"
                >
                  {columns.map((col) => (
                    <td
                      key={col.key}
                      className={`px-4 py-3 text-xs ${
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
        <div className="px-4 py-3 border-t border-[#E5EAED] bg-white flex items-center justify-between text-xs text-[#71808A]">
          <div>
            Showing{' '}
            <strong className="text-[#17232B] font-semibold">
              {(currentPage - 1) * pageSize + 1}
            </strong>{' '}
            to{' '}
            <strong className="text-[#17232B] font-semibold">
              {Math.min(currentPage * pageSize, sortedData.length)}
            </strong>{' '}
            of{' '}
            <strong className="text-[#17232B] font-semibold">
              {sortedData.length.toLocaleString()}
            </strong>{' '}
            entries
          </div>

          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              disabled={currentPage === 1}
              className="p-1.5 rounded-[8px] border border-[#E5EAED] bg-white text-[#17232B] hover:bg-[#F8FAFB] disabled:opacity-40 transition-colors cursor-pointer"
              aria-label="Previous page"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>

            <span className="px-2.5 py-1 rounded-[8px] bg-[#F8FAFB] border border-[#E5EAED] text-xs font-medium text-[#17232B]">
              {currentPage} / {totalPages}
            </span>

            <button
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              disabled={currentPage === totalPages}
              className="p-1.5 rounded-[8px] border border-[#E5EAED] bg-white text-[#17232B] hover:bg-[#F8FAFB] disabled:opacity-40 transition-colors cursor-pointer"
              aria-label="Next page"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
