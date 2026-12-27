import { Role, type Role as RoleName } from '../enums/role.enum';
import type { Translated } from '../i18n/locale';

/**
 * Блоки ТВ-табло: швеи, утюг, карнизчики, установщики и SMM — каждые отдельно.
 *
 * Человек стоит ровно в одном блоке. Отдельной роли «утюг» нет: роль — это
 * права, а у гладильщиков они те же, что у швей. Поэтому блок решает
 * должность из карточки сотрудника — «Утюг», «Утюжник», «Гладильщица»,
 * «Dazmolchi».
 */
export const WALL_SECTIONS = ['sewing', 'ironing', 'cornice', 'installation', 'smm'] as const;

export type WallSection = (typeof WALL_SECTIONS)[number];

export const WALL_SECTION_LABELS: Translated<WallSection> = {
  ru: { sewing: 'Швеи', ironing: 'Утюг', cornice: 'Карнизчики', installation: 'Установщики', smm: 'SMM' },
  uz: { sewing: 'Tikuvchilar', ironing: 'Dazmol', cornice: 'Karnizchilar', installation: 'O‘rnatuvchilar', smm: 'SMM' },
};

const IRONING_TITLE = /утюг|утюж|глад|dazmol/i;
const CORNICE_TITLE = /карниз|karniz/i;

/** `roles` — роли человека внутри группы табло: цеха или установки. SMM в группы не входит. */
export function wallSectionOf(roles: readonly RoleName[], jobTitle: string | null): WallSection {
  const title = jobTitle ?? '';
  if (roles.includes(Role.SEWER)) return IRONING_TITLE.test(title) ? 'ironing' : 'sewing';
  if (!roles.includes(Role.CORNICE_INSTALLER)) return 'installation';
  // Обе выездные роли сразу: главную называет должность, без неё — установщик.
  return !roles.includes(Role.INSTALLER) || CORNICE_TITLE.test(title) ? 'cornice' : 'installation';
}
