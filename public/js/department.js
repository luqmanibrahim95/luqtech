// Department management — existing API contract retained.
let departmentPanelState;
function departmentColor(value, fallback) {
  return /^#[0-9a-f]{6}$/i.test(value || '') ? value : fallback;
}
// Convert the stored six-digit HEX colour without changing the API payload.
function departmentColorFormats(hex) {
  const value = departmentColor(hex, '#000000').toUpperCase();
  const [r,g,b] = [1,3,5].map(i => parseInt(value.slice(i,i+2),16));
  const [a,c,d] = [r,g,b].map(n => n/255);
  const max = Math.max(a,c,d), min = Math.min(a,c,d), delta = max-min;
  const l = (max+min)/2;
  let h=0, sat=0;
  if (delta) {
    sat=delta/(1-Math.abs(2*l-1));
    h=60*(max===a ? ((c-d)/delta)%6 : max===c ? (d-a)/delta+2 : (a-c)/delta+4);
    h=(h+360)%360;
  }
  const round=n=>Number(n.toFixed(2));
  return {HEX:value, RGB:`rgb(${r}, ${g}, ${b})`, HSL:`hsl(${round(h)%360}, ${round(sat*100)}%, ${round(l*100)}%)`};
}
function departmentRenderFormats(target, hex) {
  target.replaceChildren();
  for (const [format,value] of Object.entries(departmentColorFormats(hex))) {
    const row=document.createElement('div'); row.className='dm-code-row';
    const label=document.createElement('span'); label.textContent=format;
    const code=document.createElement('code'); code.textContent=value;
    const button=document.createElement('button'); button.type='button'; button.className='dm-copy';
    button.textContent='Copy'; button.setAttribute('aria-label',`Copy ${format}: ${value}`);
    button.onclick=async()=>{
      try { await navigator.clipboard.writeText(value); button.textContent='Copied'; }
      catch { button.textContent='Select code'; }
      setTimeout(()=>{button.textContent='Copy';},1500);
    };
    row.append(label,code,button); target.append(row);
  }
}
async function departmentRequest(url, options) {
  const res = await fetch(url, options);
  const data = await res.json();
  if (!res.ok || data.error) throw new Error(data.error || data.message || 'Ralat pelayan.');
  return data;
}
function loadDepartmentPanel() {
  document.querySelector('.center-panel').innerHTML = `
  <section class="dm-page" id="dmPage">
    <header class="dm-header"><div><div class="dm-eyebrow">ADMINISTRATION / COMPANY</div><h1>Department Management</h1><p>Urus jabatan dan identiti warna organisasi anda.</p></div><button class="dm-btn dm-primary" id="btnAddDept">＋ Tambah Jabatan</button></header>
    <div class="dm-summary"><span class="dm-mark" aria-hidden="true">▤</span><div><span>Jumlah jabatan</span><strong id="dmTotal">—</strong></div><p>Struktur organisasi syarikat</p></div>
    <div id="addDeptForm" hidden></div>
    <div class="dm-toolbar"><div><h2>Senarai Jabatan</h2><p id="dmCount" aria-live="polite"></p></div><input id="dmSearch" type="search" placeholder="Cari jabatan…" aria-label="Cari jabatan"></div>
    <p id="dmNotice" role="status" hidden></p><div id="departmentList" class="dm-grid" aria-live="polite"></div>
  </section>`;
  const root = document.getElementById('dmPage');
  departmentPanelState = {root, departments: [], busy: false, request: 0};
  root.querySelector('#btnAddDept').onclick = showAddDepartmentForm;
  root.querySelector('#dmSearch').oninput = () => renderDepartmentList(departmentPanelState);
  loadDepartmentList();
}
async function loadDepartmentList() {
  const s = departmentPanelState;
  if (!s || !s.root.isConnected) return;
  const request = ++s.request;
  const list = s.root.querySelector('#departmentList');
  list.textContent = 'Memuatkan jabatan…';
  try {
    const data = await departmentRequest('/api/departments');
    if (!s.root.isConnected || request !== s.request) return;
    if (!Array.isArray(data.departments)) throw new Error('Respons jabatan tidak sah.');
    s.departments = data.departments;
    s.root.querySelector('#dmTotal').textContent = s.departments.length;
    renderDepartmentList(s);
  } catch (err) {
    if (!s.root.isConnected || request !== s.request) return;
    list.textContent = '';
    const retry = document.createElement('button'); retry.className = 'dm-btn'; retry.textContent = 'Cuba semula'; retry.onclick = loadDepartmentList;
    const p = document.createElement('p'); p.textContent = err.message; list.append(p, retry);
  }
}
function renderDepartmentList(s) {
  if (!s.root.isConnected) return;
  const query = s.root.querySelector('#dmSearch').value.trim().toLowerCase();
  const rows = s.departments.filter(d => String(d.name).toLowerCase().includes(query));
  const list = s.root.querySelector('#departmentList'); list.replaceChildren();
  s.root.querySelector('#dmCount').textContent = `${rows.length} daripada ${s.departments.length} jabatan`;
  if (!rows.length) { const p = document.createElement('p'); p.className = 'dm-empty'; p.textContent = query ? 'Tiada jabatan sepadan dengan carian.' : 'Tiada jabatan. Tambah jabatan untuk bermula.'; list.append(p); return; }
  rows.forEach(dept => {
    const card = document.createElement('article'); card.className = 'dm-card';
    card.innerHTML = `<div class="dm-stripe"><span></span><span></span></div><div class="dm-card-body"><div class="dm-card-label">DEPARTMENT</div><h3></h3><div class="dm-colors"><div class="dm-color-block"><div class="dm-color-heading"><i></i><span>Warna atas</span></div><div class="dm-codes"></div></div><div class="dm-color-block"><div class="dm-color-heading"><i></i><span>Warna bawah</span></div><div class="dm-codes"></div></div></div><footer><button class="dm-btn dm-edit" type="button">Edit</button><button class="dm-btn dm-delete" type="button">Padam</button></footer></div>`;
    card.querySelector('h3').textContent = dept.name;
    const colors = [departmentColor(dept.color_top,'#ffffff'), departmentColor(dept.color_bottom,'#f0f0f0')];
    colors.forEach((c,i) => {card.querySelectorAll('.dm-stripe span')[i].style.backgroundColor=c; card.querySelectorAll('.dm-colors i')[i].style.backgroundColor=c; departmentRenderFormats(card.querySelectorAll('.dm-codes')[i],c);});
    card.querySelector('.dm-edit').onclick = () => editDepartment(dept.id, dept.name, dept.color_top, dept.color_bottom);
    card.querySelector('.dm-delete').onclick = () => deleteDepartment(dept.id);
    list.append(card);
  });
}
function showAddDepartmentForm() { departmentForm(); }
function editDepartment(id, name, colorTop, colorBottom) { departmentForm({id,name,color_top:colorTop,color_bottom:colorBottom}); }
function departmentForm(dept) {
  const s = departmentPanelState; if (!s || s.busy || !s.root.isConnected) return;
  const container = s.root.querySelector('#addDeptForm'); container.hidden = false;
  container.innerHTML = `<form class="dm-form"><div class="dm-form-heading"><h2>${dept ? 'Kemaskini Jabatan' : 'Tambah Jabatan'}</h2><button type="button" class="dm-btn dm-cancel">Tutup</button></div><label>Nama Jabatan<input name="name" required placeholder="Contoh: Engineering"></label><div class="dm-form-colors"><div><label>Warna Atas<input name="color_top" type="color"></label><div class="dm-form-codes dm-codes"></div></div><div><label>Warna Bawah<input name="color_bottom" type="color"></label><div class="dm-form-codes dm-codes"></div></div><div><span>Preview</span><div class="dm-preview"><i></i><i></i></div></div></div><div class="dm-form-footer"><span role="status" class="dm-feedback"></span><button class="dm-btn dm-primary" type="submit">${dept ? 'Kemaskini' : 'Simpan Jabatan'}</button></div></form>`;
  const form = container.querySelector('form');
  form.elements.name.value = dept ? dept.name : '';
  form.elements.color_top.value = departmentColor(dept?.color_top,'#ffffff');
  form.elements.color_bottom.value = departmentColor(dept?.color_bottom,'#f0f0f0');
  const preview = () => ['color_top','color_bottom'].forEach((key,i) => {const c=form.elements[key].value; departmentRenderFormats(form.querySelectorAll('.dm-form-codes')[i],c); form.querySelectorAll('.dm-preview i')[i].style.backgroundColor=c;});
  preview(); form.oninput = e => {if (e.target.type === 'color') preview();};
  form.querySelector('.dm-cancel').onclick = () => {if (!s.busy) {container.hidden=true; container.replaceChildren();}};
  form.onsubmit = async e => {
    e.preventDefault(); if (s.busy) return;
    const name=form.elements.name.value.trim(); const msg=form.querySelector('.dm-feedback');
    if (!name) {msg.textContent='Sila masukkan nama jabatan.'; return;}
    const body={name,color_top:form.elements.color_top.value,color_bottom:form.elements.color_bottom.value};
    s.busy=true; const submit=form.querySelector('[type=submit]'); submit.disabled=true;
    try {const data=await departmentRequest(dept ? `/api/departments/${encodeURIComponent(dept.id)}` : '/api/departments',{method:dept?'PUT':'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}); if (!s.root.isConnected) return; container.hidden=true; container.replaceChildren(); departmentNotice(s,data.message || 'Jabatan disimpan.'); await loadDepartmentList();}
    catch(err){msg.textContent=err.message;}
    finally{s.busy=false; submit.disabled=false;}
  };
  form.elements.name.focus(); container.scrollIntoView({block:'nearest',behavior:'smooth'});
}
function departmentNotice(s,message,error=false){const n=s.root.querySelector('#dmNotice');n.hidden=false;n.textContent=message;n.classList.toggle('dm-error',error);}
async function deleteDepartment(id) {
  const s=departmentPanelState; if(!s || s.busy || !s.root.isConnected || !confirm('Adakah anda pasti mahu padam jabatan ini?')) return;
  s.busy=true;
  try {const data=await departmentRequest(`/api/departments/${encodeURIComponent(id)}`,{method:'DELETE'});if(!s.root.isConnected)return; const form=s.root.querySelector('#addDeptForm');form.hidden=true;form.replaceChildren();departmentNotice(s,data.message || 'Jabatan dipadam.');await loadDepartmentList();}
  catch(err){if(s.root.isConnected)departmentNotice(s,err.message,true);}
  finally{s.busy=false;}
}
