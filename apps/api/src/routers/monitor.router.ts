import { monitorGroupSchema } from '@curtain-crm/shared';
import { TRPCError } from '@trpc/server';
import { z } from 'zod';

import { idSchema } from '../lib/schemas';
import { orderDispatchProcedure } from '../middleware/roleGuard.middleware';
import { loadQueues } from '../services/monitor.queues';
import { buildBoard, buildPerson } from '../services/monitor.service';
import { loadSmmStaff } from '../services/monitor.staff';
import { router } from '../trpc';
import { boardPhotosRouter } from './boardPhotos.router';
import { workPlansRouter } from './workPlans.router';

/**
 * Табло «Цех» и «Установщики» для тех, кто ведёт заказы: директор, админ,
 * менеджер. Денег здесь нет — только люди, их работа и выработка, поэтому
 * менеджеру, у которого нет финансов, табло доступно.
 */
export const monitorRouter = router({
  /** План на месяц: нормы ролей и личные планы — руководство. */
  plans: workPlansRouter,

  /** Фото табло по статусам — руководство (как обычная аватарка). */
  photos: boardPhotosRouter,

  board: orderDispatchProcedure
    .input(z.object({ group: monitorGroupSchema, branchId: idSchema.optional() }))
    .query(({ ctx, input }) =>
      buildBoard(ctx.db, {
        group: input.group,
        branchId: input.branchId ?? null,
        now: new Date(),
        locale: ctx.locale,
      }),
    ),

  /** ТВ «всё сразу»: очереди ОТК и карнизов — номер, исполнитель, статус — и блок SMM. */
  queues: orderDispatchProcedure
    .input(z.object({ branchId: idSchema.optional() }).default({}))
    .query(async ({ ctx, input }) => {
      const params = { branchId: input.branchId ?? null, now: new Date(), previewOnly: false };
      const [queues, smm] = await Promise.all([loadQueues(ctx.db, params), loadSmmStaff(ctx.db, params)]);
      return { ...queues, smm };
    }),

  /**
   * Карточка человека: вся очередь, 30 дней выработки, смена сегодня, фото.
   * `branchId` — филиал табло, с которого её открыли: цифры те же, что на карточке.
   */
  person: orderDispatchProcedure
    .input(z.object({ userId: idSchema, branchId: idSchema.optional() }))
    .query(async ({ ctx, input }) => {
      const detail = await buildPerson(ctx.db, {
        userId: input.userId,
        branchId: input.branchId ?? null,
        now: new Date(),
        locale: ctx.locale,
      });
      if (detail === null) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Сотрудника нет на табло' });
      }
      return detail;
    }),
});
