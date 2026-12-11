import React, { useState, useEffect, useLayoutEffect, useCallback, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Group,
  Stack,
  Text,
  ActionIcon,
  Tooltip,
  Badge,
  Modal,
  TextInput,
  Button,
  Box,
  Portal,
} from '@mantine/core';
import {
  IconPlayerPlay,
  IconPlayerPause,
  IconPlayerStop,
  IconChevronRight,
  IconChevronLeft,
  IconChevronUp,
  IconChevronDown,
  IconGripVertical,
  IconClock,
} from '@tabler/icons-react';
import { useQueueTimer } from '../../../hooks/useQueueTimer';
import { useSettings } from '../../../contexts/SettingsContext';
import { useLanguage } from '../../../contexts/LanguageContext';
import { formatTime } from '../../../utils/formatters';
import { getStorageItem, setStorageItem } from '../../../services/appStorage';
import { RedmineIssueLink } from '../../../components/common/RedmineIssueLink';
import { SummaryModal } from '../../tracker/components/SummaryModal';

type TimerAnchor = 'tl' | 'tc' | 'tr' | 'bl' | 'bc' | 'br';

interface SnapTarget {
  key: TimerAnchor;
  left: number;
  top: number;
  x: number;
  y: number;
  dotX: number;
  dotY: number;
}

const ANCHOR_KEYS: TimerAnchor[] = ['tl', 'tc', 'tr', 'bl', 'bc', 'br'];
const COLLAPSED_STORAGE_KEY = 'floating_timer_collapsed';
const ANCHOR_STORAGE_KEY = 'floating_timer_anchor';
const DRAG_THRESHOLD = 5;
const EDGE_MARGIN = 16;
const DRAG_PADDING = 8;
const HEADER_CLEARANCE = 12;

function isValidAnchor(val: string | null): val is TimerAnchor {
  return val !== null && (ANCHOR_KEYS as string[]).includes(val);
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function getHeaderOffset(): number {
  const header = document.querySelector('header');
  if (header) {
    const rect = header.getBoundingClientRect();
    if (rect.height > 0 && rect.bottom > 0) {
      return Math.max(EDGE_MARGIN, Math.round(rect.bottom) + HEADER_CLEARANCE);
    }
  }
  return 72;
}

function getViewport(): { vw: number; vh: number } {
  return {
    vw: document.documentElement.clientWidth || window.innerWidth,
    vh: document.documentElement.clientHeight || window.innerHeight,
  };
}

function getEdgeMarginForAnchor(anchorKey: TimerAnchor, collapsed: boolean): number {
  if (collapsed && (anchorKey === 'tl' || anchorKey === 'bl' || anchorKey === 'tr' || anchorKey === 'br')) {
    return 0;
  }
  return EDGE_MARGIN;
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/// <summary>
/// Global floating timer widget docked across non-Tracker pages with 6-anchor drag snapping,
/// dynamic header avoidance, edge-aware collapse/expand docking, and live playback controls.
/// </summary>
export const FloatingSideTimer: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { isConfigured } = useSettings();
  const { t } = useLanguage();
  const timer = useQueueTimer();
  const { isRunning, totalElapsedTime, activeTodo } = timer;

  const [isCollapsed, setIsCollapsed] = useState<boolean>(() => {
    return getStorageItem(COLLAPSED_STORAGE_KEY) === 'true';
  });
  const [anchor, setAnchor] = useState<TimerAnchor>(() => {
    const saved = getStorageItem(ANCHOR_STORAGE_KEY);
    return isValidAnchor(saved) ? saved : 'br';
  });
  const [isDraggingUi, setIsDraggingUi] = useState<boolean>(false);
  const [isSummaryOpen, setIsSummaryOpen] = useState<boolean>(false);
  const [showFirstActivityModal, setShowFirstActivityModal] = useState<boolean>(false);
  const [firstActivityText, setFirstActivityText] = useState<string>('');
  const [pendingTodoId, setPendingTodoId] = useState<number | null>(null);

  const [containerEl, setContainerEl] = useState<HTMLDivElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const anchorRef = useRef<TimerAnchor>(anchor);
  const isCollapsedRef = useRef<boolean>(isCollapsed);
  const isDraggingRef = useRef<boolean>(false);
  const isSnappingRef = useRef<boolean>(false);
  const snapTimerRef = useRef<number | null>(null);
  const dragClickResetTimerRef = useRef<number | null>(null);

  const isOnTrackerPage = location.pathname === '/';

  // Close floating summary modal automatically if user returns to Tracker page
  useEffect(() => {
    if (!isOnTrackerPage || !isSummaryOpen) return;
    let cancelled = false;
    Promise.resolve().then(() => {
      if (!cancelled) {
        setIsSummaryOpen(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isOnTrackerPage, isSummaryOpen]);

  const getSnapPositions = useCallback((el: HTMLElement, collapsed: boolean): { targets: SnapTarget[] } => {
    // Use unscaled offsetWidth/offsetHeight so .is-dragging scale(1.03) never distorts geometry
    const width = el.offsetWidth;
    const height = el.offsetHeight;
    const { vw, vh } = getViewport();
    const topOffset = getHeaderOffset();
    const sideOffset = collapsed ? 0 : EDGE_MARGIN;

    const maxLeft = Math.max(0, vw - width);
    const leftSnap = clamp(sideOffset, 0, maxLeft);
    const centerSnapX = clamp((vw - width) / 2, 0, maxLeft);
    const rightSnap = clamp(vw - width - sideOffset, 0, maxLeft);

    const topSnap = topOffset;
    const bottomSnap = Math.max(topOffset, vh - height - EDGE_MARGIN);

    const dotMinX = 28;
    const dotMaxX = Math.max(dotMinX, vw - 28);
    const dotMinY = topOffset + 22;
    const dotMaxY = Math.max(dotMinY, vh - 28);

    const makeTarget = (key: TimerAnchor, left: number, top: number): SnapTarget => {
      const x = left + width / 2;
      const y = top + height / 2;
      return {
        key,
        left,
        top,
        x,
        y,
        dotX: clamp(x, dotMinX, dotMaxX),
        dotY: clamp(y, dotMinY, dotMaxY),
      };
    };

    return {
      targets: [
        makeTarget('tl', leftSnap, topSnap),
        makeTarget('tc', centerSnapX, topSnap),
        makeTarget('tr', rightSnap, topSnap),
        makeTarget('bl', leftSnap, bottomSnap),
        makeTarget('bc', centerSnapX, bottomSnap),
        makeTarget('br', rightSnap, bottomSnap),
      ],
    };
  }, []);

  const applyEdgeAnchor = useCallback((el: HTMLElement, anchorKey: TimerAnchor, collapsed: boolean) => {
    const topOffset = getHeaderOffset();
    const { vh } = getViewport();
    const sideOffset = getEdgeMarginForAnchor(anchorKey, collapsed);
    const elHeight = el.offsetHeight;
    const isBottom = anchorKey === 'bl' || anchorKey === 'bc' || anchorKey === 'br';
    // Guard against short viewports so bottom-docked cards never overlap the header
    const bottomOverlapsHeader = isBottom && elHeight > 0 && vh - EDGE_MARGIN - elHeight < topOffset;

    el.style.transition = 'none';

    switch (anchorKey) {
      case 'tl':
        el.style.left = `${sideOffset}px`;
        el.style.top = `${topOffset}px`;
        el.style.right = 'auto';
        el.style.bottom = 'auto';
        el.style.transform = 'none';
        break;
      case 'tc':
        el.style.left = '50%';
        el.style.top = `${topOffset}px`;
        el.style.right = 'auto';
        el.style.bottom = 'auto';
        el.style.transform = 'translateX(-50%)';
        break;
      case 'tr':
        el.style.left = 'auto';
        el.style.top = `${topOffset}px`;
        el.style.right = `${sideOffset}px`;
        el.style.bottom = 'auto';
        el.style.transform = 'none';
        break;
      case 'bl':
        el.style.left = `${sideOffset}px`;
        el.style.top = bottomOverlapsHeader ? `${topOffset}px` : 'auto';
        el.style.right = 'auto';
        el.style.bottom = bottomOverlapsHeader ? 'auto' : `${EDGE_MARGIN}px`;
        el.style.transform = 'none';
        break;
      case 'bc':
        el.style.left = '50%';
        el.style.top = bottomOverlapsHeader ? `${topOffset}px` : 'auto';
        el.style.right = 'auto';
        el.style.bottom = bottomOverlapsHeader ? 'auto' : `${EDGE_MARGIN}px`;
        el.style.transform = 'translateX(-50%)';
        break;
      case 'br':
      default:
        el.style.left = 'auto';
        el.style.top = bottomOverlapsHeader ? `${topOffset}px` : 'auto';
        el.style.right = `${sideOffset}px`;
        el.style.bottom = bottomOverlapsHeader ? 'auto' : `${EDGE_MARGIN}px`;
        el.style.transform = 'none';
        break;
    }
  }, []);

  const toggleCollapsed = useCallback(() => {
    if (snapTimerRef.current !== null) {
      window.clearTimeout(snapTimerRef.current);
      snapTimerRef.current = null;
    }
    isSnappingRef.current = false;

    setIsCollapsed((prev) => {
      const next = !prev;
      setStorageItem(COLLAPSED_STORAGE_KEY, String(next));
      return next;
    });
  }, []);

  const handlePlay = useCallback(async () => {
    if (activeTodo) {
      const result = await timer.startTimerForTodo(activeTodo.id);
      if (result === 'needs_prompt') {
        setPendingTodoId(activeTodo.id);
        setFirstActivityText(activeTodo.note || '');
        setShowFirstActivityModal(true);
      }
    } else {
      timer.startWithoutTask();
    }
  }, [activeTodo, timer]);

  const handleStop = useCallback(() => {
    timer.stopTimer();
    if (totalElapsedTime > 0 || activeTodo) {
      setIsSummaryOpen(true);
    }
  }, [timer, totalElapsedTime, activeTodo]);

  const handleFirstActivitySubmit = () => {
    if (!firstActivityText.trim() || pendingTodoId === null) return;
    timer.startAfterPrompt(pendingTodoId, firstActivityText.trim());
    setShowFirstActivityModal(false);
    setFirstActivityText('');
    setPendingTodoId(null);
  };

  const handleFirstActivityCancel = () => {
    setShowFirstActivityModal(false);
    setFirstActivityText('');
    setPendingTodoId(null);
  };

  const hasActiveTimer = Boolean(activeTodo) || isRunning || totalElapsedTime > 0;

  // Callback ref ensures positioning runs synchronously the instant Mantine's Portal mounts the node
  // (before browser paint) and notifies the drag/observer effect when the DOM node appears/unmounts.
  const handleContainerRef = useCallback(
    (node: HTMLDivElement | null) => {
      if (node && !isDraggingRef.current && !isSnappingRef.current) {
        applyEdgeAnchor(node, anchorRef.current, isCollapsedRef.current);
      }
      setContainerEl(node);
    },
    [applyEdgeAnchor]
  );

  // Apply anchor positioning synchronously before paint to eliminate initial/toggle/route flicker
  useLayoutEffect(() => {
    anchorRef.current = anchor;
    isCollapsedRef.current = isCollapsed;

    if (!isConfigured || isOnTrackerPage || !hasActiveTimer || !containerEl) return;
    if (isDraggingRef.current || isSnappingRef.current) return;
    applyEdgeAnchor(containerEl, anchor, isCollapsed);
  }, [containerEl, isCollapsed, anchor, hasActiveTimer, isOnTrackerPage, isConfigured, applyEdgeAnchor]);

  // Attach pointer drag lifecycle with unscaled 6-anchor snapping & dynamic header/viewport observers
  useEffect(() => {
    if (!isConfigured || isOnTrackerPage || !hasActiveTimer || !containerEl) return;
    const el = containerEl;

    let isPointerDown = false;
    let activePointerId: number | null = null;
    let isDragging = false;
    let wasDragged = false;
    let startX = 0;
    let startY = 0;
    let initialLeft = 0;
    let initialTop = 0;
    let currentLeft = 0;
    let currentTop = 0;

    function getClosestAnchor(targetEl: HTMLElement, left: number, top: number, collapsed: boolean): SnapTarget {
      const width = targetEl.offsetWidth;
      const height = targetEl.offsetHeight;
      const centerX = left + width / 2;
      const centerY = top + height / 2;
      const { targets } = getSnapPositions(targetEl, collapsed);

      let closest = targets[0];
      let minDistance = Infinity;

      for (const target of targets) {
        const dx = centerX - target.x;
        const dy = centerY - target.y;
        const dist = dx * dx + dy * dy;
        if (dist < minDistance) {
          minDistance = dist;
          closest = target;
        }
      }

      return closest;
    }

    function updateAnchorHighlights(activeAnchorKey: TimerAnchor) {
      const overlay = overlayRef.current;
      if (!overlay) return;
      const dots = overlay.querySelectorAll('.floating-timer-anchor-dot');
      dots.forEach((dot) => {
        dot.classList.toggle('active', dot.getAttribute('data-anchor') === activeAnchorKey);
      });
    }

    function updateOverlayPositions(targetEl: HTMLElement, collapsed: boolean) {
      const overlay = overlayRef.current;
      if (!overlay) return;
      const { targets } = getSnapPositions(targetEl, collapsed);
      targets.forEach((target) => {
        const dot = overlay.querySelector(`[data-anchor="${target.key}"]`) as HTMLElement | null;
        if (dot) {
          dot.style.left = `${target.dotX}px`;
          dot.style.top = `${target.dotY}px`;
        }
      });
    }

    function cancelPendingSnap() {
      if (snapTimerRef.current !== null) {
        window.clearTimeout(snapTimerRef.current);
        snapTimerRef.current = null;
      }
      isSnappingRef.current = false;
    }

    function snapToAnchor(targetEl: HTMLElement, anchorKey: TimerAnchor, collapsed: boolean, animate = true) {
      const { targets } = getSnapPositions(targetEl, collapsed);
      const target = targets.find((tItem) => tItem.key === anchorKey) || targets[targets.length - 1];

      anchorRef.current = target.key;
      setAnchor(target.key);
      setStorageItem(ANCHOR_STORAGE_KEY, target.key);

      cancelPendingSnap();

      const distance = Math.hypot(currentLeft - target.left, currentTop - target.top);
      if (animate && distance >= 1 && !prefersReducedMotion()) {
        isSnappingRef.current = true;
        targetEl.style.transition =
          'left 0.26s cubic-bezier(0.25, 1, 0.5, 1), top 0.26s cubic-bezier(0.25, 1, 0.5, 1)';
        targetEl.style.left = `${target.left}px`;
        targetEl.style.top = `${target.top}px`;
        targetEl.style.bottom = 'auto';
        targetEl.style.right = 'auto';
        targetEl.style.transform = 'none';

        const finalizeSnap = () => {
          targetEl.removeEventListener('transitionend', onTransitionEnd);
          cancelPendingSnap();
          if (!isDraggingRef.current) {
            applyEdgeAnchor(targetEl, anchorRef.current, isCollapsedRef.current);
          }
        };

        const onTransitionEnd = (ev: TransitionEvent) => {
          if (ev.target === targetEl && (ev.propertyName === 'left' || ev.propertyName === 'top')) {
            finalizeSnap();
          }
        };

        targetEl.addEventListener('transitionend', onTransitionEnd);
        snapTimerRef.current = window.setTimeout(finalizeSnap, 310);
      } else {
        applyEdgeAnchor(targetEl, target.key, collapsed);
      }
    }

    function onPointerDown(e: PointerEvent) {
      if (e.button !== 0 && e.pointerType === 'mouse') return;

      if (!isCollapsedRef.current) {
        const target = e.target as HTMLElement | null;
        if (target?.closest('button, a, input, textarea, [role="button"]')) {
          return;
        }
      }

      // Do NOT rewrite position styles on pointerdown; wait until drag exceeds DRAG_THRESHOLD
      isPointerDown = true;
      activePointerId = e.pointerId;
      isDragging = false;
      startX = e.clientX;
      startY = e.clientY;

      window.addEventListener('pointermove', onPointerMove, { passive: false });
      window.addEventListener('pointerup', onPointerUp, { passive: false });
      window.addEventListener('pointercancel', onPointerCancel, { passive: false });
    }

    function onPointerMove(e: PointerEvent) {
      if (!isPointerDown || e.pointerId !== activePointerId) return;

      const deltaX = e.clientX - startX;
      const deltaY = e.clientY - startY;

      if (!isDragging && Math.hypot(deltaX, deltaY) > DRAG_THRESHOLD) {
        cancelPendingSnap();

        // Capture exact unscaled viewport coordinates BEFORE applying .is-dragging scale
        const rect = el!.getBoundingClientRect();
        initialLeft = rect.left;
        initialTop = rect.top;
        currentLeft = rect.left;
        currentTop = rect.top;

        el!.style.transition = 'none';
        el!.style.transform = 'none';
        el!.style.left = `${initialLeft}px`;
        el!.style.top = `${initialTop}px`;
        el!.style.bottom = 'auto';
        el!.style.right = 'auto';

        isDragging = true;
        isDraggingRef.current = true;
        wasDragged = true;
        setIsDraggingUi(true);
        el!.classList.add('is-dragging');
        document.body.style.userSelect = 'none';

        const overlay = overlayRef.current;
        if (overlay) {
          updateOverlayPositions(el!, isCollapsedRef.current);
          overlay.classList.add('visible');
        }
      }

      if (isDragging) {
        if (e.cancelable) {
          e.preventDefault();
        }

        const width = el!.offsetWidth;
        const height = el!.offsetHeight;
        const topOffset = getHeaderOffset();
        const { vw, vh } = getViewport();

        const maxLeft = Math.max(DRAG_PADDING, vw - width - DRAG_PADDING);
        const maxTop = Math.max(topOffset, vh - height - DRAG_PADDING);

        const newLeft = clamp(initialLeft + deltaX, DRAG_PADDING, maxLeft);
        const newTop = clamp(initialTop + deltaY, topOffset, maxTop);

        currentLeft = newLeft;
        currentTop = newTop;

        el!.style.left = `${newLeft}px`;
        el!.style.top = `${newTop}px`;

        const closest = getClosestAnchor(el!, newLeft, newTop, isCollapsedRef.current);
        updateAnchorHighlights(closest.key);
      }
    }

    function finishPointer(e: PointerEvent) {
      if (!isPointerDown || e.pointerId !== activePointerId) return;

      isPointerDown = false;
      activePointerId = null;
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);

      document.body.style.userSelect = '';

      const overlay = overlayRef.current;
      if (overlay) {
        overlay.classList.remove('visible');
      }

      if (isDragging) {
        isDragging = false;
        isDraggingRef.current = false;
        setIsDraggingUi(false);
        el!.classList.remove('is-dragging');

        const closest = getClosestAnchor(el!, currentLeft, currentTop, isCollapsedRef.current);
        snapToAnchor(el!, closest.key, isCollapsedRef.current, true);

        if (dragClickResetTimerRef.current !== null) {
          window.clearTimeout(dragClickResetTimerRef.current);
        }
        dragClickResetTimerRef.current = window.setTimeout(() => {
          wasDragged = false;
          dragClickResetTimerRef.current = null;
        }, 120);
      }
      // If not dragging, leave anchor styles untouched so clicks never jitter
    }

    function onPointerUp(e: PointerEvent) {
      finishPointer(e);
    }

    function onPointerCancel(e: PointerEvent) {
      finishPointer(e);
    }

    function onClickCapture(e: MouseEvent) {
      if (wasDragged || isDragging) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        wasDragged = false;
      }
    }

    function onViewportOrHeaderChange() {
      if (!el) return;
      if (isDraggingRef.current) {
        updateOverlayPositions(el, isCollapsedRef.current);
      } else if (!isSnappingRef.current) {
        applyEdgeAnchor(el, anchorRef.current, isCollapsedRef.current);
      }
    }

    let lastElHeight = el.offsetHeight;
    let headerObserver: ResizeObserver | null = null;
    let selfObserver: ResizeObserver | null = null;

    if (typeof ResizeObserver !== 'undefined') {
      const header = document.querySelector('header');
      if (header) {
        headerObserver = new ResizeObserver(() => {
          onViewportOrHeaderChange();
        });
        headerObserver.observe(header);
      }

      selfObserver = new ResizeObserver(() => {
        if (!el) return;
        const nextHeight = el.offsetHeight;
        if (nextHeight !== lastElHeight) {
          lastElHeight = nextHeight;
          onViewportOrHeaderChange();
        }
      });
      selfObserver.observe(el);
    }

    el.addEventListener('pointerdown', onPointerDown);
    el.addEventListener('click', onClickCapture, true);
    window.addEventListener('resize', onViewportOrHeaderChange);

    return () => {
      el.removeEventListener('pointerdown', onPointerDown);
      el.removeEventListener('click', onClickCapture, true);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      window.removeEventListener('resize', onViewportOrHeaderChange);
      headerObserver?.disconnect();
      selfObserver?.disconnect();
      document.body.style.userSelect = '';
      isDraggingRef.current = false;
      isSnappingRef.current = false;
      setIsDraggingUi(false);
      if (snapTimerRef.current !== null) {
        window.clearTimeout(snapTimerRef.current);
        snapTimerRef.current = null;
      }
      if (dragClickResetTimerRef.current !== null) {
        window.clearTimeout(dragClickResetTimerRef.current);
        dragClickResetTimerRef.current = null;
      }
    };
  }, [containerEl, isConfigured, isOnTrackerPage, hasActiveTimer, applyEdgeAnchor, getSnapPositions]);

  if (!isConfigured || isOnTrackerPage || (!hasActiveTimer && !isSummaryOpen)) {
    return null;
  }

  const timerState = isRunning ? 'running' : 'paused';
  const isLeft = anchor === 'tl' || anchor === 'bl';
  const isRight = anchor === 'tr' || anchor === 'br';
  const isTopCenter = anchor === 'tc';
  const isBottomCenter = anchor === 'bc';

  const collapsedTooltipPosition = isLeft
    ? 'right'
    : isTopCenter
    ? 'bottom'
    : isBottomCenter
    ? 'top'
    : 'left';

  const renderExpandChevron = () => {
    if (isLeft) return <IconChevronRight size={15} stroke={2} />;
    if (isTopCenter) return <IconChevronDown size={15} stroke={2} />;
    if (isBottomCenter) return <IconChevronUp size={15} stroke={2} />;
    return <IconChevronLeft size={15} stroke={2} />;
  };

  const renderCollapseChevron = () => {
    if (isLeft) return <IconChevronLeft size={17} stroke={1.8} />;
    if (isTopCenter) return <IconChevronUp size={17} stroke={1.8} />;
    if (isBottomCenter) return <IconChevronDown size={17} stroke={1.8} />;
    return <IconChevronRight size={17} stroke={1.8} />;
  };

  return (
    <>
      {hasActiveTimer && (
        <Portal>
          <div
            ref={overlayRef}
            className="floating-timer-anchors-overlay"
            data-state={timerState}
            aria-hidden="true"
          >
            {ANCHOR_KEYS.map((key) => (
              <div key={key} className="floating-timer-anchor-dot" data-anchor={key}>
                <span className="dot-inner" />
              </div>
            ))}
          </div>

          <Box
            ref={handleContainerRef}
            className="floating-side-timer"
            data-anchor={anchor}
            data-state={timerState}
            data-mode={isCollapsed ? 'collapsed' : 'expanded'}
          >
            {isCollapsed ? (
              <Tooltip
                label={t('showTimerFromSideTooltip')}
                position={collapsedTooltipPosition}
                disabled={isDraggingUi}
                openDelay={250}
              >
                <Box
                  className="floating-side-timer-surface floating-side-timer-pill"
                  role="button"
                  tabIndex={0}
                  aria-label={t('showTimerFromSideTooltip')}
                  onClick={toggleCollapsed}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      toggleCollapsed();
                    }
                  }}
                >
                  <Group gap={7} align="center" wrap="nowrap">
                    {isRight ? (
                      <>
                        <Box className="floating-side-timer-chevron" aria-hidden="true">
                          {renderExpandChevron()}
                        </Box>
                        <Box
                          className={`floating-timer-dot${isRunning ? ' floating-timer-dot-running' : ''}`}
                        />
                        <Text
                          size="xs"
                          fw={700}
                          c={isRunning ? 'blue' : 'orange'}
                          style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', lineHeight: 1 }}
                        >
                          {formatTime(totalElapsedTime)}
                        </Text>
                        <Box className="floating-side-timer-handle" aria-hidden="true">
                          <IconGripVertical size={14} />
                        </Box>
                      </>
                    ) : (
                      <>
                        <Box className="floating-side-timer-handle" aria-hidden="true">
                          <IconGripVertical size={14} />
                        </Box>
                        <Box
                          className={`floating-timer-dot${isRunning ? ' floating-timer-dot-running' : ''}`}
                        />
                        <Text
                          size="xs"
                          fw={700}
                          c={isRunning ? 'blue' : 'orange'}
                          style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', lineHeight: 1 }}
                        >
                          {formatTime(totalElapsedTime)}
                        </Text>
                        <Box className="floating-side-timer-chevron" aria-hidden="true">
                          {renderExpandChevron()}
                        </Box>
                      </>
                    )}
                  </Group>
                </Box>
              </Tooltip>
            ) : (
              <Box className="floating-side-timer-surface floating-side-timer-card">
                <Stack gap={10}>
                  {/* Top Row: Drag handle, Live Time & Tracker / Collapse actions */}
                  <Group justify="space-between" align="center" gap="xs" wrap="nowrap">
                    <Group gap={7} align="center" wrap="nowrap" style={{ minWidth: 0 }}>
                      <Tooltip label={t('dragTimerTooltip')} position="top" disabled={isDraggingUi} openDelay={300}>
                        <Box className="floating-side-timer-handle" aria-label={t('dragTimerTooltip')}>
                          <IconGripVertical size={16} />
                        </Box>
                      </Tooltip>
                      <Box
                        className={`floating-timer-dot${isRunning ? ' floating-timer-dot-running' : ''}`}
                      />
                      <Text
                        fz={21}
                        fw={700}
                        c={isRunning ? 'blue' : 'orange'}
                        style={{
                          fontVariantNumeric: 'tabular-nums',
                          letterSpacing: '-0.02em',
                          lineHeight: 1,
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {formatTime(totalElapsedTime)}
                      </Text>
                    </Group>

                    <Group gap={4} wrap="nowrap" style={{ flexShrink: 0 }}>
                      <Tooltip label={t('openTrackerTooltip')} position="top" disabled={isDraggingUi}>
                        <ActionIcon
                          variant="subtle"
                          color="gray"
                          size="sm"
                          onClick={() => navigate('/')}
                          aria-label={t('openTrackerTooltip')}
                        >
                          <IconClock size={16} />
                        </ActionIcon>
                      </Tooltip>
                      <Tooltip label={t('hideTimerToSideTooltip')} position="top" disabled={isDraggingUi}>
                        <ActionIcon
                          variant="subtle"
                          color="gray"
                          size="sm"
                          onClick={toggleCollapsed}
                          aria-label={t('hideTimerToSideTooltip')}
                        >
                          {renderCollapseChevron()}
                        </ActionIcon>
                      </Tooltip>
                    </Group>
                  </Group>

                  {/* Active Task Info */}
                  <Box className="floating-side-timer-task-box">
                    <Stack gap={3} style={{ minWidth: 0 }}>
                      {activeTodo?.projectName && (
                        <Text
                          size="xs"
                          fw={700}
                          c="dimmed"
                          tt="uppercase"
                          truncate
                          title={activeTodo.projectName}
                          style={{ letterSpacing: '0.03em' }}
                        >
                          {activeTodo.projectName}
                        </Text>
                      )}
                      {activeTodo?.taskId ? (
                        <RedmineIssueLink
                          issueId={activeTodo.taskId}
                          subject={activeTodo.taskSubject}
                          size="sm"
                          fw={600}
                          truncate
                          style={{ minWidth: 0, width: '100%' }}
                        />
                      ) : (
                        <Text
                          size="sm"
                          fw={600}
                          lineClamp={2}
                          title={activeTodo?.taskSubject || t('generalWorkTaskSubject')}
                          style={{ wordBreak: 'break-word', lineHeight: 1.35 }}
                        >
                          {activeTodo?.taskSubject || t('generalWorkTaskSubject')}
                        </Text>
                      )}
                    </Stack>
                  </Box>

                  {/* Playback Controls & Status Badge */}
                  <Group justify="space-between" align="center" gap="xs" wrap="nowrap">
                    <Group gap="xs" wrap="nowrap">
                      {!isRunning ? (
                        <Tooltip label={t('startTrackingTooltip')} disabled={isDraggingUi}>
                          <ActionIcon
                            variant="filled"
                            color="blue"
                            size="lg"
                            radius="xl"
                            onClick={handlePlay}
                            aria-label={t('startTrackingTooltip')}
                          >
                            <IconPlayerPlay size={18} fill="currentColor" />
                          </ActionIcon>
                        </Tooltip>
                      ) : (
                        <Tooltip label={t('pauseTimerTooltip')} disabled={isDraggingUi}>
                          <ActionIcon
                            variant="filled"
                            color="orange"
                            size="lg"
                            radius="xl"
                            onClick={timer.pauseTimer}
                            aria-label={t('pauseTimerTooltip')}
                          >
                            <IconPlayerPause size={18} fill="currentColor" />
                          </ActionIcon>
                        </Tooltip>
                      )}

                      <Tooltip label={t('stopAndLogTooltip')} disabled={isDraggingUi}>
                        <ActionIcon
                          variant="light"
                          color="red"
                          size="lg"
                          radius="xl"
                          onClick={handleStop}
                          disabled={totalElapsedTime === 0 && !isRunning}
                          aria-label={t('stopAndLogTooltip')}
                        >
                          <IconPlayerStop size={18} fill="currentColor" />
                        </ActionIcon>
                      </Tooltip>
                    </Group>

                    <Badge
                      size="sm"
                      variant="light"
                      radius="sm"
                      color={isRunning ? 'blue' : 'orange'}
                      style={{ flexShrink: 0 }}
                    >
                      {isRunning ? t('timerRunning') : t('timerPaused')}
                    </Badge>
                  </Group>
                </Stack>
              </Box>
            )}
          </Box>
        </Portal>
      )}

      {isSummaryOpen && (
        <SummaryModal isOpen={isSummaryOpen} onClose={() => setIsSummaryOpen(false)} />
      )}

      {/* First Activity Prompt Modal */}
      <Modal
        opened={showFirstActivityModal}
        onClose={handleFirstActivityCancel}
        title={<Text fw={600}>{t('firstPerformedTaskQuestion')}</Text>}
        size="md"
        centered
        radius="md"
      >
        <Stack gap="md">
          <TextInput
            label={t('performedTaskDescLabel')}
            placeholder={t('performedTaskPlaceholder')}
            value={firstActivityText}
            onChange={(e) => setFirstActivityText(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleFirstActivitySubmit();
            }}
            data-autofocus
          />
          <Group justify="flex-end">
            <Button
              leftSection={<IconPlayerPlay size={16} fill="currentColor" />}
              onClick={handleFirstActivitySubmit}
              disabled={!firstActivityText.trim()}
            >
              {t('startTrackingBtn')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
};
