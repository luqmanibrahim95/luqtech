// LUQTECH User Profile 2.0
(() => {
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  }[ch]));
  const formatDateForInput = value => {
    if (!value) return '';
    const raw = String(value).slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : '';
  };
  const initials = name => String(name || 'U').trim().split(/\s+/).slice(0,2).map(x => x[0] || '').join('').toUpperCase();
  const userIdLabel = (id, existingId) => {
    if (existingId && /^LQT-\d+$/i.test(String(existingId))) return String(existingId).toUpperCase();
    return id !== undefined && id !== null && id !== '' ? `LQT-${String(id).padStart(6, '0')}` : 'Not available';
  };
  const avatarMarkup = (name, picture, sizeClass='') => picture
    ? `<img class="profile-avatar-image ${sizeClass}" src="${escapeHtml(picture)}" alt="${escapeHtml(name)}">`
    : `<span class="profile-avatar-fallback ${sizeClass}">${escapeHtml(initials(name))}</span>`;

  // Bind before checking cached failures; preserve the avatar edit control.
  function bindAvatarFallback(image, name, sizeClass = '') {
    if (!image) return;
    const fallback = () => {
      if (sizeClass) image.outerHTML = avatarMarkup(name, '', sizeClass);
      else if (image.parentElement) image.parentElement.textContent = initials(name);
    };
    image.addEventListener('error', fallback, { once: true });
    if (image.complete && !image.naturalWidth) fallback();
  }

  window.openProfile = async function () {
    const panel = document.querySelector('.center-panel');
    if (!panel) return;
    panel.innerHTML = '<div class="profile-loading"><span class="profile-spinner"></span> Loading profile...</div>';
    try {
      // Profile endpoint provides editable fields; check-user is the same trusted
      // identity source already used by the dashboard sidebar. Merge both contracts.
      const [profileResponse, identityResponse] = await Promise.all([
        fetch('/api/profile'),
        fetch('/api/check-user')
      ]);
      const [profileResult, identityResult] = await Promise.all([
        profileResponse.json(),
        identityResponse.json()
      ]);
      if (!panel.isConnected) return;
      if (!profileResponse.ok || !profileResult.success) {
        throw new Error(profileResult.message || 'Tidak dapat memuatkan profil.');
      }

      const profile = profileResult.profile || {};
      const identity = identityResult.user || {};
      const mergedProfile = {
        ...profile,
        id: profile.id ?? identity.id,
        fullname: profile.fullname || identity.fullname || '',
        email: profile.email || identity.email || '',
        is_admin: profile.is_admin ?? identity.is_admin ?? false,
        is_primary: identity.is_primary === true,
        company_id: profile.company_id ?? identity.company_id ?? null,
        company_name: profile.company_name || identity.company_name || '',
        department_name: profile.department_name || identity.department_name || '',
        profile_picture: profile.profile_picture || identity.profile_picture || null,
        status: profile.status || identity.status || 'inactive',
        email_verified: profile.email_verified ?? identity.email_verified ?? false
      };
      renderProfile(panel, mergedProfile, identityResponse.ok && String(mergedProfile.id) === String(identity.id) ? identityResult.session?.sessionMarker : null);
      if (mergedProfile.company_id) window.luqCustomFields?.mountProfile(panel.querySelector('.cf-profile'));
    } catch (error) {
      if (!panel.isConnected) return;
      panel.innerHTML = `<div class="profile-error"><strong>Profile unavailable</strong><p>${escapeHtml(error.message)}</p><button type="button" class="profile-btn profile-btn-secondary" onclick="location.reload()">Refresh</button></div>`;
    }
  };

  function renderProfile(panel, profile, sessionMarker) {
    const name = profile.fullname ||
      `${profile.first_name || ''} ${profile.last_name || ''}`.trim() ||
      'Luqtech User';
    const picture = profile.profile_picture || '';
    const active = String(profile.status || '').toLowerCase() === 'active';
    const verified = Number(profile.email_verified) === 1;
    const completionFields = [
      profile.first_name, profile.last_name, profile.email, profile.phone,
      profile.birthdate, profile.address, profile.position, picture
    ];
    const completion = Math.round(completionFields.filter(value => String(value || '').trim()).length / completionFields.length * 100);
    const companyName = profile.company_name || 'Belum menyertai syarikat';
    const department = profile.department_name || 'Belum ditetapkan';
    const orgPosition = profile.org_position || 'Belum ditetapkan';

    panel.innerHTML = `
      <div class="profile-page">
        <div class="profile-page-heading">
          <div><span class="profile-eyebrow">ACCOUNT CENTRE</span><h1>My Profile</h1><p>Manage your personal information and account settings.</p></div>
          <span class="profile-status ${active ? 'is-active' : 'is-inactive'}"><i></i>${active ? 'Active account' : 'Inactive account'}</span>
        </div>

        <section class="profile-hero">
          <div class="profile-hero-main">
            <div class="profile-avatar-wrap" id="profileAvatarWrap">
              ${avatarMarkup(name, picture, 'profile-avatar-large')}
              <label class="profile-avatar-edit" title="Change profile picture" aria-label="Change profile picture">
                <input type="file" id="profileAvatarInput" accept="image/png,image/jpeg,image/webp">
                <span>✎</span>
              </label>
            </div>
            <div class="profile-hero-copy">
              <h2>${escapeHtml(name)}</h2>
              <p>${escapeHtml(orgPosition)}${profile.is_primary ? ' · Primary Administrator' : profile.is_admin ? ' · Administrator' : ''}</p>
              <div class="profile-hero-meta"><span>${escapeHtml(companyName)}</span><span>${escapeHtml(department)}</span></div>
            </div>
          </div>
          <div class="profile-user-id">
            <span>LUQTECH USER ID</span>
            <strong id="profileUserId">${escapeHtml(userIdLabel(profile.id, profile.user_id))}</strong>
            <button type="button" class="profile-copy-id" id="profileCopyId" title="Copy User ID">▢ Copy ID</button>
          </div>
        </section>

        <div class="profile-completion-card">
          <div class="profile-completion-copy"><div><strong>Profile completion</strong><span>${completion}% complete</span></div><p>Lengkapkan maklumat untuk memudahkan pengenalan pengguna dalam organisasi.</p></div>
          <div class="profile-progress"><span style="width:${completion}%"></span></div>
        </div>

        <nav class="profile-tabs" aria-label="Profile sections">
          <button type="button" class="profile-tab is-current" data-profile-tab="details">Personal & Company</button>
          <button type="button" class="profile-tab" data-profile-tab="security">Account Security</button>
          <button type="button" class="profile-tab" data-profile-tab="signature">My Signature</button>
          <button type="button" class="profile-tab" data-profile-tab="directory">User Directory</button>
        </nav>

        <section class="profile-tab-panel is-current" data-profile-panel="details">
          <form id="profileForm" class="profile-card">
            <div class="profile-card-heading"><div><h3>Personal Information</h3><p>Maklumat peribadi yang boleh dikemaskini oleh anda.</p></div><span class="profile-card-icon">♙</span></div>
            <div class="profile-form-grid">
              <label class="profile-field"><span>Full Name</span><input value="${escapeHtml(name)}" readonly><small>Nama akaun dikawal oleh sistem.</small></label>
              <label class="profile-field"><span>Email Address</span><input type="email" value="${escapeHtml(profile.email || '')}" readonly><small>Email tidak boleh diubah di halaman ini.</small></label>
              <label class="profile-field"><span>Phone Number</span><input name="phone" maxlength="50" value="${escapeHtml(profile.phone || '')}" placeholder="+60 12-345 6789"></label>
              <label class="profile-field"><span>Date of Birth</span><input name="birthdate" type="date" value="${formatDateForInput(profile.birthdate)}"></label>
              <label class="profile-field profile-field-wide"><span>Address</span><textarea name="address" rows="3" maxlength="1000" placeholder="Enter your address">${escapeHtml(profile.address || '')}</textarea></label>
              <label class="profile-field"><span>Position / Job Title</span><input name="position" maxlength="100" value="${escapeHtml(profile.position || '')}" placeholder="e.g. Design Engineer"></label>
            </div>
            <div class="profile-form-footer"><span class="profile-inline-message" id="profileSaveMessage" role="status"></span><button type="submit" class="profile-btn profile-btn-primary">Save Changes</button></div>
          </form>

          <section class="profile-card">
            <div class="profile-card-heading"><div><h3>Company Information</h3><p>Maklumat organisasi yang dikaitkan dengan akaun anda.</p></div><span class="profile-card-icon">▦</span></div>
            <div class="profile-info-grid">
              <div><span>Company</span><strong>${escapeHtml(companyName)}</strong></div>
              <div><span>Department</span><strong>${escapeHtml(department)}</strong></div>
              <div><span>Organisation Position</span><strong>${escapeHtml(orgPosition)}</strong></div>
              <div><span>Account Role</span><strong>${profile.is_primary ? 'Primary Administrator' : profile.is_admin ? 'Administrator' : 'User'}</strong></div>
            </div>
            <div class="cf-profile"></div>
            <p class="profile-note">Department, organisation position dan role dipaparkan daripada rekod syarikat. Perubahan struktur organisasi perlu dibuat melalui modul Management.</p>
          </section>
        </section>

        <section class="profile-tab-panel" data-profile-panel="security" hidden>
          <div class="profile-security-grid">
            <section class="profile-card">
              <div class="profile-card-heading"><div><h3>Account Security</h3><p>Status keselamatan akaun anda.</p></div><span class="profile-card-icon">♢</span></div>
              <div class="profile-security-status">
                <div><span>Email verification</span><strong class="${verified ? 'profile-good' : 'profile-warning'}">${verified ? 'Verified' : 'Not verified'}</strong></div>
                <div><span>Account status</span><strong class="${active ? 'profile-good' : 'profile-warning'}">${active ? 'Active' : 'Inactive'}</strong></div>
                <div><span>Unique User ID</span><strong>${escapeHtml(userIdLabel(profile.id, profile.user_id))}</strong></div>
              </div>
            </section>
            <form id="profilePasswordForm" class="profile-card">
              <div class="profile-card-heading"><div><h3>Change Password</h3><p>Password baharu mestilah sekurang-kurangnya 10 aksara.</p></div><span class="profile-card-icon">⌑</span></div>
              <label class="profile-field"><span>Current Password</span><input type="password" name="current_password" autocomplete="current-password" required></label>
              <label class="profile-field"><span>New Password</span><input type="password" name="new_password" minlength="10" autocomplete="new-password" required></label>
              <label class="profile-field"><span>Confirm New Password</span><input type="password" name="confirm_password" minlength="10" autocomplete="new-password" required></label>
              <div class="profile-form-footer"><span class="profile-inline-message" id="passwordMessage" role="status"></span><button type="submit" class="profile-btn profile-btn-primary">Update Password</button></div>
              <p class="profile-note">Selepas password ditukar, anda akan dilog keluar dan perlu login semula menggunakan password baharu.</p>
            </form>
          </div>
        </section>

        <section class="profile-tab-panel" data-profile-panel="signature" hidden>
          <div class="profile-signature"></div>
        </section>

        <section class="profile-tab-panel" data-profile-panel="directory" hidden>
          <section class="profile-card">
            <div class="profile-card-heading"><div><h3>Company User Directory</h3><p>Cari rakan sekerja menggunakan User ID, nama atau email.</p></div><span class="profile-card-icon">⌕</span></div>
            <div class="profile-directory-search"><span>⌕</span><input type="search" id="profileDirectorySearch" placeholder="Search e.g. LQT-000012, name or email..." autocomplete="off"><kbd>Enter</kbd></div>
            <p class="profile-note">Carian hanya memaparkan pengguna aktif dan telah mengesahkan email dalam syarikat yang sama.</p>
            <div id="profileDirectoryResults" class="profile-directory-results"><div class="profile-directory-empty">Taip sekurang-kurangnya 2 aksara untuk mencari pengguna.</div></div>
          </section>
        </section>
      </div>
    `;

    bindAvatarFallback(panel.querySelector("#profileAvatarWrap img"), name, "profile-avatar-large");
    bindProfileEvents(profile);
    window.LuqtechProfileSignature?.mount(panel.querySelector('.profile-signature'), panel.querySelector('[data-profile-tab=signature]'), sessionMarker);
    updateSidebarAvatar(name, picture);
  }

  function updateSidebarAvatar(name, picture) {
    const avatar = document.getElementById('sidebarAvatar');
    if (!avatar) return;
    avatar.innerHTML = picture
      ? `<img src="${escapeHtml(picture)}" alt="${escapeHtml(name)}">`
      : escapeHtml(initials(name));
    bindAvatarFallback(avatar.querySelector("img"), name);
  }

  function bindProfileEvents(profile) {
    document.querySelectorAll('[data-profile-tab]').forEach(button => {
      button.addEventListener('click', () => {
        document.querySelectorAll('[data-profile-tab]').forEach(item => item.classList.toggle('is-current', item === button));
        document.querySelectorAll('[data-profile-panel]').forEach(panel => {
          const active = panel.dataset.profilePanel === button.dataset.profileTab;
          panel.hidden = !active;
          panel.classList.toggle('is-current', active);
        });
      });
    });

    document.getElementById('profileCopyId').addEventListener('click', async () => {
      const value = userIdLabel(profile.id, profile.user_id);
      try {
        await navigator.clipboard.writeText(value);
        document.getElementById('profileCopyId').textContent = '✓ Copied';
      } catch (_) {
        const helper = document.createElement('textarea'); helper.value = value; document.body.appendChild(helper);
        helper.select(); document.execCommand('copy'); helper.remove();
        document.getElementById('profileCopyId').textContent = '✓ Copied';
      }
    });

    document.getElementById('profileForm').addEventListener('submit', async event => {
      event.preventDefault();
      const button = event.currentTarget.querySelector('button[type="submit"]');
      const message = document.getElementById('profileSaveMessage');
      button.disabled = true; button.textContent = 'Saving...'; message.textContent = '';
      try {
        const data = Object.fromEntries(new FormData(event.currentTarget).entries());
        const response = await fetch('/api/update-profile', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data) });
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error(result.message || 'Gagal menyimpan profil.');
        message.textContent = '✓ Profile updated successfully.'; message.className = 'profile-inline-message is-success';
      } catch (error) {
        message.textContent = error.message; message.className = 'profile-inline-message is-error';
      } finally { button.disabled = false; button.textContent = 'Save Changes'; }
    });

    document.getElementById('profileAvatarInput').addEventListener('change', async event => {
      const file = event.target.files?.[0];
      if (!file) return;
      if (file.size > 3 * 1024 * 1024) { alert('Saiz gambar maksimum ialah 3 MB.'); event.target.value=''; return; }
      const data = new FormData(); data.append('avatar', file);
      const label = document.querySelector('.profile-avatar-edit'); label.classList.add('is-uploading');
      try {
        const response = await fetch('/api/profile/avatar', {
          method: 'POST',
          body: data,
          credentials: 'same-origin',
          headers: { 'Accept': 'application/json' }
        });
        const responseText = await response.text();
        let result;
        try {
          result = responseText ? JSON.parse(responseText) : {};
        } catch (_) {
          const preview = responseText.replace(/<[^>]*>/g, ' ').replace(/\\s+/g, ' ').trim().slice(0, 220);
          throw new Error(
            `Server returned an unexpected HTML response (HTTP ${response.status}). ` +
            `Semak endpoint /api/profile/avatar dan terminal Node.js. ` +
            (preview ? `Server response: ${preview}` : 'Tiada butiran respons.')
          );
        }
        if (!response.ok || !result.success) {
          throw new Error(result.message || `Upload gambar gagal (HTTP ${response.status}).`);
        }
        const nextUrl = `${result.profile_picture}?v=${Date.now()}`;
        const img = panel.querySelector('#profileAvatarWrap .profile-avatar-image, #profileAvatarWrap .profile-avatar-fallback');
        const newMarkup = avatarMarkup(`${profile.first_name || ''} ${profile.last_name || ''}`, nextUrl, 'profile-avatar-large');
        if (img) img.outerHTML = newMarkup;
        const name = `${profile.first_name || ''} ${profile.last_name || ''}`.trim();
        bindAvatarFallback(panel.querySelector("#profileAvatarWrap img"), name, "profile-avatar-large");
        updateSidebarAvatar(name, nextUrl);
        profile.profile_picture = result.profile_picture;
       } catch (error) {
        console.error('Profile picture upload failed:', error);
        alert(error.message || 'Upload gambar gagal. Sila semak terminal Node.js.');
      }
      finally { label.classList.remove('is-uploading'); event.target.value=''; }
    });

    document.getElementById('profilePasswordForm').addEventListener('submit', async event => {
      event.preventDefault();
      const form = event.currentTarget;
      const message = document.getElementById('passwordMessage');
      const data = Object.fromEntries(new FormData(form).entries());
      if (data.new_password !== data.confirm_password) {
        message.textContent = 'Password baharu tidak sepadan.'; message.className = 'profile-inline-message is-error'; return;
      }
      const button = form.querySelector('button[type="submit"]');
      button.disabled = true; button.textContent = 'Updating...';
      try {
        const response = await fetch('/api/profile/change-password', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data) });
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error(result.message || 'Gagal menukar password.');
        alert(result.message);
        location.href = '/';
      } catch (error) {
        message.textContent = error.message; message.className = 'profile-inline-message is-error';
        button.disabled = false; button.textContent = 'Update Password';
      }
    });

    const search = document.getElementById('profileDirectorySearch');
    let searchTimer = null;
    let searchSequence = 0;
    const results = document.getElementById('profileDirectoryResults');
    const runSearch = async () => {
      const query = search.value.trim();
      const sequence = ++searchSequence;
      if (query.length < 2) {
        results.innerHTML = '<div class="profile-directory-empty">Taip sekurang-kurangnya 2 aksara untuk mencari pengguna.</div>';
        return;
      }
      results.innerHTML = '<div class="profile-directory-empty">Searching company directory...</div>';
      try {
        const response = await fetch(`/api/users/directory?q=${encodeURIComponent(query)}`);
        const result = await response.json();
        if (sequence !== searchSequence) return;
        if (!response.ok || !result.success) throw new Error(result.message || 'Carian gagal.');
        results.innerHTML = result.users.length ? result.users.map(user => `
          <article class="profile-directory-item">
            <div class="profile-directory-avatar">${user.profile_picture ? `<img src="${escapeHtml(user.profile_picture)}" alt="">` : escapeHtml(initials(user.fullname))}</div>
            <div class="profile-directory-person"><strong>${escapeHtml(user.fullname)}</strong><span>${escapeHtml(user.position || (user.is_admin ? 'Administrator' : 'Company Member'))} · ${escapeHtml(user.department_name || 'Department not assigned')}</span><small>${escapeHtml(user.email)}</small></div>
            <div class="profile-directory-id"><strong>${escapeHtml(user.user_id)}</strong><button type="button" data-copy-directory-id="${escapeHtml(user.user_id)}">Copy ID</button></div>
          </article>`).join('') : '<div class="profile-directory-empty">Tiada pengguna dijumpai.</div>';
        results.querySelectorAll('.profile-directory-item').forEach(item => {
          bindAvatarFallback(item.querySelector('.profile-directory-avatar img'), item.querySelector('.profile-directory-person strong')?.textContent);
        });
        results.querySelectorAll('[data-copy-directory-id]').forEach(button => button.addEventListener('click', async () => {
          try { await navigator.clipboard.writeText(button.dataset.copyDirectoryId); button.textContent = 'Copied'; }
          catch (_) { button.textContent = button.dataset.copyDirectoryId; }
        }));
      } catch (error) {
        if (sequence === searchSequence) results.innerHTML = `<div class="profile-directory-empty is-error">${escapeHtml(error.message)}</div>`;
      }
    };
    search.addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(runSearch, 250); });
    search.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); clearTimeout(searchTimer); runSearch(); } });
  }
})();
