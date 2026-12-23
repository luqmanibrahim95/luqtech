const express = require('express');
const defaultPool = require('../db/db');
function createPlanningRouter(pool=defaultPool){
const router = express.Router();
const { rescheduleCompanyTasks, normalizeOverrideDates } = require('../utils/planning_scheduler');

// Validate and normalize task-specific dates that may be worked despite the project calendar.
function normalizeWorkingDayOverrides(value) {
  if (value == null) return [];
  if (typeof value === 'string') { try { value = JSON.parse(value); } catch (_) { throw new Error('Invalid additional working date data.'); } }
  if (!Array.isArray(value) || value.length > 366) throw new Error('Working-day exceptions must be an array of up to 366 dates.');
  const dates = [...new Set(value.map(item => String(item)))];
  for (const date of dates) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Invalid additional working date. Use YYYY-MM-DD.');
    const parsed = new Date(`${date}T00:00:00.000Z`);
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) throw new Error('Invalid additional working date.');
  }
  return dates.sort();
}

// Ambil semua task syarikat
router.get('/planning-tasks', async (req, res) => {
  const user = req.user;
  if (!user || !user.company_id) {
    return res.json({ success: false, message: 'Syarikat tidak dikenalpasti.' });
  }

  try {
    const [rows] = await pool.query(
      `SELECT t.id, t.title,
              DATE_FORMAT(t.start, '%Y-%m-%d') AS start,
              DATE_FORMAT(t.end, '%Y-%m-%d') AS end,
              t.working_day_overrides,
              DATE_FORMAT(t.start, '%H:%i') AS start_time,
              DATE_FORMAT(t.end, '%H:%i') AS end_time,
              t.duration_value, t.duration_unit,
              t.color, t.project_id,
              COALESCE(t.progress, 0) AS progress,
              COALESCE(t.scheduling_mode, 'manual') AS scheduling_mode,
              COALESCE(t.sort_order, 0) AS sort_order,
              t.parent_task_id,
              p.project_name
       FROM planning_tasks t
       LEFT JOIN planning_projects p ON t.project_id = p.id AND p.company_id=t.company_id
       WHERE t.company_id = ?
       ORDER BY COALESCE(t.project_id, 0), COALESCE(t.sort_order, 0), t.id`,
      [user.company_id]
    );

    // Return task exceptions as arrays regardless of how the MySQL driver
    // represents the JSON column (parsed Array or serialized JSON string).
    const tasks = rows.map(row => ({
      ...row,
      working_day_overrides: [...normalizeOverrideDates(row.working_day_overrides)]
    }));
    res.json({ success: true, tasks });
  } catch (error) {
    console.error('Ralat ambil task:', error);
    res.status(500).json({ success: false, message: 'Ralat ambil task.' });
  }
});

// Validate WBS parent belongs to the same company and cannot create a cycle.
async function validateWbsParent(companyId, taskId, parentTaskId) {
  if (parentTaskId == null || parentTaskId === '') return null;
  const parentId = Number(parentTaskId);
  if (!Number.isSafeInteger(parentId) || parentId <= 0 || (taskId && parentId === Number(taskId))) {
    throw new Error('Invalid WBS parent task.');
  }
  const [parentRows] = await pool.query(
    'SELECT id, parent_task_id FROM planning_tasks WHERE id = ? AND company_id = ?',
    [parentId, companyId]
  );
  if (!parentRows.length) throw new Error('Parent task not found in this company.');
  let cursor = parentRows[0];
  const seen = new Set([Number(taskId || 0)]);
  while (cursor) {
    const cursorId = Number(cursor.id);
    if (seen.has(cursorId)) throw new Error('WBS hierarchy cannot contain a circular parent relationship.');
    seen.add(cursorId);
    if (cursor.parent_task_id == null) break;
    const [nextRows] = await pool.query(
      'SELECT id, parent_task_id FROM planning_tasks WHERE id = ? AND company_id = ?',
      [cursor.parent_task_id, companyId]
    );
    cursor = nextRows[0] || null;
  }
  return parentId;
}

async function validateProject(companyId,value){
  if(value==null||value==='')return null;
  if(!['string','number'].includes(typeof value)||!/^\d+$/.test(String(value))||!Number.isSafeInteger(Number(value))||Number(value)<=0)
    throw Object.assign(new Error('Invalid project ID.'),{httpStatus:400});
  const [rows]=await pool.query('SELECT id FROM planning_projects WHERE id=? AND company_id=?',[Number(value),companyId]);
  if(!rows.length)throw Object.assign(new Error('Project not found in this company.'),{httpStatus:404});
  return Number(value);
}
// Tambah task baru
router.post('/planning-tasks', async (req, res) => {
  const user = requirePlanningAdmin(req,res);
  if(!user)return;
  const { title, start, end, start_time, end_time, duration_value, duration_unit, color, project_id, scheduling_mode, parent_task_id, working_day_overrides } = req.body;

  if (!user || !user.company_id || !title || !start || !end) {
    return res.status(400).json({ success: false, message: 'Input tidak lengkap' });
  }

  try {
    const normalizedOverrides = normalizeWorkingDayOverrides(working_day_overrides);
    const validUnit = ['days','weeks','months','hours'].includes(duration_unit) ? duration_unit : 'days';
    const validDuration = Number(duration_value);
    if (!Number.isFinite(validDuration) || validDuration <= 0) return res.status(400).json({ success:false, message:'Duration must be greater than zero.' });
    const startDateTime = `${start} ${/^([01]\d|2[0-3]):[0-5]\d$/.test(start_time || '') ? start_time : '08:30'}:00`;
    const endDateTime = `${end} ${/^([01]\d|2[0-3]):[0-5]\d$/.test(end_time || '') ? end_time : '16:30'}:00`;
    if (new Date(startDateTime.replace(' ','T')) > new Date(endDateTime.replace(' ','T'))) return res.status(400).json({success:false,message:'Finish date/time must be after start date/time.'});
    const normalizedProjectId = await validateProject(user.company_id,project_id);
    const normalizedParentId = await validateWbsParent(user.company_id, null, parent_task_id);
    const [orderRows] = await pool.query(
      `SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order
       FROM planning_tasks WHERE company_id = ? AND project_id <=> ?`,
      [user.company_id, normalizedProjectId]
    );
    await pool.query(
      `INSERT INTO planning_tasks (company_id, title, start, end, duration_value, duration_unit, color, project_id, parent_task_id, scheduling_mode, sort_order, created_by, working_day_overrides)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [user.company_id, title, startDateTime, endDateTime, validDuration, validUnit, color || '#007bff', normalizedProjectId, normalizedParentId,
       scheduling_mode === 'auto' ? 'auto' : 'manual', Number(orderRows[0]?.next_order || 0), user.id, JSON.stringify(normalizedOverrides)]
    );

    await rescheduleAutoTasks(user.company_id);
    res.json({ success: true });
  } catch (err) {
    if(err.httpStatus)return res.status(err.httpStatus).json({success:false,message:err.message});
    if (err.message && (err.message.startsWith('Working-day') || err.message.startsWith('Invalid additional working date'))) return res.status(400).json({ success: false, message: err.message });
    console.error('❌ Error insert task:', err);
    res.status(500).json({ success: false, message: 'SQL gagal' });
  }
});

// Move a Summary Task by a number of calendar days.
// Manual descendants keep their dates; Auto Scheduled descendants move with the summary,
// then dependency constraints are recalculated in both directions.
router.post('/planning-tasks/:id/move-summary', async (req, res) => {
  const user = requirePlanningAdmin(req, res);
  if (!user) return;
  const summaryId = Number(req.params.id);
  const deltaDays = Number(req.body.delta_days);
  if (!Number.isSafeInteger(summaryId) || summaryId <= 0 || !Number.isSafeInteger(deltaDays) || deltaDays === 0 || Math.abs(deltaDays) > 3650) {
    return res.status(400).json({ success: false, message: 'Invalid summary move.' });
  }

  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [rows] = await connection.query(
      `SELECT id, parent_task_id, DATE_FORMAT(\`start\`, '%Y-%m-%d') AS start,
              DATE_FORMAT(\`end\`, '%Y-%m-%d') AS end,
              COALESCE(scheduling_mode, 'manual') AS scheduling_mode
       FROM planning_tasks WHERE company_id = ? FOR UPDATE`,
      [user.company_id]
    );
    const byId = new Map(rows.map(row => [String(row.id), row]));
    if (!byId.has(String(summaryId))) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: 'Summary Task not found.' });
    }
    const children = new Map();
    rows.forEach(row => {
      if (row.parent_task_id == null) return;
      const key = String(row.parent_task_id);
      if (!children.has(key)) children.set(key, []);
      children.get(key).push(row);
    });
    if (!(children.get(String(summaryId)) || []).length) {
      await connection.rollback();
      return res.status(400).json({ success: false, message: 'Selected task is not a Summary Task.' });
    }

    const descendants = [];
    const visited = new Set([String(summaryId)]);
    const stack = [...(children.get(String(summaryId)) || [])];
    while (stack.length) {
      const row = stack.pop();
      const key = String(row.id);
      if (visited.has(key)) continue;
      visited.add(key);
      descendants.push(row);
      stack.push(...(children.get(key) || []));
    }

    let movedCount = 0;
    for (const task of descendants) {
      if (task.scheduling_mode !== 'auto') continue;
      const startDate = dateAtUtc(task.start);
      const endDate = dateAtUtc(task.end);
      if (!startDate || !endDate) continue;
      const nextStart = addDaysUtc(startDate, deltaDays);
      const nextEnd = addDaysUtc(endDate, deltaDays);
      await connection.query(
        'UPDATE planning_tasks SET `start` = ?, `end` = ? WHERE id = ? AND company_id = ?',
        [dateIsoUtc(nextStart), dateIsoUtc(nextEnd), task.id, user.company_id]
      );
      movedCount++;
    }
    await connection.commit();
    await rescheduleAutoTasks(user.company_id, { allowEarlier: true });
    return res.json({ success: true, moved_tasks: movedCount, delta_days: deltaDays });
  } catch (error) {
    if (connection) { try { await connection.rollback(); } catch (_) {} }
    console.error('POST move Summary Task:', error);
    return res.status(500).json({ success: false, message: 'Unable to move Summary Task.' });
  } finally {
    if (connection) connection.release();
  }
});

// Delete task. Summary tasks with children are protected; linked dependencies require explicit confirmation.
router.delete('/planning-tasks/:id', async (req, res) => {
  const { id } = req.params;
  const user = requirePlanningAdmin(req, res);
  if (!user) return;

  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [taskRows] = await connection.query(
      'SELECT id, title FROM planning_tasks WHERE id = ? AND company_id = ? FOR UPDATE',
      [id, user.company_id]
    );
    if (!taskRows.length) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: 'Task not found.' });
    }

    const [childRows] = await connection.query(
      'SELECT id, title FROM planning_tasks WHERE parent_task_id = ? AND company_id = ? ORDER BY sort_order, id',
      [id, user.company_id]
    );
    if (childRows.length) {
      await connection.rollback();
      return res.status(409).json({
        success: false,
        code: 'TASK_HAS_CHILDREN',
        message: `Cannot delete this Summary Task because it still has ${childRows.length} subtask(s). Move or delete its subtasks first.`
      });
    }

    const [dependencyRows] = await connection.query(
      `SELECT d.id, d.predecessor_task_id, d.successor_task_id,
              d.dependency_type, a.title AS predecessor_title, b.title AS successor_title
       FROM planning_task_dependencies d
       INNER JOIN planning_tasks a ON a.id = d.predecessor_task_id AND a.company_id = d.company_id
       INNER JOIN planning_tasks b ON b.id = d.successor_task_id AND b.company_id = d.company_id
       WHERE d.company_id = ? AND (d.predecessor_task_id = ? OR d.successor_task_id = ?)`,
      [user.company_id, id, id]
    );
    if (dependencyRows.length && req.body?.confirm_dependencies !== true) {
      await connection.rollback();
      return res.status(409).json({
        success: false,
        code: 'DEPENDENCIES_REQUIRE_CONFIRMATION',
        message: 'This task is linked to other tasks. Confirm deletion to remove the associated dependency links.',
        dependencies: dependencyRows
      });
    }

    if (dependencyRows.length) {
      await connection.query(
        'DELETE FROM planning_task_dependencies WHERE company_id = ? AND (predecessor_task_id = ? OR successor_task_id = ?)',
        [user.company_id, id, id]
      );
    }
    await connection.query(
      'DELETE FROM planning_tasks WHERE id = ? AND company_id = ?',
      [id, user.company_id]
    );
    await connection.commit();

    await rescheduleAutoTasks(user.company_id);
    return res.json({ success: true, removed_dependencies: dependencyRows.length });
  } catch (err) {
    try { await connection.rollback(); } catch (_) {}
    console.error('Error delete task:', err);
    return res.status(500).json({ success: false, message: 'Unable to delete task.' });
  } finally {
    if (connection) connection.release();
  }
});

// Reorder tasks within one project (including General / No Project).
// The client submits the complete project task ID list so tasks outside the current Gantt date window are preserved.
router.post('/planning-tasks/reorder', async (req, res) => {
  const user = requirePlanningAdmin(req, res);
  if (!user) return;
  const projectId = req.body.project_id == null || req.body.project_id === '' ? null : Number(req.body.project_id);
  const taskIds = req.body.task_ids;
  if (projectId !== null && (!Number.isSafeInteger(projectId) || projectId <= 0)) {
    return res.status(400).json({ success: false, message: 'Invalid project.' });
  }
  if (!Array.isArray(taskIds) || !taskIds.length || taskIds.length > 5000) {
    return res.status(400).json({ success: false, message: 'Invalid task order.' });
  }
  const ids = taskIds.map(Number);
  if (ids.some(id => !Number.isSafeInteger(id) || id <= 0) || new Set(ids).size !== ids.length) {
    return res.status(400).json({ success: false, message: 'Task order contains invalid or duplicate IDs.' });
  }

  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [rows] = await connection.query(
      `SELECT id FROM planning_tasks
       WHERE company_id = ? AND project_id <=> ?
       ORDER BY COALESCE(sort_order, 0), id FOR UPDATE`,
      [user.company_id, projectId]
    );
    const existingIds = rows.map(row => String(row.id));
    const submittedIds = ids.map(String);
    if (existingIds.length !== submittedIds.length ||
        existingIds.some(id => !submittedIds.includes(id))) {
      await connection.rollback();
      return res.status(409).json({ success: false, message: 'Task list changed. Refresh and try again.' });
    }
    for (let index = 0; index < ids.length; index++) {
      await connection.query(
        'UPDATE planning_tasks SET sort_order = ? WHERE id = ? AND company_id = ?',
        [index + 1, ids[index], user.company_id]
      );
    }
    await connection.commit();
    return res.json({ success: true, message: 'Task order saved.' });
  } catch (error) {
    if (connection) await connection.rollback();
    console.error('POST planning task reorder:', error);
    return res.status(500).json({ success: false, message: 'Unable to save task order.' });
  } finally {
    if (connection) connection.release();
  }
});

// Save a complete WBS outline for one project. The full task list is required
// so hidden/off-screen tasks keep their relative order and parent relationships.
router.post('/planning-tasks/outline', async (req, res) => {
  const user = requirePlanningAdmin(req, res);
  if (!user) return;
  const projectId = req.body.project_id == null || req.body.project_id === '' ? null : Number(req.body.project_id);
  const tasks = req.body.tasks;
  if (projectId !== null && (!Number.isSafeInteger(projectId) || projectId <= 0)) {
    return res.status(400).json({ success: false, message: 'Invalid project.' });
  }
  if (!Array.isArray(tasks) || !tasks.length || tasks.length > 5000) {
    return res.status(400).json({ success: false, message: 'Invalid WBS outline.' });
  }
  const ids = tasks.map(item => Number(item.id));
  if (ids.some(id => !Number.isSafeInteger(id) || id <= 0) || new Set(ids).size !== ids.length) {
    return res.status(400).json({ success: false, message: 'WBS outline contains invalid or duplicate task IDs.' });
  }
  const updates = new Map();
  for (let index = 0; index < tasks.length; index++) {
    const item = tasks[index];
    const parentId = item.parent_task_id == null || item.parent_task_id === '' ? null : Number(item.parent_task_id);
    if (parentId !== null && (!Number.isSafeInteger(parentId) || parentId <= 0 || parentId === ids[index])) {
      return res.status(400).json({ success: false, message: 'Invalid WBS parent task.' });
    }
    updates.set(ids[index], { parent_task_id: parentId, sort_order: index + 1 });
  }

  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [existingRows] = await connection.query(
      `SELECT id, parent_task_id FROM planning_tasks
       WHERE company_id = ? AND project_id <=> ?
       ORDER BY COALESCE(sort_order, 0), id FOR UPDATE`,
      [user.company_id, projectId]
    );
    const existingIds = existingRows.map(row => Number(row.id));
    if (existingIds.length !== ids.length || existingIds.some(id => !updates.has(id))) {
      await connection.rollback();
      return res.status(409).json({ success: false, message: 'Project task list changed. Refresh and try again.' });
    }

    // Every parent must be part of this same project outline.
    for (const [id, update] of updates) {
      if (update.parent_task_id !== null && !updates.has(update.parent_task_id)) {
        await connection.rollback();
        return res.status(400).json({ success: false, message: 'A WBS parent must belong to the same project.' });
      }
    }
    // Reject circular parent relationships before writing anything.
    for (const id of updates.keys()) {
      const seen = new Set([id]);
      let cursor = updates.get(id).parent_task_id;
      while (cursor !== null) {
        if (seen.has(cursor)) {
          await connection.rollback();
          return res.status(400).json({ success: false, message: 'WBS hierarchy cannot contain a circular parent relationship.' });
        }
        seen.add(cursor);
        cursor = updates.get(cursor)?.parent_task_id ?? null;
      }
    }

    for (const [id, update] of updates) {
      await connection.query(
        'UPDATE planning_tasks SET parent_task_id = ?, sort_order = ? WHERE id = ? AND company_id = ? AND project_id <=> ?',
        [update.parent_task_id, update.sort_order, id, user.company_id, projectId]
      );
    }
    await connection.commit();
    await recalculateSummaryTaskDates(user.company_id);
    return res.json({ success: true, message: 'WBS outline saved.' });
  } catch (error) {
    if (connection) await connection.rollback();
    console.error('POST planning task outline:', error);
    return res.status(500).json({ success: false, message: 'Unable to save WBS outline.' });
  } finally {
    if (connection) connection.release();
  }
});

// Update task
router.patch('/planning-tasks/:id', async (req, res) => {
  const user=requirePlanningAdmin(req,res);
  if(!user)return;
  const { id } = req.params;
  const { title, start, end, start_time, end_time, duration_value, duration_unit, color, project_id, scheduling_mode, parent_task_id, progress, working_day_overrides } = req.body;

  try {
    if (!req.user || !req.user.company_id) return res.status(401).json({ success: false, message: 'User not in a company.' });
    const validUnit = ['days','weeks','months','hours'].includes(duration_unit) ? duration_unit : 'days';
    const validDuration = Number(duration_value);
    if (!Number.isFinite(validDuration) || validDuration <= 0) return res.status(400).json({ success:false, message:'Duration must be greater than zero.' });
    const startDateTime = `${start} ${/^([01]\d|2[0-3]):[0-5]\d$/.test(start_time || '') ? start_time : '08:30'}:00`;
    const endDateTime = `${end} ${/^([01]\d|2[0-3]):[0-5]\d$/.test(end_time || '') ? end_time : '16:30'}:00`;
    if (new Date(startDateTime.replace(' ','T')) > new Date(endDateTime.replace(' ','T'))) return res.status(400).json({success:false,message:'Finish date/time must be after start date/time.'});
    const normalizedProjectId = await validateProject(user.company_id,project_id);
    const normalizedParentId = await validateWbsParent(req.user.company_id, id, parent_task_id);
    const [currentRows] = await pool.query(
      'SELECT project_id, sort_order, COALESCE(progress, 0) AS progress, working_day_overrides FROM planning_tasks WHERE id = ? AND company_id = ?',
      [id, req.user.company_id]
    );
    if (!currentRows.length) return res.status(404).json({ success: false, message: 'Task not found.' });
    const normalizedOverrides = normalizeWorkingDayOverrides(working_day_overrides === undefined ? currentRows[0].working_day_overrides : working_day_overrides);
    const normalizedProgress = progress === undefined
      ? Number(currentRows[0].progress || 0)
      : Number(progress);
    if (!Number.isInteger(normalizedProgress) || normalizedProgress < 0 || normalizedProgress > 100) {
      return res.status(400).json({ success: false, message: 'Task progress must be a whole number from 0 to 100.' });
    }
    const currentProjectId = currentRows[0].project_id == null ? null : String(currentRows[0].project_id);
    const nextProjectId = normalizedProjectId == null ? null : String(normalizedProjectId);
    let nextSortOrder = Number(currentRows[0].sort_order || 0);
    if (currentProjectId !== nextProjectId) {
      const [orderRows] = await pool.query(
        `SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order
         FROM planning_tasks WHERE company_id = ? AND project_id <=> ?`,
        [req.user.company_id, normalizedProjectId]
      );
      nextSortOrder = Number(orderRows[0]?.next_order || 0);
    }
    await pool.query(
      `UPDATE planning_tasks
       SET title = ?, start = ?, end = ?, duration_value = ?, duration_unit = ?, color = ?, project_id = ?, parent_task_id = ?, scheduling_mode = ?, sort_order = ?, progress = ?, working_day_overrides = ?
       WHERE id = ? AND company_id = ?`,
      [title, startDateTime, endDateTime, validDuration, validUnit, color || '#007bff', normalizedProjectId, normalizedParentId,
       scheduling_mode === 'auto' ? 'auto' : 'manual', nextSortOrder, normalizedProgress, JSON.stringify(normalizedOverrides), id, req.user.company_id]
    );

    await rescheduleAutoTasks(req.user.company_id);
    res.json({ success: true, progress: normalizedProgress });
  } catch (err) {
    if(err.httpStatus)return res.status(err.httpStatus).json({success:false,message:err.message});
    if (err.message && (err.message.startsWith('Working-day') || err.message.startsWith('Invalid additional working date'))) return res.status(400).json({ success: false, message: err.message });
    console.error('❌ Error update task:', err);
    res.status(500).json({ success: false, error: 'Gagal kemaskini data' });
  }
});


// ---------- Task dependencies / Hybrid scheduling ----------
function requirePlanningAdmin(req, res) {
  const user = req.user;
  if (!user || !user.company_id) {
    res.status(401).json({ success: false, message: 'User not in a company.' });
    return null;
  }
  if (req.moduleAccess!=='manage' && (req.moduleAccess!=null || Number(user.is_admin)!==1)) {
    res.status(403).json({ success: false, message: 'Manage permission required for planning.' });
    return null;
  }
  return user;
}

function dateAtUtc(value) {
  const s = String(value || '').slice(0, 10);
  const [y, m, d] = s.split('-').map(Number);
  if (!y || !m || !d) return null;
  return new Date(Date.UTC(y, m - 1, d));
}
function dateIsoUtc(date) {
  return date.toISOString().slice(0, 10);
}
function addDaysUtc(date, days) {
  return new Date(date.getTime() + Number(days || 0) * 86400000);
}
function durationDays(start, end) {
  return Math.max(1, Math.round((end - start) / 86400000) + 1);
}

// Persist Summary Task dates from their descendants, bottom-up.
async function recalculateSummaryTaskDates(companyId) {
  const [rows] = await pool.query(
    `SELECT id, parent_task_id,
            DATE_FORMAT(\`start\`, '%Y-%m-%d') AS start,
            DATE_FORMAT(\`end\`, '%Y-%m-%d') AS end
     FROM planning_tasks WHERE company_id = ?`,
    [companyId]
  );
  const children = new Map();
  rows.forEach(row => {
    if (row.parent_task_id == null) return;
    const key = String(row.parent_task_id);
    if (!children.has(key)) children.set(key, []);
    children.get(key).push(row);
  });

  const memo = new Map();
  const visiting = new Set();
  async function resolve(row) {
    const id = String(row.id);
    if (memo.has(id)) return memo.get(id);
    if (visiting.has(id)) return { start: row.start, end: row.end };
    visiting.add(id);
    const directChildren = children.get(id) || [];
    if (!directChildren.length) {
      const leaf = { start: row.start, end: row.end };
      memo.set(id, leaf);
      visiting.delete(id);
      return leaf;
    }
    const ranges = [];
    for (const child of directChildren) {
      const range = await resolve(child);
      if (range.start && range.end) ranges.push(range);
    }
    const range = ranges.length
      ? {
          start: ranges.map(item => String(item.start).slice(0, 10)).sort()[0],
          end: ranges.map(item => String(item.end).slice(0, 10)).sort().slice(-1)[0]
        }
      : { start: row.start, end: row.end };

    await pool.query(
      'UPDATE planning_tasks SET `start` = ?, `end` = ?, scheduling_mode = ? WHERE id = ? AND company_id = ?',
      [range.start, range.end, 'manual', row.id, companyId]
    );
    memo.set(id, range);
    visiting.delete(id);
    return range;
  }

  for (const row of rows) {
    if ((children.get(String(row.id)) || []).length) await resolve(row);
  }
}

// Recalculate only Auto Scheduled tasks. Manual tasks are never moved automatically.
async function rescheduleAutoTasks(companyId) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    await rescheduleCompanyTasks(connection, companyId);
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

router.get('/planning-dependencies', async (req, res) => {
  const user = req.user;
  if (!user || !user.company_id) return res.status(401).json({ success: false, message: 'User not in a company.' });
  try {
    const [rows] = await pool.query(
      `SELECT d.id, d.predecessor_task_id, d.successor_task_id,
              d.dependency_type, d.lag_days,
              a.title AS predecessor_title,
              DATE_FORMAT(a.start, '%Y-%m-%d') AS predecessor_start,
              DATE_FORMAT(a.end, '%Y-%m-%d') AS predecessor_end,
              b.title AS successor_title,
              DATE_FORMAT(b.start, '%Y-%m-%d') AS successor_start,
              DATE_FORMAT(b.end, '%Y-%m-%d') AS successor_end
       FROM planning_task_dependencies d
       INNER JOIN planning_tasks a ON a.id = d.predecessor_task_id AND a.company_id = d.company_id
       INNER JOIN planning_tasks b ON b.id = d.successor_task_id AND b.company_id = d.company_id
       WHERE d.company_id = ? ORDER BY d.id`,
      [user.company_id]
    );
    return res.json({ success: true, dependencies: rows });
  } catch (err) {
    console.error('GET planning dependencies:', err);
    return res.status(500).json({ success: false, message: 'Unable to load task dependencies. Apply the planning dependency SQL migration first.' });
  }
});

router.post('/planning-dependencies', async (req, res) => {
  const user = requirePlanningAdmin(req, res);
  if (!user) return;
  const predecessorId = Number(req.body.predecessor_task_id);
  const successorId = Number(req.body.successor_task_id);
  const type = String(req.body.dependency_type || 'FS').toUpperCase();
  const lag = Number(req.body.lag_days || 0);
  if (!Number.isSafeInteger(predecessorId) || !Number.isSafeInteger(successorId) ||
      predecessorId <= 0 || successorId <= 0 || predecessorId === successorId) {
    return res.status(400).json({ success: false, message: 'Choose two different valid tasks.' });
  }
  if (!['FS', 'SS', 'FF', 'SF'].includes(type)) return res.status(400).json({ success: false, message: 'Invalid dependency type.' });
  if (!Number.isInteger(lag) || lag < -3650 || lag > 3650) return res.status(400).json({ success: false, message: 'Lag/Lead must be between -3650 and 3650 days.' });

  try {
    const [taskRows] = await pool.query(
      'SELECT id FROM planning_tasks WHERE company_id = ? AND id IN (?, ?)',
      [user.company_id, predecessorId, successorId]
    );
    if (taskRows.length !== 2) return res.status(404).json({ success: false, message: 'Both tasks must belong to your company.' });

    const [existing] = await pool.query(
      `SELECT id FROM planning_task_dependencies
       WHERE company_id = ? AND predecessor_task_id = ? AND successor_task_id = ?`,
      [user.company_id, predecessorId, successorId]
    );
    if (existing.length) return res.status(409).json({ success: false, message: 'This dependency already exists.' });

    const [allLinks] = await pool.query(
      'SELECT predecessor_task_id, successor_task_id FROM planning_task_dependencies WHERE company_id = ?',
      [user.company_id]
    );
    // Adding A -> B is invalid if B already reaches A.
    const graph = new Map();
    allLinks.forEach(link => {
      const a = String(link.predecessor_task_id), b = String(link.successor_task_id);
      if (!graph.has(a)) graph.set(a, []);
      graph.get(a).push(b);
    });
    const target = String(predecessorId), start = String(successorId);
    const stack = [start], visited = new Set();
    while (stack.length) {
      const node = stack.pop();
      if (node === target) return res.status(409).json({ success: false, code: 'CIRCULAR_DEPENDENCY', message: 'This link would create a circular dependency.' });
      if (visited.has(node)) continue;
      visited.add(node);
      (graph.get(node) || []).forEach(next => stack.push(next));
    }

    await pool.query(
      `INSERT INTO planning_task_dependencies
       (company_id, predecessor_task_id, successor_task_id, dependency_type, lag_days, created_by)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [user.company_id, predecessorId, successorId, type, lag, user.id]
    );
    await rescheduleAutoTasks(user.company_id);
    return res.status(201).json({ success: true, message: 'Dependency created.' });
  } catch (err) {
    console.error('POST planning dependencies:', err);
    return res.status(500).json({ success: false, message: 'Unable to create dependency. Check that the SQL migration has been applied.' });
  }
});

router.put('/planning-dependencies/:id', async (req, res) => {
  const user = requirePlanningAdmin(req, res);
  if (!user) return;
  const id = Number(req.params.id);
  const predecessorId = Number(req.body.predecessor_task_id);
  const type = String(req.body.dependency_type || 'FS').toUpperCase();
  const lag = Number(req.body.lag_days ?? 0);

  if (!Number.isSafeInteger(id) || id <= 0) {
    return res.status(400).json({ success: false, message: 'Invalid dependency ID.' });
  }
  if (!Number.isSafeInteger(predecessorId) || predecessorId <= 0) {
    return res.status(400).json({ success: false, message: 'Choose a valid predecessor task.' });
  }
  if (!['FS', 'SS', 'FF', 'SF'].includes(type)) {
    return res.status(400).json({ success: false, message: 'Invalid dependency type.' });
  }
  if (!Number.isInteger(lag) || lag < -3650 || lag > 3650) {
    return res.status(400).json({ success: false, message: 'Lag/Lead must be between -3650 and 3650 days.' });
  }

  try {
    const [linkRows] = await pool.query(
      `SELECT id, predecessor_task_id, successor_task_id
       FROM planning_task_dependencies WHERE id = ? AND company_id = ?`,
      [id, user.company_id]
    );
    if (!linkRows.length) return res.status(404).json({ success: false, message: 'Dependency not found.' });
    const link = linkRows[0];
    const successorId = Number(link.successor_task_id);
    if (predecessorId === successorId) {
      return res.status(400).json({ success: false, message: 'A task cannot be its own predecessor.' });
    }

    const [taskRows] = await pool.query(
      'SELECT id FROM planning_tasks WHERE company_id = ? AND id IN (?, ?)',
      [user.company_id, predecessorId, successorId]
    );
    if (taskRows.length !== 2) {
      return res.status(404).json({ success: false, message: 'Both tasks must belong to your company.' });
    }

    const [duplicateRows] = await pool.query(
      `SELECT id FROM planning_task_dependencies
       WHERE company_id = ? AND predecessor_task_id = ? AND successor_task_id = ? AND id <> ?`,
      [user.company_id, predecessorId, successorId, id]
    );
    if (duplicateRows.length) {
      return res.status(409).json({ success: false, message: 'This predecessor is already linked to the task.' });
    }

    const [allLinks] = await pool.query(
      `SELECT predecessor_task_id, successor_task_id
       FROM planning_task_dependencies WHERE company_id = ? AND id <> ?`,
      [user.company_id, id]
    );
    // Rebuild the graph without the current link, then reject any edit that closes a cycle.
    const graph = new Map();
    allLinks.forEach(item => {
      const from = String(item.predecessor_task_id);
      const to = String(item.successor_task_id);
      if (!graph.has(from)) graph.set(from, []);
      graph.get(from).push(to);
    });
    const target = String(predecessorId);
    const stack = [String(successorId)];
    const visited = new Set();
    while (stack.length) {
      const node = stack.pop();
      if (node === target) {
        return res.status(409).json({
          success: false,
          code: 'CIRCULAR_DEPENDENCY',
          message: 'This change would create a circular dependency.'
        });
      }
      if (visited.has(node)) continue;
      visited.add(node);
      (graph.get(node) || []).forEach(next => stack.push(next));
    }

    await pool.query(
      `UPDATE planning_task_dependencies
       SET predecessor_task_id = ?, dependency_type = ?, lag_days = ?
       WHERE id = ? AND company_id = ?`,
      [predecessorId, type, lag, id, user.company_id]
    );
    await rescheduleAutoTasks(user.company_id);
    return res.json({ success: true, message: 'Dependency updated.' });
  } catch (err) {
    console.error('PUT planning dependency:', err);
    return res.status(500).json({ success: false, message: 'Unable to update dependency.' });
  }
});

router.delete('/planning-dependencies/:id', async (req, res) => {
  const user = requirePlanningAdmin(req, res);
  if (!user) return;
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) return res.status(400).json({ success: false, message: 'Invalid dependency ID.' });
  try {
    const [result] = await pool.query(
      'DELETE FROM planning_task_dependencies WHERE id = ? AND company_id = ?',
      [id, user.company_id]
    );
    if (!result.affectedRows) return res.status(404).json({ success: false, message: 'Dependency not found.' });
    return res.json({ success: true });
  } catch (err) {
    console.error('DELETE planning dependency:', err);
    return res.status(500).json({ success: false, message: 'Unable to delete dependency.' });
  }
});



// ---------- Customisable Planning Columns ----------
router.get('/planning-columns', async (req, res) => {
  const user = req.user;
  if (!user || !user.company_id) return res.status(401).json({ success:false, message:'User not in a company.' });
  try {
    const [columns] = await pool.query(
      `SELECT id, name, project_id, field_type, options_json, sort_order
       FROM planning_custom_columns WHERE company_id = ?
       ORDER BY CASE WHEN project_id IS NULL THEN 0 ELSE 1 END, COALESCE(project_id,0), sort_order, id`,
      [user.company_id]
    );
    return res.json({ success:true, columns });
  } catch (err) {
    console.error('GET planning columns:', err);
    return res.status(500).json({ success:false, message:'Unable to load custom columns. Apply the custom columns SQL migration first.' });
  }
});

router.post('/planning-columns', async (req, res) => {
  const user = requirePlanningAdmin(req, res);
  if (!user) return;
  const name = String(req.body.name || '').trim();
  const scope = req.body.scope === 'project' ? 'project' : 'global';
  const projectId = scope === 'project' ? Number(req.body.project_id) : null;
  const fieldType = ['text','number','date','dropdown'].includes(req.body.field_type) ? req.body.field_type : 'text';
  const options = Array.isArray(req.body.options) ? req.body.options.map(x=>String(x).trim()).filter(Boolean).slice(0,100) : [];
  if (!name || name.length > 80) return res.status(400).json({ success:false, message:'Column name is required (maximum 80 characters).' });
  if (scope === 'project' && (!Number.isSafeInteger(projectId) || projectId <= 0)) return res.status(400).json({ success:false, message:'Please select a valid project.' });
  if (fieldType === 'dropdown' && !options.length) return res.status(400).json({ success:false, message:'Dropdown columns need at least one option.' });
  try {
    if (projectId !== null) {
      const [projects] = await pool.query('SELECT id FROM planning_projects WHERE id = ? AND company_id = ?', [projectId, user.company_id]);
      if (!projects.length) return res.status(404).json({ success:false, message:'Project not found in this company.' });
    }
    const [orderRows] = await pool.query(
      'SELECT COALESCE(MAX(sort_order),0)+1 AS next_order FROM planning_custom_columns WHERE company_id = ? AND project_id <=> ?',
      [user.company_id, projectId]
    );
    const [result] = await pool.query(
      `INSERT INTO planning_custom_columns (company_id, project_id, name, field_type, options_json, sort_order, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [user.company_id, projectId, name, fieldType, JSON.stringify(options), Number(orderRows[0]?.next_order || 1), user.id || null]
    );
    return res.status(201).json({ success:true, id:result.insertId });
  } catch (err) {
    console.error('POST planning columns:', err);
    return res.status(500).json({ success:false, message:'Unable to create custom column.' });
  }
});

router.delete('/planning-columns/:id', async (req, res) => {
  const user = requirePlanningAdmin(req, res);
  if (!user) return;
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) return res.status(400).json({ success:false, message:'Invalid column ID.' });
  try {
    const [result] = await pool.query('DELETE FROM planning_custom_columns WHERE id = ? AND company_id = ?', [id, user.company_id]);
    if (!result.affectedRows) return res.status(404).json({ success:false, message:'Column not found.' });
    return res.json({ success:true });
  } catch (err) {
    console.error('DELETE planning column:', err);
    return res.status(500).json({ success:false, message:'Unable to delete custom column.' });
  }
});

router.get('/planning-task-values', async (req, res) => {
  const user = req.user;
  if (!user || !user.company_id) return res.status(401).json({ success:false, message:'User not in a company.' });
  try {
    const [rows] = await pool.query(
      `SELECT v.task_id, v.column_id, v.value
       FROM planning_task_custom_values v
       INNER JOIN planning_tasks t ON t.id = v.task_id AND t.company_id = ?
       INNER JOIN planning_custom_columns c ON c.id = v.column_id AND c.company_id = ?`,
      [user.company_id, user.company_id]
    );
    const values = {};
    rows.forEach(row => { values[String(row.task_id)] ||= {}; values[String(row.task_id)][String(row.column_id)] = row.value; });
    return res.json({ success:true, values });
  } catch (err) {
    console.error('GET planning task values:', err);
    return res.status(500).json({ success:false, message:'Unable to load custom values. Apply the custom columns SQL migration first.' });
  }
});

router.put('/planning-task-values/:taskId', async (req, res) => {
  const user = requirePlanningAdmin(req, res);
  if (!user) return;
  const taskId = Number(req.params.taskId);
  const columnId = Number(req.body.column_id);
  const value = req.body.value == null ? '' : String(req.body.value);
  if (!Number.isSafeInteger(taskId) || taskId <= 0 || !Number.isSafeInteger(columnId) || columnId <= 0 || value.length > 500) {
    return res.status(400).json({ success:false, message:'Invalid custom field value.' });
  }
  try {
    const [[task]] = await pool.query('SELECT id, project_id FROM planning_tasks WHERE id = ? AND company_id = ?', [taskId, user.company_id]);
    if (!task) return res.status(404).json({ success:false, message:'Task not found.' });
    const [[column]] = await pool.query('SELECT id, project_id, field_type, options_json FROM planning_custom_columns WHERE id = ? AND company_id = ?', [columnId, user.company_id]);
    if (!column) return res.status(404).json({ success:false, message:'Column not found.' });
    if (column.project_id != null && String(column.project_id) !== String(task.project_id)) return res.status(400).json({ success:false, message:'This column belongs to a different project.' });
    if (column.field_type === 'number' && value !== '' && !Number.isFinite(Number(value))) return res.status(400).json({ success:false, message:'Enter a valid number.' });
    if (column.field_type === 'date' && value !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(value)) return res.status(400).json({ success:false, message:'Enter a valid date.' });
    if (column.field_type === 'dropdown' && value !== '') {
      let options = []; try { options = JSON.parse(column.options_json || '[]'); } catch (_) {}
      if (!options.includes(value)) return res.status(400).json({ success:false, message:'Choose a valid dropdown option.' });
    }
    if (value === '') {
      await pool.query('DELETE FROM planning_task_custom_values WHERE task_id = ? AND column_id = ?', [taskId, columnId]);
    } else {
      await pool.query(
        `INSERT INTO planning_task_custom_values (task_id, column_id, value, updated_by)
         VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value), updated_by = VALUES(updated_by)`,
        [taskId, columnId, value, user.id || null]
      );
    }
    return res.json({ success:true });
  } catch (err) {
    console.error('PUT planning task value:', err);
    return res.status(500).json({ success:false, message:'Unable to save custom field value.' });
  }
});

return router;
}
module.exports = createPlanningRouter();
module.exports.createPlanningRouter=createPlanningRouter;
