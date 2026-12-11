// LUQTECH Dashboard + Expand / Collapse Sidebar
(() => {
  const layout = document.getElementById('appLayout');
  const sidebar = document.getElementById('appSidebar');
  const toggle = document.getElementById('sidebarToggle');

  // Restore the user's last sidebar preference on this browser.
  const savedState = localStorage.getItem('luqtech-sidebar-collapsed');
  if (savedState === 'true') layout?.classList.add('sidebar-collapsed');

  // Position the toggle from the sidebar's real rendered edge.
  // ResizeObserver keeps it in sync throughout width transitions and resizing.
  function syncSidebarTogglePosition() {
    if (!layout || !sidebar || !toggle) return;

    const isMobile = window.innerWidth <= 760;
    const collapsed = layout.classList.contains('sidebar-collapsed');
    const layoutRect = layout.getBoundingClientRect();
    const sidebarRect = sidebar.getBoundingClientRect();

    // On mobile, a collapsed sidebar is translated fully off-canvas.
    const sidebarEdge = isMobile && collapsed
      ? 0
      : sidebarRect.right - layoutRect.left;

    toggle.style.left = `${Math.max(0, sidebarEdge - 13)}px`;
  }

  function updateToggleState() {
    const collapsed = layout?.classList.contains('sidebar-collapsed');
    if (!toggle) return;

    toggle.textContent = collapsed ? '›' : '‹';
    toggle.title = collapsed ? 'Besarkan sidebar' : 'Kecilkan sidebar';
    toggle.setAttribute('aria-label', toggle.title);
    syncSidebarTogglePosition();
  }

  toggle?.addEventListener('click', () => {
    layout.classList.toggle('sidebar-collapsed');
    localStorage.setItem('luqtech-sidebar-collapsed', layout.classList.contains('sidebar-collapsed'));
    updateToggleState();
  });
  updateToggleState();
  window.addEventListener('resize', updateToggleState);

  // ========================================
  // RESIZABLE SIDEBAR
  // ========================================
  const MIN_SIDEBAR_WIDTH = 220;
  const MAX_SIDEBAR_WIDTH = 440;
  const DEFAULT_SIDEBAR_WIDTH = 260;
  const savedSidebarWidth = Number(localStorage.getItem('luqtech-sidebar-width'));
  const initialSidebarWidth = Number.isFinite(savedSidebarWidth) &&
    savedSidebarWidth >= MIN_SIDEBAR_WIDTH &&
    savedSidebarWidth <= MAX_SIDEBAR_WIDTH
      ? savedSidebarWidth
      : DEFAULT_SIDEBAR_WIDTH;

  sidebar?.style.setProperty('--sidebar-width', `${initialSidebarWidth}px`);

  // Observe the actual sidebar size so the toggle follows its animated edge
  // instead of relying on a separate CSS left transition.
  if (sidebar && typeof ResizeObserver !== 'undefined') {
    const sidebarToggleObserver = new ResizeObserver(syncSidebarTogglePosition);
    sidebarToggleObserver.observe(sidebar);
  }
  syncSidebarTogglePosition();

  let resizeHandle = null;
  if (sidebar && !sidebar.querySelector('.sidebar-resize-handle')) {
    resizeHandle = document.createElement('div');
    resizeHandle.className = 'sidebar-resize-handle';
    resizeHandle.setAttribute('role', 'separator');
    resizeHandle.setAttribute('aria-orientation', 'vertical');
    resizeHandle.setAttribute('aria-label', 'Tarik untuk ubah lebar sidebar');
    resizeHandle.setAttribute('title', 'Tarik untuk besarkan atau kecilkan sidebar');
    sidebar.appendChild(resizeHandle);
  }

  let resizeStartX = 0;
  let resizeStartWidth = initialSidebarWidth;

  function applySidebarWidth(width, save = false) {
    const nextWidth = Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, width));
    sidebar?.style.setProperty('--sidebar-width', `${nextWidth}px`);
    if (save) localStorage.setItem('luqtech-sidebar-width', String(nextWidth));
  }

  resizeHandle?.addEventListener('pointerdown', event => {
    if (layout?.classList.contains('sidebar-collapsed') || window.innerWidth <= 760) return;
    event.preventDefault();
    resizeStartX = event.clientX;
    resizeStartWidth = sidebar.getBoundingClientRect().width;
    resizeHandle.classList.add('is-dragging');
    document.body.classList.add('sidebar-is-resizing');
    resizeHandle.setPointerCapture?.(event.pointerId);
  });

  resizeHandle?.addEventListener('pointermove', event => {
    if (!resizeHandle.classList.contains('is-dragging')) return;
    applySidebarWidth(resizeStartWidth + (event.clientX - resizeStartX));
  });

  function finishSidebarResize() {
    if (!resizeHandle?.classList.contains('is-dragging')) return;
    resizeHandle.classList.remove('is-dragging');
    document.body.classList.remove('sidebar-is-resizing');
    const finalWidth = sidebar.getBoundingClientRect().width;
    applySidebarWidth(finalWidth, true);
  }

  resizeHandle?.addEventListener('pointerup', finishSidebarResize);
  resizeHandle?.addEventListener('pointercancel', finishSidebarResize);
  resizeHandle?.addEventListener('lostpointercapture', finishSidebarResize);

  // Custom menu manager (Company + Personal)
  const customBackdrop = document.getElementById('customMenuBackdrop');
  const customForm = document.getElementById('customMenuForm');
  const customType = document.getElementById('customMenuType');
  const customScope = document.getElementById('customMenuScope');
  const customParent = document.getElementById('customMenuParent');
  const customUrlWrap = document.getElementById('customMenuUrlWrap');
  const customParentWrap = document.getElementById('customMenuParentWrap');
  const customMessage = document.getElementById('customMenuMessage');
  const customTitle = document.getElementById('customMenuTitle');
  const customSaveButton = customForm?.querySelector('.custom-menu-save');
  const customMenuMoreBtn = document.getElementById('customMenuMoreBtn');
  const customMenuDropdown = document.getElementById('customMenuDropdown');
  let customMenus = [];
  let currentUser = null;
  let editingMenuId = null;

  function showCustomModal(menu = null) {
    if (!customBackdrop || !customForm) return;
    editingMenuId = menu ? Number(menu.id) : null;
    customForm.reset();
    customMessage.textContent = '';
    customTitle.textContent = menu ? 'Edit Custom Menu' : 'Add Custom Menu';
    if (customSaveButton) customSaveButton.textContent = menu ? 'Simpan Perubahan' : 'Simpan Menu';

    if (menu) {
      customForm.elements.menu_name.value = menu.menu_name || '';
      customForm.elements.menu_type.value = menu.menu_type || 'folder';
      customForm.elements.menu_icon.value = menu.menu_icon || 'folder';
      customForm.elements.menu_scope.value = menu.menu_scope || 'personal';
      if (customForm.elements.target_url) customForm.elements.target_url.value = menu.target_url || '';
    }

    updateCustomForm();
    if (menu) {
      customForm.elements.menu_scope.value = menu.menu_scope;
      customForm.elements.menu_type.value = menu.menu_type;
      customForm.elements.target_url.value = menu.target_url || '';
      customForm.elements.menu_scope.disabled = true;
      customForm.elements.menu_type.disabled = true;
    } else {
      customForm.elements.menu_scope.disabled = false;
      customForm.elements.menu_type.disabled = false;
    }
    customBackdrop.hidden = false;
    customForm.querySelector('[name="menu_name"]')?.focus();
  }

  function hideCustomModal() {
    if (customBackdrop) customBackdrop.hidden = true;
    editingMenuId = null;
    if (customForm?.elements.menu_scope) customForm.elements.menu_scope.disabled = false;
    if (customForm?.elements.menu_type) customForm.elements.menu_type.disabled = false;
  }

  function updateCustomForm() {
    const isLink = customType?.value === 'link';
    if (customUrlWrap) customUrlWrap.hidden = !isLink;
    if (!customParent || !customScope) return;

    const parentOptions = customMenus.filter(menu =>
      menu.menu_type === 'folder' && menu.menu_scope === customScope.value &&
      Number(menu.id) !== Number(editingMenuId)
    );
    customParent.replaceChildren();
    const rootOption = document.createElement('option');
    rootOption.value = '';
    rootOption.textContent = 'Sidebar utama';
    customParent.appendChild(rootOption);
    parentOptions.forEach(menu => {
      const option = document.createElement('option');
      option.value = menu.id;
      option.textContent = menu.menu_name;
      customParent.appendChild(option);
    });
    if (customParentWrap) customParentWrap.hidden = parentOptions.length === 0;
  }

  async function loadCustomMenus() {
    const response = await fetch('/api/sidebar');
    if (!response.ok) throw new Error('Tidak dapat mengambil custom menu.');
    const data = await response.json();
    customMenus = data.menus || [];
    renderCustomMenus();
    updateCustomForm();
  }



  // ========================================
  // WORKSPACE DRAG & DROP (files, notes, folders)
  // ========================================
  function installWorkspaceDragStyles() {
    if (document.getElementById('luqtech-drag-drop-styles')) return;
    const style = document.createElement('style');
    style.id = 'luqtech-drag-drop-styles';
    style.textContent = `
      .workspace-entry-row[draggable="true"], .custom-menu-item[draggable="true"] { cursor: grab; }
      .workspace-entry-row.is-dragging, .custom-menu-item.is-dragging { opacity: .42; }
      .workspace-entry-row.is-drop-target, .custom-menu-item.is-drop-target > .custom-menu-row {
        outline: 2px dashed #31558f; outline-offset: -2px; background: #eaf1ff !important; border-radius: 9px;
      }
      .workspace-entry-row[draggable="true"]:active, .custom-menu-item[draggable="true"]:active { cursor: grabbing; }
      .workspace-drag-hint { color: #718096; font-size: 12px; margin: 8px 0 0; }
    `;
    document.head.appendChild(style);
  }

  function readWorkspaceDrag(event) {
    try {
      const raw = event.dataTransfer?.getData('application/x-luqtech-workspace-item');
      return raw ? JSON.parse(raw) : null;
    } catch (_) { return null; }
  }

  async function performWorkspaceMove(payload, destinationFolderId) {
    if (!payload || !destinationFolderId) return;
    const destinationId = Number(destinationFolderId);
    if (!Number.isSafeInteger(destinationId) || destinationId <= 0) return;
    if (payload.type === 'folder' && Number(payload.id) === destinationId) {
      setWorkspaceStatus('Folder tidak boleh dipindahkan ke dalam dirinya sendiri.', true);
      return;
    }
    try {
      const isFolder = payload.type === 'folder';
      const response = await fetch(isFolder
        ? `/api/sidebar/move/${Number(payload.id)}`
        : `/api/workspace/items/${Number(payload.id)}/move`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(isFolder ? { parent_id: destinationId } : { menu_id: destinationId })
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.message || 'Pemindahan gagal.');
      await loadCustomMenus();
      if (activeWorkspaceFolderId) await loadWorkspaceFolder(activeWorkspaceFolderId);
      setWorkspaceStatus(result.message || 'Item berjaya dipindahkan.');
    } catch (error) {
      setWorkspaceStatus(error.message || 'Gagal memindahkan item.', true);
    }
  }

  function attachWorkspaceDropTarget(element, folderId) {
    if (!element || element.dataset.dropReady === 'true') return;
    element.dataset.dropReady = 'true';
    element.addEventListener('dragover', event => {
      const types = Array.from(event.dataTransfer?.types || []);
      if (!types.includes('application/x-luqtech-workspace-item')) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      element.classList.add('is-drop-target');
    });
    element.addEventListener('dragleave', event => {
      if (!element.contains(event.relatedTarget)) element.classList.remove('is-drop-target');
    });
    element.addEventListener('drop', event => {
      event.preventDefault();
      event.stopPropagation();
      element.classList.remove('is-drop-target');
      const payload = readWorkspaceDrag(event);
      if (payload) performWorkspaceMove(payload, folderId);
    });
  }

  function createWorkspaceDragPreview(element, payload) {
    // Gunakan drag preview kecil supaya snapshot native seluruh row/subtree
    // tidak menjadi kotak putih besar yang menutup highlight drop target.
    const preview = document.createElement('div');
    preview.className = 'luqtech-drag-ghost';
    const icon = document.createElement('span');
    icon.className = 'luqtech-drag-ghost-icon';
    icon.textContent = payload.type === 'folder' ? '📁' : (payload.type === 'note' ? '📝' : '📄');
    const label = document.createElement('span');
    label.className = 'luqtech-drag-ghost-label';
    label.textContent = element.querySelector('.nav-label, strong, .workspace-entry-name')?.textContent?.trim()
      || (payload.type === 'folder' ? 'Folder' : payload.type === 'note' ? 'Note' : 'File');
    preview.append(icon, label);
    Object.assign(preview.style, {
      position: 'fixed', top: '0', left: '0', zIndex: '2147483647',
      display: 'inline-flex', alignItems: 'center', gap: '9px',
      maxWidth: '260px', padding: '9px 13px', borderRadius: '9px',
      background: 'rgba(32, 56, 100, .96)', color: '#fff',
      border: '1px solid rgba(255,255,255,.25)',
      boxShadow: '0 8px 22px rgba(20,35,60,.24)',
      font: '600 12px Segoe UI, sans-serif', whiteSpace: 'nowrap',
      pointerEvents: 'none'
    });
    Object.assign(icon.style, { flex: '0 0 auto', fontSize: '16px' });
    Object.assign(label.style, {
      overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'
    });
    document.body.appendChild(preview);
    return preview;
  }

  function attachWorkspaceDraggable(element, payload) {
    if (!element || element.dataset.dragReady === 'true') return;
    element.dataset.dragReady = 'true';
    element.draggable = true;
    let dragPreview = null;
    element.addEventListener('dragstart', event => {
      event.stopPropagation();
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('application/x-luqtech-workspace-item', JSON.stringify(payload));
      if (event.dataTransfer.setDragImage) {
        dragPreview = createWorkspaceDragPreview(element, payload);
        const rect = dragPreview.getBoundingClientRect();
        event.dataTransfer.setDragImage(dragPreview, Math.min(24, rect.width / 2), Math.min(20, rect.height / 2));
      }
      element.classList.add('is-dragging');
    });
    element.addEventListener('dragend', () => {
      element.classList.remove('is-dragging');
      dragPreview?.remove();
      dragPreview = null;
      document.querySelectorAll('.is-drop-target').forEach(node => node.classList.remove('is-drop-target'));
    });
  }

  installWorkspaceDragStyles();

  // ========================================
  // WORKSPACE CONTENT PANEL
  // ========================================
  const mainContent = document.getElementById('mainContent');
  let activeWorkspaceFolderId = null;

  function escapeWorkspaceHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, char => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[char]);
  }

  function getWorkspacePath(folder) {
    const pathItems = [];
    let current = folder;
    while (current) {
      pathItems.unshift(current);
      current = customMenus.find(item => Number(item.id) === Number(current.parent_id));
    }
    return pathItems;
  }

  function setWorkspaceActive(folderId) {
    document.querySelectorAll('.custom-menu-main').forEach(button => {
      button.classList.toggle('active', Number(button.dataset.folderId) === Number(folderId));
    });
  }

  async function loadWorkspaceFolder(folderId) {
    if (!mainContent) return;
    const id = Number(folderId);
    if (!Number.isSafeInteger(id) || id <= 0) return;

    mainContent.innerHTML = '<div class="workspace-loading">Memuatkan Workspace...</div>';
    try {
      const response = await fetch(`/api/workspace/${id}`);
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.message || 'Gagal memuatkan folder.');

      activeWorkspaceFolderId = id;
      setWorkspaceActive(id);
      renderWorkspace(data);
    } catch (error) {
      mainContent.innerHTML = `
        <section class="workspace-card workspace-error">
          <h2>Workspace tidak dapat dibuka</h2>
          <p>${escapeWorkspaceHtml(error.message)}</p>
          <button type="button" class="workspace-btn workspace-btn-secondary" id="workspaceRetryBtn">Cuba Lagi</button>
        </section>`;
      document.getElementById('workspaceRetryBtn')?.addEventListener('click', () => loadWorkspaceFolder(id));
    }
  }

  function renderWorkspace(data) {
    if (!mainContent) return;
    const folder = data.folder || {};
    const folders = data.folders || [];
    const items = data.items || [];
    const pathItems = getWorkspacePath(folder);
    const entries = [
      ...folders.map(child => ({ ...child, entry_type: 'folder', display_name: child.menu_name || '' })),
      ...items.map(item => ({ ...item, entry_type: item.item_type === 'note' ? 'note' : 'file', display_name: item.item_name || '' }))
    ];

    mainContent.innerHTML = `
      <section class="workspace-page">
        <div class="workspace-breadcrumb">
          <span>Workspace</span>
          ${pathItems.map((item, index) => `
            <span class="workspace-breadcrumb-separator">/</span>
            <button type="button" class="workspace-crumb" data-crumb-id="${Number(item.id)}" ${index === pathItems.length - 1 ? 'aria-current="page"' : ''}>${escapeWorkspaceHtml(item.menu_name)}</button>
          `).join('')}
        </div>
        <div class="workspace-heading">
          <div class="workspace-heading-copy">
            <div class="workspace-eyebrow">LUQTECH WORKSPACE</div>
            <h1>${escapeWorkspaceHtml(folder.menu_name || 'Folder')}</h1>
            <p>Urus folder, dokumen, fail dan nota dalam satu tempat.</p>
          </div>
          <div class="workspace-toolbar">
            <button type="button" class="workspace-btn workspace-btn-secondary" id="workspaceUploadBtn">＋ Upload File</button>
            <button type="button" class="workspace-btn workspace-btn-primary" id="workspaceNewNoteBtn">＋ New Note</button>
            <input type="file" id="workspaceFileInput" hidden accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.png,.jpg,.jpeg,.webp">
          </div>
        </div>

        <div class="workspace-browser-toolbar">
          <label class="workspace-search-wrap">
            <span aria-hidden="true">⌕</span>
            <input type="search" id="workspaceSearch" placeholder="Cari dalam folder ini..." autocomplete="off">
          </label>
          <label class="workspace-sort-wrap">
            <span>Susun:</span>
            <select id="workspaceSort" aria-label="Susun kandungan Workspace">
              <option value="name-asc">Nama (A–Z)</option>
              <option value="name-desc">Nama (Z–A)</option>
              <option value="type">Jenis</option>
              <option value="modified">Terbaharu</option>
              <option value="size">Saiz</option>
            </select>
          </label>
          <span class="workspace-entry-count" id="workspaceEntryCount">${entries.length} item</span>
        </div>

        <div class="workspace-section workspace-unified-section">
          <div class="workspace-entry-list" id="workspaceEntryList"></div>
        </div>
        <div class="workspace-status" id="workspaceStatus" role="status"></div>
      </section>`;

    const list = document.getElementById('workspaceEntryList');
    const search = document.getElementById('workspaceSearch');
    const sort = document.getElementById('workspaceSort');

    function drawEntries() {
      const query = (search?.value || '').trim().toLocaleLowerCase();
      const sortMode = sort?.value || 'name-asc';
      const visible = entries.filter(entry => entry.display_name.toLocaleLowerCase().includes(query));
      visible.sort((a, b) => {
        if (sortMode === 'name-desc') return b.display_name.localeCompare(a.display_name, 'ms');
        if (sortMode === 'type') {
          const typeOrder = { folder: 0, file: 1, note: 2 };
          return typeOrder[a.entry_type] - typeOrder[b.entry_type] || a.display_name.localeCompare(b.display_name, 'ms');
        }
        if (sortMode === 'modified') {
          const dateA = new Date(a.updated_at || a.created_at || 0).getTime() || 0;
          const dateB = new Date(b.updated_at || b.created_at || 0).getTime() || 0;
          return dateB - dateA || a.display_name.localeCompare(b.display_name, 'ms');
        }
        if (sortMode === 'size') return (Number(b.file_size) || 0) - (Number(a.file_size) || 0) || a.display_name.localeCompare(b.display_name, 'ms');
        return a.display_name.localeCompare(b.display_name, 'ms');
      });

      const count = document.getElementById('workspaceEntryCount');
      if (count) count.textContent = `${visible.length} daripada ${entries.length} item`;
      if (!list) return;
      if (!visible.length) {
        list.innerHTML = entries.length
          ? '<div class="workspace-empty workspace-filter-empty"><div class="workspace-empty-icon">⌕</div><strong>Tiada hasil carian</strong><p>Cuba kata kunci yang lain.</p></div>'
          : '<div class="workspace-empty"><div class="workspace-empty-icon">📂</div><strong>Folder ini masih kosong</strong><p>Upload dokumen atau cipta nota baharu untuk bermula.</p></div>';
        return;
      }

      list.innerHTML = visible.map(entry => {
        if (entry.entry_type === 'folder') {
          return `
            <div class="workspace-entry-row workspace-folder-entry" data-workspace-folder-row="${Number(entry.id)}">
              <span class="workspace-entry-icon is-folder">📁</span>
              <button type="button" class="workspace-entry-open" data-open-folder="${Number(entry.id)}">
                <strong>${escapeWorkspaceHtml(entry.display_name)}</strong>
                <small>Folder</small>
              </button>
              <span class="workspace-entry-meta">Folder</span>
              <span class="workspace-entry-chevron">›</span>
            </div>`;
        }
        const isNote = entry.entry_type === 'note';
        const detail = isNote ? 'Nota' : `${escapeWorkspaceHtml(entry.mime_type || 'Fail')} · ${formatWorkspaceSize(entry.file_size)}`;
        return `
          <div class="workspace-entry-row" data-workspace-item-row="${Number(entry.id)}">
            <span class="workspace-entry-icon ${isNote ? 'is-note' : 'is-file'}">${isNote ? '📝' : (entry.mime_type === 'application/pdf' ? '📕' : '📄')}</span>
            <button type="button" class="workspace-entry-open" data-item-id="${Number(entry.id)}" data-item-type="${isNote ? 'note' : 'file'}" data-mime-type="${escapeWorkspaceHtml(entry.mime_type || '')}" data-item-name="${escapeWorkspaceHtml(entry.display_name)}">
              <strong>${escapeWorkspaceHtml(entry.display_name)}</strong>
              <small>${detail}</small>
            </button>
            <span class="workspace-entry-meta">${isNote ? 'Nota' : formatWorkspaceSize(entry.file_size)}</span>
            <button type="button" class="workspace-icon-btn" title="Padam item" aria-label="Padam ${escapeWorkspaceHtml(entry.display_name)}" data-delete-item="${Number(entry.id)}">×</button>
          </div>`;
      }).join('');

      list.querySelectorAll('[data-workspace-folder-row]').forEach(row => {
        const folderId = Number(row.dataset.workspaceFolderRow);
        attachWorkspaceDraggable(row, { type: 'folder', id: folderId });
        attachWorkspaceDropTarget(row, folderId);
      });
      list.querySelectorAll('[data-workspace-item-row]').forEach(row => {
        const itemId = Number(row.dataset.workspaceItemRow);
        const item = items.find(entry => Number(entry.id) === itemId);
        if (item) attachWorkspaceDraggable(row, { type: item.item_type === 'note' ? 'note' : 'file', id: itemId });
      });
      list.querySelectorAll('[data-open-folder]').forEach(button =>
        button.addEventListener('click', () => loadWorkspaceFolder(button.dataset.openFolder)));
      list.querySelectorAll('[data-item-id]').forEach(button => {
        button.addEventListener('click', () => {
          if (button.dataset.itemType === 'note') openWorkspaceNote(button.dataset.itemId);
          else if (button.dataset.mimeType === 'application/pdf') openWorkspacePdf(button.dataset.itemId, button.dataset.itemName);
          else window.open(`/api/workspace/download/${button.dataset.itemId}`, '_blank', 'noopener');
        });
      });
      list.querySelectorAll('[data-delete-item]').forEach(button =>
        button.addEventListener('click', () => deleteWorkspaceItem(button.dataset.deleteItem)));
    }

    mainContent.querySelectorAll('[data-crumb-id]').forEach(button =>
      button.addEventListener('click', () => loadWorkspaceFolder(button.dataset.crumbId)));
    document.getElementById('workspaceUploadBtn')?.addEventListener('click', () =>
      document.getElementById('workspaceFileInput')?.click());
    document.getElementById('workspaceFileInput')?.addEventListener('change', uploadWorkspaceFile);
    document.getElementById('workspaceNewNoteBtn')?.addEventListener('click', createWorkspaceNote);
    search?.addEventListener('input', drawEntries);
    sort?.addEventListener('change', drawEntries);
    drawEntries();
  }

  async function openWorkspacePdf(itemId, itemName) {
    if (!mainContent) return;
    const folderId = activeWorkspaceFolderId;
    mainContent.innerHTML = `
      <section class="workspace-pdf-viewer">
        <div class="workspace-pdf-toolbar">
          <button type="button" class="workspace-btn workspace-btn-secondary" id="pdfBackBtn">← Kembali</button>
          <div class="workspace-pdf-title" title="${escapeWorkspaceHtml(itemName)}">📕 ${escapeWorkspaceHtml(itemName)}</div>
          <div class="workspace-pdf-actions">
            <a class="workspace-btn workspace-btn-secondary" href="/api/workspace/download/${Number(itemId)}">↓ Download</a>
            <button type="button" class="workspace-btn workspace-btn-danger" id="pdfDeleteBtn">× Delete</button>
          </div>
        </div>
        <iframe class="workspace-pdf-frame" title="PDF preview: ${escapeWorkspaceHtml(itemName)}" src="/api/workspace/preview/${Number(itemId)}"></iframe>
      </section>`;
    document.getElementById('pdfBackBtn')?.addEventListener('click', () => loadWorkspaceFolder(folderId));
    document.getElementById('pdfDeleteBtn')?.addEventListener('click', async () => {
      const ok = window.confirm(`Padam "${itemName}"? Tindakan ini tidak boleh dibuat asal.`);
      if (!ok) return;
      try {
        const response = await fetch(`/api/workspace/items/${Number(itemId)}`, { method: 'DELETE' });
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error(result.message || 'Gagal memadam fail.');
        await loadWorkspaceFolder(folderId);
      } catch (error) {
        window.alert(error.message || 'Gagal memadam fail.');
      }
    });
  }

  function formatWorkspaceSize(bytes) {
    const size = Number(bytes || 0);
    if (!size) return 'Saiz tidak diketahui';
    return size < 1024 * 1024 ? `${(size / 1024).toFixed(1)} KB` : `${(size / (1024 * 1024)).toFixed(2)} MB`;
  }

  function setWorkspaceStatus(message, isError = false) {
    const status = document.getElementById('workspaceStatus');
    if (status) {
      status.textContent = message;
      status.classList.toggle('is-error', isError);
    }
  }

  async function createWorkspaceNote() {
    const itemName = window.prompt('Nama nota:');
    if (!itemName || !itemName.trim()) return;
    const content = window.prompt('Kandungan nota:');
    if (content === null || !content.trim()) return;
    try {
      const response = await fetch(`/api/workspace/${activeWorkspaceFolderId}/notes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ item_name: itemName.trim(), note_content: content })
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.message || 'Gagal menyimpan nota.');
      await loadWorkspaceFolder(activeWorkspaceFolderId);
    } catch (error) {
      setWorkspaceStatus(error.message, true);
    }
  }

  async function openWorkspaceNote(itemId) {
    try {
      const response = await fetch(`/api/workspace/note/${itemId}`);
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.message || 'Nota tidak dapat dibuka.');
      const note = result.note || {};
      const backdrop = document.createElement('div');
      backdrop.className = 'workspace-note-backdrop';
      backdrop.innerHTML = `
        <section class="workspace-note-dialog" role="dialog" aria-modal="true">
          <div class="workspace-note-head">
            <h2>${escapeWorkspaceHtml(note.item_name)}</h2>
            <button type="button" class="workspace-icon-btn" aria-label="Tutup">×</button>
          </div>
          <pre class="workspace-note-content">${escapeWorkspaceHtml(note.note_content)}</pre>
        </section>`;
      const close = () => backdrop.remove();
      backdrop.querySelector('button')?.addEventListener('click', close);
      backdrop.addEventListener('click', event => { if (event.target === backdrop) close(); });
      document.body.appendChild(backdrop);
    } catch (error) {
      setWorkspaceStatus(error.message, true);
    }
  }

  async function uploadWorkspaceFile(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    const formData = new FormData();
    formData.append('workspace_file', file);
    try {
      const response = await fetch(`/api/workspace/${activeWorkspaceFolderId}/upload`, {
        method: 'POST',
        body: formData
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.message || 'Upload gagal.');
      await loadWorkspaceFolder(activeWorkspaceFolderId);
    } catch (error) {
      setWorkspaceStatus(error.message, true);
    } finally {
      event.target.value = '';
    }
  }

  async function deleteWorkspaceItem(itemId) {
    const item = document.querySelector(`[data-delete-item="${Number(itemId)}"]`)?.closest('.workspace-item-row');
    const itemName = item?.querySelector('strong')?.textContent || 'item ini';
    if (!window.confirm(`Padam "${itemName}"? Tindakan ini tidak boleh dibuat asal.`)) return;
    try {
      const response = await fetch(`/api/workspace/items/${itemId}`, { method: 'DELETE' });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.message || 'Gagal memadam item.');
      await loadWorkspaceFolder(activeWorkspaceFolderId);
    } catch (error) {
      setWorkspaceStatus(error.message, true);
    }
  }

  function renderCustomMenus() {
    const host = document.getElementById('customNavItems');
    const heading = document.getElementById('customMenuHeading');
    if (!host) return;

    // Simpan folder yang sedang expanded sebelum sidebar dibina semula.
    // loadCustomMenus() dipanggil selepas drag & drop; tanpa langkah ini,
    // semua submenu kembali tertutup setiap kali DOM dirender semula.
    const expandedFolderIds = new Set(
      Array.from(host.querySelectorAll('.custom-menu-item.is-open'))
        .map(wrapper => wrapper.querySelector(':scope > .custom-menu-row .custom-menu-folder')?.dataset.folderId)
        .filter(Boolean)
        .map(Number)
    );

    host.replaceChildren();
    // Kekalkan tajuk WORKSPACE dan menu tiga titik walaupun belum ada folder.
    if (heading) heading.hidden = false;

    const byParent = parentId => customMenus.filter(menu =>
      (menu.parent_id == null ? null : Number(menu.parent_id)) === parentId
    );
    const iconFor = menu => ({
      folder: '📁', link: '↗', module: '▤', briefcase: '💼',
      'file-text': '📄', wrench: '🔧', globe: '🌐', book: '📚', layers: '▤'
    })[menu.menu_icon] || (menu.menu_type === 'folder' ? '📁' : '↗');

    function build(items, parent, depth = 0) {
      items.forEach(menu => {
        const wrapper = document.createElement('div');
        wrapper.className = 'custom-menu-item';
        wrapper.dataset.menuId = String(menu.id);
        if (menu.menu_type === 'folder') {
          attachWorkspaceDraggable(wrapper, { type: 'folder', id: Number(menu.id) });
          attachWorkspaceDropTarget(wrapper, Number(menu.id));
        }
        const row = document.createElement('div');
        row.className = 'custom-menu-row';

        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'sidebar-link custom-menu-main';
        button.style.paddingLeft = `${11 + depth * 10}px`;
        button.title = menu.menu_name;
        const icon = document.createElement('span');
        icon.className = 'nav-icon';
        icon.textContent = iconFor(menu);
        const label = document.createElement('span');
        label.className = 'nav-label';
        label.textContent = menu.menu_name;
        button.append(icon, label);

        const children = byParent(Number(menu.id));

        // Folder expand/collapse di kiri ikon; klik nama folder membuka Workspace.
        if (menu.menu_type === 'folder') {
          button.classList.add('custom-menu-folder');
          button.dataset.folderId = menu.id;
          button.addEventListener('click', () => loadWorkspaceFolder(menu.id));

          if (children.length) {
            const chevron = document.createElement('button');
            chevron.type = 'button';
            chevron.className = 'custom-menu-chevron-btn';
            chevron.textContent = '›';
            chevron.title = 'Expand / collapse submenu';
            chevron.setAttribute('aria-label', `Expand / collapse ${menu.menu_name}`);
            chevron.setAttribute('aria-expanded', 'false');
            chevron.addEventListener('click', event => {
              event.stopPropagation();
              const isOpen = wrapper.classList.toggle('is-open');
              chevron.setAttribute('aria-expanded', String(isOpen));
            });
            row.appendChild(chevron);
          }
        } else {
          button.addEventListener('click', () => {
            if (!menu.target_url) return;
            if (/^https?:\/\//i.test(menu.target_url)) window.open(menu.target_url, '_blank', 'noopener,noreferrer');
            else window.location.href = menu.target_url;
          });
        }

        row.appendChild(button);

        // Menu tiga titik dengan pilihan Edit dan Delete.
        const actions = document.createElement('div');
        actions.className = 'custom-menu-actions';

        const more = document.createElement('button');
        more.type = 'button';
        more.className = 'custom-menu-more-item-btn';
        more.textContent = '⋯';
        more.title = `Pilihan ${menu.menu_name}`;
        more.setAttribute('aria-label', `Pilihan ${menu.menu_name}`);
        more.setAttribute('aria-haspopup', 'true');
        more.setAttribute('aria-expanded', 'false');

        const dropdown = document.createElement('div');
        dropdown.className = 'custom-menu-item-dropdown';
        dropdown.hidden = true;

        const edit = document.createElement('button');
        edit.type = 'button';
        edit.className = 'custom-menu-item-option';
        edit.textContent = '✎  Edit';
        edit.addEventListener('click', event => {
          event.stopPropagation();
          dropdown.hidden = true;
          more.setAttribute('aria-expanded', 'false');
          showCustomModal(menu);
        });

        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'custom-menu-item-option is-delete';
        remove.textContent = '×  Delete';
        remove.addEventListener('click', event => {
          event.stopPropagation();
          dropdown.hidden = true;
          more.setAttribute('aria-expanded', 'false');
          deleteCustomMenu(menu);
        });

        more.addEventListener('click', event => {
          event.stopPropagation();
          const willOpen = dropdown.hidden;
          document.querySelectorAll('.custom-menu-item-dropdown').forEach(menuDropdown => {
            menuDropdown.hidden = true;
          });
          document.querySelectorAll('.custom-menu-more-item-btn').forEach(moreButton => {
            moreButton.setAttribute('aria-expanded', 'false');
          });
          dropdown.hidden = !willOpen;
          more.setAttribute('aria-expanded', String(willOpen));
        });
        dropdown.addEventListener('click', event => event.stopPropagation());
        dropdown.append(edit, remove);
        actions.append(more, dropdown);
        row.appendChild(actions);
        wrapper.appendChild(row);


        if (children.length) {
          const childBox = document.createElement('div');
          childBox.className = 'custom-menu-children';
          build(children, childBox, depth + 1);
          wrapper.appendChild(childBox);
        }
        parent.appendChild(wrapper);
      });
    }
    build(byParent(null), host, 0);

    // Pulihkan keadaan expanded selepas DOM folder selesai dibina.
    host.querySelectorAll('.custom-menu-item[data-menu-id]').forEach(wrapper => {
      const menuId = Number(wrapper.dataset.menuId);
      if (!expandedFolderIds.has(menuId)) return;
      wrapper.classList.add('is-open');
      wrapper.querySelector(':scope > .custom-menu-row .custom-menu-chevron-btn')
        ?.setAttribute('aria-expanded', 'true');
    });

    if (host.dataset.rootDropReady !== 'true') {
      host.dataset.rootDropReady = 'true';
      host.addEventListener('dragover', event => {
        const types = Array.from(event.dataTransfer?.types || []);
        if (!types.includes('application/x-luqtech-workspace-item')) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
      });
      host.addEventListener('drop', async event => {
        const payload = readWorkspaceDrag(event);
        if (!payload || payload.type !== 'folder') return;
        // Only treat a drop on the empty/root area as moving the folder to the sidebar root.
        if (event.target.closest('.custom-menu-item')) return;
        event.preventDefault();
        event.stopPropagation();
        try {
          const response = await fetch(`/api/sidebar/move/${Number(payload.id)}`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ parent_id: null })
          });
          const result = await response.json();
          if (!response.ok || !result.success) throw new Error(result.message || 'Pemindahan folder gagal.');
          await loadCustomMenus();
          if (activeWorkspaceFolderId) await loadWorkspaceFolder(activeWorkspaceFolderId);
        } catch (error) {
          setWorkspaceStatus(error.message || 'Gagal memindahkan folder.', true);
        }
      });
    }
  }

  async function deleteCustomMenu(menu) {
    const hasChildren = customMenus.some(
      item => Number(item.parent_id) === Number(menu.id)
    );

    if (hasChildren) {
      window.alert(
        `Folder "${menu.menu_name}" masih mempunyai submenu. Padam atau pindahkan submenu dahulu.`
      );
      return;
    }

    if (!window.confirm(
      `Padam menu "${menu.menu_name}"? Tindakan ini tidak boleh dibuat asal.`
    )) return;

    // Semak sama ada folder yang sedang dibuka ialah folder yang dipadam.
    const wasActiveWorkspaceFolder =
      Number(activeWorkspaceFolderId) === Number(menu.id);

    const parentFolderId =
      menu.parent_id == null ? null : Number(menu.parent_id);

    try {
      const response = await fetch(
        `/api/sidebar/delete/${menu.id}`,
        { method: 'DELETE' }
      );

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.message || 'Gagal memadam menu.');
      }

      await loadCustomMenus();

      // Jika folder yang sedang dibuka dipadam,
      // kembali ke folder induknya.
      if (wasActiveWorkspaceFolder) {
        if (
          parentFolderId &&
          customMenus.some(item =>
            Number(item.id) === parentFolderId &&
            item.menu_type === 'folder'
          )
        ) {
          await loadWorkspaceFolder(parentFolderId);
        } else {
          activeWorkspaceFolderId = null;

          document.querySelectorAll('.custom-menu-main')
            .forEach(button => button.classList.remove('active'));

          if (typeof window.loadPlanningCalendar === 'function') {
            window.loadPlanningCalendar();
          } else if (mainContent) {
            mainContent.innerHTML = '';
          }
        }
      }
    } catch (error) {
      window.alert(error.message);
    }
  }

  function closeCustomMenuDropdown() {
    if (!customMenuDropdown || !customMenuMoreBtn) return;
    customMenuDropdown.hidden = true;
    customMenuMoreBtn.setAttribute('aria-expanded', 'false');
  }

  customMenuMoreBtn?.addEventListener('click', event => {
    event.stopPropagation();
    if (!customMenuDropdown) return;
    const willOpen = customMenuDropdown.hidden;
    customMenuDropdown.hidden = !willOpen;
    customMenuMoreBtn.setAttribute('aria-expanded', String(willOpen));
  });

  document.getElementById('addCustomMenuBtn')?.addEventListener('click', () => {
    closeCustomMenuDropdown();
    showCustomModal();
  });

  document.addEventListener('click', event => {
    if (!event.target.closest('.custom-menu-more-wrap')) closeCustomMenuDropdown();
    if (!event.target.closest('.custom-menu-actions')) {
      document.querySelectorAll('.custom-menu-item-dropdown').forEach(menuDropdown => {
        menuDropdown.hidden = true;
      });
      document.querySelectorAll('.custom-menu-more-item-btn').forEach(moreButton => {
        moreButton.setAttribute('aria-expanded', 'false');
      });
    }
  });

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      closeCustomMenuDropdown();
      document.querySelectorAll('.custom-menu-item-dropdown').forEach(menuDropdown => {
        menuDropdown.hidden = true;
      });
      document.querySelectorAll('.custom-menu-more-item-btn').forEach(moreButton => {
        moreButton.setAttribute('aria-expanded', 'false');
      });
    }
  });

  ['closeCustomMenuBtn', 'cancelCustomMenuBtn'].forEach(id =>
    document.getElementById(id)?.addEventListener('click', hideCustomModal)
  );
  customBackdrop?.addEventListener('click', event => {
    if (event.target === customBackdrop) hideCustomModal();
  });
  customType?.addEventListener('change', updateCustomForm);
  customScope?.addEventListener('change', updateCustomForm);

  customForm?.addEventListener('submit', async event => {
    event.preventDefault();
    customMessage.textContent = '';
    const formData = new FormData(customForm);
    const payload = Object.fromEntries(formData.entries());
    const isEditing = editingMenuId !== null;
    if (isEditing) {
      const existingMenu = customMenus.find(menu => Number(menu.id) === Number(editingMenuId));
      payload.menu_type = existingMenu?.menu_type || 'folder';
      payload.target_url = payload.menu_type === 'link' ? (payload.target_url || '').trim() : null;
    } else {
      payload.target_url = payload.menu_type === 'link' ? (payload.target_url || '').trim() : null;
    }
    try {
      const response = await fetch(isEditing ? `/api/sidebar/update/${editingMenuId}` : '/api/sidebar/add', {
        method: isEditing ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || 'Gagal menyimpan menu.');
      await loadCustomMenus();
      hideCustomModal();
    } catch (error) {
      customMessage.textContent = error.message;
    }
  });

  const nav = document.getElementById('sidebarNav');
  nav?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const actions = {
      procedure: () => window.loadProcedureList?.(),
      forms: () => window.loadFormList?.(),
      planning: () => window.loadPlanningCalendar?.(),
      orgchart: () => window.loadOrgChart?.(),
      joinrequests: () => window.loadJoinRequestsPanel?.(),
      members: () => window.loadCompanyMembers?.(),
      departments: () => window.loadDepartmentPanel?.(),
      searchcompany: () => window.loadSearchCompanyModule?.(),
      companyinfo: () => window.loadSyarikatInfo?.()
    };
    actions[button.dataset.action]?.();
    nav.querySelectorAll('.sidebar-link').forEach(item => item.classList.remove('active'));
    button.classList.add('active');
  });

  function addNavItem(containerId, label, icon, action) {
    const container = document.getElementById(containerId);
    if (!container) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'sidebar-link';
    button.dataset.action = action;
    button.title = label;
    button.innerHTML = `<span class="nav-icon">${icon}</span><span class="nav-label"></span>`;
    button.querySelector('.nav-label').textContent = label;
    container.appendChild(button);
  }

  window.addEventListener('DOMContentLoaded', () => {
    fetch('/api/check-user')
      .then(res => {
        if (!res.ok) throw new Error('Sesi tamat');
        return res.json();
      })
      .then(async data => {
        const user = data.user || {};
        currentUser = user;
        if (user.is_admin && user.company_id) { const companyOption = document.createElement('option'); companyOption.value='company'; companyOption.textContent='Company – Semua ahli syarikat'; customScope?.appendChild(companyOption); }
        const name = user.fullname || 'Pengguna';
        const nameEl = document.getElementById('user-name');
        const roleEl = document.getElementById('user-role');
        const avatar = document.getElementById('sidebarAvatar');
        const company = document.getElementById('user-company');
        const department = document.getElementById('user-department');

        if (nameEl) nameEl.textContent = name;
        if (roleEl) roleEl.textContent = user.is_admin ? 'Administrator' : 'Pengguna';
        if (avatar) {
          const safePicture = String(user.profile_picture || '').replace(/[&<>\"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',"'":'&#39;'}[ch]));
          const safeName = name.replace(/[&<>\"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',"'":'&#39;'}[ch]));
          avatar.innerHTML = user.profile_picture ? `<img src="${safePicture}" alt="${safeName}">` : safeName.trim().charAt(0).toUpperCase();
        }
        window.isAdmin = user.is_admin;
        window.companyId = user.company_id;

        if (user.company_id) {
          if (company) {
            company.textContent = user.company_name || 'Syarikat';
            company.title = user.company_name || 'Syarikat';
          }
          if (department) department.textContent = `Jabatan: ${user.department_name || 'Tiada'}`;
          addNavItem('companyNavItems', 'Maklumat Syarikat', '▦', 'companyinfo');
          addNavItem('companyNavItems', 'Carta Organisasi', '⌘', 'orgchart');
          if (user.is_admin) {
            const label = document.createElement('div');
            label.className = 'nav-group-label';
            label.textContent = 'ADMINISTRATION';
            document.getElementById('adminNavItems')?.appendChild(label);
            addNavItem('adminNavItems', 'Permintaan Sertai', '⇩', 'joinrequests');
            addNavItem('adminNavItems', 'Ahli Syarikat', '♧', 'members');
            addNavItem('adminNavItems', 'Jabatan', '▱', 'departments');
          }
        } else {
          if (company) company.textContent = 'Belum menyertai syarikat';
          if (department) department.textContent = 'Jabatan: -';
          addNavItem('companyNavItems', 'Cari Syarikat', '⌕', 'searchcompany');
        }

        // Load user-created custom menus without changing System Menu.
        try { await loadCustomMenus(); } catch (error) { console.warn(error); }

        // Keep the existing default landing behaviour.
        if (typeof window.loadPlanningCalendar === 'function') window.loadPlanningCalendar();
      })
      .catch(() => {
        console.warn('Sesi tamat, redirect ke login.');
        window.location.href = '/';
      });
  });
})();

function toggleDropdown() {
  const menu = document.getElementById('dropdownMenu');
  if (menu) menu.style.display = menu.style.display === 'block' ? 'none' : 'block';
}

function logout() {
  fetch('/api/logout', { method: 'POST' }).finally(() => { window.location.href = '/'; });
}
