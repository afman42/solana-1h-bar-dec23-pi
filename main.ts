// Solana 1H Bar Paper Sprint entry: volatility-adjusted multi-lookback momentum.
// Why this beats equal-weight buy-and-hold: it only holds symbols in a confirmed
// uptrend (positive risk-adjusted momentum), cuts losers early on a 4-bar drop,
// rides winners with hysteresis, and sits in cash when nothing trends up.

import { runBars, type BarsState, type Batch, type BuyInput, type OrderInput } from './vendor/makefun-bars.ts';

const LOOKBACKS = [2, 6, 14] as const;
const WEIGHTS = [0.5, 0.32, 0.18] as const;
const SCORE_THRESHOLD = 0.05;
const EMERGENCY_RET = Math.log(0.972); // ~ -2.8% over 4 bars = cut the loser
const MAX_SLIPPAGE_BPS = 1000;

// Per-symbol close history (human prices) for every hello symbol.
const hist = new Map<string, number[]>();
// Pending buys remembered when a rebalance sold first (proceeds settle next bar).
let pendingBuys: string[] | null = null;
// Seq at which each symbol was last bought; blocks whipsaw re-sells one bar later.
const boughtSeq = new Map<string, number>();
// First tradable batch with scores has triggered its rebalance.
let firstRebalanceDone = false;

function appendHistory(state: BarsState, batch: Batch): void {
  for (const s of state.hello.symbols) {
    const h = hist.get(s.symbol);
    const raw = state.close(s.symbol);
    if (raw === null) {
      // Unpriced: repeat last close so lookbacks stay aligned; skip if never priced.
      if (h !== undefined && h.length > 0) h.push(h[h.length - 1]!);
      continue;
    }
    const px = Number(raw) / 10 ** s.price_scale;
    if (h === undefined) hist.set(s.symbol, [px]);
    else h.push(px);
  }
}

function score(symbol: string): number | null {
  const h = hist.get(symbol);
  if (h === undefined || h.length <= 2) return null;
  const last = h[h.length - 1]!;
  const n = h.length;
  // Population stdev of the last min(14, available) one-bar log returns.
  const rcount = Math.min(14, n - 1);
  const rets: number[] = [];
  for (let i = n - rcount; i < n; i++) rets.push(Math.log(h[i]! / h[i - 1]!));
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const vol = Math.sqrt(rets.reduce((a, r) => a + (r - mean) ** 2, 0) / rets.length);

  let sum = 0;
  let wsum = 0;
  for (let k = 0; k < LOOKBACKS.length; k++) {
    const lb = LOOKBACKS[k]!;
    const w = WEIGHTS[k]!;
    if (n > lb) {
      // Longer lookbacks confirm a trend; vol scaling keeps noisy spikes from dominating.
      const ret = Math.log(last / h[n - 1 - lb]!);
      sum += (w * ret) / (vol * Math.sqrt(lb) + 1e-9);
      wsum += w;
    }
  }
  if (wsum === 0) return null;
  return sum / wsum;
}

function isEmergencyExit(symbol: string): boolean {
  const h = hist.get(symbol);
  if (h === undefined || h.length <= 4) return false;
  const ret4 = Math.log(h[h.length - 1]! / h[h.length - 5]!);
  const s = score(symbol);
  return ret4 < EMERGENCY_RET && s !== null && s < 0;
}

function sendBuys(state: BarsState, symbols: string[], seq: number, sellsCount: number): OrderInput[] {
  const held = state.positions;
  const entering = symbols.filter((sym) => {
    if (held.has(sym)) return false;
    return state.close(sym) !== null; // unpriced buys get rejected, skip them
  });
  if (entering.length === 0) return [];
  const minNotional = BigInt(state.hello.fees.min_notional_quote_units);
  const per = state.cash / BigInt(entering.length);
  const orders: OrderInput[] = [];
  const room = state.hello.caps.max_orders_per_bar - sellsCount;
  for (const sym of entering) {
    if (orders.length >= room) break;
    let slice = per;
    const cashCap = (state.cash * 30n) / 100n; // 30% of cash: one symbol never takes more than that in a reply
    if (cashCap < slice) slice = cashCap;
    const wr = state.weightRoom(sym);
    if (wr < slice) slice = wr; // never breach the per-symbol weight cap
    if (slice <= 0n || slice < minNotional) continue;
    const order: BuyInput = {
      side: 'buy',
      symbol: sym,
      notional_quote_units: slice,
      max_slippage_bps: MAX_SLIPPAGE_BPS,
    };
    orders.push(order);
    boughtSeq.set(sym, seq);
  }
  return orders;
}

runBars({
  onHello() {
    // Fresh run state.
    hist.clear();
    pendingBuys = null;
    boughtSeq.clear();
    firstRebalanceDone = false;
  },

  onBatch(state, batch) {
    appendHistory(state, batch);
    const seq = batch.seq;

    // Never trade during warm-up: orders there are rejected by the harness.
    if (state.warmingUp) return [];

    // Pending buys (from a rebalance that had to sell first): send them and nothing else.
    if (pendingBuys !== null) {
      const symbols = pendingBuys;
      pendingBuys = null;
      return sendBuys(state, symbols, seq, 0);
    }

    // Emergency exits run on every tradable batch, even between rebalances:
    // a sharp 4-bar drop with negative momentum is a falling knife, cut it.
    const heldSymbols = [...state.positions.keys()];
    const emergency = heldSymbols.filter((sym) => isEmergencyExit(sym));

    const scores: { symbol: string; score: number }[] = [];
    for (const s of state.hello.symbols) {
      const sc = score(s.symbol);
      if (sc !== null) scores.push({ symbol: s.symbol, score: sc });
    }

    const wantRebalance = firstRebalanceDone ? seq % 2 === 0 : scores.length > 0;

    if (!wantRebalance) {
      // Between rebalances: only emergency exits.
      if (emergency.length === 0) return [];
      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_bar;
      for (const sym of emergency) {
        if (orders.length >= cap) break;
        const pos = state.positions.get(sym)!;
        orders.push({ side: 'sell', symbol: sym, qty: pos.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
      }
      return orders;
    }

    firstRebalanceDone = true;

    // Rank all scored symbols best first; ties by symbol name ascending.
    scores.sort((a, b) => (b.score - a.score) || (a.symbol < b.symbol ? -1 : a.symbol > b.symbol ? 1 : 0));

    const slots = Math.min(4, state.hello.caps.max_open_positions, state.hello.caps.max_orders_per_bar);
    const target: string[] = scores.slice(0, slots).filter((x) => x.score > SCORE_THRESHOLD).map((x) => x.symbol);

    // Hysteresis: a held symbol ranked within slots+1 and still positive keeps its slot,
    // replacing the weakest non-held target member. Reduces turnover (fees) on small dips.
    const ranked = scores.filter((x) => x.score > SCORE_THRESHOLD);
    const kept = ranked.slice(0, slots + 1).filter((x) => state.positions.has(x.symbol));
    for (const k of kept) {
      if (target.includes(k.symbol)) continue;
      if (target.length < slots) {
        target.push(k.symbol);
      } else {
        // Replace the lowest-ranked non-held member of the target.
        for (let i = target.length - 1; i >= 0; i--) {
          if (!state.positions.has(target[i]!)) {
            target[i] = k.symbol;
            break;
          }
        }
      }
    }

    // Sells: emergency exits plus held symbols no longer in the target.
    const sells: string[] = [];
    const cap = state.hello.caps.max_orders_per_bar;
    const toSell = new Set<string>(emergency);
    for (const sym of state.positions.keys()) {
      if (!target.includes(sym)) toSell.add(sym);
    }
    for (const sym of toSell) {
      const bs = boughtSeq.get(sym);
      // Anti-whipsaw: never sell something bought in the immediately preceding batch
      // (a fresh entry still settling) unless it is an emergency exit.
      const nonEmergency = !emergency.includes(sym);
      if (nonEmergency && bs !== undefined && seq - bs < 2) continue;
      sells.push(sym);
    }

    const orders: OrderInput[] = [];
    for (const sym of sells) {
      if (orders.length >= cap) break;
      const pos = state.positions.get(sym);
      if (pos === undefined) continue;
      orders.push({ side: 'sell', symbol: sym, qty: pos.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
    }

    if (orders.length > 0) {
      // Sells settle next bar: remember the target names we still need to buy.
      pendingBuys = target.filter((sym) => !state.positions.has(sym));
      return orders;
    }

    // No sells: buy target symbols not held right now.
    const buys = sendBuys(state, target, seq, 0);
    return buys;
  },
});
