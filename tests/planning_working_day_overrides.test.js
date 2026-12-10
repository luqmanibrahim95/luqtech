const assert = require('node:assert/strict');
const {
  isWorkingDay, addWorkingDays, countWorkingDays, finishFromStart,
  startFromFinish, normalizeOverrideDates
} = require('../utils/planning_scheduler');

const date = value => new Date(`${value}T00:00:00.000Z`);
const iso = value => value.toISOString().slice(0, 10);
const calendar = {
  weekdays: new Set([1, 2, 3, 4, 5]),
  holidays: new Set(['2026-12-25'])
};
const exceptions = normalizeOverrideDates(['2026-12-12', '2026-12-25']);

// Saturday is normally off, but is a working date for this task only.
assert.equal(isWorkingDay(date('2026-12-12'), calendar), false);
assert.equal(isWorkingDay(date('2026-12-12'), calendar, exceptions), true);
// A task exception can explicitly allow work on a calendar holiday.
assert.equal(isWorkingDay(date('2026-12-25'), calendar), false);
assert.equal(isWorkingDay(date('2026-12-25'), calendar, exceptions), true);
// Other weekends remain non-working.
assert.equal(isWorkingDay(date('2026-12-13'), calendar, exceptions), false);

// Duration counts only the selected Saturday exception plus ordinary weekdays.
assert.equal(countWorkingDays(date('2026-12-11'), date('2026-12-14'), calendar, exceptions), 3);
assert.equal(iso(finishFromStart(date('2026-12-11'), 2, calendar, exceptions)), '2026-12-12');
assert.equal(iso(startFromFinish(date('2026-12-14'), 2, calendar, exceptions)), '2026-12-12');
assert.equal(iso(addWorkingDays(date('2026-12-11'), 1, calendar, exceptions)), '2026-12-12');

// Empty or malformed persisted values are safe and preserve legacy behaviour.
assert.equal(normalizeOverrideDates(null).size, 0);
assert.equal(normalizeOverrideDates('{bad json').size, 0);
assert.equal(normalizeOverrideDates('[]').size, 0);

console.log('Planning task-specific working-day override tests passed.');
