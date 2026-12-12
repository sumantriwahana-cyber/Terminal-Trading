# QUANTUM AI FOREX & CRYPTO TRADING TERMINAL — Setup, API & Testing Guide

## 1. Local Installation

```bash
npm install
cp .env.example .env
npm run dev
```

Open `http://localhost:3000`.

### Python FastAPI + Celery/Redis Worker (Optional Standalone / Docker Service)

```bash
cd backend_python
pip install -r requirements.txt
uvicorn app.main:app --host 0.0.0.0 --port 8000
celery -A app.celery_app worker --loglevel=info -Q alerts,signals
```

## 2. Market Data Provider Setup

- **Binance Spot Public API**: Active out of the box with zero API key required (`BTCUSDT`, `ETHUSDT`, `BNBUSDT`, `SOLUSDT`, `XRPUSDT`, `DOGEUSDT`, `ADAUSDT`, plus dynamic pair search). Uses `data-api.binance.vision` + `api.binance.com` failover and live combined WebSocket streams.
- **Twelve Data / Alpha Vantage / Finnhub / OANDA**: Required for `XAUUSD`, `XAGUSD`, Forex pairs, Indices (`NAS100`, `US30`, `US500`, `GER40`, `UK100`), and Energy (`USOIL`, `UKOIL`, `NATGAS`). Configure keys via `.env` or the **Providers** tab (stored AES-256-GCM encrypted at rest on the server; never sent to the browser).
- When a provider key is missing, instruments explicitly report `NOT CONFIGURED` rather than fabricating synthetic prices.

## 3. Production Docker & VPS Deployment

```bash
docker compose up -d --build
```

Includes TimescaleDB (`001_initial_timescaledb.sql`), Redis, FastAPI + Celery worker, Express/Vite Web Terminal, and Nginx WebSocket reverse proxy.

## 4. Verification & Testing Checklist

1. **API & WebSocket Streaming**: Open Terminal on `BTCUSDT` and confirm `STREAM LIVE`, real latency ms, live Bid/Ask updates, and incremental candle updates without chart reload.
2. **Data Integrity & Failover**: Verify `QA` readout reports `0` duplicate timestamps and switches cleanly to `NOT CONFIGURED` on `XAUUSD` when no Forex/Metals key is set.
3. **Indicators & MTF Synchronization**: Add/edit EMA, Bollinger Bands, Supertrend, RSI, MACD; verify closed-candle MTF scores across `M1`–`W1`.
4. **AI & Backtest Validation**: Run **Run AI Brief** (`gemini-4-hydrogen` server-side) and **Historical Backtester** (`backend_python/app/backtester.py` / quantitative engine) to inspect Win Rate, Profit Factor, and Max Drawdown.
5. **Notification Dispatch**: Configure Telegram Bot / Discord Webhook in **Providers** and click **Test** to verify delivery audit logs.
6. **Demo Execution**: Switch to `Mode 2: Demo Trading`, place a Market or Limit order, verify live floating P/L, and confirm `Mode 3: Live` remains locked off by default.
