-- QUANTUM AI FOREX & CRYPTO TRADING TERMINAL
-- Migration 001: PostgreSQL + TimescaleDB Schema

CREATE EXTENSION IF NOT EXISTS timescaledb;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. users
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'TRADER',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. user_settings
CREATE TABLE IF NOT EXISTS user_settings (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  theme TEXT NOT NULL DEFAULT 'dark',
  account_currency TEXT NOT NULL DEFAULT 'USD',
  default_risk_pct NUMERIC(5,2) NOT NULL DEFAULT 1.00,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. api_providers
CREATE TABLE IF NOT EXISTS api_providers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  priority INT NOT NULL DEFAULT 10,
  rate_limit_per_min INT NOT NULL,
  rate_limit_per_day INT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. provider_credentials (encrypted at rest)
CREATE TABLE IF NOT EXISTS provider_credentials (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  provider_id TEXT NOT NULL REFERENCES api_providers(id) ON DELETE CASCADE,
  encrypted_api_key BYTEA NOT NULL,
  encrypted_api_secret BYTEA,
  iv BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, provider_id)
);

-- 5. market_symbols
CREATE TABLE IF NOT EXISTS market_symbols (
  symbol TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  category TEXT NOT NULL,
  base_currency TEXT NOT NULL,
  quote_currency TEXT NOT NULL,
  digits INT NOT NULL,
  pip_size NUMERIC(18,8) NOT NULL,
  contract_size NUMERIC(18,4) NOT NULL,
  default_leverage INT NOT NULL DEFAULT 100
);

-- 6. market_quotes (TimescaleDB hypertable)
CREATE TABLE IF NOT EXISTS market_quotes (
  ts TIMESTAMPTZ NOT NULL,
  symbol TEXT NOT NULL REFERENCES market_symbols(symbol),
  provider_id TEXT NOT NULL REFERENCES api_providers(id),
  price NUMERIC(18,8) NOT NULL,
  bid NUMERIC(18,8),
  ask NUMERIC(18,8),
  volume_24h NUMERIC(24,4),
  latency_ms INT
);
SELECT create_hypertable('market_quotes', 'ts', if_not_exists => TRUE);
CREATE INDEX IF NOT EXISTS idx_market_quotes_sym_ts ON market_quotes(symbol, ts DESC);

-- 7. market_candles (TimescaleDB hypertable)
CREATE TABLE IF NOT EXISTS market_candles (
  ts TIMESTAMPTZ NOT NULL,
  symbol TEXT NOT NULL REFERENCES market_symbols(symbol),
  timeframe TEXT NOT NULL,
  provider_id TEXT NOT NULL REFERENCES api_providers(id),
  open NUMERIC(18,8) NOT NULL,
  high NUMERIC(18,8) NOT NULL,
  low NUMERIC(18,8) NOT NULL,
  close NUMERIC(18,8) NOT NULL,
  volume NUMERIC(24,6) NOT NULL DEFAULT 0,
  closed BOOLEAN NOT NULL DEFAULT TRUE,
  PRIMARY KEY (symbol, timeframe, provider_id, ts)
);
SELECT create_hypertable('market_candles', 'ts', if_not_exists => TRUE);

-- 8. market_trades (TimescaleDB hypertable)
CREATE TABLE IF NOT EXISTS market_trades (
  ts TIMESTAMPTZ NOT NULL,
  symbol TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  trade_id TEXT NOT NULL,
  price NUMERIC(18,8) NOT NULL,
  quantity NUMERIC(24,8) NOT NULL,
  is_buyer_maker BOOLEAN NOT NULL
);
SELECT create_hypertable('market_trades', 'ts', if_not_exists => TRUE);

-- 9. market_orderbooks
CREATE TABLE IF NOT EXISTS market_orderbooks (
  ts TIMESTAMPTZ NOT NULL,
  symbol TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  bids JSONB NOT NULL,
  asks JSONB NOT NULL
);
SELECT create_hypertable('market_orderbooks', 'ts', if_not_exists => TRUE);

-- 10. technical_indicators
CREATE TABLE IF NOT EXISTS technical_indicators (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  symbol TEXT NOT NULL,
  indicator_type TEXT NOT NULL,
  params JSONB NOT NULL,
  style JSONB NOT NULL,
  visible BOOLEAN NOT NULL DEFAULT TRUE
);

-- 11. trading_signals
CREATE TABLE IF NOT EXISTS trading_signals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ts TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  symbol TEXT NOT NULL,
  timeframe TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  signal TEXT NOT NULL,
  confidence NUMERIC(5,2) NOT NULL,
  entry_ref NUMERIC(18,8),
  sl_ref NUMERIC(18,8),
  tp_ref NUMERIC(18,8),
  invalidation_level NUMERIC(18,8)
);
CREATE INDEX IF NOT EXISTS idx_trading_signals_sym_ts ON trading_signals(symbol, ts DESC);

-- 12. ai_analysis
CREATE TABLE IF NOT EXISTS ai_analysis (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  signal_id UUID REFERENCES trading_signals(id) ON DELETE CASCADE,
  market_regime TEXT NOT NULL,
  ml_features JSONB NOT NULL,
  llm_explanation TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 13. watchlists
CREATE TABLE IF NOT EXISTS watchlists (
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  symbol TEXT NOT NULL,
  is_favorite BOOLEAN NOT NULL DEFAULT FALSE,
  sort_order INT NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, symbol)
);

-- 14. price_alerts
CREATE TABLE IF NOT EXISTS price_alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  symbol TEXT NOT NULL,
  target_price NUMERIC(18,8) NOT NULL,
  condition TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  triggered_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 15. demo_accounts
CREATE TABLE IF NOT EXISTS demo_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  currency TEXT NOT NULL DEFAULT 'USD',
  initial_balance NUMERIC(18,2) NOT NULL DEFAULT 10000.00,
  balance NUMERIC(18,2) NOT NULL DEFAULT 10000.00,
  leverage INT NOT NULL DEFAULT 100,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 16. demo_orders
CREATE TABLE IF NOT EXISTS demo_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID REFERENCES demo_accounts(id) ON DELETE CASCADE,
  symbol TEXT NOT NULL,
  side TEXT NOT NULL,
  order_type TEXT NOT NULL,
  lots NUMERIC(12,4) NOT NULL,
  requested_price NUMERIC(18,8),
  stop_loss NUMERIC(18,8),
  take_profit NUMERIC(18,8),
  status TEXT NOT NULL DEFAULT 'PENDING',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 17. demo_positions
CREATE TABLE IF NOT EXISTS demo_positions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID REFERENCES demo_accounts(id) ON DELETE CASCADE,
  symbol TEXT NOT NULL,
  side TEXT NOT NULL,
  lots NUMERIC(12,4) NOT NULL,
  open_price NUMERIC(18,8) NOT NULL,
  stop_loss NUMERIC(18,8),
  take_profit NUMERIC(18,8),
  commission NUMERIC(12,2) NOT NULL DEFAULT 0,
  swap NUMERIC(12,2) NOT NULL DEFAULT 0,
  opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 18. trade_history
CREATE TABLE IF NOT EXISTS trade_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID REFERENCES demo_accounts(id) ON DELETE CASCADE,
  symbol TEXT NOT NULL,
  side TEXT NOT NULL,
  lots NUMERIC(12,4) NOT NULL,
  open_price NUMERIC(18,8) NOT NULL,
  close_price NUMERIC(18,8) NOT NULL,
  realized_pnl NUMERIC(18,2) NOT NULL,
  close_reason TEXT NOT NULL,
  opened_at TIMESTAMPTZ NOT NULL,
  closed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 19. system_logs
CREATE TABLE IF NOT EXISTS system_logs (
  id BIGSERIAL PRIMARY KEY,
  ts TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  level TEXT NOT NULL,
  component TEXT NOT NULL,
  message TEXT NOT NULL,
  metadata JSONB
);

-- 20. api_usage_logs
CREATE TABLE IF NOT EXISTS api_usage_logs (
  id BIGSERIAL PRIMARY KEY,
  ts TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  provider_id TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  status_code INT,
  latency_ms INT,
  error_message TEXT
);
CREATE INDEX IF NOT EXISTS idx_api_usage_provider_ts ON api_usage_logs(provider_id, ts DESC);
