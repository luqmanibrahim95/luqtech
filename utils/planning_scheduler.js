const DAY_MS = 86400000;

function parseDate(value) {
  const s = String(value || '').slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!match) return null;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return Number.isNaN(date.getTime()) ? null : date;
}
function iso(date) { return date.toISOString().slice(0, 10); }
function shiftCalendarDays(date, days) { return new Date(date.getTime() + days * DAY_MS); }
function weekday(date) { return date.getUTCDay(); }

function normalizeOverrideDates(value) {
  if (value instanceof Set) return value;
  if (Array.isArray(value)) return new Set(value.map(String).filter(item => /^\d{4}-\d{2}-\d{2}$/.test(item)));
  if (typeof value === 'string') {
    try { return normalizeOverrideDates(JSON.parse(value)); } catch (_) { return new Set(); }
  }
  return new Set();
}
function isWorkingDay(date, calendar, overrideDates = null) {
  // A task-specific exception takes precedence over its project's weekly schedule
  // and holidays, without changing the shared project calendar.
  if (normalizeOverrideDates(overrideDates).has(iso(date))) return true;
  if (!calendar) return true; // No Calendar means all seven days are working.
  if (!calendar.weekdays.has(weekday(date))) return false;
  return !calendar.holidays.has(iso(date));
}
function alignForward(date, calendar, overrideDates = null) {
  let current = new Date(date.getTime());
  for (let i = 0; i < 3700 && !isWorkingDay(current, calendar, overrideDates); i++) current = shiftCalendarDays(current, 1);
  if (!isWorkingDay(current, calendar, overrideDates)) throw new Error('Unable to find the next working day within 10 years.');
  return current;
}
function alignBackward(date, calendar, overrideDates = null) {
  let current = new Date(date.getTime());
  for (let i = 0; i < 3700 && !isWorkingDay(current, calendar, overrideDates); i++) current = shiftCalendarDays(current, -1);
  if (!isWorkingDay(current, calendar, overrideDates)) throw new Error('Unable to find the previous working day within 10 years.');
  return current;
}
function addWorkingDays(date, amount, calendar, overrideDates = null) {
  let current = new Date(date.getTime());
  const direction = amount < 0 ? -1 : 1;
  let remaining = Math.abs(amount);
  if (remaining === 0) return alignForward(current, calendar, overrideDates);
  while (remaining > 0) {
    current = shiftCalendarDays(current, direction);
    if (isWorkingDay(current, calendar, overrideDates)) remaining--;
  }
  return current;
}
function countWorkingDays(start, end, calendar, overrideDates = null) {
  if (end < start) return 1;
  let count = 0;
  for (let current = new Date(start.getTime()), i = 0; current <= end && i < 36600; current = shiftCalendarDays(current, 1), i++) {
    if (isWorkingDay(current, calendar, overrideDates)) count++;
  }
  return Math.max(1, count);
}
function finishFromStart(start, duration, calendar, overrideDates = null) {
  let current = alignForward(start, calendar, overrideDates);
  let remaining = Math.max(1, Number(duration) || 1) - 1;
  while (remaining > 0) {
    current = shiftCalendarDays(current, 1);
    if (isWorkingDay(current, calendar, overrideDates)) remaining--;
  }
  return current;
}
function startFromFinish(finish, duration, calendar, overrideDates = null) {
  let current = alignBackward(finish, calendar, overrideDates);
  let remaining = Math.max(1, Number(duration) || 1) - 1;
  while (remaining > 0) {
    current = shiftCalendarDays(current, -1);
    if (isWorkingDay(current, calendar, overrideDates)) remaining--;
  }
  return current;
}
function makeCalendarMap(calendarRows, weekdayRows, holidayRows) {
  const calendars = new Map();
  calendarRows.forEach(row => calendars.set(String(row.id), { weekdays: new Set(), holidays: new Set() }));
  weekdayRows.forEach(row => {
    const calendar = calendars.get(String(row.calendar_id));
    if (calendar && Number(row.is_working_day) === 1) calendar.weekdays.add(Number(row.day_of_week));
  });
  holidayRows.forEach(row => {
    const calendar = calendars.get(String(row.calendar_id));
    if (calendar) calendar.holidays.add(String(row.holiday_date).slice(0, 10));
  });
  return calendars;
}

async function loadCompanyCalendarData(connection, companyId) {
  const [calendarRows] = await connection.query('SELECT id FROM planning_calendars WHERE company_id = ?', [companyId]);
  const [weekdayRows] = await connection.query(
    `SELECT w.calendar_id, w.day_of_week, w.is_working_day
     FROM planning_calendar_weekdays w
     INNER JOIN planning_calendars c ON c.id = w.calendar_id
     WHERE c.company_id = ?`, [companyId]
  );
  const [holidayRows] = await connection.query(
    `SELECT h.calendar_id, DATE_FORMAT(h.holiday_date, '%Y-%m-%d') AS holiday_date
     FROM planning_calendar_holidays h
     INNER JOIN planning_calendars c ON c.id = h.calendar_id
     WHERE c.company_id = ?`, [companyId]
  );
  return makeCalendarMap(calendarRows, weekdayRows, holidayRows);
}

async function getDurationSnapshot(connection, companyId, projectIds = null) {
  if (Array.isArray(projectIds) && projectIds.length === 0) return new Map();
  const params = [companyId];
  let projectClause = '';
  if (Array.isArray(projectIds) && projectIds.length) {
    projectClause = ` AND t.project_id IN (${projectIds.map(() => '?').join(',')})`;
    params.push(...projectIds);
  }
  const [rows] = await connection.query(
    `SELECT t.id, t.project_id, DATE_FORMAT(t.start, '%Y-%m-%d') AS start,
            DATE_FORMAT(t.end, '%Y-%m-%d') AS end, t.working_day_overrides, p.calendar_id
     FROM planning_tasks t
     LEFT JOIN planning_projects p ON p.id = t.project_id AND p.company_id = t.company_id
     WHERE t.company_id = ? AND COALESCE(t.scheduling_mode, 'manual') = 'auto'${projectClause}`,
    params
  );
  const calendars = await loadCompanyCalendarData(connection, companyId);
  const durations = new Map();
  rows.forEach(row => {
    const start = parseDate(row.start), end = parseDate(row.end);
    if (!start || !end) return;
    const calendar = row.calendar_id == null ? null : calendars.get(String(row.calendar_id)) || null;
    durations.set(String(row.id), countWorkingDays(start, end, calendar, row.working_day_overrides));
  });
  return durations;
}

async function rescheduleCompanyTasks(connection, companyId, durationOverrides = new Map()) {
  const [taskRows] = await connection.query(
    `SELECT t.id, t.project_id, t.parent_task_id,
            DATE_FORMAT(t.start, '%Y-%m-%d') AS start,
            DATE_FORMAT(t.end, '%Y-%m-%d') AS end,
            COALESCE(t.scheduling_mode, 'manual') AS scheduling_mode,
            t.working_day_overrides, p.calendar_id
     FROM planning_tasks t
     LEFT JOIN planning_projects p ON p.id = t.project_id AND p.company_id = t.company_id
     WHERE t.company_id = ? FOR UPDATE`, [companyId]
  );
  const [links] = await connection.query(
    `SELECT predecessor_task_id, successor_task_id, dependency_type, lag_days
     FROM planning_task_dependencies WHERE company_id = ?`, [companyId]
  );
  const calendars = await loadCompanyCalendarData(connection, companyId);
  const tasks = new Map(taskRows.map(row => {
    const calendar = row.calendar_id == null ? null : calendars.get(String(row.calendar_id)) || null;
    const startDate = parseDate(row.start), endDate = parseDate(row.end);
    return [String(row.id), { ...row, calendar, startDate, endDate,
      overrideDates: normalizeOverrideDates(row.working_day_overrides),
      duration: durationOverrides.get(String(row.id)) || (startDate && endDate ? countWorkingDays(startDate, endDate, calendar, row.working_day_overrides) : 1) }];
  }));

  const incoming = new Map(), indegree = new Map([...tasks.keys()].map(id => [id, 0])), outgoing = new Map();
  links.forEach(link => {
    const from = String(link.predecessor_task_id), to = String(link.successor_task_id);
    if (!tasks.has(from) || !tasks.has(to)) return;
    if (!incoming.has(to)) incoming.set(to, []);
    incoming.get(to).push(link);
    indegree.set(to, indegree.get(to) + 1);
    if (!outgoing.has(from)) outgoing.set(from, []);
    outgoing.get(from).push(to);
  });
  const queue = [...indegree.entries()].filter(([, degree]) => degree === 0).map(([id]) => id);
  const ordered = [];
  while (queue.length) {
    const id = queue.shift();
    ordered.push(id);
    (outgoing.get(id) || []).forEach(next => {
      indegree.set(next, indegree.get(next) - 1);
      if (indegree.get(next) === 0) queue.push(next);
    });
  }
  if (ordered.length !== tasks.size) throw new Error('Task dependencies contain a circular relationship; scheduling was cancelled.');

  for (const id of ordered) {
    const task = tasks.get(id);
    if (task.scheduling_mode !== 'auto' || !task.startDate || !task.endDate) continue;
    const deps = incoming.get(id) || [];
    let requiredStart = deps.length ? null : alignForward(task.startDate, task.calendar, task.overrideDates);

    for (const dep of deps) {
      const predecessor = tasks.get(String(dep.predecessor_task_id));
      if (!predecessor || !predecessor.startDate || !predecessor.endDate) continue;
      const lag = Number(dep.lag_days || 0);
      let candidateStart;
      switch (dep.dependency_type) {
        case 'SS':
          candidateStart = addWorkingDays(predecessor.startDate, lag, task.calendar, task.overrideDates);
          break;
        case 'FF': {
          const requiredFinish = addWorkingDays(predecessor.endDate, lag, task.calendar, task.overrideDates);
          candidateStart = startFromFinish(requiredFinish, task.duration, task.calendar, task.overrideDates);
          break;
        }
        case 'SF': {
          const requiredFinish = addWorkingDays(predecessor.startDate, lag, task.calendar, task.overrideDates);
          candidateStart = startFromFinish(requiredFinish, task.duration, task.calendar, task.overrideDates);
          break;
        }
        case 'FS':
        default:
          candidateStart = addWorkingDays(predecessor.endDate, lag + 1, task.calendar, task.overrideDates);
          break;
      }
      candidateStart = alignForward(candidateStart, task.calendar, task.overrideDates);
      if (requiredStart === null || candidateStart > requiredStart) requiredStart = candidateStart;
    }

    requiredStart = alignForward(requiredStart || task.startDate, task.calendar, task.overrideDates);
    const nextEnd = finishFromStart(requiredStart, task.duration, task.calendar, task.overrideDates);
    task.startDate = requiredStart;
    task.endDate = nextEnd;
    await connection.query(
      'UPDATE planning_tasks SET `start` = ?, `end` = ? WHERE id = ? AND company_id = ?',
      [iso(requiredStart), iso(nextEnd), task.id, companyId]
    );
  }

  // Recalculate WBS summary ranges bottom-up; summary tasks remain derived/manual.
  const children = new Map();
  taskRows.forEach(row => {
    if (row.parent_task_id == null) return;
    const key = String(row.parent_task_id);
    if (!children.has(key)) children.set(key, []);
    children.get(key).push(String(row.id));
  });
  const byId = new Map(taskRows.map(row => [String(row.id), row]));
  const memo = new Map(), visiting = new Set();
  function resolve(id) {
    if (memo.has(id)) return memo.get(id);
    const row = byId.get(id);
    if (!row || visiting.has(id)) return { start: row?.start, end: row?.end };
    visiting.add(id);
    const childIds = children.get(id) || [];
    const ranges = childIds.map(resolve).filter(range => range.start && range.end);
    const result = ranges.length
      ? { start: ranges.map(x => x.start).sort()[0], end: ranges.map(x => x.end).sort().slice(-1)[0] }
      : { start: row.start, end: row.end };
    visiting.delete(id);
    memo.set(id, result);
    return result;
  }
  for (const row of taskRows) {
    if (!(children.get(String(row.id)) || []).length) continue;
    const range = resolve(String(row.id));
    await connection.query(
      `UPDATE planning_tasks SET \`start\` = ?, \`end\` = ?, scheduling_mode = 'manual'
       WHERE id = ? AND company_id = ?`,
      [range.start, range.end, row.id, companyId]
    );
  }
}

module.exports = { getDurationSnapshot, rescheduleCompanyTasks, isWorkingDay, addWorkingDays, countWorkingDays, finishFromStart, startFromFinish, normalizeOverrideDates };
