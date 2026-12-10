const form = document.getElementById('forgotForm');
const message = document.getElementById('message');
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = form.querySelector('button');
  button.disabled = true;
  button.textContent = 'Sending...';
  message.textContent = '';
  try {
    const response = await fetch('/api/forgot-password', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: form.elements.email.value.trim() })
    });
    const result = await response.json();
    message.textContent = result.message || 'Jika email berdaftar, arahan akan dihantar.';
    message.className = 'message success';
  } catch {
    message.textContent = 'Tidak dapat memproses permintaan sekarang.';
    message.className = 'message error';
  } finally {
    button.disabled = false;
    button.textContent = 'Send Reset Link';
  }
});
