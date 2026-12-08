const message = document.querySelector('#status');
const login = document.querySelector('#login');
const actions = document.querySelector('#actions');
async function load() {
  try {
    const response = await fetch('/account-api/status');
    if (!response.ok) throw Error();
    const {email, loginEnabled} = await response.json();
    message.textContent = email ? 'Signed in as ' + email :
      new URLSearchParams(location.search).has('login') ? 'Sign-in did not complete. Try again.' : 'You are using guest mode.';
    login.hidden = Boolean(email) || !loginEnabled;
    actions.hidden = !email;
  } catch {
    message.textContent = 'Account service is temporarily unavailable.';
  }
}
actions.addEventListener('click', async event => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  const action = button.dataset.action;
  if (action === 'delete' && !confirm('Remove your account sessions from this app?')) return;
  button.disabled = true;
  message.textContent = 'Working…';
  try {
    const response = await fetch('/account-api/' + action, {method:'POST'});
    if (!response.ok) throw Error();
    history.replaceState(null,'',location.pathname);
    await load();
  } catch {
    message.textContent = 'That action failed. Try again.';
  } finally {
    button.disabled = false;
  }
});
load();
