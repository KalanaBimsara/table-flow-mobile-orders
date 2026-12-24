import { useCallback, useEffect, useState } from 'react';
import { Download, Loader2, Printer, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import * as XLSX from 'xlsx-js-style';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { supabase } from '@/integrations/supabase/client';
import {
  buildMaterialsReport, LEGS_PER_TABLE, SIDE_BARS_PER_TABLE,
  type MaterialItemRow, type MaterialSection, type MaterialsReport as Report,
} from '@/lib/materialsReport';
import { formatSlDateTime } from '@/lib/orderReports';
import { fetchAllPages } from '@/lib/reportData';

const RULE_TEXT = `Pending orders only. Each table is counted as ${SIDE_BARS_PER_TABLE} side bars, ${LEGS_PER_TABLE} legs and 1 top, L-shaped tables included. Side bars and legs are counted as single pieces, not pairs.`;

const fetchPendingItems = () =>
  fetchAllPages<MaterialItemRow>((from, to) =>
    supabase
      .from('order_tables')
      .select('order_id, size, quantity, colour, top_colour, frame_colour, leg_size, leg_shape, leg_height, l_shape_orientation, orders!inner(status)')
      .eq('orders.status', 'pending')
      .order('id', { ascending: true })
      .range(from, to));

const sectionsOf = (report: Report) => [report.bars, report.legs, report.tops];

const summaryOf = (report: Report): [string, number][] => [
  ['Pending orders', report.orders],
  ['Tables', report.tables],
  ['Side bars (pieces)', report.bars.total],
  ...report.legShapes.map(({ shape, pieces }): [string, number] => [`${shape} legs (pieces)`, pieces]),
  ['Table tops', report.tops.total],
];

/** The section as plain rows: header, one row per size, then the total. */
const sectionGrid = (section: MaterialSection): (string | number)[][] => [
  [...section.labelHeaders, ...section.colours, 'Total'],
  ...section.rows.map(row => [...row.labels, ...section.colours.map(c => row.counts[c] || 0), row.total]),
  ['Total', ...section.labelHeaders.slice(1).map(() => ''), ...section.colours.map(c => section.totals[c]), section.total],
];

const LINE = { style: 'thin', color: { rgb: 'A6A6A6' } };
const BORDER = { top: LINE, bottom: LINE, left: LINE, right: LINE };

const exportExcel = (report: Report, generatedAt: number) => {
  const workbook = XLSX.utils.book_new();
  const summary = XLSX.utils.aoa_to_sheet([
    ['Materials Report'], [RULE_TEXT], [`Generated ${formatSlDateTime(generatedAt)}`], [], ...summaryOf(report),
  ]);
  summary['!cols'] = [{ wch: 24 }, { wch: 12 }];
  XLSX.utils.book_append_sheet(workbook, summary, 'Summary');

  for (const section of sectionsOf(report)) {
    const grid = sectionGrid(section);
    const sheet = XLSX.utils.aoa_to_sheet(grid);
    sheet['!cols'] = grid[0].map((_, c) => ({ wch: c < section.labelHeaders.length ? 18 : 12 }));
    grid.forEach((cells, r) => cells.forEach((_, c) => {
      const isHeader = r === 0;
      sheet[XLSX.utils.encode_cell({ r, c })].s = {
        border: BORDER,
        alignment: { horizontal: c < section.labelHeaders.length ? 'left' : 'center' },
        ...((isHeader || r === grid.length - 1) && { font: { bold: true } }),
        ...(isHeader && { fill: { patternType: 'solid', fgColor: { rgb: 'D9E1F2' } } }),
      };
    }));
    XLSX.utils.book_append_sheet(workbook, sheet, section.title);
  }
  XLSX.writeFile(workbook, 'materials-report.xlsx');
  toast.success('Excel file downloaded');
};

const escapeHtml = (value: string | number) =>
  String(value).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

const buildPrintHtml = (report: Report, generatedAt: number) => {
  const tables = sectionsOf(report).map(section => {
    const [head, ...body] = sectionGrid(section);
    const cells = (row: (string | number)[], tag: 'th' | 'td') => row.map((value, c) =>
      `<${tag}${c >= section.labelHeaders.length ? ' class="num"' : ''}>${value === 0 ? '–' : escapeHtml(value)}</${tag}>`).join('');
    return `<h2>${section.title}</h2><table><thead><tr>${cells(head, 'th')}</tr></thead><tbody>${
      body.map((row, i) => `<tr${i === body.length - 1 ? ' class="total"' : ''}>${cells(row, 'td')}</tr>`).join('')
    }</tbody></table>`;
  }).join('');

  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8" /><title>Materials Report</title><style>
    @page { size: A4; margin: 12mm; }
    body { font-family: Arial, sans-serif; color: #111; margin: 0; font-size: 12px; }
    h1 { font-size: 20px; margin: 0 0 4px; } h2 { font-size: 15px; margin: 18px 0 6px; break-after: avoid; }
    p { margin: 0 0 4px; color: #333; }
    table { width: 100%; border-collapse: collapse; }
    th, td { border: 1px solid #333; padding: 5px 8px; text-align: left; }
    th { background: #f0f0f0; } .num { text-align: right; } .total td { font-weight: bold; }
    thead { display: table-header-group; } tr { break-inside: avoid; }
  </style></head><body><h1>Materials Report</h1><p>${RULE_TEXT}</p><p>Generated ${escapeHtml(formatSlDateTime(generatedAt))}</p>
  <p><strong>${summaryOf(report).map(([label, value]) => `${escapeHtml(label)}: ${value}`).join(' &nbsp;|&nbsp; ')}</strong></p>
  ${tables}<script>window.onload = () => window.print();</script></body></html>`;
};

const printReport = (report: Report, generatedAt: number) => {
  const popup = window.open('', '_blank');
  if (!popup) {
    toast.error('Allow pop-ups for this site to print the report');
    return;
  }
  popup.document.write(buildPrintHtml(report, generatedAt));
  popup.document.close();
};

const SectionTable = ({ section }: { section: MaterialSection }) => (
  <section>
    <h2 className="text-lg font-semibold mb-2">{section.title}</h2>
    <div className="rounded-md border overflow-x-auto">
      <Table className="[&_th]:border [&_td]:border [&_th]:border-foreground/25 [&_td]:border-foreground/25">
        <TableHeader>
          <TableRow className="bg-primary/[0.08]">
            {section.labelHeaders.map(h => <TableHead key={h} className="whitespace-nowrap">{h}</TableHead>)}
            {section.colours.map(c => <TableHead key={c} className="text-right whitespace-nowrap">{c}</TableHead>)}
            <TableHead className="text-right">Total</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {section.rows.map(row => (
            <TableRow key={row.labels.join('|')}>
              {row.labels.map((label, i) => (
                <TableCell key={i} className={i === 0 ? 'font-medium whitespace-nowrap' : 'whitespace-nowrap'}>{label}</TableCell>
              ))}
              {section.colours.map(c => (
                <TableCell key={c} className="text-right tabular-nums">{row.counts[c] || '–'}</TableCell>
              ))}
              <TableCell className="text-right tabular-nums font-semibold">{row.total}</TableCell>
            </TableRow>
          ))}
        </TableBody>
        <TableFooter>
          <TableRow>
            <TableCell colSpan={section.labelHeaders.length}>Total</TableCell>
            {section.colours.map(c => <TableCell key={c} className="text-right tabular-nums">{section.totals[c]}</TableCell>)}
            <TableCell className="text-right tabular-nums">{section.total}</TableCell>
          </TableRow>
        </TableFooter>
      </Table>
    </div>
  </section>
);

/** Side bars, legs and tops needed to build every pending order. */
const MaterialsReport = () => {
  const [report, setReport] = useState<Report | null>(null);
  const [generatedAt, setGeneratedAt] = useState(0);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setReport(buildMaterialsReport(await fetchPendingItems()));
      setGeneratedAt(Date.now());
    } catch (error) {
      console.error('Error fetching pending order items:', error);
      // Never leave old figures on screen looking current.
      setReport(null);
      toast.error('Failed to load the materials report');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const hasRows = !!report && report.tables > 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div className="text-sm text-muted-foreground">
          <p>{RULE_TEXT}</p>
          {report && <p>Updated {formatSlDateTime(generatedAt)}</p>}
        </div>
        <div className="flex flex-wrap gap-2 shrink-0">
          <Button variant="outline" onClick={load} disabled={loading}>
            <RefreshCw className="mr-2 h-4 w-4" />
            Refresh
          </Button>
          <Button variant="outline" onClick={() => printReport(report!, generatedAt)} disabled={loading || !hasRows}>
            <Printer className="mr-2 h-4 w-4" />
            Print / PDF
          </Button>
          <Button variant="outline" onClick={() => exportExcel(report!, generatedAt)} disabled={loading || !hasRows}>
            <Download className="mr-2 h-4 w-4" />
            Download Excel
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="flex justify-center py-8"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
      ) : !report ? (
        <div className="text-center py-8 text-muted-foreground">The report could not be loaded. Press Refresh to try again.</div>
      ) : !hasRows ? (
        <div className="text-center py-8 text-muted-foreground">No pending orders</div>
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-3">
            {summaryOf(report).map(([label, value]) => (
              <div key={label} className="rounded-md border p-3">
                <p className="text-xs text-muted-foreground">{label}</p>
                <p className="text-2xl font-bold tabular-nums">{value.toLocaleString()}</p>
              </div>
            ))}
          </div>
          {sectionsOf(report).map(section => <SectionTable key={section.key} section={section} />)}
        </>
      )}
    </div>
  );
};

export default MaterialsReport;
