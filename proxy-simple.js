import express from 'express';
import cors from 'cors';
import fetch from 'node-fetch';
import https from 'https';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

// Create an HTTPS agent that ignores SSL certificate errors
const httpsAgent = new https.Agent({
  rejectUnauthorized: false
});

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const TIMER_STATE_FILE = path.join(__dirname, 'timer-state.json');
const SERVER_CONFIG_FILE = path.join(__dirname, 'server-config.json');
const PERSONAL_TASKS_FILE = path.join(__dirname, 'personal-tasks.json');
const APP_DATA_FILE = path.join(__dirname, 'app-data.json');
const APP_DATA_TMP_FILE = path.join(__dirname, 'app-data.json.tmp');

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MERGE_ARRAY_BY_ID_KEYS = new Set([
  'todos',
  'redmine_time_tracker_todos',
  'redmine_staged_time_entries',
  'redmine_notes_collection',
  'redmine_task_notes',
  'timeLogPresets',
  'redmine_time_log_presets',
  'redmine_personal_tasks',
]);
const MERGE_PHRASE_MAP_KEY = 'redmine_activity_phrases';
const MERGE_CUSTOM_HOLIDAYS_KEY = 'redmine_validation_custom_holidays_v1';

const app = express();

function isAllowedOrigin(origin) {
  if (!origin) return true; // non-browser / same-origin / curl
  try {
    const parsed = new URL(origin);
    if (parsed.protocol === 'chrome-extension:' || parsed.protocol === 'moz-extension:') {
      return true;
    }
    if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
      return true;
    }
    if (serverConfig.redmineUrl) {
      const configured = new URL(serverConfig.redmineUrl);
      if (parsed.origin === configured.origin) {
        return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

// Allow Chrome Private Network Access only for allowed origins
app.use((req, res, next) => {
  if (isAllowedOrigin(req.headers.origin)) {
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
  }
  next();
});

// Enable CORS for localhost frontend, browser extension, and configured Redmine origin
app.use(cors({
  origin: (origin, callback) => {
    if (isAllowedOrigin(origin)) {
      callback(null, true);
    } else {
      callback(new Error('Origin not allowed by proxy CORS policy'));
    }
  },
  credentials: true
}));

// In-memory server credentials config
let serverConfig = {
  redmineUrl: '',
  apiKey: ''
};

/**
 * Loads server configuration from persistent JSON file.
 */
function loadServerConfig() {
  try {
    if (fs.existsSync(SERVER_CONFIG_FILE)) {
      const data = fs.readFileSync(SERVER_CONFIG_FILE, 'utf-8');
      serverConfig = { ...serverConfig, ...JSON.parse(data) };
      console.log('🔒 Loaded server config (Redmine URL configured:', Boolean(serverConfig.redmineUrl), ')');
    }
  } catch (error) {
    console.error('⚠️ Could not load server-config.json:', error.message);
  }
}

/**
 * Saves server configuration to persistent JSON file.
 */
function saveServerConfig() {
  try {
    fs.writeFileSync(SERVER_CONFIG_FILE, JSON.stringify(serverConfig, null, 2), 'utf-8');
  } catch (error) {
    console.error('⚠️ Could not save server-config.json:', error.message);
  }
}

loadServerConfig();

// In-memory timer state
let currentTimer = {
  isRunning: false,
  issueId: null,
  issueSubject: '',
  projectName: '',
  activityId: null,
  activityName: '',
  startTime: null,
  elapsedMs: 0,
  lastNote: null,
  activities: [],
  lastUpdated: Date.now()
};

/**
 * Loads timer state from the persistent JSON file if available.
 */
function loadTimerState() {
  try {
    if (fs.existsSync(TIMER_STATE_FILE)) {
      const data = fs.readFileSync(TIMER_STATE_FILE, 'utf-8');
      const parsed = JSON.parse(data);
      currentTimer = { ...currentTimer, ...parsed };
      console.log('⏱️ Loaded timer state:', currentTimer);
    }
  } catch (error) {
    console.error('⚠️ Could not load timer-state.json:', error.message);
  }
}

/**
 * Saves current timer state to the persistent JSON file.
 */
function saveTimerState() {
  try {
    fs.writeFileSync(TIMER_STATE_FILE, JSON.stringify(currentTimer, null, 2), 'utf-8');
  } catch (error) {
    console.error('⚠️ Could not save timer-state.json:', error.message);
  }
}

// Initial load
loadTimerState();

// In-memory persistent app-data store
let appDataStore = {
  version: 1,
  updatedAt: null,
  data: Object.create(null)
};

function isSafeKey(key) {
  return typeof key === 'string' && key.length > 0 && !FORBIDDEN_KEYS.has(key);
}

function isPlainObject(val) {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

/**
 * Validates an incoming key-value map for app-data storage.
 * Rejects prototype-pollution keys and non-string values.
 */
function validateStringRecord(raw) {
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'Payload must be a JSON object mapping string keys to string values.' };
  }
  const clean = Object.create(null);
  const ownKeys = Object.getOwnPropertyNames(raw);
  for (const key of ownKeys) {
    if (!isSafeKey(key)) {
      return { ok: false, error: `Forbidden or invalid storage key: "${key}"` };
    }
    const val = raw[key];
    if (typeof val !== 'string') {
      return { ok: false, error: `Storage value for key "${key}" must be a string.` };
    }
    clean[key] = val;
  }
  return { ok: true, data: clean };
}

function toSerializableData(nullProtoObj) {
  const out = {};
  for (const key of Object.keys(nullProtoObj)) {
    if (isSafeKey(key) && typeof nullProtoObj[key] === 'string') {
      out[key] = nullProtoObj[key];
    }
  }
  return out;
}

/**
 * Loads app-data.json from disk into memory.
 */
function loadAppData() {
  try {
    if (fs.existsSync(APP_DATA_FILE)) {
      const raw = fs.readFileSync(APP_DATA_FILE, 'utf-8');
      const parsed = JSON.parse(raw);
      const nextData = Object.create(null);
      if (parsed && isPlainObject(parsed.data)) {
        for (const key of Object.getOwnPropertyNames(parsed.data)) {
          if (isSafeKey(key) && typeof parsed.data[key] === 'string') {
            nextData[key] = parsed.data[key];
          }
        }
      }
      appDataStore = {
        version: typeof parsed?.version === 'number' ? parsed.version : 1,
        updatedAt: typeof parsed?.updatedAt === 'string' ? parsed.updatedAt : null,
        data: nextData
      };
      console.log(`💾 Loaded app-data.json (${Object.keys(nextData).length} keys)`);
    }
  } catch (error) {
    console.error('⚠️ Could not load app-data.json:', error.message);
  }
}

/**
 * Atomically writes app-data.json to disk (temp file + rename, with Windows EPERM fallback).
 */
function saveAppDataAtomic() {
  appDataStore.version = 1;
  appDataStore.updatedAt = new Date().toISOString();
  const payload = {
    version: appDataStore.version,
    updatedAt: appDataStore.updatedAt,
    data: toSerializableData(appDataStore.data)
  };
  const serialized = JSON.stringify(payload, null, 2);

  try {
    fs.writeFileSync(APP_DATA_TMP_FILE, serialized, 'utf-8');
    try {
      fs.renameSync(APP_DATA_TMP_FILE, APP_DATA_FILE);
    } catch (renameErr) {
      // Fallback for Windows EPERM / EACCES / EBUSY rename races
      if (renameErr && ['EPERM', 'EACCES', 'EBUSY', 'EXDEV'].includes(renameErr.code)) {
        fs.writeFileSync(APP_DATA_FILE, serialized, 'utf-8');
        try {
          if (fs.existsSync(APP_DATA_TMP_FILE)) {
            fs.unlinkSync(APP_DATA_TMP_FILE);
          }
        } catch {
          // ignore temp cleanup failure
        }
      } else {
        throw renameErr;
      }
    }
  } catch (error) {
    try {
      if (fs.existsSync(APP_DATA_TMP_FILE)) {
        fs.unlinkSync(APP_DATA_TMP_FILE);
      }
    } catch {
      // ignore temp cleanup failure
    }
    throw error;
  }
}

function mergeJsonArrayById(existingRaw, incomingRaw) {
  let existingArr = [];
  let incomingArr = [];
  let existingValid = false;
  let incomingValid = false;

  if (typeof existingRaw === 'string' && existingRaw.trim()) {
    try {
      const parsed = JSON.parse(existingRaw);
      if (Array.isArray(parsed)) {
        existingArr = parsed;
        existingValid = true;
      }
    } catch {
      existingValid = false;
    }
  } else if (existingRaw === undefined) {
    existingValid = true;
  }

  try {
    const parsed = JSON.parse(incomingRaw);
    if (Array.isArray(parsed)) {
      incomingArr = parsed;
      incomingValid = true;
    }
  } catch {
    incomingValid = false;
  }

  if (!incomingValid || !existingValid) {
    return null;
  }

  const merged = [...existingArr];
  const seenIds = new Set();
  const seenSerialized = new Set();

  for (const item of existingArr) {
    if (item && typeof item === 'object' && item.id !== undefined && item.id !== null) {
      seenIds.add(String(item.id));
    } else {
      seenSerialized.add(JSON.stringify(item));
    }
  }

  let added = 0;
  for (const item of incomingArr) {
    if (item && typeof item === 'object' && item.id !== undefined && item.id !== null) {
      const idStr = String(item.id);
      if (!seenIds.has(idStr)) {
        seenIds.add(idStr);
        merged.push(item);
        added += 1;
      }
    } else {
      const serialized = JSON.stringify(item);
      if (!seenSerialized.has(serialized)) {
        seenSerialized.add(serialized);
        merged.push(item);
        added += 1;
      }
    }
  }

  return {
    value: JSON.stringify(merged),
    summary: { before: existingArr.length, after: merged.length, added }
  };
}

function mergePhraseMap(existingRaw, incomingRaw) {
  let existingMap = {};
  let incomingMap = {};

  if (typeof existingRaw === 'string' && existingRaw.trim()) {
    try {
      const parsed = JSON.parse(existingRaw);
      if (isPlainObject(parsed)) {
        existingMap = parsed;
      }
    } catch {
      existingMap = {};
    }
  }

  try {
    const parsed = JSON.parse(incomingRaw);
    if (!isPlainObject(parsed)) {
      return null;
    }
    incomingMap = parsed;
  } catch {
    return null;
  }

  const merged = Object.create(null);
  const lowerToCanonical = new Map();
  let beforeCount = 0;

  for (const key of Object.getOwnPropertyNames(existingMap)) {
    if (!isSafeKey(key)) continue;
    const arr = Array.isArray(existingMap[key]) ? existingMap[key] : [];
    const cleaned = [];
    const seen = new Set();
    for (const item of arr) {
      if (typeof item === 'string') {
        const trimmed = item.trim();
        const lowerItem = trimmed.toLowerCase();
        if (trimmed && !seen.has(lowerItem)) {
          seen.add(lowerItem);
          cleaned.push(trimmed);
        }
      }
    }
    merged[key] = cleaned;
    lowerToCanonical.set(key.trim().toLowerCase(), key);
    beforeCount += cleaned.length;
  }

  let added = 0;
  for (const key of Object.getOwnPropertyNames(incomingMap)) {
    if (!isSafeKey(key)) continue;
    const arr = Array.isArray(incomingMap[key]) ? incomingMap[key] : [];
    const norm = key.trim().toLowerCase();
    const canonical = lowerToCanonical.get(norm) || key.trim();
    if (!canonical || !isSafeKey(canonical)) continue;
    if (!merged[canonical]) {
      merged[canonical] = [];
      lowerToCanonical.set(norm, canonical);
    }
    const existingSet = new Set(merged[canonical].map((s) => s.toLowerCase()));
    for (const item of arr) {
      if (typeof item === 'string') {
        const trimmed = item.trim();
        const lowerItem = trimmed.toLowerCase();
        if (trimmed && !existingSet.has(lowerItem)) {
          existingSet.add(lowerItem);
          merged[canonical].push(trimmed);
          added += 1;
        }
      }
    }
  }

  return {
    value: JSON.stringify(merged),
    summary: { before: beforeCount, after: beforeCount + added, added }
  };
}

function mergeLegacyNoteObject(existingRaw, incomingRaw) {
  let existingObj = {};
  let incomingObj = {};

  if (typeof existingRaw === 'string' && existingRaw.trim()) {
    try {
      const parsed = JSON.parse(existingRaw);
      if (isPlainObject(parsed)) {
        existingObj = parsed;
      } else {
        return null;
      }
    } catch {
      return null;
    }
  }

  try {
    const parsed = JSON.parse(incomingRaw);
    if (!isPlainObject(parsed)) return null;
    incomingObj = parsed;
  } catch {
    return null;
  }

  const merged = Object.create(null);
  let beforeCount = 0;
  for (const k of Object.getOwnPropertyNames(existingObj)) {
    if (isSafeKey(k) && typeof existingObj[k] === 'string') {
      merged[k] = existingObj[k];
      beforeCount += 1;
    }
  }

  let added = 0;
  for (const k of Object.getOwnPropertyNames(incomingObj)) {
    if (isSafeKey(k) && typeof incomingObj[k] === 'string') {
      if (!(k in merged) || !merged[k].trim()) {
        if (!(k in merged)) added += 1;
        merged[k] = incomingObj[k];
      }
    }
  }

  return {
    value: JSON.stringify(merged),
    summary: { before: beforeCount, after: Object.keys(merged).length, added }
  };
}

function mergeCustomHolidays(existingRaw, incomingRaw) {
  let existing = { added: [], removed: [] };
  let incoming = { added: [], removed: [] };

  if (typeof existingRaw === 'string' && existingRaw.trim()) {
    try {
      const parsed = JSON.parse(existingRaw);
      if (isPlainObject(parsed)) {
        existing = {
          added: Array.isArray(parsed.added) ? parsed.added.filter((x) => typeof x === 'string') : [],
          removed: Array.isArray(parsed.removed) ? parsed.removed.filter((x) => typeof x === 'string') : [],
        };
      }
    } catch {
      // ignore
    }
  }

  try {
    const parsed = JSON.parse(incomingRaw);
    if (!isPlainObject(parsed)) return null;
    incoming = {
      added: Array.isArray(parsed.added) ? parsed.added.filter((x) => typeof x === 'string') : [],
      removed: Array.isArray(parsed.removed) ? parsed.removed.filter((x) => typeof x === 'string') : [],
    };
  } catch {
    return null;
  }

  const mergedAdded = Array.from(new Set([...existing.added, ...incoming.added]));
  const mergedRemoved = Array.from(new Set([...existing.removed, ...incoming.removed]));
  const before = existing.added.length + existing.removed.length;
  const after = mergedAdded.length + mergedRemoved.length;

  return {
    value: JSON.stringify({ added: mergedAdded, removed: mergedRemoved }),
    summary: { before, after, added: Math.max(0, after - before) }
  };
}

function countValueItems(key, rawValue) {
  if (typeof rawValue !== 'string') return 0;
  try {
    const parsed = JSON.parse(rawValue);
    if (Array.isArray(parsed)) return parsed.length;
    if (key === MERGE_PHRASE_MAP_KEY && isPlainObject(parsed)) {
      return Object.values(parsed).reduce((sum, v) => sum + (Array.isArray(v) ? v.length : 0), 0);
    }
    if (key === 'redmine_task_notes' && isPlainObject(parsed)) {
      return Object.keys(parsed).length;
    }
  } catch {
    // scalar string
  }
  return rawValue.length > 0 ? 1 : 0;
}

loadAppData();

// Parse JSON requests (25mb limit for rich task notes with embedded base64 images)
app.use(express.json({ limit: '25mb' }));

// Add request logging middleware
app.use((req, res, next) => {
  // Avoid excessive logs for frequent timer polling
  if (!req.url.startsWith('/timer')) {
    console.log(`${new Date().toISOString()} - ${req.method} ${req.url}`);
  }
  next();
});

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'OK', timestamp: new Date().toISOString() });
});

/**
 * Returns timer payload augmented with dynamically computed elapsed counters.
 */
function withComputedElapsed(timer) {
  const now = Date.now();
  const sessionMs = timer.isRunning && timer.startTime ? Math.max(0, now - timer.startTime) : 0;
  const totalMs = (timer.elapsedMs || 0) + sessionMs;
  return {
    ...timer,
    currentElapsedSeconds: Math.floor(totalMs / 1000),
    totalElapsedMs: totalMs
  };
}

/**
 * GET /timer - Returns the current timer state and dynamically computed elapsed seconds.
 */
app.get('/timer', (req, res) => {
  res.json(withComputedElapsed(currentTimer));
});

/**
 * POST /timer/start - Starts or resumes timer for a task.
 */
app.post('/timer/start', (req, res) => {
  const { issueId, issueSubject, projectName, activityId, activityName, resume } = req.body || {};
  const now = Date.now();

  const isSameIssue = Boolean(issueId) && String(currentTimer.issueId) === String(issueId);
  const isSameTaskless = !issueId && !currentTimer.issueId && Boolean(resume) && (currentTimer.elapsedMs || 0) > 0;
  const isSameTask = isSameIssue || isSameTaskless;

  if (currentTimer.isRunning && isSameTask) {
    // Already running this task
    return res.json({ status: 'already_running', timer: withComputedElapsed(currentTimer) });
  }

  // If running another task, accumulate its elapsed time first
  let newElapsedMs = 0;
  if (isSameTask) {
    newElapsedMs = currentTimer.elapsedMs || 0;
  }

  currentTimer = {
    isRunning: true,
    issueId: issueId ? String(issueId) : null,
    issueSubject: issueSubject || (isSameTask ? currentTimer.issueSubject : ''),
    projectName: projectName || (isSameTask ? currentTimer.projectName : ''),
    activityId: activityId || (isSameTask ? currentTimer.activityId : null),
    activityName: activityName || (isSameTask ? currentTimer.activityName : ''),
    startTime: now,
    elapsedMs: newElapsedMs,
    lastNote: isSameTask ? currentTimer.lastNote : null,
    activities: isSameTask && Array.isArray(currentTimer.activities) ? currentTimer.activities : [],
    lastUpdated: now
  };

  saveTimerState();
  console.log(`▶️ Timer started for issue #${issueId}: "${currentTimer.issueSubject}"`);
  res.json({ status: 'started', timer: withComputedElapsed(currentTimer) });
});

/**
 * POST /timer/stop - Stops/pauses the active timer and records optional activity description.
 */
app.post('/timer/stop', (req, res) => {
  const { note } = req.body || {};
  const now = Date.now();
  let sessionMs = 0;
  if (currentTimer.isRunning && currentTimer.startTime) {
    sessionMs = Math.max(0, now - currentTimer.startTime);
    currentTimer.elapsedMs = (currentTimer.elapsedMs || 0) + sessionMs;
  }

  if (note && typeof note === 'string' && note.trim()) {
    const trimmed = note.trim();
    if (!Array.isArray(currentTimer.activities)) {
      currentTimer.activities = [];
    }
    currentTimer.activities.push({
      text: trimmed,
      timestamp: now,
      durationSeconds: Math.floor(sessionMs / 1000)
    });
    currentTimer.lastNote = trimmed;
  } else {
    currentTimer.lastNote = null;
  }

  currentTimer.isRunning = false;
  currentTimer.startTime = null;
  currentTimer.lastUpdated = now;

  saveTimerState();
  console.log(`⏹️ Timer stopped for issue #${currentTimer.issueId}${currentTimer.lastNote ? ` with note: "${currentTimer.lastNote}"` : ''}`);
  res.json({ status: 'stopped', timer: withComputedElapsed(currentTimer) });
});

/**
 * POST /timer/sync - Synchronizes timer state from the web app.
 */
app.post('/timer/sync', (req, res) => {
  const update = req.body;
  if (update && typeof update === 'object') {
    const prevIssueId = currentTimer.issueId ? String(currentTimer.issueId) : null;
    const nextIssueId = update.issueId ? String(update.issueId) : null;
    const isResetToIdle = !update.isRunning && !nextIssueId && !(Number(update.elapsedMs) > 0);
    const issueChanged = nextIssueId !== prevIssueId;

    const nextTimer = {
      ...currentTimer,
      ...update,
      issueId: nextIssueId,
      lastUpdated: Date.now()
    };

    if (isResetToIdle) {
      nextTimer.lastNote = null;
      nextTimer.activities = [];
    } else if (issueChanged) {
      if (update.lastNote === undefined) {
        nextTimer.lastNote = null;
      }
      if (!Array.isArray(update.activities)) {
        nextTimer.activities = [];
      }
    }

    currentTimer = nextTimer;
    saveTimerState();
  }
  res.json({ status: 'synced', timer: withComputedElapsed(currentTimer) });
});

/**
 * GET /config - Returns public server configuration status.
 */
app.get('/config', (req, res) => {
  res.json({
    redmineUrl: serverConfig.redmineUrl || '',
    isConfigured: Boolean(serverConfig.apiKey && serverConfig.redmineUrl),
    hasApiKey: Boolean(serverConfig.apiKey)
  });
});

/**
 * POST /config - Updates stored credentials for Redmine connection.
 */
app.post('/config', (req, res) => {
  const { redmineUrl, apiKey } = req.body || {};
  if (typeof redmineUrl === 'string') {
    serverConfig.redmineUrl = redmineUrl.replace(/\/$/, '').trim();
  }
  if (typeof apiKey === 'string') {
    serverConfig.apiKey = apiKey.trim();
  }
  saveServerConfig();
  console.log('🔒 Updated server config (Redmine URL configured:', Boolean(serverConfig.redmineUrl), ')');
  res.json({
    status: 'saved',
    isConfigured: Boolean(serverConfig.apiKey && serverConfig.redmineUrl),
    redmineUrl: serverConfig.redmineUrl
  });
});

/**
 * GET /personal-tasks - Returns saved personal tasks from disk.
 */
app.get('/personal-tasks', (req, res) => {
  try {
    if (fs.existsSync(PERSONAL_TASKS_FILE)) {
      const data = fs.readFileSync(PERSONAL_TASKS_FILE, 'utf-8');
      return res.json(JSON.parse(data));
    }
  } catch (error) {
    console.error('⚠️ Could not read personal-tasks.json:', error.message);
  }
  res.json([]);
});

/**
 * POST /personal-tasks - Persists personal tasks array to disk.
 */
app.post('/personal-tasks', (req, res) => {
  try {
    const tasks = Array.isArray(req.body) ? req.body : [];
    fs.writeFileSync(PERSONAL_TASKS_FILE, JSON.stringify(tasks, null, 2), 'utf-8');
    res.json({ status: 'ok', count: tasks.length });
  } catch (error) {
    console.error('⚠️ Could not save personal-tasks.json:', error.message);
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /app-data - Returns persisted app-data.json contents and metadata.
 */
app.get('/app-data', (req, res) => {
  const exists = fs.existsSync(APP_DATA_FILE);
  res.json({
    exists,
    filePath: APP_DATA_FILE,
    version: appDataStore.version,
    updatedAt: appDataStore.updatedAt,
    data: toSerializableData(appDataStore.data)
  });
});

/**
 * PUT /app-data - Replaces the entire app-data store atomically.
 */
app.put('/app-data', (req, res) => {
  try {
    const body = req.body;
    const rawData = isPlainObject(body) && Object.prototype.hasOwnProperty.call(body, 'data')
      ? body.data
      : body;

    const validated = validateStringRecord(rawData);
    if (!validated.ok) {
      return res.status(400).json({ error: validated.error });
    }

    appDataStore.data = validated.data;
    saveAppDataAtomic();

    const keyCount = Object.keys(appDataStore.data).length;
    res.json({
      status: 'saved',
      updatedAt: appDataStore.updatedAt,
      keyCount
    });
  } catch (error) {
    console.error('⚠️ Could not replace app-data.json:', error.message);
    res.status(500).json({ error: error.message });
  }
});

/**
 * PATCH /app-data - Atomically sets and/or removes specific keys in app-data.json.
 */
app.patch('/app-data', (req, res) => {
  try {
    const body = req.body;
    if (!isPlainObject(body)) {
      return res.status(400).json({ error: 'PATCH body must be a JSON object with optional "set" and "remove".' });
    }

    const { set, remove } = body;

    // Validate both `set` and `remove` completely before mutating in-memory state
    let validatedSetData = null;
    if (set !== undefined) {
      const validatedSet = validateStringRecord(set);
      if (!validatedSet.ok) {
        return res.status(400).json({ error: validatedSet.error });
      }
      validatedSetData = validatedSet.data;
    }

    let validatedRemoveKeys = null;
    if (remove !== undefined) {
      if (!Array.isArray(remove)) {
        return res.status(400).json({ error: '"remove" must be an array of string keys.' });
      }
      for (const key of remove) {
        if (!isSafeKey(key)) {
          return res.status(400).json({ error: `Forbidden or invalid key in remove: "${String(key)}"` });
        }
      }
      validatedRemoveKeys = remove;
    }

    if (validatedSetData) {
      for (const key of Object.keys(validatedSetData)) {
        appDataStore.data[key] = validatedSetData[key];
      }
    }

    if (validatedRemoveKeys) {
      for (const key of validatedRemoveKeys) {
        delete appDataStore.data[key];
      }
    }

    saveAppDataAtomic();

    const keyCount = Object.keys(appDataStore.data).length;
    res.json({
      status: 'saved',
      updatedAt: appDataStore.updatedAt,
      keyCount
    });
  } catch (error) {
    console.error('⚠️ Could not patch app-data.json:', error.message);
    res.status(500).json({ error: error.message });
  }
});

/**
 * POST /app-data/import - Imports data in intelligent 'merge' (default) or 'overwrite' mode.
 */
app.post('/app-data/import', (req, res) => {
  try {
    const body = req.body;
    if (!isPlainObject(body)) {
      return res.status(400).json({ error: 'Import body must be a JSON object.' });
    }

    const mode = body.mode === undefined ? 'merge' : body.mode;
    if (mode !== 'merge' && mode !== 'overwrite') {
      return res.status(400).json({ error: 'Invalid import mode. Expected "merge" or "overwrite".' });
    }

    const validated = validateStringRecord(body.data);
    if (!validated.ok) {
      return res.status(400).json({ error: validated.error });
    }

    const incoming = validated.data;
    const importedKeys = [];
    const summary = {};

    for (const key of Object.keys(incoming)) {
      const incomingVal = incoming[key];
      const existingVal = appDataStore.data[key];

      if (mode === 'overwrite') {
        const before = countValueItems(key, existingVal);
        const after = countValueItems(key, incomingVal);
        appDataStore.data[key] = incomingVal;
        importedKeys.push(key);
        summary[key] = { before, after, added: Math.max(0, after - before) };
        continue;
      }

      // Intelligent 'merge' mode
      if (MERGE_ARRAY_BY_ID_KEYS.has(key)) {
        const arrayMerged = mergeJsonArrayById(existingVal, incomingVal);
        if (arrayMerged) {
          appDataStore.data[key] = arrayMerged.value;
          if (existingVal === undefined || arrayMerged.summary.added > 0) {
            importedKeys.push(key);
          }
          summary[key] = arrayMerged.summary;
          continue;
        }
        if (key === 'redmine_task_notes') {
          const objMerged = mergeLegacyNoteObject(existingVal, incomingVal);
          if (objMerged) {
            appDataStore.data[key] = objMerged.value;
            if (existingVal === undefined || objMerged.summary.added > 0) {
              importedKeys.push(key);
            }
            summary[key] = objMerged.summary;
            continue;
          }
        }
      } else if (key === MERGE_PHRASE_MAP_KEY) {
        const phraseMerged = mergePhraseMap(existingVal, incomingVal);
        if (phraseMerged) {
          appDataStore.data[key] = phraseMerged.value;
          if (existingVal === undefined || phraseMerged.summary.added > 0) {
            importedKeys.push(key);
          }
          summary[key] = phraseMerged.summary;
          continue;
        }
      } else if (key === MERGE_CUSTOM_HOLIDAYS_KEY) {
        const holidaysMerged = mergeCustomHolidays(existingVal, incomingVal);
        if (holidaysMerged) {
          appDataStore.data[key] = holidaysMerged.value;
          if (existingVal === undefined || holidaysMerged.summary.added > 0) {
            importedKeys.push(key);
          }
          summary[key] = holidaysMerged.summary;
          continue;
        }
      }

      // Scalar or fallback merge: preserve existing non-empty server value, fill if missing
      const hasExisting = typeof existingVal === 'string' && existingVal.length > 0;
      if (!hasExisting) {
        appDataStore.data[key] = incomingVal;
        importedKeys.push(key);
        summary[key] = { before: 0, after: 1, added: 1 };
      } else {
        summary[key] = { before: 1, after: 1, added: 0 };
      }
    }

    saveAppDataAtomic();

    res.json({
      status: 'imported',
      updatedAt: appDataStore.updatedAt,
      keyCount: Object.keys(appDataStore.data).length,
      importedKeys,
      summary
    });
  } catch (error) {
    console.error('⚠️ Could not import into app-data.json:', error.message);
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /app-data/export - Downloads app-data.json as an attachment.
 */
app.get('/app-data/export', (req, res) => {
  const payload = {
    version: appDataStore.version,
    updatedAt: appDataStore.updatedAt || new Date().toISOString(),
    data: toSerializableData(appDataStore.data)
  };
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="app-data.json"');
  res.send(JSON.stringify(payload, null, 2));
});

// Manual proxy for Redmine API
app.use('/api', async (req, res) => {
  try {
    console.log(`🔄 Proxying ${req.method} ${req.url} to Redmine...`);

    // Reload server config if not loaded in memory
    if (!serverConfig.redmineUrl || !serverConfig.apiKey) {
      loadServerConfig();
    }

    // Get the Redmine URL from headers or stored configuration
    let redmineBaseUrl = req.headers['x-redmine-url'] || serverConfig.redmineUrl || process.env.REDMINE_URL;

    // Fallback to origin / referer header if from browser extension or page
    if (!redmineBaseUrl && (req.headers.origin || req.headers.referer)) {
      try {
        const u = new URL(req.headers.origin || req.headers.referer);
        if (u.protocol.startsWith('http') && !u.hostname.includes('localhost') && !u.hostname.includes('127.0.0.1')) {
          redmineBaseUrl = u.origin;
        }
      } catch {}
    }

    if (!redmineBaseUrl) {
      return res.status(400).json({
        error: 'Missing Redmine URL',
        details: 'Please configure your Redmine URL in settings. The proxy needs either the X-Redmine-URL header, server config, or REDMINE_URL environment variable.',
        timestamp: new Date().toISOString()
      });
    }

    // Ensure the URL is valid http(s) and doesn't end with a slash
    let parsedBaseUrl;
    try {
      parsedBaseUrl = new URL(redmineBaseUrl);
      if (parsedBaseUrl.protocol !== 'http:' && parsedBaseUrl.protocol !== 'https:') {
        throw new Error('Invalid protocol');
      }
    } catch {
      return res.status(400).json({
        error: 'Invalid Redmine URL',
        details: 'Redmine URL must be a valid http:// or https:// URL.',
        timestamp: new Date().toISOString()
      });
    }
    redmineBaseUrl = redmineBaseUrl.replace(/\/$/, '');

    // Build the target URL
    const targetPath = req.url.replace(/^\/api/, '');
    const targetUrl = `${redmineBaseUrl}${targetPath}`;

    console.log(`🎯 Redmine Base URL: ${redmineBaseUrl}`);
    console.log(`🎯 Target URL: ${targetUrl}`);

    // Prepare headers for the Redmine request
    const proxyHeaders = {
      'Content-Type': 'application/json',
      'User-Agent': req.headers['user-agent'] || 'Redmine-Time-Tracker-Proxy/1.0'
    };

    // Only fall back to stored serverConfig.apiKey when targeting the configured Redmine origin
    let isConfiguredOrigin = false;
    if (serverConfig.redmineUrl) {
      try {
        isConfiguredOrigin = new URL(serverConfig.redmineUrl).origin === parsedBaseUrl.origin;
      } catch {
        isConfiguredOrigin = false;
      }
    }
    const activeApiKey = req.headers['x-redmine-api-key'] || (isConfiguredOrigin ? serverConfig.apiKey : '');
    if (activeApiKey) {
      proxyHeaders['X-Redmine-API-Key'] = activeApiKey;
    }

    console.log(`📤 Proxy headers:`, { ...proxyHeaders, 'X-Redmine-API-Key': activeApiKey ? '***' : 'missing' });

    // Make the request to Redmine (only use httpsAgent for https:// targets)
    const fetchOptions = {
      method: req.method,
      headers: proxyHeaders,
      timeout: 60000,
      ...(parsedBaseUrl.protocol === 'https:' ? { agent: httpsAgent } : {})
    };

    // Add body for POST/PUT requests
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.body) {
      fetchOptions.body = JSON.stringify(req.body);
    }

    const response = await fetch(targetUrl, fetchOptions);

    console.log(`✅ Redmine response: ${response.status} ${response.statusText}`);

    // Forward the response status
    res.status(response.status);

    // Forward response headers (excluding problematic ones such as www-authenticate to prevent browser basic auth popup)
    const responseHeaders = response.headers.raw();
    Object.keys(responseHeaders).forEach(key => {
      if (!['content-encoding', 'transfer-encoding', 'connection', 'www-authenticate'].includes(key.toLowerCase())) {
        const headerValue = Array.isArray(responseHeaders[key])
          ? responseHeaders[key][0]
          : responseHeaders[key];
        res.set(key, headerValue);
      }
    });

    // Get the response body
    const responseText = await response.text();
    console.log(`📄 Response body length: ${responseText.length} chars`);

    // Redmine returns HTTP 200 or 204 with an empty body on successful PUT
    if (response.status === 204 || (!responseText.trim() && response.ok)) {
      return res.status(200).json({ ok: true, status: response.status });
    }

    // Try to parse as JSON, fallback to text
    try {
      const jsonData = JSON.parse(responseText);
      res.json(jsonData);
    } catch (e) {
      res.send(responseText);
    }

  } catch (error) {
    console.error('=== PROXY ERROR ===');
    console.error('Error:', error.message);
    console.error('Error type:', error.name);
    console.error('Stack:', error.stack);
    console.error('==================');

    res.status(500).json({
      error: 'Proxy error',
      details: error.message,
      type: error.name,
      url: req.url,
      timestamp: new Date().toISOString()
    });
  }
});

const PORT = process.env.PORT || 3000;

const server = app.listen(PORT, () => {
  console.log(`🚀 Custom proxy server running on http://localhost:${PORT}`);
  console.log(`🔗 Redmine API accessible via http://localhost:${PORT}/api/`);
  console.log(`💚 Health check: http://localhost:${PORT}/health`);
});

server.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE') {
    console.log(`ℹ️ Proxy server is already running on port ${PORT}. Reusing existing instance.`);
    process.exit(0);
  } else {
    console.error('Proxy server error:', err);
  }
});
