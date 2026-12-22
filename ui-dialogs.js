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

  enableSheetSwipeToClose(sheet, () => finish('cancel'));

  return {
    confirm,
    close: () => finish('cancel'),
    isOpen: () => sheet.classList.contains('open')
  };
}

/**
 * Permite arrastar um bottom sheet para baixo a partir do topo/handle (ou quando o scroll interno está em 0)
 * para fechá-lo com sensação nativa.
 */
export function enableSheetSwipeToClose(backdropEl, onClose) {
  if (!backdropEl || typeof onClose !== 'function') return;
  const sheetEl = backdropEl.querySelector('.sheet');
  if (!sheetEl) return;

  let startY = 0;
  let currentDy = 0;
  let tracking = false;

  const findScrollable = (target) => {
    let node = target;
    while (node && node !== sheetEl) {
      if (node.scrollHeight > node.clientHeight + 2) {
        return node;
      }
      node = node.parentElement;
    }
    return null;
  };

  sheetEl.addEventListener('touchstart', (e) => {
    if (!backdropEl.classList.contains('open') || e.touches.length !== 1) return;
    const tag = e.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    const scrollable = findScrollable(e.target);
    if (scrollable && scrollable.scrollTop > 2) return;

    startY = e.touches[0].clientY;
    currentDy = 0;
    tracking = true;
    sheetEl.style.transition = 'none';
  }, { passive: true });

  sheetEl.addEventListener('touchmove', (e) => {
    if (!tracking || e.touches.length !== 1) return;
    const dy = e.touches[0].clientY - startY;
    if (dy <= 0) {
      currentDy = 0;
      sheetEl.style.transform = '';
      return;
    }
    currentDy = dy;
    sheetEl.style.transform = `translateY(${Math.min(dy, 320)}px)`;
  }, { passive: true });

  const endDrag = () => {
    if (!tracking) return;
    tracking = false;
    sheetEl.style.transition = '';
    sheetEl.style.transform = '';
    if (currentDy >= 82) {
      onClose();
    }
    currentDy = 0;
  };

  sheetEl.addEventListener('touchend', endDrag, { passive: true });
  sheetEl.addEventListener('touchcancel', endDrag, { passive: true });
}
