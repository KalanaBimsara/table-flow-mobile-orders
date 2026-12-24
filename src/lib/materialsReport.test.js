import { describe, expect, test } from 'bun:test';
import { buildMaterialsReport, formatInches, parseTableSize } from './materialsReport';

const item = (over) => ({
  order_id: 'a', size: '24x48', quantity: 1, colour: 'teak', top_colour: 'teak', frame_colour: 'black',
  leg_size: '1.5x1.5', leg_shape: 'O Shape', leg_height: '30', l_shape_orientation: null, ...over,
});

describe('materials for pending orders', () => {
  test('each table needs 2 side bars, 2 legs and 1 top', () => {
    const r = buildMaterialsReport([item({ quantity: 3 })]);
    expect(r.tables).toBe(3);
    expect(r.bars.rows).toEqual([{ labels: ['24x48', '48" (4ft)'], counts: { Black: 6 }, total: 6 }]);
    expect(r.legs.rows).toEqual([{ labels: ['24" (2ft)', 'O Shape', '1.5x1.5', '30'], counts: { Black: 6 }, total: 6 }]);
    expect(r.tops.rows).toEqual([{ labels: ['24x48'], counts: { Teak: 3 }, total: 3 }]);
    expect(r.legShapes).toContainEqual({ shape: 'U Shape', pieces: 0 });
  });

  test('splits legs by shape and colour within a width', () => {
    const r = buildMaterialsReport([
      item({}), item({ frame_colour: 'white' }), item({ leg_shape: 'K Shape', quantity: 2 }), item({ leg_shape: 'U shape' }),
    ]);
    expect(r.legs.rows.map(x => [x.labels[1], x.counts])).toEqual([
      ['K Shape', { Black: 4 }], ['O Shape', { Black: 2, White: 2 }], ['U Shape', { Black: 2 }],
    ]);
    expect(r.legShapes.map(s => s.pieces)).toEqual([4, 4, 2]);
    expect(r.bars.rows).toHaveLength(1);
  });

  test('tables of the same width share a leg whatever their length', () => {
    const r = buildMaterialsReport([
      item({ size: '36x60' }), item({ size: 'DL (60x36)' }), item({ size: '24x32' }), item({ size: '24x96', quantity: 2 }), item({ size: 'L-A' }),
    ]);
    expect(r.legs.rows.map(x => [x.labels[0], x.total])).toEqual([['24" (2ft)', 6], ['36" (3ft)', 4], ['L-A', 2]]);
    expect(r.bars.rows).toHaveLength(5);
  });

  test('keeps non-standard leg sizes on their own row', () => {
    expect(buildMaterialsReport([item({}), item({ leg_size: '3x1.5' })]).legs.rows).toHaveLength(2);
  });

  test('joins sizes typed in feet or the other way round', () => {
    const r = buildMaterialsReport([item({ size: '48x96' }), item({ size: '4x8' }), item({ size: '96 X 48' })]);
    expect(r.bars.rows.map(x => [x.labels, x.total])).toEqual([[['48x96', '96" (8ft)'], 6]]);
  });

  test('reads named and unmeasured sizes', () => {
    expect(parseTableSize('DL (60x36)')).toEqual({ label: 'DL (60x36)', width: 36, length: 60 });
    expect(parseTableSize('Bench 4ft x 1ft').length).toBe(48);
    expect(parseTableSize('2.5x6').label).toBe('30x72');
    expect(parseTableSize('L-A').length).toBe(null);
    expect(formatInches(47)).toBe('47"');
  });

  test('separates reversed L-shaped tops and puts L sizes last', () => {
    const r = buildMaterialsReport([
      item({ size: 'L-A', l_shape_orientation: 'reverse' }), item({ size: 'L-A', l_shape_orientation: 'normal' }), item({}),
    ]);
    expect(r.tops.rows.map(x => x.labels[0])).toEqual(['24x48', 'L-A', 'L-A (Reverse)']);
  });
});
