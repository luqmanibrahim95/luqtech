/* LUQTECH Organisation Chart 2.0
 * UI refresh only. Existing /api/org-chart endpoints and org_chart data model remain unchanged.
 */
(() => {
  const state = {
    tree: [],
    allNodes: [],
    zoom: 1,
    collapsed: new Set(),
    search: '',
    department: 'all',
    avatarMode: ['none', 'photo', 'initials'].includes(localStorage.getItem('luqtech_org_chart_avatar_mode'))
      ? localStorage.getItem('luqtech_org_chart_avatar_mode') : 'initials'
  };

  const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);

  const initials = (name) => {
    const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    return (parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : (parts[0] || 'U').slice(0, 2)).toUpperCase();
  };

  const nodeId = (node) => String(node.user_id ?? node.id ?? '');
  const nodeName = (node) => node.fullname || node.name || '(Nama tidak ditetapkan)';
  const nodeDepartment = (node) => node.department_name || node.department || '';

  function buildTree(rows) {
    const nodes = new Map();
    rows.forEach((row) => {
      const id = nodeId(row);
      if (id) nodes.set(id, { ...row, _id: id, children: [] });
    });

    const roots = [];
    nodes.forEach((node) => {
      const parentId = node.parent_user_id == null ? '' : String(node.parent_user_id);
      if (parentId && parentId !== 'NONE' && parentId !== 'ROOT' && nodes.has(parentId) && parentId !== node._id) {
        nodes.get(parentId).children.push(node);
      } else {
        roots.push(node);
      }
    });

    // Protect rendering from accidental circular reporting relationships.
    const visited = new Set();
    const safeRoots = [];
    const walk = (node, ancestors = new Set()) => {
      if (ancestors.has(node._id)) return;
      if (visited.has(node._id)) return;
      visited.add(node._id);
      const nextAncestors = new Set(ancestors);
      nextAncestors.add(node._id);
      node.children = node.children.filter((child) => !nextAncestors.has(child._id));
      node.children.forEach((child) => walk(child, nextAncestors));
    };
    roots.forEach((root) => walk(root));
    // Orphaned/cyclic nodes are still shown as top-level cards rather than disappearing.
    nodes.forEach((node) => {
      if (!visited.has(node._id)) {
        node.children = node.children.filter((child) => child._id !== node._id);
        roots.push(node);
        walk(node);
      }
    });
    return roots;
  }

  function flatten(nodes, output = []) {
    nodes.forEach((node) => {
      output.push(node);
      flatten(node.children || [], output);
    });
    return output;
  }

  function nodeMatches(node) {
    const query = state.search.trim().toLowerCase();
    const department = nodeDepartment(node).toLowerCase();
    const departmentMatch = state.department === 'all' || department === state.department.toLowerCase();
    const ownMatch = !query || [nodeName(node), node.position, department, node.email, node.user_id]
      .some((value) => String(value || '').toLowerCase().includes(query));
    const childMatch = (node.children || []).some(nodeMatches);
    return (departmentMatch && ownMatch) || childMatch;
  }

  function renderNode(node) {
    if (!nodeMatches(node)) return '';
    const id = node._id;
    const isCollapsed = state.collapsed.has(id);
    const children = (node.children || []).map(renderNode).join('');
    const hasChildren = Boolean(children);
    const dept = nodeDepartment(node);
    const role = node.position || '(Jawatan tidak ditetapkan)';
    const name = nodeName(node);
    const admin = node.is_admin === true || node.is_admin === 1 || node.is_admin === '1';

    const picture = String(node.profile_picture || '').trim();
    const avatarMarkup = state.avatarMode === 'none' ? '' :
      state.avatarMode === 'photo' && picture
        ? `<span class="org-person-avatar has-photo"><img data-org-avatar-img src="${escapeHtml(picture)}" alt="${escapeHtml(name)}" loading="lazy"></span>`
        : `<span class="org-person-avatar">${escapeHtml(initials(name))}</span>`;

    return `
      <li class="org-tree-item">
        <article class="org-person-card${admin ? ' is-admin' : ''}${state.avatarMode === 'none' ? ' no-avatar' : ''}" data-org-node="${escapeHtml(id)}">
          ${state.avatarMode !== 'none' ? `<div class="org-person-topline">${avatarMarkup}<span class="org-person-status" title="${admin ? 'Administrator' : 'Company member'}"></span></div>` : ''}
          <div class="org-person-details">
            <div class="org-person-role">${escapeHtml(role)}</div>
            <div class="org-person-name">${escapeHtml(name)}</div>
            ${dept ? `<div class="org-person-department"><span></span>${escapeHtml(dept)}</div>` : '<div class="org-person-department is-unassigned">Department not assigned</div>'}
            <div class="org-person-id">USER ID · ${escapeHtml(id)}</div>
          </div>
          ${hasChildren ? `<button type="button" class="org-expand-btn" data-org-toggle="${escapeHtml(id)}" aria-expanded="${!isCollapsed}" title="${isCollapsed ? 'Expand team' : 'Collapse team'}">${isCollapsed ? '+' : '−'}<span>${node.children.length}</span></button>` : ''}
        </article>
        ${hasChildren && !isCollapsed ? `<ul class="org-tree-children">${children}</ul>` : ''}
      </li>`;
  }

  function render() {
    const main = document.querySelector('.center-panel');
    if (!main) return;

    const departments = [...new Set(state.allNodes.map(nodeDepartment).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b));
    const total = state.allNodes.length;
    const departmentOptions = departments.map((name) =>
      `<option value="${escapeHtml(name)}" ${state.department.toLowerCase() === name.toLowerCase() ? 'selected' : ''}>${escapeHtml(name)}</option>`
    ).join('');
    const treeHtml = state.tree.map(renderNode).filter(Boolean).join('');
    const emptyMessage = state.search || state.department !== 'all'
      ? 'Tiada pekerja yang sepadan dengan carian atau filter ini.'
      : 'Belum ada struktur organisasi untuk dipaparkan. Tetapkan jawatan dan reporting line melalui modul Ahli Syarikat.';

    main.innerHTML = `
      <section class="org-chart-page">
        <header class="org-chart-heading">
          <div>
            <span class="org-chart-eyebrow">PEOPLE & ORGANISATION</span>
            <h1>Carta Organisasi</h1>
            <p>Struktur organisasi dan hubungan pelaporan syarikat.</p>
          </div>
          <div class="org-chart-heading-actions">
            <span class="org-chart-live"><i></i> Live company structure</span>
            <button type="button" class="org-tool-btn" data-org-action="refresh" title="Refresh chart"><span>↻</span> Refresh</button>
          </div>
        </header>

        <div class="org-chart-summary">
          <div class="org-summary-icon">♧</div>
          <div class="org-summary-copy"><strong>${total}</strong><span>People in organisation chart</span></div>
          <div class="org-summary-divider"></div>
          <div class="org-summary-copy"><strong>${departments.length}</strong><span>Departments represented</span></div>
          <div class="org-summary-note">Changes made in Company Members are reflected here when refreshed.</div>
        </div>

        <div class="org-chart-toolbar">
          <label class="org-search-box"><span>⌕</span><input type="search" id="orgChartSearch" placeholder="Search name, position or user ID..." value="${escapeHtml(state.search)}"></label>
          <label class="org-department-filter"><span>Department</span><select id="orgChartDepartment"><option value="all">All departments</option>${departmentOptions}</select></label>
          <div class="org-avatar-mode-control" role="group" aria-label="Avatar display mode">
            <span>Display</span>
            <button type="button" data-avatar-mode="none" class="${state.avatarMode === 'none' ? 'is-active' : ''}" title="Text only">Text</button>
            <button type="button" data-avatar-mode="photo" class="${state.avatarMode === 'photo' ? 'is-active' : ''}" title="Profile photos with initials fallback">Photo</button>
            <button type="button" data-avatar-mode="initials" class="${state.avatarMode === 'initials' ? 'is-active' : ''}" title="Initials only">Initials</button>
          </div>
          <div class="org-toolbar-spacer"></div>
          <button type="button" class="org-tool-btn" data-org-action="expand">Expand all</button>
          <button type="button" class="org-tool-btn" data-org-action="collapse">Collapse all</button>
          <span class="org-toolbar-divider"></span>
          <button type="button" class="org-tool-btn org-tool-square" data-org-action="zoom-out" title="Zoom out">−</button>
          <span class="org-zoom-label">${Math.round(state.zoom * 100)}%</span>
          <button type="button" class="org-tool-btn org-tool-square" data-org-action="zoom-in" title="Zoom in">+</button>
          <button type="button" class="org-tool-btn" data-org-action="fit">Fit</button>
          <button type="button" class="org-tool-btn org-tool-square" data-org-action="fullscreen" title="Full screen">⛶</button>
          <button type="button" class="org-tool-btn" data-org-action="print" title="Print or save as PDF">↥ Export</button>
        </div>

        <div class="org-chart-viewport" id="orgChartViewport">
          ${treeHtml ? `<div class="org-chart-canvas" id="orgChartCanvas" style="zoom:${state.zoom}"><ul class="org-tree">${treeHtml}</ul></div>` : `<div class="org-chart-empty"><div>♧</div><h2>${escapeHtml(emptyMessage)}</h2><p>Semua perubahan struktur dikawal melalui modul Ahli Syarikat.</p></div>`}
        </div>
        <footer class="org-chart-footer"><span><i class="org-legend-admin"></i> Company administrator</span><span><i class="org-legend-member"></i> Company member</span><span class="org-chart-footer-note">Organisation data is managed centrally</span></footer>
      </section>`;

    bindEvents();
  }

  function bindEvents() {
    const main = document.querySelector('.center-panel');
    if (!main) return;

    main.querySelector('#orgChartSearch')?.addEventListener('input', (event) => {
      state.search = event.target.value;
      render();
      const input = document.querySelector('#orgChartSearch');
      if (input) {
        input.focus();
        input.setSelectionRange(input.value.length, input.value.length);
      }
    });

    main.querySelector('#orgChartDepartment')?.addEventListener('change', (event) => {
      state.department = event.target.value;
      render();
    });

    main.querySelector('.org-chart-page')?.addEventListener('error', (event) => {
      const image = event.target.closest?.('[data-org-avatar-img]');
      if (!image) return;
      const wrapper = image.closest('.org-person-avatar');
      const card = image.closest('.org-person-card');
      const name = card?.querySelector('.org-person-name')?.textContent || '';
      if (wrapper) {
        wrapper.classList.remove('has-photo');
        wrapper.textContent = initials(name);
      }
    }, true);

    main.querySelector('[data-org-action]')?.closest('.org-chart-page')?.addEventListener('click', (event) => {
      const avatarButton = event.target.closest('[data-avatar-mode]');
      const actionButton = event.target.closest('[data-org-action]');
      const toggleButton = event.target.closest('[data-org-toggle]');
      if (avatarButton) {
        state.avatarMode = avatarButton.dataset.avatarMode;
        localStorage.setItem('luqtech_org_chart_avatar_mode', state.avatarMode);
        render();
        return;
      }
      if (toggleButton) {
        const id = toggleButton.dataset.orgToggle;
        if (state.collapsed.has(id)) state.collapsed.delete(id);
        else state.collapsed.add(id);
        render();
        return;
      }
      if (!actionButton) return;
      const action = actionButton.dataset.orgAction;
      if (action === 'refresh') loadOrgChart();
      if (action === 'expand') state.collapsed.clear();
      if (action === 'collapse') state.allNodes.filter(node => (node.children || []).length).forEach(node => state.collapsed.add(node._id));
      if (action === 'zoom-in') state.zoom = Math.min(1.5, +(state.zoom + 0.1).toFixed(2));
      if (action === 'zoom-out') state.zoom = Math.max(0.5, +(state.zoom - 0.1).toFixed(2));
      if (action === 'fit') state.zoom = 1;
      if (action === 'print') window.print();
      if (action === 'fullscreen') {
        const viewport = document.getElementById('orgChartViewport');
        if (document.fullscreenElement) document.exitFullscreen?.();
        else viewport?.requestFullscreen?.();
      }
      if (['expand', 'collapse', 'zoom-in', 'zoom-out', 'fit'].includes(action)) render();
    });
  }

  window.loadOrgChart = async function loadOrgChart() {
    const main = document.querySelector('.center-panel');
    if (!main) return;
    main.innerHTML = `<section class="org-chart-page"><div class="org-chart-loading"><span></span>Loading organisation structure...</div></section>`;

    try {
      const response = await fetch('/api/org-chart/get', { credentials: 'same-origin', headers: { Accept: 'application/json' } });
      const raw = await response.text();
      let result;
      try { result = raw ? JSON.parse(raw) : {}; }
      catch { throw new Error(`Server returned an invalid response (HTTP ${response.status}).`); }
      if (!response.ok || !result.success) throw new Error(result.message || `Unable to load organisation chart (HTTP ${response.status}).`);

      let rows = Array.isArray(result.data) ? result.data : [];
      // Enrich department labels from the existing Company Members endpoint when available.
      try {
        const memberResponse = await fetch('/api/org-chart/company-members', { credentials: 'same-origin', headers: { Accept: 'application/json' } });
        if (memberResponse.ok) {
          const memberData = await memberResponse.json();
          if (memberData.success && Array.isArray(memberData.members)) {
            const memberMap = new Map(memberData.members.map(member => [String(member.id), member]));
            rows = rows.map(row => {
              const member = memberMap.get(String(row.user_id ?? row.id));
              return member ? { ...row, department_name: member.department_name || row.department_name || '', is_admin: member.is_admin } : row;
            });
          }
        }
      } catch (enrichmentError) {
        console.warn('Department labels could not be loaded; chart data remains available.', enrichmentError);
      }

      if (!main.isConnected) return;
      rows = rows.filter(item => item.parent_user_id !== 'NONE');
      state.tree = buildTree(rows);
      state.allNodes = flatten(state.tree);
      state.collapsed.clear();
      state.zoom = 1;
      render();
    } catch (error) {
      if (!main.isConnected) return;
      console.error('Gagal ambil carta organisasi:', error);
      main.innerHTML = `
        <section class="org-chart-page">
          <div class="org-chart-error"><div>!</div><h2>Carta organisasi tidak dapat dimuatkan</h2><p>${escapeHtml(error.message || 'Sila cuba lagi.')}</p><button type="button" class="org-tool-btn" id="orgChartRetry">Try Again</button></div>
        </section>`;
      document.getElementById('orgChartRetry')?.addEventListener('click', window.loadOrgChart);
    }
  };
})();
