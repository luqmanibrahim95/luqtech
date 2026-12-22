(function () {
  'use strict';
  const STATUS = {
    disabled: ['Billing disabled', 'neutral'],
    none: ['Not subscribed', 'neutral'],
    pending_checkout: ['Checkout pending', 'warn'],
    active: ['Active', 'good'],
    trialing: ['Trialing', 'good'],
    incomplete: ['Payment incomplete', 'warn'],
    incomplete_expired: ['Checkout expired', 'neutral'],
    past_due: ['Past due', 'warn'],
    unpaid: ['Unpaid', 'warn'],
    paused: ['Paused', 'warn'],
    canceled: ['Cancelled', 'neutral']
  };

  function fmtDate(value) {
    if (!value) return '—';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '—' : new Intl.DateTimeFormat('en-MY', {
      day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kuala_Lumpur'
    }).format(date);
  }

  async function request(path, body) {
    const response = await fetch(path, body === undefined ? { cache: 'no-store' } : {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result.success === false) {
      throw Error(result.message || 'Billing service unavailable. Please try again.');
    }
    return result;
  }

  window.loadStripeBilling = function () {
    const root = document.getElementById('mainContent');
    if(window.canManageBilling!==true){root.textContent='Only selected billing administrators can manage billing.';return;}
    root.innerHTML = `<section class="sb-page">
      <header class="sb-head">
        <div><h1>Subscription &amp; Billing</h1><p>Manage your company's Luqtech subscription.</p></div>
        <span class="sb-test">Checking billing mode…</span>
      </header>
      <div class="sb-notice" role="status" hidden></div>
      <div class="sb-layout">
        <article class="sb-card sb-plan">
          <span class="sb-tag">COMPANY SUBSCRIPTION</span>
          <h2>Standard Plan</h2>
          <div class="sb-price">RM420<span>/ month</span></div>
          <p>One subscription for your company's Luqtech Management System.</p>
          <ul>
            <li>Engineering and quality management</li><li>Document management</li><li>Project planning</li>
            <li>Cloud hosting and automated backups</li><li>System maintenance and technical support</li>
          </ul>
          <button type="button" class="sb-primary" data-sb-action="subscribe" disabled>Subscribe</button>
        </article>
        <article class="sb-card sb-status-card">
          <div class="sb-status-top"><h2>Subscription details</h2><span class="sb-pill" data-status-pill>Loading…</span></div>
          <dl>
            <div><dt>Company</dt><dd data-sb="company">—</dd></div>
            <div><dt>Current plan</dt><dd data-sb="plan">—</dd></div>
            <div><dt>Current billing period</dt><dd data-sb="period">—</dd></div>
            <div><dt>Renewal / end date</dt><dd data-sb="renewal">—</dd></div>
            <div><dt>Last verified</dt><dd data-sb="last">—</dd></div>
          </dl>
          <div class="sb-actions">
            <button type="button" class="sb-secondary" data-sb-action="portal" disabled>Manage billing</button>
            <button type="button" class="sb-secondary" data-sb-action="refresh">Refresh status</button>
          </div>
          <p class="sb-detail" data-sb-access>Checking workspace access policy…</p>
        </article>
      </div>
      <article class="sb-card sb-pay">
        <h2>Billing access</h2><p>Only selected company administrators can manage payments and billing. Select at least one; two are recommended for continuity.</p>
        <button type="button" class="sb-secondary" data-sb-action="admins">Manage billing administrators</button>
        <div data-sb-admin-panel hidden style="margin-top:12px">
          <fieldset style="border:1px solid #dce2ea;border-radius:8px;padding:12px"><legend>Selected administrators</legend><div data-sb-admin-list></div></fieldset>
          <p data-sb-admin-message role="status"></p>
          <div class="sb-actions"><button type="button" class="sb-secondary" data-sb-action="save-admins" disabled>Save selection</button><button type="button" class="sb-secondary" data-sb-action="close-admins">Cancel</button></div>
        </div>
      </article>
      <article class="sb-card sb-pay">
        <h2>Billing and invoices</h2><p>Payment methods, invoice history and cancellation are managed through the secure Stripe Customer Portal.</p>
        <button type="button" class="sb-secondary" data-sb-action="portal" disabled>Open Customer Portal ↗</button>
      </article>
    </section>`;
    const page = root.querySelector('.sb-page');
    const notice = page.querySelector('.sb-notice');
    const subscribe = page.querySelector('[data-sb-action="subscribe"]');
    const portals = page.querySelectorAll('[data-sb-action="portal"]');
    const refresh = page.querySelector('[data-sb-action="refresh"]');
    const value = (name, text) => { page.querySelector('[data-sb="' + name + '"]').textContent = text; };
    const message = (text, kind = 'info') => {
      notice.textContent = text; notice.className = 'sb-notice sb-' + kind; notice.hidden = !text;
    };
    let state = null;
    let busy = false;

    function apply(data) {
      state = data;
      const enabled = ['sandbox','live'].includes(data.billing_mode);
      page.querySelector('.sb-test').textContent = data.billing_mode === 'live' ? 'Live • Real payments' : enabled ? 'Sandbox • Test payments only' : 'Billing disabled';
      if(!enabled) { state = {...data, can_subscribe:false, can_manage:false}; }

      const [label, color] = STATUS[data.status] || ['Review required', 'warn'];
      const pill = page.querySelector('[data-status-pill]');
      pill.textContent = label; pill.className = 'sb-pill sb-pill-' + color;
      value('company', data.company_name || 'Company');
      value('plan', data.subscription ? 'Standard Plan' : '—');
      value('period', data.period_start && data.period_end ? fmtDate(data.period_start) + ' – ' + fmtDate(data.period_end) : '—');
      value('renewal', data.period_end ? fmtDate(data.period_end) + (data.cancel_at_period_end ? ' (ends)' : '') : '—');
      value('last', data.synced_at ? new Date(data.synced_at).toLocaleString('en-MY', { timeZone: 'Asia/Kuala_Lumpur' }) : '—');
      subscribe.textContent = !enabled ? 'Payments disabled' : data.status === 'pending_checkout' ? 'Continue checkout' : data.can_subscribe ? 'Subscribe — RM420/month' : 'Subscription recorded';
      controls();
      window.refreshSubscriptionAccess?.().then(access=>{
        if(!page.isConnected)return;
        const note=page.querySelector('[data-sb-access]');
        if(note)note.textContent=access.enabled?'Local Sandbox • Workspace access: '+({'full':'Full access','grace':'Grace period','read_only':'Read-only','setup':'Setup & billing only'}[access.mode]||'Review required'):'Workspace subscription enforcement is off.';
      });
    }

    function controls() {
      subscribe.disabled = busy || !state?.can_subscribe;
      portals.forEach(button => { button.disabled = busy || !state?.can_manage; });
      refresh.disabled = busy;
    }

    async function load(force = false) {
      if (busy) return;
      busy = true; controls(); message('');
      try {
        const data = await request(force ? '/api/billing/refresh' : '/api/billing/status', force ? {} : undefined);
        if (page.isConnected) apply(data);
      } catch (error) {
        if (page.isConnected) {
          state=null;
          page.querySelector('.sb-test').textContent='Billing unavailable';
          page.querySelector('[data-status-pill]').textContent='Review required';
          page.querySelector('[data-sb-access]').textContent='Billing status could not be verified.';
          message(error.message, 'error');
        }
      } finally { busy = false; controls(); }
    }

    async function redirect(action) {
      if (busy) return;
      if(action==='subscribe'&&state?.billing_mode==='live'&&!window.confirm('Continue to Stripe for a real RM420/month company subscription?'))return;
      busy = true; controls(); message('');
      try {
        const data = await request(action === 'subscribe' ? '/api/create-checkout-session' : '/api/billing/portal', {});
        if (page.isConnected && data.url) window.location.assign(data.url);
        else throw Error('No redirect URL returned.');
      } catch (error) {
        if (page.isConnected) message(error.message, 'error');
        busy = false; controls();
      }
    }
    subscribe.addEventListener('click', () => redirect('subscribe'));
    portals.forEach(button => button.addEventListener('click', () => redirect('portal')));
    refresh.addEventListener('click', () => load(true));

    const adminPanel=page.querySelector('[data-sb-admin-panel]');
    const adminList=page.querySelector('[data-sb-admin-list]');
    const adminMessage=page.querySelector('[data-sb-admin-message]');
    const saveAdmins=page.querySelector('[data-sb-action="save-admins"]');
    const closeAdmins=page.querySelector('[data-sb-action="close-admins"]');
    const openAdmins=page.querySelector('[data-sb-action="admins"]');
    let previousIds=[],adminBusy=false;
    function setAdminBusy(value){
      adminBusy=value;saveAdmins.disabled=value;closeAdmins.disabled=value;openAdmins.disabled=value;
      adminList.querySelectorAll('input').forEach(input=>input.disabled=value);
    }
    openAdmins.addEventListener('click',async()=>{
      if(adminBusy)return;
      adminPanel.hidden=false;adminList.replaceChildren();adminMessage.textContent='Loading administrators…';setAdminBusy(true);
      try{
        const data=await request('/api/billing/admins');
        previousIds=data.selected_ids.map(String);
        for(const a of data.admins){
          const label=document.createElement('label');label.style.cssText='display:flex;align-items:center;gap:10px;padding:8px 4px';
          const checkbox=document.createElement('input');checkbox.type='checkbox';checkbox.value=String(a.id);checkbox.checked=previousIds.includes(checkbox.value);
          const name=document.createElement('span');name.textContent=a.fullname+' · LQT-'+String(a.id).padStart(6,'0');label.append(checkbox,name);adminList.append(label);
        }
        adminMessage.textContent='Ordinary administrators do not receive billing permission automatically.';
        setAdminBusy(false);
      }catch(error){adminMessage.textContent=error.message;setAdminBusy(false);saveAdmins.disabled=true;}
    });
    closeAdmins.addEventListener('click',()=>{adminPanel.hidden=true;adminList.replaceChildren();});
    saveAdmins.addEventListener('click',async()=>{
      if(adminBusy)return;
      const ids=[...adminList.querySelectorAll('input:checked')].map(input=>input.value);
      if(!ids.length){adminMessage.textContent='Select at least one billing administrator.';return;}
      if(!window.confirm('Save selected billing administrators? Administrators not selected will lose billing access.'))return;
      setAdminBusy(true);
      try{
        const result=await request('/api/billing/admins',{selected_ids:ids,previous_ids:previousIds});
        // Reload server-authorized navigation; a self-removal must hide billing.
        window.location.assign(location.pathname+(result.can_manage_billing?'?page=billing':''));
      }catch(error){adminMessage.textContent=error.message;setAdminBusy(false);}
    });

    const query = new URLSearchParams(location.search);
    const checkout = query.get('checkout');
    if (checkout === 'success' && query.get('session_id')) {
      busy = true; controls(); message('Verifying your Stripe payment…');
      request('/api/billing/confirm', { session_id: query.get('session_id') }).then(data => {
        if (!page.isConnected) return;
        apply(data);
        message(data.status === 'active' ? 'Subscription verified with Stripe.' : 'Checkout returned. Current Stripe status: ' + (STATUS[data.status]?.[0] || 'Review required') + '.', 'info');
        query.delete('checkout'); query.delete('session_id');
        history.replaceState(null, '', location.pathname + (query.size ? '?' + query.toString() : ''));
      }).catch(error => {
        if (page.isConnected) message(error.message + ' Select Refresh status to retry.', 'error');
      }).finally(() => { busy = false; controls(); });
    } else {
      load(true);
      if (checkout === 'cancelled') {
        query.delete('checkout'); query.delete('session_id');
        history.replaceState(null, '', location.pathname + (query.size ? '?' + query.toString() : ''));
      }
    }
  };
})();
