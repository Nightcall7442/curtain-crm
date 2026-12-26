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
