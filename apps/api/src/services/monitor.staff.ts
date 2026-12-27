import type { Database } from '@curtain-crm/db';
import { deriveLiveStatus, isDayOffOn, Role } from '@curtain-crm/shared';

import { loadApprovedDaysOff, loadBoardPhotos, loadGroupPeople, loadPresence } from './monitor.queries';
import type { DisplayPerson } from './monitor.redact';
import { photoUrlOf } from './monitor.service';
import { workshopDay, workshopPeriodStarts } from './periods';

/**
 * SMM на ТВ «всё сразу».
 *
 * Группой табло SMM не становится: заказов, выработки и плана у роли нет, а
 * в группе они попали бы в суммы цеха. На экране только человек и его смена;
 * открытая смена — «Работает»: «Без заказа» про SMM ничего не говорит.
 * У кого есть ещё и цеховая или выездная роль, тот стоит в её блоке.
 */
export async function loadSmmStaff(
  db: Database,
  params: { readonly branchId: number | null; readonly now: Date; readonly previewOnly: boolean },
): Promise<DisplayPerson[]> {
  const { branchId, now, previewOnly } = params;
  const starts = workshopPeriodStarts(now);
  const todayIso = workshopDay(starts.today);

  const everyone = await loadGroupPeople(
    db,
    [Role.SMM, Role.SEWER, Role.INSTALLER, Role.CORNICE_INSTALLER],
    branchId,
  );
  const people = everyone.filter((person) => person.roles.every((role) => role === Role.SMM));
  const ids = people.map((person) => person.id);
  const [presence, daysOff, photos] = await Promise.all([
    loadPresence(db, ids, starts.today, now),
    loadApprovedDaysOff(db, ids, todayIso),
    loadBoardPhotos(db, ids),
  ]);

  return Promise.all(
    people.map(async (person) => {
      const seen = presence.get(person.id);
      const live = deriveLiveStatus({
        now,
        shift: seen?.shift ?? null,
        openBreak: seen?.openBreak ?? null,
        openTrip: seen?.openTrip ?? null,
        dayOff: isDayOffOn(todayIso, person.weeklyDayOff, daysOff.get(person.id) ?? []),
        hasCurrentWork: true,
      });
      return {
        fullName: person.fullName,
        photoUrl: await photoUrlOf(person, photos.get(person.id), live.status, previewOnly),
        roles: person.roles,
        section: 'smm' as const,
        sewerCategory: null,
        workstation: null,
        plan: null,
        status: live.status,
        statusSince: live.since,
        statusUntil: live.until,
        current: [],
        counts: { today: 0, week: 0, month: 0 },
        place: 0,
      };
    }),
  );
}
