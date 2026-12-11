import React, { useState, useMemo } from 'react';
import {
  Badge,
  Box,
  Button,
  Divider,
  Group,
  Popover,
  ScrollArea,
  Stack,
  Text,
  TextInput,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import {
  IconCheck,
  IconMessagePlus,
  IconPlus,
  IconSparkles,
  IconDeviceFloppy,
} from '@tabler/icons-react';
import { useActivityPhrases } from '../../hooks/useActivityPhrases';
import { useLanguage } from '../../contexts/LanguageContext';

export interface ActivityPhrasePickerProps {
  /** Selected Redmine activity name (case-insensitive matching). */
  activityName?: string | null;
  /** Current value of the comment/description input. */
  currentComment: string;
  /** Callback to update the comment/description input. */
  onChangeComment: (next: string) => void;
  /** Compact mode renders a Popover trigger button with badge count for tight layouts. */
  compact?: boolean;
  /** Disables interactions when parent form is submitting. */
  disabled?: boolean;
}

/// <summary>
/// Quick-pick bar (or compact popover) displaying saved report phrases for the selected activity,
/// allowing 1-click insertion into the comment field and on-the-fly phrase creation.
/// </summary>
export const ActivityPhrasePicker: React.FC<ActivityPhrasePickerProps> = ({
  activityName,
  currentComment,
  onChangeComment,
  compact = false,
  disabled = false,
}) => {
  const { t } = useLanguage();
  const { getPhrasesForActivity, addPhrase } = useActivityPhrases();

  const [addOpen, setAddOpen] = useState(false);
  const [compactOpen, setCompactOpen] = useState(false);
  const [newPhrase, setNewPhrase] = useState('');

  const trimmedActivity = activityName?.trim() || '';
  const phrases = useMemo(
    () => (trimmedActivity ? getPhrasesForActivity(trimmedActivity) : []),
    [trimmedActivity, getPhrasesForActivity]
  );

  if (!trimmedActivity) {
    return null;
  }

  const normalizedComment = currentComment.trim().toLowerCase();

  const isAlreadyIncluded = (phrase: string): boolean => {
    const clean = phrase.trim().toLowerCase();
    return Boolean(clean && normalizedComment.includes(clean));
  };

  const handleInsertPhrase = (phrase: string) => {
    if (disabled) return;
    const cleanPhrase = phrase.trim();
    if (!cleanPhrase) return;

    const cleanCurrent = currentComment.trim();
    if (!cleanCurrent) {
      onChangeComment(cleanPhrase);
      return;
    }

    if (cleanCurrent.toLowerCase().includes(cleanPhrase.toLowerCase())) {
      return;
    }

    onChangeComment(`${cleanCurrent} ${cleanPhrase}`);
  };

  const handleAddPhrase = () => {
    const trimmed = newPhrase.trim();
    if (!trimmed) return;
    addPhrase(trimmedActivity, trimmed);
    setNewPhrase('');
    setAddOpen(false);
  };

  const trimmedCurrentComment = currentComment.trim();
  const canSaveCurrentComment =
    trimmedCurrentComment.length > 0 &&
    !phrases.some(p => p.toLowerCase() === trimmedCurrentComment.toLowerCase());

  const handleSaveCurrentComment = () => {
    if (!canSaveCurrentComment) return;
    addPhrase(trimmedActivity, trimmedCurrentComment);
    setAddOpen(false);
  };

  const renderQuickAddContent = () => (
    <Stack gap="xs">
      <Text size="xs" fw={600} c="dimmed">
        {t('activityPhrasesQuickAddTitle')} „{trimmedActivity}“
      </Text>
      <Group gap="xs" wrap="nowrap">
        <TextInput
          size="xs"
          style={{ flex: 1 }}
          placeholder={t('activityPhrasesNewPhrasePlaceholder')}
          value={newPhrase}
          onChange={(e) => setNewPhrase(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              e.stopPropagation();
              handleAddPhrase();
            }
          }}
        />
        <Button
          type="button"
          size="xs"
          onClick={handleAddPhrase}
          disabled={!newPhrase.trim()}
        >
          {t('addBtn')}
        </Button>
      </Group>
      {canSaveCurrentComment && (
        <Button
          type="button"
          size="compact-xs"
          variant="subtle"
          color="teal"
          leftSection={<IconDeviceFloppy size={13} />}
          onClick={handleSaveCurrentComment}
          justify="flex-start"
          styles={{ label: { overflow: 'hidden', textOverflow: 'ellipsis' } }}
        >
          {t('activityPhrasesSaveCurrentCommentBtn')}
        </Button>
      )}
    </Stack>
  );

  if (compact) {
    return (
      <Popover
        opened={compactOpen}
        onChange={setCompactOpen}
        width={340}
        position="bottom-start"
        withArrow
        shadow="md"
        withinPortal
        zIndex={350}
      >
        <Popover.Target>
          <Button
            type="button"
            size="compact-xs"
            variant="light"
            color={phrases.length > 0 ? 'blue' : 'gray'}
            disabled={disabled}
            leftSection={<IconMessagePlus size={13} />}
            rightSection={
              phrases.length > 0 ? (
                <Badge size="xs" variant="filled" color="blue" circle>
                  {phrases.length}
                </Badge>
              ) : undefined
            }
            onClick={() => setCompactOpen((o) => !o)}
          >
            {t('activityPhrasesQuickBtn')}
          </Button>
        </Popover.Target>
        <Popover.Dropdown p="sm">
          <Stack gap="xs">
            <Group justify="space-between" align="center" wrap="nowrap">
              <Group gap={6} wrap="nowrap">
                <IconSparkles size={14} style={{ color: 'var(--mantine-color-blue-6)' }} />
                <Text size="xs" fw={600} truncate>
                  {trimmedActivity}
                </Text>
              </Group>
              <Badge size="xs" variant="light" color="blue">
                {phrases.length}
              </Badge>
            </Group>

            {phrases.length > 0 ? (
              <ScrollArea.Autosize mah={190} type="auto">
                <Stack gap={4}>
                  {phrases.map((phrase, idx) => {
                    const included = isAlreadyIncluded(phrase);
                    return (
                      <UnstyledButton
                        key={`${idx}-${phrase}`}
                        type="button"
                        onClick={() => handleInsertPhrase(phrase)}
                        style={{
                          padding: '6px 8px',
                          borderRadius: 'var(--mantine-radius-sm)',
                          border: '1px solid var(--mantine-color-default-border)',
                          background: included
                            ? 'var(--mantine-color-teal-light)'
                            : 'var(--mantine-color-default)',
                          textAlign: 'left',
                          transition: 'background 120ms ease',
                        }}
                      >
                        <Group gap={6} wrap="nowrap" align="flex-start">
                          {included ? (
                            <IconCheck
                              size={13}
                              style={{
                                color: 'var(--mantine-color-teal-6)',
                                marginTop: 2,
                                flexShrink: 0,
                              }}
                            />
                          ) : (
                            <IconPlus
                              size={13}
                              style={{
                                color: 'var(--mantine-color-blue-6)',
                                marginTop: 2,
                                flexShrink: 0,
                              }}
                            />
                          )}
                          <Text size="xs" style={{ lineHeight: 1.35 }}>
                            {phrase}
                          </Text>
                        </Group>
                      </UnstyledButton>
                    );
                  })}
                </Stack>
              </ScrollArea.Autosize>
            ) : (
              <Text size="xs" c="dimmed">
                {t('activityPhrasesEmptyForActivity')}
              </Text>
            )}

            <Divider />
            {renderQuickAddContent()}
          </Stack>
        </Popover.Dropdown>
      </Popover>
    );
  }

  return (
    <Box
      p="xs"
      style={{
        borderRadius: 'var(--mantine-radius-sm)',
        border: '1px solid var(--mantine-color-default-border)',
        background: 'var(--mantine-color-default-hover)',
      }}
    >
      <Stack gap={6}>
        <Group justify="space-between" align="center" gap="xs" wrap="wrap">
          <Group gap={6} wrap="nowrap">
            <IconSparkles size={14} style={{ color: 'var(--mantine-color-blue-6)', flexShrink: 0 }} />
            <Text size="xs" fw={600} c="dimmed">
              {t('activityPhrasesQuickLabel')}:
            </Text>
            <Badge size="xs" variant="light" color="blue" style={{ textTransform: 'none' }}>
              {trimmedActivity}
            </Badge>
          </Group>

          <Popover
            opened={addOpen}
            onChange={setAddOpen}
            width={340}
            position="bottom-end"
            withArrow
            shadow="md"
            withinPortal
            zIndex={350}
          >
            <Popover.Target>
              <Button
                type="button"
                size="compact-xs"
                variant="subtle"
                color="blue"
                disabled={disabled}
                leftSection={<IconPlus size={12} />}
                onClick={() => setAddOpen((o) => !o)}
              >
                {phrases.length === 0
                  ? `${t('activityPhrasesQuickAddFirstPrefix')} „${trimmedActivity}“`
                  : t('activityPhrasesQuickAddBtn')}
              </Button>
            </Popover.Target>
            <Popover.Dropdown p="sm">
              {renderQuickAddContent()}
            </Popover.Dropdown>
          </Popover>
        </Group>

        {phrases.length > 0 && (
          <Group gap={6} wrap="wrap">
            {phrases.map((phrase, idx) => {
              const included = isAlreadyIncluded(phrase);
              return (
                <Tooltip
                  key={`${idx}-${phrase}`}
                  label={
                    included
                      ? t('activityPhrasesInsertedTooltip')
                      : t('activityPhrasesClickToInsertTooltip')
                  }
                  withArrow
                  openDelay={350}
                >
                  <Button
                    type="button"
                    size="compact-xs"
                    radius="xl"
                    variant={included ? 'light' : 'default'}
                    color={included ? 'teal' : 'gray'}
                    disabled={disabled}
                    leftSection={included ? <IconCheck size={12} /> : <IconPlus size={12} />}
                    onClick={() => handleInsertPhrase(phrase)}
                    styles={{
                      root: {
                        height: 'auto',
                        minHeight: 24,
                        paddingTop: 3,
                        paddingBottom: 3,
                        maxWidth: '100%',
                      },
                      label: {
                        whiteSpace: 'normal',
                        textAlign: 'left',
                        fontWeight: 400,
                      },
                    }}
                  >
                    {phrase}
                  </Button>
                </Tooltip>
              );
            })}
          </Group>
        )}
      </Stack>
    </Box>
  );
};
