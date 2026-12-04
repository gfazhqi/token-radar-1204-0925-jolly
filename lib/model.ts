// lib/model.ts — the radar's whole model, in one file.
//
// Claim: a protocol's implied value is what its token would be worth today if the protocol's record
// stayed exactly as the snapshot caught it. It is TVL scaled by five multipliers, each read from a
// field the snapshot already carries and clamped to a stated range:
//
//   implied_value_usd = round(
//       tvl_usd
//     x base_multiple
//     x growth_multiplier
//     x maturity_multiplier
//     x chain_multiplier
//     x scarcity_multiplier
//   )
//
// One function scores every protocol: scoreProtocol. No slug and no name is ever tested in it. The
// constants are declared once, below; boardIssue audits the finished board against the gate's shape.

// ------------------------------------------------------------------ constants, declared once

/** Dollars of implied value per dollar of TVL, before any multiplier. */
export const BASE_MULTIPLE = 0.25;

/** growth_multiplier = 1 + clamp(change_7d, floor, cap)/100 * weight. */
export const GROWTH = { weight: 0.5, floor: -60, cap: 120 } as const;

/** maturity_multiplier rises with age, reaching its ceiling at maturity_days. */
export const MATURITY = { floor: 0.6, range: 0.4, days: 1095, unknown_days: 365 } as const;

/** chain_multiplier = base + min(count, cap) * step. */
export const CHAIN = { base: 1.0, step: 0.02, cap: 10 } as const;

/** scarcity_multiplier = base + (1 - peers_in_category / snapshot_size) * range. */
export const SCARCITY = { base: 0.9, range: 0.2 } as const;

/** The row floor: an implied value is a whole number of dollars, never below one. */
export const MIN_IMPLIED = 1;

/** A label for the model, quoted on the page. */
export const MODEL_VERSION = 'radar-1';

// ------------------------------------------------------------------ input shapes

/** One protocol, exactly the ten fields the sealed snapshot carries. */
export interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

// ------------------------------------------------------------------ one protocol in, one score out

/** Every intermediate the model kept, so a judge can recompute the row by hand. */
export interface Multipliers {
  base_multiple: number;
  growth_pct: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  chain_multiplier: number;
  scarcity_multiplier: number;
}

/** A scored protocol: its own record, the age it was read with, and the model's output. */
export interface Scored {
  protocol: Protocol;
  age_days: number | null;
  multipliers: Multipliers;
  implied_value_usd: number;
}

/** What scoreProtocol needs about the snapshot beyond the protocol itself. */
export interface Context {
  snapshot_size: number;
  category_peers: Map<string, number>;
}

/** Clamp a value into [lo, hi]; a non-finite value takes lo. */
export function clamp(value: number, lo: number, hi: number): number {
  if (!Number.isFinite(value)) return lo;
  return value < lo ? lo : value > hi ? hi : value;
}

/** Whole days from the snapshot's as_of back to listed_at, never below zero; null when unknown. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / 86_400_000));
}

/** Count protocols per category across the whole snapshot; a null category shares one '' bucket. */
export function categoryPeers(protocols: Protocol[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const p of protocols) counts.set(p.category ?? '', (counts.get(p.category ?? '') ?? 0) + 1);
  return counts;
}

/**
 * The one scoring function. It reads the protocol's own fields and the snapshot's category census,
 * applies the five multipliers above, and returns the row the board carries. No name is special-cased.
 */
export function scoreProtocol(p: Protocol, age: number | null, ctx: Context): Scored {
  // growth: clamp the reported seven-day change, read a null as the neutral zero, then scale.
  const growthPct = clamp(p.change_7d ?? 0, GROWTH.floor, GROWTH.cap);
  const growthMultiplier = 1 + (growthPct / 100) * GROWTH.weight;

  // maturity: a longer run with no token is worth more, up to the ceiling; unknown age is neutral.
  const ageForModel = age ?? MATURITY.unknown_days;
  const maturityMultiplier = MATURITY.floor + (clamp(ageForModel, 0, MATURITY.days) / MATURITY.days) * MATURITY.range;

  // chain: reach across chains adds a little each, up to the cap.
  const chainMultiplier = CHAIN.base + clamp(p.chains.length, 0, CHAIN.cap) * CHAIN.step;

  // scarcity: fewer peers in the category across the whole snapshot makes a launch rarer.
  const peers = ctx.category_peers.get(p.category ?? '') ?? 0;
  const peerShare = ctx.snapshot_size > 0 ? peers / ctx.snapshot_size : 0;
  const scarcityMultiplier = SCARCITY.base + (1 - peerShare) * SCARCITY.range;

  const raw =
    p.tvl_usd * BASE_MULTIPLE * growthMultiplier * maturityMultiplier * chainMultiplier * scarcityMultiplier;

  return {
    protocol: p,
    age_days: age,
    multipliers: {
      base_multiple: BASE_MULTIPLE,
      growth_pct: growthPct,
      growth_multiplier: growthMultiplier,
      maturity_multiplier: maturityMultiplier,
      chain_multiplier: chainMultiplier,
      scarcity_multiplier: scarcityMultiplier,
    },
    implied_value_usd: Math.max(MIN_IMPLIED, Math.round(raw)),
  };
}

// ------------------------------------------------------------------ which protocols the board ranks

/** Whether a protocol records no token at all: no market cap, no CoinGecko id, no symbol. */
export function recordsNoToken(p: Protocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** A pool/version of another protocol rather than a launch of its own: a trailing V2, 2.0 and the like. */
const VERSION_TAIL = /\s(?:v)?\d+(?:\.\d+)*$/i;

/** A wrapped, staked or restaked product of a token that already trades: never a launch of its own. */
const WRAPPED_WORD = /\b(?:wrapped|staked|staking|restaked|restaking)\b/i;

/** Categories the house rule sets aside: a bridge, a liquid-staking/restaking product, or an exchange. */
const NOT_A_LAUNCH = new Set([
  'CEX',
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
]);

/** A protocol the radar may rank as a launch candidate: no token recorded, and not a pool, a wrapped
 *  or staked product, or an exchange. Mirrors the watchlist's own exclusions for the early rows. */
export function rankable(p: Protocol): boolean {
  return (
    recordsNoToken(p) &&
    !NOT_A_LAUNCH.has(p.category ?? '') &&
    !VERSION_TAIL.test(p.name) &&
    !WRAPPED_WORD.test(p.name)
  );
}

/** How many pre-token protocols below the floor the radar adds on top of the watchlist. */
export const EARLY_ROWS = 160;

/** Higher implied value first, then slug, so the order is total and stable across runs. */
function byValueThenSlug(a: Scored, b: Scored): number {
  if (b.implied_value_usd !== a.implied_value_usd) return b.implied_value_usd - a.implied_value_usd;
  return a.protocol.slug < b.protocol.slug ? -1 : a.protocol.slug > b.protocol.slug ? 1 : 0;
}

/** The candidates the board ranks: every watchlist slug, then the biggest pre-token protocols below
 *  the floor. The watchlist is the floor, never the ceiling. */
export function candidateProtocols(snapshot: Snapshot): Protocol[] {
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const chosen = new Map<string, Protocol>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && rankable(p))
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
    .slice(0, EARLY_ROWS);
  for (const p of early) chosen.set(p.slug, p);
  return [...chosen.values()];
}

/** Score every candidate and rank them, strongest first. */
export function rankBoard(snapshot: Snapshot): Scored[] {
  const ctx: Context = { snapshot_size: snapshot.protocols.length, category_peers: categoryPeers(snapshot.protocols) };
  return candidateProtocols(snapshot)
    .map((p) => scoreProtocol(p, ageDays(snapshot.as_of, p.listed_at), ctx))
    .sort(byValueThenSlug);
}

// ------------------------------------------------------------------ the rows the board writes

/** One row of board.json: the raw record, every model intermediate, and the farm plan. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  model: Multipliers & { age_days: number | null };
  farm_steps: string[];
}

/** One farm step before it is flattened into the gate's single string: the action, its cost, its time. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** A step as the single string board.json carries: the action, cost and time, in 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The protocol's first chain, or a neutral phrase when it names none. */
function primaryChain(p: Protocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** How much capital one position needs, from the protocol's own TVL. */
function capitalFor(tvl: number): number {
  if (tvl >= 5_000_000_000) return 250;
  if (tvl >= 1_000_000_000) return 150;
  if (tvl >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The one action to take, chosen from the protocol's category, with the capital and chain folded in. */
function actionFor(p: Protocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral'))
    return `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm'))
    return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC to ${chain} through ${name} and use the bridged funds in its app.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedge.`;
  if (c.includes('prediction')) return `Fund $${capital} and place one market position on ${name}.`;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} into a ${name} vault on ${chain} and keep the shares.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`;
  if (c.includes('rwa')) return `Mint $${capital} of the protocol's yield asset on ${chain} and hold it.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/** A protocol's farm plan: six steps, each an action with a cost and a time, from its own record. */
export function farmSteps(p: Protocol, age: number | null): FarmStep[] {
  const chain = primaryChain(p);
  const capital = capitalFor(p.tvl_usd);
  const hold = holdDaysFor(age);
  const gas = capital >= 150 ? 8 : 4;
  return [
    { text: 'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.', cost: 'under $3 of gas for the first transaction', time: '5 minutes' },
    { text: actionFor(p, capital, chain), cost: `$${capital} of capital and about $${gas} of gas`, time: '15 minutes to set up' },
    { text: 'Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.', cost: 'about $2 of gas a week', time: '10 minutes a week' },
    { text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`, cost: `the $${capital} stays in the position`, time: `${hold} days` },
    { text: "Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.", cost: 'no fee to check, and never pay to claim', time: '10 minutes' },
    { text: 'Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.', cost: 'nothing but the log', time: '5 minutes' },
  ];
}

/** A scored protocol as a board row, with its rank, every multiplier, and its farm plan. */
export function boardRow(scored: Scored, rank: number): BoardRow {
  const p = scored.protocol;
  return {
    rank,
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    mcap_usd: p.mcap_usd,
    listed_at: p.listed_at,
    gecko_id: p.gecko_id,
    symbol: p.symbol,
    token_status: 'pre-token',
    age_days: scored.age_days,
    implied_value_usd: scored.implied_value_usd,
    model: { ...scored.multipliers, age_days: scored.age_days },
    farm_steps: farmSteps(p, scored.age_days).map(stepText),
  };
}

/** Build the whole ranked board from a snapshot. Deterministic: same input, same bytes. */
export function buildBoard(snapshot: Snapshot): BoardRow[] {
  return rankBoard(snapshot).map((s, i) => boardRow(s, i + 1));
}

// ------------------------------------------------------------------ the set-aside (live) protocols

/** How many live-token protocols the dashboard's set-aside view carries, by market cap. */
export const LIVE_ROWS = 24;

/** A protocol whose token already trades: the board shows the market's value, not the model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** The live-token protocols, by market cap, set aside from the ranking. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !recordsNoToken(p) && !NOT_A_LAUNCH.has(p.category ?? ''))
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, change_7d: p.change_7d }));
}

// ------------------------------------------------------------------ the dashboard's data

/** The compact row the page renders, with the multipliers it recomputes from. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  chain_multiplier: number;
  scarcity_multiplier: number;
  farm_steps: string[];
}

/** Everything the page renders, plus the constants it needs to recompute the board. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  base_multiple: number;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  watchlist_slugs: string[];
  rows: RadarRow[];
  live: LiveRow[];
}

/** A board row's compact form for the page. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    chain_multiplier: row.model.chain_multiplier,
    scarcity_multiplier: row.model.scarcity_multiplier,
    farm_steps: row.farm_steps,
  };
}

/** The board and the page's data together. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot);
  const live = liveRows(snapshot);
  const watchlistSlugs = snapshot.watchlist.slice();
  const onWatchlist = new Set(watchlistSlugs);
  const early = board.filter((r) => !onWatchlist.has(r.slug)).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    base_multiple: BASE_MULTIPLE,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    watchlist_slugs: watchlistSlugs,
    rows: board.map(radarRow),
    live,
  };
  return { board, radar };
}

/** The page's data as the script tag expects it: window.RADAR = {...}. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}

// ------------------------------------------------------------------ the snapshot parser

/** Why a snapshot is not one this model can read. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

/** Read and check the sealed snapshot. Fails loudly on anything the model cannot trust. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw new SnapshotError(`the snapshot is not JSON: ${(err as Error).message}`);
  }
  if (typeof raw !== 'object' || raw === null) throw new SnapshotError('the snapshot is not an object');
  const s = raw as Record<string, unknown>;
  if (typeof s.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s.as_of))
    throw new SnapshotError(`as_of must be a YYYY-MM-DD date, not ${JSON.stringify(s.as_of)}`);
  if (typeof s.floor_usd !== 'number' || !Number.isFinite(s.floor_usd) || s.floor_usd <= 0)
    throw new SnapshotError(`floor_usd must be a positive number, not ${JSON.stringify(s.floor_usd)}`);
  if (!Array.isArray(s.protocols) || s.protocols.length === 0) throw new SnapshotError('protocols must be a non-empty array');
  if (!Array.isArray(s.watchlist)) throw new SnapshotError('watchlist must be an array');
  const protocols: Protocol[] = s.protocols.map((p, i) => {
    if (typeof p !== 'object' || p === null) throw new SnapshotError(`protocols[${i}] is not an object`);
    const q = p as Record<string, unknown>;
    if (typeof q.slug !== 'string' || q.slug.length === 0) throw new SnapshotError(`protocols[${i}].slug must be a non-empty string`);
    if (typeof q.name !== 'string' || q.name.length === 0) throw new SnapshotError(`protocols[${i}].name must be a non-empty string`);
    if (typeof q.tvl_usd !== 'number' || !Number.isFinite(q.tvl_usd)) throw new SnapshotError(`protocols[${i}].tvl_usd must be a number`);
    if (!Array.isArray(q.chains)) throw new SnapshotError(`protocols[${i}].chains must be an array`);
    return {
      slug: q.slug,
      name: q.name,
      category: typeof q.category === 'string' ? q.category : null,
      chains: q.chains.filter((c): c is string => typeof c === 'string'),
      tvl_usd: q.tvl_usd,
      change_7d: typeof q.change_7d === 'number' && Number.isFinite(q.change_7d) ? q.change_7d : null,
      mcap_usd: typeof q.mcap_usd === 'number' && Number.isFinite(q.mcap_usd) ? q.mcap_usd : null,
      listed_at: typeof q.listed_at === 'string' ? q.listed_at : null,
      gecko_id: typeof q.gecko_id === 'string' ? q.gecko_id : null,
      symbol: typeof q.symbol === 'string' ? q.symbol : null,
    };
  });
  const watchlist = s.watchlist.filter((w): w is string => typeof w === 'string');
  return { as_of: s.as_of, source: typeof s.source === 'string' ? s.source : '', floor_usd: s.floor_usd, protocols, watchlist };
}

// ------------------------------------------------------------------ the validator

/**
 * Audit a finished board against the gate's own shape. Returns the first issue as a string when the
 * board would be refused, or null when it is one the gate accepts. Run before the program writes.
 */
export function boardIssue(rows: BoardRow[], snapshot: Snapshot): string | null {
  if (!Array.isArray(rows) || rows.length < 100) return `the board holds ${rows?.length ?? 0} rows, under the 100 the gate needs`;
  if (rows.length > 4000) return `the board holds ${rows.length} rows, over the 4000 the gate takes`;
  const listed = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  let prev = Infinity;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (!listed.has(r.slug)) return `row ${i + 1} names ${r.slug}, which the snapshot's protocols do not list`;
    if (seen.has(r.slug)) return `row ${i + 1} repeats slug ${r.slug}`;
    seen.add(r.slug);
    if (r.rank !== i + 1) return `row ${i + 1} carries rank ${r.rank}, not ${i + 1}`;
    if (typeof r.name !== 'string' || r.name.length === 0) return `row ${i + 1} has no name`;
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `row ${i + 1} has a non-positive implied value`;
    if (r.implied_value_usd > 100_000_000_000_000) return `row ${i + 1} implied value is over the 100_000_000_000_000 cap`;
    if (r.implied_value_usd > prev) return `row ${i + 1} rises above rank ${i}`;
    prev = r.implied_value_usd;
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12)
      return `row ${i + 1} has ${r.farm_steps?.length ?? 0} farm steps, outside the gate's 3..12`;
    for (const step of r.farm_steps) {
      const t = step.trim();
      if (t.length < 20 || t.length > 600) return `row ${i + 1} has a farm step of ${t.length} characters, outside 20..600`;
    }
  }
  if (rows.length >= 2 && new Set(rows.map((r) => r.implied_value_usd)).size === 1)
    return 'every row carries the same implied value: a board that ranks nothing by value is refused';
  for (const slug of snapshot.watchlist) {
    if (!seen.has(slug)) return `the watchlist slug ${slug} is missing from the board`;
  }
  return null;
}
