const assert = require('node:assert/strict');
const test = require('node:test');
const {readFileSync} = require('node:fs');
const {render, marketData, dailyChanges} = require('../live-chart.js');
const data = require('../live-data.json');

test('crosshair shows account change independently of the hold comparison', t => {
  const noop = () => {};
  const elements = new Map();
  const element = () => ({
    append: noop, replaceChildren: noop,
    addEventListener: noop, setAttribute: noop
  });
  function by(id) {
    if (!elements.has(id)) elements.set(id, element());
    return elements.get(id);
  }
  let move;
  global.document = {getElementById: by, createElement: element, addEventListener: noop};
  global.dualChartTheme = {palette: () => ({}), watch: noop};
  global.LightweightCharts = {
    ColorType: {}, LineStyle: {}, CrosshairMode: {},
    createChart: () => ({
      addSeries: () => ({applyOptions: noop, setData: noop, createPriceLine: noop}),
      applyOptions: noop, timeScale: () => ({fitContent: noop, getVisibleLogicalRange: noop}),
      subscribeCrosshairMove: callback => { move = callback; }
    })
  };
  t.after(() => {
    delete global.document;
    delete global.dualChartTheme;
    delete global.LightweightCharts;
  });

  const zero = {...data.snapshot, date: '2026-11-26', dayPnl: 0, dayReturnPct: 0};
  render({...data, dailySnapshots: [zero, ...data.dailySnapshots]});
  function check(time, change, dailyRate, color, rate, rateColor) {
    move({time});
    assert.ok(by('live-chart-date').textContent.startsWith(time));
    assert.equal(by('live-chart-day').textContent, change);
    assert.equal(by('live-chart-day').className, color);
    assert.equal(by('live-chart-day-percent').textContent, dailyRate);
    assert.equal(by('live-chart-day-percent').className, color);
    assert.equal(by('live-chart-gap-percent').textContent, rate);
    assert.equal(by('live-chart-gap-percent').className, rateColor);
    assert.equal(by('live-gap-rate').textContent.trim(), rate);
    assert.equal(by('live-gap-rate').className, rateColor);
    assert.equal(by('live-gap-toggle').className, undefined);
  }
  check('2026-12-23', '−¥234.00', '−1.24%', 'live-down', '+1.52%', 'live-up');
  check('2026-12-18', '+¥33.00', '+0.17%', 'live-up', '−0.16%', 'live-down');
  check(zero.date, '¥0.00', '0.00%', '', '0.00%', '');
  check('2026-11-27', '—', '', '', '', '');

  const a = by('live-chart-a-move'), b = by('live-chart-b-move');
  function moves(first, second) {
    assert.deepEqual([a.textContent, a.className], first);
    assert.deepEqual([b.textContent, b.className], second);
  }
  const missing = ['—', ''];
  moves(missing, missing);
  const etf = marketData(readFileSync(require.resolve('../pair-588170-515880.js'), 'utf8'), 'ROTATION_ETF_PAIR').candles.a;
  const stock = marketData(readFileSync(require.resolve('../candles.js'), 'utf8'), 'ROTATION_CANDLES').b;
  const history = {...data, dailySnapshots: [zero, ...data.dailySnapshots]};
  render(history, etf, stock);
  assert.equal(by('live-chart-date').textContent, '2026-11-27 · 持仓快照');
  assert.equal(by('live-chart-a-price').textContent, '快照价 ¥0.738');
  assert.equal(by('live-chart-b-price').textContent, '快照价 ¥31.31');
  assert.equal(by('live-chart-cash').textContent, '现金 ¥588.63');
  assert.equal(a.textContent, '+19.97%');
  check('2026-12-23', '−¥234.00', '−1.24%', 'live-down', '+1.52%', 'live-up');
  moves(['−3.18%', 'live-down'], ['+0.59%', 'live-up']);
  assert.equal(by('live-chart-date').textContent, '2026-12-23 收盘');
  assert.equal(by('live-chart-a-quantity').textContent, '12,000 份');
  assert.equal(by('live-chart-a-price').textContent, '收盘 ¥0.730');
  assert.equal(by('live-chart-a-value').textContent, '市值 ¥8,760.00');
  assert.equal(by('live-chart-b-quantity').textContent, '300 股');
  assert.equal(by('live-chart-b-price').textContent, '收盘 ¥30.72');
  assert.equal(by('live-chart-b-value').textContent, '市值 ¥9,216.00');
  assert.equal(by('live-chart-cash').textContent, '现金 ¥641.60');
  assert.ok(!elements.has('live-chart-source'));
  // Only the raw inputs change. Refresh must also clear stale colors.
  render(history, etf.slice(-1), stock.slice(0, -1));
  moves(missing, missing);
  render(history, [['2026-12-21', 0, .73], etf.at(-1)], stock.slice(-2));
  moves(['0.00%', ''], ['+0.59%', 'live-up']);
});

test('raw daily moves skip invalid prior closes and known corporate actions', () => {
  const rows = [['2026-07-03', 0, 3], ['2026-07-06', 0, 1], ['2026-07-07', 0, null],
    ['2026-07-08', 0, 1], ['2026-07-09', 0, 0], ['2026-07-10', 0, 1]];
  assert.equal(dailyChanges('588170', rows).size, 0);
  assert.equal(dailyChanges('600900', [['2026-07-16', 0, 30], ['2026-07-17', 0, 29.21]]).size, 0);
});
