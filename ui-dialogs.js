let activeResolve = null;
let toastTimer = null;

export function showToast(message, { tone = 'info', durationMs = 2800 } = {}) {
  const el = document.getElementById('appToast');
  if (!el || !message) return;
  clearTimeout(toastTimer);
  el.textContent = String(message);
  el.className = `app-toast tone-${tone} open`;
  toastTimer = setTimeout(() => {
    el.classList.remove('open');
  }, durationMs);
}

export function initConfirmSheet() {
  const sheet = document.getElementById('confirmSheet');
  if (!sheet) {
    return {
      confirm: async ({ message }) => (window.confirm(message) ? 'confirm' : 'cancel'),
      close: () => {},
      isOpen: () => false
    };
  }

  const kickerEl = document.getElementById('confirmKicker');
  const titleEl = document.getElementById('confirmTitle');
  const msgEl = document.getElementById('confirmMessage');
  const btnPrimary = document.getElementById('btnConfirmPrimary');
  const btnSecondary = document.getElementById('btnConfirmSecondary');
  const btnCancel = document.getElementById('btnConfirmCancel');
  const btnClose = document.getElementById('btnCloseConfirm');

  function finish(result) {
    sheet.classList.remove('open');
    sheet.setAttribute('aria-hidden', 'true');
    const resolve = activeResolve;
    activeResolve = null;
    if (resolve) resolve(result);
  }

  btnPrimary.addEventListener('click', () => finish('confirm'));
  btnSecondary.addEventListener('click', () => finish('secondary'));
  btnCancel.addEventListener('click', () => finish('cancel'));
  btnClose.addEventListener('click', () => finish('cancel'));
  sheet.addEventListener('click', (e) => {
    if (e.target.id === 'confirmSheet') finish('cancel');
  });

  function confirm({
    kicker = 'Confirmação',
    title = 'Confirmar ação',
    message = '',
    confirmLabel = 'Confirmar',
    confirmTone = 'primary', // 'primary' | 'danger' | 'success'
    secondaryLabel = '',
    secondaryTone = 'secondary', // 'secondary' | 'danger'
    cancelLabel = 'Cancelar'
  } = {}) {
    if (activeResolve) {
      finish('cancel');
    }

    kickerEl.textContent = kicker;
    titleEl.textContent = title;
    msgEl.textContent = message;
    msgEl.classList.toggle('hidden', !message);

    btnPrimary.textContent = confirmLabel;
    btnPrimary.className = 'btn' + (confirmTone === 'danger' ? ' danger' : confirmTone === 'success' ? ' success' : '');

    if (secondaryLabel) {
      btnSecondary.textContent = secondaryLabel;
      btnSecondary.className = 'btn ' + (secondaryTone === 'danger' ? 'danger' : 'secondary');
      btnSecondary.classList.remove('hidden');
    } else {
      btnSecondary.classList.add('hidden');
    }

    if (cancelLabel) {
      btnCancel.textContent = cancelLabel;
      btnCancel.classList.remove('hidden');
    } else {
      btnCancel.classList.add('hidden');
    }

    sheet.classList.add('open');
    sheet.setAttribute('aria-hidden', 'false');

    return new Promise((resolve) => {
      activeResolve = resolve;
    });
  }

  return {
    confirm,
    close: () => finish('cancel'),
    isOpen: () => sheet.classList.contains('open')
  };
}
