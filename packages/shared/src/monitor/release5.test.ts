import { describe, expect, it } from 'vitest';

import { LIVE_STATUS_LABELS, LIVE_STATUSES, LiveStatus } from '../enums/monitor.enum';
import { CorniceStatus } from '../enums/corniceStatus.enum';
import { OrderStatus } from '../enums/orderStatus.enum';
import { BOARD_PHOTO_KIND_LABELS, boardPhotoKindOf } from './boardPhoto';
import { corniceQueueStatusOf, qcQueueStatusOf, QC_QUEUE_ORDER_STATUSES } from './queues';
import { WALL_LANE_LABELS, wallLaneOf } from './wallLayout';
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
