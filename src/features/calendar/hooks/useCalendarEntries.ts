import { useState, useEffect, useRef } from 'react';
import type { TimeEntry } from '../../../types';
import { getTimeEntries, getIssues } from '../../../services/redmine';
import { useUser } from '../../../contexts/UserContext';

/**
 * DIP-compliant hook: reads userId from UserContext instead of
 * calling getCurrentUser() directly on every fetch.
 */
const monthCache = new Map<string, Record<string, TimeEntry[]>>();

export function clearCalendarMonthCache(): void {
  monthCache.clear();
}

/// <summary>
/// Hook to retrieve and cache time entries for a given month grouped by date.
/// Batches issue subject queries and minimizes Redmine API roundtrips.
/// </summary>
/// <param name="currentMonth">Target month date.</param>
/// <returns>Grouped entries, loading state, error, and refetch handler.</returns>
export const useCalendarEntries = (currentMonth: Date) => {
  const { user } = useUser();
  const [entriesByDate, setEntriesByDate] = useState<Record<string, TimeEntry[]>>({});
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestSeqRef = useRef(0);

  const fetchEntries = async (forceRefetch = false) => {
    const seq = ++requestSeqRef.current;

    if (!user) {
      setEntriesByDate({});
      setIsLoading(false);
      setError(null);
      return;
    }

    const year = currentMonth.getFullYear();
    const month = currentMonth.getMonth();
    const monthKey = `${user.id}-${year}-${month}`;

    if (!forceRefetch && monthCache.has(monthKey)) {
      setEntriesByDate(monthCache.get(monthKey)!);
    } else {
      setIsLoading(true);
    }

    setError(null);

    try {
      const firstDay = new Date(year, month, 1);
      const lastDay = new Date(year, month + 1, 0);

      const from = formatDate(firstDay);
      const to = formatDate(lastDay);

      const timeEntries = await getTimeEntries({ from, to, user_id: user.id });
      if (seq !== requestSeqRef.current) return;

      // Fetch missing issue subjects in chunks of up to 100 without resolving parent hierarchies
      const issueIdsToFetch = new Set<number>();
      timeEntries.forEach(entry => {
        if (entry.issue && entry.issue.id && !entry.issue.subject) {
          issueIdsToFetch.add(entry.issue.id);
        }
      });

      if (issueIdsToFetch.size > 0) {
        const ids = Array.from(issueIdsToFetch);
        const chunkPromises = [];
        const BATCH_SIZE = 100;
        
        for (let i = 0; i < ids.length; i += BATCH_SIZE) {
          const chunk = ids.slice(i, i + BATCH_SIZE);
          chunkPromises.push(
            getIssues(chunk, false).catch(e => {
              console.error('Failed to fetch issue chunk:', e);
              return [];
            })
          );
        }
        
        const chunks = await Promise.all(chunkPromises);
        if (seq !== requestSeqRef.current) return;
        const issues = chunks.flat();
        
        issues.forEach((issue: any) => {
          timeEntries.forEach(entry => {
            if (entry.issue && entry.issue.id === issue.id) {
              entry.issue.subject = issue.subject;
              if (!entry.project && issue.project) {
                entry.project = issue.project;
              }
            }
          });
        });
      }

      // Group by date
      const grouped: Record<string, TimeEntry[]> = {};
      timeEntries.forEach(entry => {
        if (!grouped[entry.spent_on]) {
          grouped[entry.spent_on] = [];
        }
        grouped[entry.spent_on].push(entry);
      });

      monthCache.set(monthKey, grouped);
      if (seq === requestSeqRef.current) {
        setEntriesByDate(grouped);
      }
    } catch (err: any) {
      if (seq === requestSeqRef.current) {
        setError(err.message || 'Failed to fetch calendar entries');
      }
    } finally {
      if (seq === requestSeqRef.current) {
        setIsLoading(false);
      }
    }
  };

  useEffect(() => {
    fetchEntries();
    return () => {
      requestSeqRef.current += 1;
    };
  }, [currentMonth, user?.id]);

  return { entriesByDate, isLoading, error, refetch: () => fetchEntries(true) };
};

/// <summary>
/// Formats a JavaScript Date object as YYYY-MM-DD.
/// </summary>
/// <param name="date">Date instance to format.</param>
/// <returns>Date string formatted as YYYY-MM-DD.</returns>
function formatDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}
