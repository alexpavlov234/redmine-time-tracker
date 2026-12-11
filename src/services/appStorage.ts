/**
 * Client-side storage facade backed by the local proxy server's app-data.json file,
 * with synchronous in-memory cache and browser localStorage offline mirroring.
 */

const IS_DEV =
  typeof window !== 'undefined' &&
  (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');

export const APP_DATA_ENDPOINT = IS_DEV ? 'http://localhost:3000/app-data' : '/app-data';

const INIT_TIMEOUT_MS = 2500;
const DEBOUNCE_MS = 250;
const KEEPALIVE_MAX_BYTES = 60 * 1024;

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export const KNOWN_APP_STORAGE_KEYS = [
  'todos',
  'redmine_time_tracker_todos',
  'activeTodoId',
  'active_todo',
  'redmine_staged_time_entries',
  'redmine_notes_collection',
  'redmine_task_notes',
  'timeLogPresets',
  'redmine_time_log_presets',
  'redmine_personal_tasks',
  'redmine_activity_phrases',
  'appLanguage',
  'language',
  'usePerformedTasksList',
  'promptStatusOnStart',
  'floating_timer_collapsed',
  'floating_timer_anchor',
  'last_user_activity',
  'billableFieldId',
  'redmine_custom_fields_cache',
  'redmineApiKey',
  'redmineUrl',
  'hours_per_day',
  'pm_company_logo_data',
  'pm_logo_position',
  'pm_last_created_by',
  'pm_last_issued_by',
  'pm_global_hourly_rate',
  'pm_global_currency',
  'redmine_validation_custom_holidays_v1',
] as const;

const KNOWN_KEY_SET = new Set<string>(KNOWN_APP_STORAGE_KEYS);
const KNOWN_KEY_PREFIXES = ['last_activity_', 'pm_rate_'] as const;

export interface AppStorageCounts {
  notes: number;
  stagedEntries: number;
  todos: number;
  presets: number;
  activityPhraseGroups: number;
  activityPhrases: number;
  personalTasks: number;
  totalKeys: number;
}

export interface AppStorageStatus {
  initialized: boolean;
  connected: boolean;
  exists: boolean;
  filePath: string | null;
  version: number;
  updatedAt: string | null;
  lastSyncError: string | null;
  pendingChanges: number;
  autoMigratedKeys: string[];
  counts: AppStorageCounts;
}

export interface BrowserKeySummary {
  key: string;
  sizeBytes: number;
  itemCount: number | null;
  existsOnServer: boolean;
}

export interface BrowserMigrationPreview {
  keys: BrowserKeySummary[];
  totalKeys: number;
  totalBytes: number;
  missingOnServerCount: number;
  counts: AppStorageCounts;
  rawData: Record<string, string>;
}

export interface ImportKeySummary {
  before: number;
  after: number;
  added: number;
}

export interface MigrationResult {
  ok: boolean;
  mode: 'merge' | 'overwrite';
  updatedAt: string | null;
  keyCount: number;
  importedKeys: string[];
  summary: Record<string, ImportKeySummary>;
  error?: string;
}

export interface AppDataFile {
  version: number;
  updatedAt: string | null;
  data: Record<string, string>;
}

// In-memory synchronous cache
const memoryCache = new Map<string, string>();
const serverKeysSet = new Set<string>();
const pendingSet = new Map<string, string>();
const pendingRemove = new Set<string>();
const listeners = new Set<() => void>();

let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let initPromise: Promise<AppStorageStatus> | null = null;
let lifecycleListenersRegistered = false;

let currentStatus: AppStorageStatus = {
  initialized: false,
  connected: false,
  exists: false,
  filePath: null,
  version: 1,
  updatedAt: null,
  lastSyncError: null,
  pendingChanges: 0,
  autoMigratedKeys: [],
  counts: createEmptyCounts(),
};

function createEmptyCounts(): AppStorageCounts {
  return {
    notes: 0,
    stagedEntries: 0,
    todos: 0,
    presets: 0,
    activityPhraseGroups: 0,
    activityPhrases: 0,
    personalTasks: 0,
    totalKeys: 0,
  };
}

export function isValidStorageKey(key: string): boolean {
  return typeof key === 'string' && key.length > 0 && !FORBIDDEN_KEYS.has(key);
}

export function isTrackedAppKey(key: string): boolean {
  if (!isValidStorageKey(key)) return false;
  if (KNOWN_KEY_SET.has(key)) return true;
  return KNOWN_KEY_PREFIXES.some((prefix) => key.startsWith(prefix));
}

function safeLocalGet(key: string): string | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeLocalSet(key: string, value: string): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(key, value);
  } catch (err) {
    // Handle QuotaExceededError or private browsing gracefully
    console.warn(`[appStorage] Could not mirror "${key}" to localStorage:`, err);
  }
}

function safeLocalRemove(key: string): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Ignore storage removal errors
  }
}

function parseJsonArrayLength(raw: string | undefined): number {
  if (!raw) return 0;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.length : 0;
  } catch {
    return 0;
  }
}

function parseNotesCount(dataMap: Map<string, string> | Record<string, string>): number {
  const get = (k: string) => (dataMap instanceof Map ? dataMap.get(k) : dataMap[k]);
  const modern = get('redmine_notes_collection');
  if (modern) {
    return parseJsonArrayLength(modern);
  }
  const legacy = get('redmine_task_notes');
  if (!legacy) return 0;
  try {
    const parsed = JSON.parse(legacy);
    if (Array.isArray(parsed)) return parsed.length;
    if (parsed && typeof parsed === 'object') {
      return Object.values(parsed).filter((v) => typeof v === 'string' && v.trim().length > 0).length;
    }
  } catch {
    // ignore
  }
  return 0;
}

function parseActivityPhrasesCount(raw: string | undefined): { groups: number; phrases: number } {
  if (!raw) return { groups: 0, phrases: 0 };
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { groups: 0, phrases: 0 };
    }
    const entries = Object.entries(parsed);
    let groups = 0;
    let phrases = 0;
    for (const [, val] of entries) {
      if (Array.isArray(val) && val.length > 0) {
        groups += 1;
        phrases += val.filter((item) => typeof item === 'string' && item.trim().length > 0).length;
      }
    }
    return { groups, phrases };
  } catch {
    return { groups: 0, phrases: 0 };
  }
}

function computeCountsFromMap(dataMap: Map<string, string> | Record<string, string>): AppStorageCounts {
  const get = (k: string) => (dataMap instanceof Map ? dataMap.get(k) : dataMap[k]);
  const totalKeys = dataMap instanceof Map ? dataMap.size : Object.keys(dataMap).length;
  const phrasesStats = parseActivityPhrasesCount(get('redmine_activity_phrases'));

  return {
    notes: parseNotesCount(dataMap),
    stagedEntries: parseJsonArrayLength(get('redmine_staged_time_entries')),
    todos: parseJsonArrayLength(get('todos')) || parseJsonArrayLength(get('redmine_time_tracker_todos')),
    presets: parseJsonArrayLength(get('timeLogPresets')) || parseJsonArrayLength(get('redmine_time_log_presets')),
    activityPhraseGroups: phrasesStats.groups,
    activityPhrases: phrasesStats.phrases,
    personalTasks: parseJsonArrayLength(get('redmine_personal_tasks')),
    totalKeys,
  };
}

function estimateItemCount(key: string, value: string): number | null {
  try {
    const parsed = JSON.parse(value);
    if (Array.isArray(parsed)) return parsed.length;
    if (key === 'redmine_activity_phrases' && parsed && typeof parsed === 'object') {
      return Object.values(parsed).reduce<number>(
        (sum, arr) => sum + (Array.isArray(arr) ? arr.length : 0),
        0
      );
    }
    if (key === 'redmine_task_notes' && parsed && typeof parsed === 'object') {
      return Object.keys(parsed).length;
    }
    if (key === 'redmine_custom_fields_cache' && parsed && Array.isArray(parsed.fields)) {
      return parsed.fields.length;
    }
  } catch {
    // plain string value
  }
  return null;
}

function notifyListeners(): void {
  currentStatus = {
    ...currentStatus,
    pendingChanges: pendingSet.size + pendingRemove.size,
    counts: computeCountsFromMap(memoryCache),
  };
  listeners.forEach((listener) => {
    try {
      listener();
    } catch (err) {
      console.error('[appStorage] Listener error:', err);
    }
  });
}

function sanitizeRecord(raw: unknown): Record<string, string> {
  const result: Record<string, string> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return result;
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!isValidStorageKey(key)) continue;
    if (typeof val === 'string') {
      result[key] = val;
    }
  }
  return result;
}

function hydrateCacheFromBrowserLocalStorage(): Record<string, string> {
  const found: Record<string, string> = {};
  if (typeof window === 'undefined' || !window.localStorage) return found;

  try {
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (!key || !isTrackedAppKey(key)) continue;
      const val = window.localStorage.getItem(key);
      if (typeof val === 'string') {
        found[key] = val;
      }
    }
  } catch {
    // Fallback to checking known keys explicitly if enumeration fails
    for (const key of KNOWN_APP_STORAGE_KEYS) {
      const val = safeLocalGet(key);
      if (typeof val === 'string') {
        found[key] = val;
      }
    }
  }

  return found;
}

function applyServerDataToCache(serverData: Record<string, string>): void {
  memoryCache.clear();
  serverKeysSet.clear();
  for (const [key, val] of Object.entries(serverData)) {
    if (!isValidStorageKey(key) || typeof val !== 'string') continue;
    memoryCache.set(key, val);
    serverKeysSet.add(key);
    safeLocalSet(key, val);
  }
}

function dispatchDomainRefreshEvents(): void {
  if (typeof window === 'undefined') return;
  const events = [
    'redmine_notes_updated',
    'redmine_personal_tasks_updated',
    'timeLogPresetsUpdated',
    'redmine_activity_phrases_updated',
  ];
  for (const eventName of events) {
    try {
      window.dispatchEvent(new CustomEvent(eventName));
    } catch {
      // ignore
    }
  }
}

async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs: number = INIT_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

function scheduleFlush(): void {
  if (debounceTimer !== null) {
    clearTimeout(debounceTimer);
  }
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    void flushAppStorageInternal(false);
  }, DEBOUNCE_MS);
}

async function flushAppStorageInternal(useKeepalive: boolean): Promise<boolean> {
  if (debounceTimer !== null) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }

  if (pendingSet.size === 0 && pendingRemove.size === 0) {
    return true;
  }

  const setPayload: Record<string, string> = {};
  pendingSet.forEach((value, key) => {
    setPayload[key] = value;
  });
  const removePayload = Array.from(pendingRemove);

  pendingSet.clear();
  pendingRemove.clear();

  const bodyObj: { set?: Record<string, string>; remove?: string[] } = {};
  if (Object.keys(setPayload).length > 0) {
    bodyObj.set = setPayload;
  }
  if (removePayload.length > 0) {
    bodyObj.remove = removePayload;
  }

  const serializedBody = JSON.stringify(bodyObj);
  const canUseKeepalive = useKeepalive && serializedBody.length < KEEPALIVE_MAX_BYTES;

  try {
    const response = await fetch(APP_DATA_ENDPOINT, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: serializedBody,
      keepalive: canUseKeepalive,
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText}`);
    }

    const result = await response.json().catch(() => ({}));
    Object.keys(setPayload).forEach((k) => serverKeysSet.add(k));
    removePayload.forEach((k) => serverKeysSet.delete(k));

    currentStatus = {
      ...currentStatus,
      connected: true,
      exists: true,
      updatedAt: typeof result?.updatedAt === 'string' ? result.updatedAt : new Date().toISOString(),
      lastSyncError: null,
    };
    notifyListeners();
    return true;
  } catch (err) {
    // Re-queue failed changes unless superseded by newer mutations
    for (const [k, v] of Object.entries(setPayload)) {
      if (!pendingSet.has(k) && !pendingRemove.has(k)) {
        pendingSet.set(k, v);
      }
    }
    for (const k of removePayload) {
      if (!pendingSet.has(k) && !pendingRemove.has(k)) {
        pendingRemove.add(k);
      }
    }

    currentStatus = {
      ...currentStatus,
      connected: false,
      lastSyncError: err instanceof Error ? err.message : String(err),
    };
    notifyListeners();
    return false;
  }
}

function registerLifecycleFlushListeners(): void {
  if (lifecycleListenersRegistered || typeof window === 'undefined') return;
  lifecycleListenersRegistered = true;

  const flushOnUnload = () => {
    if (pendingSet.size > 0 || pendingRemove.size > 0) {
      void flushAppStorageInternal(true);
    }
  };

  window.addEventListener('pagehide', flushOnUnload);
  window.addEventListener('beforeunload', flushOnUnload);
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        flushOnUnload();
      }
    });
  }
}

/// <summary>
/// Synchronously reads a value from the in-memory app storage cache (falling back to localStorage when offline/uninitialized).
/// </summary>
export function getStorageItem(key: string): string | null {
  if (!isValidStorageKey(key)) return null;
  if (memoryCache.has(key)) {
    return memoryCache.get(key) ?? null;
  }
  if (!currentStatus.initialized || !currentStatus.connected) {
    const localVal = safeLocalGet(key);
    if (localVal !== null) {
      memoryCache.set(key, localVal);
    }
    return localVal;
  }
  return null;
}

/// <summary>
/// Synchronously updates the in-memory cache, mirrors to localStorage as an offline backup,
/// and queues a debounced PATCH write to the proxy server's app-data.json file.
/// </summary>
export function setStorageItem(key: string, value: string): void {
  if (!isValidStorageKey(key)) return;
  const strValue = String(value);

  const unchanged = memoryCache.has(key) && memoryCache.get(key) === strValue && !pendingRemove.has(key);
  if (unchanged) {
    return;
  }

  memoryCache.set(key, strValue);
  safeLocalSet(key, strValue);

  pendingRemove.delete(key);
  pendingSet.set(key, strValue);
  scheduleFlush();
  notifyListeners();
}

/// <summary>
/// Synchronously removes a key from the in-memory cache and localStorage mirror,
/// and queues a debounced deletion on the proxy server.
/// </summary>
export function removeStorageItem(key: string): void {
  if (!isValidStorageKey(key)) return;

  const existed = memoryCache.has(key) || pendingSet.has(key) || safeLocalGet(key) !== null;
  memoryCache.delete(key);
  safeLocalRemove(key);

  if (!existed && !serverKeysSet.has(key)) {
    return;
  }

  pendingSet.delete(key);
  pendingRemove.add(key);
  scheduleFlush();
  notifyListeners();
}

/// <summary>
/// Flushes all queued storage mutations to the proxy server immediately.
/// </summary>
export async function flushAppStorage(): Promise<boolean> {
  return flushAppStorageInternal(false);
}

/// <summary>
/// Returns the current storage connection and synchronization status snapshot.
/// </summary>
export function getAppStorageStatus(): AppStorageStatus {
  return {
    ...currentStatus,
    pendingChanges: pendingSet.size + pendingRemove.size,
    counts: computeCountsFromMap(memoryCache),
  };
}

/// <summary>
/// Subscribes to status and storage updates. Returns an unsubscribe callback.
/// </summary>
export function subscribeAppStorage(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/// <summary>
/// Initializes app storage on boot by loading app-data.json from the local proxy server
/// with a short timeout so the UI never blocks when offline. Automatically performs a safe
/// merge migration if app-data.json does not yet exist or lacks tracked keys present in browser localStorage.
/// </summary>
export async function initAppStorage(): Promise<AppStorageStatus> {
  if (initPromise) {
    return initPromise;
  }

  registerLifecycleFlushListeners();

  initPromise = (async () => {
    // 1. Pre-populate memory cache from browser localStorage as immediate fallback
    const browserData = hydrateCacheFromBrowserLocalStorage();
    for (const [key, val] of Object.entries(browserData)) {
      memoryCache.set(key, val);
    }

    try {
      const resp = await fetchWithTimeout(APP_DATA_ENDPOINT, { method: 'GET' }, INIT_TIMEOUT_MS);
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status} ${resp.statusText}`);
      }

      const payload = await resp.json();
      const serverExists = Boolean(payload?.exists);
      let serverData = sanitizeRecord(payload?.data);
      let updatedAt: string | null = typeof payload?.updatedAt === 'string' ? payload.updatedAt : null;
      const version = typeof payload?.version === 'number' ? payload.version : 1;
      const filePath = typeof payload?.filePath === 'string' ? payload.filePath : null;
      let autoMigratedKeys: string[] = [];
      let unmigratedBrowserKeys: Record<string, string> = {};
      let autoMigrationError: string | null = null;

      // 2. Auto-migrate browser localStorage keys if server file doesn't exist yet OR has missing tracked keys
      const browserKeys = Object.keys(browserData);
      if (browserKeys.length > 0) {
        const keysToMigrate: Record<string, string> = {};
        if (!serverExists) {
          Object.assign(keysToMigrate, browserData);
        } else {
          for (const key of browserKeys) {
            if (!(key in serverData)) {
              keysToMigrate[key] = browserData[key];
            }
          }
        }

        const migrateKeyNames = Object.keys(keysToMigrate);
        if (migrateKeyNames.length > 0) {
          try {
            const importResp = await fetchWithTimeout(
              `${APP_DATA_ENDPOINT}/import`,
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ data: keysToMigrate, mode: 'merge' }),
              },
              4000
            );
            if (importResp.ok) {
              const importJson = await importResp.json();
              autoMigratedKeys = Array.isArray(importJson?.importedKeys)
                ? importJson.importedKeys
                : migrateKeyNames;
              if (typeof importJson?.updatedAt === 'string') {
                updatedAt = importJson.updatedAt;
              }
              // Refresh authoritative data from server after migration
              const refreshResp = await fetchWithTimeout(APP_DATA_ENDPOINT, { method: 'GET' }, INIT_TIMEOUT_MS);
              if (refreshResp.ok) {
                const refreshed = await refreshResp.json();
                serverData = sanitizeRecord(refreshed?.data);
                if (typeof refreshed?.updatedAt === 'string') {
                  updatedAt = refreshed.updatedAt;
                }
              } else {
                serverData = { ...serverData, ...keysToMigrate };
              }
            } else {
              unmigratedBrowserKeys = keysToMigrate;
              autoMigrationError = `Auto-migration failed: HTTP ${importResp.status} ${importResp.statusText}`;
              console.warn('[appStorage]', autoMigrationError);
            }
          } catch (migrateErr) {
            unmigratedBrowserKeys = keysToMigrate;
            autoMigrationError = migrateErr instanceof Error ? migrateErr.message : String(migrateErr);
            console.warn('[appStorage] Auto-migration to server failed:', migrateErr);
          }
        }
      }

      // 3. Hydrate memory cache from authoritative server data & mirror to localStorage
      applyServerDataToCache(serverData);

      // Preserve any browser keys whose auto-migration failed so they are never lost in memory
      for (const [key, val] of Object.entries(unmigratedBrowserKeys)) {
        if (!memoryCache.has(key)) {
          memoryCache.set(key, val);
          pendingSet.set(key, val);
        }
      }

      currentStatus = {
        initialized: true,
        connected: true,
        exists: serverExists || autoMigratedKeys.length > 0,
        filePath,
        version,
        updatedAt,
        lastSyncError: autoMigrationError,
        pendingChanges: pendingSet.size + pendingRemove.size,
        autoMigratedKeys,
        counts: computeCountsFromMap(memoryCache),
      };
      notifyListeners();
      return getAppStorageStatus();
    } catch (err) {
      // Proxy offline or unreachable: gracefully use browser localStorage cache
      currentStatus = {
        initialized: true,
        connected: false,
        exists: false,
        filePath: null,
        version: 1,
        updatedAt: null,
        lastSyncError: err instanceof Error ? err.message : String(err),
        pendingChanges: pendingSet.size + pendingRemove.size,
        autoMigratedKeys: [],
        counts: computeCountsFromMap(memoryCache),
      };
      notifyListeners();
      return getAppStorageStatus();
    } finally {
      initPromise = null;
    }
  })();

  return initPromise;
}

/// <summary>
/// Scans window.localStorage for all known Redmine Time Tracker keys and returns a preview
/// showing sizes, item counts, and which keys are missing from the server file.
/// </summary>
export function scanBrowserLocalStorage(): BrowserMigrationPreview {
  const rawData = hydrateCacheFromBrowserLocalStorage();
  const keys: BrowserKeySummary[] = [];
  let totalBytes = 0;
  let missingOnServerCount = 0;

  for (const [key, value] of Object.entries(rawData)) {
    const sizeBytes = new Blob([value]).size;
    totalBytes += sizeBytes;
    const existsOnServer = serverKeysSet.has(key);
    if (!existsOnServer) {
      missingOnServerCount += 1;
    }
    keys.push({
      key,
      sizeBytes,
      itemCount: estimateItemCount(key, value),
      existsOnServer,
    });
  }

  keys.sort((a, b) => a.key.localeCompare(b.key));

  return {
    keys,
    totalKeys: keys.length,
    totalBytes,
    missingOnServerCount,
    counts: computeCountsFromMap(rawData),
    rawData,
  };
}

/// <summary>
/// Imports a key-value map into the server's app-data.json file using either intelligent 'merge'
/// or 'overwrite' mode, then refreshes the local memory cache and offline localStorage mirror.
/// </summary>
export async function importAppDataToServer(
  payload: Record<string, string>,
  mode: 'merge' | 'overwrite' = 'merge'
): Promise<MigrationResult> {
  const sanitized = sanitizeRecord(payload);
  const keyNames = Object.keys(sanitized);

  if (keyNames.length === 0) {
    return {
      ok: true,
      mode,
      updatedAt: currentStatus.updatedAt,
      keyCount: memoryCache.size,
      importedKeys: [],
      summary: {},
    };
  }

  try {
    // Ensure any pending local edits are flushed before importing
    await flushAppStorageInternal(false);

    const response = await fetch(`${APP_DATA_ENDPOINT}/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data: sanitized, mode }),
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw new Error(errText || `HTTP ${response.status} ${response.statusText}`);
    }

    const result = await response.json();

    // Refresh full dataset from server so memory cache & localStorage mirror are 100% consistent
    const refreshResp = await fetchWithTimeout(APP_DATA_ENDPOINT, { method: 'GET' }, 4000);
    if (refreshResp.ok) {
      const refreshed = await refreshResp.json();
      const serverData = sanitizeRecord(refreshed?.data);
      applyServerDataToCache(serverData);
      currentStatus = {
        ...currentStatus,
        initialized: true,
        connected: true,
        exists: Boolean(refreshed?.exists),
        filePath: typeof refreshed?.filePath === 'string' ? refreshed.filePath : currentStatus.filePath,
        version: typeof refreshed?.version === 'number' ? refreshed.version : currentStatus.version,
        updatedAt: typeof refreshed?.updatedAt === 'string' ? refreshed.updatedAt : result?.updatedAt ?? null,
        lastSyncError: null,
      };
    }

    notifyListeners();
    dispatchDomainRefreshEvents();

    return {
      ok: true,
      mode,
      updatedAt: typeof result?.updatedAt === 'string' ? result.updatedAt : currentStatus.updatedAt,
      keyCount: typeof result?.keyCount === 'number' ? result.keyCount : memoryCache.size,
      importedKeys: Array.isArray(result?.importedKeys) ? result.importedKeys : keyNames,
      summary: result?.summary && typeof result.summary === 'object' ? result.summary : {},
    };
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    currentStatus = {
      ...currentStatus,
      connected: false,
      lastSyncError: errorMsg,
    };
    notifyListeners();
    return {
      ok: false,
      mode,
      updatedAt: currentStatus.updatedAt,
      keyCount: memoryCache.size,
      importedKeys: [],
      summary: {},
      error: errorMsg,
    };
  }
}

/// <summary>
/// Extracts all tracked Redmine Time Tracker keys from window.localStorage and migrates them
/// to the proxy server's app-data.json file.
/// </summary>
export async function migrateBrowserDataToServer(
  mode: 'merge' | 'overwrite' = 'merge'
): Promise<MigrationResult> {
  const preview = scanBrowserLocalStorage();
  return importAppDataToServer(preview.rawData, mode);
}

/// <summary>
/// Exports the current server app-data.json structure (falling back to the in-memory cache if offline).
/// </summary>
export async function exportServerAppData(): Promise<AppDataFile> {
  await flushAppStorageInternal(false);

  try {
    const resp = await fetchWithTimeout(APP_DATA_ENDPOINT, { method: 'GET' }, 4000);
    if (resp.ok) {
      const payload = await resp.json();
      return {
        version: typeof payload?.version === 'number' ? payload.version : 1,
        updatedAt: typeof payload?.updatedAt === 'string' ? payload.updatedAt : new Date().toISOString(),
        data: sanitizeRecord(payload?.data),
      };
    }
  } catch {
    // Fall back to in-memory cache
  }

  const data: Record<string, string> = {};
  memoryCache.forEach((value, key) => {
    data[key] = value;
  });

  return {
    version: currentStatus.version || 1,
    updatedAt: currentStatus.updatedAt || new Date().toISOString(),
    data,
  };
}
