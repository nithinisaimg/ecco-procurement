import React, { createContext, useContext, useState } from 'react';

export type CurrencyCode = 'EUR' | 'USD' | 'VND';

export interface CurrencyConfig {
  code: CurrencyCode;
  symbol: string;
  label: string;
  rate: number; // 1 EUR = X units
  abbreviation: string;
}

export const CURRENCY_CONFIGS: Record<CurrencyCode, CurrencyConfig> = {
  EUR: {
    code: 'EUR',
    symbol: '€',
    label: 'Euro',
    rate: 1.0,
    abbreviation: 'EUR',
  },
  USD: {
    code: 'USD',
    symbol: '$',
    label: 'US Dollar',
    rate: 1.08,
    abbreviation: 'USD',
  },
  VND: {
    code: 'VND',
    symbol: '₫',
    label: 'Vietnamese Dong',
    rate: 27500,
    abbreviation: 'VND',
  },
};

interface CurrencyContextValue {
  currency: CurrencyCode;
  setCurrency: (currency: CurrencyCode) => void;
  config: CurrencyConfig;
  convert: (eurValue: number) => number;
  formatCurrency: (eurValue: number, compact?: boolean) => string;
}

const CurrencyContext = createContext<CurrencyContextValue | undefined>(undefined);

export const CurrencyProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [currency, setCurrencyState] = useState<CurrencyCode>(() => {
    const saved = localStorage.getItem('ecco_currency') as CurrencyCode;
    return saved && CURRENCY_CONFIGS[saved] ? saved : 'EUR';
  });

  const setCurrency = (c: CurrencyCode) => {
    setCurrencyState(c);
    localStorage.setItem('ecco_currency', c);
    window.dispatchEvent(new CustomEvent('ecco:currency-change', { detail: c }));
  };

  const config = CURRENCY_CONFIGS[currency];

  const convert = (eurValue: number): number => {
    const num = Number(eurValue) || 0;
    return num * config.rate;
  };

  const formatCurrency = (eurValue: number, compact = true): string => {
    const val = convert(eurValue);
    const abs = Math.abs(val);

    if (currency === 'VND') {
      if (compact) {
        if (abs >= 1_000_000_000_000) {
          return `${config.symbol}${(val / 1_000_000_000_000).toFixed(2)}T`;
        }
        if (abs >= 1_000_000_000) {
          return `${config.symbol}${(val / 1_000_000_000).toFixed(1)}B`;
        }
        if (abs >= 1_000_000) {
          return `${config.symbol}${(val / 1_000_000).toFixed(1)}M`;
        }
        return `${config.symbol}${Math.round(val).toLocaleString()}`;
      }
      return `${config.symbol}${Math.round(val).toLocaleString()}`;
    }

    if (compact) {
      if (abs >= 1_000_000_000) {
        return `${config.symbol}${(val / 1_000_000_000).toFixed(2)}B`;
      }
      if (abs >= 1_000_000) {
        return `${config.symbol}${(val / 1_000_000).toFixed(1)}M`;
      }
      if (abs >= 1_000) {
        return `${config.symbol}${(val / 1_000).toFixed(0)}K`;
      }
      return `${config.symbol}${val.toFixed(2)}`;
    }

    return `${config.symbol}${val.toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  };

  return (
    <CurrencyContext.Provider value={{ currency, setCurrency, config, convert, formatCurrency }}>
      {children}
    </CurrencyContext.Provider>
  );
};

export const useCurrency = (): CurrencyContextValue => {
  const ctx = useContext(CurrencyContext);
  if (!ctx) {
    const config = CURRENCY_CONFIGS.EUR;
    return {
      currency: 'EUR',
      setCurrency: () => {},
      config,
      convert: (v: number) => Number(v) || 0,
      formatCurrency: (v: number) => {
        const val = Number(v) || 0;
        const abs = Math.abs(val);
        if (abs >= 1_000_000_000) return `€${(val / 1_000_000_000).toFixed(2)}B`;
        if (abs >= 1_000_000) return `€${(val / 1_000_000).toFixed(1)}M`;
        return `€${val.toFixed(2)}`;
      },
    };
  }
  return ctx;
};
