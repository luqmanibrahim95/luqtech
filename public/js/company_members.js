/* LUQTECH Company Members Management */
function companyMembersEscape(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));
}

async function companyMembersFetchJson(url, options = {}) {
  const response = await fetch(url, { credentials: 'same-origin', ...options });
  const raw = await response.text();
  let data;
  try { data = raw ? JSON.parse(raw) : {}; }
  catch {
    throw new Error(`Respons server tidak sah (HTTP ${response.status}).`);
  }
  if (!response.ok) throw new Error(data.message || `Permintaan gagal (HTTP ${response.status}).`);
  return data;
}

async function getDepartments() {
  try {
    const data = await companyMembersFetchJson('/api/departments');
    return Array.isArray(data.departments) ? data.departments : [];
  } catch (err) {
    console.error('Gagal ambil jabatan:', err);
    return [];
  }
}

async function loadCompanyMembers() {
  const panel = document.querySelector('.center-panel');
  if (!panel) return;
  panel.innerHTML = `
    <section class="cm-page">
      <div class="cm-loading"><span class="cm-spinner"></span><span>Memuatkan ahli syarikat...</span></div>
    </section>`;

  try {
    const [userData, departments, membersData, roleData] = await Promise.all([
      companyMembersFetchJson('/api/check-user'),
      getDepartments(),
      companyMembersFetchJson('/api/org-chart/company-members'),
      companyMembersFetchJson('/api/company-roles')
    ]);
    if (!panel.isConnected) return;
    if (!userData.user) throw new Error('Maklumat pengguna tidak dijumpai. Sila log masuk semula.');
    if (!membersData.success) throw new Error(membersData.message || 'Gagal mengambil senarai ahli.');

    const currentUser = userData.user;
    const members = Array.isArray(membersData.members) ? membersData.members : [];
    renderCompanyMembers(members.map(m=>({...m,is_primary:String(m.id)===String(roleData.primary_id)})), departments, currentUser);
  } catch (err) {
    if (!panel.isConnected) return;
    console.error('Load company members failed:', err);
    panel.innerHTML = `
      <section class="cm-page">
        <div class="cm-error">
          <div class="cm-error-icon">!</div>
          <h2>Tidak dapat memuatkan ahli syarikat</h2>
          <p>${companyMembersEscape(err.message || 'Ralat tidak dijangka.')}</p>
          <button class="cm-btn cm-btn-primary" type="button" onclick="loadCompanyMembers()">Cuba Lagi</button>
        </div>
      </section>`;
    if (/sesi|log masuk/i.test(err.message || '')) {
      setTimeout(() => { if(panel.isConnected) window.location.href = '/'; }, 1800);
    }
  }
}

function renderCompanyMembers(members, departments, currentUser) {
  const panel = document.querySelector('.center-panel');
  if (!panel) return;

  const adminCount = members.filter(m => m.is_admin === true || m.is_admin === 1 || m.is_admin === '1').length;
  const staffCount = members.length - adminCount;
  const selfId = String(currentUser.id);

  const cards = members.map(member => {
    const id = Number(member.id);
    const isSelf = String(member.id) === selfId;
    const isAdmin = member.is_admin === true || member.is_admin === 1 || member.is_admin === '1';
    const name = member.fullname || [member.first_name, member.last_name].filter(Boolean).join(' ') || 'Pengguna';
    const safeName = companyMembersEscape(name);
    const safeEmail = companyMembersEscape(member.email || 'Tiada email');
    const initials = companyMembersEscape(name.trim().split(/\s+/).slice(0, 2).map(part => part[0] || '').join('').toUpperCase() || 'U');

    const departmentOptions = [
      `<option value="">Belum ditetapkan</option>`,
      ...departments.map(dept => `<option value="${Number(dept.id)}" ${String(dept.id) === String(member.department_id) ? 'selected' : ''}>${companyMembersEscape(dept.name)}</option>`)
    ].join('');

    const parentOptions = [
      `<option value="NONE">Tiada</option>`,
      `<option value="ROOT">Higher Authority</option>`,
      ...members.map(other => {
        const selected = String(member.parent_user_id) === String(other.id) ? 'selected' : '';
        const disabled = String(other.id) === String(member.id) ? 'disabled' : '';
        return `<option value="${Number(other.id)}" ${selected} ${disabled}>${companyMembersEscape(other.fullname || 'Pengguna')}</option>`;
      })
    ].join('');

    const roleTag = member.is_primary ? '<span class="cm-role cm-role-admin">Primary Administrator</span>' : isAdmin
      ? '<span class="cm-role cm-role-admin">Administrator</span>'
      : '<span class="cm-role cm-role-staff">User</span>';

    const canPromote=currentUser.is_primary&&!isAdmin&&!isSelf;
    const canDemote=currentUser.is_primary&&isAdmin&&!member.is_primary&&!isSelf;
    const canRemove=Number(currentUser.is_admin)===1&&!isAdmin&&!isSelf;
    const actions = isSelf?'<span class="cm-self-label">You</span>':[
      canPromote?`<button class="cm-btn cm-btn-secondary" type="button" onclick="promoteToAdmin(${id})">↑ Promote to Admin</button>`:'',
      canDemote?`<button class="cm-btn cm-btn-secondary" type="button" onclick="demoteAdmin(${id})">↓ Demote to User</button>`:'',
      canRemove?`<button class="cm-btn cm-btn-danger-ghost" type="button" onclick="removeMember(${id})" title="Remove user">×</button>`:''
    ].join('');

    const searchText = companyMembersEscape(`${name} ${member.email || ''} ${member.position || ''} ${member.department_name || ''} ${member.id}`.toLowerCase());

    return `
      <article class="cm-member-card" data-member-card data-role="${isAdmin ? 'admin' : 'staff'}" data-search="${searchText}">
        <div class="cm-member-top">
          <div class="cm-member-identity">
            <div class="cm-avatar" data-cm-avatar-id="${id}">${initials}</div>
            <div class="cm-member-copy">
              <div class="cm-member-name-row"><h3>${safeName}</h3>${roleTag}</div>
              <p>${safeEmail}</p>
              <span class="cm-member-id">User ID · ${Number.isFinite(id) ? `LQT-${String(id).padStart(6, '0')}` : '—'}</span>
            </div>
          </div>
          <div class="cm-member-actions">${actions}</div>
        </div>

        <div class="cm-member-fields">
          <label class="cm-field">
            <span>Position / Job Title</span>
            <input type="text" id="position_${id}" value="${companyMembersEscape(member.position || '')}" placeholder="Contoh: Engineering Manager" maxlength="120">
          </label>
          <label class="cm-field">
            <span>Department</span>
            <select id="department_${id}">${departmentOptions}</select>
          </label>
          <label class="cm-field cm-field-wide">
            <span>Reports To</span>
            <select id="parent_${id}">${parentOptions}</select>
          </label>
        </div>
        <div class="cm-card-footer">
          <span class="cm-save-feedback" id="member_feedback_${id}" aria-live="polite"></span>
          <button class="cm-btn cm-btn-primary" type="button" onclick="saveOrgInfo(${id})">
            <span aria-hidden="true">✓</span> Save Changes
          </button>
        </div>
      </article>`;
  }).join('');

  panel.innerHTML = `
    <section class="cm-page">
      <header class="cm-page-header">
        <div>
          <div class="cm-eyebrow">COMPANY ADMINISTRATION</div>
          <h1>Company Members</h1>
          <p>Manage your company users, roles and organisation reporting structure.</p>
        </div>
        <div class="cm-header-mark" aria-hidden="true">♧</div>
      </header>

      <div class="cm-stats">
        <div class="cm-stat-card"><span class="cm-stat-icon cm-stat-blue">♙</span><div><strong>${members.length}</strong><span>Total Members</span></div></div>
        <div class="cm-stat-card"><span class="cm-stat-icon cm-stat-purple">⚙</span><div><strong>${adminCount}</strong><span>Administrators</span></div></div>
        <div class="cm-stat-card"><span class="cm-stat-icon cm-stat-green">♧</span><div><strong>${staffCount}</strong><span>Users</span></div></div>
      </div>

      <div class="cm-toolbar">
        <div class="cm-search-wrap"><span aria-hidden="true">⌕</span><input id="cmMemberSearch" type="search" placeholder="Search by name, email, User ID, position..." autocomplete="off"></div>
        <select id="cmRoleFilter" class="cm-filter" aria-label="Filter by role">
          <option value="all">All roles</option><option value="admin">Administrators</option><option value="staff">Users</option>
        </select>
        <span class="cm-results-count" id="cmResultsCount">${members.length} members</span>
      </div>

      <div class="cm-list-heading"><div><h2>Member Directory</h2><p>Update job title, department and reporting manager.</p></div><span>${members.length} ${members.length === 1 ? 'member' : 'members'}</span></div>
      <div class="cm-member-list" id="cmMemberList">
        ${cards || '<div class="cm-empty"><div>♧</div><h3>No members found</h3><p>There are currently no members in this company.</p></div>'}
      </div>
      <div class="cm-no-results" id="cmNoResults" hidden><strong>No matching members</strong><span>Try another name, email or filter.</span></div>
    </section>`;

  // Reuse the profile picture returned by the company-scoped member API.
  const memberById = new Map(members.map(member => [String(Number(member.id)), member]));
  panel.querySelectorAll('[data-cm-avatar-id]').forEach(avatar => {
    const picture = memberById.get(avatar.dataset.cmAvatarId)?.profile_picture;
    if (typeof picture !== 'string' || !picture.trim()) return;
    let url;
    try { url = new URL(picture, window.location.origin); } catch { return; }
    if (url.origin !== window.location.origin || !url.pathname.startsWith('/uploads/profiles/')) return;
    const img = document.createElement('img');
    img.alt = '';
    img.style.cssText = 'width:100%;height:100%;object-fit:cover;border-radius:inherit;display:block;';
    img.addEventListener('load', () => avatar.replaceChildren(img), { once: true });
    img.src = url.href;
  });

  const search = document.getElementById('cmMemberSearch');
  const filter = document.getElementById('cmRoleFilter');
  const applyFilter = () => {
    const term = (search.value || '').trim().toLowerCase();
    const role = filter.value;
    let visible = 0;
    document.querySelectorAll('[data-member-card]').forEach(card => {
      const match = (!term || card.dataset.search.includes(term)) && (role === 'all' || card.dataset.role === role);
      card.hidden = !match;
      if (match) visible++;
    });
    document.getElementById('cmResultsCount').textContent = `${visible} ${visible === 1 ? 'member' : 'members'}`;
    document.getElementById('cmNoResults').hidden = visible !== 0 || members.length === 0;
  };
  panel.querySelectorAll('select[id^="department_"]').forEach(n=>n.dataset.original=n.value);
  window.luqCustomFields?.mountMembers(members, departments);
  search.addEventListener('input', applyFilter);
  filter.addEventListener('change', applyFilter);
}

function setCompanyMemberFeedback(userId, message, isError = false) {
  const target = document.getElementById(`member_feedback_${userId}`);
  if (!target) return;
  target.textContent = message;
  target.classList.toggle('is-error', isError);
  target.classList.toggle('is-success', !isError);
}

async function removeMember(userId) {
  const panel = document.getElementById('mainContent');
  if (!confirm('Adakah anda pasti mahu keluarkan pengguna ini dari syarikat?')) return;
  try {
    const data = await companyMembersFetchJson('/api/remove-member', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user_id: userId })
    });
    if (!panel?.isConnected) return;
    if (data.success) {
      alert('Pengguna telah dikeluarkan.');
      if(panel?.isConnected) loadCompanyMembers();
    } else alert(data.message || 'Gagal keluarkan pengguna.');
  } catch (err) { if(panel?.isConnected) alert(err.message || 'Gagal keluarkan pengguna.'); }
}

async function promoteToAdmin(userId) {
  const panel = document.getElementById('mainContent');
  if (!confirm('Anda pasti mahu jadikan pengguna ini sebagai admin?')) return;
  try {
    const data = await companyMembersFetchJson('/api/promote-admin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user_id: userId })
    });
    if (!panel?.isConnected) return;
    if (data.success) {
      alert('Pengguna telah dijadikan admin.');
      if(panel?.isConnected) loadCompanyMembers();
    } else alert(data.message || 'Gagal naik taraf.');
  } catch (err) { if(panel?.isConnected) alert(err.message || 'Gagal naik taraf.'); }
}

async function saveOrgInfo(userId) {
  const panel = document.getElementById('mainContent');
  const positionEl = document.getElementById(`position_${userId}`);
  const departmentEl = document.getElementById(`department_${userId}`);
  const parentEl = document.getElementById(`parent_${userId}`);
  if (!positionEl || !departmentEl || !parentEl) return;

  const position = positionEl.value.trim();
  const departmentValue = departmentEl.value;
  let parentId = parentEl.value;

  const card=positionEl.closest('[data-member-card]');
  const saveButton=card.querySelector('.cm-card-footer button');
  if(saveButton.disabled)return;
  saveButton.disabled=true;
  let orgSaved=false;
  try {
    const custom=window.luqCustomFields?.prepare(card)||[];
    const departmentChanged=departmentValue!==departmentEl.dataset.original;
    if(departmentChanged || parentId==='NONE'){
      if(!confirm('Changing the department or reporting structure may change applicable custom fields. Save organisation information first, then review custom fields?'))return;
    }
    if (parentId === 'NONE') {
      const data = await companyMembersFetchJson('/api/org-chart/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: userId })
      });
      if (!data.success) throw new Error(data.message || 'Gagal padam dari carta.');
      orgSaved=true;
      if(panel?.isConnected) alert('Reporting structure removed. Review custom fields after reload; custom edits were not saved.');
      if(panel?.isConnected) loadCompanyMembers();
      return;
    }

    if (parentId === 'ROOT') parentId = null;
    const data = await companyMembersFetchJson('/api/org-chart/save-org-info', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        user_id: userId,
        position,
        department_id: departmentValue ? Number(departmentValue) : null,
        parent_user_id: parentId
      })
    });
    if (!data.success) throw new Error(data.message || 'Gagal simpan maklumat.');
    orgSaved=true;
    if(departmentChanged){if(panel?.isConnected) alert('Organisation saved. Review applicable custom fields after reload; custom edits were not saved.');if(panel?.isConnected) loadCompanyMembers();return;}
    await window.luqCustomFields?.save(userId,custom);
    if(panel?.isConnected) setCompanyMemberFeedback(userId, 'Changes saved successfully.');
  } catch (err) {
    console.error('Save company member failed:', err);
    if(panel?.isConnected) setCompanyMemberFeedback(userId, (orgSaved?'Organisation saved; custom information failed: ':'')+(err.message || 'Gagal menyimpan maklumat.'), true);
  } finally {saveButton.disabled=false;}
}

async function demoteAdmin(userId) {
  const panel = document.getElementById('mainContent');
  if (!confirm('Demote this administrator to User? Company documents will be retained. Folder handover may be required.')) return;
  try {
    await companyMembersFetchJson('/api/demote-admin', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({user_id:userId})});
    if(panel?.isConnected) alert('Administrator demoted to User.');
    if(panel?.isConnected) loadCompanyMembers();
  } catch(err) { if(panel?.isConnected) alert(err.message || 'Demotion failed.'); }
}
