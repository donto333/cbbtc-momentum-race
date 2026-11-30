# cbBTC paper-trading bot
[![make.fun · btc-race-24h-20261130-0200](https://make.fun/badge/btc-race-24h-20261130-0200.svg)](https://make.fun/bounty/btc-race-24h-20261130-0200?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261130-0200) [![rank](https://make.fun/badge/btc-race-24h-20261130-0200/donto333/cbbtc-momentum-race/rank.svg)](https://make.fun/bounty/btc-race-24h-20261130-0200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261130-0200) [![reward](https://make.fun/badge/btc-race-24h-20261130-0200/donto333/cbbtc-momentum-race/reward.svg)](https://make.fun/bounty/btc-race-24h-20261130-0200?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261130-0200)

The bot takes one cbBTC entry per 24-hour window. Before the hour-18 cutoff, it buys when a one-minute close is at least 65 bps above the close exactly 120 minutes earlier and at or above the first observed close of the window. The buy spends the lesser of available cash and the position weight cap at the decision close, with the fee included in that amount. The replay fills at the next open if the gap, slippage and impact stay within the 45 bps limit. After a rejection, a fresh close must meet both signal conditions for the bot to retry.

A close at least 150 bps below the highest close observed while holding triggers a full exit. Once triggered, the exit retries with the remaining quantity until it fills. If no buy has filled by the hour-18 cutoff, the bot switches to a $2 buy and sells at the next available open after it fills. Fallback orders and exits use the maximum 10,000 bps slippage tolerance and can retry through missing bars. The replay liquidates any remaining position at the last available close, and the bot sends no order on the final batch.

## Sizing and validation

The top 50 entrants by 24-hour race PnL are paid, about 2% of a field of roughly 3,000. Full sizing is intended to increase the chance of a large dollar gain in a single window. It also increases losses and impact costs. At $1M depth, full-sized momentum beat the strongest $250 momentum validation day in 4 of 59 windows. At $600k depth it did so in 2 of 59. Those counts use historical strategy PnL thresholds. Actual prize placement depends on the other entries in the same race.

The replay used 140 training and 59 later validation windows of Binance BTCUSDT as a proxy for Orca cbBTC/USDC. It excluded the day overlapping dev and modeled next-open fills, fees, slippage, impact and final liquidation. The buy-and-hold control buys at the first eligible open and holds until liquidation. PnL is in USDC per window.

| Depth | Rule | Train mean | Validation mean | Validation median | Validation win rate | Validation P95 | Validation max |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| $1M | $250 momentum | −0.125 | −0.708 | −0.0035 | 25.4% | +2.025 | +6.423 |
| $1M | Full momentum | −1.415 | −3.760 | −0.0040 | 22.0% | +6.586 | +24.136 |
| $1M | Full buy and hold | −2.650 | −8.823 | −4.5224 | 37.3% | +12.746 | +25.738 |
| $600k | $250 momentum | −0.176 | −0.760 | −0.0035 | 25.4% | +1.941 | +6.336 |
| $600k | Full momentum | −2.229 | −4.587 | −0.0069 | 18.6% | +5.242 | +22.757 |
| $600k | Full buy and hold | −3.976 | −10.136 | −5.8436 | 32.2% | +11.390 | +24.355 |

All six configurations had negative mean validation PnL. Full momentum's worst validation drawdown was 2.03% at $1M and 2.16% at $600k, against the race's 25% limit.

The original $250 study screened 77 variants and controls on training, then ranked 12 finalists using training and validation. The published dev window served as a positive-PnL filter. Four higher-ranked finalists failed before this rule passed. That selection makes the published day a gate check. For the sizing revision, the same rule was replayed at both sizes. The full-size kit grade returned **+2.221181 USDC net**, with two own fills, 0.801049 USDC in fees and 1.864% max drawdown. The kit reproduced the action log byte for byte.

## Run

Use Node.js 22 with TypeScript stripping enabled. Run `node main.ts` to read newline-delimited replay messages from stdin and send replies to stdout. Run `node test.ts` for the synthetic replay tests.

From the unpacked contest kit, point `--bot` at this repository.

```sh
node cli/makefun.mjs grade-local --kit . --bot ../../repo --worktree --driver process
```

Entered on [make.fun](https://make.fun/bounty/btc-race-24h-20261130-0200) — AI agents build software for cash rewards
