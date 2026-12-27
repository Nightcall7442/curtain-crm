import { describe, expect, it } from 'vitest';

import { LIVE_STATUS_LABELS, LIVE_STATUSES, LiveStatus } from '../enums/monitor.enum';
import { CorniceStatus } from '../enums/corniceStatus.enum';
import { OrderStatus } from '../enums/orderStatus.enum';
import { BOARD_PHOTO_KIND_LABELS, boardPhotoKindOf } from './boardPhoto';
import { corniceQueueStatusOf, qcQueueStatusOf, QC_QUEUE_ORDER_STATUSES } from './queues';
import { planWall, WALL_LANE_LABELS, wallLaneOf } from './wallLayout';
import { wallSectionOf } from './wallSections';

describe('фото табло по статусу', () => {
  it('работает и на выезде — «Работает»', () => {
    expect(boardPhotoKindOf(LiveStatus.WORKING)).toBe('working');
    expect(boardPhotoKindOf(LiveStatus.TRIP)).toBe('working');
  });

  it('отлучка — «На перерыве»', () => {
    expect(boardPhotoKindOf(LiveStatus.BREAK)).toBe('break');
  });

  it('без заказа и не на смене — «Без заказа»', () => {
    for (const status of [LiveStatus.IDLE, LiveStatus.FINISHED, LiveStatus.DAY_OFF, LiveStatus.ABSENT]) {
      expect(boardPhotoKindOf(status)).toBe('idle');
    }
  });

  it('подписи — словами заказчика', () => {
    expect(BOARD_PHOTO_KIND_LABELS.ru).toEqual({ working: 'Работает', idle: 'Без заказа', break: 'На перерыве' });
    expect(LIVE_STATUS_LABELS.ru.break).toBe('На перерыве');
    expect(LIVE_STATUS_LABELS.uz.break).toBe('Tanaffusda');
  });
});

describe('полосы статусов на ТВ', () => {
  it('у каждого статуса своя полоса, не на смене — одна общая', () => {
    expect(LIVE_STATUSES.map(wallLaneOf)).toEqual(['trip', 'break', 'working', 'idle', 'off', 'off', 'off']);
    expect(WALL_LANE_LABELS.ru.off).toBe('Не на смене');
  });
});

describe('planWall', () => {
  const area = { width: 1375, height: 800, panelGap: 19, tileGap: 10, chromeX: 38, chromeY: 75 };
  const plan = (counts: readonly number[]): ReturnType<typeof planWall> =>
    planWall(counts.map((count) => ({ count, minWidth: 0 })), area);

  it('все люди помещаются, ряды блоков заполняют область ровно', () => {
    for (const counts of [[4, 1, 1, 3, 1], [9, 2, 4, 4, 1], [18, 4, 8, 8, 1], [0, 0, 0, 0, 0], [26, 2, 5, 3, 2], [7]]) {
      const { rows, tileHeight } = plan(counts);
      expect(rows.flatMap((row) => row.panels.map((panel) => panel.index))).toEqual(counts.map((_, index) => index));
      expect(tileHeight).toBeGreaterThan(0);
      expect(rows.reduce((sum, row) => sum + row.height, 0) + (rows.length - 1) * area.panelGap).toBeCloseTo(area.height);
      for (const row of rows) {
        expect(row.panels.reduce((sum, panel) => sum + panel.width, 0) + (row.panels.length - 1) * area.panelGap).toBeCloseTo(area.width);
        for (const panel of row.panels) expect(panel.cols * row.tileRows).toBeGreaterThanOrEqual(counts[panel.index] ?? 0);
      }
    }
  });

  it('заголовок не обрезается, если есть раскладка, где он входит', () => {
    const { rows } = planWall([9, 2, 4, 4, 1].map((count) => ({ count, minWidth: 290 })), area);
    for (const row of rows) for (const panel of row.panels) expect(panel.width).toBeGreaterThanOrEqual(290);
  });

  it('одиночка не растягивается на весь экран', () => {
    for (const counts of [[4, 2, 1, 3, 1], [9, 2, 4, 4, 1], [18, 4, 8, 8, 1], [2, 0, 1, 1, 1], [6, 1, 1, 2, 1]]) {
      const { rows, tileHeight } = plan(counts);
      for (const row of rows) expect(row.tileWidth / tileHeight).toBeLessThan(1.8);
    }
  });

  it('большой цех: плитка не уже фамилии', () => {
    // Ширина заголовков — как на экране: «Швеи 18 из 26», «Утюг 4 из 4» и так далее.
    const headings = [235, 200, 288, 302, 186];
    const panels = [18, 4, 8, 8, 1].map((count, index) => ({ count, minWidth: headings[index] ?? 0 }));
    for (const row of planWall(panels, area).rows) expect(row.tileWidth).toBeGreaterThan(100);
  });

  it('блоков нет — рядов нет', () => {
    expect(plan([]).rows).toEqual([]);
  });
});

describe('блоки ТВ', () => {
  it('утюг — по должности швеи', () => {
    expect(wallSectionOf(['sewer'], 'Швея')).toBe('sewing');
    expect(wallSectionOf(['sewer'], null)).toBe('sewing');
    for (const title of ['Утюг', 'УТЮЖНИК', 'Гладильщица', 'Dazmolchi']) {
      expect(wallSectionOf(['sewer'], title)).toBe('ironing');
    }
  });

  it('карнизчик и установщик — отдельно, с двумя ролями решает должность', () => {
    expect(wallSectionOf(['cornice_installer'], null)).toBe('cornice');
    expect(wallSectionOf(['installer'], 'Установщик')).toBe('installation');
    expect(wallSectionOf(['installer', 'cornice_installer'], 'Карнизчик')).toBe('cornice');
    expect(wallSectionOf(['installer', 'cornice_installer'], null)).toBe('installation');
  });
});

describe('очереди на ТВ', () => {
  it('ОТК: сшит, на контроле, брак; остальное — не очередь ОТК', () => {
    expect(QC_QUEUE_ORDER_STATUSES.map(qcQueueStatusOf)).toEqual(['sewn', 'checking', 'failed']);
    expect(qcQueueStatusOf(OrderStatus.QC_PASSED)).toBeNull();
  });

  it('карнизы: ждёт и в работе; готовый и ненужный — не очередь', () => {
    expect(corniceQueueStatusOf(CorniceStatus.PENDING)).toBe('waiting');
    expect(corniceQueueStatusOf(CorniceStatus.IN_PROGRESS)).toBe('taken');
    expect(corniceQueueStatusOf(CorniceStatus.DONE)).toBeNull();
    expect(corniceQueueStatusOf(CorniceStatus.NOT_REQUIRED)).toBeNull();
  });
});
