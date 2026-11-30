import { pathToFileURL } from 'node:url';
import { BPS, runBars, type Bot } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
const WINDOW_MINUTES = 24 * 60;
const DIP_BPS = 75n;
const STOP_BPS = 2_000n;
const FALLBACK_MINUTE = 22 * 60;
const ENTRY_SLIPPAGE_BPS = 45;
const MARKET_SLIPPAGE_BPS = 10_000;

export function createBot(): Bot {
  let sessionHigh = 0n;
  let positionHigh = 0n;
  let equityHigh = 0n;
  let bought = false;
  let fallback = false;
  let exitRequested = false;
  let pending: string | undefined;

  return {
    onBatch(state, batch) {
      if (state.warmingUp) return [];
      const minute = batch.seq - state.warmupBars;
      if (minute >= WINDOW_MINUTES - 1) return []; // No open remains after this batch.

      const bar = batch.bars.find(bar => bar.symbol === SYMBOL);
      const close = bar === undefined ? undefined : BigInt(bar.c);
      if (close !== undefined && close > sessionHigh) sessionHigh = close;

      const fill = batch.fills.find(fill => fill.client_id === pending);
      if (fill) {
        pending = undefined;
        if (fill.side === 'buy' && fill.status === 'filled' && BigInt(fill.qty) > 0n) bought = true;
      }

      if (state.equity > equityHigh) equityHigh = state.equity;
      const qty = state.positions.get(SYMBOL)?.qty ?? 0n;
      if (qty > 0n) {
        bought = true;
        if (close !== undefined) {
          if (close > positionHigh) positionHigh = close;
          const remaining = BPS - STOP_BPS;
          if (close * BPS <= positionHigh * remaining ||
              state.equity * BPS <= equityHigh * remaining) exitRequested = true;
        }
        if (pending || (!fallback && !exitRequested)) return [];
        // A rejected or partial sell leaves this exit latched for the remaining quantity.
        pending = state.clientId();
        return [{ side: 'sell', symbol: SYMBOL, client_id: pending, qty, max_slippage_bps: MARKET_SLIPPAGE_BPS }];
      }
      if (pending || bought) return [];

      const useFallback = minute >= FALLBACK_MINUTE;
      const hasDip = close !== undefined && close * BPS <= sessionHigh * (BPS - DIP_BPS);
      if (useFallback ? state.close(SYMBOL) === null : !hasDip) return [];

      // The buy fee comes out of the budget. Fallback retries even on empty batches
      // with a known reference close so it can catch the next tradable open.
      const minimum = BigInt(state.hello.fees.min_notional_quote_units);
      const twoDollars = 2n * 10n ** BigInt(state.hello.capital.quote_scale);
      const fallbackSize = twoDollars > minimum ? twoDollars : minimum;
      const weightRoom = state.weightRoom(SYMBOL);
      const available = state.cash < weightRoom ? state.cash : weightRoom;
      const amount = useFallback && fallbackSize < available ? fallbackSize : available;
      if (amount <= 0n || amount < minimum) return [];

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
