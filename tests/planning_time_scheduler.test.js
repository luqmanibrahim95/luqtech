const assert = require('node:assert/strict');
const { parseDateTime, formatDateTime, alignForward, addWorkingMinutes, countWorkingMinutes, durationToMinutes, finishFromDuration } = require('../utils/planning_time_scheduler');
const calendar = {
  weekly: new Map([
    [1,{start_time:'08:30',break_start:'13:00',break_end:'14:00',end_time:'16:30'}],
    [2,{start_time:'08:30',break_start:'13:00',break_end:'14:00',end_time:'16:30'}],
    [3,{start_time:'08:30',break_start:'13:00',break_end:'14:00',end_time:'16:30'}],
    [4,{start_time:'08:30',break_start:'13:00',break_end:'14:00',end_time:'16:30'}],
    [5,{start_time:'08:30',break_start:'13:00',break_end:'14:00',end_time:'16:30'}]
  ]), holidays: new Set(['2026-12-11'])
};
const dt = s => parseDateTime(s);
assert.equal(formatDateTime(alignForward(dt('2026-12-12 10:00:00'),calendar)), '2026-12-14 08:30:00'); // weekend
assert.equal(formatDateTime(alignForward(dt('2026-12-10 13:30:00'),calendar)), '2026-12-10 14:00:00'); // lunch
assert.equal(formatDateTime(addWorkingMinutes(dt('2026-12-10 12:00:00'),120,calendar)), '2026-12-10 15:00:00'); // crosses lunch
assert.equal(formatDateTime(addWorkingMinutes(dt('2026-12-10 16:00:00'),120,calendar)), '2026-12-14 10:00:00'); // holiday + weekend
assert.equal(countWorkingMinutes('2026-12-10 08:30:00','2026-12-10 16:30:00',calendar),420);
assert.equal(durationToMinutes(1,'days',calendar,'2026-12-10 08:30:00'),420);
assert.equal(durationToMinutes(1,'weeks',calendar,'2026-12-10 08:30:00'),2100);
assert.equal(formatDateTime(finishFromDuration('2026-12-10 08:30:00',4,'hours',calendar)),'2026-12-10 12:30:00');
assert.throws(()=>durationToMinutes(1,'months',calendar,'2026-12-10 08:30:00'),/calendar-month policy/);
console.log('Planning time scheduler tests passed.');
