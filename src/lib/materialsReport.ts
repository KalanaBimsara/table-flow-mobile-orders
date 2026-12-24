import { formatColourName } from './utils';

/** An order_tables row, as far as materials are concerned. */
export type MaterialItemRow = {
  order_id: string | null;
  size: string;
  quantity: number;
  colour: string | null;
  top_colour: string | null;
  frame_colour: string | null;
  leg_size: string | null;
  leg_shape: string | null;
  leg_height: string | null;
  l_shape_orientation: string | null;
};

export const SIDE_BARS_PER_TABLE = 2;
export const LEGS_PER_TABLE = 2;

const NOT_SET = 'Not set';

export type MaterialRow = { labels: string[]; counts: Record<string, number>; total: number };

/** One table of the report: label columns, then one column per colour, then a total. */
export type MaterialSection = {
  key: 'bars' | 'legs' | 'tops';
  title: string;
  labelHeaders: string[];
  colours: string[];
  rows: MaterialRow[];
  totals: Record<string, number>;
  total: number;
};

export type MaterialsReport = {
  orders: number;
  tables: number;
  bars: MaterialSection;
  legs: MaterialSection;
  tops: MaterialSection;
  /** Pieces needed per leg shape, most first; O, K and U are always present. */
  legShapes: { shape: string; pieces: number }[];
};

// Sizes are in inches, but some custom sizes are typed in feet ("4x8").
// No table is 16 inches long, so a plain size that small must be feet.
const MAX_FEET = 16;

type ParsedSize = { label: string; width: number; length: number | null };

export function parseTableSize(raw: string): ParsedSize {
  const label = (raw || '').trim() || NOT_SET;
  const match = /(\d+(?:\.\d+)?)\s*(ft)?\s*[x×]\s*(\d+(?:\.\d+)?)\s*(ft)?/i.exec(label);
  if (!match) return { label, width: Infinity, length: null };

  let short = Math.min(Number(match[1]), Number(match[3]));
  let long = Math.max(Number(match[1]), Number(match[3]));
  if (match[2] || match[4] || long <= MAX_FEET) {
    short *= 12;
    long *= 12;
  }
  // Plain sizes become width x length in inches, so 4x8 and 96x48 join 48x96.
  // Named products (dining, bench) keep their own name.
  const isPlain = match[0].trim() === label;
  return { label: isPlain ? `${short}x${long}` : label, width: short, length: long };
}

/** 48 -> `48" (4ft)`; measures that are not whole or half feet stay in inches. */
export const formatInches = (inches: number | null) =>
  inches === null ? '—' : inches % 6 === 0 ? `${inches}" (${inches / 12}ft)` : `${inches}"`;

const colourName = (...values: (string | null)[]) => {
  const value = values.map(v => (v || '').trim()).find(Boolean);
  return value ? formatColourName(value.toLowerCase().replace(/\s+/g, '_')) : NOT_SET;
};

// "O Shape", "U shape" and "o shape" are all stored; show one spelling of each.
const shapeName = (value: string | null) => {
  const v = (value || '').trim();
  return v ? formatColourName(v.toLowerCase()) : NOT_SET;
};

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

type Entry = { size: ParsedSize; labels: string[]; colour: string; pieces: number };

function buildSection(
  key: MaterialSection['key'],
  title: string,
  labelHeaders: string[],
  entries: Entry[],
): MaterialSection {
  const rows = new Map<string, MaterialRow & { size: ParsedSize }>();
  const totals: Record<string, number> = {};
  let total = 0;

  for (const { size, labels, colour, pieces } of entries) {
    const id = JSON.stringify(labels);
    const row = rows.get(id) ?? { size, labels, counts: {}, total: 0 };
    row.counts[colour] = (row.counts[colour] || 0) + pieces;
    row.total += pieces;
    rows.set(id, row);
    totals[colour] = (totals[colour] || 0) + pieces;
    total += pieces;
  }

  const sorted = [...rows.values()].sort((a, b) => {
    // Unmeasured sizes (L-shaped tables) go last.
    if ((a.size.length === null) !== (b.size.length === null)) return a.size.length === null ? 1 : -1;
    if (a.size.length !== null && b.size.length !== null) {
      const diff = a.size.width - b.size.width || a.size.length - b.size.length;
      if (diff) return diff;
    }
    return byName(a.labels.join(' '), b.labels.join(' '));
  });

  return {
    key,
    title,
    labelHeaders,
    colours: Object.keys(totals).sort(byName),
    rows: sorted.map(({ labels, counts, total: rowTotal }) => ({ labels, counts, total: rowTotal })),
    totals,
    total,
  };
}

/** Side bars, legs and tops needed to build every item given. */
export function buildMaterialsReport(items: readonly MaterialItemRow[]): MaterialsReport {
  const bars: Entry[] = [];
  const legs: Entry[] = [];
  const tops: Entry[] = [];
  // The three shapes on offer are always listed, so "none needed" reads as 0.
  const shapes = new Map<string, number>([['O Shape', 0], ['K Shape', 0], ['U Shape', 0]]);
  const orderIds = new Set<string>();
  let tables = 0;

  for (const item of items) {
    const quantity = Number(item.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) continue;
    tables += quantity;
    if (item.order_id) orderIds.add(item.order_id);

    const size = parseTableSize(item.size);
    const frame = colourName(item.frame_colour);
    const shape = shapeName(item.leg_shape);
    // A reversed L-shaped table needs a mirrored top.
    const reversed = /^l-/i.test(size.label) && item.l_shape_orientation?.toLowerCase() === 'reverse';
    const legPieces = quantity * LEGS_PER_TABLE;

    bars.push({
      size,
      labels: [size.label, formatInches(size.length)],
      colour: frame,
      pieces: quantity * SIDE_BARS_PER_TABLE,
    });
    // Legs depend on the table's width, not its length: every 2ft wide table takes
    // the same leg. L-shaped tables have no stored width, so they keep their own row.
    const measured = size.length !== null;
    legs.push({
      size: measured ? { ...size, length: 0 } : size,
      labels: [measured ? formatInches(size.width) : size.label, shape, item.leg_size?.trim() || NOT_SET, item.leg_height?.trim() || NOT_SET],
      colour: frame,
      pieces: legPieces,
    });
    tops.push({
      size,
      labels: [reversed ? `${size.label} (Reverse)` : size.label],
      colour: colourName(item.top_colour, item.colour),
      pieces: quantity,
    });
    shapes.set(shape, (shapes.get(shape) || 0) + legPieces);
  }

  return {
    orders: orderIds.size,
    tables,
    bars: buildSection('bars', 'Side Bars (single pieces)', ['Table Size', 'Bar Length'], bars),
    legs: buildSection('legs', 'Legs (single pieces)', ['Table Width', 'Leg Shape', 'Leg Size', 'Leg Height'], legs),
    tops: buildSection('tops', 'Table Tops', ['Table Size'], tops),
    legShapes: [...shapes].map(([shape, pieces]) => ({ shape, pieces })).sort((a, b) => b.pieces - a.pieces),
  };
}
