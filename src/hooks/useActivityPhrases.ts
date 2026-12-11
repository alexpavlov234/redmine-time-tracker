import { useState, useEffect, useCallback } from 'react';
import {
  ACTIVITY_PHRASES_STORAGE_KEY,
  ACTIVITY_PHRASES_UPDATED_EVENT,
  getAllActivityPhrases,
  getPhrasesForActivity as lookupPhrasesForActivity,
  addActivityPhrase,
  updateActivityPhrase,
  removeActivityPhrase,
  removeActivityGroup,
  type ActivityPhrasesMap,
} from '../services/activityPhrases';

/// <summary>
/// Reactive hook for reading and mutating per-activity report phrases with live cross-component sync.
/// </summary>
export function useActivityPhrases() {
  const [phrasesMap, setPhrasesMap] = useState<ActivityPhrasesMap>(() => getAllActivityPhrases());

  const reload = useCallback(() => {
    setPhrasesMap(getAllActivityPhrases());
  }, []);

  useEffect(() => {
    const handleCustomEvent = () => reload();
    const handleStorageEvent = (e: StorageEvent) => {
      if (!e.key || e.key === ACTIVITY_PHRASES_STORAGE_KEY) {
        reload();
      }
    };

    window.addEventListener(ACTIVITY_PHRASES_UPDATED_EVENT, handleCustomEvent);
    window.addEventListener('storage', handleStorageEvent);
    return () => {
      window.removeEventListener(ACTIVITY_PHRASES_UPDATED_EVENT, handleCustomEvent);
      window.removeEventListener('storage', handleStorageEvent);
    };
  }, [reload]);

  const getPhrasesForActivity = useCallback(
    (activityName: string | undefined | null): string[] => {
      return lookupPhrasesForActivity(activityName, phrasesMap);
    },
    [phrasesMap]
  );

  const addPhrase = useCallback((activityName: string, phrase: string) => {
    setPhrasesMap(addActivityPhrase(activityName, phrase));
  }, []);

  const updatePhrase = useCallback((activityName: string, index: number, newPhrase: string) => {
    setPhrasesMap(updateActivityPhrase(activityName, index, newPhrase));
  }, []);

  const removePhrase = useCallback((activityName: string, index: number) => {
    setPhrasesMap(removeActivityPhrase(activityName, index));
  }, []);

  const removeGroup = useCallback((activityName: string) => {
    setPhrasesMap(removeActivityGroup(activityName));
  }, []);

  return {
    phrasesMap,
    getPhrasesForActivity,
    addPhrase,
    updatePhrase,
    removePhrase,
    removeGroup,
    reload,
  };
}
