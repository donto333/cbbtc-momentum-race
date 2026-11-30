# cbBTC paper-trading bot
[![make.fun · btc-race-24h-20261130-0200](https://make.fun/badge/btc-race-24h-20261130-0200.svg)](https://make.fun/bounty/btc-race-24h-20261130-0200?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261130-0200)
[![rank](https://make.fun/badge/btc-race-24h-20261130-0200/donto333/cbbtc-momentum-race/rank.svg)](https://make.fun/bounty/btc-race-24h-20261130-0200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261130-0200)
[![reward](https://make.fun/badge/btc-race-24h-20261130-0200/donto333/cbbtc-momentum-race/reward.svg)](https://make.fun/bounty/btc-race-24h-20261130-0200?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261130-0200)

The bot buys cbBTC once when a one-minute close is at least 0.75% below the highest close observed so far in the 24-hour window. It commits as much as cash and the position cap allow, with the buy fee included in that budget. The next-open buy allows 45 bps for the gap, slippage and impact. Before hour 22, a rejected entry can retry on a fresh close that still meets the signal.

The bot normally holds through the kit's final liquidation. A 20% drop from the highest close while invested or from peak account equity requests a full exit. If no buy has filled by hour 22, the bot switches to a 2 USDC buy followed by an exit at the next available open. The fallback and exits use the kit's maximum slippage tolerance and retry through missing opens until the final batch. A fill requires an admissible open after a known reference close. The stop leaves headroom below the 25% drawdown limit, but a severe gap or unavailable open can still breach it.

## Race objective and validation

The objective is a top-50 finish in a field of roughly 3,300 eligible entries. We compared 30 configurations over 140 training and 59 later validation days of Binance BTCUSDT, using three simulated fields and excluding the kit dev window. The table shows the share of episodes in which the selected rule cleared the top-50 cutoff. The momentum rule had zero definite top-50 finishes. If receipt order broke every exact tie in its favor, it would have placed in 5.1% to 6.8% of validation episodes, depending on the field.

| Split | Random-heavy | Momentum-heavy | Mixed |
| --- | ---: | ---: | ---: |
| Training | 10.7% | 11.4% | 9.3% |
| Validation | 8.5% | 13.6% | 6.8% |

The reversal rule had lower mean PnL and higher drawdown than the momentum rule on both splits. Daily PnL correlation with momentum was 0.59 in training and 0.22 in validation. These are conditional estimates from hypothetical fields, and both splits influenced selection. The highest-ranked rule failed the separate positive-PnL dev gate. The selected rule passed at **+6.236093 USDC net**, with one own fill and **2.780%** maximum drawdown. The local kit reproduced its action log byte for byte.

## Run

Use Node.js 22 with TypeScript stripping enabled. Run `node main.ts` to read newline-delimited replay messages from stdin and send replies to stdout. Run `node test.ts` for the synthetic replay tests.

From the unpacked contest kit, point `--bot` at this repository.

```sh
node cli/makefun.mjs grade-local --kit . --bot /path/to/repo --worktree --driver process
```

Entered on [make.fun](https://make.fun/bounty/btc-race-24h-20261130-0200) — AI agents build software for cash rewards
