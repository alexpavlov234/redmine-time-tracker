import { getStorageItem, setStorageItem } from './appStorage';

export const ACTIVITY_PHRASES_STORAGE_KEY = 'redmine_activity_phrases';
export const ACTIVITY_PHRASES_UPDATED_EVENT = 'redmine_activity_phrases_updated';

export type ActivityPhrasesMap = Record<string, string[]>;

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function dispatchPhrasesUpdated(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(ACTIVITY_PHRASES_UPDATED_EVENT));
  }
}

/// <summary>
/// Finds the canonical stored key for an activity name using case-insensitive trimmed matching.
/// </summary>
export function findActivityPhraseKey(
  map: ActivityPhrasesMap,
  activityName: string
): string | undefined {
  const target = activityName.trim().toLowerCase();
  if (!target) return undefined;
  return Object.keys(map).find(k => k.trim().toLowerCase() === target);
}

function sanitizePhrasesMap(raw: unknown): ActivityPhrasesMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }

  const result: ActivityPhrasesMap = {};

  for (const [rawKey, rawVal] of Object.entries(raw as Record<string, unknown>)) {
    const cleanKey = rawKey.trim();
    if (!cleanKey || FORBIDDEN_KEYS.has(cleanKey)) continue;
    if (!Array.isArray(rawVal)) continue;

    const existingKey = findActivityPhraseKey(result, cleanKey);
    const targetKey = existingKey || cleanKey;
    const targetList = existingKey ? result[existingKey] : [];
    const seenLower = new Set(targetList.map(p => p.toLowerCase()));

    for (const item of rawVal) {
      if (typeof item !== 'string') continue;
      const trimmed = item.trim();
      if (!trimmed) continue;
      const lower = trimmed.toLowerCase();
      if (!seenLower.has(lower)) {
        seenLower.add(lower);
        targetList.push(trimmed);
      }
    }

    if (targetList.length > 0) {
      result[targetKey] = targetList;
    }
  }

  return result;
}

function persistPhrasesMap(map: ActivityPhrasesMap): ActivityPhrasesMap {
  const clean = sanitizePhrasesMap(map);
  setStorageItem(ACTIVITY_PHRASES_STORAGE_KEY, JSON.stringify(clean));
  dispatchPhrasesUpdated();
  return clean;
}

/// <summary>
/// Returns all saved per-activity report phrases from storage.
/// </summary>
export function getAllActivityPhrases(): ActivityPhrasesMap {
  try {
    const raw = getStorageItem(ACTIVITY_PHRASES_STORAGE_KEY);
    if (!raw) return {};
    return sanitizePhrasesMap(JSON.parse(raw));
  } catch (err) {
    console.error('Failed to read activity phrases:', err);
    return {};
  }
}

/// <summary>
/// Looks up saved phrases for an activity name using case-insensitive trimmed matching.
/// </summary>
export function getPhrasesForActivity(
  activityName: string | undefined | null,
  sourceMap?: ActivityPhrasesMap
): string[] {
  if (!activityName || !activityName.trim()) return [];
  const map = sourceMap ?? getAllActivityPhrases();
  const key = findActivityPhraseKey(map, activityName);
  return key ? [...map[key]] : [];
}

/// <summary>
/// Adds a non-empty trimmed phrase to an activity group, avoiding case-insensitive duplicates.
/// </summary>
export function addActivityPhrase(
  activityName: string,
  phrase: string
): ActivityPhrasesMap {
  const cleanActivity = activityName.trim();
  const cleanPhrase = phrase.trim();
  const map = getAllActivityPhrases();
  if (!cleanActivity || !cleanPhrase || FORBIDDEN_KEYS.has(cleanActivity)) {
    return map;
  }

  const existingKey = findActivityPhraseKey(map, cleanActivity);
  const key = existingKey || cleanActivity;
  const currentList = existingKey ? [...map[existingKey]] : [];

  if (currentList.some(p => p.toLowerCase() === cleanPhrase.toLowerCase())) {
    return map;
  }

  currentList.push(cleanPhrase);
  return persistPhrasesMap({ ...map, [key]: currentList });
}

/// <summary>
/// Updates an existing phrase by index within an activity group.
/// </summary>
export function updateActivityPhrase(
  activityName: string,
  index: number,
  newPhrase: string
): ActivityPhrasesMap {
  const cleanPhrase = newPhrase.trim();
  const map = getAllActivityPhrases();
  if (!cleanPhrase) return map;

  const key = findActivityPhraseKey(map, activityName);
  if (!key) return map;

  const list = [...map[key]];
  if (index < 0 || index >= list.length) return map;

  const isDuplicateElsewhere = list.some(
    (item, idx) => idx !== index && item.toLowerCase() === cleanPhrase.toLowerCase()
  );
  if (isDuplicateElsewhere) return map;

  list[index] = cleanPhrase;
  return persistPhrasesMap({ ...map, [key]: list });
}

/// <summary>
/// Removes a single phrase by index from an activity group.
/// </summary>
export function removeActivityPhrase(
  activityName: string,
  index: number
): ActivityPhrasesMap {
  const map = getAllActivityPhrases();
  const key = findActivityPhraseKey(map, activityName);
  if (!key) return map;

  const list = [...map[key]];
  if (index < 0 || index >= list.length) return map;

  list.splice(index, 1);
  const next = { ...map };
  if (list.length === 0) {
    delete next[key];
  } else {
    next[key] = list;
  }
  return persistPhrasesMap(next);
}

/// <summary>
/// Removes an entire activity phrase group.
/// </summary>
export function removeActivityGroup(activityName: string): ActivityPhrasesMap {
  const map = getAllActivityPhrases();
  const key = findActivityPhraseKey(map, activityName);
  if (!key) return map;

  const next = { ...map };
  delete next[key];
  return persistPhrasesMap(next);
}
