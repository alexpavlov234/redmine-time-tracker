/// <summary>
/// Lightweight content-script bridge injected on the Redmine Time Tracker web app
/// (http://localhost:5173/* and http://127.0.0.1:5173/*) for instantaneous bi-directional
/// timer sync between the web app and the browser extension.
/// </summary>

(function () {
  'use strict';

  if (typeof window.__rttAppBridgeCleanup === 'function') {
    try {
      window.__rttAppBridgeCleanup();
    } catch {
      // Ignore cleanup errors from invalidated contexts
    }
  }

  function onWindowMessage(event) {
    if (event.source !== window || event.origin !== window.location.origin) return;
    const payload = event.data;
    if (!payload || payload.source !== 'rtt-web-app' || payload.type !== 'TIMER_STATE_UPDATED') {
      return;
    }

    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id && chrome.runtime.sendMessage) {
      try {
        const maybePromise = chrome.runtime.sendMessage({
          type: 'WEB_APP_TIMER_SYNC',
          timer: payload.timer,
        });
        if (maybePromise && typeof maybePromise.catch === 'function') {
          maybePromise.catch(() => {});
        }
      } catch {
        // Ignore invalidated extension context errors
      }
    }
  }

  function onRuntimeMessage(message) {
    if (!message || message.type !== 'EXTENSION_TIMER_UPDATED' || !message.timer) return;
    try {
      window.postMessage(
        {
          source: 'rtt-extension',
          type: 'TIMER_STATE_UPDATED',
          timer: message.timer,
        },
        window.location.origin
      );
    } catch {
      // Ignore postMessage errors
    }
  }

  window.addEventListener('message', onWindowMessage);

  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener(onRuntimeMessage);
  }

  window.__rttAppBridgeCleanup = function () {
    window.removeEventListener('message', onWindowMessage);
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
      try {
        chrome.runtime.onMessage.removeListener(onRuntimeMessage);
      } catch {
        // Ignore errors when extension context is already gone
      }
    }
  };
})();
