import { describe, expect, it } from 'vitest';

import { LIVE_STATUS_LABELS, LIVE_STATUSES, LiveStatus } from '../enums/monitor.enum';
import { CorniceStatus } from '../enums/corniceStatus.enum';
import { OrderStatus } from '../enums/orderStatus.enum';
import { BOARD_PHOTO_KIND_LABELS, boardPhotoKindOf } from './boardPhoto';
import { corniceQueueStatusOf, qcQueueStatusOf, QC_QUEUE_ORDER_STATUSES } from './queues';
import { fitTileGrid, WALL_LANE_LABELS, WALL_TILE_MAX, wallLaneOf } from './wallLayout';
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

describe('fitTileGrid', () => {
  const area = { width: 380, height: 370, gap: 10 };

  it('все люди помещаются, ряды отличаются не больше чем на одного', () => {
    for (const box of [area, { width: 1300, height: 370, gap: 10 }]) {
      for (let count = 1; count <= 40; count += 1) {
        const { width, height, rows } = fitTileGrid(count, box);
        const cols = Math.max(...rows);
        expect(rows.reduce((sum, value) => sum + value, 0)).toBe(count);
        expect(cols - Math.min(...rows)).toBeLessThanOrEqual(1);
        expect(cols * width + (cols - 1) * box.gap).toBeLessThanOrEqual(box.width);
        expect(rows.length * height + (rows.length - 1) * box.gap).toBeLessThanOrEqual(box.height);
      }
    }
  });

  it('один человек — плитка не больше предела; никого — рядов нет', () => {
    expect(fitTileGrid(1, { ...area, width: 3000, height: 2000 }).width).toBe(WALL_TILE_MAX);
    expect(fitTileGrid(0, area).rows).toEqual([]);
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
