import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import type { User } from '../types';
import { getCurrentUser } from '../services/redmine';
import { useSettings } from './SettingsContext';

interface UserContextProps {
  user: User | null;
  isLoading: boolean;
  error: string | null;
  refetch: () => void;
}

const UserContext = createContext<UserContextProps | undefined>(undefined);

export const UserProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isConfigured, settingsVersion } = useSettings();
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestIdRef = useRef(0);

  const fetchUser = useCallback(async () => {
    const reqId = ++requestIdRef.current;
    if (!isConfigured) {
      setUser(null);
      setError(null);
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const userData = await getCurrentUser();
      if (reqId !== requestIdRef.current) return;
      setUser(userData);
    } catch (err: unknown) {
      if (reqId !== requestIdRef.current) return;
      console.error('Failed to fetch current user:', err);
      setError(err instanceof Error ? err.message : 'Failed to fetch user');
      setUser(null);
    } finally {
      if (reqId === requestIdRef.current) {
        setIsLoading(false);
      }
    }
  }, [isConfigured]);

  useEffect(() => {
    fetchUser();
    return () => {
      requestIdRef.current += 1;
    };
  }, [fetchUser, settingsVersion]);

  return (
    <UserContext.Provider value={{ user, isLoading, error, refetch: fetchUser }}>
      {children}
    </UserContext.Provider>
  );
};

export const useUser = () => {
  const context = useContext(UserContext);
  if (!context) {
    throw new Error('useUser must be used within a UserProvider');
  }
  return context;
};
