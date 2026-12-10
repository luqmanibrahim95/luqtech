const message = document.getElementById('message');
const token = new URLSearchParams(window.location.search).get('token');
(async () => {
  if (!token) {
    message.textContent = 'Verification link tidak sah atau tiada token.';
    message.className = 'message error';
    return;
  }
  try {
    const response = await fetch('/api/verify-email', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token })
    });
    const result = await response.json();
    message.textContent = result.message || 'Verification tidak berjaya.';
    message.className = response.ok ? 'message success' : 'message error';
  } catch {
    message.textContent = 'Tidak dapat mengesahkan email sekarang. Sila cuba lagi.';
    message.className = 'message error';
  }
})();
