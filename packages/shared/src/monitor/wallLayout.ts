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

/** Ширина к высоте, при которой в плитке ровно встают портрет, имя и две строки. */
const TILE_RATIO = 0.85;
/** Пустая клетка хуже вытянутой плитки: соседи по блоку растянулись бы на её место. */
const HOLE_COST = 2.5;
const MAX_TILE_ROWS = 6;

export interface WallPanelInput {
  /** Сколько людей в блоке. */
  readonly count: number;
  /** Уже этого не входит заголовок блока. */
  readonly minWidth: number;
}

export interface WallPlanArea {
  readonly width: number;
  readonly height: number;
  /** Между блоками. */
  readonly panelGap: number;
  /** Между плитками. */
  readonly tileGap: number;
  /** Поля и заголовок блока: всё, что в нём не плитки. */
  readonly chromeX: number;
  readonly chromeY: number;
}

export interface WallPanelPlan {
  /** Номер блока во входном списке. */
  readonly index: number;
  readonly cols: number;
  readonly width: number;
}

export interface WallPlan {
  readonly tileHeight: number;
  readonly rows: readonly {
    readonly tileRows: number;
    readonly tileWidth: number;
    readonly height: number;
    readonly panels: readonly WallPanelPlan[];
  }[];
}

/**
 * Раскладка блоков: не плитки под рамку, а рамки под плитки.
 *
 * Блоки идут рядами во всю ширину. Ширина блока — по числу его колонок,
 * высота — по числу рядов плиток, поэтому плитки заполняют блок до краёв,
 * высота у них одна на весь экран, а ширина — одна на ряд блоков. Порядок
 * блоков не меняется. Вариантов сотни, поэтому перебираются все: выигрывает
 * тот, где плитки ближе к портрету и меньше пустых клеток.
 */
export function planWall(panels: readonly WallPanelInput[], area: WallPlanArea): WallPlan {
  let best: WallPlan = { tileHeight: 0, rows: [] };
  let bestCost = Number.POSITIVE_INFINITY;

  const evaluate = (groups: readonly { readonly from: number; readonly to: number; readonly tileRows: number }[]): void => {
    const allRows = groups.reduce((sum, group) => sum + group.tileRows, 0);
    const gaps = (groups.length - 1) * area.panelGap + (allRows - groups.length) * area.tileGap;
    const tileHeight = (area.height - gaps - groups.length * area.chromeY) / allRows;
    if (tileHeight <= 0) return;

    let cost = 0;
    const rows = groups.map(({ from, to, tileRows }) => {
      const inRow = panels.slice(from, to).map((panel, offset) => ({
        ...panel,
        index: from + offset,
        cols: Math.max(1, Math.ceil(panel.count / tileRows)),
      }));
      const cols = inRow.reduce((sum, panel) => sum + panel.cols, 0);
      const free =
        area.width - (inRow.length - 1) * area.panelGap - inRow.length * area.chromeX - (cols - inRow.length) * area.tileGap;
      const tileWidth = free / cols;
      const stretch = Math.log(Math.max(tileWidth, 1) / tileHeight / TILE_RATIO);
      const holes = inRow.reduce((sum, panel) => sum + panel.cols * tileRows - Math.max(panel.count, 1), 0);
      // Вес — доля экрана, а не число плиток: одна плитка во всю ширину портит вид сильнее, чем девять ровных его чинят.
      cost += (tileRows / allRows) * (stretch * stretch + (HOLE_COST * holes) / (cols * tileRows));
      const planned = inRow.map((panel) => {
        const width = panel.cols * tileWidth + (panel.cols - 1) * area.tileGap + area.chromeX;
        // Обрезанный заголовок хуже любой плитки, но лучше пустого экрана.
        if (width < panel.minWidth) cost += 100 * (panel.minWidth / width);
        return { index: panel.index, cols: panel.cols, width };
      });
      const height = tileRows * tileHeight + (tileRows - 1) * area.tileGap + area.chromeY;
      return { tileRows, tileWidth, height, panels: planned };
    });
    if (cost < bestCost) {
      bestCost = cost;
      best = { tileHeight, rows };
    }
  };

  const split = (from: number, groups: readonly { from: number; to: number; tileRows: number }[]): void => {
    if (from === panels.length) {
      if (groups.length > 0) evaluate(groups);
      return;
    }
    for (let to = from + 1; to <= panels.length; to += 1) {
      const tallest = Math.max(1, ...panels.slice(from, to).map((panel) => panel.count));
      for (let tileRows = 1; tileRows <= Math.min(tallest, MAX_TILE_ROWS); tileRows += 1) {
        split(to, [...groups, { from, to, tileRows }]);
      }
    }
  };
  split(0, []);
  return best;
}
