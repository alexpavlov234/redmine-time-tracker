import React from 'react';
import { Group, Text } from '@mantine/core';
import { IconClock } from '@tabler/icons-react';
import { useLanguage } from '../../contexts/LanguageContext';
import { formatHoursEquivalent, formatSecondsAsHoursEquivalent } from '../../utils/formatters';

export interface HoursEquivalentHintProps {
  /** Decimal hours value (or numeric/HH:MM string) from a time input field. */
  hours?: number | string | null;
  /** Optional elapsed seconds value when converting a recorded duration to decimal + h/m. */
  seconds?: number | null;
  /** Font size for the hint text. */
  size?: 'xs' | 'sm';
  /** Top margin spacing. */
  mt?: number | string;
}

/// <summary>
/// Displays a clean, live human-readable hours & minutes equivalent directly below a time input field.
/// Returns null when the input is empty, zero, negative, or invalid.
/// </summary>
export const HoursEquivalentHint: React.FC<HoursEquivalentHintProps> = ({
  hours,
  seconds,
  size = 'xs',
  mt = 4,
}) => {
  const { language } = useLanguage();

  const equivalent =
    seconds !== undefined && seconds !== null
      ? formatSecondsAsHoursEquivalent(seconds, language)
      : formatHoursEquivalent(hours, language);

  if (!equivalent) return null;

  return (
    <Group gap={4} wrap="nowrap" mt={mt} align="center" aria-live="polite">
      <IconClock
        size={12}
        stroke={2}
        style={{ color: 'var(--mantine-color-blue-6)', flexShrink: 0 }}
      />
      <Text
        size={size}
        fw={500}
        c="blue"
        style={{
          fontVariantNumeric: 'tabular-nums',
          lineHeight: 1.25,
          whiteSpace: 'nowrap',
        }}
      >
        {equivalent}
      </Text>
    </Group>
  );
};
