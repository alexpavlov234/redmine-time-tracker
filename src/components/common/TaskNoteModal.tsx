import React, { useState } from 'react';
import {
  Modal,
  Button,
  Group,
  Stack,
  Text,
  Anchor,
  Paper,
  Badge,
  TextInput,
  TagsInput,
  ActionIcon,
  Box,
  Divider,
} from '@mantine/core';
import {
  IconExternalLink,
  IconTrash,
  IconDeviceFloppy,
  IconPlus,
  IconEdit,
  IconX,
  IconTag,
} from '@tabler/icons-react';
import { useSettings } from '../../contexts/SettingsContext';
import { useConfirm } from '../../contexts/ConfirmContext';
import { useLanguage } from '../../contexts/LanguageContext';
import { useTaskNotes } from '../../hooks/useTaskNotes';
import { RichTextNoteEditor, RichTextNoteViewer } from './RichTextNoteEditor';
import { formatDisplayDateTime, htmlToPlainText } from '../../utils/formatters';
import type { NoteItem } from '../../types';

/// <summary>
/// Properties for configuring the TaskNoteModal dialog.
/// </summary>
export interface TaskNoteModalProps {
  /// <summary>Whether the modal dialog is currently visible.</summary>
  isOpen: boolean;
  /// <summary>Callback invoked to dismiss the modal dialog.</summary>
  onClose: () => void;
  /// <summary>Identifier of the Redmine task / issue.</summary>
  taskId: number | string | null | undefined;
  /// <summary>Optional human-readable subject of the task.</summary>
  taskSubject?: string;
  /// <summary>Optional callback invoked after saving or updating a note.</summary>
  onSaved?: (primaryNote: string) => void;
}

/// <summary>
/// Modal dialog allowing users to view, add, edit, and label multiple notes connected to a specific task.
/// </summary>
export const TaskNoteModal: React.FC<TaskNoteModalProps> = ({
  isOpen,
  onClose,
  taskId,
  taskSubject,
  onSaved,
}) => {
  const { redmineUrl } = useSettings();
  const confirm = useConfirm();
  const { language, t } = useLanguage();
  const { getNotes, saveNoteItem, deleteNoteItem, allLabels } = useTaskNotes();

  const cleanTaskId = taskId ? String(taskId).trim().replace(/^#+/, '').trim() : '';
  const notes = getNotes(cleanTaskId);

  // Form / Editor state
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [labels, setLabels] = useState<string[]>([]);

  /// <summary>
  /// Opens the form to create a new note for this task.
  /// </summary>
  const handleAddNew = () => {
    setEditingNoteId(null);
    setTitle('');
    setContent('');
    setLabels(['task']);
    setIsEditorOpen(true);
  };

  /// <summary>
  /// Populates the editor to modify an existing note.
  /// </summary>
  const handleEditNote = (note: NoteItem) => {
    setEditingNoteId(note.id);
    setTitle(note.title || '');
    setContent(note.content);
    setLabels(note.labels || []);
    setIsEditorOpen(true);
  };

  /// <summary>
  /// Dismisses and resets the inline editor.
  /// </summary>
  const handleCancelEditor = () => {
    setIsEditorOpen(false);
    setEditingNoteId(null);
    setTitle('');
    setContent('');
    setLabels([]);
  };

  const handleModalClose = () => {
    handleCancelEditor();
    onClose();
  };

  /// <summary>
  /// Saves the active note item and closes the inline editor.
  /// </summary>
  const handleSave = () => {
    if (!content.trim()) return;

    saveNoteItem({
      id: editingNoteId || undefined,
      taskId: cleanTaskId,
      taskSubject: taskSubject || null,
      title: title.trim() || undefined,
      content,
      labels,
    });

    const plainText = htmlToPlainText(content);
    handleCancelEditor();
    onSaved?.(plainText);
  };

  /// <summary>
  /// Deletes a specific note after user confirmation.
  /// </summary>
  const handleDeleteNote = async (noteId: string) => {
    const isConfirmed = await confirm({
      message: t('deleteSingleNoteConfirm'),
      confirmText: t('deleteBtn'),
      cancelText: t('cancelBtn'),
      variant: 'danger',
    });

    if (isConfirmed) {
      deleteNoteItem(noteId);
      if (editingNoteId === noteId) {
        handleCancelEditor();
      }
    }
  };

  if (!cleanTaskId) return null;

  return (
    <Modal
      opened={isOpen}
      onClose={handleModalClose}
      title={
        <Text fw={600} size="md">
          #{cleanTaskId} {t('taskNotesModalSuffix')} ({notes.length})
        </Text>
      }
      size="calc(100vw - 32px)"
      centered
      styles={{
        content: { maxWidth: '100%' },
        body: { maxHeight: '88vh', overflowY: 'auto', padding: '20px 24px' },
      }}
    >
      <Stack gap="md">
        {/* Task Header & Redmine Link */}
        <Group justify="space-between" align="center" wrap="nowrap">
          <Text size="sm" fw={500} lineClamp={2} style={{ flex: 1 }}>
            {taskSubject || `#${cleanTaskId}`}
          </Text>
          {redmineUrl && (
            <Anchor
              href={`${redmineUrl.replace(/\/+$/, '')}/issues/${cleanTaskId}`}
              target="_blank"
              rel="noopener noreferrer"
              size="xs"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
            >
              {t('openInRedmineLink')} <IconExternalLink size={12} />
            </Anchor>
          )}
        </Group>

        {/* Add Note Button */}
        {!isEditorOpen && (
          <Button
            leftSection={<IconPlus size={16} />}
            variant="light"
            color="blue"
            size="sm"
            onClick={handleAddNew}
          >
            {t('addNewNoteBtn')}
          </Button>
        )}

        {/* Note Editor */}
        {isEditorOpen && (
          <Paper withBorder p="md" radius="md" bg="var(--mantine-color-default)">
            <Stack gap="sm">
              <Group justify="space-between" align="center">
                <Text fw={600} size="sm">
                  {editingNoteId ? t('editNoteModalTitle') : t('newTaskNoteHeading')}
                </Text>
                <ActionIcon variant="subtle" color="gray" size="sm" onClick={handleCancelEditor}>
                  <IconX size={16} />
                </ActionIcon>
              </Group>

              <TextInput
                label={t('noteTitleOptionalLabel')}
                placeholder={t('noteTitlePlaceholderExample')}
                value={title}
                onChange={(e) => setTitle(e.currentTarget.value)}
                size="sm"
              />

              <TagsInput
                label={t('labelsFieldLabel')}
                placeholder={t('labelsPlaceholder')}
                data={allLabels}
                value={labels}
                onChange={setLabels}
                clearable
                size="sm"
              />

              <RichTextNoteEditor
                label={t('noteContentLabel')}
                value={content}
                onChange={setContent}
                minHeight={150}
              />

              <Group justify="flex-end" gap="xs" mt="xs">
                <Button variant="default" size="sm" onClick={handleCancelEditor}>
                  {t('cancelBtn')}
                </Button>
                <Button
                  variant="filled"
                  color="blue"
                  size="sm"
                  leftSection={<IconDeviceFloppy size={16} />}
                  onClick={handleSave}
                  disabled={!content.trim()}
                >
                  {t('saveNoteBtn')}
                </Button>
              </Group>
            </Stack>
          </Paper>
        )}

        <Divider label={t('existingNotesDivider')} labelPosition="left" />

        {/* List of existing notes */}
        {notes.length === 0 ? (
          <Paper p="xl" withBorder radius="md" bg="var(--mantine-color-default)">
            <Text c="dimmed" size="sm" ta="center">
              {t('noTaskNotesYet')}
            </Text>
          </Paper>
        ) : (
          <Stack gap="sm">
            {notes.map((note) => (
              <Paper key={note.id} withBorder p="md" radius="md" bg="var(--mantine-color-default)">
                <Stack gap="xs">
                  <Group justify="space-between" align="flex-start" wrap="nowrap">
                    <Box style={{ flex: 1, minWidth: 0 }}>
                      {note.title && (
                        <Text fw={600} size="sm" mb={4}>
                          {note.title}
                        </Text>
                      )}
                      <Group gap={6} wrap="wrap">
                        {note.labels?.map((label) => (
                          <Badge
                            key={label}
                            size="xs"
                            variant="light"
                            color="blue"
                            leftSection={<IconTag size={10} />}
                          >
                            {label}
                          </Badge>
                        ))}
                        <Text size="xs" c="dimmed">
                          {formatDisplayDateTime(note.updatedAt, language)}
                        </Text>
                      </Group>
                    </Box>

                    <Group gap={4} wrap="nowrap">
                      <ActionIcon
                        variant="subtle"
                        color="blue"
                        size="sm"
                        onClick={() => handleEditNote(note)}
                        title={t('editNoteTooltip')}
                      >
                        <IconEdit size={16} />
                      </ActionIcon>
                      <ActionIcon
                        variant="subtle"
                        color="red"
                        size="sm"
                        onClick={() => handleDeleteNote(note.id)}
                        title={t('deleteNoteTooltip')}
                      >
                        <IconTrash size={16} />
                      </ActionIcon>
                    </Group>
                  </Group>

                  <RichTextNoteViewer content={note.content} maxHeight={300} />
                </Stack>
              </Paper>
            ))}
          </Stack>
        )}

        <Group justify="flex-end" mt="md">
          <Button variant="default" size="sm" onClick={onClose}>
            {t('closeBtn')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
};
