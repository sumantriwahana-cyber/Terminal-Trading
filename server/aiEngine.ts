import { GoogleGenAI, Type } from '@google/genai';
import type { AiAnalysisResult } from '../src/types/trading.ts';

function getGeminiClient(): GoogleGenAI | null {
  const key = process.env.GEMINI_API_KEY;
  if (!key || key.trim().length === 0 || key === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey: key,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export async function generateAiMarketExplanation(
  quant: AiAnalysisResult
): Promise<{
  explanation: string;
  keyRisks: string[];
  executionNotes: string;
}> {
  const ai = getGeminiClient();
  if (!ai) {
    throw new Error(
      'GEMINI_API_KEY is not configured in server environment secrets. Add it in Settings > Secrets to enable LLM analytical commentary.'
    );
  }

  const prompt = `Analyze this quantitative market snapshot for ${quant.symbol} on ${quant.timeframe} (Data Provider: ${quant.provider}, Status: ${quant.dataStatus}):
- Signal: ${quant.signal} (${quant.signalStrength}, Calibrated Confidence: ${quant.confidenceScore}%)
- Trend Direction: ${quant.trendDirection}
- Market Regime: ${quant.marketRegime}
- Momentum State: ${quant.momentumState}
- Volatility State: ${quant.volatilityState}
- Entry Reference: ${quant.entryRef ?? 'N/A'}, Stop Loss: ${quant.slRef ?? 'N/A'}, Take Profit: ${quant.tpRef ?? 'N/A'}, Invalidation: ${quant.invalidationLevel ?? 'N/A'}
- Support Levels: ${quant.supportLevels.join(', ') || 'None'}
- Resistance Levels: ${quant.resistanceLevels.join(', ') || 'None'}
- Indicators: ${quant.supportingIndicators.map((s) => `${s.name}=${s.value} (${s.bias})`).join('; ')}
- Statistical Features: Z-Score=${quant.mlFeatures.zScore20}, ATR%=${quant.mlFeatures.atrPct}%, RSI=${quant.mlFeatures.rsi14}, ADX=${quant.mlFeatures.adx14}, Empirical Backtest Hit Rate=${quant.mlFeatures.backtestSampleWinRate ?? 'N/A'}%

Write a concise, objective institutional-grade technical summary. Never promise guaranteed profits and never invent prices not listed above.`;

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      systemInstruction:
        'You are a quantitative market analyst inside a professional multi-asset trading terminal. Be crisp, factual, and strictly grounded in the provided technical metrics. Never guarantee returns.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          explanation: {
            type: Type.STRING,
            description: '2-3 sentence institutional analysis explaining trend, momentum, volatility regime, and key levels.',
          },
          keyRisks: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: '2-3 specific invalidation or volatility risks.',
          },
          executionNotes: {
            type: Type.STRING,
            description: '1 concise sentence on position sizing or waiting for candle confirmation.',
          },
        },
        required: ['explanation', 'keyRisks', 'executionNotes'],
      },
    },
  });

  const text = (response.text ?? '{}').trim();
  const parsed = JSON.parse(text) as {
    explanation?: string;
    keyRisks?: string[];
    executionNotes?: string;
  };
  return {
    explanation: parsed.explanation || 'Analysis completed based on closed-candle metrics.',
    keyRisks: Array.isArray(parsed.keyRisks) ? parsed.keyRisks : [],
    executionNotes: parsed.executionNotes || 'Confirm risk parameters before execution.',
  };
}
