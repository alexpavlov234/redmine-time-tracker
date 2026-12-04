import { useState, useEffect } from 'react';
import type { RedmineIssue } from '../types';
import { redmineApiRequest, cacheIssues } from '../services/redmine';

// In-memory cache of open tasks per project ID
const projectTasksCache = new Map<string, RedmineIssue[]>();

/// <summary>
/// Clears cached open tasks per project (e.g. when switching Redmine servers or accounts).
/// </summary>
export function clearProjectTasksCache(): void {
  projectTasksCache.clear();
}

/// <summary>
/// DIP-compliant hook: decouples UI components from direct API calls for task fetching,
/// caching project tasks in memory and populating the global issue cache.
/// </summary>
/// <param name="projectId">Selected project ID or 'my_issues'.</param>
/// <returns>Tasks list, loading flag, and error message.</returns>
export const useTasksForProject = (projectId: string | null) => {
  const [state, setState] = useState<{
    projectId: string | null;
    tasks: RedmineIssue[];
    error: string | null;
  }>({
    projectId: null,
    tasks: [],
    error: null,
  });

  const cachedTasks = projectId ? projectTasksCache.get(projectId) : undefined;

  useEffect(() => {
    if (!projectId || projectTasksCache.has(projectId)) {
      return;
    }

    let cancelled = false;

    const fetchTasks = async () => {
      try {
        let endpoint: string;
        if (projectId === 'my_issues') {
          endpoint = '/issues.json?assigned_to_id=me&status_id=open&limit=100';
        } else {
          endpoint = `/issues.json?project_id=${projectId}&status_id=open&limit=100`;
        }
        const data = await redmineApiRequest(endpoint);
        const fetched: RedmineIssue[] = data.issues || [];
        cacheIssues(fetched);
        projectTasksCache.set(projectId, fetched);
        if (!cancelled) {
          setState({ projectId, tasks: fetched, error: null });
        }
      } catch (err: unknown) {
        if (!cancelled) {
          const message = err instanceof Error ? err.message : 'Failed to load tasks';
          console.error('Failed to load tasks:', err);
          setState({ projectId, tasks: [], error: message });
        }
      }
    };

    fetchTasks();
    return () => { cancelled = true; };
  }, [projectId]);

  if (!projectId) {
    return { tasks: [] as RedmineIssue[], isLoading: false, error: null };
  }

  if (cachedTasks !== undefined) {
    return { tasks: cachedTasks, isLoading: false, error: null };
  }

  const isStale = state.projectId !== projectId;
  return {
    tasks: isStale ? [] : state.tasks,
    isLoading: isStale,
    error: isStale ? null : state.error,
  };
};
