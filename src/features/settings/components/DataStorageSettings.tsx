import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Card,
  Stack,
  Group,
  Title,
  Text,
  Badge,
  Button,
  Alert,
  SegmentedControl,
  SimpleGrid,
  Paper,
  Code,
  Collapse,
  CopyButton,
  FileButton,
  Table,
  Divider,
  Tooltip,
  ActionIcon,
} from '@mantine/core';
import {
  IconDatabase,
  IconRefresh,
  IconCloudUpload,
  IconDownload,
  IconUpload,
  IconCheck,
  IconCopy,
  IconAlertTriangle,
  IconChevronDown,
  IconChevronUp,
  IconTerminal2,
  IconReload,
  IconFolder,
} from '@tabler/icons-react';
import { useLanguage } from '../../../contexts/LanguageContext';
import {
  getAppStorageStatus,
  subscribeAppStorage,
  initAppStorage,
  flushAppStorage,
  scanBrowserLocalStorage,
  migrateBrowserDataToServer,
  exportServerAppData,
  importAppDataToServer,
  KNOWN_APP_STORAGE_KEYS,
  type AppStorageStatus,
  type BrowserMigrationPreview,
  type MigrationResult,
} from '../../../services/appStorage';

type ImportMode = 'merge' | 'overwrite';

const COPY = {
  bg: {
    title: 'Съхранение на данни (Сървърен файл)',
    subtitle: 'Всички бележки, записи за отчитане, задачи, шаблони и фрази се записват директно в локалния сървърен файл app-data.json.',
    statusConnected: 'Свързан със сървъра',
    statusOffline: 'Офлайн (само браузър)',
    filePathLabel: 'Файл на диска',
    notCreatedYet: 'Все още не е създаден (ще се създаде при първия запис)',
    lastSavedLabel: 'Последен запис',
    neverSaved: 'Няма запис',
    pendingChanges: 'чакащи промени',
    refreshBtn: 'Обнови статус',
    offlineWarning:
      'Локалният proxy сървър не отговаря. Промените временно се пазят в браузъра. Стартирайте приложението с „npm run dev:full“ или „npm run proxy“, за да активирате сървърния файл.',
    autoMigratedNotice: 'При стартиране автоматично бяха прехвърлени съществуващи данни от браузъра към сървърния файл',
    statNotes: 'Бележки',
    statStaged: 'Чакащи записи',
    statTodos: 'Задачи (таймер)',
    statPresets: 'Шаблони',
    statPhrases: 'Фрази за дейности',
    statPersonalTasks: 'Лични задачи',
    extractSectionTitle: 'Извличане на данни от браузъра към сървъра',
    extractSectionDesc:
      'Сканирайте localStorage на текущия браузър и прехвърлете наличните данни в сървърния файл app-data.json.',
    rescanBtn: 'Сканирай отново',
    foundKeysPrefix: 'Намерени ключове в браузъра',
    missingOnServer: 'липсват на сървъра',
    noBrowserData: 'Няма намерени данни на приложението в localStorage на текущия браузър.',
    toggleKeysPreview: 'Покажи намерените ключове',
    hideKeysPreview: 'Скрий ключовете',
    colKey: 'Ключ',
    colItems: 'Записи',
    colSize: 'Размер',
    colServerStatus: 'На сървъра',
    statusYes: 'Да',
    statusNew: 'Нов',
    modeLabel: 'Режим на импорт',
    modeMerge: 'Сливане (препоръчително)',
    modeOverwrite: 'Презаписване',
    modeMergeHint: 'Запазва съществуващите записи на сървъра и добавя само новите от браузъра/файла.',
    modeOverwriteHint: 'Заменя стойностите на сървъра с импортираните ключове.',
    extractBtn: 'Извлечи данните от браузъра към сървъра',
    backupSectionTitle: 'Архивиране и възстановяване (JSON)',
    exportBtn: 'Експортирай JSON резервно копие',
    importBtn: 'Импортирай JSON файл',
    reloadBtn: 'Презареди приложението',
    reloadHint: 'Презаредете приложението, за да се обновят всички екрани с току-що импортираните данни.',
    resultSuccessPrefix: 'Успешно импортирани ключове',
    resultNoNewChanges: 'Данните са синхронизирани — няма нови елементи за добавяне.',
    resultErrorPrefix: 'Грешка при импорт',
    invalidJsonError: 'Невалиден JSON файл. Очаква се обект с формат { "data": { ... } } или плосък речник от текстови стойности.',
    exportSuccessMsg: 'Резервното копие беше изтеглено успешно.',
    exportErrorMsg: 'Неуспешен експорт на данните.',
    snippetToggleShow: 'Извличане от друг браузър или порт (DevTools Console)',
    snippetToggleHide: 'Скрий инструкциите за DevTools Console',
    snippetDesc:
      'Ако старите ви данни са в друг браузър или на друг порт/адрес, отворете стария адрес, натиснете F12 → Console, поставете кода по-долу и натиснете Enter. Ще се изтегли JSON файл, който можете да импортирате чрез бутона „Импортирай JSON файл“ по-горе.',
    copySnippetBtn: 'Копирай кода',
    copiedSnippetBtn: 'Копирано!',
    summaryAdded: 'добавени',
    summaryTotal: 'общо',
  },
  en: {
    title: 'Data Storage (Server File)',
    subtitle: 'All notes, staged entries, timer tasks, presets, and activity phrases are saved directly to the local server file app-data.json.',
    statusConnected: 'Connected to server',
    statusOffline: 'Offline (browser only)',
    filePathLabel: 'File on disk',
    notCreatedYet: 'Not created yet (will be created on first save)',
    lastSavedLabel: 'Last saved',
    neverSaved: 'Never saved',
    pendingChanges: 'pending changes',
    refreshBtn: 'Refresh status',
    offlineWarning:
      'Local proxy server is unreachable. Changes are temporarily cached in the browser. Start the app with "npm run dev:full" or "npm run proxy" to enable server file persistence.',
    autoMigratedNotice: 'Existing browser data was automatically migrated to the server file on startup',
    statNotes: 'Notes',
    statStaged: 'Staged entries',
    statTodos: 'Timer tasks',
    statPresets: 'Presets',
    statPhrases: 'Activity phrases',
    statPersonalTasks: 'Personal tasks',
    extractSectionTitle: 'Extract Browser Data to Server',
    extractSectionDesc:
      'Scan this browser\'s localStorage and transfer any saved app data into the server app-data.json file.',
    rescanBtn: 'Rescan',
    foundKeysPrefix: 'Keys found in browser',
    missingOnServer: 'missing on server',
    noBrowserData: 'No Redmine Time Tracker data found in this browser\'s localStorage.',
    toggleKeysPreview: 'Show detected keys',
    hideKeysPreview: 'Hide keys',
    colKey: 'Key',
    colItems: 'Items',
    colSize: 'Size',
    colServerStatus: 'On server',
    statusYes: 'Yes',
    statusNew: 'New',
    modeLabel: 'Import mode',
    modeMerge: 'Merge (safe)',
    modeOverwrite: 'Overwrite',
    modeMergeHint: 'Preserves existing server entries and adds new items from the browser/file.',
    modeOverwriteHint: 'Replaces server values with the imported keys.',
    extractBtn: 'Extract Browser Data to Server',
    backupSectionTitle: 'Backup & Restore (JSON)',
    exportBtn: 'Export JSON Backup',
    importBtn: 'Import JSON File',
    reloadBtn: 'Reload app',
    reloadHint: 'Reload the app so all screens immediately reflect the freshly imported data.',
    resultSuccessPrefix: 'Successfully imported keys',
    resultNoNewChanges: 'Data is already in sync — no new items needed to be added.',
    resultErrorPrefix: 'Import failed',
    invalidJsonError: 'Invalid JSON file. Expected { "data": { ... } } or a flat key-value object with string values.',
    exportSuccessMsg: 'Backup JSON downloaded successfully.',
    exportErrorMsg: 'Failed to export backup data.',
    snippetToggleShow: 'Extract from another browser or origin (DevTools Console)',
    snippetToggleHide: 'Hide DevTools Console snippet',
    snippetDesc:
      'If your old data lives in another browser or port/origin, open that page, press F12 → Console, paste the snippet below, and press Enter. It downloads a JSON file you can import above using "Import JSON File".',
    copySnippetBtn: 'Copy snippet',
    copiedSnippetBtn: 'Copied!',
    summaryAdded: 'added',
    summaryTotal: 'total',
  },
} as const;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatTimestamp(iso: string | null, lang: 'bg' | 'en', fallback: string): string {
  if (!iso) return fallback;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return fallback;
  return date.toLocaleString(lang === 'bg' ? 'bg-BG' : 'en-GB', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function buildDevToolsSnippet(): string {
  const keysJson = JSON.stringify(Array.from(KNOWN_APP_STORAGE_KEYS));
  return `(() => {
  const known = new Set(${keysJson});
  const prefixes = ['last_activity_', 'pm_rate_'];
  const data = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (!k) continue;
    if (known.has(k) || prefixes.some((p) => k.startsWith(p))) {
      const v = localStorage.getItem(k);
      if (typeof v === 'string') data[k] = v;
    }
  }
  const payload = { version: 1, updatedAt: new Date().toISOString(), data };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'redmine-time-tracker-browser-export.json';
  a.click();
  URL.revokeObjectURL(a.href);
  console.log('Exported keys:', Object.keys(data));
})();`;
}

function extractImportRecord(parsed: unknown): Record<string, string> | null {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }

  const obj = parsed as Record<string, unknown>;
  const source =
    'data' in obj && obj.data && typeof obj.data === 'object' && !Array.isArray(obj.data)
      ? (obj.data as Record<string, unknown>)
      : obj;

  const result: Record<string, string> = {};
  const forbidden = new Set(['__proto__', 'constructor', 'prototype']);

  for (const key of Object.getOwnPropertyNames(source)) {
    if (forbidden.has(key) || !key) continue;
    const val = source[key];
    if (typeof val === 'string') {
      result[key] = val;
    } else if (val !== undefined && val !== null && !('data' in obj)) {
      // Flat JSON with non-string metadata/values is invalid unless wrapped
      return null;
    }
  }

  return Object.keys(result).length > 0 ? result : null;
}

/// <summary>
/// Settings card for inspecting server-side app-data.json storage status,
/// extracting/migrating browser localStorage data, and exporting/importing JSON backups.
/// </summary>
export const DataStorageSettings: React.FC = () => {
  const { language } = useLanguage();
  const c = COPY[language === 'en' ? 'en' : 'bg'];

  const [status, setStatus] = useState<AppStorageStatus>(() => getAppStorageStatus());
  const [preview, setPreview] = useState<BrowserMigrationPreview>(() => scanBrowserLocalStorage());
  const [mode, setMode] = useState<ImportMode>('merge');
  const [showKeysTable, setShowKeysTable] = useState(false);
  const [showSnippet, setShowSnippet] = useState(false);

  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isMigrating, setIsMigrating] = useState(false);
  const [isImportingFile, setIsImportingFile] = useState(false);
  const [isExporting, setIsExporting] = useState(false);

  const [migrationResult, setMigrationResult] = useState<MigrationResult | null>(null);
  const [feedbackBanner, setFeedbackBanner] = useState<{ color: 'green' | 'red' | 'blue'; text: string } | null>(null);

  const devToolsSnippet = useMemo(() => buildDevToolsSnippet(), []);

  useEffect(() => {
    const unsubscribe = subscribeAppStorage(() => {
      setStatus(getAppStorageStatus());
      setPreview(scanBrowserLocalStorage());
    });
    return unsubscribe;
  }, []);

  const handleRefreshStatus = useCallback(async () => {
    setIsRefreshing(true);
    setFeedbackBanner(null);
    try {
      await flushAppStorage();
      const next = await initAppStorage();
      setStatus(next);
      setPreview(scanBrowserLocalStorage());
    } finally {
      setIsRefreshing(false);
    }
  }, []);

  const handleRescan = useCallback(() => {
    setPreview(scanBrowserLocalStorage());
  }, []);

  const handleMigrateBrowser = useCallback(async () => {
    setIsMigrating(true);
    setFeedbackBanner(null);
    setMigrationResult(null);
    try {
      const result = await migrateBrowserDataToServer(mode);
      setMigrationResult(result);
      setStatus(getAppStorageStatus());
      setPreview(scanBrowserLocalStorage());
    } finally {
      setIsMigrating(false);
    }
  }, [mode]);

  const handleExportBackup = useCallback(async () => {
    setIsExporting(true);
    setFeedbackBanner(null);
    try {
      const dataFile = await exportServerAppData();
      const blob = new Blob([JSON.stringify(dataFile, null, 2)], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const dateStr = new Date().toISOString().slice(0, 10);
      const link = document.createElement('a');
      link.href = url;
      link.download = `redmine-time-tracker-backup-${dateStr}.json`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      setFeedbackBanner({ color: 'green', text: c.exportSuccessMsg });
    } catch (err) {
      const msg = err instanceof Error ? err.message : c.exportErrorMsg;
      setFeedbackBanner({ color: 'red', text: `${c.exportErrorMsg} (${msg})` });
    } finally {
      setIsExporting(false);
    }
  }, [c.exportErrorMsg, c.exportSuccessMsg]);

  const handleImportFile = useCallback(
    async (file: File | null) => {
      if (!file) return;
      setIsImportingFile(true);
      setFeedbackBanner(null);
      setMigrationResult(null);
      try {
        const text = await file.text();
        let parsed: unknown;
        try {
          parsed = JSON.parse(text);
        } catch {
          setFeedbackBanner({ color: 'red', text: c.invalidJsonError });
          return;
        }

        const record = extractImportRecord(parsed);
        if (!record) {
          setFeedbackBanner({ color: 'red', text: c.invalidJsonError });
          return;
        }

        const result = await importAppDataToServer(record, mode);
        setMigrationResult(result);
        setStatus(getAppStorageStatus());
        setPreview(scanBrowserLocalStorage());
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setFeedbackBanner({ color: 'red', text: `${c.resultErrorPrefix}: ${msg}` });
      } finally {
        setIsImportingFile(false);
      }
    },
    [c.invalidJsonError, c.resultErrorPrefix, mode]
  );

  const handleReloadApp = useCallback(() => {
    window.location.reload();
  }, []);

  const summaryEntries = useMemo(() => {
    if (!migrationResult?.summary) return [];
    return Object.entries(migrationResult.summary);
  }, [migrationResult]);

  return (
    <Card shadow="sm" padding="lg" radius="md" withBorder>
      <Stack gap="md">
        {/* Header & Connection Status */}
        <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
          <Stack gap={4}>
            <Group gap="xs">
              <IconDatabase size={20} />
              <Title order={4}>{c.title}</Title>
              <Badge color={status.connected ? 'green' : 'red'} variant="light">
                {status.connected ? c.statusConnected : c.statusOffline}
              </Badge>
              {status.pendingChanges > 0 && (
                <Badge color="yellow" variant="light">
                  {status.pendingChanges} {c.pendingChanges}
                </Badge>
              )}
            </Group>
            <Text size="xs" c="dimmed">
              {c.subtitle}
            </Text>
          </Stack>

          <Button
            variant="light"
            size="xs"
            leftSection={<IconRefresh size={14} />}
            loading={isRefreshing}
            onClick={handleRefreshStatus}
          >
            {c.refreshBtn}
          </Button>
        </Group>

        {!status.connected && (
          <Alert color="orange" icon={<IconAlertTriangle size={16} />} variant="light">
            <Text size="xs">{c.offlineWarning}</Text>
          </Alert>
        )}

        {status.autoMigratedKeys.length > 0 && (
          <Alert color="blue" icon={<IconCheck size={16} />} variant="light">
            <Text size="xs">
              {c.autoMigratedNotice}: <strong>{status.autoMigratedKeys.length}</strong>
            </Text>
          </Alert>
        )}

        {/* File Path & Last Saved */}
        <Paper withBorder p="sm" radius="sm">
          <Stack gap={6}>
            <Group justify="space-between" align="center" wrap="wrap" gap="xs">
              <Group gap={6}>
                <IconFolder size={15} />
                <Text size="xs" fw={600}>
                  {c.filePathLabel}:
                </Text>
              </Group>
              <Code fz="xs" style={{ wordBreak: 'break-all' }}>
                {status.filePath || c.notCreatedYet}
              </Code>
            </Group>
            <Group justify="space-between" align="center" wrap="wrap" gap="xs">
              <Text size="xs" fw={600}>
                {c.lastSavedLabel}:
              </Text>
              <Text size="xs" c="dimmed">
                {formatTimestamp(status.updatedAt, language === 'en' ? 'en' : 'bg', c.neverSaved)}
              </Text>
            </Group>
          </Stack>
        </Paper>

        {/* Item Counts Grid */}
        <SimpleGrid cols={{ base: 2, sm: 3, md: 6 }} spacing="xs">
          <Paper withBorder p="xs" radius="sm" ta="center">
            <Text size="lg" fw={700}>
              {status.counts.notes}
            </Text>
            <Text size="xs" c="dimmed">
              {c.statNotes}
            </Text>
          </Paper>
          <Paper withBorder p="xs" radius="sm" ta="center">
            <Text size="lg" fw={700}>
              {status.counts.stagedEntries}
            </Text>
            <Text size="xs" c="dimmed">
              {c.statStaged}
            </Text>
          </Paper>
          <Paper withBorder p="xs" radius="sm" ta="center">
            <Text size="lg" fw={700}>
              {status.counts.todos}
            </Text>
            <Text size="xs" c="dimmed">
              {c.statTodos}
            </Text>
          </Paper>
          <Paper withBorder p="xs" radius="sm" ta="center">
            <Text size="lg" fw={700}>
              {status.counts.presets}
            </Text>
            <Text size="xs" c="dimmed">
              {c.statPresets}
            </Text>
          </Paper>
          <Paper withBorder p="xs" radius="sm" ta="center">
            <Text size="lg" fw={700}>
              {status.counts.activityPhrases}
            </Text>
            <Text size="xs" c="dimmed">
              {c.statPhrases}
            </Text>
          </Paper>
          <Paper withBorder p="xs" radius="sm" ta="center">
            <Text size="lg" fw={700}>
              {status.counts.personalTasks}
            </Text>
            <Text size="xs" c="dimmed">
              {c.statPersonalTasks}
            </Text>
          </Paper>
        </SimpleGrid>

        <Divider />

        {/* Browser Extraction Section */}
        <Stack gap="xs">
          <Group justify="space-between" align="center" wrap="wrap" gap="xs">
            <Stack gap={2}>
              <Text size="sm" fw={600}>
                {c.extractSectionTitle}
              </Text>
              <Text size="xs" c="dimmed">
                {c.extractSectionDesc}
              </Text>
            </Stack>
            <Tooltip label={c.rescanBtn}>
              <ActionIcon variant="subtle" onClick={handleRescan} aria-label={c.rescanBtn}>
                <IconRefresh size={16} />
              </ActionIcon>
            </Tooltip>
          </Group>

          {preview.totalKeys === 0 ? (
            <Text size="xs" c="dimmed" fs="italic">
              {c.noBrowserData}
            </Text>
          ) : (
            <Stack gap="xs">
              <Group gap="xs" wrap="wrap">
                <Badge variant="outline" color="blue">
                  {c.foundKeysPrefix}: {preview.totalKeys} ({formatBytes(preview.totalBytes)})
                </Badge>
                {preview.missingOnServerCount > 0 && (
                  <Badge variant="light" color="orange">
                    {preview.missingOnServerCount} {c.missingOnServer}
                  </Badge>
                )}
                <Button
                  variant="subtle"
                  size="compact-xs"
                  rightSection={showKeysTable ? <IconChevronUp size={13} /> : <IconChevronDown size={13} />}
                  onClick={() => setShowKeysTable((v) => !v)}
                >
                  {showKeysTable ? c.hideKeysPreview : c.toggleKeysPreview}
                </Button>
              </Group>

              <Collapse expanded={showKeysTable}>
                <Paper withBorder p="xs" radius="sm" style={{ maxHeight: 220, overflowY: 'auto' }}>
                  <Table fz="xs" verticalSpacing={4} striped>
                    <Table.Thead>
                      <Table.Tr>
                        <Table.Th>{c.colKey}</Table.Th>
                        <Table.Th>{c.colItems}</Table.Th>
                        <Table.Th>{c.colSize}</Table.Th>
                        <Table.Th>{c.colServerStatus}</Table.Th>
                      </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                      {preview.keys.map((item) => (
                        <Table.Tr key={item.key}>
                          <Table.Td>
                            <Code fz="xs">{item.key}</Code>
                          </Table.Td>
                          <Table.Td>{item.itemCount !== null ? item.itemCount : '—'}</Table.Td>
                          <Table.Td>{formatBytes(item.sizeBytes)}</Table.Td>
                          <Table.Td>
                            <Badge size="xs" variant="light" color={item.existsOnServer ? 'green' : 'orange'}>
                              {item.existsOnServer ? c.statusYes : c.statusNew}
                            </Badge>
                          </Table.Td>
                        </Table.Tr>
                      ))}
                    </Table.Tbody>
                  </Table>
                </Paper>
              </Collapse>
            </Stack>
          )}

          {/* Merge / Overwrite Mode Selector */}
          <Group justify="space-between" align="center" wrap="wrap" gap="xs" mt={4}>
            <Stack gap={2}>
              <Text size="xs" fw={600}>
                {c.modeLabel}
              </Text>
              <Text size="xs" c="dimmed">
                {mode === 'merge' ? c.modeMergeHint : c.modeOverwriteHint}
              </Text>
            </Stack>
            <SegmentedControl
              size="xs"
              value={mode}
              onChange={(val) => setMode(val as ImportMode)}
              data={[
                { label: c.modeMerge, value: 'merge' },
                { label: c.modeOverwrite, value: 'overwrite' },
              ]}
            />
          </Group>

          <Group gap="sm" mt={4} wrap="wrap">
            <Button
              leftSection={<IconCloudUpload size={16} />}
              loading={isMigrating}
              disabled={!status.connected || preview.totalKeys === 0}
              onClick={handleMigrateBrowser}
            >
              {c.extractBtn}
            </Button>
          </Group>
        </Stack>

        <Divider />

        {/* Export / Import JSON Section */}
        <Stack gap="xs">
          <Text size="sm" fw={600}>
            {c.backupSectionTitle}
          </Text>
          <Group gap="sm" wrap="wrap">
            <Button
              variant="light"
              leftSection={<IconDownload size={16} />}
              loading={isExporting}
              onClick={handleExportBackup}
            >
              {c.exportBtn}
            </Button>
            <FileButton onChange={handleImportFile} accept=".json,application/json">
              {(props) => (
                <Button
                  {...props}
                  variant="default"
                  leftSection={<IconUpload size={16} />}
                  loading={isImportingFile}
                  disabled={!status.connected}
                >
                  {c.importBtn}
                </Button>
              )}
            </FileButton>
          </Group>
        </Stack>

        {/* Feedback / Migration Result */}
        {feedbackBanner && (
          <Alert color={feedbackBanner.color} variant="light">
            <Text size="xs">{feedbackBanner.text}</Text>
          </Alert>
        )}

        {migrationResult && (
          <Alert
            color={migrationResult.ok ? 'green' : 'red'}
            icon={migrationResult.ok ? <IconCheck size={16} /> : <IconAlertTriangle size={16} />}
            variant="light"
          >
            <Stack gap="xs">
              {migrationResult.ok ? (
                <>
                  <Text size="xs" fw={600}>
                    {migrationResult.importedKeys.length > 0
                      ? `${c.resultSuccessPrefix}: ${migrationResult.importedKeys.length}`
                      : c.resultNoNewChanges}
                  </Text>
                  {summaryEntries.length > 0 && (
                    <Group gap={6} wrap="wrap">
                      {summaryEntries.slice(0, 12).map(([key, info]) => (
                        <Badge key={key} size="xs" variant="outline" color={info.added > 0 ? 'green' : 'gray'}>
                          {key}: {info.after} {c.summaryTotal}
                          {info.added > 0 ? ` (+${info.added} ${c.summaryAdded})` : ''}
                        </Badge>
                      ))}
                    </Group>
                  )}
                  <Group justify="space-between" align="center" wrap="wrap" gap="xs" mt={2}>
                    <Text size="xs" c="dimmed">
                      {c.reloadHint}
                    </Text>
                    <Button
                      size="xs"
                      color="green"
                      leftSection={<IconReload size={14} />}
                      onClick={handleReloadApp}
                    >
                      {c.reloadBtn}
                    </Button>
                  </Group>
                </>
              ) : (
                <Text size="xs">
                  {c.resultErrorPrefix}: {migrationResult.error}
                </Text>
              )}
            </Stack>
          </Alert>
        )}

        <Divider />

        {/* Collapsible Cross-Browser / Origin DevTools Console Snippet */}
        <Stack gap="xs">
          <Button
            variant="subtle"
            size="xs"
            justify="space-between"
            leftSection={<IconTerminal2 size={15} />}
            rightSection={showSnippet ? <IconChevronUp size={14} /> : <IconChevronDown size={14} />}
            onClick={() => setShowSnippet((v) => !v)}
          >
            {showSnippet ? c.snippetToggleHide : c.snippetToggleShow}
          </Button>

          <Collapse expanded={showSnippet}>
            <Paper withBorder p="sm" radius="sm">
              <Stack gap="xs">
                <Text size="xs" c="dimmed">
                  {c.snippetDesc}
                </Text>
                <Code block fz="xs" style={{ maxHeight: 200, overflowY: 'auto' }}>
                  {devToolsSnippet}
                </Code>
                <Group justify="flex-end">
                  <CopyButton value={devToolsSnippet} timeout={2000}>
                    {({ copied, copy }) => (
                      <Button
                        size="xs"
                        variant="light"
                        color={copied ? 'green' : 'blue'}
                        leftSection={copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
                        onClick={copy}
                      >
                        {copied ? c.copiedSnippetBtn : c.copySnippetBtn}
                      </Button>
                    )}
                  </CopyButton>
                </Group>
              </Stack>
            </Paper>
          </Collapse>
        </Stack>
      </Stack>
    </Card>
  );
};
