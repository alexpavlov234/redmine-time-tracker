import { useCallback } from 'react';
import type { Activity, Todo } from '../types';
import { useQueue } from '../contexts/QueueContext';
import { useSettings } from '../contexts/SettingsContext';
import { useLanguage } from '../contexts/LanguageContext';

interface QueueTimerState {
  isRunning: boolean;
  totalElapsedTime: number;
  activities: Activity[];
  activeTodo: Todo | undefined;
}

interface QueueTimerActions {
  startTimerForTodo: (todoId: number) => Promise<string | null>;
  startWithoutTask: (initialNote?: string) => void;
  pauseTimer: () => void;
  stopTimer: () => void;
  addActivity: (text: string) => void;
  resetTimer: (advanceQueue?: boolean) => void;
  startAfterPrompt: (todoId: number, firstActivityText: string) => void;
}

/**
 * Refactored hook: uses QueueContext for consistent global state.
 */
export const useQueueTimer = (): QueueTimerState & QueueTimerActions => {
  const { usePerformedTasksList } = useSettings();
  const { t } = useLanguage();
  const { 
    todos, 
    activeTodoId, 
    addTodo,
    setActiveTodoId, 
    updateTodo, 
    removeTodo, 
    getActiveTodo,
    totalElapsedTime 
  } = useQueue();

  const activeTodo = getActiveTodo();
  const isRunning = activeTodo?.isRunning || false;
  const activities = activeTodo?.activities || [];

  const startWithoutTask = useCallback((initialNote?: string) => {
    // Auto-pause existing active todo if running
    const currentActive = getActiveTodo();
    if (currentActive && currentActive.isRunning) {
      const now = Date.now();
      const startedAt = currentActive.startTime || now;
      const sessionMs = Math.max(0, now - startedAt);
      const newElapsedMs = (currentActive.elapsedMs || 0) + sessionMs;
      updateTodo(currentActive.id, {
        elapsedMs: newElapsedMs,
        startTime: null,
        isRunning: false,
      });
    }

    const now = Date.now();
    const createdTodo = addTodo({
      taskId: '',
      taskSubject: t('generalWorkTaskSubject'),
      projectId: '',
      projectName: t('generalWorkProjectName'),
      note: initialNote || '',
      elapsedMs: 0,
      startTime: now,
      isRunning: true,
      activities: initialNote ? [{ text: initialNote, timestamp: new Date(now) }] : [],
    });

    setActiveTodoId(createdTodo.id);
    document.title = t('docTitleTrackingGeneral');
  }, [getActiveTodo, updateTodo, addTodo, setActiveTodoId, t]);

  const pauseTimer = useCallback(() => {
    if (activeTodoId == null) return;
    const todo = getActiveTodo();
    if (!todo || !todo.isRunning) return;

    const now = Date.now();
    const startedAt = todo.startTime || now;
    const sessionMs = Math.max(0, now - startedAt);
    const newElapsedMs = (todo.elapsedMs || 0) + sessionMs;

    updateTodo(activeTodoId, {
      elapsedMs: newElapsedMs,
      startTime: null,
      isRunning: false,
    });

    document.title = t('docTitlePaused');
  }, [activeTodoId, getActiveTodo, updateTodo, t]);

  const startTimerForTodo = useCallback(async (todoId: number): Promise<string | null> => {
    const todo = todos.find(t => t.id === todoId);
    if (!todo) return null;

    // Auto-pause current running timer if different
    const currentActive = getActiveTodo();
    if (currentActive && currentActive.isRunning && currentActive.id !== todoId) {
      const now = Date.now();
      const startedAt = currentActive.startTime || now;
      const sessionMs = Math.max(0, now - startedAt);
      const newElapsedMs = (currentActive.elapsedMs || 0) + sessionMs;
      
      updateTodo(currentActive.id, {
        elapsedMs: newElapsedMs,
        startTime: null,
        isRunning: false,
      });
    }

    // Set this as active
    setActiveTodoId(todoId);

    const isFirstSession = (todo.activities?.length || 0) === 0 && (todo.elapsedMs || 0) === 0;

    if (usePerformedTasksList && isFirstSession) {
      return 'needs_prompt';
    }

    // Resuming or performed tasks list disabled — start immediately
    const now = Date.now();
    updateTodo(todoId, {
      isRunning: true,
      startTime: now,
    });

    document.title = t('docTitleTracking');
    return null;
  }, [todos, setActiveTodoId, updateTodo, getActiveTodo, usePerformedTasksList, t]);

  const startAfterPrompt = useCallback((todoId: number, firstActivityText: string) => {
    const now = Date.now();
    const initialActivity: Activity = { text: firstActivityText.trim(), timestamp: new Date(now) };

    updateTodo(todoId, {
      isRunning: true,
      startTime: now,
      activities: [initialActivity],
    });

    document.title = t('docTitleTracking');
  }, [updateTodo, t]);

  const stopTimer = useCallback(() => {
    if (activeTodoId == null) return;
    const todo = getActiveTodo();
    if (!todo) return;

    const now = Date.now();
    const startedAt = todo.startTime || now;
    const sessionMs = todo.isRunning ? Math.max(0, now - startedAt) : 0;
    const newElapsedMs = (todo.elapsedMs || 0) + sessionMs;
    const currentTotalSec = newElapsedMs / 1000;

    // Finalize activities without mutating existing state objects in place
    const updatedActivities = [...(todo.activities || [])];
    if (updatedActivities.length > 0) {
      const lastIdx = updatedActivities.length - 1;
      const lastActivity = updatedActivities[lastIdx];
      if (lastActivity.durationSeconds === undefined) {
        const previousDuration = updatedActivities
          .slice(0, -1)
          .reduce((sum, act) => sum + (act.durationSeconds || 0), 0);
        updatedActivities[lastIdx] = {
          ...lastActivity,
          durationSeconds: Math.max(0, currentTotalSec - previousDuration),
        };
      }
    }

    updateTodo(activeTodoId, {
      elapsedMs: newElapsedMs,
      startTime: null,
      isRunning: false,
      activities: updatedActivities,
    });

    document.title = t('appTitle');
  }, [activeTodoId, getActiveTodo, updateTodo, t]);

  const addActivity = useCallback((text: string) => {
    if (!text.trim() || activeTodoId == null) return;
    const todo = getActiveTodo();
    if (!todo) return;

    const now = new Date();
    // Calculate current total time in seconds for duration finalizing
    const currentSessionMs = (todo.isRunning && todo.startTime) ? (Date.now() - todo.startTime) : 0;
    const currentTotalSec = ((todo.elapsedMs || 0) + currentSessionMs) / 1000;

    const updatedActivities = [...(todo.activities || [])];
    if (updatedActivities.length > 0) {
      const lastIdx = updatedActivities.length - 1;
      const lastActivity = updatedActivities[lastIdx];
      if (lastActivity.durationSeconds === undefined) {
        const previousDuration = updatedActivities
          .slice(0, -1)
          .reduce((sum, act) => sum + (act.durationSeconds || 0), 0);
        updatedActivities[lastIdx] = {
          ...lastActivity,
          durationSeconds: Math.max(0, currentTotalSec - previousDuration),
        };
      }
    }

    const newActivity: Activity = { text: text.trim(), timestamp: now };
    updatedActivities.push(newActivity);

    updateTodo(activeTodoId, { activities: updatedActivities });
  }, [activeTodoId, getActiveTodo, updateTodo]);

  const resetTimer = useCallback((advanceQueue: boolean = false) => {
    if (advanceQueue && activeTodoId != null) {
      removeTodo(activeTodoId);
    }
    setActiveTodoId(null);
    document.title = t('appTitle');
  }, [activeTodoId, setActiveTodoId, removeTodo, t]);

  return {
    isRunning,
    totalElapsedTime,
    activities,
    activeTodo,
    startTimerForTodo,
    startWithoutTask,
    pauseTimer,
    stopTimer,
    addActivity,
    resetTimer,
    startAfterPrompt,
  };
};
