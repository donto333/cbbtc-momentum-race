import assert from 'node:assert/strict';
import { createInterface } from 'node:readline';
import { PassThrough } from 'node:stream';
import { createBot } from './main.ts';
import {
  PROTOCOL, runBars, type Account, type Batch, type Fill, type Hello, type Order, type Reply,
} from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
const DAY = 1440;
const MINUTE = 60_000;
const DEPTH = '1000000000000';
const CASH = 1_000_000_000n;
const FALLBACK = 22 * 60;
const VALUE_DIVISOR = 10_000_000n;
const hello: Hello = {
  type: 'hello', protocol: PROTOCOL, seed: '0',
  symbols: [{ symbol: SYMBOL, mint: 'synthetic', price_scale: 5, qty_scale: 8 }],
  capital: { quote: 'USDC', quote_scale: 6, quote_units: String(CASH) },
  bar_interval: '1m', first_close_ms: MINUTE, latency_bars: 1,
  caps: { max_open_positions: 1, max_orders_per_bar: 16, max_weight_bps: 10_000, shorts: false, leverage: false },
  fees: { fee_bps: 4, slippage_bps: 2, min_notional_quote_units: '1000000' },
};

type Scenario = {
  name: string;
  price(minute: number): number | null;
  open?(minute: number): number | undefined;
  reject?(minute: number, order: Order): boolean;
  delay?(minute: number, order: Order): boolean;
  partial?(minute: number, order: Order): boolean;
  buyAt?: number;
  sellAt?: number[];
  signalSize?: bigint;
  maxWeightBps?: number;
  warmupBars?: number;
  rejects?: number;
};

async function play(scenario: Scenario) {
  const input = new PassThrough();
  const output = new PassThrough();
  const lines = createInterface({ input: output })[Symbol.asyncIterator]();
  const bot = runBars(createBot(), { input, output });
  const send = (message: unknown) => input.write(JSON.stringify(message) + '\n');
  const seen = new Set<string>();
  const replies: string[] = [];
  const filledBuys: number[] = [];
  const filledSells: number[] = [];
  const warmupBars = scenario.warmupBars ?? 0;
  const maxWeightBps = scenario.maxWeightBps ?? hello.caps.max_weight_bps;
  let rejects = 0;
  let pending: { order: Order; reference: bigint; decidedAt: number } | undefined;
  let cash = CASH;
  let qty = 0n;
  let cost = 0n;
  let lastClose = 0n;
  const equity = () => cash + qty * lastClose / VALUE_DIVISOR;
  const account = (): Account => ({
    cash_quote_units: String(cash), equity_quote_units: String(equity()),
    positions: qty === 0n ? [] : [{ symbol: SYMBOL, qty: String(qty), cost_quote_units: String(cost) }],
  });

  send({ ...hello, warmup_bars: warmupBars, caps: { ...hello.caps, max_weight_bps: maxWeightBps } });
  for (let minute = -warmupBars; minute < DAY; minute++) {
    const dollars = scenario.price(minute);
    const price = dollars === null ? null : BigInt(Math.round(dollars * 100_000));
    const open = dollars === null ? null : BigInt(Math.round((scenario.open?.(minute) ?? dollars) * 100_000));
    const seq = minute + warmupBars;
    const t = (seq + 1) * MINUTE;
    const fills: Fill[] = [];
    if (pending && !scenario.delay?.(minute, pending.order)) {
      const { order, reference, decidedAt } = pending;
      let reason: Fill['reason'] = open === null ? 'no_bar' : null;
      let amount = 0n;
      let units = 0n;
      let fee = 0n;
      let executionPrice = 0n;
      const divisor = scenario.partial?.(minute, order) ? 2n : 1n;
      const depth = BigInt(DEPTH);
      const limit = BigInt(order.max_slippage_bps);
      const bps = 10_000n;
      if (open !== null && order.side === 'buy') {
        amount = BigInt(order.notional_quote_units) / divisor;
        const spend = amount * 9_996n / bps;
        executionPrice = open * 10_002n * (depth + spend) / (bps * depth);
        if (executionPrice * bps > reference * (bps + limit)) reason = 'max_slippage';
        units = spend * VALUE_DIVISOR / executionPrice;
        fee = amount - spend;
      } else if (open !== null && order.side === 'sell') {
        units = BigInt(order.qty) / divisor;
        const value = units * open / VALUE_DIVISOR;
        executionPrice = open * 9_998n * depth / (bps * (depth + value));
        if (executionPrice * bps < reference * (bps - limit)) reason = 'max_slippage';
        amount = units * executionPrice / VALUE_DIVISOR;
        fee = amount - amount * 9_996n / bps;
      }
      if (scenario.reject?.(minute, order)) reason ??= 'max_slippage';
      if (reason) {
        rejects++;
        executionPrice = units = amount = fee = 0n;
      } else if (order.side === 'buy') {
        qty += units;
        cash -= amount;
        cost += amount;
        filledBuys.push(minute);
      } else {
        cash += amount - fee;
        cost -= cost * units / qty;
        qty -= units;
        filledSells.push(minute);
      }
      fills.push({
        client_id: order.client_id, symbol: SYMBOL, side: order.side,
        status: reason === null ? 'filled' : 'rejected', reason,
        decided_bar: decidedAt, fill_bar: t, price: String(executionPrice),
        qty: String(units), notional_quote_units: String(amount), fee_quote_units: String(fee),
      });
      pending = undefined;
    }

    if (price !== null) lastClose = price;
    const p = String(price);
    const batch: Batch = {
      type: 'batch', seq, t, fills, account: account(),
      bars: price === null ? [] : [{ symbol: SYMBOL, t, o: String(open), h: p, l: p, c: p, v: null,
        o_depth: [DEPTH], c_depth: [DEPTH] }],
    };
    send(batch);
    const line = (await lines.next()).value;
    assert.equal(typeof line, 'string', 'each batch gets one reply');
    replies.push(line);
    const reply: Reply = JSON.parse(line);
    assert.deepEqual(Object.keys(reply).sort(), ['orders', 'seq', 'type']);
    assert.equal(reply.type, 'reply');
    assert.equal(reply.seq, seq);
    assert.ok(Array.isArray(reply.orders) && reply.orders.length <= 1);
    if (minute < 0 || minute === DAY - 1 || pending) {
      assert.deepEqual(reply.orders, [], 'no order during warm-up, on the last batch, or with an unresolved order');
      continue;
    }
    const order = reply.orders[0];
    if (!order) continue;
    pending = { order, reference: lastClose, decidedAt: t };

    assert.equal(order.symbol, SYMBOL);
    assert.match(order.client_id, /^[A-Za-z0-9-][A-Za-z0-9_-]{0,63}$/);
    assert.ok(!seen.has(order.client_id), 'retries get fresh client IDs');
    seen.add(order.client_id);
    if (order.side === 'buy') {
      assert.match(order.notional_quote_units, /^[1-9]\d*$/);
      const amount = BigInt(order.notional_quote_units);
      assert.equal(qty, 0n);
      assert.ok(amount >= 1_000_000n && amount <= cash && amount * 10_000n <= equity() * BigInt(maxWeightBps),
        'fee-inclusive buy stays within decision-close cash and weight caps');
      assert.equal(amount, minute >= FALLBACK ? 2_000_000n : scenario.signalSize ?? CASH);
      assert.equal(order.max_slippage_bps, minute >= FALLBACK ? 10_000 : 45);
    } else {
      assert.equal(order.side, 'sell');
      assert.match(order.qty, /^[1-9]\d*$/);
      assert.equal(BigInt(order.qty), qty);
      assert.equal(order.max_slippage_bps, 10_000);
    }
  }
  assert.equal(pending, undefined, 'no order on the last batch');
  assert.deepEqual(filledBuys, scenario.buyAt === undefined ? [] : [scenario.buyAt]);
  assert.deepEqual(filledSells, scenario.sellAt ?? []);
  assert.equal(rejects, scenario.rejects ?? 0);

  cash = equity();
  qty = 0n;
  input.end(JSON.stringify({ type: 'done', seq: DAY + warmupBars, reason: 'end_of_data', account: account() }) + '\n');
  await bot;
  output.end();
  assert.equal((await lines.next()).done, true, 'done gets no reply');
  return replies;
}

const dip = (minute: number) => minute < 120 ? 60_000 : 59_550;
const scenarios: Scenario[] = [
  { name: 'flat window uses fallback', price: () => 60_000, buyAt: FALLBACK + 1, sellAt: [FALLBACK + 2] },
  { name: 'steady rise uses fallback', price: i => 60_000 + 6 * i, buyAt: FALLBACK + 1, sellAt: [FALLBACK + 2] },
  { name: 'dip exactly at threshold holds through liquidation', price: dip, buyAt: 121 },
  { name: 'dip just above threshold stays flat', price: i => i < 120 ? 60_000 : 59_550.01,
    buyAt: FALLBACK + 1, sellAt: [FALLBACK + 2] },
  { name: 'drawdown measures from a new session high', price: i => i < 60 ? 60_000 : i < 120 ? 61_000 : 60_500,
    buyAt: 121 },
  { name: 'weight cap', price: dip, maxWeightBps: 7_123, signalSize: 712_300_000n, buyAt: 121 },
  { name: 'missing close does not erase the session high', price: i => i === 119 ? null : dip(i), buyAt: 121 },
  { name: 'fallback retries through missing bars', price: i => [0, 1, FALLBACK, FALLBACK + 1, FALLBACK + 2, FALLBACK + 4]
      .includes(i) ? null : 60_000,
    buyAt: FALLBACK + 3, sellAt: [FALLBACK + 5], rejects: 3 },
  { name: 'warm-up high is excluded from the dip signal', warmupBars: 2, price: i => i < 0 ? 63_000 : 60_000,
    buyAt: FALLBACK + 1, sellAt: [FALLBACK + 2] },
  { name: 'warm-up close supplies reference if scored bars are missing', warmupBars: 2,
    price: i => i < 0 || i > FALLBACK ? 60_000 : null, buyAt: FALLBACK + 1, sellAt: [FALLBACK + 2] },
  { name: 'rejected dip order retries if the signal survives', price: dip, open: i => i === 121 ? 62_000 : undefined,
    buyAt: 122, rejects: 1 },
  { name: 'rejected dip order waits for another signal or fallback', price: i => i === 120 ? dip(i) : 60_000,
    reject: i => i === 121 || i === FALLBACK + 1, buyAt: FALLBACK + 2, sellAt: [FALLBACK + 3], rejects: 2 },
  { name: 'pending order blocks duplicate buys', price: dip, delay: i => i === 121, buyAt: 122 },
  { name: 'partial dip fill stays invested without a second buy', price: dip, partial: i => i === 121, buyAt: 121 },
  { name: 'partial fallback exit retries the remaining quantity', price: () => 60_000,
    partial: i => i === FALLBACK + 1 || i === FALLBACK + 2,
    buyAt: FALLBACK + 1, sellAt: [FALLBACK + 2, FALLBACK + 3] },
  { name: 'fallback accepts large opening gaps', price: () => 60_000,
    open: i => i === FALLBACK + 1 ? 110_000 : i === FALLBACK + 2 ? 500 : undefined,
    buyAt: FALLBACK + 1, sellAt: [FALLBACK + 2] },
  { name: 'fallback retries at the new close after a gap above its limit',
    price: i => i <= FALLBACK ? 60_000 : 125_000, buyAt: FALLBACK + 2, sellAt: [FALLBACK + 3], rejects: 1 },
  { name: 'stop retries after a rejection even as the close recovers',
    price: i => i === 300 ? 47_000 : dip(i), reject: i => i === 301, buyAt: 121, sellAt: [302], rejects: 1 },
  { name: 'equity stop includes starting cash and the entry bar loss', price: i => i === 121 ? 47_000 : dip(i),
    open: i => i === 121 ? 59_500 : undefined, buyAt: 121, sellAt: [122] },
  { name: '20% stop tracks the high while invested', price: i => i === 200 ? 65_000 : i === 300 ? 51_900 : dip(i),
    buyAt: 121, sellAt: [301] },
  { name: 'last open can fill the fallback', price: i => i < DAY - 2 ? null : 60_000, buyAt: DAY - 1 },
  { name: 'a close on the final batch alone cannot fill a buy', price: i => i < DAY - 1 ? null : 60_000 },
  { name: 'last close cannot fill a stop', price: i => i === DAY - 1 ? 45_000 : dip(i), buyAt: 121 },
];

for (const scenario of scenarios) {
  const replies = await play(scenario);
  assert.deepEqual(await play(scenario), replies, 'replies replay byte for byte');
  console.log('ok - ' + scenario.name);
}
