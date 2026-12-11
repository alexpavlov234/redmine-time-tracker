import React, { createContext, useContext, useState, useCallback, useEffect } from 'react';
import { clearRedmineCaches } from '../services/redmine';
import { clearPmCaches } from '../services/pmService';
import { clearTaskActivityCache } from '../services/taskActivity';
import { clearProjectTasksCache } from '../hooks/useTasksForProject';
import { clearCalendarMonthCache } from '../features/calendar/hooks/useCalendarEntries';
import { getStorageItem, setStorageItem, removeStorageItem } from '../services/appStorage';

function clearAllRedmineDataCaches(): void {
  clearRedmineCaches();
  clearPmCaches();
  clearTaskActivityCache();
  clearProjectTasksCache();
  clearCalendarMonthCache();
  try {
    removeStorageItem('redmine_custom_fields_cache');
    removeStorageItem('billableFieldId');
  } catch {
    // ignore storage errors
  }
}

interface SettingsContextProps {
  apiKey: string;
  redmineUrl: string;
  usePerformedTasksList: boolean;
  promptStatusOnStart: boolean;
  setApiKey: (key: string) => void;
  setRedmineUrl: (url: string) => void;
  setUsePerformedTasksList: (enabled: boolean) => void;
  setPromptStatusOnStart: (enabled: boolean) => void;
  isConfigured: boolean;
  /** Incremented each time connection settings are saved, so dependent contexts can refetch */
  settingsVersion: number;
}

const SettingsContext = createContext<SettingsContextProps | undefined>(undefined);

export const SettingsProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [apiKey, setApiKeyState] = useState<string>(() => getStorageItem('redmineApiKey') || '');
  const [redmineUrl, setRedmineUrlState] = useState<string>(() => getStorageItem('redmineUrl') || '');
  const [usePerformedTasksList, setUsePerformedTasksListState] = useState<boolean>(
    () => getStorageItem('usePerformedTasksList') !== 'false'
  );
  const [promptStatusOnStart, setPromptStatusOnStartState] = useState<boolean>(
    () => getStorageItem('promptStatusOnStart') !== 'false'
  );
  const [settingsVersion, setSettingsVersion] = useState(0);

  const setApiKey = useCallback((key: string) => {
    const prev = getStorageItem('redmineApiKey') || '';
    setStorageItem('redmineApiKey', key);
    setApiKeyState(key);
    if (prev !== key) {
      clearAllRedmineDataCaches();
    }
    setSettingsVersion(v => v + 1);
  }, []);

  const setRedmineUrl = useCallback((url: string) => {
    let normalized = url;
    if (normalized && !/^https?:\/\//i.test(normalized)) {
      normalized = `https://${normalized}`;
    }
    normalized = normalized.replace(/\/$/, '');
    const prev = getStorageItem('redmineUrl') || '';
    setStorageItem('redmineUrl', normalized);
    setRedmineUrlState(normalized);
    if (prev !== normalized) {
      clearAllRedmineDataCaches();
    }
    setSettingsVersion(v => v + 1);
  }, []);

  const setUsePerformedTasksList = useCallback((enabled: boolean) => {
    setStorageItem('usePerformedTasksList', enabled ? 'true' : 'false');
    setUsePerformedTasksListState(enabled);
  }, []);

  const setPromptStatusOnStart = useCallback((enabled: boolean) => {
    setStorageItem('promptStatusOnStart', enabled ? 'true' : 'false');
    setPromptStatusOnStartState(enabled);
  }, []);

  const isConfigured = Boolean(apiKey && redmineUrl);

  // Sync settings with local proxy server config
  useEffect(() => {
    if (apiKey || redmineUrl) {
      const isDev = typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
      const endpoint = isDev ? 'http://localhost:3000/config' : '/config';

      fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey, redmineUrl }),
        priority: 'low',
      } as RequestInit).catch(() => {
        // Ignore if proxy is offline
      });
    }
  }, [apiKey, redmineUrl]);

  return (
    <SettingsContext.Provider
      value={{
        apiKey,
        redmineUrl,
        usePerformedTasksList,
        promptStatusOnStart,
        setApiKey,
        setRedmineUrl,
        setUsePerformedTasksList,
        setPromptStatusOnStart,
        isConfigured,
        settingsVersion
      }}
    >
      {children}
    </SettingsContext.Provider>
  );
};

export const useSettings = () => {
  const context = useContext(SettingsContext);
  if (!context) {
    throw new Error('useSettings must be used within a SettingsProvider');
  }
  return context;
};
