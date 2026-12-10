const signupForm = document.querySelector('#signupForm');
const messageBox = document.getElementById('message');

signupForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  messageBox.textContent = '';
  const submitButton = signupForm.querySelector('button[type="submit"]');
  submitButton.disabled = true;
  submitButton.textContent = 'Registering...';

  const data = {
    first_name: signupForm.elements.first_name.value.trim(),
    last_name: signupForm.elements.last_name.value.trim(),
    gender: signupForm.elements.gender.value,
    email: signupForm.elements.email.value.trim(),
    password: signupForm.elements.password.value,
    repassword: signupForm.elements.repassword.value
  };

  try {
    const response = await fetch('/api/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    });
    const result = await response.json();
    messageBox.textContent = result.message || (response.ok ? 'Registration berjaya.' : 'Registration tidak berjaya.');
    messageBox.className = response.ok ? 'message success' : 'message error';
    if (response.ok && result.success) signupForm.reset();
  } catch (error) {
    messageBox.textContent = 'Ralat sambungan ke server. Sila cuba lagi.';
    messageBox.className = 'message error';
  } finally {
    submitButton.disabled = false;
    submitButton.textContent = 'Daftar';
  }
});
