(() => {
  'use strict';

  const bridge = window.TreinoAndroid;
  if (!bridge) return;

  const SESSION_KEY = 'treino_md_active_session';
  const PREFS_KEY = 'treino_md_prefs';

  // 1. Neutralize Service Worker inside the packaged APK.
  if ('serviceWorker' in navigator) {
    try {
      navigator.serviceWorker.getRegistrations()
        .then((regs) => regs.forEach((r) => r.unregister().catch(() => {})))
        .catch(() => {});
    } catch {}

    const dummyReg = {
      waiting: null,
      installing: null,
      active: null,
      scope: './',
      update: () => Promise.resolve(),
      unregister: () => Promise.resolve(true),
      addEventListener: () => {},
      removeEventListener: () => {}
    };

    try {
      Object.defineProperty(navigator, 'serviceWorker', {
        configurable: true,
        value: {
          controller: null,
          ready: Promise.resolve(dummyReg),
          register: () => Promise.resolve(dummyReg),
          getRegistration: () => Promise.resolve(undefined),
          getRegistrations: () => Promise.resolve([]),
          addEventListener: () => {},
          removeEventListener: () => {}
        }
      });
    } catch {}
  }

  // 2. Native vibration adapter.
  try {
    navigator.vibrate = (pattern) => {
      try {
        const list = Array.isArray(pattern) ? pattern : [Number(pattern) || 0];
        bridge.vibrate(JSON.stringify(list));
        return true;
      } catch {
        return false;
      }
    };
  } catch {}

  // 3. Native wakeLock adapter -> FLAG_KEEP_SCREEN_ON.
  try {
    const createSentinel = () => {
      let released = false;
      const listeners = new Set();
      return {
        get released() {
          return released;
        },
        type: 'screen',
        release() {
          if (released) return Promise.resolve();
          released = true;
          try {
            bridge.setKeepScreenOn(false);
          } catch {}
          listeners.forEach((fn) => {
            try { fn(); } catch {}
          });
          listeners.clear();
          return Promise.resolve();
        },
        addEventListener(type, fn) {
          if (type === 'release' && typeof fn === 'function') listeners.add(fn);
        },
        removeEventListener(type, fn) {
          if (type === 'release') listeners.delete(fn);
        }
      };
    };

    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: {
        request() {
          try {
            bridge.setKeepScreenOn(true);
          } catch {}
          return Promise.resolve(createSentinel());
        }
      }
    });
  } catch {}

  // 4. Native clipboard adapter.
  try {
    const writeText = (text) => {
      try {
        const ok = bridge.copyText(String(text ?? ''));
        return ok ? Promise.resolve() : Promise.reject(new Error('Clipboard unavailable'));
      } catch (err) {
        return Promise.reject(err);
      }
    };

    if (navigator.clipboard && typeof navigator.clipboard === 'object') {
      try {
        Object.defineProperty(navigator.clipboard, 'writeText', {
          configurable: true,
          value: writeText
        });
      } catch {}
    } else {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText }
      });
    }
  } catch {}

  // 5. Intercept Blob download links and delegate export to Android SAF.
  const blobRegistry = new Map();
  const origCreateObjectURL = URL.createObjectURL.bind(URL);
  const origRevokeObjectURL = URL.revokeObjectURL.bind(URL);

  URL.createObjectURL = function (obj) {
    const url = origCreateObjectURL(obj);
    if (obj instanceof Blob) {
      blobRegistry.set(url, obj);
    }
    return url;
  };

  URL.revokeObjectURL = function (url) {
    // Delay cleanup slightly so async blob.text() can still read it after anchor.click().
    setTimeout(() => {
      blobRegistry.delete(url);
      try { origRevokeObjectURL(url); } catch {}
    }, 1500);
  };

  window.__treinoFileSaved = (status, detail) => {
    const statusEl = document.getElementById('backupStatus');
    if (!statusEl) return;
    if (status === 'saved') {
      statusEl.textContent = 'Backup salvo com sucesso.';
    } else if (status === 'cancelled') {
      statusEl.textContent = 'Exportação cancelada.';
    } else {
      statusEl.textContent = `Erro ao salvar backup${detail ? `: ${detail}` : '.'}`;
    }
  };

  const origAnchorClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    const downloadName = this.getAttribute('download');
    const href = this.getAttribute('href') || this.href || '';
    const blob = downloadName && blobRegistry.has(href) ? blobRegistry.get(href) : null;

    if (downloadName && blob) {
      const mimeType = String(blob.type || 'application/octet-stream').split(';')[0].trim() || 'application/octet-stream';
      const statusEl = document.getElementById('backupStatus');
      if (statusEl) statusEl.textContent = 'Escolha onde salvar o arquivo...';
      blob.text()
        .then((text) => {
          bridge.saveTextFile(downloadName, mimeType, text);
        })
        .catch(() => {
          window.__treinoFileSaved('error', 'Falha ao ler os dados do arquivo');
        });
      return;
    }

    return origAnchorClick.apply(this, arguments);
  };

  // 6. Native RestTimerService synchronization via localStorage interception.
  let lastScheduledSignature = '';

  function readJsonStorage(key) {
    try {
      const raw = Storage.prototype.getItem.call(window.localStorage, key);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function resolveSoundEnabled() {
    const prefs = readJsonStorage(PREFS_KEY);
    if (prefs && typeof prefs.soundEnabled === 'boolean') return prefs.soundEnabled;
    if (window.__treinoApp && typeof window.__treinoApp.getSoundEnabled === 'function') {
      return Boolean(window.__treinoApp.getSoundEnabled());
    }
    return true;
  }

  function syncNativeRestTimer(sessionOverride, prefsOverride) {
    const session = sessionOverride !== undefined ? sessionOverride : readJsonStorage(SESSION_KEY);
    const endAt = session ? Number(session.restEndAt || 0) : 0;

    if (!endAt || !Number.isFinite(endAt) || endAt <= Date.now()) {
      if (lastScheduledSignature !== '') {
        lastScheduledSignature = '';
        try { bridge.cancelRestTimer(); } catch {}
      }
      return;
    }

    const soundEnabled = (prefsOverride && typeof prefsOverride.soundEnabled === 'boolean')
      ? prefsOverride.soundEnabled
      : resolveSoundEnabled();
    const nextLabel = String(session.restNextLabel || 'Próxima série');
    const nextTarget = String(session.restNextTarget || '');
    const signature = `${endAt}|${nextLabel}|${nextTarget}|${soundEnabled ? 1 : 0}`;

    if (signature === lastScheduledSignature) return;
    lastScheduledSignature = signature;

    try {
      bridge.scheduleRestTimer(String(Math.round(endAt)), nextLabel, nextTarget, Boolean(soundEnabled));
    } catch {}
  }

  const origSetItem = Storage.prototype.setItem;
  const origRemoveItem = Storage.prototype.removeItem;

  Storage.prototype.setItem = function (key, value) {
    origSetItem.call(this, key, value);
    if (this !== window.localStorage) return;

    if (key === SESSION_KEY) {
      let parsed = null;
      try { parsed = JSON.parse(String(value)); } catch {}
      syncNativeRestTimer(parsed, undefined);
    } else if (key === PREFS_KEY) {
      let parsed = null;
      try { parsed = JSON.parse(String(value)); } catch {}
      // Re-sync only when a rest timer is currently active.
      if (lastScheduledSignature !== '') {
        syncNativeRestTimer(undefined, parsed);
      }
    }
  };

  Storage.prototype.removeItem = function (key) {
    origRemoveItem.call(this, key);
    if (this !== window.localStorage) return;

    if (key === SESSION_KEY) {
      syncNativeRestTimer(null, undefined);
    }
  };

  // 7. Atomically claim completion alert so either JS or RestTimerService alerts (never both).
  window.__treinoShouldSuppressRestAlert = (endAtMs) => {
    const numeric = Number(endAtMs || 0);
    if (!numeric) return false;
    try {
      if (typeof bridge.tryClaimRestAlert === 'function') {
        return !bridge.tryClaimRestAlert(String(Math.round(numeric)));
      }
      return Boolean(bridge.wasRestAlertedNatively(String(Math.round(numeric))));
    } catch {
      return false;
    }
  };

  // 7b. Notification permission status & re-enable trigger for Settings UI.
  window.__treinoAndroidNotifications = {
    getStatus() {
      try {
        if (typeof bridge.areNotificationsEnabled === 'function') {
          return { supported: true, granted: Boolean(bridge.areNotificationsEnabled()) };
        }
      } catch {}
      return { supported: false, granted: true };
    },
    requestPermission() {
      try {
        if (typeof bridge.requestNotificationPermission === 'function') {
          bridge.requestNotificationPermission();
        }
      } catch {}
    }
  };

  // 8. Signal native host once app module has finished booting.
  let readySent = false;
  function notifyReady() {
    if (readySent) return;
    if (window.__treinoApp) {
      readySent = true;
      try { bridge.onAppReady(); } catch {}
      return;
    }
    let tries = 0;
    const poll = setInterval(() => {
      tries++;
      if (window.__treinoApp || tries >= 40) {
        clearInterval(poll);
        if (!readySent) {
          readySent = true;
          try { bridge.onAppReady(); } catch {}
        }
      }
    }, 50);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', notifyReady, { once: true });
  } else {
    notifyReady();
  }
})();
