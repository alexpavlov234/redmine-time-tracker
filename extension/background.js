/// <summary>
/// Background service worker for Redmine Time Tracker extension.
/// Proxies API requests to localhost:3000 (with 127.0.0.1 fallback) to bypass browser mixed-content
/// and Private Network Access restrictions, re-injects content scripts on extension reload,
/// and keeps the toolbar icon badge + tooltip synced with the live timer state.
/// </summary>

const TIMER_API_URL = 'http://localhost:3000/timer';
const ALARM_NAME = 'rtt-timer-badge-poll';
const WEB_APP_TAB_PATTERNS = ['http://localhost:5173/*', 'http://127.0.0.1:5173/*'];

const COLOR_RUNNING = '#228be6';
const COLOR_PAUSED = '#fd7e14';
const COLOR_TEXT = '#ffffff';

let cachedTimerState = {
  offline: true,
  isRunning: false,
  startTime: null,
  elapsedMs: 0,
  issueId: null,
  issueSubject: '',
  projectName: '',
  syncedAt: 0,
};

let lastTabSyncAt = 0;
let lastServerPollAt = 0;

/// <summary>
/// Executes a fetch call against the target localhost URL, falling back to 127.0.0.1 if localhost resolution fails.
/// </summary>
/// <param name="url">Target endpoint URL.</param>
/// <param name="options">Fetch configuration options.</param>
/// <returns>The resolved Response object.</returns>
async function fetchWithFallback(url, options = {}) {
  try {
    return await fetch(url, options);
  } catch (primaryError) {
    if (url.includes('http://localhost:3000')) {
      const fallbackUrl = url.replace('http://localhost:3000', 'http://127.0.0.1:3000');
      return await fetch(fallbackUrl, options);
    }
    throw primaryError;
  }
}

/// <summary>
/// Formats elapsed seconds into a compact badge string that fits Chrome's 4-character badge limit.
/// </summary>
function formatBadgeTime(totalSeconds, isRunning) {
  const sec = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  if (sec === 0) {
    return isRunning ? '0s' : '';
  }
  if (sec < 60) {
    return `${sec}s`;
  }
  if (sec < 3600) {
    return `${Math.floor(sec / 60)}m`;
  }
  if (sec < 36000) {
    const hours = Math.floor(sec / 3600);
    const minutes = Math.floor((sec % 3600) / 60);
    return `${hours}:${String(minutes).padStart(2, '0')}`;
  }
  return `${Math.floor(sec / 3600)}h`;
}

/// <summary>
/// Formats elapsed seconds as HH:MM:SS for the extension icon tooltip.
/// </summary>
function formatFullTime(totalSeconds) {
  const sec = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const hours = Math.floor(sec / 3600);
  const minutes = Math.floor((sec % 3600) / 60);
  const seconds = sec % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

function getLiveElapsedSeconds() {
  const baseMs = Number(cachedTimerState.elapsedMs) || 0;
  const sessionMs =
    cachedTimerState.isRunning && typeof cachedTimerState.startTime === 'number'
      ? Math.max(0, Date.now() - cachedTimerState.startTime)
      : 0;
  return Math.floor((baseMs + sessionMs) / 1000);
}

function setActionBadge(text, bgColor, title) {
  try {
    chrome.action.setBadgeText({ text });
    if (bgColor) {
      chrome.action.setBadgeBackgroundColor({ color: bgColor });
      if (typeof chrome.action.setBadgeTextColor === 'function') {
        chrome.action.setBadgeTextColor({ color: COLOR_TEXT });
      }
    }
    if (title) {
      chrome.action.setTitle({ title });
    }
  } catch {
    // Ignore chrome.action errors during worker teardown
  }
}

/// <summary>
/// Updates the extension toolbar icon badge and hover tooltip from cachedTimerState.
/// </summary>
function renderBadgeFromCache() {
  if (cachedTimerState.offline) {
    setActionBadge('', null, 'Redmine Time Tracker — Офлайн');
    return;
  }

  const totalSec = getLiveElapsedSeconds();
  const hasIssueId =
    cachedTimerState.issueId !== null &&
    cachedTimerState.issueId !== undefined &&
    String(cachedTimerState.issueId).trim() !== '';
  const subject = (cachedTimerState.issueSubject || '').trim();
  const taskLabel = hasIssueId
    ? `#${cachedTimerState.issueId}${subject ? ` ${subject}` : ''}`
    : subject || 'Работа без задача';
  const project = (cachedTimerState.projectName || '').trim();
  const projectSuffix = project ? ` (${project})` : '';

  if (cachedTimerState.isRunning) {
    setActionBadge(
      formatBadgeTime(totalSec, true),
      COLOR_RUNNING,
      `▶ ${formatFullTime(totalSec)} — ${taskLabel}${projectSuffix}`
    );
    return;
  }

  if (totalSec > 0) {
    setActionBadge(
      formatBadgeTime(totalSec, false),
      COLOR_PAUSED,
      `⏸ ${formatFullTime(totalSec)} (На пауза) — ${taskLabel}${projectSuffix}`
    );
    return;
  }

  setActionBadge('', null, 'Redmine Time Tracker — Няма активен таймер');
}

/// <summary>
/// Normalizes a server timer payload into cachedTimerState and immediately updates the badge.
/// </summary>
function applyTimerPayload(data) {
  if (!data || typeof data !== 'object') return;
  const isRunning = Boolean(data.isRunning);
  const startTime = isRunning
    ? typeof data.startTime === 'number'
      ? data.startTime
      : Date.now()
    : null;

  let elapsedMs = 0;
  if (typeof data.elapsedMs === 'number' && !Number.isNaN(data.elapsedMs)) {
    elapsedMs = Math.max(0, data.elapsedMs);
  } else if (!isRunning && typeof data.currentElapsedSeconds === 'number') {
    elapsedMs = Math.max(0, data.currentElapsedSeconds * 1000);
  }

  cachedTimerState = {
    offline: false,
    isRunning,
    startTime,
    elapsedMs,
    issueId: data.issueId !== undefined ? data.issueId : null,
    issueSubject: typeof data.issueSubject === 'string' ? data.issueSubject : '',
    projectName: typeof data.projectName === 'string' ? data.projectName : '',
    syncedAt: Date.now(),
  };

  renderBadgeFromCache();
}

/// <summary>
/// Polls the local proxy server for the current timer state with a 3s timeout.
/// </summary>
async function syncTimerFromServer() {
  lastServerPollAt = Date.now();
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 3000);
  try {
    const response = await fetchWithFallback(TIMER_API_URL, { signal: controller.signal });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const data = await response.json();
    applyTimerPayload(data);
    return data;
  } catch {
    cachedTimerState = {
      ...cachedTimerState,
      offline: true,
    };
    renderBadgeFromCache();
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

/// <summary>
/// Pushes an extension-originated timer update immediately to all open web app tabs.
/// </summary>
async function notifyWebAppTabs(timerPayload) {
  if (!timerPayload || !chrome.tabs || !chrome.tabs.query) return;
  try {
    const tabs = await chrome.tabs.query({ url: WEB_APP_TAB_PATTERNS });
    for (const tab of tabs) {
      if (!tab.id) continue;
      try {
        chrome.tabs.sendMessage(
          tab.id,
          { type: 'EXTENSION_TIMER_UPDATED', timer: timerPayload },
          () => {
            void chrome.runtime.lastError;
          }
        );
      } catch {
        // Ignore unloaded or closed tabs
      }
    }
  } catch {
    // Ignore tab query errors
  }
}

/// <summary>
/// Ensures a recurring chrome.alarms poll exists to wake the MV3 service worker periodically.
/// </summary>
function ensureAlarm() {
  if (!chrome.alarms) return;
  try {
    chrome.alarms.create(ALARM_NAME, { periodInMinutes: 0.5 });
  } catch {
    try {
      chrome.alarms.create(ALARM_NAME, { periodInMinutes: 1 });
    } catch {
      // Ignore alarm creation errors
    }
  }
}

if (chrome.alarms && chrome.alarms.onAlarm) {
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm && alarm.name === ALARM_NAME) {
      syncTimerFromServer();
    }
  });
}

if (chrome.runtime.onStartup) {
  chrome.runtime.onStartup.addListener(() => {
    ensureAlarm();
    syncTimerFromServer();
  });
}

if (chrome.tabs && chrome.tabs.onActivated) {
  chrome.tabs.onActivated.addListener(() => {
    const now = Date.now();
    if (now - lastTabSyncAt >= 3000) {
      lastTabSyncAt = now;
      syncTimerFromServer();
    }
  });
}

/// <summary>
/// Re-injects content script and stylesheet into already open Redmine issue tabs upon extension install or reload.
/// </summary>
chrome.runtime.onInstalled.addListener(async () => {
  ensureAlarm();
  syncTimerFromServer();
  try {
    const tabs = await chrome.tabs.query({ url: ['*://*/*issues/*', '*://*/*time_entries*', '*://*/*projects/*'] });
    for (const tab of tabs) {
      if (!tab.id) continue;
      try {
        await chrome.scripting.insertCSS({
          target: { tabId: tab.id },
          files: ['content.css'],
        });
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: ['content.js'],
        });
      } catch {
        // Ignore restricted or unloaded tabs
      }
    }

    const webAppTabs = await chrome.tabs.query({ url: WEB_APP_TAB_PATTERNS });
    for (const tab of webAppTabs) {
      if (!tab.id) continue;
      try {
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: ['app-bridge.js'],
        });
      } catch {
        // Ignore restricted or unloaded tabs
      }
    }
  } catch {
    // Ignore tab query errors
  }
});

/// <summary>
/// Listens for API_REQUEST, WEB_APP_TIMER_SYNC, EXTENSION_TIMER_ACTION, TIMER_STATE_UPDATED,
/// and REFRESH_BADGE messages from content scripts, app bridge, and popup.
/// </summary>
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== 'object') return undefined;

  if (message.type === 'WEB_APP_TIMER_SYNC') {
    applyTimerPayload(message.timer);
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'EXTENSION_TIMER_ACTION') {
    applyTimerPayload(message.timer);
    notifyWebAppTabs(message.timer);
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'TIMER_STATE_UPDATED') {
    applyTimerPayload(message.timer);
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'REFRESH_BADGE') {
    syncTimerFromServer()
      .then(() => sendResponse({ ok: true }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (message.type === 'API_REQUEST') {
    (async () => {
      const { url, options = {} } = message;
      try {
        const response = await fetchWithFallback(url, options);
        const text = await response.text();
        let data = null;
        try {
          data = JSON.parse(text);
        } catch {
          data = text;
        }

        if (response.ok && typeof url === 'string' && url.includes('/timer')) {
          const isTimerMutation = url.includes('/timer/start') || url.includes('/timer/stop');
          const timerObj =
            data && typeof data === 'object' && data.timer
              ? data.timer
              : data && typeof data === 'object' && 'isRunning' in data
              ? data
              : null;

          if (timerObj) {
            applyTimerPayload(timerObj);
            if (isTimerMutation) {
              notifyWebAppTabs(timerObj);
            }
          } else {
            const synced = await syncTimerFromServer();
            if (isTimerMutation && synced) {
              notifyWebAppTabs(synced);
            }
          }
        }

        sendResponse({
          ok: response.ok,
          status: response.status,
          statusText: response.statusText,
          data,
        });
      } catch (error) {
        sendResponse({
          ok: false,
          error: error?.message || 'Network request failed',
        });
      }
    })();

    return true; // Keep message channel open for asynchronous response
  }

  return undefined;
});

// Keep badge ticking every second while the service worker stays active and re-sync periodically
setInterval(() => {
  const now = Date.now();
  const pollIntervalMs = cachedTimerState.isRunning ? 5000 : 15000;
  if (now - lastServerPollAt >= pollIntervalMs) {
    syncTimerFromServer();
    return;
  }
  if (cachedTimerState.isRunning && !cachedTimerState.offline) {
    renderBadgeFromCache();
  }
}, 1000);

// Initial sync when service worker starts
ensureAlarm();
syncTimerFromServer();
