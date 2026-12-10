const assert = require('node:assert/strict');
const {
  isWorkingDay, addWorkingDays, countWorkingDays, finishFromStart, startFromFinish
} = require('../utils/planning_scheduler');

const date = value => new Date(`${value}T00:00:00.000Z`);
const iso = value => value.toISOString().slice(0, 10);
const weekdays = new Set([1, 2, 3, 4, 5]); // Monday-Friday
const holidays = new Set(['2026-11-11']);
const calendar = { weekdays, holidays };

assert.equal(isWorkingDay(date('2026-11-10'), calendar), true);
assert.equal(isWorkingDay(date('2026-11-11'), calendar), false);
assert.equal(isWorkingDay(date('2026-11-14'), calendar), false);

// 3 working days starting Monday, skipping Wednesday's holiday.
assert.equal(iso(finishFromStart(date('2026-11-09'), 3, calendar)), '2026-11-12');
assert.equal(countWorkingDays(date('2026-11-09'), date('2026-11-13'), calendar), 4);

// FS + 0: next working day after Friday; holiday/weekend anchors are handled.
assert.equal(iso(addWorkingDays(date('2026-11-06'), 1, calendar)), '2026-11-09');
assert.equal(iso(addWorkingDays(date('2026-11-10'), 1, calendar)), '2026-11-12');
assert.equal(iso(addWorkingDays(date('2026-11-14'), 1, calendar)), '2026-11-16');
assert.equal(iso(addWorkingDays(date('2026-11-09'), -1, calendar)), '2026-11-06');
assert.equal(iso(startFromFinish(date('2026-11-12'), 3, calendar)), '2026-11-09');

// No Calendar = every day is a working day.
assert.equal(countWorkingDays(date('2026-11-06'), date('2026-11-08'), null), 3);
assert.equal(iso(finishFromStart(date('2026-11-06'), 3, null)), '2026-11-08');

console.log('Planning scheduler calendar tests passed.');
