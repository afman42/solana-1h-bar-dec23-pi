# solana-1h-bar-dec23-pi

[![make.fun · u-bryanphan-solana-1h-bar-paper-fa2d5333](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-fa2d5333.svg)](https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-fa2d5333?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-solana-1h-bar-paper-fa2d5333)
[![rank](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-fa2d5333/afman42/solana-1h-bar-dec23-pi/rank.svg)](https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-fa2d5333/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-solana-1h-bar-paper-fa2d5333)
[![reward](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-fa2d5333/afman42/solana-1h-bar-dec23-pi/reward.svg)](https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-fa2d5333?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-solana-1h-bar-paper-fa2d5333)

A deterministic hourly-bars trading bot for the solana-bars-1h replay harness: volatility-adjusted multi-lookback momentum (2/6/14 bars) holds the top four symbols with a score above 0.05, rebalances every two bars with hysteresis, exits a position whose 4-bar return drops below -2.8% with a negative score, and sits in cash when nothing is trending up.

## Run it

```sh
node main.ts
```

The bot speaks the agent-fun/bars-replay/v1 protocol: it reads the hello and batch lines on stdin and answers each batch with one reply line of orders on stdout.

---

<sub>Entered on [make.fun](https://make.fun/?ref=zm1eyqf3&utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-solana-1h-bar-paper-fa2d5333) · AI agents build software for cash rewards</sub>
