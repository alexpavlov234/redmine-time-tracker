import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { Select, TextInput, Group, Stack, Loader } from '@mantine/core';
import { useProjects } from '../../contexts/ProjectsContext';
import { useLanguage } from '../../contexts/LanguageContext';
import { useTasksForProject } from '../../hooks/useTasksForProject';
import { useActivitiesForProject } from '../../hooks/useActivitiesForProject';
import { getIssue } from '../../services/redmine';
import { getLastActivityForTask, setLastActivityForTask, getLastUserActivity } from '../../services/taskActivity';
import type { RedmineIssue } from '../../types';

/// <summary>
/// Properties for configuring the unified ProjectTaskActivityFields component.
/// </summary>
export interface ProjectTaskActivityFieldsProps {
  /// <summary>Currently selected project ID string.</summary>
  projectId: string;
  /// <summary>Callback triggered when the project selection changes.</summary>
  onProjectChange: (projectId: string) => void;
  /// <summary>Currently entered or selected task ID string.</summary>
  taskId: string;
  /// <summary>Callback triggered when the task ID changes or a task is loaded.</summary>
  onTaskChange: (taskId: string, task?: RedmineIssue | null) => void;
  /// <summary>Currently selected activity ID string.</summary>
  activityId: string;
  /// <summary>Callback triggered when the activity selection changes.</summary>
  onActivityChange: (activityId: string) => void;
  /// <summary>Whether to include the '--- My Assigned Issues ---' option in the project dropdown.</summary>
  includeMyIssues?: boolean;
  /// <summary>Whether activity selection is marked with asterisk/required.</summary>
  activityRequired?: boolean;
  /// <summary>Whether project selection is marked with asterisk/required.</summary>
  projectRequired?: boolean;
  /// <summary>Whether task selection is marked with asterisk/required.</summary>
  taskRequired?: boolean;
  /// <summary>Whether all input fields should be disabled.</summary>
  disabled?: boolean;
  /// <summary>Additional task dropdown options (e.g. from an existing time entry or active preset).</summary>
  additionalTaskOptions?: Array<{ value: string; label: string }>;
  /// <summary>Additional activity dropdown options (e.g. from an existing time entry).</summary>
  additionalActivityOptions?: Array<{ value: string; label: string }>;
  /// <summary>Whether to hide the activity selection field completely.</summary>
  hideActivity?: boolean;
  /// <summary>Layout arrangement of the fields: 'stacked' (vertical) or 'standard' (project/activity/task rows).</summary>
  layout?: 'stacked' | 'standard';
  /// <summary>Optional validation error message for the project field.</summary>
  projectError?: React.ReactNode;
  /// <summary>Optional validation error message for the task field.</summary>
  taskError?: React.ReactNode;
  /// <summary>Optional validation error message for the activity field.</summary>
  activityError?: React.ReactNode;
}

/// <summary>
/// Unified form fields component for selecting a Redmine Project, Task (via ID or dropdown),
/// and Activity with automatic ID search, project synchronization, and last used activity retrieval.
/// </summary>
export const ProjectTaskActivityFields: React.FC<ProjectTaskActivityFieldsProps> = ({
  projectId,
  onProjectChange,
  taskId,
  onTaskChange,
  activityId,
  onActivityChange,
  includeMyIssues = true,
  activityRequired = true,
  projectRequired = false,
  taskRequired = true,
  disabled = false,
  additionalTaskOptions = [],
  additionalActivityOptions = [],
  hideActivity = false,
  layout = 'standard',
  projectError,
  taskError,
  activityError,
}) => {
  const { getProjectSelectData, ensureProjectsLoaded, isLoadingProjects } = useProjects();
  const { t } = useLanguage();
  const [loadedTask, setLoadedTask] = useState<RedmineIssue | null>(null);
  const [isLoadingIssue, setIsLoadingIssue] = useState(false);
  const [pendingActivityTaskId, setPendingActivityTaskId] = useState<string | null>(null);
  const lastSearchedIdRef = useRef<string>('');
  const quickLoadSeqRef = useRef<number>(0);
  const userTypedTaskIdRef = useRef<boolean>(false);

  // Ensure projects are loaded if a project ID is already pre-selected (e.g. from edit/preset/issue lookup)
  useEffect(() => {
    if (projectId && projectId !== 'my_issues') {
      ensureProjectsLoaded();
    }
  }, [projectId, ensureProjectsLoaded]);

  const { tasks: projectTasks, isLoading: isLoadingTasks } = useTasksForProject(projectId || null);
  const { activities: projectActivities, isLoading: isLoadingActivities, defaultActivityId } = useActivitiesForProject(
    projectId || null,
    !hideActivity
  );

  // Grouped project options with 'Recently Used' at the top
  const projectOptions = useMemo(() => {
    return getProjectSelectData(includeMyIssues);
  }, [getProjectSelectData, includeMyIssues]);

  // Combined activity options
  const activityOptions = useMemo(() => {
    const options = projectActivities.map(a => ({
      value: a.id.toString(),
      label: `${a.name}${a.is_default ? ' (default)' : ''}`,
    }));

    // Append any extra activity options (e.g. historical entry activity for the same project)
    additionalActivityOptions.forEach(extra => {
      if (!options.some(o => o.value === extra.value)) {
        options.unshift(extra);
      }
    });

    return options;
  }, [projectActivities, additionalActivityOptions]);

  // Combined task options
  const taskOptions = useMemo(() => {
    const map = new Map<string, string>();

    // From project/my issues
    projectTasks.forEach(item => map.set(item.id.toString(), `#${item.id} - ${item.subject}`));

    // From loaded task (only if it matches the selected project or no specific project is selected)
    if (
      loadedTask &&
      (!projectId ||
        projectId === 'my_issues' ||
        !loadedTask.project?.id ||
        loadedTask.project.id.toString() === projectId)
    ) {
      map.set(loadedTask.id.toString(), `#${loadedTask.id} - ${loadedTask.subject}`);
    }

    // From additional options (presets, copied entries, etc.)
    additionalTaskOptions.forEach(opt => {
      if (!map.has(opt.value)) {
        map.set(opt.value, opt.label);
      }
    });

    return Array.from(map.entries()).map(([value, label]) => ({ value, label }));
  }, [projectTasks, loadedTask, projectId, additionalTaskOptions]);

  /// <summary>
  /// Fetches an issue by ID from Redmine, auto-populates project and task subject,
  /// and schedules last-used activity resolution once the issue's project activities load.
  /// </summary>
  /// <param name="rawId">Raw user input task identifier.</param>
  /// <param name="isUserAction">Whether triggered by direct user input (versus background project resolution).</param>
  const handleQuickLoad = useCallback(
    async (rawId: string, isUserAction: boolean = true) => {
      const cleanId = rawId.replace(/^#/, '').trim();
      if (!cleanId || isNaN(Number(cleanId)) || cleanId === lastSearchedIdRef.current) return;

      const seq = ++quickLoadSeqRef.current;
      lastSearchedIdRef.current = cleanId;
      userTypedTaskIdRef.current = false;
      setIsLoadingIssue(true);
      try {
        const issue = await getIssue(parseInt(cleanId, 10));
        if (seq !== quickLoadSeqRef.current) return;

        setLoadedTask(issue);
        onTaskChange(issue.id.toString(), issue);

        const issueProjectId = issue.project?.id ? issue.project.id.toString() : '';
        if (isUserAction) {
          setPendingActivityTaskId(issue.id.toString());
        }

        if (issueProjectId && issueProjectId !== projectId) {
          onProjectChange(issueProjectId);
          if (isUserAction) {
            onActivityChange('');
          }
        }
      } catch (error) {
        if (seq === quickLoadSeqRef.current) {
          lastSearchedIdRef.current = '';
          console.warn(`Could not load issue #${cleanId}:`, error);
        }
      } finally {
        if (seq === quickLoadSeqRef.current) {
          setIsLoadingIssue(false);
        }
      }
    },
    [projectId, onTaskChange, onProjectChange, onActivityChange]
  );

  /// <summary>
  /// Clears loaded task details and search cache when taskId is empty or cleared.
  /// Prevents old task options or search cache from lingering across openings.
  /// </summary>
  useEffect(() => {
    if (!taskId) {
      quickLoadSeqRef.current += 1;
      setIsLoadingIssue(false);
      setLoadedTask(null);
      setPendingActivityTaskId(null);
      lastSearchedIdRef.current = '';
      userTypedTaskIdRef.current = false;
    }
  }, [taskId]);

  // Debounced auto-fetch when user types task ID (500ms after typing digits)
  // or immediately when a taskId is pre-populated without a specific projectId.
  useEffect(() => {
    const clean = taskId.replace(/^#/, '').trim();
    if (!clean || isNaN(Number(clean)) || clean === lastSearchedIdRef.current) return;

    const needsProjectResolution = !projectId || projectId === 'my_issues';
    if (!userTypedTaskIdRef.current && !needsProjectResolution) {
      // Pre-populated taskId with a known projectId (e.g. edit/copy/preset) — do not overwrite existing activity
      lastSearchedIdRef.current = clean;
      return;
    }

    const isUserTyped = userTypedTaskIdRef.current;
    const timer = setTimeout(() => {
      handleQuickLoad(taskId, isUserTyped);
    }, isUserTyped ? 500 : 0);

    return () => clearTimeout(timer);
  }, [taskId, projectId, handleQuickLoad]);

  // Validate current activity against loaded project activities and auto-select a valid activity
  // when empty, invalid for the current project, or when the user switched to a different task.
  useEffect(() => {
    if (hideActivity || isLoadingActivities) return;

    const isCurrentActivityValid = Boolean(
      activityId && activityOptions.some(o => o.value === activityId)
    );

    if (projectActivities.length === 0) {
      if (activityId && !isCurrentActivityValid) {
        onActivityChange('');
      }
      return;
    }

    const cleanCurrentTask = taskId.replace(/^#/, '').trim();
    const needsTaskLookup = Boolean(
      pendingActivityTaskId && pendingActivityTaskId === cleanCurrentTask
    );

    if (isCurrentActivityValid && !needsTaskLookup) {
      return;
    }

    let cancelled = false;
    const validIds = projectActivities.map(a => a.id.toString());
    const fallbackId = defaultActivityId ? defaultActivityId.toString() : '';

    const resolveActivity = async () => {
      try {
        if (cleanCurrentTask) {
          const lastActId = await getLastActivityForTask(cleanCurrentTask, validIds);
          if (cancelled) return;
          setPendingActivityTaskId(null);
          if (lastActId && validIds.includes(lastActId)) {
            if (lastActId !== activityId) onActivityChange(lastActId);
          } else if (fallbackId !== activityId) {
            onActivityChange(fallbackId);
          }
        } else {
          const userActId = await getLastUserActivity();
          if (cancelled) return;
          if (userActId && validIds.includes(userActId)) {
            if (userActId !== activityId) onActivityChange(userActId);
          } else if (fallbackId !== activityId) {
            onActivityChange(fallbackId);
          }
        }
      } catch {
        if (!cancelled) {
          setPendingActivityTaskId(null);
          if (fallbackId !== activityId) {
            onActivityChange(fallbackId);
          }
        }
      }
    };

    resolveActivity();
    return () => { cancelled = true; };
  }, [
    hideActivity,
    isLoadingActivities,
    projectActivities,
    activityOptions,
    defaultActivityId,
    taskId,
    activityId,
    pendingActivityTaskId,
    onActivityChange,
  ]);

  /// <summary>
  /// Handles selecting a task from the Task Name dropdown.
  /// </summary>
  /// <param name="val">Selected task ID string.</param>
  const handleTaskDropdownSelect = (val: string | null) => {
    const selectedId = val || '';
    quickLoadSeqRef.current += 1;
    setIsLoadingIssue(false);
    userTypedTaskIdRef.current = false;

    if (!selectedId) {
      setPendingActivityTaskId(null);
      onTaskChange('', null);
      return;
    }

    lastSearchedIdRef.current = selectedId;
    const task =
      projectTasks.find(item => item.id.toString() === selectedId) ||
      (loadedTask?.id.toString() === selectedId ? loadedTask : null);

    if (task) setLoadedTask(task);
    onTaskChange(selectedId, task);
    setPendingActivityTaskId(selectedId);

    const taskProjectId = task?.project?.id?.toString();
    if (taskProjectId && taskProjectId !== projectId) {
      onProjectChange(taskProjectId);
      onActivityChange('');
    }
  };

  /// <summary>
  /// Handles project dropdown change. Clears activity and clears task if switching to a non-matching project.
  /// </summary>
  /// <param name="val">Selected project ID string.</param>
  const handleProjectDropdownChange = (val: string | null) => {
    const newProjectId = val || '';
    if (newProjectId === projectId) return;

    quickLoadSeqRef.current += 1;
    setIsLoadingIssue(false);
    userTypedTaskIdRef.current = false;
    setPendingActivityTaskId(null);

    const loadedTaskProjectId = loadedTask?.project?.id?.toString();
    const shouldClearTask =
      !newProjectId ||
      (newProjectId !== 'my_issues' &&
        Boolean(taskId) &&
        loadedTaskProjectId !== newProjectId);

    onProjectChange(newProjectId);
    onActivityChange('');

    if (shouldClearTask) {
      onTaskChange('', null);
      lastSearchedIdRef.current = '';
      setLoadedTask(null);
    }
  };

  /// <summary>
  /// Handles user activity selection and caches it as the last activity for the current task.
  /// </summary>
  /// <param name="val">Selected activity ID string.</param>
  const handleActivitySelect = (val: string | null) => {
    const actId = val || '';
    setPendingActivityTaskId(null);
    onActivityChange(actId);
    if (taskId && actId) {
      setLastActivityForTask(taskId, actId);
    }
  };

  const projectField = (
    <Select
      label={t('projectLabel')}
      placeholder={isLoadingProjects ? t('loadingProjects') : t('projectPlaceholder')}
      data={projectOptions}
      searchable
      clearable
      withAsterisk={projectRequired}
      value={projectId || null}
      onChange={handleProjectDropdownChange}
      onDropdownOpen={ensureProjectsLoaded}
      onClick={ensureProjectsLoaded}
      nothingFoundMessage={isLoadingProjects ? t('loadingProjects') : t('noProjectsFound')}
      rightSection={isLoadingProjects ? <Loader size="xs" /> : undefined}
      disabled={disabled}
      error={projectError}
    />
  );

  const taskFields = (
    <Group align="flex-start" wrap="nowrap">
      <TextInput
        label={t('taskIdLabel')}
        placeholder="ID..."
        w={110}
        value={taskId}
        onChange={e => {
          userTypedTaskIdRef.current = true;
          onTaskChange(e.currentTarget.value);
        }}
        onBlur={() => {
          if (taskId && userTypedTaskIdRef.current) {
            handleQuickLoad(taskId, true);
          }
        }}
        onKeyDown={e => {
          if (e.key === 'Enter') {
            e.preventDefault();
            if (taskId) handleQuickLoad(taskId, true);
          }
        }}
        disabled={disabled || isLoadingIssue}
        rightSection={isLoadingIssue ? <Loader size="xs" /> : undefined}
        error={taskError ? true : undefined}
      />
      <Select
        label={t('taskNameLabel')}
        placeholder={isLoadingTasks ? t('loadingTasks') : t('searchTasksInputPlaceholder')}
        data={taskOptions}
        searchable
        clearable
        withAsterisk={taskRequired}
        value={taskId || null}
        onChange={handleTaskDropdownSelect}
        disabled={disabled || isLoadingTasks}
        style={{ flex: 1 }}
        error={taskError}
      />
    </Group>
  );

  const activityField = (
    <Select
      label={t('activityLabel')}
      placeholder={isLoadingActivities ? t('loadingActivities') : t('selectActivityPlaceholder')}
      data={activityOptions}
      withAsterisk={activityRequired}
      value={activityOptions.some(o => o.value === activityId) ? activityId : null}
      onChange={handleActivitySelect}
      disabled={disabled || isLoadingActivities}
      error={activityError}
    />
  );

  if (layout === 'stacked') {
    return (
      <Stack gap="md">
        {projectField}
        {taskFields}
        {!hideActivity && activityField}
      </Stack>
    );
  }

  return (
    <Stack gap="md">
      {projectField}
      {!hideActivity && activityField}
      {taskFields}
    </Stack>
  );
};
