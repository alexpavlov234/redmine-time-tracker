import { useState, useEffect } from 'react';
import type { CustomField } from '../types';
import { getTimeEntryCustomFields } from '../services/redmine';
import { getStorageItem, setStorageItem, removeStorageItem } from '../services/appStorage';

/**
 * Hook to fetch and cache time entry custom fields.
 * Mimics the dynamic behavior of the original standard app.
 */
const CACHE_KEY = 'redmine_custom_fields_cache';

function enrichCustomFields(rawFields: CustomField[]): CustomField[] {
  const enriched = rawFields.map(f => {
    if (!f.field_format) {
      const name = (f.name || '').toLowerCase();
      if (name.includes('billable') || name.includes('billing')) {
        return { ...f, field_format: 'bool' };
      }

      const rawVal = f.value;
      const strVal = typeof rawVal === 'string' ? rawVal.trim() : (rawVal !== undefined && rawVal !== null && !Array.isArray(rawVal) ? String(rawVal).trim() : '');
      if (strVal === '0' || strVal === '1') {
        return { ...f, field_format: 'bool' };
      }
      if (strVal && /^\d{4}-\d{2}-\d{2}$/.test(strVal)) {
        return { ...f, field_format: 'date' };
      }
      if (strVal && !isNaN(Number(strVal))) {
        return { ...f, field_format: 'float' };
      }
    }
    return f;
  });

  let billableId = getStorageItem('billableFieldId');
  if (!billableId && enriched.length > 0) {
    const detected = enriched.find(f =>
      (f.name || '').toLowerCase().includes('billable') ||
      (f.name || '').toLowerCase().includes('billing')
    );
    if (detected) {
      billableId = detected.id.toString();
      setStorageItem('billableFieldId', billableId);
    }
  }

  if (billableId) {
    const hasBillable = enriched.some(f => f.id === Number(billableId));
    if (!hasBillable) {
      enriched.push({
        id: Number(billableId),
        name: 'Billable',
        field_format: 'bool',
        default_value: '1',
      });
    }
  }

  return enriched;
}

export const useCustomFields = () => {
  const [customFields, setCustomFields] = useState<CustomField[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let isMounted = true;

    const fetchFields = async () => {
      // 1. Try to load from cache first for immediate UI
      const cached = getStorageItem(CACHE_KEY);
      let cachedFields: CustomField[] = [];
      let cacheValid = false;
      if (cached) {
        try {
          const parsed = JSON.parse(cached);
          if (Array.isArray(parsed?.fields)) {
            cachedFields = enrichCustomFields(parsed.fields);
            if (isMounted) {
              setCustomFields(cachedFields);
              setIsLoading(false);
            }
            if (Date.now() - parsed.timestamp < 1000 * 60 * 60) {
              cacheValid = true;
            }
          }
        } catch {
          removeStorageItem(CACHE_KEY);
        }
      }

      if (cacheValid) return;

      let fetchedFields: CustomField[] = [];
      try {
        fetchedFields = await getTimeEntryCustomFields();
        if (isMounted) setError(null);
      } catch (err: unknown) {
        console.warn('Failed to fetch custom fields, using cache/synthesis fallback:', err);
      }

      if (isMounted) {
        const sourceFields = fetchedFields.length > 0 ? fetchedFields : cachedFields;
        const finalFields = enrichCustomFields(sourceFields);

        if (fetchedFields.length > 0) {
          try {
            setStorageItem(CACHE_KEY, JSON.stringify({
              fields: finalFields,
              timestamp: Date.now(),
            }));
          } catch {
            // ignore storage errors
          }
        }

        setCustomFields(finalFields);
        setIsLoading(false);
      }
    };

    fetchFields();

    return () => {
      isMounted = false;
    };
  }, []);

  return { customFields, isLoading, error };
};
