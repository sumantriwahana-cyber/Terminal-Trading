import React, { useMemo, useState } from 'react';
import { Bell, Plus, Search, Star, Trash2 } from 'lucide-react';
import type { MarketCategory, MarketQuote, SymbolSpec } from '../types/trading.ts';
import { CORE_SYMBOLS, createDynamicCryptoSpec } from '../data/symbols.ts';

interface WatchlistPanelProps {
  watchlist: string[];
  favorites: string[];
  quotes: MarketQuote[];
  activeSymbol: string;
  onSelectSymbol: (symbol: string) => void;
  onWatchlistAction: (action: 'add' | 'remove' | 'toggle_favorite', symbol: string) => void;
  onQuickAlert: (symbol: string, currentPrice: number) => void;
}

type FilterTab = 'ALL' | 'FAVORITES' | MarketCategory;
type SortKey = 'DEFAULT' | 'CHANGE' | 'VOLUME' | 'VOLATILITY';

export const WatchlistPanel: React.FC<WatchlistPanelProps> = ({
  watchlist,
  favorites,
  quotes,
  activeSymbol,
  onSelectSymbol,
  onWatchlistAction,
  onQuickAlert,
}) => {
  const [filterTab, setFilterTab] = useState<FilterTab>('ALL');
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<SortKey>('DEFAULT');
  const [searchResults, setSearchResults] = useState<Array<{ symbol: string; name: string; category: string }>>([]);

  const quoteMap = useMemo(() => {
    const m = new Map<string, MarketQuote>();
    for (const q of quotes) m.set(q.symbol, q);
    return m;
  }, [quotes]);

  const handleRemoteSearch = async (val: string) => {
    setSearch(val);
    if (val.trim().length < 2) {
      setSearchResults([]);
      return;
    }
    try {
      const res = await fetch(`/api/market/search?q=${encodeURIComponent(val.trim())}`);
      if (res.ok) {
        const data = (await res.json()) as { results: Array<{ symbol: string; name: string; category: string }> };
        setSearchResults(data.results.filter((r) => !watchlist.includes(r.symbol)));
      }
    } catch {
      // ignore
    }
  };

  const rows = useMemo(() => {
    const items = watchlist.map((id) => {
      const spec: SymbolSpec =
        CORE_SYMBOLS.find((s) => s.id === id) ?? createDynamicCryptoSpec(id);
      const quote = quoteMap.get(id);
      return { spec, quote, isFav: favorites.includes(id) };
    });

    const filtered = items.filter(({ spec, isFav }) => {
      if (filterTab === 'FAVORITES' && !isFav) return false;
      if (
        filterTab !== 'ALL' &&
        filterTab !== 'FAVORITES' &&
        spec.category !== filterTab
      ) {
        return false;
      }
      if (search.trim()) {
        const q = search.trim().toUpperCase();
        return (
          spec.id.includes(q) || spec.displayName.toUpperCase().includes(q)
        );
      }
      return true;
    });

    if (sortBy === 'CHANGE') {
      filtered.sort(
        (a, b) =>
          (b.quote?.changePercent24h ?? -999) - (a.quote?.changePercent24h ?? -999)
      );
    } else if (sortBy === 'VOLUME') {
      filtered.sort((a, b) => (b.quote?.volume24h ?? -1) - (a.quote?.volume24h ?? -1));
    } else if (sortBy === 'VOLATILITY') {
      filtered.sort(
        (a, b) => (b.quote?.volatilityPct ?? -1) - (a.quote?.volatilityPct ?? -1)
      );
    }
    return filtered;
  }, [watchlist, favorites, quoteMap, filterTab, search, sortBy]);

  return (
    <aside className="flex flex-col border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0B0F17] rounded-xl overflow-hidden h-full min-h-[420px]">
      <div className="p-3 border-b border-slate-200 dark:border-slate-800/80 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-semibold text-slate-900 dark:text-white tracking-tight">
            Market Watchlist
          </h2>
          <select
            aria-label="Sort Watchlist"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortKey)}
            className="text-[11px] px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300"
          >
            <option value="DEFAULT">Order: Default</option>
            <option value="CHANGE">Sort: Change %</option>
            <option value="VOLUME">Sort: Volume</option>
            <option value="VOLATILITY">Sort: Volatility</option>
          </select>
        </div>

        {/* Search Input */}
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => void handleRemoteSearch(e.target.value)}
            placeholder="Search or add symbol (e.g. XAUUSD, MSFT, AVAXUSDT)..."
            className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-sky-500"
          />
        </div>

        {/* Add remote pair dropdown if matches found */}
        {searchResults.length > 0 && (
          <div className="max-h-32 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-100 dark:divide-slate-800/60 bg-slate-50 dark:bg-slate-900">
            {searchResults.slice(0, 6).map((res) => (
              <button
                key={res.symbol}
                onClick={() => {
                  onWatchlistAction('add', res.symbol);
                  onSelectSymbol(res.symbol);
                  setSearch('');
                  setSearchResults([]);
                }}
                className="w-full flex items-center justify-between px-2.5 py-1.5 text-xs hover:bg-sky-500/10 text-left"
              >
                <span className="font-mono font-medium text-slate-900 dark:text-white">{res.symbol}</span>
                <span className="flex items-center gap-1 text-[11px] text-sky-500">
                  <Plus className="w-3 h-3" /> Add
                </span>
              </button>
            ))}
          </div>
        )}

        {/* Category Filter Bar */}
        <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
          {(
            [
              { id: 'ALL', label: 'All' },
              { id: 'FAVORITES', label: 'Fav' },
              { id: 'METALS', label: 'Metals' },
              { id: 'FOREX', label: 'Forex' },
              { id: 'CRYPTO', label: 'Crypto' },
              { id: 'INDICES', label: 'Indices' },
              { id: 'ENERGY', label: 'Energy' },
              { id: 'STOCKS', label: 'Stocks' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              onClick={() => setFilterTab(tab.id)}
              className={`px-2 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                filterTab === tab.id
                  ? 'bg-slate-900 text-white dark:bg-sky-500/20 dark:text-sky-300'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Watchlist Rows */}
      <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/60">
        {rows.map(({ spec, quote, isFav }) => {
          const isSelected = spec.id === activeSymbol;
          const isLive = quote?.dataStatus === 'LIVE';
          const chg = quote?.changePercent24h;
          const pos = chg !== null && chg !== undefined && chg >= 0;
          return (
            <div
              key={spec.id}
              onClick={() => onSelectSymbol(spec.id)}
              className={`group flex items-center justify-between gap-2 px-3 py-2 cursor-pointer transition-colors ${
                isSelected
                  ? 'bg-sky-50 dark:bg-sky-500/10'
                  : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
              }`}
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onWatchlistAction('toggle_favorite', spec.id);
                    }}
                    title="Toggle Favorite"
                    className={`${
                      isFav ? 'text-amber-400' : 'text-slate-300 dark:text-slate-700 hover:text-amber-400'
                    }`}
                  >
                    <Star className="w-3 h-3 fill-current" />
                  </button>
                  <span className="font-mono text-xs font-semibold text-slate-900 dark:text-white">
                    {spec.id}
                  </span>
                  <span className="text-[10px] text-slate-400 truncate">
                    {quote?.provider ? quote.provider.toUpperCase() : spec.category}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 mt-0.5 text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400 pl-4">
                  {isLive && quote?.bid !== null && quote?.ask !== null ? (
                    <span>
                      B {quote.bid.toFixed(spec.digits)} · A {quote.ask.toFixed(spec.digits)}
                    </span>
                  ) : (
                    <span>{quote?.dataStatus === 'NOT_CONFIGURED' ? 'Provider key needed' : spec.displayName}</span>
                  )}
                </div>
              </div>

              <div className="text-right font-mono tabular-nums shrink-0">
                {quote?.price !== null && quote?.price !== undefined ? (
                  <>
                    <div className="text-xs font-semibold text-slate-900 dark:text-white">
                      {quote.price.toFixed(spec.digits)}
                    </div>
                    <div
                      className={`text-[10px] font-medium ${
                        pos ? 'text-emerald-500' : 'text-rose-500'
                      }`}
                    >
                      {chg !== null && chg !== undefined ? `${pos ? '+' : ''}${chg.toFixed(2)}%` : '--'}
                    </div>
                  </>
                ) : (
                  <div className="text-[10px] text-slate-400">NOT CONFIGURED</div>
                )}
              </div>

              <div className="hidden group-hover:flex items-center gap-1 shrink-0">
                {quote?.price && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onQuickAlert(spec.id, quote.price!);
                    }}
                    title="Add Alert"
                    className="p-1 text-slate-400 hover:text-amber-500"
                  >
                    <Bell className="w-3 h-3" />
                  </button>
                )}
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onWatchlistAction('remove', spec.id);
                  }}
                  title="Remove from Watchlist"
                  className="p-1 text-slate-400 hover:text-rose-500"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </aside>
  );
};
