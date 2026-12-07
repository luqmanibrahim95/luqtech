/* LUQTECH Master Planning - Task Progress Monitoring
 * Uses planning APIs plus the planning_tasks.progress migration.
 */
window.loadPlanningCalendar = function () {
  const root = document.querySelector('.center-panel');
  if (!root) return;

  const state = { tasks: [], projects: [], dependencies: [], customColumns: [], customValues: {}, visibleCustomColumns: [], visibleGanttColumns: ['start','finish','period','progress','status'], view: 'gantt', selectedTaskId: null, monthOffset: 0, timelineScrollLeft: null, collapsedWbs: new Set(), selectedWbsIds: new Set(), calendarShowSummary: false };
  const calendarSummaryPreferenceKey = `luqtech_calendar_show_summary_${window.currentUser?.id || window.userId || 'default'}`;
  try { state.calendarShowSummary = localStorage.getItem(calendarSummaryPreferenceKey) === 'true'; } catch (_) {}
  const isAdmin = Boolean(window.isAdmin);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const dateOnly = value => {
    if (!value) return null;
    const raw = String(value).slice(0, 10);
    const [y,m,d] = raw.split('-').map(Number);
    if (!y || !m || !d) return null;
    return new Date(y, m - 1, d);
  };
  const iso = date => `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
  const fmt = value => { const d = dateOnly(value); return d ? d.toLocaleDateString('ms-MY',{day:'2-digit',month:'short',year:'numeric'}) : '—'; };
  const dayDiff = (a,b) => { const x=dateOnly(a), y=dateOnly(b); return x&&y ? Math.max(1,Math.round((y-x)/86400000)+1) : 0; };
  const today = new Date(); today.setHours(0,0,0,0);

  root.innerHTML = `
    <section class="planning-page" id="planningPage">
      <div class="planning-heading">
        <div><div class="planning-eyebrow">LUQTECH WORKSPACE</div><h1>Master Planning</h1><p>Pusat perancangan projek dan aktiviti syarikat</p></div>
        <div class="planning-heading-actions">${isAdmin ? '<button class="planning-btn planning-btn-secondary" id="planningManageProjects" type="button">⚙ Manage Projects</button>' : ''}<button class="planning-btn planning-btn-secondary" id="planningRefresh" type="button">↻ Refresh</button>${isAdmin ? '<button class="planning-btn planning-btn-primary" id="planningAddTask" type="button">＋ New Task</button>' : ''}</div>
      </div>
      <div class="planning-kpis" id="planningKpis"></div>
      <div class="planning-toolbar">
        <div class="planning-view-switch" role="tablist" aria-label="Planning views">
          <button type="button" data-view="gantt" class="is-active">▥ Master Gantt</button>
          <button type="button" data-view="list">☷ Task List</button>
          <button type="button" data-view="calendar">▦ Calendar</button>
        </div>
        <div class="planning-filters"><select id="planningProjectFilter" aria-label="Filter projek"><option value="">All Projects</option></select><input id="planningSearch" type="search" placeholder="Search task..." aria-label="Search task"></div>
        ${isAdmin ? '<button type="button" class="planning-btn planning-btn-secondary" id="planningManageColumns">▤ Manage Columns</button>' : ''}<div class="planning-wbs-toolbar" id="planningWbsToolbar" hidden><span id="planningWbsSelectionCount">0 selected</span><small class="planning-wbs-selection-hint">Ctrl+Click to select multiple</small><button type="button" class="planning-btn planning-btn-secondary" data-wbs-action="indent">⇥ Indent</button><button type="button" class="planning-btn planning-btn-secondary" data-wbs-action="outdent">⇤ Outdent</button><button type="button" class="planning-btn planning-btn-quiet" data-wbs-action="clear">Clear</button></div>
      </div>
      <div class="planning-content" id="planningContent"><div class="planning-loading">Loading master planning...</div></div>
      <div class="planning-legend"><span><i class="planning-dot planning-dot-blue"></i> Scheduled task</span><span><i class="planning-dot planning-dot-green"></i> Completed (visual guide)</span><span><i class="planning-dot planning-dot-gold"></i> Upcoming / attention</span></div>
      <div class="planning-modal" id="planningModal" hidden>
        <div class="planning-modal-backdrop" data-close-modal></div>
        <section class="planning-modal-card" role="dialog" aria-modal="true" aria-labelledby="planningModalTitle">
          <div class="planning-modal-head"><div><span class="planning-eyebrow">TASK MANAGEMENT</span><h2 id="planningModalTitle">New Task</h2></div><button type="button" class="planning-icon-btn" data-close-modal aria-label="Close">×</button></div>
          <form id="planningTaskForm">
            <label class="planning-field planning-field-wide">Project<select id="planningProject" name="project_id"><option value="">General / No Project</option></select></label>
            <label class="planning-field planning-field-wide">Task name<input id="planningTaskName" name="title" required maxlength="200" placeholder="Enter task name"></label>
            <label class="planning-field planning-field-wide">Parent task (optional)<select id="planningParentTask"><option value="">Top-level task</option></select></label>
            <div class="planning-form-grid" id="planningDateFields"><label class="planning-field" id="planningStartField">Start date<input id="planningStart" name="start" type="date" required></label><label class="planning-field" id="planningEndField">Finish date<input id="planningEnd" name="end" type="date" required></label></div>
            <div class="planning-form-grid"><label class="planning-field" id="planningDurationField">Duration (calendar days)<input id="planningDuration" type="number" min="1" readonly></label><label class="planning-field">Task colour<input id="planningColor" type="color" value="#2f4f90"></label></div>
            <label class="planning-field planning-field-wide" id="planningSchedulingModeField">Scheduling mode<select id="planningSchedulingMode"><option value="manual">Manual Scheduled</option><option value="auto">Auto Scheduled</option></select></label>
            <section class="planning-progress-editor" id="planningProgressEditor" hidden>
              <div class="planning-progress-editor-head"><strong>Task Progress</strong><span id="planningProgressStatus" class="planning-progress-status">Not Started</span></div>
              <div class="planning-progress-controls">
                <input id="planningProgressSlider" type="range" min="0" max="100" step="1" value="0" aria-label="Task progress slider">
                <label class="planning-progress-number"><input id="planningProgressNumber" type="number" min="0" max="100" step="1" value="0" inputmode="numeric" aria-label="Task progress percentage"><span>%</span></label>
              </div>
              <div class="planning-progress-track"><span id="planningProgressPreview" style="width:0%"></span></div>
              <small>Set progress from 0% to 100%. Status is updated automatically.</small>
            </section>
            <div class="planning-wbs-summary-notice" id="planningWbsSummaryNotice" hidden><strong>Summary Task</strong><span>Dates and duration are calculated automatically from its subtasks. Edit the subtasks to change this schedule.</span></div>
            <section class="planning-dependency-editor" id="planningDependencyEditor" hidden>
              <div class="planning-dependency-heading"><strong>Task Dependencies</strong><span>Predecessors control this task's schedule</span></div>
              <div class="planning-form-grid">
                <label class="planning-field">Predecessor task<select id="planningPredecessor"><option value="">Choose predecessor...</option></select></label>
                <label class="planning-field">Relationship<select id="planningDependencyType"><option value="FS">FS — Finish to Start</option><option value="SS">SS — Start to Start</option><option value="FF">FF — Finish to Finish</option><option value="SF">SF — Start to Finish</option></select></label>
              </div>
              <div class="planning-form-grid">
                <label class="planning-field">Lag / Lead (days)<input id="planningDependencyLag" type="number" step="1" value="0" min="-3650" max="3650"></label>
                <div class="planning-field"><span>&nbsp;</span><button type="button" class="planning-btn planning-btn-secondary" id="planningAddDependency">＋ Add predecessor</button></div>
              </div>
              <div id="planningDependencyList" class="planning-dependency-list"></div>
              <p class="planning-dependency-note">Auto Scheduled tasks move when their predecessors require it. Manual Scheduled tasks keep their dates and may show a scheduling conflict.</p>
            </section>
            <div class="planning-form-actions"><button type="button" class="planning-btn planning-btn-danger" id="planningDeleteTask" hidden>🗑 Delete Task</button><span class="planning-form-actions-spacer"></span><button type="button" class="planning-btn planning-btn-secondary" data-close-modal>Cancel</button><button type="submit" class="planning-btn planning-btn-primary">Save Task</button></div>
            <p class="planning-form-message" id="planningFormMessage" role="status"></p>
          </form>
        </section>
      </div>
      <div class="planning-modal" id="planningProjectsModal" hidden>
        <div class="planning-modal-backdrop" data-close-projects></div>
        <section class="planning-modal-card planning-projects-modal-card" role="dialog" aria-modal="true" aria-labelledby="planningProjectsTitle">
          <div class="planning-modal-head"><div><span class="planning-eyebrow">PROJECT ADMINISTRATION</span><h2 id="planningProjectsTitle">Manage Projects</h2></div><button type="button" class="planning-icon-btn" data-close-projects aria-label="Close">×</button></div>
          <form id="planningProjectForm" class="planning-project-form">
            <label class="planning-field planning-field-wide">Project name<input id="planningProjectName" name="project_name" required maxlength="180" placeholder="Enter project name"></label>
            <div class="planning-project-form-actions"><button type="button" class="planning-btn planning-btn-secondary" id="planningCancelProjectEdit" hidden>Cancel edit</button><button type="submit" class="planning-btn planning-btn-primary" id="planningSaveProject">＋ Add Project</button></div>
            <p class="planning-form-message" id="planningProjectMessage" role="status"></p>
          </form>
          <div class="planning-project-list-head"><h3>Existing projects</h3><span id="planningProjectCount"></span></div>
          <div id="planningProjectList" class="planning-project-list"></div>
          <p class="planning-project-note">Projects with existing tasks cannot be deleted. Move or remove their tasks first.</p>
        </section>
      </div>
      <div class="planning-modal" id="planningColumnsModal" hidden>
        <div class="planning-modal-backdrop" data-close-columns></div>
        <section class="planning-modal-card planning-projects-modal-card" role="dialog" aria-modal="true" aria-labelledby="planningColumnsTitle">
          <div class="planning-modal-head"><div><span class="planning-eyebrow">MASTER PLANNING</span><h2 id="planningColumnsTitle">Manage Columns</h2></div><button type="button" class="planning-icon-btn" data-close-columns aria-label="Close">×</button></div>
          <form id="planningColumnForm" class="planning-project-form">
            <label class="planning-field planning-field-wide">Column name<input id="planningColumnName" maxlength="80" required placeholder="e.g. PIC, Supplier, Inspection Result"></label>
            <div class="planning-form-grid">
              <label class="planning-field">Applies to<select id="planningColumnScope"><option value="global">All Projects (Global)</option><option value="project">Selected Project</option></select></label>
              <label class="planning-field">Data type<select id="planningColumnType"><option value="text">Text</option><option value="number">Number</option><option value="date">Date</option><option value="dropdown">Dropdown</option></select></label>
            </div>
            <label class="planning-field planning-field-wide" id="planningColumnOptionsField" hidden>Dropdown options (one per line)<textarea id="planningColumnOptions" rows="3" placeholder="Pending&#10;In Progress&#10;Completed"></textarea></label>
            <label class="planning-field planning-field-wide" id="planningColumnProjectField" hidden>Project<select id="planningColumnProject"></select></label>
            <div class="planning-project-form-actions"><button type="submit" class="planning-btn planning-btn-primary">＋ Add Column</button></div>
            <p class="planning-form-message" id="planningColumnMessage" role="status"></p>
          </form>
          <div class="planning-project-list-head"><h3>Available columns</h3><span>Show / hide and move columns up or down</span></div>
          <div id="planningColumnList" class="planning-project-list"></div>
          <p class="planning-project-note">Hide keeps saved values. Delete removes the column and its saved values permanently.</p>
        </section>
      </div>
      <div class="planning-wbs-context-menu" id="planningWbsContextMenu" hidden role="menu">
        <button type="button" role="menuitem" data-wbs-action="indent">⇥ <span>Indent Task</span></button>
        <button type="button" role="menuitem" data-wbs-action="outdent">⇤ <span>Outdent Task</span></button>
        <div class="planning-wbs-context-divider"></div>
        <button type="button" role="menuitem" data-wbs-action="clear">× <span>Clear Selection</span></button>
      </div>
    </section>`;

  const $ = selector => root.querySelector(selector);
  const content = $('#planningContent');
  const modal = $('#planningModal');
  const projectsModal = $('#planningProjectsModal');
  const columnsModal = $('#planningColumnsModal');
  let editingProjectId = null;
  const projectName = id => state.projects.find(p => String(p.id) === String(id))?.project_name || 'General / No Project';
  const filteredTasks = () => {
    const project = $('#planningProjectFilter').value;
    const query = $('#planningSearch').value.trim().toLowerCase();
    return state.tasks.filter(t => (!project || String(t.project_id || '') === project) && (!query || `${t.title} ${t.project_name || ''}`.toLowerCase().includes(query)));
  };

  // Build a safe, stable parent/child order. Orphaned or cyclic references are
  // shown as top-level tasks rather than disappearing from the planning view.
  function buildWbsRows(tasks, ignoreCollapsed = false) {
    const byId = new Map(tasks.map(t => [String(t.id), t]));
    const children = new Map();
    const roots = [];
    tasks.forEach(task => {
      const parentId = task.parent_task_id == null ? '' : String(task.parent_task_id);
      if (parentId && byId.has(parentId) && parentId !== String(task.id)) {
        if (!children.has(parentId)) children.set(parentId, []);
        children.get(parentId).push(task);
      } else roots.push(task);
    });
    const sortRows = rows => rows.sort((a,b) =>
      Number(a.sort_order || 0) - Number(b.sort_order || 0) || Number(a.id) - Number(b.id));
    sortRows(roots);
    children.forEach(sortRows);
    const output = [];
    const visited = new Set();
    const structurallyReachable = new Set();

    // Mark every task reachable from a real root, including descendants hidden
    // by collapse. This prevents the fallback pass from re-adding collapsed rows.
    const markReachable = task => {
      const id = String(task.id);
      if (structurallyReachable.has(id)) return;
      structurallyReachable.add(id);
      (children.get(id) || []).forEach(markReachable);
    };
    roots.forEach(markReachable);

    const walk = (task, depth, ancestors) => {
      const id = String(task.id);
      if (visited.has(id) || ancestors.has(id)) return;
      visited.add(id);
      const kids = children.get(id) || [];
      output.push({ task, depth, hasChildren: kids.length > 0 });
      if (ignoreCollapsed || !state.collapsedWbs.has(id)) {
        const nextAncestors = new Set(ancestors); nextAncestors.add(id);
        kids.forEach(child => walk(child, depth + 1, nextAncestors));
      }
    };
    roots.forEach(task => walk(task, 0, new Set()));

    // Only recover disconnected cyclic components. Normal descendants hidden
    // by collapse are structurally reachable and must stay hidden.
    tasks.forEach(task => {
      if (!structurallyReachable.has(String(task.id)) && !visited.has(String(task.id))) {
        walk(task, 0, new Set());
      }
    });
    return output;
  }

  function wbsSummaryDates(task, allTasks = state.tasks, seen = new Set()) {
    const id = String(task.id);
    if (seen.has(id)) return { start: task.start, end: task.end };
    const nextSeen = new Set(seen); nextSeen.add(id);
    const children = allTasks.filter(t => String(t.parent_task_id || '') === id);
    if (!children.length) return { start: task.start, end: task.end };
    const ranges = children.map(child => wbsSummaryDates(child, allTasks, nextSeen))
      .filter(r => r.start && r.end);
    if (!ranges.length) return { start: task.start, end: task.end };
    return {
      start: ranges.map(r => String(r.start).slice(0,10)).sort()[0],
      end: ranges.map(r => String(r.end).slice(0,10)).sort().slice(-1)[0]
    };
  }

  function taskProgress(task, allTasks = state.tasks, seen = new Set()) {
    const id = String(task.id);
    if (seen.has(id)) return 0;
    const nextSeen = new Set(seen); nextSeen.add(id);
    const children = allTasks.filter(t => String(t.parent_task_id || '') === id);
    if (!children.length) return Math.max(0, Math.min(100, Number(task.progress || 0)));
    let weightedTotal = 0;
    let totalWeight = 0;
    children.forEach(child => {
      const childProgress = taskProgress(child, allTasks, nextSeen);
      const dates = wbsSummaryDates(child, allTasks);
      const weight = Math.max(1, dayDiff(dates.start, dates.end));
      weightedTotal += childProgress * weight;
      totalWeight += weight;
    });
    return totalWeight ? Math.round(weightedTotal / totalWeight) : 0;
  }
  function taskStatus(progress) {
    const value = Number(progress || 0);
    return value >= 100 ? 'Completed' : value > 0 ? 'In Progress' : 'Not Started';
  }

  function updateWbsSelectionUI() {
    const toolbar = $('#planningWbsToolbar');
    const count = state.selectedWbsIds.size;
    if (toolbar) toolbar.hidden = !isAdmin || count === 0;
    const countLabel = $('#planningWbsSelectionCount');
    if (countLabel) countLabel.textContent = `${count} selected`;
    content.querySelectorAll('[data-task-id].is-wbs-selected').forEach(el => el.classList.remove('is-wbs-selected'));
    state.selectedWbsIds.forEach(id => {
      content.querySelectorAll(`[data-task-id="${CSS.escape(id)}"]`).forEach(el => el.classList.add('is-wbs-selected'));
    });
  }

  function toggleWbsSelection(id) {
    if (!isAdmin) return;
    const key = String(id);
    if (state.selectedWbsIds.has(key)) state.selectedWbsIds.delete(key);
    else state.selectedWbsIds.add(key);
    updateWbsSelectionUI();
  }

  function closeWbsContextMenu() {
    const menu = $('#planningWbsContextMenu');
    if (menu) menu.hidden = true;
  }

  function openWbsContextMenu(event, taskId) {
    if (!isAdmin) return;
    event.preventDefault();
    const id = String(taskId);
    if (!state.selectedWbsIds.has(id)) {
      state.selectedWbsIds.clear();
      state.selectedWbsIds.add(id);
    }
    updateWbsSelectionUI();
    const menu = $('#planningWbsContextMenu');
    if (!menu) return;
    menu.hidden = false;
    const width = 190, height = 124;
    menu.style.left = `${Math.max(8, Math.min(event.clientX, window.innerWidth - width - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(event.clientY, window.innerHeight - height - 8))}px`;
  }

  function wbsIsAncestor(ancestorId, descendantId, parentMap) {
    let cursor = parentMap.get(String(descendantId)) || null;
    const seen = new Set();
    while (cursor != null && !seen.has(String(cursor))) {
      if (String(cursor) === String(ancestorId)) return true;
      seen.add(String(cursor));
      cursor = parentMap.get(String(cursor)) || null;
    }
    return false;
  }

  async function changeWbsIndent(direction) {
    if (!isAdmin || !state.selectedWbsIds.size) return;
    closeWbsContextMenu();
    const selected = new Set([...state.selectedWbsIds].map(String));
    const selectedTasks = state.tasks.filter(t => selected.has(String(t.id)));
    if (selectedTasks.length !== selected.size) {
      alert('Some selected tasks are no longer available. Refresh and select them again.');
      return;
    }
    const projectKey = selectedTasks[0].project_id == null ? '' : String(selectedTasks[0].project_id);
    if (selectedTasks.some(t => (t.project_id == null ? '' : String(t.project_id)) !== projectKey)) {
      alert('Please select tasks from the same project before changing WBS levels.');
      return;
    }

    const projectTasks = state.tasks.filter(t => (t.project_id == null ? '' : String(t.project_id)) === projectKey);
    const currentRows = buildWbsRows(projectTasks, true);
    const parentMap = new Map(projectTasks.map(t => [String(t.id), t.parent_task_id == null ? null : String(t.parent_task_id)]));
    const selectedInOrder = currentRows.map(row => String(row.task.id)).filter(id => selected.has(id));

    for (let i = 0; i < selectedInOrder.length; i++) {
      for (let j = i + 1; j < selectedInOrder.length; j++) {
        if (wbsIsAncestor(selectedInOrder[i], selectedInOrder[j], parentMap) ||
            wbsIsAncestor(selectedInOrder[j], selectedInOrder[i], parentMap)) {
          alert('A parent task and its own subtask cannot be selected together. Please select one hierarchy level at a time.');
          return;
        }
      }
    }

    const nextParent = new Map(parentMap);
    let expandParentId = null;
    if (direction === 'indent') {
      const firstIndex = currentRows.findIndex(row => selected.has(String(row.task.id)));
      let previousId = null;
      for (let i = firstIndex - 1; i >= 0; i--) {
        const candidateId = String(currentRows[i].task.id);
        if (!selected.has(candidateId)) { previousId = candidateId; break; }
      }
      if (!previousId) {
        alert('Indent needs a task above the selected task.');
        return;
      }

      // Microsoft Project-style outline behaviour:
      // - First indent a top-level task after an existing subtask into that
      //   subtask's summary (rather than making it a child of the last subtask).
      // - If it already shares that summary with the preceding task, another
      //   indent nests it one level deeper under the preceding task.
      const previousParentId = parentMap.get(previousId) ?? null;
      const selectedParentId = parentMap.get(selectedInOrder[0]) ?? null;
      const target = previousParentId != null &&
        String(selectedParentId ?? '') !== String(previousParentId)
          ? String(previousParentId)
          : previousId;
      if (selectedInOrder.some(id => id === target || wbsIsAncestor(id, target, parentMap))) {
        alert('This indent would create a circular WBS hierarchy.');
        return;
      }
      selected.forEach(id => nextParent.set(id, target));
      expandParentId = target;
    } else if (direction === 'outdent') {
      const rootSelected = selectedInOrder.filter(id => parentMap.get(id) == null);
      if (rootSelected.length) {
        alert('One or more selected tasks are already at the top level.');
        return;
      }
      selectedInOrder.forEach(id => {
        const parentId = parentMap.get(id);
        nextParent.set(id, parentMap.get(String(parentId)) ?? null);
      });
    } else return;

    // Rebuild the outline in memory, then persist the complete project order so
    // collapsed/off-screen tasks and existing sibling order are preserved.
    const tempTasks = projectTasks.map(task => ({
      ...task,
      parent_task_id: nextParent.get(String(task.id)),
      sort_order: currentRows.findIndex(row => String(row.task.id) === String(task.id)) + 1
    }));
    const finalRows = buildWbsRows(tempTasks, true);
    if (finalRows.length !== projectTasks.length) {
      alert('The WBS hierarchy could not be safely rebuilt. No changes were saved.');
      return;
    }
    const outlineTasks = finalRows.map((row, index) => ({
      id: Number(row.task.id),
      parent_task_id: row.task.parent_task_id == null ? null : Number(row.task.parent_task_id),
      sort_order: index + 1
    }));

    try {
      const response = await fetch('/api/planning-tasks/outline', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project_id: projectKey || null, tasks: outlineTasks })
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.message || 'Unable to update WBS outline.');
      state.selectedWbsIds.clear();
      if (expandParentId) state.collapsedWbs.delete(String(expandParentId));
      await loadData();
    } catch (error) {
      alert(error.message);
      await loadData();
    }
  }

  function renderParentTaskOptions(currentTaskId = null, selectedParentId = '') {
    const select = $('#planningParentTask');
    if (!select) return;
    const candidates = state.tasks.filter(t => String(t.id) !== String(currentTaskId || ''));
    select.innerHTML = '<option value="">Top-level task</option>' +
      buildWbsRows(candidates).map(row =>
        `<option value="${esc(row.task.id)}">${'— '.repeat(row.depth)}${esc(row.task.title)}</option>`
      ).join('');
    select.value = selectedParentId == null ? '' : String(selectedParentId);
  }

  function renderKpis() {
    const tasks = state.tasks;
    const completed = tasks.filter(t => taskProgress(t) >= 100).length;
    const overdue = tasks.filter(t => { const end=dateOnly(wbsSummaryDates(t).end); return !state.tasks.some(child => String(child.parent_task_id || '') === String(t.id)) && taskProgress(t) < 100 && end && end < today; }).length;
    $('#planningKpis').innerHTML = [
      ['Total Tasks',tasks.length,'▤'],['Projects',state.projects.length,'▦'],['Completed',completed,'✓'],['Past Finish Date',overdue,'◷']
    ].map(([label,value,icon])=>`<article class="planning-kpi"><span class="planning-kpi-icon">${icon}</span><div><strong>${value}</strong><span>${label}</span></div></article>`).join('');
  }
  function renderProjectOptions() {
    const filter=$('#planningProjectFilter'), form=$('#planningProject');
    const current=filter.value;
    filter.innerHTML='<option value="">All Projects</option>'+state.projects.map(p=>`<option value="${esc(p.id)}">${esc(p.project_name)}</option>`).join('');
    filter.value=current;
    form.innerHTML='<option value="">General / No Project</option>'+state.projects.map(p=>`<option value="${esc(p.id)}">${esc(p.project_name)}</option>`).join('');
    renderProjectManagementList();
  }
  function renderProjectManagementList() {
    const list=$('#planningProjectList');
    if(!list) return;
    $('#planningProjectCount').textContent=`${state.projects.length} project(s)`;
    list.innerHTML=state.projects.length?state.projects.map(p=>{
      const count=Number(p.task_count||0);
      return `<article class="planning-project-item"><div class="planning-project-item-info"><strong>${esc(p.project_name)}</strong><span>${count} task${count===1?'':'s'}</span></div><div class="planning-project-item-actions"><button type="button" class="planning-btn planning-btn-secondary planning-project-edit" data-project-edit="${esc(p.id)}">Edit</button><button type="button" class="planning-btn planning-btn-danger" data-project-delete="${esc(p.id)}" ${count>0?'disabled title="Project contains tasks"':''}>Delete</button></div></article>`;
    }).join(''):'<div class="planning-empty">No projects yet. Add your first project above.</div>';
    list.querySelectorAll('[data-project-edit]').forEach(btn=>btn.addEventListener('click',()=>startProjectEdit(btn.dataset.projectEdit)));
    list.querySelectorAll('[data-project-delete]').forEach(btn=>btn.addEventListener('click',()=>deleteProject(btn.dataset.projectDelete)));
  }
  function openProjectsModal(){if(!isAdmin)return;resetProjectForm();projectsModal.hidden=false;}
  function closeProjectsModal(){projectsModal.hidden=true;resetProjectForm();}
  function resetProjectForm(){editingProjectId=null;$('#planningProjectForm').reset();$('#planningProjectMessage').textContent='';$('#planningSaveProject').textContent='＋ Add Project';$('#planningCancelProjectEdit').hidden=true;}
  function startProjectEdit(id){
    const project=state.projects.find(p=>String(p.id)===String(id));if(!project)return;
    editingProjectId=String(project.id);$('#planningProjectName').value=project.project_name;$('#planningProjectMessage').textContent='Editing project name';$('#planningSaveProject').textContent='Save Changes';$('#planningCancelProjectEdit').hidden=false;$('#planningProjectName').focus();
  }
  async function deleteProject(id){
    const project=state.projects.find(p=>String(p.id)===String(id));if(!project)return;
    if(Number(project.task_count||0)>0){alert('This project still contains tasks. Move or remove the tasks before deleting it.');return;}
    if(!confirm(`Delete project “${project.project_name}”? This action cannot be undone.`))return;
    try{
      const response=await fetch(`/api/planning-projects/${encodeURIComponent(id)}`,{method:'DELETE'});const result=await response.json();
      if(!response.ok||!result.success)throw new Error(result.message||'Unable to delete project.');
      await loadData();
    }catch(error){alert(error.message);}
  }
  function setView(view) {
    state.view=view;
    root.querySelectorAll('[data-view]').forEach(btn=>btn.classList.toggle('is-active',btn.dataset.view===view));
    renderView();
  }
  function renderView() {
    const tasks=filteredTasks();
    if(state.view==='list') renderList(tasks);
    else if(state.view==='calendar') renderCalendar(tasks);
    else renderGantt(tasks);
  }
  const columnPreferenceKey = `luqtech_planning_columns_${window.currentUser?.id || window.userId || 'default'}`;
  const ganttColumnPreferenceKey = `luqtech_gantt_columns_${window.currentUser?.id || window.userId || 'default'}`;
  const ganttBuiltinColumns = [
    { id:'start', label:'Start', width:104 },
    { id:'finish', label:'Finish', width:104 },
    { id:'period', label:'Period', width:76 },
    { id:'progress', label:'Progress', width:82 },
    { id:'status', label:'Status', width:104 }
  ];
  function readGanttColumns() {
    try { const saved = JSON.parse(localStorage.getItem(ganttColumnPreferenceKey) || 'null'); if (Array.isArray(saved)) state.visibleGanttColumns = saved.map(String).filter(id => ganttBuiltinColumns.some(c => c.id === id) || state.customColumns.some(c => String(c.id) === id)); } catch (_) {}
  }
  function saveGanttColumns() { localStorage.setItem(ganttColumnPreferenceKey, JSON.stringify(state.visibleGanttColumns)); }
  function ganttColumns() { return state.visibleGanttColumns.map(id => ganttBuiltinColumns.find(c => c.id === id) || state.customColumns.find(c => String(c.id) === String(id))).filter(Boolean); }
  function ganttCellValue(task, column) {
    if (ganttBuiltinColumns.some(c => c.id === column.id)) {
      const dates = wbsSummaryDates(task);
      if (column.id === 'start') return fmt(dates.start);
      if (column.id === 'finish') return fmt(dates.end);
      if (column.id === 'period') return `${dayDiff(dates.start, dates.end)} days`;
      if (column.id === 'progress') return `${taskProgress(task)}%`;
      if (column.id === 'status') return taskStatus(taskProgress(task));
    }
    return customValueControl(task, column);
  }
  function readColumnVisibility() {
    try { return JSON.parse(localStorage.getItem(columnPreferenceKey) || 'null'); } catch (_) { return null; }
  }
  function saveColumnVisibility() { localStorage.setItem(columnPreferenceKey, JSON.stringify(state.visibleCustomColumns)); }
  function visibleColumns() { return state.visibleCustomColumns.map(id => state.customColumns.find(c => String(c.id) === String(id))).filter(Boolean); }
  function renderColumnManager() {
    const list = $('#planningColumnList');
    if (!list) return;
    list.innerHTML = state.customColumns.length ? state.customColumns.map(c => {
      const scope = c.project_id == null ? 'Global' : (state.projects.find(p => String(p.id) === String(c.project_id))?.project_name || 'Project');
      const checked = state.visibleCustomColumns.includes(String(c.id));
      return `<div class="planning-column-manager-row"><label><input type="checkbox" data-column-visible="${esc(c.id)}" ${checked?'checked':''}> <strong>${esc(c.name)}</strong> <small>${esc(scope)} · ${esc(c.field_type)}</small></label><span class="planning-column-order"><button type="button" data-column-move="up" data-column-id="${esc(c.id)}" aria-label="Move up">↑</button><button type="button" data-column-move="down" data-column-id="${esc(c.id)}" aria-label="Move down">↓</button></span><button type="button" class="planning-btn planning-btn-quiet planning-column-delete" data-column-delete="${esc(c.id)}" title="Delete column">Delete</button></div>`;
    }).join('') : '<div class="planning-empty">No custom columns yet. Add your first column above.</div>';
    list.querySelectorAll('[data-column-visible]').forEach(input => input.addEventListener('change', () => {
      const id = String(input.dataset.columnVisible);
      if (input.checked && !state.visibleCustomColumns.includes(id)) state.visibleCustomColumns.push(id);
      if (!input.checked) state.visibleCustomColumns = state.visibleCustomColumns.filter(x => x !== id);
      saveColumnVisibility(); renderView();
    }));
    list.querySelectorAll('[data-column-move]').forEach(button => button.addEventListener('click', () => {
      const id = String(button.dataset.columnId); const index = state.visibleCustomColumns.indexOf(id);
      const next = button.dataset.columnMove === 'up' ? index - 1 : index + 1;
      if (index < 0 || next < 0 || next >= state.visibleCustomColumns.length) return;
      const order = state.visibleCustomColumns.slice(); [order[index], order[next]] = [order[next], order[index]];
      state.visibleCustomColumns = order; saveColumnVisibility(); renderColumnManager(); renderView();
    }));
    list.querySelectorAll('[data-column-delete]').forEach(button => button.addEventListener('click', async () => {
      const col = state.customColumns.find(c => String(c.id) === String(button.dataset.columnDelete));
      if (!col || !confirm(`Delete column "${col.name}" and all its saved values? This cannot be undone.`)) return;
      try {
        const response = await fetch(`/api/planning-columns/${encodeURIComponent(col.id)}`, { method:'DELETE' });
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error(result.message || 'Unable to delete column.');
        await loadCustomColumns(); renderColumnManager(); renderView();
      } catch (error) { alert(error.message); }
    }));
  }
  async function loadCustomColumns() {
    const response = await fetch('/api/planning-columns');
    const result = await response.json();
    if (!response.ok || !result.success) throw new Error(result.message || 'Unable to load custom columns.');
    state.customColumns = result.columns || [];
    readGanttColumns();
    const saved = readColumnVisibility();
    const validIds = state.customColumns.map(c => String(c.id));
    state.visibleCustomColumns = Array.isArray(saved) ? saved.map(String).filter(id => validIds.includes(id)) : validIds.slice();
    if (!Array.isArray(saved)) saveColumnVisibility();
    const projectSelect = $('#planningColumnProject');
    if (projectSelect) projectSelect.innerHTML = state.projects.map(p => `<option value="${esc(p.id)}">${esc(p.project_name)}</option>`).join('');
  }
  async function loadCustomValues() {
    const response = await fetch('/api/planning-task-values');
    const result = await response.json();
    if (!response.ok || !result.success) throw new Error(result.message || 'Unable to load custom values.');
    state.customValues = result.values || {};
  }
  async function saveCustomValue(taskId, columnId, value, input) {
    input.disabled = true;
    try {
      const response = await fetch(`/api/planning-task-values/${encodeURIComponent(taskId)}`, {
        method:'PUT', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({ column_id:Number(columnId), value })
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.message || 'Unable to save value.');
      state.customValues[String(taskId)] ||= {}; state.customValues[String(taskId)][String(columnId)] = value;
      input.classList.add('is-saved'); setTimeout(() => input.classList.remove('is-saved'), 900);
    } catch (error) { alert(error.message); input.value = state.customValues[String(taskId)]?.[String(columnId)] ?? ''; }
    finally { input.disabled = false; }
  }
  function customValueControl(task, column) {
    if (column.project_id != null && String(column.project_id) !== String(task.project_id)) return '<span class="planning-custom-not-applicable">—</span>';
    const value = state.customValues[String(task.id)]?.[String(column.id)] ?? '';
    const common = `data-custom-value data-task-id="${esc(task.id)}" data-column-id="${esc(column.id)}" ${isAdmin ? '' : 'disabled'}`;
    if (column.field_type === 'dropdown') {
      let options = []; try { options = JSON.parse(column.options_json || '[]'); } catch (_) {}
      return `<select ${common}><option value="">—</option>${options.map(option => `<option value="${esc(option)}" ${String(value)===String(option)?'selected':''}>${esc(option)}</option>`).join('')}</select>`;
    }
    const type = column.field_type === 'number' ? 'number' : column.field_type === 'date' ? 'date' : 'text';
    return `<input ${common} type="${type}" value="${esc(value)}" ${type==='text'?'maxlength="500"':''} placeholder="—">`;
  }

  function renderList(tasks) {
    const rows = buildWbsRows(tasks);
    const extra = visibleColumns();
    const headers = extra.map(c => `<th>${esc(c.name)}</th>`).join('');
    content.innerHTML=`<div class="planning-panel"><div class="planning-panel-head"><div><h2>All Tasks</h2><p>${tasks.length} task(s) in current view</p></div></div><div class="planning-table-wrap"><table class="planning-table"><thead><tr><th>Task name</th><th>Project</th><th>Start</th><th>Finish</th><th>Duration</th><th>Progress</th><th>Status</th><th>Colour</th>${headers}</tr></thead><tbody>${rows.length?rows.map(row=>{
      const t=row.task, dates=wbsSummaryDates(t), progress=taskProgress(t);
      const customCells = extra.map(c => `<td>${customValueControl(t,c)}</td>`).join('');
      return `<tr data-task-id="${esc(t.id)}" class="planning-task-row ${row.hasChildren?'is-wbs-summary':''} ${state.selectedWbsIds.has(String(t.id))?'is-wbs-selected':''}"><td><span class="planning-wbs-indent" style="--wbs-depth:${row.depth}"></span>${row.hasChildren?`<button type="button" class="planning-wbs-toggle" data-wbs-toggle="${esc(t.id)}" aria-label="Collapse or expand">${state.collapsedWbs.has(String(t.id))?'▶':'▼'}</button>`:''}<strong>${esc(t.title)}</strong>${row.hasChildren?'<small class="planning-wbs-summary-tag">Summary</small>':''}</td><td>${esc(t.project_name || projectName(t.project_id))}</td><td>${fmt(dates.start)}</td><td>${fmt(dates.end)}</td><td>${dayDiff(dates.start,dates.end)} days</td><td>${progress}%</td><td>${esc(taskStatus(progress))}</td><td><span class="planning-colour-chip" style="--task-colour:${esc(t.color || '#2f4f90')}"></span></td>${customCells}</tr>`;
    }).join(''):`<tr><td colspan="${8+extra.length}" class="planning-empty">No tasks found. Add a task to get started.</td></tr>`}</tbody></table></div></div>`;
    content.querySelectorAll('[data-custom-value]').forEach(input => {
      input.addEventListener('click', event => event.stopPropagation());
      input.addEventListener('change', event => { event.stopPropagation(); saveCustomValue(input.dataset.taskId, input.dataset.columnId, input.value, input); });
    });
    content.querySelectorAll('[data-wbs-toggle]').forEach(btn=>btn.addEventListener('click',event=>{
      event.stopPropagation(); const id=String(btn.dataset.wbsToggle);
      if(state.collapsedWbs.has(id)) state.collapsedWbs.delete(id); else state.collapsedWbs.add(id);
      renderList(tasks);
    }));
    content.querySelectorAll('.planning-task-row').forEach(row=>{
      row.addEventListener('click',event=>{
        if (event.target.closest('[data-custom-value]')) return;
        if (event.ctrlKey || event.metaKey) { event.preventDefault(); toggleWbsSelection(row.dataset.taskId); return; }
        openTask(row.dataset.taskId);
      });
      row.addEventListener('contextmenu',event=>openWbsContextMenu(event,row.dataset.taskId));
    });
    updateWbsSelectionUI();
  }

  async function loadDependencies() {
    const response = await fetch('/api/planning-dependencies');
    const result = await response.json();
    if (!response.ok || !result.success) throw new Error(result.message || 'Unable to load dependencies.');
    state.dependencies = result.dependencies || [];
  }

  function renderDependencyEditor(task) {
    const editor = $('#planningDependencyEditor');
    if (!task || !editor) { if (editor) editor.hidden = true; return; }
    editor.hidden = false;
    const select = $('#planningPredecessor');
    const candidates = state.tasks.filter(t => String(t.id) !== String(task.id));
    select.innerHTML = '<option value="">Choose predecessor...</option>' +
      candidates.map(t => `<option value="${esc(t.id)}">${esc(t.title)} · ${esc(t.project_name || projectName(t.project_id))}</option>`).join('');
    const links = state.dependencies.filter(d => String(d.successor_task_id) === String(task.id));
    $('#planningDependencyList').innerHTML = links.length ? links.map(d => `
      <div class="planning-dependency-item">
        <span><strong>${esc(d.predecessor_title)}</strong><small>${esc(d.dependency_type)} ${Number(d.lag_days) > 0 ? '+' : ''}${Number(d.lag_days || 0)} days</small></span>
        <button type="button" class="planning-dependency-remove" data-dependency-delete="${esc(d.id)}" aria-label="Remove dependency">×</button>
      </div>`).join('') : '<div class="planning-dependency-empty">No predecessor linked.</div>';
    editor.querySelectorAll('[data-dependency-delete]').forEach(btn => btn.addEventListener('click', async () => {
      try {
        const response = await fetch(`/api/planning-dependencies/${encodeURIComponent(btn.dataset.dependencyDelete)}`, { method: 'DELETE' });
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error(result.message || 'Unable to remove dependency.');
        await loadDependencies();
        await loadData();
        const updatedTask = state.tasks.find(t => String(t.id) === String(state.selectedTaskId));
        if (updatedTask) renderDependencyEditor(updatedTask);
      } catch (error) { alert(error.message); }
    }));
  }

  async function addDependencyForSelectedTask() {
    const successorId = state.selectedTaskId;
    const predecessorId = $('#planningPredecessor').value;
    if (!successorId || !predecessorId) { alert('Choose a predecessor task first.'); return; }
    try {
      const response = await fetch('/api/planning-dependencies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          predecessor_task_id: Number(predecessorId),
          successor_task_id: Number(successorId),
          dependency_type: $('#planningDependencyType').value,
          lag_days: Number($('#planningDependencyLag').value || 0)
        })
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.message || 'Unable to add dependency.');
      await loadData();
      const updatedTask = state.tasks.find(t => String(t.id) === String(successorId));
      if (updatedTask) renderDependencyEditor(updatedTask);
      $('#planningPredecessor').value = '';
    } catch (error) { alert(error.message); }
  }

  // Route dependency connectors through the clearest row gap available.
  // For FS links, the connector always starts at predecessor FINISH and
  // enters successor START. A negative lag reverses the timeline direction,
  // but it does not reverse those semantic anchor points.
  function dependencyRoutePath(x1, y1, x2, x2End, y2, obstacles = [], forceLead = null) {
    // The drag-to-link preview calls this with four arguments (pointer x/y).
    if (y2 == null) {
      y2 = x2End;
      x2End = x2;
    }

    const isLead = forceLead == null ? x2 < x1 : Boolean(forceLead);
    const targetEdge = x2;
    const offsets = [8, 14, 22, 32, 44, 60];
    const yMin = Math.min(y1, y2);
    const yMax = Math.max(y1, y2);
    const relevantObstacles = obstacles.filter(o =>
      o.right >= Math.min(x1, targetEdge) - 64 &&
      o.left <= Math.max(x1, targetEdge) + 64 &&
      o.bottom >= yMin - 32 && o.top <= yMax + 32
    );

    // Prefer corridors between task rows rather than arbitrary coordinates
    // that may overlap another row's task bar.
    const yCandidates = new Set();
    const rowGap = 42;
    for (let y = yMin + rowGap / 2; y < yMax; y += rowGap) yCandidates.add(y);
    for (let y = yMin - 18; y >= yMin - 54; y -= 12) yCandidates.add(y);
    for (let y = yMax + 18; y <= yMax + 54; y += 12) yCandidates.add(y);
    yCandidates.add((y1 + y2) / 2);

    const segmentHitsObstacle = (ax, ay, bx, by) => relevantObstacles.some(o => {
      if (Math.abs(ay - by) < 0.01) {
        const left = Math.min(ax, bx), right = Math.max(ax, bx);
        return ay > o.top && ay < o.bottom && right > o.left && left < o.right;
      }
      if (Math.abs(ax - bx) < 0.01) {
        const top = Math.min(ay, by), bottom = Math.max(ay, by);
        return ax > o.left && ax < o.right && bottom > o.top && top < o.bottom;
      }
      return true;
    });

    let best = null;
    for (const sourceOffset of offsets) {
      // The predecessor anchor is always its finish/right edge. Leave to
      // the right even when the successor is earlier (negative lag).
      const sourceLaneX = x1 + sourceOffset;
      for (const targetOffset of offsets) {
        // Positive lag enters successor START from the left. Negative lag
        // approaches that same START edge from the right.
        const targetLaneX = isLead ? targetEdge + targetOffset : targetEdge - targetOffset;
        for (const laneY of yCandidates) {
          const points = [
            [x1, y1],
            [sourceLaneX, y1],
            [sourceLaneX, laneY],
            [targetLaneX, laneY],
            [targetLaneX, y2],
            [targetEdge, y2]
          ];
          let blocked = false;
          for (let i = 1; i < points.length; i++) {
            if (segmentHitsObstacle(...points[i - 1], ...points[i])) {
              blocked = true;
              break;
            }
          }
          if (blocked) continue;

          let length = 0;
          for (let i = 1; i < points.length; i++) {
            length += Math.abs(points[i][0] - points[i - 1][0]) + Math.abs(points[i][1] - points[i - 1][1]);
          }
          const outsidePenalty = laneY < yMin || laneY > yMax ? 30 : 0;
          const score = length + outsidePenalty;
          if (!best || score < best.score) best = { points, score };
        }
      }
    }

    if (best) {
      const compact = best.points.filter((point, index, points) => {
        if (index === 0 || index === points.length - 1) return true;
        const prev = points[index - 1], next = points[index + 1];
        return !((Math.abs(prev[0] - point[0]) < 0.01 && Math.abs(point[0] - next[0]) < 0.01) ||
          (Math.abs(prev[1] - point[1]) < 0.01 && Math.abs(point[1] - next[1]) < 0.01));
      });
      return compact.map((point, index) => `${index ? 'L' : 'M'} ${point[0]} ${point[1]}`).join(' ');
    }

    // Fallback still respects predecessor FINISH -> successor START.
    if (isLead) return `M ${x1} ${y1} H ${x1 + 12} V ${y2} H ${targetEdge}`;
    return `M ${x1} ${y1} H ${Math.max(x1 + 12, targetEdge - 12)} V ${y2} H ${targetEdge}`;
  }

  function dependencySvg(tasks, grouped, timelineWidth, dayWidth, rangeStart) {
    const visibleIds = new Set(tasks.map(t => String(t.id)));
    const rowY = new Map();
    let y = 0;
    grouped.forEach(group => {
      y += 34;
      group.wbsRows.forEach(({ task }) => { rowY.set(String(task.id), y + 21); y += 42; });
    });
    const taskObstacles = tasks.map(task => {
      const dates = wbsSummaryDates(task);
      const start = dateOnly(dates.start), end = dateOnly(dates.end);
      const centerY = rowY.get(String(task.id));
      if (!start || !end || centerY == null) return null;
      return {
        taskId: String(task.id),
        left: Math.round((start - rangeStart) / 86400000) * dayWidth - 3,
        right: Math.round((end - rangeStart) / 86400000 + 1) * dayWidth + 3,
        top: centerY - 14,
        bottom: centerY + 14
      };
    }).filter(Boolean);
    const paths = state.dependencies.filter(d => visibleIds.has(String(d.predecessor_task_id)) && visibleIds.has(String(d.successor_task_id))).map(d => {
      const a = state.tasks.find(t => String(t.id) === String(d.predecessor_task_id));
      const b = state.tasks.find(t => String(t.id) === String(d.successor_task_id));
      if (!a || !b) return '';
      const aDates = wbsSummaryDates(a), bDates = wbsSummaryDates(b);
      const aStart = dateOnly(aDates.start), aEnd = dateOnly(aDates.end);
      const bStart = dateOnly(bDates.start), bEnd = dateOnly(bDates.end);
      if (!aStart || !aEnd || !bStart || !bEnd) return '';
      // FS dependency anchors do not change with lead/lag:
      // predecessor FINISH -> successor START. Only the routing direction
      // changes when the successor starts earlier than the predecessor ends.
      const x1 = Math.round((aEnd - rangeStart) / 86400000 + 1) * dayWidth;
      const x2 = Math.round((bStart - rangeStart) / 86400000) * dayWidth;
      const isLead = Number(d.lag_days || 0) < 0 || x2 < x1;
      const x2End = Math.round((bEnd - rangeStart) / 86400000 + 1) * dayWidth;
      const y1 = rowY.get(String(a.id)), y2 = rowY.get(String(b.id));
      if (y1 == null || y2 == null) return '';
      const obstacles = taskObstacles.filter(o => o.taskId !== String(a.id) && o.taskId !== String(b.id));
      const path = dependencyRoutePath(x1, y1, x2, x2End, y2, obstacles, isLead);
      return `<path d="${path}" fill="none" stroke="#64748b" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" marker-end="url(#planningDependencyArrow)" opacity=".9"><title>${esc(a.title)} → ${esc(b.title)} (${esc(d.dependency_type)})</title></path>`;
    }).join('');
    const totalHeight = y + 8;
    return `<svg class="planning-dependency-svg" width="${timelineWidth}" height="${totalHeight}" viewBox="0 0 ${timelineWidth} ${totalHeight}" aria-label="Task dependencies"><defs><marker id="planningDependencyArrow" markerWidth="7" markerHeight="7" refX="5" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6" fill="#64748b"/></marker></defs>${paths}</svg>`;
  }

  function renderGantt(tasks) {
    // A continuous 24-month canvas: 12 months before and after the current month.
    // The viewport scrolls by pixels/days; it never snaps to month boundaries.
    const rangeStart = new Date(today.getFullYear(), today.getMonth() - 12, 1);
    const rangeEnd = new Date(today.getFullYear(), today.getMonth() + 12, 1);
    const days = Math.round((rangeEnd - rangeStart) / 86400000);
    const dayWidth = 34;
    const timelineWidth = days * dayWidth;
    const leftCols = ganttColumns();
    const taskNameWidth = 230;
    const leftWidth = taskNameWidth + leftCols.reduce((sum, c) => sum + (c.width || 120), 0) + 1;
    const leftGrid = `${taskNameWidth}px ${leftCols.map(c => `${c.width || 120}px`).join(' ')}`;
    const dayOffset = date => Math.round((date - rangeStart) / 86400000);
    const todayOffset = dayOffset(today);

    const visibleTasks = tasks.filter(t => {
      const a = dateOnly(t.start), b = dateOnly(t.end);
      return a && b && b >= a && a <= rangeEnd && b >= rangeStart;
    });
    const grouped = new Map();
    visibleTasks.forEach(t => {
      const key = t.project_id ? `p-${t.project_id}` : 'general';
      if (!grouped.has(key)) grouped.set(key, { name: t.project_name || projectName(t.project_id), tasks: [] });
      grouped.get(key).tasks.push(t);
    });

    const monthHeaders = [];
    for (let cursor = new Date(rangeStart); cursor < rangeEnd; cursor = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1)) {
      const monthStart = new Date(cursor);
      const monthEnd = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1);
      const offset = dayOffset(monthStart);
      const width = Math.round((monthEnd - monthStart) / 86400000) * dayWidth;
      monthHeaders.push(`<div class="planning-gantt-month" style="left:${offset * dayWidth}px;width:${width}px">${monthStart.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</div>`);
    }
    const dayHeaders = Array.from({ length: days }, (_, i) => {
      const date = new Date(rangeStart.getFullYear(), rangeStart.getMonth(), rangeStart.getDate() + i);
      return `<div class="planning-gantt-day ${[0, 6].includes(date.getDay()) ? 'is-weekend' : ''}" style="width:${dayWidth}px">${date.getDate()}<small>${date.toLocaleDateString('en-US', { weekday: 'short' }).slice(0, 1)}</small></div>`;
    }).join('');

    const groupedArray = [...grouped.entries()].map(([key, group]) => ({
      ...group,
      key,
      wbsRows: buildWbsRows(group.tasks)
    }));
    const groups = groupedArray.map(group => {
      const rows = group.wbsRows.map(({ task: t }) => {
        const dates = wbsSummaryDates(t);
        const a = dateOnly(dates.start), b = dateOnly(dates.end);
        const clippedStart = a < rangeStart ? rangeStart : a;
        const clippedEnd = b >= rangeEnd ? new Date(rangeEnd.getTime() - 86400000) : b;
        const left = dayOffset(clippedStart) * dayWidth;
        const width = Math.max(dayWidth, (Math.round((clippedEnd - clippedStart) / 86400000) + 1) * dayWidth);
        const safeLeft = Math.max(0, Math.min(left, timelineWidth - 8));
        const safeWidth = Math.max(8, Math.min(width, timelineWidth - safeLeft));
        const progress = taskProgress(t);
        const isSummary = state.tasks.some(child=>String(child.parent_task_id||'')===String(t.id));
        return `<div class="planning-gantt-row" style="width:${timelineWidth}px;min-width:${timelineWidth}px"><div class="planning-gantt-bar ${isSummary?'planning-gantt-summary-bar':''}" data-task-id="${esc(t.id)}" aria-label="${esc(t.title)} · ${progress}% complete · ${fmt(dates.start)} – ${fmt(dates.end)}" title="${esc(t.title)} · ${progress}% complete · ${fmt(dates.start)} – ${fmt(dates.end)}" style="left:${safeLeft}px;width:${safeWidth}px;--task-colour:${esc(t.color || '#2f4f90')}"><span class="planning-gantt-progress-fill" style="width:${progress}%"></span><span class="planning-link-handle" title="Drag to link this task to a successor" aria-label="Create task dependency"></span></div></div>`;
      }).join('');
      return `<div class="planning-gantt-group"><div class="planning-gantt-group-label">▾ ${esc(group.name)} <span>${group.tasks.length}</span></div><div class="planning-gantt-track" style="width:${timelineWidth}px"></div></div>${rows}`;
    }).join('');

    const ganttColumnOptions = [...ganttBuiltinColumns, ...state.customColumns.map(c => ({ id:String(c.id), label:c.name, width:140, custom:true }))];
    const columnPicker = `<details class="planning-gantt-column-picker"><summary>▤ Columns</summary><div class="planning-gantt-column-menu"><strong>Show / hide and arrange</strong>${ganttColumnOptions.map(c => { const id=String(c.id); const index=state.visibleGanttColumns.indexOf(id); return `<div class="planning-gantt-column-option"><label><input type="checkbox" data-gantt-column="${esc(id)}" ${index>=0?'checked':''}> ${esc(c.label)}</label><span><button type="button" data-gantt-move="up" data-gantt-id="${esc(id)}" ${index<=0?'disabled':''} aria-label="Move ${esc(c.label)} up">↑</button><button type="button" data-gantt-move="down" data-gantt-id="${esc(id)}" ${index<0||index===state.visibleGanttColumns.length-1?'disabled':''} aria-label="Move ${esc(c.label)} down">↓</button></span></div>`; }).join('')}<small>Task Name is always visible for WBS.</small></div></details>`;
    const leftHeader = `<div class="planning-gantt-corner" style="grid-template-columns:${leftGrid}"><span class="planning-gantt-name-heading">PROJECT / TASK</span>${leftCols.map(c=>`<span class="planning-gantt-column-heading" data-gantt-header-id="${esc(c.id)}" title="Hold and drag to reorder">${esc(c.label || c.name)}</span>`).join('')}</div>`;
    const leftGroups = groupedArray.map(g => { const groupKey = g.key; return `<div class="planning-gantt-left-group" style="grid-template-columns:${leftGrid}"><span>▾ ${esc(g.name)} <small>${g.wbsRows.length}</small></span>${leftCols.map(()=>'<span></span>').join('')}</div>${g.wbsRows.map(({task:t,depth,hasChildren}) => `<div class="planning-gantt-left-task ${hasChildren?'is-wbs-summary':''} ${state.selectedWbsIds.has(String(t.id))?'is-wbs-selected':''}" style="grid-template-columns:${leftGrid}" draggable="${isAdmin ? 'true' : 'false'}" data-task-id="${esc(t.id)}" data-project-key="${esc(groupKey)}" title="${isAdmin ? 'Drag to reorder · Click to edit' : `Edit ${esc(t.title)}`}"><span class="planning-gantt-task-name"><span class="planning-wbs-indent" style="--wbs-depth:${depth}"></span>${hasChildren?`<button type="button" class="planning-wbs-toggle" data-wbs-toggle="${esc(t.id)}" aria-label="Collapse or expand">${state.collapsedWbs.has(String(t.id))?'▶':'▼'}</button>`:'<span class="planning-wbs-toggle-placeholder"></span>'}<span class="planning-reorder-grip" aria-hidden="true">⠿</span><span class="planning-task-label">${esc(t.title)}</span></span>${leftCols.map(c=>`<span class="planning-gantt-data-cell">${ganttCellValue(t,c)}</span>`).join('')}</div>`).join('')}`; }).join('');
    content.innerHTML = `<div class="planning-panel"><div class="planning-panel-head"><div><h2>Master Gantt</h2><p>Company-wide schedule · ${visibleTasks.length} task(s) in timeline</p></div><div class="planning-gantt-nav">${columnPicker}<button type="button" id="planningPrevMonth" aria-label="Scroll earlier">‹</button><strong id="planningTimelineLabel">${today.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</strong><button type="button" id="planningNextMonth" aria-label="Scroll later">›</button><button type="button" id="planningToday">Today</button></div></div><div class="planning-gantt-scroll" id="planningGanttScroll"><div class="planning-gantt-layout"><div class="planning-gantt-left" style="width:${leftWidth}px;flex-basis:${leftWidth}px">${leftHeader}${leftGroups}</div><div class="planning-gantt-right" style="width:${timelineWidth}px"><div class="planning-gantt-months" style="width:${timelineWidth}px">${monthHeaders.join('')}</div><div class="planning-gantt-days" style="width:${timelineWidth}px">${dayHeaders}</div><div class="planning-gantt-body" style="width:${timelineWidth}px">${groups}${dependencySvg(visibleTasks, groupedArray, timelineWidth, dayWidth, rangeStart)}<div class="planning-gantt-today" style="left:${todayOffset * dayWidth}px"><span>Today</span></div></div></div></div></div>${visibleTasks.length ? '' : '<div class="planning-empty">No tasks in this timeline or filter. Use the arrows or drag the timeline to browse dates.</div>'}</div>`;
    content.querySelectorAll('[data-gantt-column]').forEach(input => input.addEventListener('change', () => {
      const id = String(input.dataset.ganttColumn);
      if (input.checked && !state.visibleGanttColumns.includes(id)) state.visibleGanttColumns.push(id);
      if (!input.checked) state.visibleGanttColumns = state.visibleGanttColumns.filter(x => x !== id);
      saveGanttColumns(); renderGantt(tasks);
    }));
    content.querySelectorAll('[data-gantt-move]').forEach(button => button.addEventListener('click', event => {
      event.preventDefault(); event.stopPropagation();
      const id=String(button.dataset.ganttId), index=state.visibleGanttColumns.indexOf(id);
      const next=index+(button.dataset.ganttMove==='up'?-1:1);
      if(index<0||next<0||next>=state.visibleGanttColumns.length)return;
      const order=state.visibleGanttColumns.slice(); [order[index],order[next]]=[order[next],order[index]];
      state.visibleGanttColumns=order; saveGanttColumns(); renderGantt(tasks);
    }));

    // Column drag handlers belong inside renderGantt, next to the column
    // visibility/order handlers so they are attached whenever Gantt renders.
    const ganttColumnHeaders = [...content.querySelectorAll('[data-gantt-header-id]')];
    let activeColumnDrag = null;
    const resetColumnDragMarkers = () => {
      ganttColumnHeaders.forEach(h => h.classList.remove(
        'is-column-dragging','is-column-drop-before','is-column-drop-after'
      ));
    };
    const stopColumnDrag = (commit) => {
      if (!activeColumnDrag) return;
      const drag = activeColumnDrag;
      activeColumnDrag = null;
      window.removeEventListener('pointermove', handleColumnPointerMove);
      window.removeEventListener('pointerup', handleColumnPointerUp);
      window.removeEventListener('pointercancel', handleColumnPointerCancel);
      resetColumnDragMarkers();
      if (!commit || !drag.didMove || !drag.targetId || drag.sourceId === drag.targetId) return;

      const order = state.visibleGanttColumns.map(String);
      const from = order.indexOf(drag.sourceId);
      const target = order.indexOf(drag.targetId);
      if (from < 0 || target < 0) return;
      order.splice(from, 1);
      let insertAt = target;
      if (from < target) insertAt--;
      if (drag.after) insertAt++;
      insertAt = Math.max(0, Math.min(insertAt, order.length));
      order.splice(insertAt, 0, drag.sourceId);
      if (order.join('|') !== state.visibleGanttColumns.map(String).join('|')) {
        state.visibleGanttColumns = order;
        saveGanttColumns();
        renderGantt(tasks);
      }
    };
    const handleColumnPointerMove = (event) => {
      if (!activeColumnDrag || event.pointerId !== activeColumnDrag.pointerId) return;
      const dx = event.clientX - activeColumnDrag.startX;
      const dy = event.clientY - activeColumnDrag.startY;
      if (!activeColumnDrag.didMove && Math.hypot(dx, dy) < 5) return;
      activeColumnDrag.didMove = true;
      event.preventDefault();
      activeColumnDrag.source.classList.add('is-column-dragging');

      const target = document.elementFromPoint(event.clientX, event.clientY)?.closest?.('[data-gantt-header-id]');
      ganttColumnHeaders.forEach(h => h.classList.remove('is-column-drop-before','is-column-drop-after'));
      if (!target || target === activeColumnDrag.source) {
        activeColumnDrag.targetId = null;
        return;
      }
      const rect = target.getBoundingClientRect();
      activeColumnDrag.targetId = String(target.dataset.ganttHeaderId);
      activeColumnDrag.after = event.clientX >= rect.left + rect.width / 2;
      target.classList.add(activeColumnDrag.after ? 'is-column-drop-after' : 'is-column-drop-before');
    };
    const handleColumnPointerUp = (event) => {
      if (activeColumnDrag && event.pointerId === activeColumnDrag.pointerId) stopColumnDrag(true);
    };
    const handleColumnPointerCancel = (event) => {
      if (activeColumnDrag && event.pointerId === activeColumnDrag.pointerId) stopColumnDrag(false);
    };
    ganttColumnHeaders.forEach(header => {
      header.addEventListener('pointerdown', event => {
        if (event.button !== 0 || event.target.closest('button,input,select,a')) return;
        activeColumnDrag = {
          source: header,
          sourceId: String(header.dataset.ganttHeaderId),
          targetId: null,
          after: false,
          startX: event.clientX,
          startY: event.clientY,
          pointerId: event.pointerId,
          didMove: false
        };
        window.addEventListener('pointermove', handleColumnPointerMove, { passive: false });
        window.addEventListener('pointerup', handleColumnPointerUp);
        window.addEventListener('pointercancel', handleColumnPointerCancel);
      });
    });

    content.querySelectorAll('[data-custom-value]').forEach(input => {
      input.addEventListener('click', event => event.stopPropagation());
      input.addEventListener('change', event => { event.stopPropagation(); saveCustomValue(input.dataset.taskId, input.dataset.columnId, input.value, input); });
    });

    // Drag task descriptions to reorder tasks inside the same project group.
    // The order is persisted for the FULL project, including tasks outside the current date window/search filter.
    const ganttLeft = $('.planning-gantt-left');
    ganttLeft?.querySelectorAll('[data-wbs-toggle]').forEach(btn => btn.addEventListener('click', event => {
      event.stopPropagation();
      const id = String(btn.dataset.wbsToggle);
      if (state.collapsedWbs.has(id)) state.collapsedWbs.delete(id); else state.collapsedWbs.add(id);
      renderGantt(tasks);
    }));
    let reorderDrag = null;
    const clearReorderStyles = () => {
      ganttLeft?.querySelectorAll('.is-reorder-source,.is-reorder-target').forEach(el => el.classList.remove('is-reorder-source','is-reorder-target'));
    };
    ganttLeft?.querySelectorAll('.planning-gantt-left-task[draggable="true"]').forEach(row => {
      row.addEventListener('dragstart', event => {
        reorderDrag = { taskId: String(row.dataset.taskId), projectKey: row.dataset.projectKey };
        row.classList.add('is-reorder-source');
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', reorderDrag.taskId);
      });
      row.addEventListener('dragover', event => {
        if (!reorderDrag || row.dataset.projectKey !== reorderDrag.projectKey || row.dataset.taskId === reorderDrag.taskId) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        ganttLeft.querySelectorAll('.is-reorder-target').forEach(el => el.classList.remove('is-reorder-target'));
        row.classList.add('is-reorder-target');
      });
      row.addEventListener('drop', async event => {
        if (!reorderDrag || row.dataset.projectKey !== reorderDrag.projectKey) return;
        event.preventDefault();
        const fromId = reorderDrag.taskId;
        const toId = String(row.dataset.taskId);
        const projectKey = reorderDrag.projectKey;
        reorderDrag = null;
        clearReorderStyles();
        if (fromId === toId) return;
        // A native HTML5 drag may be followed by a click; suppress that click
        // so dropping a task only reorders it and does not open the edit modal.
        suppressClick = true;
        window.setTimeout(() => { suppressClick = false; }, 250);

        const visibleGroup = grouped.get(projectKey);
        if (!visibleGroup) return;
        const visibleOrder = visibleGroup.tasks.map(t => String(t.id));
        const fromIndex = visibleOrder.indexOf(fromId);
        const toIndex = visibleOrder.indexOf(toId);
        if (fromIndex < 0 || toIndex < 0) return;
        const [movedId] = visibleOrder.splice(fromIndex, 1);
        visibleOrder.splice(toIndex, 0, movedId);

        // Keep hidden/out-of-range tasks in their existing slots while replacing visible slots.
        const projectId = visibleGroup.tasks[0]?.project_id ?? null;
        const allProjectTasks = state.tasks
          .filter(t => (t.project_id == null ? null : String(t.project_id)) === (projectId == null ? null : String(projectId)))
          .map(t => String(t.id));
        const visibleSet = new Set(visibleGroup.tasks.map(t => String(t.id)));
        const visibleSlots = [];
        allProjectTasks.forEach((id, index) => { if (visibleSet.has(id)) visibleSlots.push(index); });
        visibleSlots.forEach((slot, index) => { allProjectTasks[slot] = visibleOrder[index]; });

        try {
          row.classList.add('is-saving-order');
          const response = await fetch('/api/planning-tasks/reorder', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ project_id: projectId, task_ids: allProjectTasks })
          });
          const result = await response.json();
          if (!response.ok || !result.success) throw new Error(result.message || 'Unable to save task order.');
          await loadData();
        } catch (error) {
          alert(error.message);
          await loadData();
        }
      });
      row.addEventListener('dragend', () => {
        reorderDrag = null;
        clearReorderStyles();
      });
      row.addEventListener('click', event => {
        // Ctrl+Click (or Cmd+Click on Mac) toggles WBS multi-selection.
        // A plain left-click must continue to open the Edit Task modal.
        if (event.ctrlKey || event.metaKey) {
          event.preventDefault();
          toggleWbsSelection(row.dataset.taskId);
          return;
        }
        openTask(row.dataset.taskId);
      });
      row.addEventListener('contextmenu', event => openWbsContextMenu(event, row.dataset.taskId));
    });

    updateWbsSelectionUI();

    const scroll = $('#planningGanttScroll');
    const ganttRight = $('.planning-gantt-right');
    const label = $('#planningTimelineLabel');
    const updateLabel = () => {
      const visibleDay = Math.max(0, Math.min(days - 1, Math.floor((scroll.scrollLeft - leftWidth) / dayWidth)));
      const date = new Date(rangeStart.getFullYear(), rangeStart.getMonth(), rangeStart.getDate() + visibleDay);
      label.textContent = date.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
      state.timelineScrollLeft = scroll.scrollLeft;
    };
    const scrollToToday = behavior => {
      const viewportTimelineWidth = Math.max(100, scroll.clientWidth - leftWidth);
      scroll.scrollTo({ left: leftWidth + todayOffset * dayWidth - viewportTimelineWidth / 2, behavior });
    };
    if (state.timelineScrollLeft !== null) {
      scroll.scrollLeft = Math.min(state.timelineScrollLeft, scroll.scrollWidth - scroll.clientWidth);
    } else {
      scrollToToday('auto');
    }
    scroll.addEventListener('scroll', updateLabel, { passive: true });
    updateLabel();

    // Arrow buttons move approximately one month, but the canvas itself remains continuous.
    $('#planningPrevMonth').onclick = () => scroll.scrollBy({ left: -30 * dayWidth, behavior: 'smooth' });
    $('#planningNextMonth').onclick = () => scroll.scrollBy({ left: 30 * dayWidth, behavior: 'smooth' });
    $('#planningToday').onclick = () => scrollToToday('smooth');

    // Drag from a task's right-side handle to another task bar to create an FS dependency.
    // This is deliberately separate from timeline panning: the handle is excluded from pan.
    let linkDrag = null;
    const ganttBody = $('.planning-gantt-body');
    const clearLinkPreview = () => {
      ganttBody?.querySelector('.planning-link-preview')?.remove();
      ganttBody?.classList.remove('is-link-dragging');
      ganttBody?.querySelectorAll('.planning-gantt-bar.is-link-source').forEach(bar => bar.classList.remove('is-link-source'));
    };
    const drawLinkPreview = (clientX, clientY) => {
      if (!linkDrag || !ganttBody) return;
      const rect = ganttBody.getBoundingClientRect();
      const x2 = clientX - rect.left;
      const y2 = clientY - rect.top;
      const x1 = linkDrag.startX;
      const y1 = linkDrag.startY;
      const path = ganttBody.querySelector('.planning-link-preview path');
      if (path) path.setAttribute('d', dependencyRoutePath(x1, y1, x2, y2));
    };
    const startLinkDrag = event => {
      const handle = event.target.closest('.planning-link-handle');
      if (!handle || event.button !== 0) return;
      const sourceBar = handle.closest('.planning-gantt-bar');
      if (!sourceBar || !ganttBody) return;
      event.preventDefault();
      event.stopPropagation();
      const bodyRect = ganttBody.getBoundingClientRect();
      const barRect = sourceBar.getBoundingClientRect();
      const width = ganttBody.scrollWidth || timelineWidth;
      const height = Math.max(ganttBody.scrollHeight, ganttBody.offsetHeight);
      const preview = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      preview.setAttribute('class', 'planning-link-preview');
      preview.setAttribute('width', width);
      preview.setAttribute('height', height);
      preview.setAttribute('viewBox', `0 0 ${width} ${height}`);
      preview.innerHTML = '<path fill="none" stroke="#0f766e" stroke-width="2" stroke-dasharray="5 4" marker-end="url(#planningLinkPreviewArrow)"/><defs><marker id="planningLinkPreviewArrow" markerWidth="7" markerHeight="7" refX="5" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6" fill="#0f766e"/></marker></defs>';
      ganttBody.appendChild(preview);
      linkDrag = {
        sourceId: sourceBar.dataset.taskId,
        startX: barRect.right - bodyRect.left,
        startY: barRect.top + barRect.height / 2 - bodyRect.top
      };
      sourceBar.classList.add('is-link-source');
      ganttBody.classList.add('is-link-dragging');
      drawLinkPreview(event.clientX, event.clientY);
    };
    const moveLinkDrag = event => {
      if (!linkDrag) return;
      event.preventDefault();
      drawLinkPreview(event.clientX, event.clientY);
    };
    const finishLinkDrag = async event => {
      if (!linkDrag) return;
      const sourceId = linkDrag.sourceId;
      const target = document.elementFromPoint(event.clientX, event.clientY)?.closest('.planning-gantt-bar');
      const targetId = target?.dataset.taskId;
      linkDrag = null;
      clearLinkPreview();
      suppressClick = true;
      window.setTimeout(() => { suppressClick = false; }, 0);
      if (!targetId || String(targetId) === String(sourceId)) return;
      try {
        const response = await fetch('/api/planning-dependencies', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            predecessor_task_id: Number(sourceId),
            successor_task_id: Number(targetId),
            dependency_type: 'FS',
            lag_days: 0
          })
        });
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error(result.message || 'Unable to create task dependency.');
        await loadData();
      } catch (error) {
        alert(error.message);
      }
    };
    ganttRight.addEventListener('pointerdown', startLinkDrag, true);
    window.addEventListener('pointermove', moveLinkDrag, { passive: false });
    window.addEventListener('pointerup', finishLinkDrag);
    window.addEventListener('pointercancel', () => {
      if (linkDrag) { linkDrag = null; clearLinkPreview(); }
    });

    // Click-and-hold pan: every pixel dragged moves the canvas by the same number of pixels.
    let pointerId = null;
    let startX = 0;
    let startScrollLeft = 0;
    let didDrag = false;
    let suppressClick = false;
    ganttRight.style.cursor = 'grab';
    ganttRight.style.touchAction = 'pan-y';
    ganttRight.addEventListener('pointerdown', event => {
      if (event.button !== 0 || event.target.closest('.planning-gantt-bar, .planning-link-handle,button,a,input,select')) return;
      pointerId = event.pointerId;
      startX = event.clientX;
      startScrollLeft = scroll.scrollLeft;
      didDrag = false;
      ganttRight.setPointerCapture(pointerId);
    });
    ganttRight.addEventListener('pointermove', event => {
      if (pointerId === null || event.pointerId !== pointerId) return;
      const delta = event.clientX - startX;
      if (Math.abs(delta) > 3) {
        didDrag = true;
        ganttRight.style.cursor = 'grabbing';
        scroll.scrollLeft = startScrollLeft - delta;
        event.preventDefault();
      }
    });
    const finishPan = event => {
      if (pointerId === null || event.pointerId !== pointerId) return;
      pointerId = null;
      ganttRight.style.cursor = 'grab';
      if (didDrag) {
        suppressClick = true;
        window.setTimeout(() => { suppressClick = false; }, 0);
      }
    };
    ganttRight.addEventListener('pointerup', finishPan);
    ganttRight.addEventListener('pointercancel', finishPan);
    ganttRight.addEventListener('lostpointercapture', () => { pointerId = null; ganttRight.style.cursor = 'grab'; });

    // Drag a Summary Task bar horizontally to move its Auto Scheduled descendants.
    // Manual descendants stay fixed. The server then recalculates dependency dates.
    content.querySelectorAll('.planning-gantt-bar.planning-gantt-summary-bar[data-task-id]').forEach(bar => {
      bar.style.cursor = isAdmin ? 'grab' : 'pointer';
      if (!isAdmin) return;
      let summaryDrag = null;
      bar.addEventListener('pointerdown', event => {
        if (event.button !== 0 || event.target.closest('.planning-link-handle')) return;
        summaryDrag = { pointerId: event.pointerId, startX: event.clientX, deltaX: 0 };
        bar.setPointerCapture(event.pointerId);
        bar.style.cursor = 'grabbing';
        event.preventDefault();
      });
      bar.addEventListener('pointermove', event => {
        if (!summaryDrag || event.pointerId !== summaryDrag.pointerId) return;
        summaryDrag.deltaX = event.clientX - summaryDrag.startX;
        if (Math.abs(summaryDrag.deltaX) > 3) {
          bar.style.transform = `translateX(${summaryDrag.deltaX}px)`;
          event.preventDefault();
        }
      });
      const finishSummaryDrag = async event => {
        if (!summaryDrag || event.pointerId !== summaryDrag.pointerId) return;
        const deltaDays = Math.round(summaryDrag.deltaX / dayWidth);
        summaryDrag = null;
        bar.style.transform = '';
        bar.style.cursor = 'grab';
        if (!deltaDays) return;
        suppressClick = true;
        window.setTimeout(() => { suppressClick = false; }, 250);
        try {
          const response = await fetch(`/api/planning-tasks/${encodeURIComponent(bar.dataset.taskId)}/move-summary`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ delta_days: deltaDays })
          });
          const result = await response.json();
          if (!response.ok || !result.success) throw new Error(result.message || 'Unable to move Summary Task.');
          await loadData();
        } catch (error) {
          alert(error.message);
          await loadData();
        }
      };
      bar.addEventListener('pointerup', finishSummaryDrag);
      bar.addEventListener('pointercancel', event => {
        if (!summaryDrag || event.pointerId !== summaryDrag.pointerId) return;
        summaryDrag = null;
        bar.style.transform = '';
        bar.style.cursor = 'grab';
      });
    });

    content.querySelectorAll('.planning-gantt-bar[data-task-id]').forEach(el => el.addEventListener('click', event => {
      if (suppressClick) { event.preventDefault(); event.stopPropagation(); return; }
      openTask(el.dataset.taskId);
    }));
  }
  function renderCalendar(tasks) {
    if(!window.FullCalendar){content.innerHTML='<div class="planning-empty">FullCalendar library is unavailable.</div>';return;}

    const summaryIds = new Set(
      tasks.filter(task => tasks.some(child => String(child.parent_task_id || '') === String(task.id)))
        .map(task => String(task.id))
    );
    const calendarTasks = tasks.filter(task =>
      task.start && task.end &&
      (state.calendarShowSummary || !summaryIds.has(String(task.id)))
    );
    const calendarEvents = calendarTasks.map(task => ({
      id: String(task.id),
      title: task.title,
      start: task.start,
      end: iso(new Date(dateOnly(task.end).getTime() + 86400000)),
      backgroundColor: task.color || '#2f4f90',
      borderColor: task.color || '#2f4f90'
    }));

    content.innerHTML = `
      <div class="planning-panel planning-calendar-panel">
        <div class="planning-calendar-tools" style="display:flex;align-items:center;justify-content:flex-end;gap:10px;padding:10px 14px;border-bottom:1px solid #e5eaf1">
          <label for="planningCalendarShowSummary" style="display:inline-flex;align-items:center;gap:8px;font-size:13px;font-weight:600;color:#334155;cursor:pointer">
            <input type="checkbox" id="planningCalendarShowSummary" ${state.calendarShowSummary ? 'checked' : ''} style="width:16px;height:16px;accent-color:#31558f">
            Show summary tasks
          </label>
        </div>
        <div id="planningCalendar"></div>
      </div>`;

    const calendar = new FullCalendar.Calendar($('#planningCalendar'), {
      initialView:'dayGridMonth',
      locale:'ms',
      height:'auto',
      headerToolbar:{left:'prev,next today',center:'title',right:'dayGridMonth,timeGridWeek,listMonth'},
      events: calendarEvents,
      eventClick: info => openTask(info.event.id)
    });
    calendar.render();

    $('#planningCalendarShowSummary').addEventListener('change', event => {
      state.calendarShowSummary = event.target.checked;
      try {
        localStorage.setItem(calendarSummaryPreferenceKey, String(state.calendarShowSummary));
      } catch (_) {}
      const nextTasks = tasks.filter(task =>
        task.start && task.end &&
        (state.calendarShowSummary || !summaryIds.has(String(task.id)))
      );
      calendar.removeAllEvents();
      nextTasks.forEach(task => calendar.addEvent({
        id: String(task.id),
        title: task.title,
        start: task.start,
        end: iso(new Date(dateOnly(task.end).getTime() + 86400000)),
        backgroundColor: task.color || '#2f4f90',
        borderColor: task.color || '#2f4f90'
      }));
    });
  }
  function setSummaryEditorMode(isSummary, task = null) {
    ['planningDateFields', 'planningDurationField', 'planningSchedulingModeField'].forEach(id => {
      const el = $('#' + id); if (el) el.hidden = isSummary;
    });
    const notice = $('#planningWbsSummaryNotice');
    if (notice) notice.hidden = !isSummary;
    $('#planningStart').required = !isSummary;
    $('#planningEnd').required = !isSummary;
    $('#planningStart').disabled = isSummary;
    $('#planningEnd').disabled = isSummary;
    $('#planningDuration').disabled = isSummary;
    $('#planningSchedulingMode').disabled = isSummary;
    if (isSummary && task) {
      const dates = wbsSummaryDates(task);
      $('#planningStart').value = String(dates.start || '').slice(0,10);
      $('#planningEnd').value = String(dates.end || '').slice(0,10);
      $('#planningSchedulingMode').value = 'manual';
      updateDuration();
      $('#planningDependencyEditor').hidden = true;
    }
  }

  function taskDependencyImpact(taskId) {
    return state.dependencies
      .filter(d => String(d.predecessor_task_id) === String(taskId) || String(d.successor_task_id) === String(taskId))
      .map(d => {
        const isPredecessor = String(d.predecessor_task_id) === String(taskId);
        return {
          title: isPredecessor ? d.successor_title : d.predecessor_title,
          relationship: d.dependency_type,
          direction: isPredecessor ? 'successor' : 'predecessor'
        };
      });
  }


  function showPlanningConfirm({ title, message, taskName, dependencies = [], warning = false, confirmLabel = 'Delete Task' }) {
    return new Promise(resolve => {
      const overlay = document.createElement('div');
      overlay.className = 'planning-confirm-overlay';
      overlay.innerHTML = `
        <section class="planning-confirm-card" role="dialog" aria-modal="true" aria-labelledby="planningConfirmTitle">
          <div class="planning-confirm-head">
            <span class="planning-confirm-icon ${warning ? 'is-warning' : ''}">${warning ? '!' : '×'}</span>
            <div><h3 id="planningConfirmTitle">${esc(title)}</h3><p>${esc(message)}</p></div>
          </div>
          ${warning ? `<div class="planning-confirm-warning"><strong>Dependency Warning</strong><p>This task is linked to ${dependencies.length} task relationship(s):</p><ul>${dependencies.map(name => `<li>${esc(name)}</li>`).join('')}</ul><p>Deleting this task will also remove these dependency links. The Gantt Chart schedule may change, and Auto Scheduled tasks may be recalculated. Manual Scheduled tasks will keep their dates.</p></div>` : `<div class="planning-confirm-task">Task: <strong>${esc(taskName)}</strong><span>This action cannot be undone.</span></div>`}
          <div class="planning-confirm-actions"><button type="button" class="planning-btn planning-btn-secondary" data-confirm-cancel>Cancel</button><button type="button" class="planning-btn planning-btn-danger" data-confirm-accept>${esc(confirmLabel)}</button></div>
        </section>`;
      document.body.appendChild(overlay);
      const finish = value => { overlay.remove(); document.removeEventListener('keydown', onKey); resolve(value); };
      const onKey = event => { if (event.key === 'Escape') finish(false); };
      overlay.addEventListener('click', event => {
        if (event.target === overlay || event.target.closest('[data-confirm-cancel]')) finish(false);
        if (event.target.closest('[data-confirm-accept]')) finish(true);
      });
      document.addEventListener('keydown', onKey);
      const accept = overlay.querySelector('[data-confirm-accept]');
      if (accept) accept.focus();
    });
  }

  async function deleteSelectedTask() {
    const taskId = state.selectedTaskId;
    const task = state.tasks.find(t => String(t.id) === String(taskId));
    if (!task || !isAdmin) return;

    const children = state.tasks.filter(t => String(t.parent_task_id || '') === String(task.id));
    if (children.length) {
      alert(`Cannot delete “${task.title}” because it is a Summary Task with ${children.length} subtask(s). Move or delete its subtasks first.`);
      return;
    }
    const initialConfirmed = await showPlanningConfirm({ title: 'Confirm Delete Task', message: 'Are you sure you want to delete this task?', taskName: task.title });
    if (!initialConfirmed) return;

    const button = $('#planningDeleteTask');
    if (button) { button.disabled = true; button.textContent = 'Deleting...'; }
    try {
      const sendDelete = async confirmDependencies => {
        const response = await fetch(`/api/planning-tasks/${encodeURIComponent(task.id)}`, {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ confirm_dependencies: confirmDependencies })
        });
        const result = await response.json();
        return { response, result };
      };

      let { response, result } = await sendDelete(false);
      if (response.status === 409 && result.code === 'DEPENDENCIES_REQUIRE_CONFIRMATION') {
        const dependencies = result.dependencies || [];
        const names = [...new Set(dependencies.map(d =>
          String(d.predecessor_task_id) === String(task.id) ? d.successor_title : d.predecessor_title
        ).filter(Boolean))];
        const warningConfirmed = await showPlanningConfirm({
          title: 'Linked Tasks Detected',
          message: `“${task.title}” is connected to other tasks.`,
          taskName: task.title,
          dependencies: names,
          warning: true,
          confirmLabel: 'Delete Anyway'
        });
        if (!warningConfirmed) {
          if (button) { button.disabled = false; button.textContent = '🗑 Delete Task'; }
          return;
        }
        ({ response, result } = await sendDelete(true));
      }

      if (!response.ok || !result.success) throw new Error(result.message || 'Unable to delete task.');
      closeModal();
      state.selectedWbsIds.delete(String(task.id));
      await loadData();
    } catch (error) {
      alert(error.message);
      if (button) { button.disabled = false; button.textContent = '🗑 Delete Task'; }
    }
  }

  function openTask(id) {
    if(!isAdmin)return;
    const task=state.tasks.find(t=>String(t.id)===String(id));if(!task)return;
    state.selectedTaskId=String(task.id);
    const isSummary = state.tasks.some(t => String(t.parent_task_id || '') === String(task.id));
    $('#planningModalTitle').textContent='Edit Task';
    $('#planningDeleteTask').hidden = false;
    $('#planningDeleteTask').disabled = false;
    $('#planningDeleteTask').textContent = '🗑 Delete Task';
    $('#planningProject').value=task.project_id||'';
    renderParentTaskOptions(task.id, task.parent_task_id);
    $('#planningTaskName').value=task.title||'';
    $('#planningStart').value=String(task.start||'').slice(0,10);
    $('#planningEnd').value=String(task.end||'').slice(0,10);
    $('#planningColor').value=task.color||'#2f4f90';
    $('#planningSchedulingMode').value=task.scheduling_mode==='auto'?'auto':'manual';
    $('#planningProgressEditor').hidden = isSummary;
    if (!isSummary) setProgressControls(taskProgress(task));
    setSummaryEditorMode(isSummary, task);
    if (!isSummary) updateDuration();
    $('#planningFormMessage').textContent='';
    modal.hidden=false;
    if (!isSummary) renderDependencyEditor(task);
  }
  function updateDuration(){ $('#planningDuration').value=dayDiff($('#planningStart').value,$('#planningEnd').value)||''; }
  function closeModal(){
    modal.hidden=true;state.selectedTaskId=null;$('#planningTaskForm').reset();
    $('#planningDeleteTask').hidden = true;
    $('#planningDeleteTask').disabled = false;
    $('#planningDeleteTask').textContent = '🗑 Delete Task';
    $('#planningColor').value='#2f4f90';$('#planningSchedulingMode').value='manual';
    $('#planningDependencyEditor').hidden=true;$('#planningWbsSummaryNotice').hidden=true;$('#planningProgressEditor').hidden=true;setProgressControls(0);
    ['planningDateFields','planningDurationField','planningSchedulingModeField'].forEach(id=>{const el=$('#'+id);if(el)el.hidden=false;});
    $('#planningStart').disabled=false;$('#planningEnd').disabled=false;
    $('#planningStart').required=true;$('#planningEnd').required=true;
    $('#planningDuration').disabled=false;$('#planningSchedulingMode').disabled=false;
    $('#planningModalTitle').textContent='New Task';updateDuration();
  }
  function openNewTask(){if(!isAdmin)return;closeModal();renderParentTaskOptions();modal.hidden=false;}
  function setProgressControls(value) {
    const progress = Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
    const slider = $('#planningProgressSlider'), number = $('#planningProgressNumber');
    if (slider) slider.value = String(progress);
    if (number) number.value = String(progress);
    const status = $('#planningProgressStatus');
    if (status) { status.textContent = taskStatus(progress); status.dataset.status = taskStatus(progress).toLowerCase().replace(/\s+/g,'-'); }
    const preview = $('#planningProgressPreview');
    if (preview) preview.style.width = `${progress}%`;
  }
  async function loadData(){
    content.innerHTML='<div class="planning-loading">Loading master planning...</div>';
    try{
      const [taskRes,projectRes,dependencyRes]=await Promise.all([fetch('/api/planning-tasks'),fetch('/api/planning-projects'),fetch('/api/planning-dependencies')]);
      if(!taskRes.ok||!projectRes.ok)throw new Error('Unable to load planning data.');
      const [taskData,projectData,dependencyData]=await Promise.all([taskRes.json(),projectRes.json(),dependencyRes.json()]);
      if(!taskData.success)throw new Error(taskData.message||'Unable to load tasks.');
      state.tasks=taskData.tasks||[];state.projects=projectData.success?(projectData.projects||[]):[];
      state.dependencies=dependencyData.success?(dependencyData.dependencies||[]):[];
      await loadCustomColumns(); await loadCustomValues();
      if (state.selectedTaskId) {
        const selected = state.tasks.find(t => String(t.id) === String(state.selectedTaskId));
        if (selected) renderParentTaskOptions(selected.id, selected.parent_task_id);
      }
      renderProjectOptions();renderKpis();renderView();
    }catch(error){console.error('Master Planning load error:',error);content.innerHTML=`<div class="planning-error">${esc(error.message)} <button type="button" id="planningRetry">Try again</button></div>`;$('#planningRetry').onclick=loadData;}
  }

  root.querySelectorAll('[data-wbs-action]').forEach(button => button.addEventListener('click', () => {
    const action = button.dataset.wbsAction;
    if (action === 'indent' || action === 'outdent') changeWbsIndent(action);
    else if (action === 'clear') { state.selectedWbsIds.clear(); closeWbsContextMenu(); updateWbsSelectionUI(); }
  }));
  document.addEventListener('click', event => {
    if (!event.target.closest('#planningWbsContextMenu')) closeWbsContextMenu();
  });
  document.addEventListener('keydown', event => { if (event.key === 'Escape') closeWbsContextMenu(); });

  root.querySelectorAll('[data-view]').forEach(btn=>btn.addEventListener('click',()=>setView(btn.dataset.view)));
  $('#planningProjectFilter').addEventListener('change',renderView);$('#planningSearch').addEventListener('input',renderView);
  $('#planningRefresh').addEventListener('click',loadData);$('#planningAddTask')?.addEventListener('click',openNewTask);
  $('#planningManageProjects')?.addEventListener('click',openProjectsModal);
  $('#planningManageColumns')?.addEventListener('click', () => { renderColumnManager(); columnsModal.hidden = false; });
  columnsModal.querySelectorAll('[data-close-columns]').forEach(el => el.addEventListener('click', () => { columnsModal.hidden = true; }));
  $('#planningColumnType').addEventListener('change', () => { $('#planningColumnOptionsField').hidden = $('#planningColumnType').value !== 'dropdown'; });
  $('#planningColumnScope').addEventListener('change', () => { $('#planningColumnProjectField').hidden = $('#planningColumnScope').value !== 'project'; });
  $('#planningColumnForm').addEventListener('submit', async event => {
    event.preventDefault();
    const name = $('#planningColumnName').value.trim();
    const scope = $('#planningColumnScope').value;
    const field_type = $('#planningColumnType').value;
    const project_id = scope === 'project' ? $('#planningColumnProject').value : null;
    const options = field_type === 'dropdown' ? $('#planningColumnOptions').value.split('\n').map(x=>x.trim()).filter(Boolean) : [];
    if (!name) { $('#planningColumnMessage').textContent = 'Please enter a column name.'; return; }
    if (scope === 'project' && !project_id) { $('#planningColumnMessage').textContent = 'Please select a project.'; return; }
    if (field_type === 'dropdown' && !options.length) { $('#planningColumnMessage').textContent = 'Please enter at least one dropdown option.'; return; }
    try {
      const response = await fetch('/api/planning-columns', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({name, scope, project_id, field_type, options}) });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.message || 'Unable to create column.');
      $('#planningColumnForm').reset(); $('#planningColumnOptionsField').hidden = true; $('#planningColumnProjectField').hidden = true;
      $('#planningColumnMessage').textContent = 'Column created.';
      await loadCustomColumns();
      const newest = state.customColumns[state.customColumns.length - 1];
      if (newest && !state.visibleCustomColumns.includes(String(newest.id))) state.visibleCustomColumns.push(String(newest.id));
      saveColumnVisibility(); renderColumnManager(); renderView();
    } catch (error) { $('#planningColumnMessage').textContent = error.message; }
  });
  projectsModal.querySelectorAll('[data-close-projects]').forEach(el=>el.addEventListener('click',closeProjectsModal));
  $('#planningCancelProjectEdit').addEventListener('click',resetProjectForm);
  $('#planningProjectForm').addEventListener('submit',async event=>{
    event.preventDefault();const project_name=$('#planningProjectName').value.trim();if(!project_name){$('#planningProjectMessage').textContent='Please enter a project name.';return;}
    const editing=Boolean(editingProjectId);const url=editing?`/api/planning-projects/${encodeURIComponent(editingProjectId)}`:'/api/planning-projects';
    try{const response=await fetch(url,{method:editing?'PATCH':'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({project_name})});const result=await response.json();if(!response.ok||!result.success)throw new Error(result.message||'Unable to save project.');resetProjectForm();await loadData();}
    catch(error){$('#planningProjectMessage').textContent=error.message;}
  });
  modal.querySelectorAll('[data-close-modal]').forEach(el=>el.addEventListener('click',closeModal));
  $('#planningStart').addEventListener('change',updateDuration);$('#planningEnd').addEventListener('change',updateDuration);
  $('#planningProgressSlider').addEventListener('input', () => setProgressControls($('#planningProgressSlider').value));
  $('#planningProgressNumber').addEventListener('input', () => {
    const raw = $('#planningProgressNumber').value;
    if (raw === '') { $('#planningProgressSlider').value = '0'; $('#planningProgressPreview').style.width = '0%'; return; }
    setProgressControls(raw);
  });
  $('#planningAddDependency').addEventListener('click', addDependencyForSelectedTask);
  $('#planningDeleteTask').addEventListener('click', deleteSelectedTask);
  $('#planningTaskForm').addEventListener('submit',async event=>{
    event.preventDefault();
    const title=$('#planningTaskName').value.trim();
    const currentTask = state.selectedTaskId ? state.tasks.find(t => String(t.id) === String(state.selectedTaskId)) : null;
    const isSummary = Boolean(currentTask && state.tasks.some(t => String(t.parent_task_id || '') === String(currentTask.id)));
    const summaryDates = isSummary ? wbsSummaryDates(currentTask) : null;
    const start = isSummary ? String(summaryDates.start || '').slice(0,10) : $('#planningStart').value;
    const end = isSummary ? String(summaryDates.end || '').slice(0,10) : $('#planningEnd').value;
    if(!title||!start||!end||end<start){$('#planningFormMessage').textContent='Please enter a task name and a valid date range.';return;}
    const payload={title,start,end,color:$('#planningColor').value,project_id:$('#planningProject').value||null,scheduling_mode:isSummary?'manual':$('#planningSchedulingMode').value,parent_task_id:$('#planningParentTask').value||null,progress:isSummary?undefined:Number($('#planningProgressNumber').value||0)};
    const editing=Boolean(state.selectedTaskId);const url=editing?`/api/planning-tasks/${encodeURIComponent(state.selectedTaskId)}`:'/api/planning-tasks';
    try{const response=await fetch(url,{method:editing?'PATCH':'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});const result=await response.json();if(!response.ok||!result.success)throw new Error(result.message||'Unable to save task.');closeModal();await loadData();}
    catch(error){$('#planningFormMessage').textContent=error.message;}
  });
  loadData();
};
