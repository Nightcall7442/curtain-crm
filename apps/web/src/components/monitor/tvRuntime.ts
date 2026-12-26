'use client';

import { WORKSHOP_TIME_ZONE } from '@curtain-crm/shared';
import { useEffect, useRef, useState, type RefObject } from 'react';

import type { RouterOutputs } from '@/lib/trpc';

/** Снимок группы: и `display.board` по ссылке, и `monitor.board` руководителя. */
export type TvBoardData = Omit<RouterOutputs['display']['board'], 'link'>;

/** Время на ТВ — всегда ташкентское: часовой пояс самого телевизора никто не настраивал. */
export const tvTime = (at: Date | number): string =>
  new Intl.DateTimeFormat('ru-RU', { timeZone: WORKSHOP_TIME_ZONE, hour: '2-digit', minute: '2-digit' }).format(at);

/** Размер области в её собственных пикселях: масштаб холста на него не влияет. */
export function useSize(): [RefObject<HTMLDivElement | null>, { width: number; height: number }] {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const element = ref.current;
    if (element === null) return undefined;
    const observer = new ResizeObserver(([entry]) => {
      if (entry !== undefined) setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);
  return [ref, size];
}
