import React, { useState, useEffect, useMemo } from 'react';
import {
  ActionIcon,
  Badge,
  Button,
  Card,
  Divider,
  Group,
  Loader,
  Paper,
  Stack,
  Text,
  TextInput,
  Tooltip,
} from '@mantine/core';
import {
  IconCheck,
  IconMessageChatbot,
  IconPencil,
  IconPlus,
  IconTrash,
  IconX,
} from '@tabler/icons-react';
import { getTimeEntryActivities } from '../../../services/redmine';
import { useActivityPhrases } from '../../../hooks/useActivityPhrases';
import { useLanguage } from '../../../contexts/LanguageContext';
import { useConfirm } from '../../../contexts/ConfirmContext';

const FORBIDDEN_ACTIVITY_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/// <summary>
/// Settings card for managing reusable per-activity report sentences/phrases.
/// Loads Redmine activities gracefully and supports custom activity groups, inline editing, and starter samples.
/// </summary>
export const ActivityPhrasesSettings: React.FC = () => {
  const { t } = useLanguage();
  const confirmDialog = useConfirm();
  const {
    phrasesMap,
    getPhrasesForActivity,
    addPhrase,
    updatePhrase,
    removePhrase,
    removeGroup,
  } = useActivityPhrases();

  const [redmineActivities, setRedmineActivities] = useState<string[]>([]);
  const [isLoadingActivities, setIsLoadingActivities] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);

  const [customActivities, setCustomActivities] = useState<string[]>([]);
  const [newActivityInput, setNewActivityInput] = useState('');
  const [selectedActivity, setSelectedActivity] = useState<string>('');

  const [newPhraseInput, setNewPhraseInput] = useState('');
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editingValue, setEditingValue] = useState('');

  useEffect(() => {
    let cancelled = false;

    getTimeEntryActivities()
      .then((list) => {
        if (cancelled) return;
        const names = Array.isArray(list)
          ? list
              .map((item) => (item && typeof item.name === 'string' ? item.name.trim() : ''))
              .filter(Boolean)
          : [];
        setRedmineActivities(names);
        setLoadFailed(names.length === 0);
      })
      .catch(() => {
        if (!cancelled) {
          setRedmineActivities([]);
          setLoadFailed(true);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoadingActivities(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // Merge Redmine activities, saved phrase group keys, and user-added custom activities (case-insensitive dedup)
  const allActivities = useMemo(() => {
    const result: string[] = [];
    const seen = new Set<string>();

    const pushUnique = (name: string) => {
      const clean = name.trim();
      if (!clean) return;
      const lower = clean.toLowerCase();
      if (!seen.has(lower)) {
        seen.add(lower);
        result.push(clean);
      }
    };

    redmineActivities.forEach(pushUnique);
    Object.keys(phrasesMap).forEach(pushUnique);
    customActivities.forEach(pushUnique);

    return result;
  }, [redmineActivities, phrasesMap, customActivities]);

  const activeActivity = useMemo(() => {
    if (
      selectedActivity &&
      allActivities.some((a) => a.toLowerCase() === selectedActivity.toLowerCase())
    ) {
      return selectedActivity;
    }
    return allActivities[0] || '';
  }, [selectedActivity, allActivities]);

  const currentPhrases = useMemo(
    () => (activeActivity ? getPhrasesForActivity(activeActivity) : []),
    [activeActivity, getPhrasesForActivity]
  );

  const handleAddCustomActivity = () => {
    const trimmed = newActivityInput.trim();
    if (!trimmed || FORBIDDEN_ACTIVITY_KEYS.has(trimmed)) return;

    const existing = allActivities.find((a) => a.toLowerCase() === trimmed.toLowerCase());
    if (existing) {
      setSelectedActivity(existing);
    } else {
      setCustomActivities((prev) => [...prev, trimmed]);
      setSelectedActivity(trimmed);
    }
    setNewActivityInput('');
    setEditingIndex(null);
    setEditingValue('');
  };

  const handleAddPhrase = () => {
    const trimmed = newPhraseInput.trim();
    if (!activeActivity || !trimmed) return;
    addPhrase(activeActivity, trimmed);
    setNewPhraseInput('');
  };

  const handleStartEdit = (idx: number, currentText: string) => {
    setEditingIndex(idx);
    setEditingValue(currentText);
  };

  const handleCommitEdit = () => {
    if (editingIndex === null || !activeActivity) return;
    const trimmed = editingValue.trim();
    if (!trimmed) return;
    updatePhrase(activeActivity, editingIndex, trimmed);
    setEditingIndex(null);
    setEditingValue('');
  };

  const handleCancelEdit = () => {
    setEditingIndex(null);
    setEditingValue('');
  };

  const handleRemovePhrase = (idx: number) => {
    if (!activeActivity) return;
    removePhrase(activeActivity, idx);
    if (editingIndex === idx) {
      setEditingIndex(null);
      setEditingValue('');
    } else if (editingIndex !== null && idx < editingIndex) {
      setEditingIndex(editingIndex - 1);
    }
  };

  const handleDeleteGroup = async () => {
    if (!activeActivity) return;
    const confirmed = await confirmDialog({
      message: `${t('activityPhrasesDeleteGroupConfirmPrefix')} „${activeActivity}“?`,
      variant: 'danger',
      confirmText: t('deleteBtn'),
      cancelText: t('cancelBtn'),
    });
    if (!confirmed) return;

    const deletedLower = activeActivity.toLowerCase();
    removeGroup(activeActivity);
    setCustomActivities((prev) =>
      prev.filter((a) => a.toLowerCase() !== deletedLower)
    );
    const isRedmineActivity = redmineActivities.some(
      (a) => a.toLowerCase() === deletedLower
    );
    if (!isRedmineActivity) {
      const remaining = allActivities.filter(
        (a) => a.toLowerCase() !== deletedLower
      );
      setSelectedActivity(remaining[0] || '');
    }
    setEditingIndex(null);
  };

  return (
    <Card shadow="sm" padding="lg" radius="md" withBorder>
      <Stack gap="md">
        <Group gap="xs" align="flex-start" wrap="nowrap">
          <IconMessageChatbot
            size={22}
            style={{ color: 'var(--mantine-color-blue-6)', marginTop: 2, flexShrink: 0 }}
          />
          <Stack gap={2}>
            <Text size="md" fw={600}>
              {t('activityPhrasesTitle')}
            </Text>
            <Text size="xs" c="dimmed">
              {t('activityPhrasesSubtitle')}
            </Text>
          </Stack>
        </Group>

        {/* Activity Selector Strip + Add Custom Activity */}
        <Stack gap="xs">
          <Group justify="space-between" align="center" wrap="wrap" gap="xs">
            <Group gap="xs">
              <Text size="xs" fw={600} c="dimmed" tt="uppercase">
                {t('activityPhrasesSelectOrAddLabel')}
              </Text>
              {isLoadingActivities && <Loader size={12} />}
            </Group>

            <Group gap="xs" wrap="nowrap">
              <TextInput
                size="xs"
                w={220}
                placeholder={t('activityPhrasesNewActivityPlaceholder')}
                value={newActivityInput}
                onChange={(e) => setNewActivityInput(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddCustomActivity();
                  }
                }}
              />
              <Button
                size="xs"
                variant="light"
                leftSection={<IconPlus size={14} />}
                onClick={handleAddCustomActivity}
                disabled={
                  !newActivityInput.trim() ||
                  FORBIDDEN_ACTIVITY_KEYS.has(newActivityInput.trim())
                }
              >
                {t('activityPhrasesAddActivityBtn')}
              </Button>
            </Group>
          </Group>

          {allActivities.length > 0 ? (
            <Group gap={6} wrap="wrap">
              {allActivities.map((actName) => {
                const count = getPhrasesForActivity(actName).length;
                const isSelected = activeActivity.toLowerCase() === actName.toLowerCase();
                return (
                  <Button
                    key={actName}
                    size="compact-sm"
                    radius="xl"
                    variant={isSelected ? 'filled' : 'default'}
                    color={isSelected ? 'blue' : 'gray'}
                    onClick={() => {
                      setSelectedActivity(actName);
                      setEditingIndex(null);
                    }}
                    rightSection={
                      <Badge
                        size="xs"
                        circle
                        variant={isSelected ? 'white' : count > 0 ? 'light' : 'outline'}
                        color={isSelected ? 'blue' : count > 0 ? 'blue' : 'gray'}
                      >
                        {count}
                      </Badge>
                    }
                  >
                    {actName}
                  </Button>
                );
              })}
            </Group>
          ) : (
            <Text size="xs" c="dimmed">
              {t('activityPhrasesNoActivitiesHint')}
            </Text>
          )}

          {loadFailed && !isLoadingActivities && (
            <Text size="xs" c="dimmed">
              {t('activityPhrasesNoRedmineActivitiesNote')}
            </Text>
          )}
        </Stack>

        <Divider />

        {/* Selected Activity Phrase Editor */}
        {activeActivity ? (
          <Stack gap="sm">
            <Group justify="space-between" align="center" wrap="wrap">
              <Group gap="xs">
                <Text size="sm" fw={600}>
                  {activeActivity}
                </Text>
                <Badge size="sm" variant="light" color="blue">
                  {currentPhrases.length}
                </Badge>
              </Group>

              {currentPhrases.length > 0 && (
                <Button
                  size="compact-xs"
                  variant="subtle"
                  color="red"
                  leftSection={<IconTrash size={13} />}
                  onClick={handleDeleteGroup}
                >
                  {t('activityPhrasesDeleteGroupBtn')}
                </Button>
              )}
            </Group>

            <Group gap="xs" wrap="nowrap">
              <TextInput
                style={{ flex: 1 }}
                size="sm"
                placeholder={t('activityPhrasesNewPhrasePlaceholder')}
                value={newPhraseInput}
                onChange={(e) => setNewPhraseInput(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddPhrase();
                  }
                }}
              />
              <Button
                size="sm"
                leftSection={<IconPlus size={15} />}
                onClick={handleAddPhrase}
                disabled={!newPhraseInput.trim()}
              >
                {t('addBtn')}
              </Button>
            </Group>

            {currentPhrases.length > 0 ? (
              <Stack gap="xs">
                {currentPhrases.map((phrase, idx) => {
                  const isEditing = editingIndex === idx;
                  return (
                    <Paper
                      key={`${activeActivity}-${idx}`}
                      withBorder
                      p="xs"
                      radius="sm"
                      bg="var(--mantine-color-default)"
                    >
                      {isEditing ? (
                        <Group gap="xs" wrap="nowrap">
                          <TextInput
                            size="xs"
                            style={{ flex: 1 }}
                            value={editingValue}
                            onChange={(e) => setEditingValue(e.currentTarget.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleCommitEdit();
                              } else if (e.key === 'Escape') {
                                e.preventDefault();
                                handleCancelEdit();
                              }
                            }}
                            autoFocus
                          />
                          <Tooltip label={t('saveChangesBtn')}>
                            <ActionIcon
                              size="sm"
                              variant="light"
                              color="green"
                              onClick={handleCommitEdit}
                              disabled={!editingValue.trim()}
                              aria-label={t('saveChangesBtn')}
                            >
                              <IconCheck size={14} />
                            </ActionIcon>
                          </Tooltip>
                          <Tooltip label={t('cancelBtn')}>
                            <ActionIcon
                              size="sm"
                              variant="subtle"
                              color="gray"
                              onClick={handleCancelEdit}
                              aria-label={t('cancelBtn')}
                            >
                              <IconX size={14} />
                            </ActionIcon>
                          </Tooltip>
                        </Group>
                      ) : (
                        <Group justify="space-between" align="center" wrap="nowrap" gap="xs">
                          <Text size="sm" style={{ flex: 1, wordBreak: 'break-word' }}>
                            {phrase}
                          </Text>
                          <Group gap={4} wrap="nowrap">
                            <Tooltip label={t('editEntryTooltip')}>
                              <ActionIcon
                                size="sm"
                                variant="subtle"
                                color="blue"
                                onClick={() => handleStartEdit(idx, phrase)}
                                aria-label={t('editEntryTooltip')}
                              >
                                <IconPencil size={14} />
                              </ActionIcon>
                            </Tooltip>
                            <Tooltip label={t('deleteBtn')}>
                              <ActionIcon
                                size="sm"
                                variant="subtle"
                                color="red"
                                onClick={() => handleRemovePhrase(idx)}
                                aria-label={t('deleteBtn')}
                              >
                                <IconTrash size={14} />
                              </ActionIcon>
                            </Tooltip>
                          </Group>
                        </Group>
                      )}
                    </Paper>
                  );
                })}
              </Stack>
            ) : (
              <Text size="xs" c="dimmed" py="xs">
                {t('activityPhrasesEmptyForActivity')}
              </Text>
            )}
          </Stack>
        ) : (
          <Text size="xs" c="dimmed">
            {t('activityPhrasesNoActivitiesHint')}
          </Text>
        )}
      </Stack>
    </Card>
  );
};
