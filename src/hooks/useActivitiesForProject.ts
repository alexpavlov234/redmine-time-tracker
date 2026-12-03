import { useState, useEffect } from 'react';
import { getTimeEntryActivities, getProjectActivities } from '../services/redmine';

export interface ActivityOption {
  id: number;
  name: string;
  is_default?: boolean;
}

const GLOBAL_KEY = '__global__';

/// <summary>
/// DIP-compliant hook: loads activities for a given project (or global activities if no project).
/// Fetches project-specific activities first when a project is selected, falling back to global activities only if needed.
/// Guarantees that stale activities from a previous project are never returned while a new project's activities are loading.
/// </summary>
/// <param name="projectId">Selected project ID or null.</param>
/// <param name="enabled">Whether activity fetching is enabled (default true).</param>
/// <returns>Loaded activities, loading flag, and default activity ID.</returns>
export const useActivitiesForProject = (projectId: string | null, enabled: boolean = true) => {
  const targetKey = projectId && projectId !== 'my_issues' ? projectId : GLOBAL_KEY;

  const [state, setState] = useState<{
    projectKey: string | null;
    activities: ActivityOption[];
  }>({
    projectKey: null,
    activities: [],
  });

  useEffect(() => {
    if (!enabled) {
      return;
    }

    let cancelled = false;

    const fetchActivities = async () => {
      try {
        if (targetKey !== GLOBAL_KEY) {
          try {
            const projActivities = await getProjectActivities(targetKey);
            if (projActivities.length > 0) {
              if (!cancelled) {
                setState({ projectKey: targetKey, activities: projActivities });
              }
              return;
            }
          } catch {
            // Fall through to global activities fallback
          }
        }

        const globalActivities = await getTimeEntryActivities();
        if (!cancelled) {
          setState({ projectKey: targetKey, activities: globalActivities });
        }
      } catch (err) {
        console.error('Failed to load activities:', err);
        if (!cancelled) {
          setState({ projectKey: targetKey, activities: [] });
        }
      }
    };

    fetchActivities();
    return () => { cancelled = true; };
  }, [targetKey, enabled]);

  const isStale = !enabled || state.projectKey !== targetKey;
  const activities = isStale ? [] : state.activities;
  const isLoading = enabled && isStale;

  const defaultActivityId = activities.find(a => a.is_default)?.id
    ?? (activities.length > 0 ? activities[0].id : null);

  return { activities, isLoading, defaultActivityId };
};
