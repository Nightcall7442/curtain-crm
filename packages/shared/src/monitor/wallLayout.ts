import { LiveStatus, type LiveStatus as LiveStatusName } from '../enums/monitor.enum';
import type { Translated } from '../i18n/locale';

/**
 * ТВ «всё сразу»: порядок людей в блоке — по статусам.
 *
 * Сначала работают, затем на выезде, на перерыве, без заказа; закрывшие
 * смену, выходные и не отметившиеся — в конце, одной группой «не на смене».
 */
export const WALL_LANES = ['working', 'trip', 'break', 'idle', 'off'] as const;

export type WallLane = (typeof WALL_LANES)[number];

export const WALL_LANE_LABELS: Translated<WallLane> = {
  ru: { working: 'Работают', trip: 'На выезде', break: 'На перерыве', idle: 'Без заказа', off: 'Не на смене' },
  uz: { working: 'Ishlamoqda', trip: 'Chiqishda', break: 'Tanaffusda', idle: 'Buyurtmasiz', off: 'Smenada emas' },
};

export function wallLaneOf(status: LiveStatusName): WallLane {
  switch (status) {
    case LiveStatus.WORKING:
      return 'working';
    case LiveStatus.TRIP:
      return 'trip';
    case LiveStatus.BREAK:
      return 'break';
    case LiveStatus.IDLE:
      return 'idle';
    case LiveStatus.FINISHED:
    case LiveStatus.DAY_OFF:
    case LiveStatus.ABSENT:
      return 'off';
  }
}

/** Крупнее — два человека на полэкрана выглядят плакатом, а не табло. */
export const WALL_TILE_MAX = 250;
/** Ниже этого в плитку не входят фото, имя и две строки под ним. */
export const WALL_TILE_MIN_RATIO = 1.2;
/** Выше этого портрет превращается в столб. */
export const WALL_TILE_MAX_RATIO = 1.7;

export interface TileGridFit {
  readonly width: number;
  readonly height: number;
  /** Сколько плиток в каждом ряду: ряды отличаются не больше чем на одну. */
  readonly rows: readonly number[];
}

/**
 * Наибольшая плитка, при которой `count` человек видны сразу, без прокрутки.
 *
 * Перебираются числа рядов. Люди делятся по рядам поровну (7 — это 4 и 3, а
 * не 6 и 1), поэтому блок остаётся симметричным при любом числе людей.
 */
export function fitTileGrid(
  count: number,
  area: { readonly width: number; readonly height: number; readonly gap: number },
): TileGridFit {
  let best: TileGridFit = { width: 0, height: 0, rows: [] };
  for (let rows = 1; rows <= count; rows += 1) {
    const cols = Math.ceil(count / rows);
    const cellWidth = (area.width - (cols - 1) * area.gap) / cols;
    const cellHeight = (area.height - (rows - 1) * area.gap) / rows;
    const width = Math.floor(Math.min(cellWidth, cellHeight / WALL_TILE_MIN_RATIO, WALL_TILE_MAX));
    // Ещё один ряд — только ради заметно более крупной плитки: трое в ряд ровнее, чем двое и один.
    if (width > best.width * 1.15) {
      best = {
        width,
        height: Math.floor(Math.min(cellHeight, width * WALL_TILE_MAX_RATIO)),
        rows: Array.from({ length: rows }, (_, row) => Math.floor(count / rows) + (row < count % rows ? 1 : 0)),
      };
    }
  }
  return best;
}
