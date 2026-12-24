import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

// Stored colour values are lower case with underscores (e.g. "ash_white" -> "Ash White").
export const formatColourName = (value: string) =>
  value.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());

// Calculate additional cost for leg size
export function calculateLegSizeCost(legSize?: string): number {
  if (legSize === '2x2') {
    return 1500;
  }
  if (legSize === '3x1.5') {
    return 3000;
  }
  return 0;
}

export const K_SHAPE_LEG = 'K Shape';
export const K_SHAPE_LEG_COST = 3000;

// K shaped legs are only offered on 2ft (24") wide tables: sizes such as
// 24x48, or a custom size entered as 24 x <length>.
export function isTwoFeetWideSize(size?: string | null): boolean {
  return !!size && /^\s*24\s*x/i.test(size);
}

// Calculate additional cost for leg shape
export function calculateLegShapeCost(legShape?: string): number {
  return legShape === K_SHAPE_LEG ? K_SHAPE_LEG_COST : 0;
}

// Flat charge for fitting a front panel, on top of its per-foot price.
export const FRONT_PANEL_FIXING_CHARGE = 1000;

// Calculate front panel cost: per-foot price times length, plus the fixing charge
export function calculateFrontPanelCost(frontPanelSize?: string, frontPanelLength?: number): number {
  if (!frontPanelSize || !frontPanelLength || frontPanelLength <= 0) return 0;

  const pricePerFt: Record<string, number> = {
    '6': 250,
    '12': 500,
    '16': 750,
    '24': 1000,
    '30': 1250
  };

  const panelCost = (pricePerFt[frontPanelSize] || 0) * frontPanelLength;
  return panelCost > 0 ? panelCost + FRONT_PANEL_FIXING_CHARGE : 0;
}

// Calculate total additional costs for a table
export function calculateTableAdditionalCosts(
  legSize?: string,
  frontPanelSize?: string,
  frontPanelLength?: number,
  legShape?: string
): number {
  return (
    calculateLegSizeCost(legSize) +
    calculateLegShapeCost(legShape) +
    calculateFrontPanelCost(frontPanelSize, frontPanelLength)
  );
}

type PricedTable = {
  price?: number | string | null;
  quantity?: number | string | null;
  legSize?: string;
  legShape?: string;
  frontPanelSize?: string;
  frontPanelLength?: number | string | null;
};

const toNumber = (value: unknown): number => {
  const n = typeof value === 'number' ? value : parseFloat(String(value ?? ''));
  return Number.isFinite(n) ? n : 0;
};

// Live totals for the order forms. Tolerates fields that are blank or
// mid-edit (undefined / '' / NaN) by counting them as 0.
export function calculateOrderTotals(tables?: PricedTable[] | null): {
  tablesCost: number;
  additionalTableCosts: number;
} {
  let tablesCost = 0;
  let additionalTableCosts = 0;
  for (const table of tables || []) {
    const quantity = toNumber(table.quantity);
    tablesCost += toNumber(table.price) * quantity;
    additionalTableCosts +=
      calculateTableAdditionalCosts(table.legSize, table.frontPanelSize, toNumber(table.frontPanelLength), table.legShape) * quantity;
  }
  return { tablesCost, additionalTableCosts };
}
