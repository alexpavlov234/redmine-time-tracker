/// <summary>
/// Script controlling the compact Chrome extension popup dialog.
/// Displays live active/paused timer state matching the web app's FloatingSideTimer,
/// allows starting/pausing/resuming timers, opening/focusing the web app, configuring Redmine,
/// and syncing both the toolbar icon badge and open web app tabs immediately.
/// </summary>

document.addEventListener('DOMContentLoaded', async () => {
  const TIMER_API_BASE = 'http://localhost:3000/timer';
  const CONFIG_API_BASE = 'http://localhost:3000/config';
  const WEB_APP_URL = 'http://localhost:5173';
  const WEB_APP_TAB_PATTERNS = ['http://localhost:5173/*', 'http://127.0.0.1:5173/*'];

  const toggleEl = document.getElementById('toggle-enabled');
  const serverStatusEl = document.getElementById('server-status');
  const timerBoxEl = document.getElementById('timer-box');
  const activeTaskContent = document.getElementById('active-task-content');
  const openAppBtn = document.getElementById('open-app-btn');

  const toggleSettingsBtn = document.getElementById('toggle-settings-btn');
  const settingsPanelEl = document.getElementById('settings-panel');
  const redmineUrlInput = document.getElementById('cfg-redmine-url');
  const apiKeyInput = document.getElementById('cfg-api-key');
  const saveConfigBtn = document.getElementById('btn-save-config');
  const saveStatusEl = document.getElementById('cfg-save-status');

  const SVG_PLAY =
    '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M6 4l15 8-15 8V4z"/></svg>';
  const SVG_PAUSE =
    '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>';
  const SVG_EXTERNAL =
    '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>';

  let configuredRedmineUrl = '';
  let latestTimerData = null;
  let renderedStateKey = null;

  /// <summary>
  /// Escapes unsafe characters before inserting dynamic text into HTML.
  /// </summary>
  function escapeHtml(str) {
    if (str == null) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  /// <summary>
  /// Validates a safe http(s) Redmine base URL before constructing issue links.
  /// </summary>
  function getSafeRedmineBaseUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    try {
      const parsed = new URL(rawUrl.trim());
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.origin + parsed.pathname.replace(/\/+$/, '');
      }
    } catch {
      return '';
    }
    return '';
  }

  /// <summary>
  /// Activates an existing web app tab if open, otherwise opens a new tab.
  /// Prevents spawning duplicate tabs that compete over timer state.
  /// </summary>
  async function openOrFocusWebApp() {
    if (chrome?.tabs?.query) {
      try {
        const tabs = await chrome.tabs.query({ url: WEB_APP_TAB_PATTERNS });
        if (tabs && tabs.length > 0 && tabs[0].id) {
          const tab = tabs[0];
          await chrome.tabs.update(tab.id, { active: true });
          if (tab.windowId !== undefined && chrome.windows?.update) {
            await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
          }
          return;
        }
        await chrome.tabs.create({ url: WEB_APP_URL });
        return;
      } catch {
        // Fallback to window.open below
      }
    }
    window.open(WEB_APP_URL, '_blank', 'noopener,noreferrer');
  }

  if (openAppBtn) {
    openAppBtn.addEventListener('click', (e) => {
      e.preventDefault();
      openOrFocusWebApp();
    });
  }

  /// <summary>
  /// Updates the header connection status pill.
  /// </summary>
  function setServerBadge(online) {
    if (!serverStatusEl) return;
    serverStatusEl.className = online ? 'status-pill badge-online' : 'status-pill badge-offline';
    const textEl = serverStatusEl.querySelector('.status-text');
    if (textEl) {
      textEl.textContent = online ? 'Свързан' : 'Офлайн';
    }
  }

  /// <summary>
  /// Displays inline save feedback below the settings form.
  /// </summary>
  function showSaveStatus(message, isWarning = false) {
    if (!saveStatusEl) return;
    saveStatusEl.textContent = message;
    saveStatusEl.className = isWarning ? 'save-status is-warning' : 'save-status';
    saveStatusEl.style.display = 'block';
    setTimeout(() => {
      saveStatusEl.style.display = 'none';
    }, 3500);
  }

  /// <summary>
  /// Performs a fetch call to localhost:3000 with automatic 127.0.0.1 fallback.
  /// </summary>
  async function fetchWithFallback(url, options = {}) {
    try {
      return await fetch(url, options);
    } catch (err) {
      if (url.includes('http://localhost:3000')) {
        const fallbackUrl = url.replace('http://localhost:3000', 'http://127.0.0.1:3000');
        return await fetch(fallbackUrl, options);
      }
      throw err;
    }
  }

  /// <summary>
  /// Formats elapsed seconds into HH:MM:SS format matching the web app.
  /// </summary>
  function formatTime(totalSeconds) {
    const sec = Math.max(0, Math.floor(Number(totalSeconds) || 0));
    const hours = Math.floor(sec / 3600);
    const minutes = Math.floor((sec % 3600) / 60);
    const seconds = sec % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  }

  /// <summary>
  /// Formats elapsed seconds as a subtle decimal-hours equivalent when >= 60s.
  /// </summary>
  function formatDecimalHours(totalSeconds) {
    const sec = Math.max(0, Math.floor(Number(totalSeconds) || 0));
    if (sec < 60) return '';
    return `= ${(sec / 3600).toFixed(2)} ч`;
  }

  function notifyBackground(message) {
    if (!chrome?.runtime?.sendMessage) return;
    try {
      const maybePromise = chrome.runtime.sendMessage(message);
      if (maybePromise && typeof maybePromise.catch === 'function') {
        maybePromise.catch(() => {});
      }
    } catch {
      // Ignore background messaging errors
    }
  }

  // Settings drawer toggle
  if (toggleSettingsBtn && settingsPanelEl) {
    toggleSettingsBtn.addEventListener('click', () => {
      const isHidden = settingsPanelEl.hasAttribute('hidden');
      if (isHidden) {
        settingsPanelEl.removeAttribute('hidden');
        toggleSettingsBtn.setAttribute('aria-expanded', 'true');
      } else {
        settingsPanelEl.setAttribute('hidden', '');
        toggleSettingsBtn.setAttribute('aria-expanded', 'false');
      }
    });
  }

  // Load and bind toggle preference + Redmine URL
  if (chrome?.storage?.local) {
    try {
      const data = await chrome.storage.local.get({ extensionEnabled: true, redmineUrl: '', redmineApiKey: '' });
      if (toggleEl) toggleEl.checked = data.extensionEnabled !== false;
      if (data.redmineUrl) {
        configuredRedmineUrl = getSafeRedmineBaseUrl(data.redmineUrl);
        if (redmineUrlInput) redmineUrlInput.value = data.redmineUrl;
      }
      if (data.redmineApiKey && apiKeyInput) apiKeyInput.value = data.redmineApiKey;
    } catch {
      // Ignore storage read errors
    }

    if (toggleEl) {
      toggleEl.addEventListener('change', async () => {
        try {
          await chrome.storage.local.set({ extensionEnabled: toggleEl.checked });
        } catch {
          // Ignore storage write errors
        }
      });
    }
  }

  // Load server config if available
  (async () => {
    try {
      const res = await fetchWithFallback(CONFIG_API_BASE);
      if (res.ok) {
        const cfg = await res.json();
        if (cfg && cfg.redmineUrl) {
          const safeUrl = getSafeRedmineBaseUrl(cfg.redmineUrl);
          if (!configuredRedmineUrl && safeUrl) {
            configuredRedmineUrl = safeUrl;
            renderedStateKey = null;
          }
          if (redmineUrlInput && !redmineUrlInput.value) {
            redmineUrlInput.value = cfg.redmineUrl;
          }
        }
      }
    } catch {
      // Server may be offline
    }
  })();

  // Save config handler
  if (saveConfigBtn) {
    saveConfigBtn.addEventListener('click', async () => {
      const redmineUrl = redmineUrlInput ? redmineUrlInput.value.replace(/\/+$/, '').trim() : '';
      const apiKey = apiKeyInput ? apiKeyInput.value.trim() : '';
      if (redmineUrlInput) redmineUrlInput.value = redmineUrl;
      configuredRedmineUrl = getSafeRedmineBaseUrl(redmineUrl);
      renderedStateKey = null;

      if (chrome?.storage?.local) {
        try {
          await chrome.storage.local.set({ redmineUrl, redmineApiKey: apiKey });
        } catch {
          // Ignore storage errors
        }
      }

      try {
        const res = await fetchWithFallback(CONFIG_API_BASE, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ redmineUrl, apiKey }),
        });
        if (!res.ok) {
          throw new Error('Server rejected config');
        }
        showSaveStatus('Настройките бяха запазени успешно!', false);
      } catch {
        showSaveStatus(
          'Запазено в разширението, но сървърът на порт 3000 не отговаря.',
          true
        );
      }
    });
  }

  /// <summary>
  /// Fetches current timer state and refreshes the popup without destroying interactive buttons every second.
  /// </summary>
  async function refreshTimer() {
    try {
      const res = await fetchWithFallback(TIMER_API_BASE);
      if (!res.ok) throw new Error('Server error');

      const data = await res.json();
      latestTimerData = data;
      setServerBadge(true);
      notifyBackground({ type: 'TIMER_STATE_UPDATED', timer: data });

      const totalSeconds = Math.max(0, Math.floor(Number(data?.currentElapsedSeconds) || 0));
      const isRunning = Boolean(data && data.isRunning);
      const isPausedWithElapsed = !isRunning && totalSeconds > 0;

      if (isRunning || isPausedWithElapsed) {
        const hasIssueId =
          data.issueId !== null && data.issueId !== undefined && String(data.issueId).trim() !== '';
        const mode = isRunning ? 'running' : 'paused';
        const stateKey = `${mode}_${hasIssueId ? data.issueId : 'notask'}_${data.issueSubject || ''}_${data.projectName || ''}_${configuredRedmineUrl}`;

        if (timerBoxEl) {
          timerBoxEl.setAttribute('data-state', mode);
        }

        const formattedTime = formatTime(totalSeconds);
        const equivText = formatDecimalHours(totalSeconds);

        if (renderedStateKey === stateKey) {
          const displayEl = activeTaskContent.querySelector('.timer-display');
          const equivEl = activeTaskContent.querySelector('.timer-equiv');
          if (displayEl) {
            displayEl.textContent = formattedTime;
          }
          if (equivEl) {
            equivEl.textContent = equivText;
          }
          return;
        }

        renderedStateKey = stateKey;
        const safeSubject = escapeHtml(data.issueSubject || '');
        const safeProject = escapeHtml(data.projectName || '');
        const rawIssueId = hasIssueId ? String(data.issueId).trim() : '';
        const safeIssueId = escapeHtml(rawIssueId);

        let taskMarkup = '';
        if (hasIssueId) {
          const label = `#${safeIssueId}${safeSubject ? ` — ${safeSubject}` : ''}`;
          if (configuredRedmineUrl && /^\d+$/.test(rawIssueId)) {
            const issueHref = escapeHtml(`${configuredRedmineUrl}/issues/${rawIssueId}`);
            taskMarkup = `<a href="${issueHref}" target="_blank" rel="noopener noreferrer" title="${safeSubject || label}">${label}</a>`;
          } else {
            taskMarkup = `<span title="${safeSubject || label}">${label}</span>`;
          }
        } else {
          const fallbackLabel = safeSubject || 'Работа без задача';
          taskMarkup = `<span title="${fallbackLabel}">${fallbackLabel}</span>`;
        }

        const projectHtml = safeProject ? `<div class="timer-project">${safeProject}</div>` : '';
        const statePillHtml = isRunning
          ? '<span class="state-pill state-pill-running">Активен</span>'
          : '<span class="state-pill state-pill-paused">На пауза</span>';

        const primaryActionHtml = isRunning
          ? `<button id="popup-pause-btn" class="btn btn-pause" type="button">${SVG_PAUSE}<span>Пауза</span></button>`
          : `<button id="popup-resume-btn" class="btn btn-primary" type="button">${SVG_PLAY}<span>Продължи</span></button>`;

        activeTaskContent.innerHTML = `
          <div class="timer-top-row">
            <div class="timer-clock-group">
              <span class="timer-pulse-dot" aria-hidden="true"></span>
              <span class="timer-display">${formattedTime}</span>
              <span class="timer-equiv">${equivText}</span>
            </div>
            ${statePillHtml}
          </div>
          <div class="task-box">
            ${projectHtml}
            <div class="timer-task">${taskMarkup}</div>
          </div>
          <div class="actions-row">
            ${primaryActionHtml}
            <a href="${WEB_APP_URL}" target="_blank" rel="noopener noreferrer" id="popup-open-reports-btn" class="btn btn-light">
              ${SVG_EXTERNAL}
              <span>Отчети</span>
            </a>
          </div>
        `;

        const openReportsBtn = document.getElementById('popup-open-reports-btn');
        if (openReportsBtn) {
          openReportsBtn.addEventListener('click', (e) => {
            e.preventDefault();
            openOrFocusWebApp();
          });
        }

        if (isRunning) {
          const pauseBtn = document.getElementById('popup-pause-btn');
          if (pauseBtn) {
            pauseBtn.addEventListener('click', async () => {
              pauseBtn.disabled = true;
              try {
                const resStop = await fetchWithFallback(`${TIMER_API_BASE}/stop`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({}),
                });
                if (resStop.ok) {
                  try {
                    const result = await resStop.json();
                    notifyBackground({
                      type: 'EXTENSION_TIMER_ACTION',
                      timer: result?.timer || result,
                    });
                  } catch {
                    notifyBackground({ type: 'REFRESH_BADGE' });
                  }
                }
                await refreshTimer();
              } catch {
                // Allow retry if server call failed
              } finally {
                if (document.body.contains(pauseBtn)) {
                  pauseBtn.disabled = false;
                }
              }
            });
          }
        } else {
          const resumeBtn = document.getElementById('popup-resume-btn');
          if (resumeBtn) {
            resumeBtn.addEventListener('click', async () => {
              resumeBtn.disabled = true;
              const current = latestTimerData || data;
              try {
                const resStart = await fetchWithFallback(`${TIMER_API_BASE}/start`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    issueId: current.issueId || null,
                    issueSubject: current.issueSubject || 'Работа без задача',
                    projectName: current.projectName || '',
                    activityId: current.activityId || null,
                    activityName: current.activityName || '',
                    resume: true,
                  }),
                });
                if (resStart.ok) {
                  try {
                    const result = await resStart.json();
                    notifyBackground({
                      type: 'EXTENSION_TIMER_ACTION',
                      timer: result?.timer || result,
                    });
                  } catch {
                    notifyBackground({ type: 'REFRESH_BADGE' });
                  }
                }
                await refreshTimer();
              } catch {
                // Allow retry if server call failed
              } finally {
                if (document.body.contains(resumeBtn)) {
                  resumeBtn.disabled = false;
                }
              }
            });
          }
        }
      } else {
        if (timerBoxEl) {
          timerBoxEl.setAttribute('data-state', 'idle');
        }
        if (renderedStateKey !== 'idle') {
          renderedStateKey = 'idle';
          activeTaskContent.innerHTML = `
            <div class="empty-state">В момента няма активен таймер</div>
            <button id="popup-start-notask-btn" class="btn btn-primary btn-full" type="button">
              ${SVG_PLAY}
              <span>Старт без задача</span>
            </button>
          `;

          const startNoTaskBtn = document.getElementById('popup-start-notask-btn');
          if (startNoTaskBtn) {
            startNoTaskBtn.addEventListener('click', async () => {
              startNoTaskBtn.disabled = true;
              try {
                const resStart = await fetchWithFallback(`${TIMER_API_BASE}/start`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    issueId: null,
                    issueSubject: 'Работа без задача',
                    projectName: 'Обща дейност',
                  }),
                });
                if (resStart.ok) {
                  try {
                    const result = await resStart.json();
                    notifyBackground({
                      type: 'EXTENSION_TIMER_ACTION',
                      timer: result?.timer || result,
                    });
                  } catch {
                    notifyBackground({ type: 'REFRESH_BADGE' });
                  }
                }
                await refreshTimer();
              } catch {
                // Keep button usable if server call fails
              } finally {
                if (document.body.contains(startNoTaskBtn)) {
                  startNoTaskBtn.disabled = false;
                }
              }
            });
          }
        }
      }
    } catch {
      setServerBadge(false);
      if (timerBoxEl) {
        timerBoxEl.setAttribute('data-state', 'offline');
      }
      if (renderedStateKey !== 'offline') {
        renderedStateKey = 'offline';
        activeTaskContent.innerHTML = `
          <div class="offline-alert">
            Сървърът на порт 3000 не отговаря.<br>
            Стартирайте приложението с <strong>npm run dev</strong>.
          </div>
        `;
      }
      notifyBackground({ type: 'REFRESH_BADGE' });
    }
  }

  await refreshTimer();
  const interval = setInterval(refreshTimer, 1000);
  window.addEventListener('unload', () => clearInterval(interval));
});
