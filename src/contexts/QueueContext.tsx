import React, { createContext, useContext, useState, useCallback, useEffect, useRef } from 'react';
import type { Todo } from '../types';
import { getStorageItem, setStorageItem, removeStorageItem } from '../services/appStorage';

/// <summary>
/// Context contract for managing queued tasks and active timer synchronization.
/// </summary>
interface QueueContextProps {
  todos: Todo[];
  activeTodoId: number | null;
  addTodo: (todo: Omit<Todo, 'id'>) => Todo;
  removeTodo: (id: number) => void;
  reorderTodos: (startIndex: number, endIndex: number) => void;
  setActiveTodoId: (id: number | null) => void;
  updateTodo: (id: number, updates: Partial<Todo>) => void;
  getActiveTodo: () => Todo | undefined;
  totalElapsedTime: number;
}

const QueueContext = createContext<QueueContextProps | undefined>(undefined);

const STORAGE_KEY = 'todos';
const ACTIVE_TODO_KEY = 'activeTodoId';
const IS_DEV = typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
const PROXY_TIMER_ENDPOINT = IS_DEV ? 'http://localhost:3000/timer' : '/timer';

/// <summary>
/// Loads persisted todos from browser local storage.
/// </summary>
/// <returns>Array of parsed Todo objects.</returns>
function loadTodosFromStorage(): Todo[] {
  const raw = getStorageItem(STORAGE_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((t: Record<string, unknown>) => ({
      ...t,
      elapsedMs: typeof t.elapsedMs === 'number' ? t.elapsedMs : 0,
      startTime: typeof t.startTime === 'number' ? t.startTime : null,
      isRunning: typeof t.isRunning === 'boolean' ? t.isRunning : false,
      activities: Array.isArray(t.activities)
        ? (t.activities as Array<Record<string, unknown>>).map((a) => ({
            text: typeof a.text === 'string' ? a.text : '',
            timestamp: a.timestamp ? new Date(a.timestamp as string | number | Date) : new Date(),
            durationSeconds: typeof a.durationSeconds === 'number' ? a.durationSeconds : undefined,
          }))
        : [],
    } as Todo));
  } catch {
    return [];
  }
}

/// <summary>
/// Loads the active todo ID from browser local storage.
/// </summary>
/// <returns>Active todo ID or null.</returns>
function loadActiveTodoIdFromStorage(): number | null {
  const raw = getStorageItem(ACTIVE_TODO_KEY);
  if (!raw) return null;
  return parseInt(raw, 10) || null;
}

/// <summary>
/// Builds a broadcast payload object for a given active Todo item.
/// </summary>
function buildSyncPayloadData(currentActive: Todo | undefined) {
  return {
    isRunning: currentActive ? Boolean(currentActive.isRunning) : false,
    issueId: currentActive?.taskId || null,
    issueSubject: currentActive?.taskSubject || '',
    projectName: currentActive?.projectName || '',
    activityId: currentActive?.activityId || null,
    activityName: currentActive?.activityName || '',
    startTime: currentActive?.startTime || null,
    elapsedMs: currentActive?.elapsedMs || 0,
  };
}

/// <summary>
/// Builds a serialized broadcast payload for a given active Todo item.
/// </summary>
/// <param name="currentActive">The currently active Todo item, if any.</param>
/// <returns>Serialized JSON string.</returns>
function buildSyncPayload(currentActive: Todo | undefined): string {
  return JSON.stringify(buildSyncPayloadData(currentActive));
}

/// <summary>
/// Posts a local timer state update to the browser extension bridge script on the page.
/// </summary>
function postBridgeSync(payloadObj: Record<string, unknown>): void {
  if (typeof window === 'undefined') return;
  try {
    window.postMessage(
      {
        source: 'rtt-web-app',
        type: 'TIMER_STATE_UPDATED',
        timer: {
          ...payloadObj,
          lastUpdated: Date.now(),
        },
      },
      window.location.origin
    );
  } catch {
    // Ignore postMessage errors
  }
}

/// <summary>
/// Context provider managing queue tasks, active timer state, and bi-directional sync with the timer server.
/// </summary>
export const QueueProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [todos, setTodos] = useState<Todo[]>(loadTodosFromStorage);
  const [activeTodoId, setActiveTodoIdState] = useState<number | null>(() => {
    const storedId = loadActiveTodoIdFromStorage();
    const todosFromStorage = loadTodosFromStorage();
    return storedId && todosFromStorage.some((t) => t.id === storedId) ? storedId : null;
  });
  const [totalElapsedTime, setTotalElapsedTime] = useState(0);

  const hasInitialSyncCompletedRef = useRef(false);
  const lastServerUpdatedRef = useRef<number>(0);
  const lastLocalMutationAtRef = useRef<number>(0);
  const lastBroadcastRef = useRef<string>('');
  const stateRef = useRef({ todos, activeTodoId });

  useEffect(() => {
    stateRef.current = { todos, activeTodoId };
  }, [todos, activeTodoId]);

  // Persist todos whenever they change
  useEffect(() => {
    setStorageItem(STORAGE_KEY, JSON.stringify(todos));
  }, [todos]);

  const syncLocalToProxy = useCallback((currentActive: Todo | undefined, serialized: string) => {
    const payloadObj = buildSyncPayloadData(currentActive);
    postBridgeSync(payloadObj);

    fetch(`${PROXY_TIMER_ENDPOINT}/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: serialized,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const ts = data?.timer?.lastUpdated;
        if (typeof ts === 'number' && ts > lastServerUpdatedRef.current) {
          lastServerUpdatedRef.current = ts;
        }
      })
      .catch(() => {
        // Proxy server might be offline; fail silently
      });
  }, []);

  // Synchronize state with proxy timer server and instant extension bridge events
  useEffect(() => {
    const mapServerActivities = (rawActivities: unknown) =>
      Array.isArray(rawActivities)
        ? rawActivities.map((a: Record<string, unknown>) => ({
            text: typeof a.text === 'string' ? a.text : '',
            timestamp: a.timestamp ? new Date(a.timestamp as number | string) : new Date(),
            durationSeconds: typeof a.durationSeconds === 'number' ? a.durationSeconds : undefined,
          }))
        : [];

    const pauseOtherRunningTodos = (list: Todo[], keepId: number): Todo[] => {
      const now = Date.now();
      return list.map((t) => {
        if (t.id !== keepId && t.isRunning) {
          const sessionMs = t.startTime ? Math.max(0, now - t.startTime) : 0;
          return { ...t, isRunning: false, startTime: null, elapsedMs: (t.elapsedMs || 0) + sessionMs };
        }
        return t;
      });
    };

    const appendStopNote = (
      existingActivities: Todo['activities'],
      serverTimer: Record<string, unknown>
    ): NonNullable<Todo['activities']> => {
      const updated = [...(existingActivities || [])];
      if (serverTimer.lastNote && typeof serverTimer.lastNote === 'string') {
        const lastUpdatedTs = typeof serverTimer.lastUpdated === 'number' ? serverTimer.lastUpdated : 0;
        const alreadyPresent = updated.some(
          (a) =>
            a.text === serverTimer.lastNote &&
            Math.abs(new Date(a.timestamp).getTime() - lastUpdatedTs) < 15000
        );
        if (!alreadyPresent) {
          updated.push({
            text: serverTimer.lastNote,
            timestamp: new Date(lastUpdatedTs || Date.now()),
            durationSeconds: Math.floor((Number(serverTimer.elapsedMs) || 0) / 1000),
          });
        }
      }
      return updated;
    };

    const applyServerTimerState = (
      serverTimer: Record<string, unknown>,
      options: { fromExtensionEvent?: boolean; pollStartedAt?: number } = {}
    ) => {
      const { fromExtensionEvent = false, pollStartedAt } = options;
      if (!fromExtensionEvent && pollStartedAt !== undefined && pollStartedAt < lastLocalMutationAtRef.current) {
        return;
      }

      const serverLastUpdated = typeof serverTimer.lastUpdated === 'number' ? serverTimer.lastUpdated : 0;
      if (
        hasInitialSyncCompletedRef.current &&
        !fromExtensionEvent &&
        serverLastUpdated > 0 &&
        serverLastUpdated <= lastServerUpdatedRef.current
      ) {
        return;
      }

      const { todos: currentTodos, activeTodoId: currentActiveTodoId } = stateRef.current;
      const currentActive = currentTodos.find((t) => t.id === currentActiveTodoId);
      const serverIsRunning = Boolean(serverTimer.isRunning);
      const serverIssueId =
        serverTimer.issueId !== null && serverTimer.issueId !== undefined && String(serverTimer.issueId).trim() !== ''
          ? String(serverTimer.issueId).trim()
          : '';
      const serverElapsedMs = typeof serverTimer.elapsedMs === 'number' ? Math.max(0, serverTimer.elapsedMs) : 0;
      const serverSubject = typeof serverTimer.issueSubject === 'string' ? serverTimer.issueSubject : '';
      const serverProject = typeof serverTimer.projectName === 'string' ? serverTimer.projectName : '';
      const serverStartTime = typeof serverTimer.startTime === 'number' ? serverTimer.startTime : Date.now();
      const serverLastNote = typeof serverTimer.lastNote === 'string' ? serverTimer.lastNote : '';

      // Case 1: Server timer is RUNNING WITH an issueId
      if (serverIsRunning && serverIssueId) {
        const sameIssue = Boolean(currentActive && String(currentActive.taskId) === serverIssueId);

        if (!sameIssue || !currentActive?.isRunning || fromExtensionEvent) {
          lastServerUpdatedRef.current = Math.max(lastServerUpdatedRef.current, serverLastUpdated);

          const existingIndex = currentTodos.findIndex((t) => String(t.taskId) === serverIssueId);
          if (existingIndex >= 0) {
            const targetTodo = currentTodos[existingIndex];
            const syncedTodo: Todo = {
              ...targetTodo,
              isRunning: true,
              startTime: serverStartTime,
              elapsedMs: Math.max(targetTodo.elapsedMs || 0, serverElapsedMs),
              taskSubject: serverSubject || targetTodo.taskSubject,
              projectName: serverProject || targetTodo.projectName,
            };
            lastBroadcastRef.current = buildSyncPayload(syncedTodo);

            setTodos((prev) =>
              pauseOtherRunningTodos(
                prev.map((t) => (t.id === targetTodo.id ? syncedTodo : t)),
                targetTodo.id
              )
            );
            setActiveTodoIdState(targetTodo.id);
            setStorageItem(ACTIVE_TODO_KEY, String(targetTodo.id));
          } else {
            const newId = Date.now();
            const newTodo: Todo = {
              id: newId,
              taskId: serverIssueId,
              taskSubject: serverSubject || `Task #${serverIssueId}`,
              projectId: '',
              projectName: serverProject || 'Redmine Task',
              note: '',
              elapsedMs: serverElapsedMs,
              startTime: serverStartTime || newId,
              isRunning: true,
              activities: mapServerActivities(serverTimer.activities),
            };
            lastBroadcastRef.current = buildSyncPayload(newTodo);

            setTodos((prev) => [...pauseOtherRunningTodos(prev, newId), newTodo]);
            setActiveTodoIdState(newId);
            setStorageItem(ACTIVE_TODO_KEY, String(newId));
          }
        }
      }
      // Case 2: Server timer is RUNNING WITHOUT an issueId (task-less timer started/resumed from extension)
      else if (serverIsRunning && !serverIssueId) {
        const isCurrentTasklessRunning = Boolean(currentActive && !currentActive.taskId && currentActive.isRunning);
        if (!isCurrentTasklessRunning) {
          lastServerUpdatedRef.current = Math.max(lastServerUpdatedRef.current, serverLastUpdated);

          let targetTodo: Todo | undefined;
          if (currentActive && !currentActive.taskId) {
            targetTodo = currentActive;
          } else if (serverElapsedMs > 0) {
            targetTodo = [...currentTodos].reverse().find((t) => !t.taskId);
          }

          if (targetTodo) {
            const syncedTodo: Todo = {
              ...targetTodo,
              isRunning: true,
              startTime: serverStartTime,
              elapsedMs: Math.max(targetTodo.elapsedMs || 0, serverElapsedMs),
              taskSubject: serverSubject || targetTodo.taskSubject || 'Работа без задача',
              projectName: serverProject || targetTodo.projectName || 'Обща дейност',
            };
            lastBroadcastRef.current = buildSyncPayload(syncedTodo);

            setTodos((prev) =>
              pauseOtherRunningTodos(
                prev.map((t) => (t.id === targetTodo!.id ? syncedTodo : t)),
                targetTodo!.id
              )
            );
            setActiveTodoIdState(targetTodo.id);
            setStorageItem(ACTIVE_TODO_KEY, String(targetTodo.id));
          } else {
            const newId = Date.now();
            const newTodo: Todo = {
              id: newId,
              taskId: '',
              taskSubject: serverSubject || 'Работа без задача',
              projectId: '',
              projectName: serverProject || 'Обща дейност',
              note: '',
              elapsedMs: serverElapsedMs,
              startTime: serverStartTime || newId,
              isRunning: true,
              activities: mapServerActivities(serverTimer.activities),
            };
            lastBroadcastRef.current = buildSyncPayload(newTodo);

            setTodos((prev) => [...pauseOtherRunningTodos(prev, newId), newTodo]);
            setActiveTodoIdState(newId);
            setStorageItem(ACTIVE_TODO_KEY, String(newId));
          }
        }
      }
      // Case 3: Server timer is STOPPED/PAUSED WITH an issueId
      else if (
        !serverIsRunning &&
        serverIssueId &&
        ((currentActive && currentActive.isRunning && String(currentActive.taskId) === serverIssueId) ||
          ((fromExtensionEvent || serverLastUpdated > lastServerUpdatedRef.current) &&
            (serverElapsedMs > 0 || Boolean(serverLastNote))))
      ) {
        lastServerUpdatedRef.current = Math.max(lastServerUpdatedRef.current, serverLastUpdated);

        const existingIndex = currentTodos.findIndex((t) => String(t.taskId) === serverIssueId);
        if (existingIndex >= 0) {
          const targetTodo = currentTodos[existingIndex];
          const updatedActivities = appendStopNote(targetTodo.activities, serverTimer);
          const nextElapsed = typeof serverTimer.elapsedMs === 'number' ? serverElapsedMs : targetTodo.elapsedMs;

          const syncedTodo: Todo = {
            ...targetTodo,
            isRunning: false,
            startTime: null,
            elapsedMs: nextElapsed,
            activities: updatedActivities,
          };
          lastBroadcastRef.current = buildSyncPayload(syncedTodo);

          setTodos((prev) => prev.map((t) => (t.id === targetTodo.id ? syncedTodo : t)));
          setActiveTodoIdState(targetTodo.id);
          setStorageItem(ACTIVE_TODO_KEY, String(targetTodo.id));
        } else if (serverElapsedMs > 0 || serverLastNote) {
          const newId = Date.now();
          const newTodo: Todo = {
            id: newId,
            taskId: serverIssueId,
            taskSubject: serverSubject || `Task #${serverIssueId}`,
            projectId: '',
            projectName: serverProject || 'Redmine Task',
            note: serverLastNote,
            elapsedMs: serverElapsedMs,
            startTime: null,
            isRunning: false,
            activities: serverLastNote
              ? [
                  {
                    text: serverLastNote,
                    timestamp: new Date(serverLastUpdated || newId),
                    durationSeconds: Math.floor(serverElapsedMs / 1000),
                  },
                ]
              : [],
          };
          lastBroadcastRef.current = buildSyncPayload(newTodo);

          setTodos((prev) => [...prev, newTodo]);
          setActiveTodoIdState(newId);
          setStorageItem(ACTIVE_TODO_KEY, String(newId));
        }
      }
      // Case 4: Server timer is STOPPED/PAUSED WITHOUT an issueId (task-less timer)
      else if (
        !serverIsRunning &&
        !serverIssueId &&
        ((currentActive && !currentActive.taskId && currentActive.isRunning) ||
          ((fromExtensionEvent || !hasInitialSyncCompletedRef.current || serverLastUpdated > lastServerUpdatedRef.current) &&
            (serverElapsedMs > 0 || Boolean(serverLastNote))))
      ) {
        lastServerUpdatedRef.current = Math.max(lastServerUpdatedRef.current, serverLastUpdated);

        const targetTodo =
          currentActive && !currentActive.taskId
            ? currentActive
            : [...currentTodos].reverse().find((t) => !t.taskId);

        if (targetTodo) {
          const nextElapsed = typeof serverTimer.elapsedMs === 'number' ? serverElapsedMs : targetTodo.elapsedMs;
          const updatedActivities = appendStopNote(targetTodo.activities, serverTimer);
          const alreadyMatches =
            !targetTodo.isRunning &&
            targetTodo.elapsedMs === nextElapsed &&
            updatedActivities.length === (targetTodo.activities?.length || 0) &&
            currentActiveTodoId === targetTodo.id;

          if (alreadyMatches) {
            lastBroadcastRef.current = buildSyncPayload(targetTodo);
          } else {
            const syncedTodo: Todo = {
              ...targetTodo,
              isRunning: false,
              startTime: null,
              elapsedMs: nextElapsed,
              activities: updatedActivities,
            };
            lastBroadcastRef.current = buildSyncPayload(syncedTodo);

            setTodos((prev) => prev.map((t) => (t.id === targetTodo.id ? syncedTodo : t)));
            setActiveTodoIdState(targetTodo.id);
            setStorageItem(ACTIVE_TODO_KEY, String(targetTodo.id));
          }
        } else if (serverElapsedMs > 0 || serverLastNote) {
          const newId = Date.now();
          const newTodo: Todo = {
            id: newId,
            taskId: '',
            taskSubject: serverSubject || 'Работа без задача',
            projectId: '',
            projectName: serverProject || 'Обща дейност',
            note: serverLastNote,
            elapsedMs: serverElapsedMs,
            startTime: null,
            isRunning: false,
            activities: serverLastNote
              ? [
                  {
                    text: serverLastNote,
                    timestamp: new Date(serverLastUpdated || newId),
                    durationSeconds: Math.floor(serverElapsedMs / 1000),
                  },
                ]
              : [],
          };
          lastBroadcastRef.current = buildSyncPayload(newTodo);

          setTodos((prev) => [...prev, newTodo]);
          setActiveTodoIdState(newId);
          setStorageItem(ACTIVE_TODO_KEY, String(newId));
        }
      } else if (!hasInitialSyncCompletedRef.current) {
        lastServerUpdatedRef.current = serverLastUpdated;
        if (!currentActive?.isRunning) {
          lastBroadcastRef.current = buildSyncPayload(currentActive);
        } else {
          // Local timer was already running on page load while server is idle — sync it to proxy & bridge now
          const serialized = buildSyncPayload(currentActive);
          lastBroadcastRef.current = serialized;
          syncLocalToProxy(currentActive, serialized);
        }
      }

      hasInitialSyncCompletedRef.current = true;
    };

    /// <summary>
    /// Polls the local proxy server for background timer synchronization.
    /// Keeps polling even when the tab is in the background so extension actions are never missed.
    /// </summary>
    const pollServerTimer = async () => {
      const pollStartedAt = Date.now();
      try {
        const response = await fetch(PROXY_TIMER_ENDPOINT);
        if (!response.ok) {
          hasInitialSyncCompletedRef.current = true;
          return;
        }
        const serverTimer = await response.json();
        if (!serverTimer || typeof serverTimer !== 'object') {
          hasInitialSyncCompletedRef.current = true;
          return;
        }
        applyServerTimerState(serverTimer as Record<string, unknown>, { pollStartedAt });
      } catch {
        hasInitialSyncCompletedRef.current = true;
      }
    };

    const handleExtensionMessage = (event: MessageEvent) => {
      if (event.source !== window || event.origin !== window.location.origin) return;
      const payload = event.data;
      if (!payload || payload.source !== 'rtt-extension' || payload.type !== 'TIMER_STATE_UPDATED' || !payload.timer) {
        return;
      }
      applyServerTimerState(payload.timer as Record<string, unknown>, { fromExtensionEvent: true });
    };

    const handleVisibilityChange = () => {
      if (!document.hidden) {
        pollServerTimer();
      }
    };

    pollServerTimer();
    const interval = setInterval(pollServerTimer, 2000);
    window.addEventListener('focus', pollServerTimer);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('message', handleExtensionMessage);

    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', pollServerTimer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('message', handleExtensionMessage);
    };
  }, [syncLocalToProxy]);

  // Broadcast local changes to proxy server and extension bridge only after initial sync has completed
  useEffect(() => {
    if (!hasInitialSyncCompletedRef.current) return;

    const currentActive = todos.find((t) => t.id === activeTodoId);
    const serialized = buildSyncPayload(currentActive);
    if (serialized === lastBroadcastRef.current) return;
    lastBroadcastRef.current = serialized;

    syncLocalToProxy(currentActive, serialized);
  }, [todos, activeTodoId, syncLocalToProxy]);

  // Global timer interval
  useEffect(() => {
    const syncTime = () => {
      const activeTodo = todos.find((t) => t.id === activeTodoId);
      if (activeTodo && activeTodo.isRunning && activeTodo.startTime) {
        const now = Date.now();
        const baseElapsed = activeTodo.elapsedMs || 0;
        const sessionMs = now - activeTodo.startTime;
        const totalMs = baseElapsed + Math.max(0, sessionMs);
        setTotalElapsedTime(Math.floor(totalMs / 1000));
      } else if (activeTodo) {
        setTotalElapsedTime(Math.floor((activeTodo.elapsedMs || 0) / 1000));
      } else {
        setTotalElapsedTime(0);
      }
    };

    syncTime();
    const interval = setInterval(syncTime, 1000);

    return () => clearInterval(interval);
  }, [todos, activeTodoId]);

  const setActiveTodoId = useCallback((id: number | null) => {
    lastLocalMutationAtRef.current = Date.now();
    setActiveTodoIdState(id);
    if (id === null) {
      removeStorageItem(ACTIVE_TODO_KEY);
    } else {
      setStorageItem(ACTIVE_TODO_KEY, String(id));
    }
  }, []);

  const addTodo = useCallback((todo: Omit<Todo, 'id'>): Todo => {
    lastLocalMutationAtRef.current = Date.now();
    const newTodo: Todo = {
      ...todo,
      id: Date.now(),
      elapsedMs: typeof todo.elapsedMs === 'number' ? todo.elapsedMs : 0,
      startTime: todo.startTime !== undefined ? todo.startTime : null,
      isRunning: typeof todo.isRunning === 'boolean' ? todo.isRunning : false,
      activities: Array.isArray(todo.activities) ? todo.activities : [],
    };
    setTodos((prev) => [...prev, newTodo]);
    return newTodo;
  }, []);

  const removeTodo = useCallback((id: number) => {
    lastLocalMutationAtRef.current = Date.now();
    setTodos((prev) => prev.filter((t) => t.id !== id));
    setActiveTodoIdState((prevActive) => {
      if (prevActive === id) {
        removeStorageItem(ACTIVE_TODO_KEY);
        return null;
      }
      return prevActive;
    });
  }, []);

  const reorderTodos = useCallback((startIndex: number, endIndex: number) => {
    lastLocalMutationAtRef.current = Date.now();
    setTodos((prev) => {
      if (
        startIndex < 0 ||
        startIndex >= prev.length ||
        endIndex < 0 ||
        endIndex >= prev.length ||
        startIndex === endIndex
      ) {
        return prev;
      }
      const result = Array.from(prev);
      const [removed] = result.splice(startIndex, 1);
      result.splice(endIndex, 0, removed);
      return result;
    });
  }, []);

  const updateTodo = useCallback((id: number, updates: Partial<Todo>) => {
    lastLocalMutationAtRef.current = Date.now();
    setTodos((prev) => prev.map((t) => (t.id === id ? { ...t, ...updates } : t)));
  }, []);

  const getActiveTodo = useCallback(() => {
    return todos.find((t) => t.id === activeTodoId);
  }, [todos, activeTodoId]);

  return (
    <QueueContext.Provider
      value={{
        todos,
        activeTodoId,
        addTodo,
        removeTodo,
        reorderTodos,
        setActiveTodoId,
        updateTodo,
        getActiveTodo,
        totalElapsedTime,
      }}
    >
      {children}
    </QueueContext.Provider>
  );
};

/// <summary>
/// Hook for accessing the QueueContext.
/// </summary>
export const useQueue = () => {
  const context = useContext(QueueContext);
  if (!context) {
    throw new Error('useQueue must be used within a QueueProvider');
  }
  return context;
};
