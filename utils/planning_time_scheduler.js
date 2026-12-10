'use strict';

// Time-aware scheduling primitives. Dates are treated as Malaysia-local wall-clock
// values (UTC fields are used internally to avoid host timezone/DST drift).
const MINUTE = 60000;
const DAY = 86400000;

function parseDateTime(value) {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : new Date(value.getTime());
  const s = String(value || '').trim().replace(' ', 'T');
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(s);
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2]-1, +m[3], +m[4], +m[5], +(m[6] || 0)));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2]-1 && d.getUTCDate() === +m[3] && d.getUTCHours() === +m[4] && d.getUTCMinutes() === +m[5] ? d : null;
}
function formatDateTime(d) {
  if (!(d instanceof Date) || Number.isNaN(d.getTime())) throw new Error('Invalid date/time.');
  return `${d.toISOString().slice(0,10)} ${d.toISOString().slice(11,19)}`;
}
function dateKey(d) { return d.toISOString().slice(0,10); }
function minutesOf(value) {
  const m = /^(\d{2}):(\d{2})(?::\d{2})?$/.exec(String(value || ''));
  if (!m || +m[1] > 23 || +m[2] > 59) throw new Error(`Invalid calendar time: ${value}`);
  return +m[1] * 60 + +m[2];
}
function atMinute(day, minute) { return new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate()) + minute * MINUTE); }
function shiftDay(day, amount) { return new Date(day.getTime() + amount * DAY); }
function daySchedule(day, calendar) {
  if (!calendar) return { start: 0, breakStart: null, breakEnd: null, end: 1440 };
  const weekday = day.getUTCDay();
  if (calendar.holidays?.has(dateKey(day))) return null;
  const raw = calendar.weekly?.get(weekday);
  if (!raw || raw.is_working_day === false) return null;
  const start = typeof raw.start === 'number' ? raw.start : minutesOf(raw.start_time);
  const end = typeof raw.end === 'number' ? raw.end : minutesOf(raw.end_time);
  const breakStart = raw.break_start ? (typeof raw.break_start === 'number' ? raw.break_start : minutesOf(raw.break_start)) : null;
  const breakEnd = raw.break_end ? (typeof raw.break_end === 'number' ? raw.break_end : minutesOf(raw.break_end)) : null;
  if (!(start < end) || ((breakStart == null) !== (breakEnd == null)) || (breakStart != null && !(start < breakStart && breakStart < breakEnd && breakEnd < end))) throw new Error('Invalid working-hour calendar configuration.');
  return { start, breakStart, breakEnd, end };
}
function segments(day, calendar) {
  const s = daySchedule(day, calendar);
  if (!s) return [];
  return s.breakStart == null ? [[s.start, s.end]] : [[s.start, s.breakStart], [s.breakEnd, s.end]];
}
function alignForward(value, calendar) {
  let current = new Date(value.getTime());
  for (let i=0; i<36600; i++) {
    const day = new Date(Date.UTC(current.getUTCFullYear(), current.getUTCMonth(), current.getUTCDate()));
    for (const [a,b] of segments(day, calendar)) {
      const begin = atMinute(day,a), finish = atMinute(day,b);
      if (current < begin) return begin;
      if (current >= begin && current < finish) return current;
    }
    current = shiftDay(day,1);
  }
  throw new Error('Unable to find a working time within 100 years.');
}
function addWorkingMinutes(startValue, amount, calendar) {
  let current = alignForward(startValue, calendar);
  let remaining = Number(amount);
  if (!Number.isFinite(remaining) || remaining < 0) throw new Error('Duration must be a non-negative number of minutes.');
  if (remaining === 0) return current;
  for (let i=0; i<36600 && remaining > 0; i++) {
    const day = new Date(Date.UTC(current.getUTCFullYear(), current.getUTCMonth(), current.getUTCDate()));
    const daySegments = segments(day, calendar);
    let advanced = false;
    for (const [a,b] of daySegments) {
      const begin = atMinute(day,a), finish = atMinute(day,b);
      if (current >= finish) continue;
      if (current < begin) current = begin;
      const available = (finish-current)/MINUTE;
      if (remaining <= available) return new Date(current.getTime() + remaining*MINUTE);
      remaining -= available;
      current = finish;
      advanced = true;
    }
    current = shiftDay(day,1);
    if (!advanced && !daySegments.length) continue;
  }
  if (remaining > 0) throw new Error('Unable to schedule duration within 100 years.');
  return current;
}
function countWorkingMinutes(startValue, finishValue, calendar) {
  const start = parseDateTime(startValue), finish = parseDateTime(finishValue);
  if (!start || !finish || finish < start) throw new Error('Invalid task date/time range.');
  let total = 0;
  for (let day = new Date(Date.UTC(start.getUTCFullYear(),start.getUTCMonth(),start.getUTCDate())), i=0; day <= finish && i<36600; day=shiftDay(day,1),i++) {
    for (const [a,b] of segments(day,calendar)) {
      const lo = new Date(Math.max(start.getTime(), atMinute(day,a).getTime()));
      const hi = new Date(Math.min(finish.getTime(), atMinute(day,b).getTime()));
      if (hi > lo) total += (hi-lo)/MINUTE;
    }
  }
  return total;
}
function durationToMinutes(value, unit, calendar, startValue) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) throw new Error('Duration must be greater than zero.');
  if (unit === 'hours') return n*60;
  if (unit !== 'days' && unit !== 'weeks' && unit !== 'months') throw new Error('Unsupported duration unit.');
  if (unit === 'months') throw new Error('Month duration requires an explicit calendar-month policy before scheduling.');
  const start = parseDateTime(startValue);
  if (!start) throw new Error('A valid start date/time is required.');
  const workingDaysPerWeek = calendar?.weekly instanceof Map
    ? [...calendar.weekly.values()].filter(day => day && day.is_working_day !== false).length
    : (calendar ? 0 : 7);
  if (unit === 'weeks' && workingDaysPerWeek < 1) throw new Error('The selected calendar has no configured working weekdays.');
  const count = n * (unit === 'weeks' ? workingDaysPerWeek : 1);
  if (!Number.isInteger(count)) throw new Error('Weeks and days must resolve to whole working days.');
  const first = alignForward(start, calendar);
  let cursor = new Date(first.getTime()), remaining = count, total = 0;
  for (let i=0; i<36600 && remaining>0; i++) {
    const day = new Date(Date.UTC(cursor.getUTCFullYear(),cursor.getUTCMonth(),cursor.getUTCDate()));
    const segs = segments(day,calendar);
    if (segs.length) {
      let dayMinutes = 0;
      for (const [a,b] of segs) dayMinutes += b-a;
      total += dayMinutes; remaining--;
    }
    cursor = shiftDay(day,1);
  }
  if (remaining) throw new Error('Unable to resolve duration using this calendar.');
  return total;
}
function finishFromDuration(startValue, value, unit, calendar) {
  const start = parseDateTime(startValue);
  if (!start) throw new Error('A valid start date/time is required.');
  return addWorkingMinutes(start, durationToMinutes(value,unit,calendar,start), calendar);
}
module.exports = { parseDateTime, formatDateTime, minutesOf, daySchedule, alignForward, addWorkingMinutes, countWorkingMinutes, durationToMinutes, finishFromDuration };
