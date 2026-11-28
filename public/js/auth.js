(() => {
  fetch('/api/me', { credentials: 'same-origin' }).then(response => {
    if (response.ok) location.replace('/dashboard.html');
  }).catch(() => {});

  let registering = false;
  const form = document.getElementById('auth-form');
  const title = document.getElementById('auth-title');
  const subtitle = document.getElementById('auth-subtitle');
  const submit = document.getElementById('auth-submit');
  const switcher = document.getElementById('auth-switch');
  const error = document.getElementById('auth-error');
  const success = document.getElementById('auth-success');
  const toggle = document.getElementById('toggle-auth');
  const password = document.getElementById('password');
  const remember = document.getElementById('remember-me');
  const signinOptions = document.getElementById('signin-options');
  const forgotButton = document.getElementById('forgot-password');
  const passwordToggle = document.getElementById('toggle-password');
  const guidance = document.getElementById('password-guidance');
  const confirmGroup = document.getElementById('confirm-password-group');
  const confirmPassword = document.getElementById('confirm-password');
  const confirmToggle = document.getElementById('toggle-confirm-password');
  const passwordMatch = document.getElementById('password-match');
  const strengthLabel = document.getElementById('strength-label');
  const strengthFill = document.getElementById('strength-fill');
  const strengthTrack = document.getElementById('strength-track');

  const passwordRules = [
    ['length', value => value.length >= 10],
    ['upper', value => /[A-Z]/.test(value)],
    ['number', value => /[0-9]/.test(value)],
    ['symbol', value => /[^A-Za-z0-9\s]/.test(value)]
  ];
  function passwordValid(value) { return passwordRules.every(([, test]) => test(value)); }
  function updatePasswordFeedback() {
    const value = password.value;
    let passed = 0;
    for (const [name, test] of passwordRules) {
      const valid = test(value);
      if (valid) passed++;
      const item = document.getElementById(`req-${name}`);
      item.classList.toggle('met', valid);
      item.querySelector('.req-icon').textContent = valid ? '✓' : '○';
    }
    strengthFill.style.width = `${passed * 25}%`;
    strengthFill.dataset.level = String(passed);
    strengthTrack.setAttribute('aria-valuenow', String(passed));
    strengthLabel.textContent = !value ? 'Enter a password' : passed === 4 ? 'Strong' : passed >= 3 ? 'Almost there' : passed >= 2 ? 'Fair' : 'Weak';
    if (!confirmPassword.value) { passwordMatch.textContent = ''; passwordMatch.className = 'password-match'; }
    else {
      const matching = value === confirmPassword.value;
      passwordMatch.textContent = matching ? '✓ Passwords match' : 'Passwords do not match yet';
      passwordMatch.className = `password-match ${matching ? 'match' : 'mismatch'}`;
    }
  }
  password.addEventListener('input', updatePasswordFeedback);
  confirmPassword.addEventListener('input', updatePasswordFeedback);
  confirmToggle.addEventListener('click', () => {
    const reveal = confirmPassword.type === 'password';
    confirmPassword.type = reveal ? 'text' : 'password';
    confirmToggle.textContent = reveal ? 'Hide' : 'Show';
    confirmToggle.setAttribute('aria-label', reveal ? 'Hide confirmation password' : 'Show confirmation password');
    confirmToggle.setAttribute('aria-pressed', String(reveal));
  });

  function clearNotices() { error.classList.add('hidden'); success.classList.add('hidden'); }
  function showError(message) { error.textContent = message; error.classList.remove('hidden'); }
  function showSuccess(message) { success.textContent = message; success.classList.remove('hidden'); }

  function renderMode() {
    document.body.classList.toggle('auth-registering', registering);
    title.textContent = registering ? 'Create your account' : 'Welcome back';
    subtitle.textContent = registering
      ? 'Create your account to access the farm portal.'
      : 'Sign in to access your farm dashboard. Your saved role will be displayed automatically.';
    submit.innerHTML = registering ? 'Create account <span>→</span>' : 'Sign in <span>→</span>';
    switcher.firstChild.textContent = registering ? 'Already registered? ' : 'New to the portal? ';
    toggle.textContent = registering ? 'Sign in' : 'Create an account';
    password.autocomplete = registering ? 'new-password' : 'current-password';
    signinOptions.classList.toggle('hidden', registering);
    guidance.classList.toggle('hidden', !registering);
    confirmGroup.classList.toggle('hidden', !registering);
    confirmPassword.required = registering;
    password.minLength = registering ? 10 : 6;
    confirmPassword.type = 'password'; confirmToggle.textContent = 'Show';
    confirmToggle.setAttribute('aria-label', 'Show confirmation password');
    confirmToggle.setAttribute('aria-pressed', 'false');
    updatePasswordFeedback();
    forgotButton.classList.toggle('hidden', registering);
    password.type = 'password'; passwordToggle.textContent = 'Show';
    passwordToggle.setAttribute('aria-label', 'Show password'); passwordToggle.setAttribute('aria-pressed', 'false');
  }

  let switching = false;
  toggle.addEventListener('click', async () => {
    if (submit.disabled || switching) return;
    switching = true;
    const card = document.querySelector('.auth-card');
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches || !card.animate;
    try {
      const oldHeight = card.getBoundingClientRect().height;
      if (!reduce) await card.animate([{opacity:1,transform:'translateY(0)'},{opacity:0,transform:'translateY(-8px)'}],{duration:120,fill:'forwards',easing:'ease-in'}).finished;
      card.getAnimations?.().forEach(a=>a.cancel());
      registering = !registering; clearNotices(); renderMode();
      const newHeight = card.getBoundingClientRect().height;
      if (!reduce) await card.animate([{opacity:0,transform:'translateY(10px)',height:oldHeight+'px'},{opacity:1,transform:'translateY(0)',height:newHeight+'px'}],{duration:300,easing:'cubic-bezier(.2,.75,.25,1)'}).finished;
    } finally { switching = false; }
  });
  passwordToggle.addEventListener('click', () => {
    const reveal = password.type === 'password';
    password.type = reveal ? 'text' : 'password';
    passwordToggle.textContent = reveal ? 'Hide' : 'Show';
    passwordToggle.setAttribute('aria-label', reveal ? 'Hide password' : 'Show password');
    passwordToggle.setAttribute('aria-pressed', String(reveal));
    password.focus();
  });

  forgotButton.addEventListener('click', async () => {
    clearNotices();
    const email = document.getElementById('email').value.trim();
    if (!email) { showError('Enter your email address first, then select “Forgot password?”.'); document.getElementById('email').focus(); return; }
    forgotButton.disabled = true; forgotButton.textContent = 'Sending…';
    try {
      const response = await fetch('/api/auth/forgot-password', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not send the password reset email.');
      showSuccess(data.message || 'If an account exists for that email, a password reset link has been sent. Check your inbox and spam folder.');
    } catch (err) { showError(err.message || 'Could not connect to the server.'); }
    finally { forgotButton.disabled = false; forgotButton.textContent = 'Forgot password?'; }
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault(); clearNotices(); submit.disabled = true;
    submit.innerHTML = registering ? 'Creating account…' : 'Signing in…';
    const wasRegistering = registering;
    const email = document.getElementById('email').value.trim();
    const passwordValue = password.value;
    if (wasRegistering && !passwordValid(passwordValue)) {
      showError('Your password must meet all four requirements shown below.');
      submit.disabled = false; renderMode(); password.focus(); return;
    }
    if (wasRegistering && passwordValue !== confirmPassword.value) {
      showError('The confirmation password does not match.');
      submit.disabled = false; renderMode(); confirmPassword.focus(); return;
    }
    try {
      const response = await fetch(`/api/auth/${wasRegistering ? 'register' : 'login'}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(wasRegistering ? { email, password: passwordValue } : { email, password: passwordValue, rememberMe: remember.checked })
      });
      const data = await response.json();
      if (!response.ok) throw new Error((data.error || 'Authentication failed.') + (data.detail ? ` Details: ${data.detail}` : ''));
      const profileResponse = await fetch('/api/me', { credentials: 'same-origin' });
      const profile = await profileResponse.json();
      if (!profileResponse.ok) throw new Error((profile.error || 'Could not load your saved account role.') + (profile.detail ? ` Details: ${profile.detail}` : ''));
      // The server stores authentication in an HttpOnly Firebase session cookie.
      // No account details or tokens are stored in browser web storage.
      void profile;
      location.replace('/dashboard.html');
    } catch (err) {
      showError(err.message || 'Could not connect to the server.');
    } finally { submit.disabled = false; renderMode(); }
  });
  renderMode();
})();
