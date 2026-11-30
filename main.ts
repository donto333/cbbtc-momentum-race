import { pathToFileURL } from 'node:url';
import { BPS, runBars, type Bot } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
const WINDOW_MINUTES = 24 * 60;
const LOOKBACK_MINUTES = 120;
const MOMENTUM_BPS = 65;
const TRAIL_BPS = 150n;
const FALLBACK_MINUTE = 18 * 60;
const ENTRY_SLIPPAGE_BPS = 45;
const MARKET_SLIPPAGE_BPS = 10_000;

export function createBot(): Bot {
  const closes: (number | undefined)[] = [];
  let firstClose: number | undefined;
  let bought = false;
  let fallback = false;
  let peakClose = 0n;
  let exitRequested = false;
  let pending: string | undefined;

  return {
    onBatch(state, batch) {
      if (state.warmingUp) return [];
      const minute = batch.seq - state.warmupBars;
      if (minute >= WINDOW_MINUTES - 1) return []; // No open remains after this batch.

      const bar = batch.bars.find(bar => bar.symbol === SYMBOL);
      const close = bar === undefined ? undefined : BigInt(bar.c);
      if (close !== undefined) {
        closes[minute] = Number(close);
        firstClose ??= Number(close);
      }

      const fill = batch.fills.find(fill => fill.client_id === pending);
      if (fill) {
        pending = undefined;
        if (fill.side === 'buy' && fill.status === 'filled' && BigInt(fill.qty) > 0n) bought = true;
      }

      const qty = state.positions.get(SYMBOL)?.qty ?? 0n;
      if (qty > 0n) {
        bought = true;
        if (close !== undefined) {
          if (close > peakClose) peakClose = close;
          if (close * BPS <= peakClose * (BPS - TRAIL_BPS)) exitRequested = true;
        }
        // Use the remaining position after a rejection or partial fill.
        if (pending || (!fallback && !exitRequested)) return [];
        pending = state.clientId();
        return [{ side: 'sell', symbol: SYMBOL, client_id: pending, qty, max_slippage_bps: MARKET_SLIPPAGE_BPS }];
      }
      if (pending || bought) return [];

      const prior = closes[minute - LOOKBACK_MINUTES];
      const current = closes[minute];
      const hasMomentum = current !== undefined && prior !== undefined && firstClose !== undefined &&
        current >= firstClose && current >= prior * (1 + MOMENTUM_BPS / Number(BPS));
      const useFallback = minute >= FALLBACK_MINUTE;
      if (useFallback ? state.close(SYMBOL) === null : !hasMomentum) return [];

      // The harness charges the buy fee out of the order notional.
      const minimum = BigInt(state.hello.fees.min_notional_quote_units);
      const twoDollars = 2n * 10n ** BigInt(state.hello.capital.quote_scale);
      const fallbackSize = twoDollars > minimum ? twoDollars : minimum;
      const weightRoom = state.weightRoom(SYMBOL);
      const available = state.cash < weightRoom ? state.cash : weightRoom;
      const amount = useFallback && fallbackSize < available ? fallbackSize : available;
      if (amount <= 0n || amount < minimum) return [];

      // Once fallback starts, retry on every batch with a known reference close.
      // The replay also accepts orders on empty batches when a prior close exists.
      fallback = useFallback;
      pending = state.clientId();
      return [{
        side: 'buy', symbol: SYMBOL, client_id: pending, notional_quote_units: amount,
        max_slippage_bps: fallback ? MARKET_SLIPPAGE_BPS : ENTRY_SLIPPAGE_BPS,
      }];
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await runBars(createBot());
}
