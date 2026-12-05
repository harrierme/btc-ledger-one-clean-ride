# One Clean Ride — BTC Ledger bot

[![make.fun](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/c/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/harrierme/btc-ledger-one-clean-ride/rank.svg)](https://make.fun/c/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/harrierme/btc-ledger-one-clean-ride/reward.svg)](https://make.fun/c/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

[BTC Ledger: Trade 14 Assets, Keep the Most BTC](https://make.fun/c/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

Long-only BTC-ledger bot for make.fun's "BTC Ledger: Trade 14 Assets, Keep
the Most BTC" (`u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4`).
One position at a time, 2–6 trades per 72-hour window, scored on
`final BTC × (1 − worst drawdown)`. See `STRATEGY.md` for the full reasoning.

## Run

```sh
node main.ts   # reads candle lines on stdin, one JSON decision per line on stdout
```

Node 22, no dependencies, no network, no clock, no randomness — two runs on
the same candles give identical decisions.

## Parameters

| Parameter | Value |
|---|---|
| Momentum lookback | 16 bars (4 h) |
| Entry threshold | +225 bps 16-bar return, new 16-bar closing high, last 4 bars ≥ 0, relatively strongest asset |
| Size | 20% of total holdings |
| Trailing stop | 120 bps below peak close since entry |
| Momentum exit | 8-bar return ≤ −80 bps |
| Cooldown after exit | 24 bars |
| No new entries after | step 260 |
| Min-trade fallback | from step 240 if 0 filled trades: 16-bar return > +80 bps, new 8-bar high, 20% |

## Results — `makefun grade-local` (practice window, 1–4 Dec 2026)

| Entry | Score | Final BTC | Worst DD | Trades |
|---|---|---|---|---|
| **One Clean Ride (this repo)** | **1.0054** | **1.0102** | **0.47%** | **6** |
| hold baseline | 1.0000 | 1.0000 | 0.00% | 0 (not prize-eligible) |
| momentum baseline | 0.6209 | 0.7880 | 21.20% | 440 |
| buy-and-hold 100% ETH | 1.0689 | 1.0886 | 1.81% | 1 |
| buy-and-hold 100% RAY | 1.0404 | 1.0921 | 4.73% | 1 |
| buy-and-hold 100% SOL | 1.0261 | 1.0644 | 3.60% | 1 |

Determinism verified: two `grade-local` runs give the identical
`action_log_sha256` (`02f73c1c…540efe6`).

## Hidden tests

Local simulator (exact integer mirror of the house engine, verified to
reproduce `grade-local` to the pBTC). Six 12-hour cold-start blocks of the
practice window, plus synthetic regimes built from the practice window's
own statistics (per-bar sd ~30 bps, AR(1) φ=−0.35, seeds 42/7/123 and
extra seeds 5/99/2026):

| Test | Score |
|---|---|
| Practice window | 1.0054 |
| Block 1 (flat) | 1.0000 |
| Block 2 (flat) | 0.9917 |
| Block 3 (flat) | 0.9968 |
| Block 4 (flat) | 1.0000 |
| Block 5 (rally) | 1.0045 |
| Block 6 (rally) | 0.9958 |
| Synthetic flat | 0.995 (extra seeds 0.996) |
| Synthetic crash (−10%/72 h) | 0.995 (extra seeds 0.996) |
| Synthetic rally (+10%/72 h) | 0.999 (extra seeds 0.997) |
| Synthetic chop | 0.992 (extra seeds 0.996) |
| Burst rally (+10% in 12 h) | 1.0070 |
| Burst crash (−10% in 12 h) | 0.9944 |

Max drawdown in any block: 0.42%. Worst score across all tests: 0.9917.

## Perturbation (±25% on each key parameter)

| Perturbation | Practice | Worst block |
|---|---|---|
| entry 169 bps | 0.9935 | 0.9917 |
| entry 281 bps | 0.9958 | 0.9958 |
| trail 90 bps | 0.9960 | 0.9933 |
| trail 150 bps | 1.0038 | 0.9917 |
| size 25% | 1.0067 | 0.9896 |
| cooldown 18 / 30 | 1.0054 | 0.9917 |
| momentum exit −60 / −100 bps | 1.0054 | 0.9917 |
| lookback 12 / 20 bars | 1.0107 / 0.9968 | 0.9913 / 0.9968 |

No perturbation drops the practice score below 0.99 or any block below
0.989 — the design is not tuned to a knife-edge.

## Grid search (practice window, excerpt)

The chosen point (entry 225 / size 20 / trail 120) is the robust middle,
not the practice maximum. Practice-max points (e.g. entry 200 / size 100 /
trail off: practice 1.0368) collapse to 0.89–0.93 in flat/crash/chop
regimes and fail blocks (min 0.953). Multi-horizon confirmation,
adaptive trailing stops, minimum-hold bars, and momentum-only exits were
all tested and did not beat this design on worst-case score.

## A note on the research brief's numbers

The brief's §2 table ("return window vs BTC: ETH −2.84%…") is actually
the assets' **USD** returns. Quoted in BTC, the practice window is
ETH +9.51%, SOL +7.08%, RAY +9.86% (BTC fell −11.28% in USD while alts
fell only −2.5% to −5%). The kit files hold USD candles; the house
harness quotes them (`o = floor(o_a × 10^12 / o_btc)`). All numbers above
were computed on the correctly quoted series, and the local simulator
reproduces `grade-local` exactly.
