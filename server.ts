import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { WebSocketServer, WebSocket } from 'ws';
import { CORE_SYMBOLS } from './src/data/symbols.ts';
import type {
  ChartDrawing,
  DemoOrder,
  DemoPosition,
  MtfRow,
  OrderSide,
  OrderType,
  ProviderId,
  Timeframe,
} from './src/types/trading.ts';
import {
  analyzeSingleTimeframe,
  buildQuantitativeAiAnalysis,
} from './src/lib/analysisEngine.ts';
import { loadVaultSecrets, maskSecret, saveVaultSecrets } from './server/cryptoVault.ts';
import { getState, persistState } from './server/store.ts';
import {
  BinanceStreamManager,
  fetchBinanceOrderBook,
  fetchBinanceRecentTrades,
  searchBinancePairs,
  testBinanceConnection,
} from './server/providers/binanceAdapter.ts';
import { testExternalProvider } from './server/providers/externalAdapters.ts';
import {
  fetchCandlesForSymbol,
  getCachedQuotes,
  getCachedScannerResults,
  getProviderStatuses,
  injectExternalQuotes,
  refreshWatchlistQuotes,
  resolveSymbolSpec,
  runMarketScannerBatch,
  updateQuoteFromTick,
} from './server/marketEngine.ts';
import {
  runCanadeskYahooFinance,
  testApifyConnection,
} from './server/providers/apifyAdapter.ts';
import { testYahooConnection } from './server/providers/yahooAdapter.ts';
import { generateAiMarketExplanation } from './server/aiEngine.ts';
import {
  dispatchNotification,
  getNotificationCredentials,
  validateDiscordWebhookUrl,
} from './server/notificationService.ts';
import { runHistoricalBacktest, type BacktestStrategy } from './server/backtestService.ts';

const PORT = Number(process.env.PORT || 3000);

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws/market' });

  const broadcast = (payload: unknown) => {
    const raw = JSON.stringify(payload);
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(raw);
      }
    }
  };

  // Evaluate Price Alerts and Demo SL/TP on incoming real ticks
  const handleLivePriceTriggers = (symbol: string, price: number) => {
    const st = getState();
    let changed = false;

    for (const alert of st.alerts) {
      if (!alert.active || alert.symbol !== symbol) continue;
      const hit =
        (alert.condition === 'ABOVE' && price >= alert.targetPrice) ||
        (alert.condition === 'BELOW' && price <= alert.targetPrice);
      if (hit) {
        alert.active = false;
        alert.triggeredAt = Date.now();
        changed = true;
        broadcast({ type: 'ALERT_TRIGGERED', alert, price });
        if (st.notificationConfig.notifyOnPriceAlerts) {
          void dispatchNotification({
            eventType: 'PRICE_ALERT',
            symbol,
            title: `Price Alert: ${symbol}`,
            message: `${symbol} crossed ${alert.condition} ${alert.targetPrice} (Live: ${price})`,
          });
        }
      }
    }

    // Check Demo Position SL / TP
    const spec = resolveSymbolSpec(symbol);
    const remaining: DemoPosition[] = [];
    for (const pos of st.demoAccount.positions) {
      if (pos.symbol !== symbol) {
        remaining.push(pos);
        continue;
      }
      let closeReason: 'STOP_LOSS' | 'TAKE_PROFIT' | null = null;
      if (pos.side === 'BUY') {
        if (pos.stopLoss !== null && price <= pos.stopLoss) closeReason = 'STOP_LOSS';
        else if (pos.takeProfit !== null && price >= pos.takeProfit) closeReason = 'TAKE_PROFIT';
      } else {
        if (pos.stopLoss !== null && price >= pos.stopLoss) closeReason = 'STOP_LOSS';
        else if (pos.takeProfit !== null && price <= pos.takeProfit) closeReason = 'TAKE_PROFIT';
      }

      if (closeReason) {
        const diff = pos.side === 'BUY' ? price - pos.openPrice : pos.openPrice - price;
        const grossPnl = diff * pos.lots * spec.contractSize;
        const netPnl = grossPnl - pos.commission + pos.swap;
        st.demoAccount.balance = Number((st.demoAccount.balance + netPnl).toFixed(2));
        st.demoAccount.history.unshift({
          id: pos.id,
          symbol: pos.symbol,
          side: pos.side,
          lots: pos.lots,
          openPrice: pos.openPrice,
          closePrice: price,
          commission: pos.commission,
          swap: pos.swap,
          realizedPnl: Number(netPnl.toFixed(2)),
          closeReason,
          openedAt: pos.openedAt,
          closedAt: Date.now(),
        });
        changed = true;
        broadcast({ type: 'DEMO_UPDATED', demoAccount: st.demoAccount });
      } else {
        remaining.push(pos);
      }
    }
    st.demoAccount.positions = remaining;
    if (changed) persistState();
  };

  // Start real Binance WebSocket stream
  const initialBinancePairs = CORE_SYMBOLS.filter((s) => s.providers.binance).map((s) => ({
    canonical: s.id,
    binance: s.providers.binance as string,
  }));

  const binanceStream = new BinanceStreamManager(initialBinancePairs, (tick) => {
    const quote = updateQuoteFromTick(
      tick.canonicalSymbol,
      tick.price,
      tick.bid,
      tick.ask,
      tick.sourceTimestamp
    );
    broadcast({ type: 'QUOTE', quote });
    if (tick.type === 'KLINE' && tick.candle) {
      broadcast({
        type: 'KLINE',
        symbol: tick.canonicalSymbol,
        timeframe: tick.timeframe,
        candle: tick.candle,
        provider: tick.provider,
        sourceTimestamp: tick.sourceTimestamp,
      });
    }
    handleLivePriceTriggers(tick.canonicalSymbol, tick.price);
  });
  binanceStream.start();

  // Periodic background quote refresh & scanner cycle
  void refreshWatchlistQuotes();
  setInterval(() => {
    void refreshWatchlistQuotes().then((quotes) => {
      broadcast({ type: 'QUOTES_BATCH', quotes });
    });
  }, 15_000);

  wss.on('connection', (socket) => {
    socket.send(
      JSON.stringify({
        type: 'INIT',
        quotes: getCachedQuotes(),
        timestamp: Date.now(),
      })
    );
  });

  // ---- API ROUTES ----
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, timestamp: Date.now() });
  });

  app.get('/api/bootstrap', async (_req, res) => {
    const st = getState();
    const quotes = getCachedQuotes();
    const notifCreds = getNotificationCredentials();
    res.json({
      watchlist: st.watchlist,
      favorites: st.favorites,
      alerts: st.alerts,
      drawings: st.drawings,
      quotes,
      providers: getProviderStatuses(),
      routing: st.routing,
      demoAccount: st.demoAccount,
      liveGatewayEnabled: st.liveGatewayEnabled,
      notifications: {
        config: st.notificationConfig,
        telegramConfigured: Boolean(notifCreds.telegramBotToken && notifCreds.telegramChatId),
        discordConfigured: Boolean(notifCreds.discordWebhookUrl),
        maskedTelegramToken: maskSecret(notifCreds.telegramBotToken ?? undefined),
        maskedDiscordUrl: maskSecret(notifCreds.discordWebhookUrl ?? undefined),
        logs: st.notificationLogs,
      },
      geminiConfigured: Boolean(
        process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'
      ),
    });
  });

  app.get('/api/market/quotes', async (_req, res) => {
    const quotes = await refreshWatchlistQuotes();
    res.json({ quotes });
  });

  app.get('/api/market/candles', async (req, res) => {
    const symbol = String(req.query.symbol || 'BTCUSDT').toUpperCase();
    const timeframe = (String(req.query.timeframe || 'M15') as Timeframe) || 'M15';
    const limit = Math.min(500, Math.max(30, Number(req.query.limit || 260)));
    const feed = await fetchCandlesForSymbol(symbol, timeframe, limit);
    res.json(feed);
  });

  app.get('/api/market/depth', async (req, res) => {
    const symbol = String(req.query.symbol || 'BTCUSDT').toUpperCase();
    const spec = resolveSymbolSpec(symbol);
    if (!spec.providers.binance) {
      res.json({ orderBook: null, trades: [], supported: false });
      return;
    }
    const [orderBook, trades] = await Promise.all([
      fetchBinanceOrderBook(spec.id, spec.providers.binance, 14),
      fetchBinanceRecentTrades(spec.providers.binance, 20),
    ]);
    res.json({ orderBook, trades, supported: true });
  });

  app.get('/api/market/search', async (req, res) => {
    const q = String(req.query.q || '').trim();
    if (!q) {
      res.json({ results: CORE_SYMBOLS.map((s) => ({ symbol: s.id, name: s.displayName, category: s.category })) });
      return;
    }
    const localMatches = CORE_SYMBOLS.filter(
      (s) => s.id.includes(q.toUpperCase()) || s.displayName.toUpperCase().includes(q.toUpperCase())
    ).map((s) => ({ symbol: s.id, name: s.displayName, category: s.category }));

    let binanceMatches: Array<{ symbol: string; name: string; category: 'CRYPTO' }> = [];
    try {
      const pairs = await searchBinancePairs(q);
      binanceMatches = pairs.map((p) => ({
        symbol: p.symbol,
        name: `${p.base} / ${p.quote} (Binance)`,
        category: 'CRYPTO' as const,
      }));
    } catch {
      // ignore if offline
    }

    const seen = new Set(localMatches.map((m) => m.symbol));
    const combined: Array<{ symbol: string; name: string; category: string }> = [...localMatches];
    for (const b of binanceMatches) {
      if (!seen.has(b.symbol)) {
        seen.add(b.symbol);
        combined.push(b);
      }
    }
    res.json({ results: combined.slice(0, 30) });
  });

  app.post('/api/watchlist', (req, res) => {
    const { action, symbol } = req.body as { action?: string; symbol?: string };
    const clean = String(symbol || '').toUpperCase().trim();
    if (!clean) {
      res.status(400).json({ error: 'Symbol is required' });
      return;
    }
    const st = getState();
    if (action === 'add' && !st.watchlist.includes(clean)) {
      st.watchlist.unshift(clean);
      const spec = resolveSymbolSpec(clean);
      if (spec.providers.binance) {
        binanceStream.addSymbol(spec.id, spec.providers.binance);
      }
    } else if (action === 'remove') {
      st.watchlist = st.watchlist.filter((s) => s !== clean);
      st.favorites = st.favorites.filter((s) => s !== clean);
    } else if (action === 'toggle_favorite') {
      if (st.favorites.includes(clean)) {
        st.favorites = st.favorites.filter((s) => s !== clean);
      } else {
        st.favorites.push(clean);
      }
    }
    persistState();
    res.json({ watchlist: st.watchlist, favorites: st.favorites });
  });

  app.post('/api/alerts', (req, res) => {
    const { symbol, targetPrice, condition, note } = req.body as {
      symbol?: string;
      targetPrice?: number;
      condition?: 'ABOVE' | 'BELOW';
      note?: string;
    };
    const clean = String(symbol || '').toUpperCase().trim();
    const price = Number(targetPrice);
    if (!clean || !Number.isFinite(price) || price <= 0) {
      res.status(400).json({ error: 'Valid symbol and targetPrice required' });
      return;
    }
    const st = getState();
    const alert = {
      id: `al-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      symbol: clean,
      targetPrice: price,
      condition: condition === 'BELOW' ? ('BELOW' as const) : ('ABOVE' as const),
      active: true,
      triggeredAt: null,
      createdAt: Date.now(),
      note: note ? String(note).slice(0, 80) : undefined,
    };
    st.alerts.unshift(alert);
    persistState();
    res.json({ alerts: st.alerts, alert });
  });

  app.delete('/api/alerts/:id', (req, res) => {
    const st = getState();
    st.alerts = st.alerts.filter((a) => a.id !== req.params.id);
    persistState();
    res.json({ alerts: st.alerts });
  });

  app.post('/api/drawings', (req, res) => {
    const drawing = req.body as ChartDrawing;
    if (!drawing || !drawing.symbol || !drawing.type || !drawing.p1) {
      res.status(400).json({ error: 'Invalid drawing payload' });
      return;
    }
    const st = getState();
    const record: ChartDrawing = {
      ...drawing,
      id: drawing.id || `dr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    };
    st.drawings = [record, ...st.drawings.filter((d) => d.id !== record.id)];
    persistState();
    res.json({ drawings: st.drawings });
  });

  app.delete('/api/drawings/:id', (req, res) => {
    const st = getState();
    if (req.params.id === 'all') {
      const sym = String(req.query.symbol || '').toUpperCase();
      st.drawings = sym ? st.drawings.filter((d) => d.symbol !== sym) : [];
    } else {
      st.drawings = st.drawings.filter((d) => d.id !== req.params.id);
    }
    persistState();
    res.json({ drawings: st.drawings });
  });

  app.get('/api/mtf', async (req, res) => {
    const symbol = String(req.query.symbol || 'BTCUSDT').toUpperCase();
    const tfs: Timeframe[] = ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1', 'W1'];
    const rows: MtfRow[] = await Promise.all(
      tfs.map(async (tf) => {
        const feed = await fetchCandlesForSymbol(symbol, tf, 220);
        return analyzeSingleTimeframe(feed.candles, tf, feed.dataStatus);
      })
    );
    const avgScore = Math.round(rows.reduce((s, r) => s + r.score, 0) / rows.length);
    res.json({ symbol, rows, compositeScore: avgScore });
  });

  app.post('/api/ai/analyze', async (req, res) => {
    const symbol = String(req.body.symbol || 'BTCUSDT').toUpperCase();
    const timeframe = (String(req.body.timeframe || 'M15') as Timeframe) || 'M15';
    const includeLlm = Boolean(req.body.includeLlm);

    const spec = resolveSymbolSpec(symbol);
    const [feed, mtfRows] = await Promise.all([
      fetchCandlesForSymbol(spec.id, timeframe, 250),
      Promise.all(
        (['M15', 'H1', 'H4', 'D1'] as Timeframe[]).map(async (tf) => {
          const f = await fetchCandlesForSymbol(spec.id, tf, 150);
          return analyzeSingleTimeframe(f.candles, tf, f.dataStatus);
        })
      ),
    ]);

    const quant = buildQuantitativeAiAnalysis({
      symbol: spec,
      timeframe,
      candles: feed.candles,
      provider: feed.provider,
      dataStatus: feed.dataStatus,
      mtfRows,
    });

    if (includeLlm && !quant.blockedReason) {
      try {
        const llm = await generateAiMarketExplanation(quant);
        quant.llmExplanation = `${llm.explanation} Key risks: ${llm.keyRisks.join('; ')}. Execution: ${llm.executionNotes}`;
        quant.llmProviderStatus = 'READY';

        const st = getState();
        if (
          st.notificationConfig.notifyOnAiSignals &&
          quant.signal !== 'WAIT' &&
          quant.confidenceScore >= st.notificationConfig.minAiConfidence
        ) {
          void dispatchNotification({
            eventType: 'AI_SIGNAL',
            symbol: quant.symbol,
            title: `AI Signal: ${quant.signal} ${quant.symbol} (${quant.timeframe})`,
            message: `Confidence: ${quant.confidenceScore}% | Entry: ${quant.entryRef} | SL: ${quant.slRef} | TP: ${quant.tpRef} | Regime: ${quant.marketRegime}`,
          });
        }
      } catch (err) {
        quant.llmProviderStatus = 'ERROR';
        quant.llmError = err instanceof Error ? err.message : 'Gemini API call failed';
      }
    }

    res.json(quant);
  });

  app.get('/api/scanner', async (_req, res) => {
    const cached = getCachedScannerResults();
    if (cached.length > 0) {
      res.json({ results: cached });
      return;
    }
    const fresh = await runMarketScannerBatch();
    res.json({ results: fresh });
  });

  app.post('/api/scanner/run', async (_req, res) => {
    const fresh = await runMarketScannerBatch();
    res.json({ results: fresh });
  });

  // ---- PROVIDER MANAGER ----
  app.get('/api/providers', (_req, res) => {
    const st = getState();
    res.json({ providers: getProviderStatuses(), routing: st.routing });
  });

  app.post('/api/providers/:id/config', (req, res) => {
    const id = req.params.id as ProviderId;
    const st = getState();
    if (!st.providerRecords[id]) {
      res.status(404).json({ error: 'Provider not found' });
      return;
    }
    const { enabled, apiKey, apiSecret } = req.body as {
      enabled?: boolean;
      apiKey?: string;
      apiSecret?: string;
    };

    if (typeof enabled === 'boolean') {
      st.providerRecords[id].enabled = enabled;
      if (id === 'binance') {
        if (enabled) binanceStream.start();
        else binanceStream.stop();
      }
    }

    if (typeof apiKey === 'string') {
      if (id === 'twelvedata') saveVaultSecrets({ twelvedataApiKey: apiKey });
      if (id === 'alphavantage') saveVaultSecrets({ alphavantageApiKey: apiKey });
      if (id === 'finnhub') saveVaultSecrets({ finnhubApiKey: apiKey });
      if (id === 'oanda') saveVaultSecrets({ oandaApiKey: apiKey });
      if (id === 'apify') saveVaultSecrets({ apifyToken: apiKey });
    }
    if (typeof apiSecret === 'string' && id === 'oanda') {
      saveVaultSecrets({ oandaAccountId: apiSecret });
    }

    persistState();
    res.json({ providers: getProviderStatuses(), routing: st.routing });
  });

  app.post('/api/providers/:id/test', async (req, res) => {
    const id = req.params.id as ProviderId;
    const result =
      id === 'binance'
        ? await testBinanceConnection()
        : id === 'yahoo'
          ? await testYahooConnection()
          : id === 'apify'
            ? await testApifyConnection()
            : await testExternalProvider(id as Exclude<ProviderId, 'binance' | 'yahoo'>);
    persistState();
    res.json({ ...result, providers: getProviderStatuses() });
  });

  app.post('/api/providers/apify/yahoo-finance', async (req, res) => {
    try {
      const { tickers, period, interval, process: proc } = req.body as {
        tickers?: string[];
        period?: string;
        interval?: string;
        process?: 'gh' | 'gd' | 'gt' | 'gs' | 'gf';
      };
      const cleanTickers = Array.isArray(tickers) ? tickers : ['MSFT', 'AMZN'];
      const result = await runCanadeskYahooFinance({
        process: proc || 'gh',
        tickers: cleanTickers,
        period: period || '1y',
        interval: interval || '1d',
      });

      const st = getState();
      for (const sym of result.tickersRequested) {
        if (!st.watchlist.includes(sym)) {
          st.watchlist.unshift(sym);
        }
      }
      injectExternalQuotes(Object.values(result.quotesByTicker));
      persistState();
      broadcast({ type: 'QUOTES_BATCH', quotes: getCachedQuotes() });

      res.json({
        ...result,
        providers: getProviderStatuses(),
        watchlist: st.watchlist,
        quotes: getCachedQuotes(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Apify actor run failed';
      res.status(msg === 'NOT_CONFIGURED' ? 400 : 500).json({
        error:
          msg === 'NOT_CONFIGURED'
            ? 'APIFY_TOKEN is not configured. Add your token in Providers or Settings > Secrets (from console.apify.com/settings/integrations).'
            : msg,
      });
    }
  });

  app.post('/api/providers/routing', (req, res) => {
    const st = getState();
    const { primaryByCategory, secondaryByCategory, autoFailover, manualSymbolOverride } = req.body;
    if (primaryByCategory) st.routing.primaryByCategory = primaryByCategory;
    if (secondaryByCategory) st.routing.secondaryByCategory = secondaryByCategory;
    if (typeof autoFailover === 'boolean') st.routing.autoFailover = autoFailover;
    if (manualSymbolOverride) st.routing.manualSymbolOverride = manualSymbolOverride;
    persistState();
    res.json({ routing: st.routing });
  });

  // ---- TELEGRAM & DISCORD NOTIFICATIONS ----
  app.post('/api/notifications/config', (req, res) => {
    const st = getState();
    const {
      telegramEnabled,
      discordEnabled,
      notifyOnPriceAlerts,
      notifyOnAiSignals,
      minAiConfidence,
      telegramBotToken,
      telegramChatId,
      discordWebhookUrl,
    } = req.body as Record<string, unknown>;

    if (typeof discordWebhookUrl === 'string' && discordWebhookUrl.trim().length > 0) {
      if (!validateDiscordWebhookUrl(discordWebhookUrl)) {
        res.status(400).json({
          error: 'Invalid Discord Webhook URL. Must begin with https://discord.com/api/webhooks/',
        });
        return;
      }
    }

    saveVaultSecrets({
      telegramBotToken: typeof telegramBotToken === 'string' ? telegramBotToken : undefined,
      telegramChatId: typeof telegramChatId === 'string' ? telegramChatId : undefined,
      discordWebhookUrl: typeof discordWebhookUrl === 'string' ? discordWebhookUrl : undefined,
    });

    if (typeof telegramEnabled === 'boolean') st.notificationConfig.telegramEnabled = telegramEnabled;
    if (typeof discordEnabled === 'boolean') st.notificationConfig.discordEnabled = discordEnabled;
    if (typeof notifyOnPriceAlerts === 'boolean') st.notificationConfig.notifyOnPriceAlerts = notifyOnPriceAlerts;
    if (typeof notifyOnAiSignals === 'boolean') st.notificationConfig.notifyOnAiSignals = notifyOnAiSignals;
    if (typeof minAiConfidence === 'number') st.notificationConfig.minAiConfidence = minAiConfidence;
    persistState();

    const creds = getNotificationCredentials();
    res.json({
      config: st.notificationConfig,
      telegramConfigured: Boolean(creds.telegramBotToken && creds.telegramChatId),
      discordConfigured: Boolean(creds.discordWebhookUrl),
      maskedTelegramToken: maskSecret(creds.telegramBotToken ?? undefined),
      maskedDiscordUrl: maskSecret(creds.discordWebhookUrl ?? undefined),
      logs: st.notificationLogs,
    });
  });

  app.post('/api/notifications/test', async (req, res) => {
    const { channel } = req.body as { channel?: 'TELEGRAM' | 'DISCORD' };
    if (!channel) {
      res.status(400).json({ error: 'Channel TELEGRAM or DISCORD required' });
      return;
    }
    const out = await dispatchNotification({
      eventType: 'TEST',
      symbol: 'SYSTEM',
      title: 'QUANTUM Terminal Connection Test',
      message: `Notification dispatch verified at ${new Date().toISOString()} UTC.`,
      channels: [channel],
    });
    res.json({ ...out, logs: getState().notificationLogs });
  });

  // ---- HISTORICAL BACKTESTING ENGINE ----
  app.post('/api/backtest/run', async (req, res) => {
    try {
      const symbol = String(req.body.symbol || 'BTCUSDT').toUpperCase();
      const timeframe = (String(req.body.timeframe || 'H1') as Timeframe) || 'H1';
      const strategy = (String(req.body.strategy || 'EMA_CROSS_RSI') as BacktestStrategy) || 'EMA_CROSS_RSI';
      const initialCapital = Math.max(100, Number(req.body.initialCapital || 10000));
      const riskPerTradePct = Math.min(10, Math.max(0.1, Number(req.body.riskPerTradePct || 1)));

      const result = await runHistoricalBacktest({
        symbol,
        timeframe,
        strategy,
        initialCapital,
        riskPerTradePct,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Backtest execution failed',
      });
    }
  });

  // ---- DEMO TRADING ENGINE ----
  app.post('/api/demo/order', (req, res) => {
    const st = getState();
    const { symbol, side, type, lots, price, stopLoss, takeProfit } = req.body as {
      symbol?: string;
      side?: OrderSide;
      type?: OrderType;
      lots?: number;
      price?: number;
      stopLoss?: number | null;
      takeProfit?: number | null;
    };
    const clean = String(symbol || '').toUpperCase().trim();
    const spec = resolveSymbolSpec(clean);
    const quote = getCachedQuotes().find((q) => q.symbol === clean);

    const parsedLots = Number(lots);
    if (!clean || !side || !Number.isFinite(parsedLots) || parsedLots <= 0) {
      res.status(400).json({ error: 'Valid symbol, side, and lots required' });
      return;
    }

    const orderType: OrderType = type || 'MARKET';
    if (orderType === 'MARKET') {
      if (!quote || quote.price === null || quote.dataStatus === 'NOT_CONFIGURED') {
        res.status(400).json({ error: `Cannot execute MARKET order without live price for ${clean}` });
        return;
      }
      const basePrice =
        side === 'BUY'
          ? quote.ask ?? quote.price
          : quote.bid ?? quote.price;
      const slip = st.demoAccount.simSlippagePips * spec.pipSize;
      const fillPrice = Number(
        (side === 'BUY' ? basePrice + slip : basePrice - slip).toFixed(spec.digits)
      );
      const commission = Number((parsedLots * spec.commissionPerLot).toFixed(2));
      const pos: DemoPosition = {
        id: `pos-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        symbol: clean,
        side,
        lots: parsedLots,
        openPrice: fillPrice,
        stopLoss: stopLoss && Number.isFinite(stopLoss) ? Number(stopLoss) : null,
        takeProfit: takeProfit && Number.isFinite(takeProfit) ? Number(takeProfit) : null,
        commission,
        swap: 0,
        slippageApplied: slip,
        openedAt: Date.now(),
        provider: quote.provider,
      };
      st.demoAccount.positions.unshift(pos);
      persistState();
      res.json({ demoAccount: st.demoAccount, position: pos });
      return;
    }

    const reqPrice = Number(price);
    if (!Number.isFinite(reqPrice) || reqPrice <= 0) {
      res.status(400).json({ error: 'Pending order requires valid target price' });
      return;
    }
    const order: DemoOrder = {
      id: `ord-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      symbol: clean,
      side,
      type: orderType,
      lots: parsedLots,
      requestedPrice: reqPrice,
      stopLoss: stopLoss && Number.isFinite(stopLoss) ? Number(stopLoss) : null,
      takeProfit: takeProfit && Number.isFinite(takeProfit) ? Number(takeProfit) : null,
      status: 'PENDING',
      createdAt: Date.now(),
    };
    st.demoAccount.orders.unshift(order);
    persistState();
    res.json({ demoAccount: st.demoAccount, order });
  });

  app.post('/api/demo/positions/:id/close', (req, res) => {
    const st = getState();
    const pos = st.demoAccount.positions.find((p) => p.id === req.params.id);
    if (!pos) {
      res.status(404).json({ error: 'Position not found' });
      return;
    }
    const spec = resolveSymbolSpec(pos.symbol);
    const quote = getCachedQuotes().find((q) => q.symbol === pos.symbol);
    const closePrice =
      pos.side === 'BUY'
        ? quote?.bid ?? quote?.price ?? pos.openPrice
        : quote?.ask ?? quote?.price ?? pos.openPrice;
    const diff = pos.side === 'BUY' ? closePrice - pos.openPrice : pos.openPrice - closePrice;
    const netPnl = diff * pos.lots * spec.contractSize - pos.commission + pos.swap;
    st.demoAccount.balance = Number((st.demoAccount.balance + netPnl).toFixed(2));
    st.demoAccount.positions = st.demoAccount.positions.filter((p) => p.id !== pos.id);
    st.demoAccount.history.unshift({
      id: pos.id,
      symbol: pos.symbol,
      side: pos.side,
      lots: pos.lots,
      openPrice: pos.openPrice,
      closePrice,
      commission: pos.commission,
      swap: pos.swap,
      realizedPnl: Number(netPnl.toFixed(2)),
      closeReason: 'MANUAL',
      openedAt: pos.openedAt,
      closedAt: Date.now(),
    });
    persistState();
    res.json({ demoAccount: st.demoAccount });
  });

  app.patch('/api/demo/positions/:id', (req, res) => {
    const st = getState();
    const pos = st.demoAccount.positions.find((p) => p.id === req.params.id);
    if (!pos) {
      res.status(404).json({ error: 'Position not found' });
      return;
    }
    const { stopLoss, takeProfit } = req.body as { stopLoss?: number | null; takeProfit?: number | null };
    if (stopLoss !== undefined) pos.stopLoss = stopLoss;
    if (takeProfit !== undefined) pos.takeProfit = takeProfit;
    persistState();
    res.json({ demoAccount: st.demoAccount });
  });

  app.delete('/api/demo/orders/:id', (req, res) => {
    const st = getState();
    st.demoAccount.orders = st.demoAccount.orders.filter((o) => o.id !== req.params.id);
    persistState();
    res.json({ demoAccount: st.demoAccount });
  });

  app.post('/api/demo/reset', (req, res) => {
    const st = getState();
    const initial = Math.max(100, Number(req.body.initialBalance || 10000));
    st.demoAccount.initialBalance = initial;
    st.demoAccount.balance = initial;
    st.demoAccount.positions = [];
    st.demoAccount.orders = [];
    st.demoAccount.history = [];
    persistState();
    res.json({ demoAccount: st.demoAccount });
  });

  app.post('/api/demo/settings', (req, res) => {
    const st = getState();
    const { accountCurrency, leverage, simSpreadEnabled, simSlippagePips } = req.body;
    if (accountCurrency) st.demoAccount.accountCurrency = accountCurrency;
    if (leverage) st.demoAccount.leverage = Number(leverage);
    if (typeof simSpreadEnabled === 'boolean') st.demoAccount.simSpreadEnabled = simSpreadEnabled;
    if (typeof simSlippagePips === 'number') st.demoAccount.simSlippagePips = simSlippagePips;
    persistState();
    res.json({ demoAccount: st.demoAccount });
  });

  app.post('/api/gateway/live-toggle', (req, res) => {
    const st = getState();
    const { enabled, explicitConfirmation } = req.body as {
      enabled?: boolean;
      explicitConfirmation?: string;
    };
    if (enabled && explicitConfirmation !== 'ENABLE_LIVE_GATEWAY') {
      res.status(400).json({ error: 'Explicit confirmation token required to arm Live Gateway.' });
      return;
    }
    st.liveGatewayEnabled = Boolean(enabled);
    persistState();
    res.json({ liveGatewayEnabled: st.liveGatewayEnabled });
  });

  // Avoid unused import warning for loadVaultSecrets
  void loadVaultSecrets;

  // Vite dev middleware or static production build
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`QUANTUM Trading Terminal listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
