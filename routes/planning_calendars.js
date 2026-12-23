const express = require('express');
const router = express.Router();
const pool = require('../db/db');
const { getDurationSnapshot, rescheduleCompanyTasks } = require('../utils/planning_scheduler');

function requireCompanyAdmin(req, res) {
  const user = req.user;
  if (!user || !user.company_id) {
    res.status(401).json({ success: false, message: 'User not in a company.' });
    return null;
  }
  if (req.moduleAccess!=='manage' && (req.moduleAccess!=null || Number(user.is_admin)!==1)) {
    res.status(403).json({ success: false, message: 'Manage permission required for working calendars.' });
    return null;
  }
  return user;
}
function validateCalendar(body) {
  const name = String(body.calendar_name || '').trim();
  const description = String(body.description || '').trim();
  const days = body.working_days;
  const holidays = Array.isArray(body.holidays) ? body.holidays : [];
  const weeklySchedule = Array.isArray(body.weekly_schedule) ? body.weekly_schedule : [];
  if (!name || name.length > 120) throw new Error('Calendar name is required (maximum 120 characters).');
  if (description.length > 500) throw new Error('Description must be 500 characters or fewer.');
  if (!Array.isArray(days) || days.some(day => !Number.isInteger(Number(day)) || Number(day) < 0 || Number(day) > 6)) {
    throw new Error('Working days must contain weekday values from 0 (Sunday) to 6 (Saturday).');
  }
  const normalizedDays = [...new Set(days.map(Number))];
  if (!normalizedDays.length) throw new Error('Select at least one working day.');
  const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;
  const scheduleByDay = new Map();
  for (const item of weeklySchedule) {
    const day = Number(item?.day_of_week);
    if (!normalizedDays.includes(day) || scheduleByDay.has(day)) throw new Error('Working-hour schedule contains an invalid or duplicate weekday.');
    const times = { start_time: String(item.start_time || ''), break_start: String(item.break_start || ''), break_end: String(item.break_end || ''), end_time: String(item.end_time || '') };
    if (Object.values(times).some(value => !timePattern.test(value))) throw new Error('Enter valid working times for every selected day.');
    if (!(times.start_time < times.break_start && times.break_start < times.break_end && times.break_end < times.end_time)) throw new Error('Working time must follow Start < Break starts < Break ends < Finish.');
    scheduleByDay.set(day, times);
  }
  if (normalizedDays.some(day => !scheduleByDay.has(day))) throw new Error('Working-hour schedule is required for every selected day.');
  const normalizedHolidays = [];
  const seen = new Set();
  for (const item of holidays) {
    const date = String(item?.date || '').trim();
    const holidayName = String(item?.name || '').trim();
    const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00Z`) : null;
    if (!parsedDate || Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date || !holidayName || holidayName.length > 180) {
      throw new Error('Each holiday needs a valid date and a name (maximum 180 characters).');
    }
    if (seen.has(date)) throw new Error(`Duplicate holiday date: ${date}.`);
    seen.add(date);
    normalizedHolidays.push({ date, name: holidayName });
  }
  return { name, description, days: normalizedDays, weeklySchedule: scheduleByDay, holidays: normalizedHolidays };
}
async function saveCalendarChildren(connection, calendarId, data) {
  await connection.query('DELETE FROM planning_calendar_weekdays WHERE calendar_id = ?', [calendarId]);
  const weekdayRows = Array.from({ length: 7 }, (_, day) => {
    const schedule = data.weeklySchedule.get(day);
    return [calendarId, day, schedule ? 1 : 0, schedule?.start_time || null, schedule?.break_start || null, schedule?.break_end || null, schedule?.end_time || null];
  });
  await connection.query(
    'INSERT INTO planning_calendar_weekdays (calendar_id, day_of_week, is_working_day, start_time, break_start, break_end, end_time) VALUES ?',
    [weekdayRows]
  );
  await connection.query('DELETE FROM planning_calendar_holidays WHERE calendar_id = ?', [calendarId]);
  if (data.holidays.length) {
    await connection.query(
      'INSERT INTO planning_calendar_holidays (calendar_id, holiday_date, holiday_name) VALUES ?',
      [data.holidays.map(item => [calendarId, item.date, item.name])]
    );
  }
}
async function getAssignedProjectIds(connection, companyId, calendarId) {
  const [rows] = await connection.query(
    'SELECT id FROM planning_projects WHERE company_id = ? AND calendar_id = ?',
    [companyId, calendarId]
  );
  return rows.map(row => Number(row.id));
}

router.get('/', async (req, res) => {
  const user = req.user;
  if (!user || !user.company_id) return res.status(401).json({ success: false, message: 'User not in a company.' });
  try {
    const [rows] = await pool.query(
      `SELECT c.id, c.calendar_name, c.description, c.created_at,
              (SELECT COUNT(*) FROM planning_projects p WHERE p.company_id = c.company_id AND p.calendar_id = c.id) AS project_count
       FROM planning_calendars c WHERE c.company_id = ? ORDER BY c.calendar_name, c.id`,
      [user.company_id]
    );
    return res.json({ success: true, calendars: rows });
  } catch (error) {
    console.error('GET planning calendars:', error);
    return res.status(500).json({ success: false, message: 'Unable to load calendars. Apply the working calendar migration first.' });
  }
});

router.get('/:id', async (req, res) => {
  const user = req.user;
  if (!user || !user.company_id) return res.status(401).json({ success: false, message: 'User not in a company.' });
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) return res.status(400).json({ success: false, message: 'Invalid calendar ID.' });
  try {
    const [rows] = await pool.query(
      'SELECT id, calendar_name, description FROM planning_calendars WHERE id = ? AND company_id = ?',
      [id, user.company_id]
    );
    if (!rows.length) return res.status(404).json({ success: false, message: 'Calendar not found.' });
    const [weekdays] = await pool.query(
      `SELECT day_of_week, is_working_day, TIME_FORMAT(start_time, '%H:%i') AS start_time, TIME_FORMAT(break_start, '%H:%i') AS break_start, TIME_FORMAT(break_end, '%H:%i') AS break_end, TIME_FORMAT(end_time, '%H:%i') AS end_time FROM planning_calendar_weekdays WHERE calendar_id = ? ORDER BY day_of_week`, [id]
    );
    const [holidays] = await pool.query(
      `SELECT DATE_FORMAT(holiday_date, '%Y-%m-%d') AS date, holiday_name AS name
       FROM planning_calendar_holidays WHERE calendar_id = ? ORDER BY holiday_date`, [id]
    );
    return res.json({ success: true, calendar: { ...rows[0], working_days: weekdays.filter(x => Number(x.is_working_day) === 1).map(x => Number(x.day_of_week)), weekly_schedule: weekdays.filter(x => Number(x.is_working_day) === 1), holidays } });
  } catch (error) {
    console.error('GET planning calendar:', error);
    return res.status(500).json({ success: false, message: 'Unable to load calendar.' });
  }
});

router.post('/', async (req, res) => {
  const user = requireCompanyAdmin(req, res);
  if (!user) return;
  let data;
  try { data = validateCalendar(req.body); }
  catch (error) { return res.status(400).json({ success: false, message: error.message }); }
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [result] = await connection.query(
      'INSERT INTO planning_calendars (company_id, calendar_name, description, created_by) VALUES (?, ?, ?, ?)',
      [user.company_id, data.name, data.description || null, user.id]
    );
    await saveCalendarChildren(connection, result.insertId, data);
    await connection.commit();
    return res.status(201).json({ success: true, calendar: { id: result.insertId, calendar_name: data.name, description: data.description, project_count: 0 } });
  } catch (error) {
    if (connection) await connection.rollback();
    console.error('POST planning calendar:', error);
    return res.status(500).json({ success: false, message: 'Unable to create calendar.' });
  } finally { if (connection) connection.release(); }
});

router.put('/:id', async (req, res) => {
  const user = requireCompanyAdmin(req, res);
  if (!user) return;
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) return res.status(400).json({ success: false, message: 'Invalid calendar ID.' });
  let data;
  try { data = validateCalendar(req.body); }
  catch (error) { return res.status(400).json({ success: false, message: error.message }); }
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [calendarRows] = await connection.query(
      'SELECT id FROM planning_calendars WHERE id = ? AND company_id = ? FOR UPDATE', [id, user.company_id]
    );
    if (!calendarRows.length) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: 'Calendar not found.' });
    }
    const projectIds = await getAssignedProjectIds(connection, user.company_id, id);
    const durationSnapshot = await getDurationSnapshot(connection, user.company_id, projectIds);
    await connection.query(
      'UPDATE planning_calendars SET calendar_name = ?, description = ? WHERE id = ? AND company_id = ?',
      [data.name, data.description || null, id, user.company_id]
    );
    await saveCalendarChildren(connection, id, data);
    await rescheduleCompanyTasks(connection, user.company_id, durationSnapshot);
    await connection.commit();
    return res.json({ success: true, message: 'Calendar updated and assigned projects recalculated.', affected_projects: projectIds.length });
  } catch (error) {
    if (connection) await connection.rollback();
    console.error('PUT planning calendar:', error);
    return res.status(500).json({ success: false, message: 'Calendar update and scheduling were rolled back.', detail: error.message });
  } finally { if (connection) connection.release(); }
});

router.delete('/:id', async (req, res) => {
  const user = requireCompanyAdmin(req, res);
  if (!user) return;
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) return res.status(400).json({ success: false, message: 'Invalid calendar ID.' });
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [rows] = await connection.query(
      'SELECT id FROM planning_calendars WHERE id = ? AND company_id = ? FOR UPDATE', [id, user.company_id]
    );
    if (!rows.length) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: 'Calendar not found.' });
    }
    const projectIds = await getAssignedProjectIds(connection, user.company_id, id);
    const durationSnapshot = await getDurationSnapshot(connection, user.company_id, projectIds);
    await connection.query('DELETE FROM planning_calendars WHERE id = ? AND company_id = ?', [id, user.company_id]);
    // The project FK uses ON DELETE SET NULL: affected projects become No Calendar (7 working days).
    await rescheduleCompanyTasks(connection, user.company_id, durationSnapshot);
    await connection.commit();
    return res.json({ success: true, message: 'Calendar deleted. Assigned projects now use No Calendar.', affected_projects: projectIds.length });
  } catch (error) {
    if (connection) await connection.rollback();
    console.error('DELETE planning calendar:', error);
    return res.status(500).json({ success: false, message: 'Calendar deletion and scheduling were rolled back.', detail: error.message });
  } finally { if (connection) connection.release(); }
});

module.exports = router;
