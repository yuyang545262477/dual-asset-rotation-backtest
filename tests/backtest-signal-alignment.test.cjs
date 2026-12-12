const assert = require('node:assert/strict');
const test = require('node:test');

for (const source of ['prices', 'candles', 'pair-588170-515880', 'history-515880']) {
  require('../' + source + '.js');
}
const app = require('../app-close-holdings.js');
const endDate = '2026-12-11';

test('custom date ranges cannot silently reuse full or shifted signal arrays', () => {
  app.selectMarket('588170', '600900');
  const {accountRows, accountMoves} = app.marketState;
  const sample = accountRows.slice(1, 3);
  const signals = accountMoves.slice(1, 3);
  const shifted = accountMoves.slice(2, 4);
  for (const run of [
    (rows, moves) => app.simulateAccount(.025, true, 20000, rows, moves),
    (rows, moves) => app.rank('account20', rows, moves),
    (rows, moves) => app.originalThresholdTimeline('account20', rows, moves),
  ]) {
    assert.throws(() => run(sample), /explicit signals/);
    assert.throws(() => run(sample, shifted), /Signal date mismatch.*2025-04-09/);
    assert.doesNotThrow(() => run(sample, signals));
  }
  const result = app.simulateAccount(.025, true, 20000, sample, signals);
  assert.deepEqual(result.log.map(({date,x}) => [date,x]), [['2025-04-10',0]]);
});

test('switching assets refreshes exports and rejects signals from the old pair', () => {
  app.selectMarket('588170', '600900');
  const old = app.marketState;
  app.selectMarket('159509', '600900');
  const next = app.marketState;
  for (const key of ['rows', 'dailyMoves', 'accountRows', 'accountMoves']) {
    assert.equal(app[key], next[key]);
    assert.notEqual(app[key], old[key]);
  }
  const sample = next.accountRows.slice(0, 2);
  const signals = next.accountMoves.slice(0, 2);
  const oldSameDate = old.accountMoves.find(m => m?.date === '2025-04-09');
  const sameDates = next.accountRows.filter(row => ['2025-04-08','2025-04-09'].includes(row[0]));
  assert.throws(() => app.simulateAccount(0, true, 20000, sameDates, [null, oldSameDate]),
    /Signal market mismatch.*2025-04-09/);
  assert.throws(() => app.simulateAccount(0, true, 20000, sample, [...signals, null]), /length mismatch/);
  const result = app.simulateAccount(0, true, 20000, sample, signals);
  assert.deepEqual(result.log.map(({date,x}) => [date,x]), [['2023-08-09',1]]);
});

test('confirmed December 2026 threshold and existing fixed-threshold replay stay unchanged', () => {
  app.selectMarket('588170', '600900');
  const {accountRows, accountMoves} = app.marketState;
  const start = accountRows.findIndex(row => row[0] === '2025-12-01');
  const end = accountRows.findIndex(row => row[0] === '2026-11-30') + 1;
  const sample = accountRows.slice(start,end), signals = accountMoves.slice(start,end);
  assert.equal(sample.length,242);
  let best = -Infinity, threshold;
  for (let i = 0; i <= 120; i++) {
    const {value} = app.simulateAccount(i / 1000, true, 20000, sample, signals, true);
    if (value > best + 1e-12) {best = value; threshold = i / 1000;}
  }
  assert.equal(threshold,.084);
  const through = accountRows.findIndex(row => row[0] === endDate) + 1;
  const prices = accountRows.slice(0,through), moves = accountMoves.slice(0,through);
  const replay = app.simulateAccount(.0846, true, 20000, prices, moves);
  assert.equal(replay.tr,15);
  assert.equal(replay.nav,47067.73);
});
