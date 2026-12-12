import React, { useEffect, useMemo, useState } from 'react';
import { Lock, RotateCcw, ShieldAlert, Trash2, X } from 'lucide-react';
import type {
  DemoAccountState,
  MarketQuote,
  OrderBookSnapshot,
  OrderSide,
  OrderType,
  PriceAlert,
  RecentTrade,
  SymbolSpec,
  TradingMode,
} from '../types/trading.ts';
import { CORE_SYMBOLS, createDynamicCryptoSpec } from '../data/symbols.ts';

interface TradingBottomPanelProps {
  mode: TradingMode;
  onModeChange: (m: TradingMode) => void;
  liveGatewayEnabled: boolean;
  onToggleLiveGateway: (enabled: boolean, confirmToken?: string) => Promise<void>;
  activeSpec: SymbolSpec;
  activeQuote: MarketQuote | undefined;
  quotes: MarketQuote[];
  demoAccount: DemoAccountState;
  alerts: PriceAlert[];
  onPlaceDemoOrder: (payload: {
    symbol: string;
    side: OrderSide;
    type: OrderType;
    lots: number;
    price?: number;
    stopLoss?: number | null;
    takeProfit?: number | null;
  }) => Promise<void>;
  onClosePosition: (id: string) => Promise<void>;
  onCancelOrder: (id: string) => Promise<void>;
  onResetDemo: () => Promise<void>;
  onDeleteAlert: (id: string) => Promise<void>;
  presetTicket?: { side: OrderSide; sl: number | null; tp: number | null; seq: number } | null;
}

export const TradingBottomPanel: React.FC<TradingBottomPanelProps> = ({
  mode,
  onModeChange,
  liveGatewayEnabled,
  onToggleLiveGateway,
  activeSpec,
  activeQuote,
  quotes,
  demoAccount,
  alerts,
  onPlaceDemoOrder,
  onClosePosition,
  onCancelOrder,
  onResetDemo,
  onDeleteAlert,
  presetTicket,
}) => {
  const [tab, setTab] = useState<'POSITIONS' | 'ORDERS' | 'HISTORY' | 'ALERTS' | 'DEPTH'>('POSITIONS');
  const [orderType, setOrderType] = useState<OrderType>('MARKET');
  const [lots, setLots] = useState('0.10');
  const [riskPct, setRiskPct] = useState('1.0');
  const [limitPrice, setLimitPrice] = useState('');
  const [slInput, setSlInput] = useState('');
  const [tpInput, setTpInput] = useState('');
  const [orderError, setOrderError] = useState<string | null>(null);
  const [showGatewayModal, setShowGatewayModal] = useState(false);
  const [confirmPhrase, setConfirmPhrase] = useState('');

  const [orderBook, setOrderBook] = useState<OrderBookSnapshot | null>(null);
  const [recentTrades, setRecentTrades] = useState<RecentTrade[]>([]);

  useEffect(() => {
    if (presetTicket) {
      if (presetTicket.sl) setSlInput(String(presetTicket.sl));
      if (presetTicket.tp) setTpInput(String(presetTicket.tp));
    }
  }, [presetTicket]);

  useEffect(() => {
    if (tab !== 'DEPTH') return;
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch(`/api/market/depth?symbol=${encodeURIComponent(activeSpec.id)}`);
        if (res.ok && !cancelled) {
          const data = await res.json();
          setOrderBook(data.orderBook || null);
          setRecentTrades(data.trades || []);
        }
      } catch {
        // ignore
      }
    };
    void load();
    const id = setInterval(() => void load(), 4000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [tab, activeSpec.id]);

  const quoteMap = useMemo(() => {
    const m = new Map<string, MarketQuote>();
    for (const q of quotes) m.set(q.symbol, q);
    return m;
  }, [quotes]);

  const positionsWithPnl = useMemo(() => {
    return demoAccount.positions.map((pos) => {
      const spec = CORE_SYMBOLS.find((s) => s.id === pos.symbol) ?? createDynamicCryptoSpec(pos.symbol);
      const q = quoteMap.get(pos.symbol);
      const mark =
        pos.side === 'BUY'
          ? q?.bid ?? q?.price ?? pos.openPrice
          : q?.ask ?? q?.price ?? pos.openPrice;
      const diff = pos.side === 'BUY' ? mark - pos.openPrice : pos.openPrice - mark;
      const floatingPnl = diff * pos.lots * spec.contractSize - pos.commission + pos.swap;
      const marginUsed = (pos.openPrice * pos.lots * spec.contractSize) / (demoAccount.leverage || 100);
      return { pos, spec, mark, floatingPnl, marginUsed };
    });
  }, [demoAccount.positions, demoAccount.leverage, quoteMap]);

  const totalFloating = positionsWithPnl.reduce((s, p) => s + p.floatingPnl, 0);
  const totalMargin = positionsWithPnl.reduce((s, p) => s + p.marginUsed, 0);
  const equity = demoAccount.balance + totalFloating;
  const freeMargin = equity - totalMargin;

  const calculateRiskLots = () => {
    const p = activeQuote?.price;
    const sl = Number(slInput);
    const rPct = Number(riskPct);
    if (!p || !Number.isFinite(sl) || sl <= 0 || !Number.isFinite(rPct) || rPct <= 0) return;
    const dist = Math.abs(p - sl);
    if (dist <= 0) return;
    const riskUsd = equity * (rPct / 100);
    const calcLots = riskUsd / (dist * activeSpec.contractSize);
    const stepped = Math.max(
      activeSpec.minLot,
      Math.round(calcLots / activeSpec.lotStep) * activeSpec.lotStep
    );
    setLots(stepped.toFixed(activeSpec.lotStep < 0.01 ? 3 : 2));
  };

  const handleSubmitOrder = async (side: OrderSide) => {
    setOrderError(null);
    if (mode === 'ANALYSIS') {
      setOrderError('Switch to Demo Trading mode to submit virtual orders.');
      return;
    }
    if (mode === 'LIVE_GATEWAY') {
      setOrderError('Live Gateway requires an external broker/MT5 connector key (read-only market keys cannot place orders).');
      return;
    }
    try {
      await onPlaceDemoOrder({
        symbol: activeSpec.id,
        side,
        type: orderType,
        lots: Number(lots),
        price: orderType !== 'MARKET' ? Number(limitPrice) : undefined,
        stopLoss: slInput ? Number(slInput) : null,
        takeProfit: tpInput ? Number(tpInput) : null,
      });
    } catch (err) {
      setOrderError(err instanceof Error ? err.message : 'Order failed');
    }
  };

  return (
    <section className="rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0B0F17] overflow-hidden">
      {/* Mode + Account Telemetry Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 border-b border-slate-200 dark:border-slate-800/80 bg-slate-50/70 dark:bg-[#0E131E]">
        <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-200/70 dark:bg-slate-900">
          {(
            [
              { id: 'ANALYSIS', label: 'Mode 1: Analysis Only' },
              { id: 'DEMO', label: 'Mode 2: Demo Trading' },
              { id: 'LIVE_GATEWAY', label: `Mode 3: Live (${liveGatewayEnabled ? 'ARMED' : 'OFF'})` },
            ] as const
          ).map((m) => (
            <button
              key={m.id}
              onClick={() => {
                if (m.id === 'LIVE_GATEWAY' && !liveGatewayEnabled) {
                  setShowGatewayModal(true);
                } else {
                  onModeChange(m.id);
                }
              }}
              className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                mode === m.id
                  ? m.id === 'LIVE_GATEWAY'
                    ? 'bg-rose-500 text-white'
                    : 'bg-white dark:bg-sky-500/20 text-slate-900 dark:text-sky-300 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>

        {/* Account Balance / Equity / Floating P/L */}
        <div className="flex flex-wrap items-center gap-4 text-[11px] font-mono tabular-nums">
          <div>
            <span className="text-slate-400">Balance </span>
            <span className="font-semibold text-slate-900 dark:text-white">
              ${demoAccount.balance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </span>
          </div>
          <div>
            <span className="text-slate-400">Equity </span>
            <span className="font-semibold text-slate-900 dark:text-white">
              ${equity.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </span>
          </div>
          <div>
            <span className="text-slate-400">Floating P/L </span>
            <span className={`font-semibold ${totalFloating >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
              {totalFloating >= 0 ? '+' : ''}${totalFloating.toFixed(2)}
            </span>
          </div>
          <div className="hidden sm:block">
            <span className="text-slate-400">Free Margin </span>
            <span className="text-slate-700 dark:text-slate-300">${freeMargin.toFixed(2)}</span>
          </div>
          <button
            onClick={() => void onResetDemo()}
            title="Reset Demo Account to $10,000"
            className="flex items-center gap-1 text-slate-500 hover:text-sky-500 transition-colors"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Reset</span>
          </button>
        </div>
      </div>

      {/* Main Split: Quick Order Ticket + Positions/History/Depth Tabs */}
      <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800/80">
        {/* Order Execution Ticket */}
        <div className="lg:col-span-4 p-3 space-y-2.5 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-slate-900 dark:text-white">
              Order Ticket · {activeSpec.id}
            </span>
            <div className="flex items-center gap-1 p-0.5 rounded bg-slate-100 dark:bg-slate-900">
              {(['MARKET', 'LIMIT', 'STOP'] as OrderType[]).map((ot) => (
                <button
                  key={ot}
                  onClick={() => setOrderType(ot)}
                  className={`px-2 py-0.5 text-[10px] font-medium rounded ${
                    orderType === ot
                      ? 'bg-white dark:bg-sky-500/20 text-slate-900 dark:text-sky-300'
                      : 'text-slate-500'
                  }`}
                >
                  {ot}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1">
              <span className="text-[11px] text-slate-500">Lot Size</span>
              <input
                type="number"
                step={activeSpec.lotStep}
                min={activeSpec.minLot}
                value={lots}
                onChange={(e) => setLots(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono text-xs text-slate-900 dark:text-white"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-slate-500 flex items-center justify-between">
                <span>Risk % Sizer</span>
                <button
                  type="button"
                  onClick={calculateRiskLots}
                  className="text-[10px] text-sky-500 hover:underline"
                >
                  Auto-Lot
                </button>
              </span>
              <input
                type="number"
                step="0.25"
                min="0.1"
                value={riskPct}
                onChange={(e) => setRiskPct(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono text-xs text-slate-900 dark:text-white"
              />
            </label>
          </div>

          {orderType !== 'MARKET' && (
            <label className="block space-y-1">
              <span className="text-[11px] text-slate-500">Trigger Price</span>
              <input
                type="number"
                step="any"
                value={limitPrice}
                onChange={(e) => setLimitPrice(e.target.value)}
                placeholder={activeQuote?.price ? String(activeQuote.price) : 'Target Price'}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono text-xs text-slate-900 dark:text-white"
              />
            </label>
          )}

          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1">
              <span className="text-[11px] text-slate-500">Stop Loss</span>
              <input
                type="number"
                step="any"
                value={slInput}
                onChange={(e) => setSlInput(e.target.value)}
                placeholder="Optional SL"
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono text-xs text-slate-900 dark:text-white"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-slate-500">Take Profit</span>
              <input
                type="number"
                step="any"
                value={tpInput}
                onChange={(e) => setTpInput(e.target.value)}
                placeholder="Optional TP"
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono text-xs text-slate-900 dark:text-white"
              />
            </label>
          </div>

          {orderError && (
            <div className="text-[11px] text-amber-500 leading-snug">{orderError}</div>
          )}

          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              onClick={() => void handleSubmitOrder('SELL')}
              disabled={mode === 'ANALYSIS'}
              className="py-2 px-3 rounded-lg bg-rose-500 hover:bg-rose-600 disabled:opacity-45 text-white font-semibold transition-colors font-mono tabular-nums"
            >
              SELL {activeQuote?.bid ? activeQuote.bid.toFixed(activeSpec.digits) : '--'}
            </button>
            <button
              onClick={() => void handleSubmitOrder('BUY')}
              disabled={mode === 'ANALYSIS'}
              className="py-2 px-3 rounded-lg bg-emerald-500 hover:bg-emerald-600 disabled:opacity-45 text-white font-semibold transition-colors font-mono tabular-nums"
            >
              BUY {activeQuote?.ask ? activeQuote.ask.toFixed(activeSpec.digits) : '--'}
            </button>
          </div>

          <div className="text-[10px] text-slate-400 font-mono flex justify-between">
            <span>Slippage Sim: {demoAccount.simSlippagePips} pips</span>
            <span>Comm: ${activeSpec.commissionPerLot}/lot</span>
          </div>
        </div>

        {/* Positions / Orders / History / Alerts / Order Book */}
        <div className="lg:col-span-8 flex flex-col">
          <div className="flex items-center gap-1 px-3 py-1.5 border-b border-slate-200 dark:border-slate-800/70 overflow-x-auto">
            {(
              [
                { id: 'POSITIONS', label: `Open Positions (${demoAccount.positions.length})` },
                { id: 'ORDERS', label: `Pending (${demoAccount.orders.length})` },
                { id: 'HISTORY', label: `History (${demoAccount.history.length})` },
                { id: 'ALERTS', label: `Alerts (${alerts.length})` },
                { id: 'DEPTH', label: 'Order Book & Trades' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={`px-2.5 py-1 text-xs rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  tab === t.id
                    ? 'bg-slate-900 text-white dark:bg-sky-500/20 dark:text-sky-300 font-medium'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-x-auto max-h-60 overflow-y-auto">
            {tab === 'POSITIONS' && (
              <table className="w-full text-xs font-mono tabular-nums">
                <thead>
                  <tr className="text-left text-[11px] text-slate-400 border-b border-slate-100 dark:border-slate-800/70">
                    <th className="px-3 py-2 font-sans font-medium">Symbol</th>
                    <th className="px-3 py-2 font-sans font-medium">Side</th>
                    <th className="px-3 py-2 text-right font-sans font-medium">Lots</th>
                    <th className="px-3 py-2 text-right font-sans font-medium">Entry</th>
                    <th className="px-3 py-2 text-right font-sans font-medium">Mark</th>
                    <th className="px-3 py-2 text-right font-sans font-medium">SL / TP</th>
                    <th className="px-3 py-2 text-right font-sans font-medium">Net P/L</th>
                    <th className="px-3 py-2 text-right font-sans font-medium">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                  {positionsWithPnl.map(({ pos, spec, mark, floatingPnl }) => (
                    <tr key={pos.id}>
                      <td className="px-3 py-2 font-semibold text-slate-900 dark:text-white">
                        {pos.symbol}
                      </td>
                      <td className={`px-3 py-2 font-semibold ${pos.side === 'BUY' ? 'text-emerald-500' : 'text-rose-500'}`}>
                        {pos.side}
                      </td>
                      <td className="px-3 py-2 text-right">{pos.lots}</td>
                      <td className="px-3 py-2 text-right">{pos.openPrice.toFixed(spec.digits)}</td>
                      <td className="px-3 py-2 text-right">{mark.toFixed(spec.digits)}</td>
                      <td className="px-3 py-2 text-right text-[11px] text-slate-400">
                        {pos.stopLoss ?? '--'} / {pos.takeProfit ?? '--'}
                      </td>
                      <td className={`px-3 py-2 text-right font-semibold ${floatingPnl >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                        {floatingPnl >= 0 ? '+' : ''}${floatingPnl.toFixed(2)}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <button
                          onClick={() => void onClosePosition(pos.id)}
                          className="px-2 py-0.5 text-[11px] font-sans rounded border border-slate-200 dark:border-slate-700 hover:border-rose-500 hover:text-rose-500"
                        >
                          Close
                        </button>
                      </td>
                    </tr>
                  ))}
                  {positionsWithPnl.length === 0 && (
                    <tr>
                      <td colSpan={8} className="px-3 py-8 text-center font-sans text-slate-400">
                        No open demo positions. Switch to Mode 2 (Demo Trading) and submit a ticket.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            )}

            {tab === 'ORDERS' && (
              <table className="w-full text-xs font-mono tabular-nums">
                <thead>
                  <tr className="text-left text-[11px] text-slate-400 border-b border-slate-100 dark:border-slate-800/70">
                    <th className="px-3 py-2 font-sans font-medium">Symbol</th>
                    <th className="px-3 py-2 font-sans font-medium">Type / Side</th>
                    <th className="px-3 py-2 text-right font-sans font-medium">Lots</th>
                    <th className="px-3 py-2 text-right font-sans font-medium">Target Price</th>
                    <th className="px-3 py-2 text-right font-sans font-medium">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                  {demoAccount.orders.map((o) => (
                    <tr key={o.id}>
                      <td className="px-3 py-2 font-semibold">{o.symbol}</td>
                      <td className="px-3 py-2">{o.type} · {o.side}</td>
                      <td className="px-3 py-2 text-right">{o.lots}</td>
                      <td className="px-3 py-2 text-right">{o.requestedPrice}</td>
                      <td className="px-3 py-2 text-right">
                        <button
                          onClick={() => void onCancelOrder(o.id)}
                          className="text-rose-500 hover:underline font-sans text-[11px]"
                        >
                          Cancel
                        </button>
                      </td>
                    </tr>
                  ))}
                  {demoAccount.orders.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-3 py-8 text-center font-sans text-slate-400">
                        No pending limit or stop orders.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            )}

            {tab === 'HISTORY' && (
              <table className="w-full text-xs font-mono tabular-nums">
                <thead>
                  <tr className="text-left text-[11px] text-slate-400 border-b border-slate-100 dark:border-slate-800/70">
                    <th className="px-3 py-2 font-sans font-medium">Symbol</th>
                    <th className="px-3 py-2 font-sans font-medium">Side</th>
                    <th className="px-3 py-2 text-right font-sans font-medium">Open → Close</th>
                    <th className="px-3 py-2 font-sans font-medium">Reason</th>
                    <th className="px-3 py-2 text-right font-sans font-medium">Realized P/L</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                  {demoAccount.history.map((h) => (
                    <tr key={h.id}>
                      <td className="px-3 py-2 font-semibold">{h.symbol}</td>
                      <td className={h.side === 'BUY' ? 'px-3 py-2 text-emerald-500' : 'px-3 py-2 text-rose-500'}>
                        {h.side} ({h.lots})
                      </td>
                      <td className="px-3 py-2 text-right">
                        {h.openPrice} → {h.closePrice}
                      </td>
                      <td className="px-3 py-2 text-[11px] text-slate-400">{h.closeReason}</td>
                      <td className={`px-3 py-2 text-right font-semibold ${h.realizedPnl >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                        {h.realizedPnl >= 0 ? '+' : ''}${h.realizedPnl.toFixed(2)}
                      </td>
                    </tr>
                  ))}
                  {demoAccount.history.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-3 py-8 text-center font-sans text-slate-400">
                        Closed demo trades will appear here.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            )}

            {tab === 'ALERTS' && (
              <div className="divide-y divide-slate-100 dark:divide-slate-800/60 text-xs">
                {alerts.map((al) => (
                  <div key={al.id} className="flex items-center justify-between px-3 py-2">
                    <div className="font-mono tabular-nums">
                      <span className="font-semibold text-slate-900 dark:text-white">{al.symbol}</span>
                      <span className="text-slate-400 mx-1.5">·</span>
                      <span>
                        {al.condition} {al.targetPrice}
                      </span>
                      <span className="text-slate-400 mx-1.5">·</span>
                      <span className={al.active ? 'text-amber-500' : 'text-emerald-500'}>
                        {al.active ? 'ACTIVE' : 'TRIGGERED'}
                      </span>
                    </div>
                    <button
                      onClick={() => void onDeleteAlert(al.id)}
                      className="text-slate-400 hover:text-rose-500 p-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
                {alerts.length === 0 && (
                  <div className="px-3 py-8 text-center text-slate-400">
                    Use the chart Alert Line tool or Watchlist bell icon to create live price alerts.
                  </div>
                )}
              </div>
            )}

            {tab === 'DEPTH' && (
              <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-slate-100 dark:divide-slate-800/70 p-2 gap-2 text-[11px] font-mono tabular-nums">
                <div>
                  <div className="text-slate-400 font-sans font-medium mb-1">
                    Order Book ({activeSpec.id})
                  </div>
                  {orderBook ? (
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <div className="text-emerald-500 mb-0.5">Bids</div>
                        {orderBook.bids.slice(0, 8).map((b, idx) => (
                          <div key={idx} className="flex justify-between">
                            <span className="text-emerald-500">{b.price.toFixed(activeSpec.digits)}</span>
                            <span className="text-slate-400">{b.quantity.toFixed(3)}</span>
                          </div>
                        ))}
                      </div>
                      <div>
                        <div className="text-rose-500 mb-0.5">Asks</div>
                        {orderBook.asks.slice(0, 8).map((a, idx) => (
                          <div key={idx} className="flex justify-between">
                            <span className="text-rose-500">{a.price.toFixed(activeSpec.digits)}</span>
                            <span className="text-slate-400">{a.quantity.toFixed(3)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="text-slate-400 font-sans py-4">
                      Order book depth available on live Binance spot feeds.
                    </div>
                  )}
                </div>

                <div className="md:pl-3">
                  <div className="text-slate-400 font-sans font-medium mb-1">Recent Market Trades</div>
                  {recentTrades.length > 0 ? (
                    <div className="space-y-0.5">
                      {recentTrades.slice(0, 9).map((tr) => (
                        <div key={tr.id} className="flex justify-between">
                          <span className={tr.isBuyerMaker ? 'text-rose-500' : 'text-emerald-500'}>
                            {tr.price.toFixed(activeSpec.digits)}
                          </span>
                          <span className="text-slate-500">{tr.quantity.toFixed(4)}</span>
                          <span className="text-slate-400">
                            {new Date(tr.time).toISOString().slice(11, 19)}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="text-slate-400 font-sans py-4">No recent trade stream for this instrument.</div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Mode 3 Live Trading Safety Gate Modal */}
      {showGatewayModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="max-w-md w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F1420] p-5 space-y-4">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-2 text-rose-500">
                <ShieldAlert className="w-5 h-5" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Mode 3 — Live Trading Gateway Safety Gate
                </h3>
              </div>
              <button onClick={() => setShowGatewayModal(false)} className="text-slate-400 hover:text-slate-200">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Live Trading (MT5 Gateway / Broker API / Exchange Execution) is OFF by default. Market data API keys are strictly isolated as read-only and cannot execute transactions. Type{' '}
              <code className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[11px]">
                ENABLE_LIVE_GATEWAY
              </code>{' '}
              to unlock the Live Gateway readiness panel.
            </p>
            <input
              type="text"
              value={confirmPhrase}
              onChange={(e) => setConfirmPhrase(e.target.value)}
              placeholder="ENABLE_LIVE_GATEWAY"
              className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white"
            />
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setShowGatewayModal(false)}
                className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                onClick={async () => {
                  await onToggleLiveGateway(true, confirmPhrase);
                  setShowGatewayModal(false);
                  onModeChange('LIVE_GATEWAY');
                }}
                disabled={confirmPhrase !== 'ENABLE_LIVE_GATEWAY'}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-rose-500 text-white disabled:opacity-40"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>Confirm & Arm Gateway</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
