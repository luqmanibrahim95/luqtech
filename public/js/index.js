const loginForm = document.querySelector('#loginForm');
const errorBox = document.getElementById('error');
const resendButton = document.getElementById('resendVerification');

loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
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
      window.location.href = '/dashboard.html';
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
