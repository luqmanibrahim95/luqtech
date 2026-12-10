const form = document.getElementById('resetForm');
const message = document.getElementById('message');
const token = new URLSearchParams(window.location.search).get('token');

if (!token) {
  message.textContent = 'Reset link tidak sah atau tiada token.';
  message.className = 'message error';
  form.hidden = true;
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = form.querySelector('button');
  button.disabled = true;
  button.textContent = 'Updating...';
  message.textContent = '';
  try {
    const response = await fetch('/api/reset-password', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token,
        password: form.elements.password.value,
        repassword: form.elements.repassword.value
      })
    });
    const result = await response.json();
    message.textContent = result.message || 'Password reset tidak berjaya.';
    message.className = response.ok ? 'message success' : 'message error';
    if (response.ok) form.reset();
  } catch {
    message.textContent = 'Tidak dapat menukar password sekarang.';
    message.className = 'message error';
  } finally {
    button.disabled = false;
    button.textContent = 'Reset Password';
  }
});
