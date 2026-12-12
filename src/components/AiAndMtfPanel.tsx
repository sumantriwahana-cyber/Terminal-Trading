import React, { useState } from 'react';
import { Brain, Layers, RefreshCw, Send, Target } from 'lucide-react';
import type {
  AiAnalysisResult,
  MtfRow,
  SymbolSpec,
  Timeframe,
  TrendClassification,
} from '../types/trading.ts';

interface AiAndMtfPanelProps {
  symbolSpec: SymbolSpec;
  timeframe: Timeframe;
  aiAnalysis: AiAnalysisResult | null;
  aiLoading: boolean;
  onRunAiAnalysis: (includeLlm: boolean) => void;
  mtfRows: MtfRow[];
  mtfComposite: number;
  mtfLoading: boolean;
  onRefreshMtf: () => void;
  onPlotLevels: (entry: number | null, sl: number | null, tp: number | null) => void;
  onSendToTicket: (side: 'BUY' | 'SELL', sl: number | null, tp: number | null) => void;
}

const trendBadgeColor = (trend: TrendClassification) => {
  if (trend === 'Strong Bullish') return 'text-emerald-500';
  if (trend === 'Bullish') return 'text-emerald-400';
  if (trend === 'Strong Bearish') return 'text-rose-500';
  if (trend === 'Bearish') return 'text-rose-400';
  return 'text-slate-400';
};

export const AiAndMtfPanel: React.FC<AiAndMtfPanelProps> = ({
  symbolSpec,
  timeframe,
  aiAnalysis,
  aiLoading,
  onRunAiAnalysis,
  mtfRows,
  mtfComposite,
  mtfLoading,
  onRefreshMtf,
  onPlotLevels,
  onSendToTicket,
}) => {
  const [tab, setTab] = useState<'AI' | 'MTF'>('AI');

  const signalColor =
    aiAnalysis?.signal === 'BUY'
      ? 'text-emerald-500'
      : aiAnalysis?.signal === 'SELL'
        ? 'text-rose-500'
        : 'text-amber-500';

  return (
    <section className="flex flex-col border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0B0F17] rounded-xl overflow-hidden h-full">
      {/* Header Tabs */}
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-slate-200 dark:border-slate-800/80 bg-slate-50/70 dark:bg-[#0E131E]">
        <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-200/70 dark:bg-slate-900">
          <button
            onClick={() => setTab('AI')}
            className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              tab === 'AI'
                ? 'bg-white dark:bg-sky-500/20 text-slate-900 dark:text-sky-300 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            <Brain className="w-3.5 h-3.5" />
            <span>AI Analysis</span>
          </button>
          <button
            onClick={() => setTab('MTF')}
            className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              tab === 'MTF'
                ? 'bg-white dark:bg-sky-500/20 text-slate-900 dark:text-sky-300 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>MTF Matrix</span>
          </button>
        </div>

        <button
          onClick={() => (tab === 'AI' ? onRunAiAnalysis(true) : onRefreshMtf())}
          disabled={tab === 'AI' ? aiLoading : mtfLoading}
          className="flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md bg-sky-500 text-white hover:bg-sky-600 disabled:opacity-50 transition-colors whitespace-nowrap"
        >
          <RefreshCw className={`w-3 h-3 ${(tab === 'AI' ? aiLoading : mtfLoading) ? 'animate-spin' : ''}`} />
          <span>{tab === 'AI' ? 'Run AI Brief' : 'Sync MTF'}</span>
        </button>
      </div>

      {/* Tab Body */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3 text-xs">
        {tab === 'AI' ? (
          aiAnalysis ? (
            <>
              {/* Signal Summary Header */}
              <div className="flex items-baseline justify-between pb-2.5 border-b border-slate-100 dark:border-slate-800/70">
                <div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {aiAnalysis.symbol} · {timeframe} · {aiAnalysis.marketRegime}
                  </div>
                  <div className="flex items-baseline gap-2.5 mt-0.5">
                    <span className={`text-xl font-bold tracking-tight ${signalColor}`}>
                      {aiAnalysis.signal}
                    </span>
                    <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {aiAnalysis.confidenceScore}% confidence
                    </span>
                    <span className="text-slate-400">·</span>
                    <span className="text-slate-500">{aiAnalysis.signalStrength}</span>
                  </div>
                </div>
                <div className="text-right font-mono tabular-nums">
                  <div className={`font-semibold ${trendBadgeColor(aiAnalysis.trendDirection)}`}>
                    {aiAnalysis.trendDirection}
                  </div>
                  <div className="text-[10px] text-slate-400">
                    {new Date(aiAnalysis.analysisTimestamp).toISOString().slice(11, 19)} UTC
                  </div>
                </div>
              </div>

              {aiAnalysis.blockedReason && (
                <div className="p-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-300 text-[11px]">
                  {aiAnalysis.blockedReason}
                </div>
              )}

              {/* Trade Reference Levels */}
              <div className="grid grid-cols-2 gap-x-4 gap-y-2 py-1 font-mono tabular-nums">
                <div className="flex justify-between">
                  <span className="text-slate-500">Entry Ref</span>
                  <span className="text-slate-900 dark:text-white font-semibold">
                    {aiAnalysis.entryRef !== null ? aiAnalysis.entryRef.toFixed(symbolSpec.digits) : '--'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">R:R Ratio</span>
                  <span className="text-slate-900 dark:text-white font-semibold">
                    {aiAnalysis.riskRewardRatio ? `1:${aiAnalysis.riskRewardRatio}` : '--'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Stop Loss</span>
                  <span className="text-rose-500 font-semibold">
                    {aiAnalysis.slRef !== null ? aiAnalysis.slRef.toFixed(symbolSpec.digits) : '--'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Take Profit</span>
                  <span className="text-emerald-500 font-semibold">
                    {aiAnalysis.tpRef !== null ? aiAnalysis.tpRef.toFixed(symbolSpec.digits) : '--'}
                  </span>
                </div>
                <div className="flex justify-between col-span-2 pt-1 border-t border-slate-100 dark:border-slate-800/60">
                  <span className="text-slate-500">Invalidation Level</span>
                  <span className="text-amber-500">
                    {aiAnalysis.invalidationLevel !== null
                      ? aiAnalysis.invalidationLevel.toFixed(symbolSpec.digits)
                      : '--'}
                  </span>
                </div>
              </div>

              {/* Action Buttons when Entry/SL/TP exist */}
              {aiAnalysis.signal !== 'WAIT' && aiAnalysis.entryRef !== null && (
                <div className="flex items-center gap-2">
                  <button
                    onClick={() =>
                      onPlotLevels(aiAnalysis.entryRef, aiAnalysis.slRef, aiAnalysis.tpRef)
                    }
                    className="flex-1 flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-sky-500 text-slate-700 dark:text-slate-200 transition-colors"
                  >
                    <Target className="w-3.5 h-3.5 text-sky-500" />
                    <span>Plot on Chart</span>
                  </button>
                  <button
                    onClick={() =>
                      onSendToTicket(
                        aiAnalysis.signal as 'BUY' | 'SELL',
                        aiAnalysis.slRef,
                        aiAnalysis.tpRef
                      )
                    }
                    className="flex-1 flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-900 dark:bg-sky-500 text-white hover:opacity-90 transition-opacity"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Load Ticket</span>
                  </button>
                </div>
              )}

              {/* Support & Resistance */}
              {(aiAnalysis.supportLevels.length > 0 || aiAnalysis.resistanceLevels.length > 0) && (
                <div className="grid grid-cols-2 gap-3 py-2 border-y border-slate-100 dark:border-slate-800/70 font-mono tabular-nums text-[11px]">
                  <div>
                    <div className="text-slate-500 mb-1">Support Zones</div>
                    {aiAnalysis.supportLevels.length > 0 ? (
                      aiAnalysis.supportLevels.map((lv, idx) => (
                        <div key={idx} className="text-emerald-500">
                          S{idx + 1}: {lv.toFixed(symbolSpec.digits)}
                        </div>
                      ))
                    ) : (
                      <div className="text-slate-400">None near price</div>
                    )}
                  </div>
                  <div>
                    <div className="text-slate-500 mb-1">Resistance Zones</div>
                    {aiAnalysis.resistanceLevels.length > 0 ? (
                      aiAnalysis.resistanceLevels.map((lv, idx) => (
                        <div key={idx} className="text-rose-500">
                          R{idx + 1}: {lv.toFixed(symbolSpec.digits)}
                        </div>
                      ))
                    ) : (
                      <div className="text-slate-400">None near price</div>
                    )}
                  </div>
                </div>
              )}

              {/* LLM Explanation */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                  <span>AI Market Commentary</span>
                  <span className="font-mono text-[10px] text-slate-400">
                    {aiAnalysis.llmProviderStatus}
                  </span>
                </div>
                {aiAnalysis.llmExplanation ? (
                  <p className="text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
                    {aiAnalysis.llmExplanation}
                  </p>
                ) : aiAnalysis.llmError ? (
                  <p className="text-[11px] text-amber-500">{aiAnalysis.llmError}</p>
                ) : (
                  <p className="text-[11px] text-slate-400">
                    Click "Run AI Brief" to synthesize technical, statistical, and regime data with the server LLM engine.
                  </p>
                )}
              </div>

              {/* Supporting Quantitative Indicators */}
              <div className="space-y-1 pt-1 border-t border-slate-100 dark:border-slate-800/70">
                <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                  Quantitative Factors
                </div>
                <div className="divide-y divide-slate-100 dark:divide-slate-800/50">
                  {aiAnalysis.supportingIndicators.map((ind) => (
                    <div
                      key={ind.name}
                      className="flex items-center justify-between py-1 text-[11px]"
                    >
                      <span className="text-slate-500">{ind.name}</span>
                      <div className="flex items-center gap-2 font-mono tabular-nums">
                        <span className="text-slate-800 dark:text-slate-200">{ind.value}</span>
                        <span
                          className={
                            ind.bias === 'Bullish'
                              ? 'text-emerald-500'
                              : ind.bias === 'Bearish'
                                ? 'text-rose-500'
                                : 'text-slate-400'
                          }
                        >
                          {ind.bias}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="text-[10px] text-slate-400 leading-relaxed pt-1">
                {aiAnalysis.historicalCalibrationNote}
              </div>
            </>
          ) : (
            <div className="py-10 text-center text-slate-400">
              Select an active instrument to compute AI & quantitative signals.
            </div>
          )
        ) : (
          /* MTF MATRIX TAB */
          <div className="space-y-3">
            <div className="flex items-baseline justify-between pb-2 border-b border-slate-100 dark:border-slate-800/70">
              <div>
                <div className="text-[11px] text-slate-500">Closed-Candle MTF Confluence</div>
                <div className="text-sm font-semibold text-slate-900 dark:text-white">
                  {symbolSpec.id} · M1 to W1
                </div>
              </div>
              <div className="text-right font-mono tabular-nums">
                <div className="text-xs text-slate-500">Net Score</div>
                <div
                  className={`text-base font-bold ${
                    mtfComposite >= 18
                      ? 'text-emerald-500'
                      : mtfComposite <= -18
                        ? 'text-rose-500'
                        : 'text-slate-400'
                  }`}
                >
                  {mtfComposite > 0 ? '+' : ''}
                  {mtfComposite}
                </div>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-[11px] font-mono tabular-nums">
                <thead>
                  <tr className="text-slate-400 border-b border-slate-200 dark:border-slate-800 text-left">
                    <th className="py-1.5 font-medium">TF</th>
                    <th className="py-1.5 font-medium">Trend</th>
                    <th className="py-1.5 font-medium text-right">RSI</th>
                    <th className="py-1.5 font-medium text-right">ADX</th>
                    <th className="py-1.5 font-medium text-right">Score</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                  {mtfRows.map((row) => (
                    <tr key={row.timeframe} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                      <td className="py-1.5 font-semibold text-slate-900 dark:text-white">
                        {row.timeframe}
                      </td>
                      <td className={`py-1.5 font-sans font-medium ${trendBadgeColor(row.trend)}`}>
                        {row.dataStatus === 'NOT_CONFIGURED' ? 'Not Configured' : row.trend}
                      </td>
                      <td className="py-1.5 text-right text-slate-600 dark:text-slate-300">
                        {row.rsi !== null ? row.rsi.toFixed(1) : '--'}
                      </td>
                      <td className="py-1.5 text-right text-slate-600 dark:text-slate-300">
                        {row.adx !== null ? row.adx.toFixed(1) : '--'}
                      </td>
                      <td
                        className={`py-1.5 text-right font-semibold ${
                          row.score > 15
                            ? 'text-emerald-500'
                            : row.score < -15
                              ? 'text-rose-500'
                              : 'text-slate-400'
                        }`}
                      >
                        {row.score > 0 ? `+${row.score}` : row.score}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-[10px] text-slate-400 leading-relaxed">
              Uses closed-candle EMA (8, 13, 21, 50, 200), EMA slope, ATR, ADX, RSI, and MACD to prevent signal repainting.
            </p>
          </div>
        )}
      </div>
    </section>
  );
};
