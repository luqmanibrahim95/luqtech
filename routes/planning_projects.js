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
    res.status(403).json({ success: false, message: 'Manage permission required for projects.' });
    return null;
  }
  return user;
}

// GET /api/planning-projects — list projects for the signed-in user's company
router.get('/', async (req, res) => {
  const user = req.user;
  if (!user || !user.company_id) {
    return res.status(401).json({ success: false, message: 'User not in a company.' });
  }

  try {
    const [rows] = await pool.query(
      `SELECT p.id, p.project_name, p.calendar_id, c.calendar_name, p.created_at,
              (SELECT COUNT(*) FROM planning_tasks t WHERE t.project_id = p.id AND t.company_id = p.company_id) AS task_count
       FROM planning_projects p
       LEFT JOIN planning_calendars c ON c.id = p.calendar_id AND c.company_id = p.company_id
       WHERE p.company_id = ?
       ORDER BY p.created_at DESC, p.id DESC`,
      [user.company_id]
    );
    return res.json({ success: true, projects: rows });
  } catch (err) {
    console.error('GET /api/planning-projects error:', err);
    return res.status(500).json({ success: false, message: 'Unable to load projects.' });
  }
});

// POST /api/planning-projects — create a project (company admin only)
router.post('/', async (req, res) => {
  const user = requireCompanyAdmin(req, res);
  if (!user) return;
  const projectName = String(req.body.project_name || '').trim();
  const calendarId = req.body.calendar_id == null || req.body.calendar_id === '' ? null : Number(req.body.calendar_id);
  if (calendarId !== null && (!Number.isSafeInteger(calendarId) || calendarId <= 0)) return res.status(400).json({ success: false, message: 'Invalid calendar.' });
  if (!projectName) return res.status(400).json({ success: false, message: 'Project name is required.' });
  if (projectName.length > 180) return res.status(400).json({ success: false, message: 'Project name must be 180 characters or fewer.' });

  try {
    if (calendarId !== null) {
      const [calendarRows] = await pool.query('SELECT id FROM planning_calendars WHERE id = ? AND company_id = ?', [calendarId, user.company_id]);
      if (!calendarRows.length) return res.status(400).json({ success: false, message: 'Selected calendar does not belong to your company.' });
    }
    const [result] = await pool.query(
      'INSERT INTO planning_projects (project_name, calendar_id, company_id, created_by) VALUES (?, ?, ?, ?)',
      [projectName, calendarId, user.company_id, user.id]
    );
    return res.status(201).json({ success: true, project: { id: result.insertId, project_name: projectName, calendar_id: calendarId, task_count: 0 } });
  } catch (err) {
    console.error('POST /api/planning-projects error:', err);
    return res.status(500).json({ success: false, message: 'Unable to create project.' });
  }
});

// PATCH /api/planning-projects/:id — rename a project (company admin only)
router.patch('/:id', async (req, res) => {
  const user = requireCompanyAdmin(req, res);
  if (!user) return;
  const projectId = Number(req.params.id);
  const projectName = String(req.body.project_name || '').trim();
  const hasCalendarUpdate = Object.prototype.hasOwnProperty.call(req.body, 'calendar_id');
  const calendarId = !hasCalendarUpdate || req.body.calendar_id == null || req.body.calendar_id === ''
    ? (hasCalendarUpdate ? null : undefined) : Number(req.body.calendar_id);
  if (!Number.isSafeInteger(projectId) || projectId <= 0) return res.status(400).json({ success: false, message: 'Invalid project ID.' });
  if (!projectName) return res.status(400).json({ success: false, message: 'Project name is required.' });
  if (projectName.length > 180) return res.status(400).json({ success: false, message: 'Project name must be 180 characters or fewer.' });
  if (calendarId !== undefined && calendarId !== null && (!Number.isSafeInteger(calendarId) || calendarId <= 0)) {
    return res.status(400).json({ success: false, message: 'Invalid calendar.' });
  }

  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [projects] = await connection.query(
      'SELECT id, calendar_id FROM planning_projects WHERE id = ? AND company_id = ? FOR UPDATE',
      [projectId, user.company_id]
    );
    if (!projects.length) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: 'Project not found.' });
    }
    if (calendarId !== undefined && calendarId !== null) {
      const [calendarRows] = await connection.query(
        'SELECT id FROM planning_calendars WHERE id = ? AND company_id = ?',
        [calendarId, user.company_id]
      );
      if (!calendarRows.length) {
        await connection.rollback();
        return res.status(400).json({ success: false, message: 'Selected calendar does not belong to your company.' });
      }
    }
    let durationSnapshot = new Map();
    if (calendarId !== undefined && String(projects[0].calendar_id || '') !== String(calendarId || '')) {
      durationSnapshot = await getDurationSnapshot(connection, user.company_id, [projectId]);
    }
    if (calendarId === undefined) {
      await connection.query(
        'UPDATE planning_projects SET project_name = ? WHERE id = ? AND company_id = ?',
        [projectName, projectId, user.company_id]
      );
    } else {
      await connection.query(
        'UPDATE planning_projects SET project_name = ?, calendar_id = ? WHERE id = ? AND company_id = ?',
        [projectName, calendarId, projectId, user.company_id]
      );
      if (durationSnapshot.size) await rescheduleCompanyTasks(connection, user.company_id, durationSnapshot);
    }
    await connection.commit();
    return res.json({ success: true, project: { id: projectId, project_name: projectName, calendar_id: calendarId === undefined ? projects[0].calendar_id : calendarId } });
  } catch (err) {
    if (connection) await connection.rollback();
    console.error('PATCH /api/planning-projects error:', err);
    return res.status(500).json({ success: false, message: 'Unable to update project and recalculate its schedule.', detail: err.message });
  } finally {
    if (connection) connection.release();
  }
});

// DELETE /api/planning-projects/:id — protect projects that still contain tasks
router.delete('/:id', async (req, res) => {
  const user = requireCompanyAdmin(req, res);
  if (!user) return;
  const projectId = Number(req.params.id);
  if (!Number.isSafeInteger(projectId) || projectId <= 0) return res.status(400).json({ success: false, message: 'Invalid project ID.' });

  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();

    const [projects] = await connection.query(
      'SELECT id FROM planning_projects WHERE id = ? AND company_id = ? FOR UPDATE',
      [projectId, user.company_id]
    );
    if (!projects.length) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: 'Project not found.' });
    }

    const [tasks] = await connection.query(
      'SELECT COUNT(*) AS task_count FROM planning_tasks WHERE project_id = ? AND company_id = ?',
      [projectId, user.company_id]
    );
    const taskCount = Number(tasks[0].task_count || 0);
    if (taskCount > 0) {
      await connection.rollback();
      return res.status(409).json({
        success: false,
        code: 'PROJECT_HAS_TASKS',
        task_count: taskCount,
        message: `This project still has ${taskCount} task(s). Move or remove those tasks before deleting the project.`
      });
    }

    await connection.query(
      'DELETE FROM planning_projects WHERE id = ? AND company_id = ?',
      [projectId, user.company_id]
    );
    await connection.commit();
    return res.json({ success: true, message: 'Project deleted.' });
  } catch (err) {
    if (connection) await connection.rollback();
    console.error('DELETE /api/planning-projects error:', err);
    return res.status(500).json({ success: false, message: 'Unable to delete project.' });
  } finally {
    if (connection) connection.release();
  }
});

module.exports = router;
