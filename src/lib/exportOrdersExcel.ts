import * as XLSX from 'xlsx-js-style';
import { supabase } from '@/integrations/supabase/client';
import type { Tables } from '@/integrations/supabase/types';
import { statusLabel } from '@/components/reports/reportLabels';
import { fetchOrderTablesByOrderIds } from '@/lib/fetchOrderTables';
import { buildOrderItemsSheet, type OrderSheetColumn } from '@/lib/orderItemsSheet';
import { formatColourName, toSlInputValue, type OrderFacts, type ReportWindow } from '@/lib/orderReports';
import { fetchAllPages } from '@/lib/reportData';

type ItemRow = Tables<'order_tables'>;

type ExportOrder = Tables<'orders'> & {
  items: ItemRow[];
  deliveryPerson: string;
  dispatch?: OrderFacts;
};

type ExportLine = {
  size: string;
  units: number;
  topColour: string;
  legColour: string;
  legSize: string;
  legShape: string;
  legHeight: string;
  wireHoles: string;
  wireHolesComment: string;
  frontPanelSize: string;
  frontPanelLength: number | null;
  lShape: string;
  unitPrice: number;
  lineTotal: number;
};

const RS = '#,##0';

/** "2026-11-15 17:00" in Sri Lanka time, the format the other Excel exports use. */
const slTime = (value: string | number | null | undefined) => {
  if (value === null || value === undefined) return '';
  return toSlInputValue(typeof value === 'number' ? value : Date.parse(value)).replace('T', ' ');
};

const toLine = (i: ItemRow): ExportLine => ({
  size: i.size,
  units: i.quantity,
  topColour: formatColourName(i.top_colour || i.colour),
  legColour: formatColourName(i.frame_colour),
  legSize: i.leg_size ?? '',
  legShape: i.leg_shape ?? '',
  legHeight: i.leg_height ?? '',
  wireHoles: i.wire_holes ?? '',
  wireHolesComment: i.wire_holes_comment ?? '',
  frontPanelSize: i.front_panel_size ?? '',
  frontPanelLength: i.front_panel_length,
  lShape: formatColourName(i.l_shape_orientation),
  unitPrice: Number(i.price),
  lineTotal: Number(i.price) * i.quantity,
});

const COLUMNS: OrderSheetColumn<ExportOrder, ExportLine>[] = [
  { header: 'Order Form No', width: 14, value: (o) => o.order_form_number },
  { header: 'Entered At (SL)', width: 17, value: (o) => slTime(o.created_at) },
  { header: 'Status', width: 12, value: (o) => statusLabel((o.status || 'pending').toLowerCase()) },
  { header: 'Sales Person', width: 18, value: (o) => o.sales_person_name },
  { header: 'Customer', width: 22, value: (o) => o.customer_name },
  { header: 'Contact Number', width: 15, value: (o) => o.contact_number },
  { header: 'WhatsApp Number', width: 15, value: (o) => o.whatsapp_number },
  { header: 'Address', width: 34, value: (o) => o.address },
  { header: 'District', width: 14, value: (o) => o.customer_district },
  { header: 'Table Size', width: 14, item: 'size' },
  { header: 'Units', width: 8, center: true, item: 'units' },
  { header: 'Top Colour', width: 14, item: 'topColour' },
  { header: 'Leg Colour', width: 12, item: 'legColour' },
  { header: 'Leg Size', width: 10, item: 'legSize' },
  { header: 'Leg Shape', width: 11, item: 'legShape' },
  { header: 'Leg Height', width: 10, center: true, item: 'legHeight' },
  { header: 'Wire Holes', width: 15, item: 'wireHoles' },
  { header: 'Wire Holes Comment', width: 26, item: 'wireHolesComment' },
  { header: 'Front Panel Size', width: 11, center: true, item: 'frontPanelSize' },
  { header: 'Front Panel Length', width: 11, center: true, item: 'frontPanelLength' },
  { header: 'L Shape Side', width: 11, item: 'lShape' },
  { header: 'Unit Price (Rs)', width: 12, item: 'unitPrice', numFmt: RS },
  { header: 'Line Total (Rs)', width: 13, item: 'lineTotal', numFmt: RS },
  { header: 'Order Units', width: 8, center: true, value: (o) => o.items.reduce((sum, i) => sum + i.quantity, 0) },
  { header: 'Delivery Fee (Rs)', width: 12, value: (o) => Number(o.delivery_fee ?? 0), numFmt: RS },
  { header: 'Additional Charges (Rs)', width: 13, value: (o) => Number(o.additional_charges ?? 0), numFmt: RS },
  { header: 'Order Total (Rs)', width: 13, value: (o) => Number(o.price), numFmt: RS },
  { header: 'Delivery Type', width: 13, value: (o) => (o.delivery_type ? statusLabel(o.delivery_type) : '') },
  { header: 'Delivery Date', width: 12, value: (o) => o.delivery_date },
  { header: 'Delivery Person', width: 18, value: (o) => o.deliveryPerson },
  { header: 'Assigned At (SL)', width: 17, value: (o) => slTime(o.assigned_at) },
  { header: 'First Dispatched At (SL)', width: 17, value: (o) => slTime(o.dispatch?.firstDispatchAt) },
  { header: 'Units Dispatched', width: 11, center: true, value: (o) => o.dispatch?.dispatchedUnits ?? 0 },
  { header: 'Units Returned', width: 10, center: true, value: (o) => o.dispatch?.returnedUnits ?? 0 },
  { header: 'Completed At (SL)', width: 17, value: (o) => slTime(o.completed_at) },
  { header: 'Note', width: 40, value: (o) => o.note },
];

/**
 * Downloads every order entered in the window, with all its details, as one
 * Excel sheet: a row per item, order-level cells merged. Returns the number of
 * orders written; nothing is downloaded when that is 0.
 */
export const exportOrdersExcel = async (win: ReportWindow, nowMs: number, facts: OrderFacts[]): Promise<number> => {
  const orders = await fetchAllPages<Tables<'orders'>>((from, to) =>
    supabase
      .from('orders')
      .select('*')
      .gte('created_at', new Date(win.startMs).toISOString())
      .lt('created_at', new Date(win.endMs).toISOString())
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(from, to));
  if (orders.length === 0) return 0;

  const [tables, profiles] = await Promise.all([
    fetchOrderTablesByOrderIds(orders.map((o) => o.id)),
    fetchAllPages<{ id: string; name: string | null }>((from, to) =>
      supabase.from('profiles').select('id, name').order('id', { ascending: true }).range(from, to)),
  ]);
  if (tables.error) throw tables.error;

  const itemsByOrder = new Map<string, ItemRow[]>();
  for (const item of tables.data as ItemRow[]) {
    itemsByOrder.set(item.order_id!, [...(itemsByOrder.get(item.order_id!) ?? []), item]);
  }
  const names = new Map(profiles.map((p) => [p.id, p.name ?? '']));
  const factsById = new Map(facts.map((f) => [f.id, f]));

  const records: ExportOrder[] = orders.map((o) => ({
    ...o,
    items: itemsByOrder.get(o.id) ?? [],
    deliveryPerson: (o.delivery_person_id && names.get(o.delivery_person_id)) || '',
    dispatch: factsById.get(o.id),
  }));

  // An order without item rows still gets a line, so it is never left out.
  const blankLine = Object.fromEntries(
    COLUMNS.flatMap((c) => ('item' in c ? [[c.item, null]] : [])),
  ) as unknown as ExportLine;
  const sheet = buildOrderItemsSheet(records, COLUMNS, (o) => (o.items.length ? o.items.map(toLine) : [blankLine]));

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, 'Orders');
  const stamp = (ms: number) => slTime(ms).replace(/[: ]/g, '-');
  XLSX.writeFile(workbook, `orders-${stamp(win.startMs)}-to-${stamp(Math.min(win.endMs, nowMs))}.xlsx`);
  return records.length;
};
