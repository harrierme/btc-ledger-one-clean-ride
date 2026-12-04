# STRATEGY.md — One Clean Ride (BTC Ledger)

Competition: "BTC Ledger: Trade 14 Assets, Keep the Most BTC"
(`u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4`)

## How the bot decides

The score is `final BTC × (1 − worst drawdown)`. A 1% drawdown costs exactly
as much score as 1% of final BTC, and drawdown is far easier to accumulate
than profit — so this bot is built to **not bleed first, catch one clean
ride second**. It is long-only versus BTC, holds at most one position at a
time, and spends most of the 72-hour window flat.

### Entry (all conditions must hold)

1. The bot is flat (no position in any asset, no order waiting to fill) and
   past its 24-bar cooldown after the last exit fill.
2. Step < 260 (never open a position in the last 28 steps: a late order
   cannot fill profitably before the forced sale at the last close).
3. The asset's **16-bar return ≥ +225 bps** (4-hour momentum).
4. The close prints a **new 16-bar closing high** (breakout, not a bounce
   inside a range).
5. The **last 4 bars are not negative** (no buying into a 1-bar spike top).
6. This asset's 16-bar return is the **strongest of ETH / SOL / RAY**
   (relative strength; the other two are judged on their latest known
   close). The three assets correlate ~0.5–0.8, so this is one bet on
   "alts vs BTC" — the bot takes the strongest flavour, never all three.
7. Size: **20% of total holdings**.

Cold start: no entry is possible before 17 bars of history exist.

### Exit (either condition sells 100% of the position)

- **Trailing stop: 120 bps below the peak close since entry.** Exits are
  faster than entries; a ride that gives back 1.2% from its peak is over.
- **Momentum exit: 8-bar return ≤ −80 bps.** Cuts a dump early instead of
  waiting for the trailing stop to confirm it.

After an exit fills, a **24-bar cooldown** blocks re-entry (no top-chasing).

### Fallback (min-1-trade insurance)

If zero trades have filled by step 240, the bot takes one 20% buy on a
weaker breakout (16-bar return > +80 bps, new 8-bar closing high). An
entry with no filled trade ranks below every entry that traded and takes
no prize, so a flat finish is worthless — but the fallback still requires
a genuine momentum signal, never a blind filler trade. In the practice
window the normal entry fires first, so the fallback never triggers
there. In synthetic regimes with no normal entry by step 240 it can
trigger (verified: it fires in the synthetic crash regime, seed 123,
and in burst-crash, seed 99) — its effect is small (synthetic crash
0.995 with the fallback modelled vs 0.999 without, still above the
0.97 gate).

## Why these parameters

Grid-tested on the practice window (1–4 Dec 2026, 288 steps) plus
six 12-hour cold-start blocks and synthetic regimes (flat / crash / rally /
chop / burst-rally / burst-crash, several seeds). Full tables in README.md.

- **Entry +225 bps / size 20% / trail 120 bps** is the robust middle of the
  grid — not the practice-window maximum. ±25% perturbations of every key
  parameter keep the practice score ≥ 0.99 and every block ≥ 0.99.
- **Size 20%** (the minimum): one round-trip costs 60 bps × 20% = 12 bps
  of total holdings. At 60% size the same whipsaw costs 3× as much, and
  the synthetic flat/crash scores collapse.
- **Trail 120 bps** (not 60): the 15-minute noise is ~30 bps/bar, so a
  60 bps trail gets shaken out of real rallies by ordinary pullbacks;
  120 bps rides through them while still cutting dumps fast (the
  momentum exit fires first in a real dump).
- **No EMA(120), no 1-bar momentum, no scalping, no rotation.**
  Autocorrelation of 15-minute returns is ≈ 0, a round-trip costs
  60 bps against ~30–45 bps of per-bar noise, and the three assets move
  together — all three of those designs lose money after fees in testing.
- **No short / leverage** (the protocol does not support it).

## What the bot tracks (its own ledger)

The bot mirrors the engine exactly with integer (`BigInt`) arithmetic:
BTC balance, positions per asset, and pending orders. A buy's spend is
`floor(E × 20 / 100)` where E is total holdings at the decision; it fills
at the next candle's open for `floor(spend × 9970 / 10000)` worth of the
asset. A sell's quantity is `floor(E × 10^12 / latest close)` capped at
the position, filled at the next open for `floor(value × 9970 / 10000)`.
An order whose asset has no candle at the next step is rejected and its
funds released. The bot never reads the clock, environment, randomness,
or network, so two runs on the same candles give identical decisions.

## Results (grade-local, practice window)

- Score **1.0054**, final BTC **1.0102**, worst drawdown **0.47%**,
  6 trades. Baselines for comparison: hold 1.0000 (0 trades, not
  prize-eligible), momentum 0.6209 (440 trades). Buy-and-hold 100% ETH
  scores 1.0689 on practice — but with 1.81% drawdown and no protection
  if the final window falls instead of rallying; this bot trades that
  upside for a worst-case floor near 0.99 across all tested regimes.

## Honest limits

- Practice is one 72-hour window (flat 48h, then alts +10% vs BTC in
  24h). The final window is a different, unseen regime.
- In a steady-drift rally the bot scores ~1.00, not the 1.02+ the
  research brief hoped for — a 16-point grid over size {40,50} × trail
  {200,250} × momentum-exit {120,150} × entry {175,200} proves no tested
  design reaches 1.02 in a rally without dropping below 0.99 in
  flat/crash/chop regimes (best rally 1.019, at flat 0.978 / crash
  0.976). The design bets that not bleeding beats swinging for a rally
  that may not come.
- Top-3 probability is low (~1–3%): 1,553+ entries, 3 paid places.
