/* LUQTECH Company Information
 * Reuses existing /api/company-info and company update endpoints.
 */
(() => {
  const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);

  const requestJson = async (url, options = {}) => {
    const response = await fetch(url, {
      credentials: 'same-origin',
      ...options,
      headers: { Accept: 'application/json', ...(options.headers || {}) }
    });
    const raw = await response.text();
    let result;
    try {
      result = raw ? JSON.parse(raw) : {};
    } catch {
      throw new Error(`Respons server tidak sah (HTTP ${response.status}).`);
    }
    if (!response.ok) throw new Error(result.message || `Permintaan gagal (HTTP ${response.status}).`);
    return result;
  };

  window.loadSyarikatInfo = async function loadSyarikatInfo() {
    const main = document.querySelector('.center-panel');
    if (!main) return;

    main.innerHTML = `
      <section class="company-info-page">
        <div class="company-info-loading"><span class="company-info-spinner"></span>Memuatkan maklumat syarikat...</div>
      </section>`;

    try {
      const data = await requestJson('/api/company-info');
      if (!main.isConnected) return;
      if (!data.success || !data.company) {
        throw new Error(data.message || 'Maklumat syarikat tidak dapat diperoleh.');
      }

      const { company, extraInfos = [] } = data;
      const isAdmin = Boolean(window.isAdmin);
      const companyName = company.company_name || 'Syarikat';
      const extraMarkup = extraInfos.length
        ? extraInfos.map((info) => `
            <article class="company-info-extra-card" data-id="${escapeHtml(info.id)}">
              <div class="company-info-extra-copy">
                <span>${escapeHtml(info.label)}</span>
                <strong class="company-info-extra-value">${escapeHtml(info.value)}</strong>
              </div>
              ${isAdmin ? `
                <div class="company-info-extra-actions">
                  <button type="button" class="company-info-icon-btn" data-extra-action="edit" title="Edit info" aria-label="Edit info">✎</button>
                  <button type="button" class="company-info-icon-btn is-danger" data-extra-action="delete" title="Padam info" aria-label="Padam info">×</button>
                </div>` : ''}
            </article>`).join('')
        : '<div class="company-info-empty">Belum ada info tambahan direkodkan.</div>';

      main.innerHTML = `
        <section class="company-info-page">
          <header class="company-info-heading">
            <div>
              <span class="company-info-eyebrow">ORGANISATION</span>
              <h1>Maklumat Syarikat</h1>
              <p>Profil rasmi dan maklumat hubungan organisasi anda.</p>
            </div>
            <span class="company-info-access ${isAdmin ? 'is-admin' : 'is-member'}">
              <span></span>${window.isPrimaryAdmin ? 'Primary Administrator' : isAdmin ? 'Administrator' : 'User'}
            </span>
          </header>

          <section class="company-info-hero">
            <div class="company-info-hero-icon">▦</div>
            <div class="company-info-hero-copy">
              <span>COMPANY PROFILE</span>
              <h2>${escapeHtml(companyName)}</h2>
              <p>${escapeHtml(company.about || 'Maklumat ringkas syarikat belum disediakan.')}</p>
            </div>
          </section>

          <section class="company-info-section">
            <div class="company-info-section-heading">
              <div><h2>Company Details</h2><p>Maklumat asas dan saluran perhubungan syarikat.</p></div>
              <span class="company-info-section-icon">▤</span>
            </div>
            <form id="companyInfoEditForm" class="company-info-card">
              <div class="company-info-fields">
                <label class="company-info-field">
                  <span>Company Name</span>
                  <input type="text" value="${escapeHtml(companyName)}" disabled>
                  <small>Nama syarikat diuruskan melalui pendaftaran syarikat.</small>
                </label>
                <label class="company-info-field">
                  <span>Email Address</span>
                  <input type="email" name="email" value="${escapeHtml(company.email || '')}" ${isAdmin ? '' : 'disabled'} placeholder="company@example.com">
                </label>
                <label class="company-info-field">
                  <span>Contact Number</span>
                  <input type="text" name="phone" value="${escapeHtml(company.phone || '')}" ${isAdmin ? '' : 'disabled'} placeholder="+60...">
                </label>
                <label class="company-info-field company-info-field-wide">
                  <span>Registered Address</span>
                  <textarea name="address" rows="3" ${isAdmin ? '' : 'disabled'} placeholder="Alamat syarikat">${escapeHtml(company.address || '')}</textarea>
                </label>
                <label class="company-info-field company-info-field-wide">
                  <span>About the Company</span>
                  <textarea name="about" rows="4" ${isAdmin ? '' : 'disabled'} placeholder="Penerangan ringkas syarikat">${escapeHtml(company.about || '')}</textarea>
                </label>
              </div>
              <div class="company-info-form-footer">
                <span id="companyInfoUpdateStatus" class="company-info-status">${isAdmin ? 'Perubahan hanya disimpan selepas menekan Save Changes.' : 'Paparan sahaja — hubungi Company Administrator untuk membuat perubahan.'}</span>
                ${isAdmin ? '<button class="company-info-btn company-info-btn-primary" type="submit">Save Changes</button>' : ''}
              </div>
            </form>
          </section>

          <section class="company-info-section">
            <div class="company-info-section-heading">
              <div><h2>Additional Information</h2><p>Maklumat tambahan yang dikongsi dengan ahli syarikat.</p></div>
              <span class="company-info-section-icon">＋</span>
            </div>
            <div class="company-info-extra-grid" id="companyInfoExtraList">${extraMarkup}</div>
            ${isAdmin ? `
              <form id="companyInfoAddForm" class="company-info-add-card">
                <div><h3>Add Information</h3><p>Tambah maklumat tambahan untuk rujukan semua ahli.</p></div>
                <div class="company-info-add-fields">
                  <label class="company-info-field"><span>Information Label</span><input name="label" required maxlength="100" placeholder="Contoh: Website"></label>
                  <label class="company-info-field"><span>Information Value</span><input name="value" required maxlength="500" placeholder="Contoh: www.company.com"></label>
                  <button class="company-info-btn company-info-btn-primary" type="submit">＋ Add Information</button>
                </div>
                <div id="companyInfoAddStatus" class="company-info-status"></div>
              </form>` : ''}
          </section>

          <section class="company-info-leave">
            <div><strong>Company Membership</strong><p>Keluar daripada syarikat akan menamatkan akses anda kepada ruang kerja syarikat ini.</p></div>
            <button type="button" id="companyInfoLeaveBtn" class="company-info-btn company-info-btn-danger">Leave Company</button>
          </section>
        </section>`;

      const editForm = document.getElementById('companyInfoEditForm');
      if (isAdmin && editForm) {
        editForm.addEventListener('submit', async (event) => {
          event.preventDefault();
          const status = document.getElementById('companyInfoUpdateStatus');
          const button = editForm.querySelector('button[type="submit"]');
          button.disabled = true;
          status.textContent = 'Saving changes...';
          status.className = 'company-info-status';
          try {
            const payload = Object.fromEntries(new FormData(editForm).entries());
            const result = await requestJson('/api/update-company', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payload)
            });
            status.textContent = result.message || 'Maklumat syarikat berjaya dikemaskini.';
            status.classList.add('is-success');
            if (main.isConnected) await window.loadSyarikatInfo();
          } catch (error) {
            status.textContent = error.message || 'Gagal menyimpan maklumat syarikat.';
            status.classList.add('is-error');
            button.disabled = false;
          }
        });
      }

      const addForm = document.getElementById('companyInfoAddForm');
      if (isAdmin && addForm) {
        addForm.addEventListener('submit', async (event) => {
          event.preventDefault();
          const status = document.getElementById('companyInfoAddStatus');
          const button = addForm.querySelector('button[type="submit"]');
          button.disabled = true;
          status.textContent = 'Adding information...';
          try {
            const payload = Object.fromEntries(new FormData(addForm).entries());
            await requestJson('/api/add-company-info', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payload)
            });
            if (main.isConnected) await window.loadSyarikatInfo();
          } catch (error) {
            status.textContent = error.message || 'Gagal menambah maklumat.';
            status.classList.add('is-error');
            button.disabled = false;
          }
        });
      }

      if (isAdmin) {
        document.getElementById('companyInfoExtraList')?.addEventListener('click', async (event) => {
          const button = event.target.closest('[data-extra-action]');
          if (!button) return;
          const card = button.closest('[data-id]');
          const id = card?.dataset.id;
          const label = card?.querySelector('.company-info-extra-copy span')?.textContent || 'info';
          const currentValue = card?.querySelector('.company-info-extra-value')?.textContent || '';
          if (!id) return;

          if (button.dataset.extraAction === 'edit') {
            const newValue = prompt(`Edit nilai untuk "${label}":`, currentValue);
            if (newValue === null) return;
            try {
              await requestJson('/api/update-company-info', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id, value: newValue })
              });
              if (main.isConnected) await window.loadSyarikatInfo();
            } catch (error) {
              alert(error.message || 'Gagal mengemaskini info.');
            }
          } else if (button.dataset.extraAction === 'delete' && confirm(`Padam "${label}"?`)) {
            try {
              await requestJson('/api/delete-company-info', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id })
              });
              if (main.isConnected) await window.loadSyarikatInfo();
            } catch (error) {
              alert(error.message || 'Gagal memadam info.');
            }
          }
        });
      }

      document.getElementById('companyInfoLeaveBtn')?.addEventListener('click', async () => {
        if (!confirm('Adakah anda pasti mahu keluar daripada syarikat ini?')) return;
        const button = document.getElementById('companyInfoLeaveBtn');
        button.disabled = true;
        try {
          const result = await requestJson('/api/leave-company', { method: 'POST' });
          if (!result.success) throw new Error(result.message || 'Gagal keluar daripada syarikat.');
          alert('Anda telah keluar daripada syarikat.');
          window.location.reload();
        } catch (error) {
          alert(error.message || 'Ralat semasa keluar daripada syarikat.');
          button.disabled = false;
        }
      });
    } catch (error) {
      if (!main.isConnected) return;
      console.error('Gagal memuatkan maklumat syarikat:', error);
      main.innerHTML = `
        <section class="company-info-page">
          <div class="company-info-error">
            <span>!</span><h2>Maklumat syarikat tidak dapat dimuatkan</h2>
            <p>${escapeHtml(error.message || 'Sila cuba lagi.')}</p>
            <button type="button" class="company-info-btn company-info-btn-secondary" id="companyInfoRetry">Try Again</button>
          </div>
        </section>`;
      document.getElementById('companyInfoRetry')?.addEventListener('click', window.loadSyarikatInfo);
    }
  };

  // Keep compatibility with the existing optional auto-load behaviour.
  document.addEventListener('DOMContentLoaded', () => {
    if (window.autoLoadCompanyInfo) window.loadSyarikatInfo();
  });
})();
