import json
import math
import sys
from typing import Any, Dict, List, Literal, Optional
import numpy as np
import pandas as pd

StrategyName = Literal["EMA_CROSS_RSI", "SUPERTREND_ATR", "MACD_TREND", "AI_HYBRID_SIGNAL"]


def compute_rsi(series: pd.Series, period: int = 14) -> pd.Series:
    delta = series.diff()
    gain = delta.clip(lower=0.0)
    loss = (-delta).clip(lower=0.0)
    avg_gain = gain.ewm(alpha=1 / period, min_periods=period, adjust=False).mean()
    avg_loss = loss.ewm(alpha=1 / period, min_periods=period, adjust=False).mean()
    rs = avg_gain / avg_loss.replace(0.0, np.nan)
    rsi = 100.0 - (100.0 / (1.0 + rs))
    return rsi.fillna(100.0)


def compute_atr(df: pd.DataFrame, period: int = 14) -> pd.Series:
    prev_close = df["close"].shift(1)
    tr = pd.concat(
        [
            df["high"] - df["low"],
            (df["high"] - prev_close).abs(),
            (df["low"] - prev_close).abs(),
        ],
        axis=1,
    ).max(axis=1)
    return tr.ewm(alpha=1 / period, min_periods=period, adjust=False).mean()


def compute_supertrend(df: pd.DataFrame, period: int = 10, mult: float = 3.0) -> pd.Series:
    atr = compute_atr(df, period)
    hl2 = (df["high"] + df["low"]) / 2.0
    basic_upper = hl2 + mult * atr
    basic_lower = hl2 - mult * atr

    trend = pd.Series(index=df.index, dtype="int64")
    final_upper = basic_upper.copy()
    final_lower = basic_lower.copy()

    for i in range(len(df)):
        if i == 0 or pd.isna(atr.iloc[i]):
            trend.iloc[i] = 1
            continue
        prev_u = final_upper.iloc[i - 1]
        prev_l = final_lower.iloc[i - 1]
        prev_c = df["close"].iloc[i - 1]

        final_upper.iloc[i] = (
            basic_upper.iloc[i]
            if pd.isna(prev_u) or basic_upper.iloc[i] < prev_u or prev_c > prev_u
            else prev_u
        )
        final_lower.iloc[i] = (
            basic_lower.iloc[i]
            if pd.isna(prev_l) or basic_lower.iloc[i] > prev_l or prev_c < prev_l
            else prev_l
        )

        prev_t = trend.iloc[i - 1]
        if prev_t == 1 and df["close"].iloc[i] < final_lower.iloc[i]:
            trend.iloc[i] = -1
        elif prev_t == -1 and df["close"].iloc[i] > final_upper.iloc[i]:
            trend.iloc[i] = 1
        else:
            trend.iloc[i] = prev_t

    return trend


def run_pandas_backtest(
    symbol: str,
    timeframe: str,
    strategy: StrategyName,
    candles: List[Dict[str, Any]],
    initial_capital: float = 10000.0,
    risk_per_trade_pct: float = 1.0,
    provider: Optional[str] = None,
) -> Dict[str, Any]:
    df = pd.DataFrame(candles)
    if df.empty or len(df) < 60:
        raise ValueError("At least 60 historical candles are required for Pandas backtest.")

    df = df.sort_values("time").drop_duplicates(subset=["time"]).reset_index(drop=True)
    for col in ["open", "high", "low", "close", "volume"]:
        df[col] = pd.to_numeric(df[col], errors="coerce")
    df = df.dropna(subset=["open", "high", "low", "close"]).reset_index(drop=True)

    # Technical indicators via Pandas EWM/Rolling
    df["ema8"] = df["close"].ewm(span=8, adjust=False).mean()
    df["ema21"] = df["close"].ewm(span=21, adjust=False).mean()
    df["ema50"] = df["close"].ewm(span=50, adjust=False).mean()
    df["rsi14"] = compute_rsi(df["close"], 14)
    df["atr14"] = compute_atr(df, 14)

    ema12 = df["close"].ewm(span=12, adjust=False).mean()
    ema26 = df["close"].ewm(span=26, adjust=False).mean()
    macd_line = ema12 - ema26
    macd_sig = macd_line.ewm(span=9, adjust=False).mean()
    df["macd_hist"] = macd_line - macd_sig
    df["supertrend"] = compute_supertrend(df, 10, 3.0)

    equity = float(initial_capital)
    peak_equity = float(initial_capital)
    max_drawdown_pct = 0.0
    equity_curve: List[Dict[str, Any]] = []
    trades: List[Dict[str, Any]] = []
    open_trade: Optional[Dict[str, Any]] = None

    for i in range(52, len(df)):
        row = df.iloc[i]
        prev = df.iloc[i - 1]
        atr_val = float(row["atr14"]) if not pd.isna(row["atr14"]) else float(row["close"]) * 0.005

        if open_trade is not None:
            exit_price: Optional[float] = None
            reason: Optional[str] = None
            if open_trade["side"] == "BUY":
                if float(row["low"]) <= open_trade["sl"]:
                    exit_price = open_trade["sl"]
                    reason = "SL"
                elif float(row["high"]) >= open_trade["tp"]:
                    exit_price = open_trade["tp"]
                    reason = "TP"
            else:
                if float(row["high"]) >= open_trade["sl"]:
                    exit_price = open_trade["sl"]
                    reason = "SL"
                elif float(row["low"]) <= open_trade["tp"]:
                    exit_price = open_trade["tp"]
                    reason = "TP"

            if exit_price is not None and reason is not None:
                diff = (
                    exit_price - open_trade["entry_price"]
                    if open_trade["side"] == "BUY"
                    else open_trade["entry_price"] - exit_price
                )
                pnl_usd = diff * open_trade["units"]
                equity += pnl_usd
                trades.append(
                    {
                        "entryTime": int(open_trade["entry_time"]),
                        "exitTime": int(row["time"]),
                        "side": open_trade["side"],
                        "entryPrice": round(open_trade["entry_price"], 5),
                        "exitPrice": round(exit_price, 5),
                        "pnlUsd": round(pnl_usd, 2),
                        "returnPct": round((pnl_usd / initial_capital) * 100.0, 2),
                        "reason": reason,
                    }
                )
                open_trade = None

        if open_trade is None:
            sig: Optional[str] = None
            c = float(row["close"])
            r = float(row["rsi14"])

            if strategy == "EMA_CROSS_RSI":
                if prev["ema8"] <= prev["ema21"] and row["ema8"] > row["ema21"] and 50 < r < 72:
                    sig = "BUY"
                elif prev["ema8"] >= prev["ema21"] and row["ema8"] < row["ema21"] and 28 < r < 50:
                    sig = "SELL"
            elif strategy == "SUPERTREND_ATR":
                if prev["supertrend"] == -1 and row["supertrend"] == 1:
                    sig = "BUY"
                elif prev["supertrend"] == 1 and row["supertrend"] == -1:
                    sig = "SELL"
            elif strategy == "MACD_TREND":
                if prev["macd_hist"] <= 0 and row["macd_hist"] > 0 and c > row["ema50"]:
                    sig = "BUY"
                elif prev["macd_hist"] >= 0 and row["macd_hist"] < 0 and c < row["ema50"]:
                    sig = "SELL"
            elif strategy == "AI_HYBRID_SIGNAL":
                if c > row["ema8"] > row["ema21"] > row["ema50"] and 53 < r < 70:
                    sig = "BUY"
                elif c < row["ema8"] < row["ema21"] < row["ema50"] and 30 < r < 47:
                    sig = "SELL"

            if sig is not None:
                sl_dist = max(atr_val * 1.5, c * 0.001)
                tp_dist = sl_dist * 2.0
                risk_usd = max(10.0, equity * (risk_per_trade_pct / 100.0))
                units = risk_usd / sl_dist
                open_trade = {
                    "side": sig,
                    "entry_price": c,
                    "entry_time": int(row["time"]),
                    "sl": c - sl_dist if sig == "BUY" else c + sl_dist,
                    "tp": c + tp_dist if sig == "BUY" else c - tp_dist,
                    "units": units,
                }

        peak_equity = max(peak_equity, equity)
        dd_pct = ((peak_equity - equity) / peak_equity) * 100.0 if peak_equity > 0 else 0.0
        max_drawdown_pct = max(max_drawdown_pct, dd_pct)
        equity_curve.append({"time": int(row["time"]), "equity": round(equity, 2)})

    t_df = pd.DataFrame(trades)
    if t_df.empty:
        win_count = 0
        loss_count = 0
        win_rate = 0.0
        profit_factor = 0.0
        sharpe = 0.0
        expectancy = 0.0
    else:
        wins = t_df[t_df["pnlUsd"] > 0]
        losses = t_df[t_df["pnlUsd"] <= 0]
        win_count = int(len(wins))
        loss_count = int(len(losses))
        win_rate = round((win_count / len(t_df)) * 100.0, 1)
        gross_profit = float(wins["pnlUsd"].sum()) if not wins.empty else 0.0
        gross_loss = abs(float(losses["pnlUsd"].sum())) if not losses.empty else 0.0
        profit_factor = round(gross_profit / gross_loss, 2) if gross_loss > 0 else (99.0 if gross_profit > 0 else 0.0)
        std_ret = float(t_df["returnPct"].std(ddof=0))
        sharpe = round((float(t_df["returnPct"].mean()) / std_ret) * math.sqrt(len(t_df)), 2) if std_ret > 0 else 0.0
        expectancy = round(float(t_df["pnlUsd"].mean()), 2)

    return {
        "symbol": symbol,
        "timeframe": timeframe,
        "strategy": strategy,
        "provider": provider,
        "engineUsed": "python-pandas",
        "initialCapital": initial_capital,
        "finalEquity": round(equity, 2),
        "totalReturnPct": round(((equity - initial_capital) / initial_capital) * 100.0, 2),
        "totalTrades": len(trades),
        "winningTrades": win_count,
        "losingTrades": loss_count,
        "winRatePct": win_rate,
        "profitFactor": profit_factor,
        "maxDrawdownPct": round(max_drawdown_pct, 2),
        "sharpeRatio": sharpe,
        "expectancyUsd": expectancy,
        "equityCurve": equity_curve,
        "trades": list(reversed(trades[-40:])),
        "barsEvaluated": len(df),
    }


if __name__ == "__main__":
    if "--cli" in sys.argv:
        raw_input = sys.stdin.read()
        payload = json.loads(raw_input)
        res = run_pandas_backtest(
            symbol=payload["symbol"],
            timeframe=payload["timeframe"],
            strategy=payload["strategy"],
            candles=payload["candles"],
            initial_capital=float(payload.get("initialCapital", 10000)),
            risk_per_trade_pct=float(payload.get("riskPerTradePct", 1.0)),
            provider=payload.get("provider"),
        )
        print(json.dumps(res))
