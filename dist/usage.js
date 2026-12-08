(() => {
  const key = 'guest-uses-v1';
  let pending = false;
  const panel = document.createElement('aside');
  panel.hidden = true;
  panel.style.cssText = 'position:fixed;z-index:1100;bottom:max(20px,env(safe-area-inset-bottom));left:50%;transform:translateX(-50%);width:min(90%,390px);box-sizing:border-box;padding:14px 18px;border-radius:14px;background:#10252d;color:white;box-shadow:0 5px 24px #0004;font:15px system-ui';
  const spinner = document.createElement('span');
  spinner.setAttribute('aria-hidden','true');
  spinner.style.cssText = 'display:inline-block;width:12px;height:12px;border:2px solid #ffffff55;border-top-color:white;border-radius:50%;vertical-align:-2px;margin-right:8px';
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  if (!motion.matches) spinner.animate([{transform:'rotate(0deg)'},{transform:'rotate(360deg)'}],{duration:750,iterations:Infinity});
  const status = document.createElement('span');
  status.setAttribute('role','status');
  const settings = document.createElement('a');
  settings.href = './settings.html';
  settings.textContent = 'Open account settings';
  settings.style.cssText = 'display:block;color:#a4f5ff;margin-top:6px';
  panel.append(spinner,status,settings);
  document.body.append(panel);
  let timer;
  function show(text, link = false, busy = false) {
    clearTimeout(timer);
    panel.hidden = false;
    status.textContent = text;
    spinner.style.display = busy ? 'inline-block' : 'none';
    settings.hidden = !link;
    if (!busy) timer = setTimeout(() => {panel.hidden = true;}, link ? 14000 : 4800);
  }
  function localUse() {
    const count = Number(localStorage.getItem(key)) || 0;
    if (count >= 3) return {remaining:0,allowed:false,local:true};
    localStorage.setItem(key,String(count+1));
    return {remaining:2-count,allowed:true,local:true};
  }
  window.reserveGuestUse = async (button, label = 'Checking access…') => {
    if (pending) return false;
    pending = true;
    if (button) button.disabled = true;
    show(label,false,true);
    try {
      let result;
      if (location.protocol === 'file:') {
        result = localUse();
      } else {
        const response = await fetch('/account-api/use',{
          method:'POST',signal:AbortSignal.timeout(8000)
        });
        if (response.status === 404 || response.status === 405 || response.ok && !response.headers.get('content-type')?.includes('application/json')) {
          result = localUse();
        } else {
          if (!response.ok && response.status !== 429) throw Error('Usage service unavailable');
          result = await response.json();
        }
      }
      if (!result.allowed) {
        show(result.local ? 'You’ve used all 3 guest tries in this browser.' : 'You’ve used all 3 guest tries. Sign in to continue.',!result.local);
      } else if (Number.isInteger(result.remaining)) {
        show(result.remaining ? `${result.remaining} guest ${result.remaining === 1 ? 'try' : 'tries'} left` : 'This is your last guest try.');
      } else {
        panel.hidden = true;
      }
      return result.allowed === true;
    } catch {
      show('Couldn’t check access. Try again in a moment.');
      return false;
    } finally {
      pending = false;
      if (button) button.disabled = false;
    }
  };
})();
