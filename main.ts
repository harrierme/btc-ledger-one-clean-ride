// One Clean Ride — BTC Ledger bot (agent-fun/btc-ledger/v1).
//
// Long-only, one position at a time, 2-6 trades per 72h window. The score is
// final BTC x (1 - worst drawdown), so drawdown protection is half the game:
// entries are strict (a confirmed 4h breakout on the relatively strongest
// asset), exits are faster than entries (tight trailing stop + momentum cut),
// and most of the window is spent flat. Written from scratch for this
// competition; no code is copied from the kit baselines.
//
// Protocol: one JSON line in per candle, exactly one JSON decision out,
// answered before the next line. Prices are integer strings in pBTC.
// All arithmetic is BigInt; no clock, no randomness, no env, no network,
// so two runs on the same candles give identical decisions.
//
// Strategy (see STRATEGY.md for the full reasoning):
//   ENTRY (flat, no pending order, step < 260, past 24-bar cooldown):
//     - 16-bar return >= +225 bps, close at a new 16-bar closing high,
//       last 4 bars not negative, and this asset's 16-bar return is the
//       strongest of ETH/SOL/RAY (relative strength, others on their latest
//       known close).
//     - Size 20% of total holdings. One position at a time.
//   EXIT (while holding):
//     - Trailing stop: close >= 120 bps below the peak close since entry.
//     - Momentum exit: 8-bar return <= -80 bps.
//     - Both sell 100% of the position.
//   FALLBACK (only if zero filled trades by step 240): one 20% buy on a
//     weaker breakout (16-bar return > +80 bps, new 8-bar closing high),
//     so the entry still clears the min-1-trade bar with a positive
//     expectation signal instead of sitting out the prize entirely.

const STEP_MS = 15 * 60 * 1000;
const ASSETS = ['ETH', 'SOL', 'RAY'] as const;
type Asset = (typeof ASSETS)[number];

const LOOKBACK = 16; // bars for the momentum / breakout window (4h)
const ENTRY_BPS = 225; // 16-bar return needed to enter
const SIZE_PCT = 20; // % of total holdings per entry
const TRAIL_BPS = 120; // trailing stop from peak close since entry
const MOM_EXIT_BPS = 80; // 8-bar return that forces an exit
const MOM_EXIT_BARS = 8;
const COOLDOWN_BARS = 24; // bars after an exit fill before a new entry
const NO_ENTRY_AFTER_STEP = 260; // never open after this step
const FALLBACK_FROM_STEP = 240; // min-trade fallback window opens here
const FALLBACK_BPS = 80;
const FALLBACK_BARS = 8;
const FEE_NUM = 9970n;
const FEE_DEN = 10000n;
const UNIT = 1000000000000n; // 1e12: pBTC per BTC, and 1e-12 units per qty unit
const START_PBTC = 1000000000000n;

const HOLD = '{"action":"hold"}\n';

interface Pending {
  side: 'buy' | 'sell';
  spend: bigint; // buy: pBTC committed (0 for sells)
  amount: bigint; // sell: qty in 1e-12 units (0 for buys)
  t: number;
}

interface AssetState {
  closes: bigint[]; // closes seen, oldest first
  pos: bigint; // qty held, in 1e-12 units
  pending: Pending | null;
  peak: bigint; // peak close since entry (0 when flat)
}

const state = new Map<Asset, AssetState>();
for (const a of ASSETS) {
  state.set(a, { closes: [], pos: 0n, pending: null, peak: 0n });
}

let balance = START_PBTC;
let pendingBuySpend = 0n;
let step = -1; // 0-based index of the current 15-minute step
let lastT = -1;
let cooldownUntil = -1; // no entries before this step
let holdingAsset: Asset | null = null;
let tradesFilled = 0;

function latestClose(a: Asset): bigint {
  const s = state.get(a)!;
  return s.closes.length > 0 ? s.closes[s.closes.length - 1] : 0n;
}

/** Total holdings E: BTC balance + positions valued at latest closes. */
function totalHoldings(): bigint {
  let e = balance;
  for (const a of ASSETS) {
    const s = state.get(a)!;
    if (s.pos > 0n) e += (s.pos * latestClose(a)) / UNIT;
  }
  return e;
}

/** Basis points of (now - then) / then, floored; then > 0. */
function bps(now: bigint, then: bigint): bigint {
  return ((now - then) * 10000n) / then;
}

function maxClose(s: AssetState, fromBack: number, excludeLast: number): bigint {
  // Max close over the `fromBack` closes ending `excludeLast` bars before the last.
  const cs = s.closes;
  const end = cs.length - excludeLast; // exclusive
  const start = Math.max(0, end - fromBack);
  let m = cs[start];
  for (let i = start + 1; i < end; i++) if (cs[i] > m) m = cs[i];
  return m;
}

/**
 * Resolve a pending order for this asset at this line's open. A pending
 * order fills only when this line is exactly one step after the order's
 * line; a later line means the asset had no candle next step (rejected).
 */
function resolveFill(a: Asset, t: number, open: bigint): void {
  const s = state.get(a)!;
  const pd = s.pending;
  if (pd === null) return;
  s.pending = null;
  if (t !== pd.t + STEP_MS) {
    // Rejected: no candle at the next step. Release reserved buy funds.
    if (pd.side === 'buy') pendingBuySpend -= pd.spend;
    return;
  }
  if (pd.side === 'buy') {
    pendingBuySpend -= pd.spend;
    const qty = ((pd.spend * FEE_NUM) / FEE_DEN) * UNIT / open;
    if (qty === 0n) return; // rejected at the fill: zero quantity
    balance -= pd.spend;
    s.pos += qty;
    s.peak = open;
    tradesFilled += 1;
    holdingAsset = a;
  } else {
    if (pd.amount === 0n || s.pos === 0n) return;
    const qty = pd.amount > s.pos ? s.pos : pd.amount;
    const proceeds = ((qty * open) / UNIT) * FEE_NUM / FEE_DEN;
    balance += proceeds;
    s.pos -= qty;
    tradesFilled += 1;
    if (s.pos === 0n) {
      holdingAsset = null;
      cooldownUntil = step + COOLDOWN_BARS;
      s.peak = 0n;
    }
  }
}

function decide(line: string): string {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== 'string' ||
    (asset !== 'ETH' && asset !== 'SOL' && asset !== 'RAY') ||
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' ||
    typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD;
  }
  const a = asset as Asset;
  const s = state.get(a)!;
  const o = BigInt(open);
  const k = BigInt(close);

  if (t !== lastT) {
    lastT = t as number;
    step += 1;
  }

  resolveFill(a, t as number, o);
  s.closes.push(k);

  // ---- Holding this asset: exits are faster than entries. ----
  if (s.pos > 0n) {
    if (k > s.peak) s.peak = k;
    const trailHit = ((s.peak - k) * 10000n) / s.peak >= BigInt(TRAIL_BPS);
    let momHit = false;
    if (s.closes.length >= MOM_EXIT_BARS + 1) {
      const r8 = bps(k, s.closes[s.closes.length - MOM_EXIT_BARS - 1]);
      momHit = r8 <= BigInt(-MOM_EXIT_BPS);
    }
    if (trailHit || momHit) {
      const e = totalHoldings();
      let amt = (e * UNIT) / k; // sell 100%: holdings' worth at the latest close
      if (amt > s.pos) amt = s.pos;
      s.pending = { side: 'sell', spend: 0n, amount: amt, t: t as number };
      return '{"action":"sell","pct":100}\n';
    }
    return HOLD;
  }

  // ---- Flat in this asset. ----
  if (holdingAsset !== null || s.pending !== null) return HOLD;
  for (const other of ASSETS) {
    if (state.get(other)!.pending !== null) return HOLD;
  }
  if (step >= NO_ENTRY_AFTER_STEP) return HOLD;
  if (step < cooldownUntil) return HOLD;

  const hist = s.closes;
  const lb = LOOKBACK;
  if (hist.length < lb + 1) return HOLD;
  const rLb = bps(k, hist[hist.length - lb - 1]);
  const fallbackArmed =
    tradesFilled === 0 && step >= FALLBACK_FROM_STEP && rLb > BigInt(FALLBACK_BPS);

  if (!fallbackArmed) {
    if (rLb < BigInt(ENTRY_BPS)) return HOLD;
    if (k < maxClose(s, lb, 1)) return HOLD; // must print a new 16-bar closing high
    if (hist.length >= 5 && bps(k, hist[hist.length - 5]) < 0n) return HOLD;
  } else {
    if (k < maxClose(s, FALLBACK_BARS, 1)) return HOLD;
  }

  // Relative strength: this asset's 16-bar return must be the strongest.
  for (const other of ASSETS) {
    if (other === a) continue;
    const os = state.get(other)!;
    if (os.closes.length >= lb + 1) {
      const orLb = bps(latestClose(other), os.closes[os.closes.length - lb - 1]);
      if (orLb > rLb) return HOLD;
    }
  }

  const spend = (totalHoldings() * BigInt(SIZE_PCT)) / 100n;
  if (spend > balance - pendingBuySpend) return HOLD;
  s.pending = { side: 'buy', spend, amount: 0n, t: t as number };
  pendingBuySpend += spend;
  return `{"action":"buy","pct":${SIZE_PCT}}\n`;
}

async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

for await (const line of stdinLines()) {
  if (!process.stdout.write(decide(line))) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}
