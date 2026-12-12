from typing import Any, Dict, List, Optional
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field
from app.backtester import StrategyName, run_pandas_backtest
from app.tasks import dispatch_signal_broadcast

app = FastAPI(
    title="QUANTUM AI Trading Terminal — Notification & Backtest Service",
    version="1.0.0",
)


class DispatchSignalRequest(BaseModel):
    symbol: str
    title: str
    message: str
    telegram_enabled: bool = False
    discord_enabled: bool = False
    telegram_bot_token: Optional[str] = None
    telegram_chat_id: Optional[str] = None
    discord_webhook_url: Optional[str] = None


class BacktestRequest(BaseModel):
    symbol: str
    timeframe: str = "H1"
    strategy: StrategyName = "EMA_CROSS_RSI"
    initial_capital: float = Field(default=10000.0, gt=0)
    risk_per_trade_pct: float = Field(default=1.0, gt=0, le=10)
    provider: Optional[str] = None
    candles: List[Dict[str, Any]]


@app.get("/health")
def health():
    return {"ok": True, "service": "quantum-python-worker"}


@app.post("/api/notifications/dispatch")
def queue_notification(req: DispatchSignalRequest):
    task = dispatch_signal_broadcast.delay(req.model_dump())
    return {"queued": True, "task_id": task.id}


@app.post("/api/backtest/run")
def execute_backtest(req: BacktestRequest):
    try:
        return run_pandas_backtest(
            symbol=req.symbol,
            timeframe=req.timeframe,
            strategy=req.strategy,
            candles=req.candles,
            initial_capital=req.initial_capital,
            risk_per_trade_pct=req.risk_per_trade_pct,
            provider=req.provider,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
