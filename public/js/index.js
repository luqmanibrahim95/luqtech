const loginForm = document.querySelector('#loginForm');
const errorBox = document.getElementById('error');
const resendButton = document.getElementById('resendVerification');

loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if(portalBusy)return;
  portalBusy=true;
  errorBox.textContent = '';
  resendButton.hidden = true;

  const email = loginForm.elements.email.value.trim();
  const password = loginForm.elements.password.value;
  const submitButton = loginForm.querySelector('button[type="submit"]');
  submitButton.disabled = true;
  submitButton.textContent = 'Signing in...';

  try {
    const response = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password })
    });
    const result = await response.json();

    if (response.ok && result.success) {
      window.location.assign(returnTarget());
      return;
    }

    errorBox.textContent = result.message || 'Login tidak berjaya.';
    if (result.code === 'EMAIL_NOT_VERIFIED') {
      resendButton.hidden = false;
      resendButton.dataset.email = email;
    }
  } catch (error) {
    errorBox.textContent = 'Tidak dapat menghubungi server. Sila cuba lagi.';
  } finally {
    portalBusy=false;
    submitButton.disabled = false;
    submitButton.textContent = 'Login';
  }
});

resendButton.addEventListener('click', async () => {
  resendButton.disabled = true;
  try {
    const response = await fetch('/api/resend-verification', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: resendButton.dataset.email })
    });
    const result = await response.json();
    errorBox.textContent = result.message || 'Jika akaun memerlukan verification, email akan dihantar.';
  } catch {
    errorBox.textContent = 'Tidak dapat menghantar permintaan sekarang.';
  } finally {
    resendButton.disabled = false;
  }
});

const params = new URLSearchParams(window.location.search);
if (params.get('verification') === 'required') {
  errorBox.textContent = 'Sila verify email anda sebelum mengakses LuqTech.';
}

// Only reconstruct an approved internal billing return. Arbitrary URLs are never followed.
function returnTarget() {
  try {
    const raw = params.get('returnTo');
    if (!raw || !raw.startsWith('/dashboard.html?')) return '/dashboard.html';
    const url = new URL(raw, location.origin);
    if (url.origin !== location.origin || url.pathname !== '/dashboard.html') return '/dashboard.html';
    const result = new URLSearchParams();
    if(url.searchParams.get('page')==='billing') result.set('page','billing');
    const checkout=url.searchParams.get('checkout');
    if(['success','cancelled'].includes(checkout)) result.set('checkout',checkout);
    const id=url.searchParams.get('session_id');
    if(checkout==='success' && /^cs_(test|live)_[A-Za-z0-9]{1,140}$/.test(id||'')) result.set('session_id',id);
    return '/dashboard.html'+(result.size?'?'+result:'');
  } catch { return '/dashboard.html'; }
}
const guestPanel=document.getElementById('guestPanel');
const signedPanel=document.getElementById('signedInPanel');
const checking=document.getElementById('sessionChecking');
const retry=document.getElementById('sessionRetry');
let marker=null, checkingNow=false, portalBusy=false;

async function checkSession() {
  if(checkingNow || portalBusy)return;
  checkingNow=true;
  retry.hidden=true;
  try {
    const response=await fetch('/api/session/status',{cache:'no-store'});
    if(response.status===401){
      if(marker || params.get('session')==='expired')errorBox.textContent='Your session has ended. Please sign in again.';
      marker=null; signedPanel.hidden=true; guestPanel.hidden=false; checking.hidden=true;
      return;
    }
    if(!response.ok)throw Error('Session check failed');
    const status=await response.json();
    if(!status.sessionMarker)throw Error('Invalid session status');
    marker=status.sessionMarker; guestPanel.hidden=true; signedPanel.hidden=false; checking.hidden=true;
    errorBox.textContent='';
    loginForm.reset();
  } catch {
    marker=null; guestPanel.hidden=true; signedPanel.hidden=true;
    checking.hidden=false; checking.textContent='Unable to check your session.';
    retry.hidden=false;
  } finally { checkingNow=false; }
}
retry.addEventListener('click',checkSession);
document.getElementById('continueDashboard').addEventListener('click',async ()=>{
  if(!marker || portalBusy)return;
  portalBusy=true;
  try {
    const response=await fetch('/api/session/activity',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sessionMarker:marker})});
    if(response.ok){location.assign(returnTarget());return;}
    if(response.status!==401 && response.status!==409)throw Error('Session check failed');
  } catch {errorBox.textContent='Unable to continue. Please try again.';return;}
  finally{portalBusy=false;}
  await checkSession();
});
document.getElementById('portalLogout').addEventListener('click',async ()=>{
  if(portalBusy)return;
  portalBusy=true;
  try {
    const response=await fetch('/api/logout',{method:'POST'});
    if(!response.ok)throw Error('Logout failed');
    marker=null;location.replace('/');
  }catch{errorBox.textContent='Unable to log out. Please try again.';}
  finally{portalBusy=false;}
});
window.addEventListener('pageshow',event=>{
  if(event.persisted){guestPanel.hidden=true;signedPanel.hidden=true;checking.hidden=false;checkSession();}
});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)checkSession();});
setInterval(()=>{if(marker && !document.hidden)checkSession();},15000);
checkSession();
