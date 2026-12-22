import {
  hashPassword,
  needsRehash,
  refreshTokens,
  users,
  verifyPassword,
  type Database,
  type DbExecutor,
} from '@curtain-crm/db';
import { normalizePhone } from '@curtain-crm/shared';
import { TRPCError } from '@trpc/server';
import { and, eq, isNull, lt, or } from 'drizzle-orm';

import { generateRefreshToken, hashRefreshToken, signAccessToken } from '../lib/jwt';
import { REFRESH_REUSE_GRACE_MS } from '../lib/constants';
import { loadAuthenticatedUser } from '../context';
import { recordAudit } from './audit.service';
import type { AuthenticatedUser } from '../types';

/**
 * Аутентификация сотрудников.
 *
 * Логин — номер телефона в любом виде; он нормализуется к E.164, поэтому
 * `+998 90 123 45 67` и `901234567` — один и тот же сотрудник.
 */

/**
 * Заведомо валидный хеш несуществующего пароля.
 *
 * Нужен, чтобы вход по несуществующему номеру занимал столько же времени,
 * сколько вход с неверным паролем. Без этого разница во времени ответа
 * позволяла бы перебором выяснить, какие номера заведены в системе.
 */
const DUMMY_PASSWORD_HASH = [
  'scrypt',
  (2 ** 15).toString(),
  '8',
  '1',
  Buffer.alloc(16).toString('base64'),
  Buffer.alloc(64).toString('base64'),
].join('$');

export interface AuthTokens {
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly refreshTokenExpiresAt: Date;
}

export interface AuthResult extends AuthTokens {
  readonly user: AuthenticatedUser;
}

const invalidCredentials = (): TRPCError =>
  new TRPCError({
    code: 'UNAUTHORIZED',
    // Одна и та же формулировка для «нет такого номера» и «неверный пароль»:
    // раздельные сообщения позволяли бы перечислять учётные записи.
    message: 'Неверный номер телефона или пароль',
  });

/* -------------------------------------------------------------------------- */
/*                                   Вход                                     */
/* -------------------------------------------------------------------------- */

export interface LoginInput {
  readonly phone: string;
  readonly password: string;
  readonly userAgent?: string | null;
}

export async function login(db: Database, input: LoginInput): Promise<AuthResult> {
  const phone = normalizePhone(input.phone);
  if (phone === null) throw invalidCredentials();

  const account = await db.query.users.findFirst({
    where: eq(users.phone, phone),
    columns: { id: true, passwordHash: true, isActive: true },
  });

  const passwordMatches = await verifyPassword(
    input.password,
    account?.passwordHash ?? DUMMY_PASSWORD_HASH,
  );

  if (account === undefined || !passwordMatches) throw invalidCredentials();

  if (!account.isActive) {
    throw new TRPCError({
      code: 'FORBIDDEN',
      message: 'Учётная запись деактивирована. Обратитесь к руководству',
    });
  }

  // Параметры стойкости могли вырасти с момента последней смены пароля —
  // перехешируем прозрачно для сотрудника.
  if (needsRehash(account.passwordHash)) {
    await db
      .update(users)
      .set({ passwordHash: await hashPassword(input.password) })
      .where(eq(users.id, account.id));
  }

  await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, account.id));

  const user = await loadAuthenticatedUser(db, account.id);
  if (user === null) throw invalidCredentials();

  const tokens = await issueTokens(db, account.id, input.userAgent ?? null);
  return { ...tokens, user };
}

/* -------------------------------------------------------------------------- */
/*                          Вход директора под сотрудником                    */
/* -------------------------------------------------------------------------- */

export interface ImpersonateInput {
  readonly actorId: number;
  readonly targetUserId: number;
  readonly userAgent?: string | null;
  readonly ipAddress?: string | null;
}

/**
 * Выдаёт директору полноценную сессию сотрудника — без его пароля.
 *
 * Нужно в цехе: директор держит один телефон и должен уметь встать за место
 * продавца или проверить, что видит швея, не собирая с людей пароли. Пароль,
 * названный вслух, потом знают все; выданная сессия отзывается.
 *
 * Три вещи делают это приемлемым, и убирать их нельзя:
 *  - процедура закрыта `ceoProcedure`: право есть у владельца, и только;
 *  - каждый такой вход попадает в журнал с именем сотрудника — «кто
 *    выписал заказ» остаётся восстановимым, даже когда в системе директор
 *    под чужим именем;
 *  - `lastLoginAt` сотруднику НЕ обновляется: это не его вход, и поле не
 *    должно лгать о том, когда человек последний раз заходил сам.
 *
 * Пароль сотрудника при этом не раскрывается и не меняется: выдаётся только
 * пара токенов, которую сотрудник гасит выходом со всех устройств.
 */
export async function impersonate(db: Database, input: ImpersonateInput): Promise<AuthResult> {
  if (input.actorId === input.targetUserId) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'Вы и так вошли под собой' });
  }

  const target = await db.query.users.findFirst({
    where: eq(users.id, input.targetUserId),
    columns: { id: true, fullName: true, isActive: true },
  });

  if (target === undefined) {
    throw new TRPCError({ code: 'NOT_FOUND', message: 'Сотрудник не найден' });
  }

  if (!target.isActive) {
    throw new TRPCError({
      code: 'FORBIDDEN',
      message: 'Учётная запись деактивирована — войти под ней нельзя',
    });
  }

  const user = await loadAuthenticatedUser(db, target.id);
  if (user === null) {
    throw new TRPCError({ code: 'NOT_FOUND', message: 'Сотрудник не найден' });
  }

  // Запись в журнал и выпуск токенов — одной транзакцией: сессия без следа
  // в журнале ровно то, чего эта запись и не должна допускать.
  return db.transaction(async (tx) => {
    await recordAudit(tx, {
      actorId: input.actorId,
      action: 'user.impersonated',
      entityType: 'user',
      entityId: target.id,
      details: { targetFullName: target.fullName },
      ipAddress: input.ipAddress ?? null,
    });

    const tokens = await issueTokens(tx, target.id, input.userAgent ?? null);
    return { ...tokens, user };
  });
}

/* -------------------------------------------------------------------------- */
/*                            Выпуск и обновление                             */
/* -------------------------------------------------------------------------- */

/** Выпускает пару токенов и сохраняет хеш refresh-токена. */
export async function issueTokens(
  executor: DbExecutor,
  userId: number,
  userAgent: string | null,
): Promise<AuthTokens> {
  return (await issueTokenPair(executor, userId, userAgent)).tokens;
}

/** То же с номером записи: обновление ссылается на него из старого токена. */
async function issueTokenPair(
  executor: DbExecutor,
  userId: number,
  userAgent: string | null,
): Promise<{ readonly id: number; readonly tokens: AuthTokens }> {
  const refresh = generateRefreshToken();

  const [row] = await executor
    .insert(refreshTokens)
    .values({
      userId,
      tokenHash: refresh.tokenHash,
      userAgent,
      expiresAt: refresh.expiresAt,
    })
    .returning({ id: refreshTokens.id });
  if (row === undefined) throw new Error('refresh-токен не сохранён');

  const tokens: AuthTokens = {
    accessToken: await signAccessToken(userId),
    refreshToken: refresh.token,
    refreshTokenExpiresAt: refresh.expiresAt,
  };
  return { id: row.id, tokens };
}

/**
 * Обновляет пару токенов по refresh-токену (с ротацией).
 *
 * Старый токен отзывается сразу. Если предъявлен УЖЕ отозванный токен —
 * это признак кражи: злоумышленник использует украденную копию после того,
 * как её обновил законный владелец (или наоборот). В таком случае гасим все
 * сессии сотрудника и требуем повторного входа.
 *
 * Исключение — `REFRESH_REUSE_GRACE_MS` после обновления: ответ мог
 * потеряться по дороге, и телефон честно повторяет старый токен. Запас
 * действует, только пока жив выданный взамен: после выхода, смены пароля
 * или увольнения старый токен не оживает.
 */
export async function refreshSession(
  db: Database,
  token: string,
  userAgent: string | null,
): Promise<AuthResult> {
  const tokenHash = hashRefreshToken(token);

  /**
   * Результат разбора токена.
   *
   * Транзакция ВОЗВРАЩАЕТ решение, а не бросает исключение: `throw` внутри
   * `db.transaction()` откатывает всё, что успело записаться, — включая
   * отзыв сессий при обнаружении кражи. Именно так здесь и было: отзыв
   * выполнялся, ошибка бросалась, транзакция откатывалась, и украденный
   * токен оставался рабочим. В логе SQL при этом виден прошедший `UPDATE`,
   * поэтому по логу дефект незаметен — его ловит только проверка того,
   * что сессии действительно мертвы (`smoke.ts`).
   */
  type Outcome =
    | { readonly kind: 'ok'; readonly tokens: AuthTokens; readonly user: AuthenticatedUser }
    | { readonly kind: 'unknown' }
    | { readonly kind: 'expired' }
    | { readonly kind: 'reused'; readonly userId: number }
    | { readonly kind: 'inactive' };

  const outcome = await db.transaction(async (tx): Promise<Outcome> => {
    // Блокировка строки: два одновременных обновления идут по очереди, и
    // второе видит, что токен уже заменён.
    const [stored] = await tx
      .select()
      .from(refreshTokens)
      .where(eq(refreshTokens.tokenHash, tokenHash))
      .for('update');

    if (stored === undefined) return { kind: 'unknown' };

    // Предъявлен уже отозванный токен — признак кражи. Сам отзыв делаем
    // ПОСЛЕ выхода из транзакции, иначе он не переживёт отказа.
    if (stored.revokedAt !== null && !(await isWithinReuseGrace(tx, stored))) {
      return { kind: 'reused', userId: stored.userId };
    }

    if (stored.expiresAt.getTime() <= Date.now()) return { kind: 'expired' };

    const user = await loadAuthenticatedUser(tx, stored.userId);
    if (user === null) return { kind: 'inactive' };

    const { id, tokens } = await issueTokenPair(tx, stored.userId, userAgent);
    // Повтор срок не продлевает: отсчёт идёт от первого обновления.
    if (stored.revokedAt === null) {
      await tx
        .update(refreshTokens)
        .set({ revokedAt: new Date(), replacedById: id })
        .where(eq(refreshTokens.id, stored.id));
    }
    return { kind: 'ok', tokens, user };
  });

  const sessionExpired = (): TRPCError =>
    new TRPCError({ code: 'UNAUTHORIZED', message: 'Сессия истекла, войдите заново' });

  switch (outcome.kind) {
    case 'ok':
      return { ...outcome.tokens, user: outcome.user };

    case 'reused':
      // Отдельной транзакцией: она должна зафиксироваться независимо
      // от того, что дальше мы отказываем в доступе.
      await revokeAllSessions(db, outcome.userId);
      throw new TRPCError({
        code: 'UNAUTHORIZED',
        message: 'Сессия недействительна. Все устройства отключены, войдите заново',
      });

    case 'inactive':
      throw new TRPCError({
        code: 'FORBIDDEN',
        message: 'Учётная запись деактивирована. Обратитесь к руководству',
      });

    case 'unknown':
    case 'expired':
      throw sessionExpired();
  }
}

/** Недавно заменённый токен, чей преемник ещё жив, — повтор, а не кража. */
async function isWithinReuseGrace(
  executor: DbExecutor,
  stored: typeof refreshTokens.$inferSelect,
): Promise<boolean> {
  if (stored.revokedAt === null || stored.replacedById === null) return false;
  if (Date.now() - stored.revokedAt.getTime() > REFRESH_REUSE_GRACE_MS) return false;

  const [successor] = await executor
    .select({ revokedAt: refreshTokens.revokedAt })
    .from(refreshTokens)
    .where(eq(refreshTokens.id, stored.replacedById));
  return successor !== undefined && successor.revokedAt === null;
}

/* -------------------------------------------------------------------------- */
/*                                   Выход                                    */
/* -------------------------------------------------------------------------- */

/** Завершает одну сессию. Неизвестный токен не считается ошибкой. */
export async function logout(executor: DbExecutor, token: string): Promise<void> {
  await executor
    .update(refreshTokens)
    .set({ revokedAt: new Date() })
    .where(
      and(eq(refreshTokens.tokenHash, hashRefreshToken(token)), isNull(refreshTokens.revokedAt)),
    );
}

/** Завершает все сессии сотрудника: при увольнении, смене пароля, краже токена. */
export async function revokeAllSessions(executor: DbExecutor, userId: number): Promise<void> {
  await executor
    .update(refreshTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(refreshTokens.userId, userId), isNull(refreshTokens.revokedAt)));
}

/**
 * Удаляет просроченные токены и давно отозванные.
 *
 * Отозванные держим ещё какое-то время намеренно: именно по ним работает
 * определение кражи токена в `refreshSession()`. Удалив их сразу, мы потеряли
 * бы разницу между «токен украден и переиспользован» и «токена никогда не было».
 */
export async function purgeStaleSessions(
  executor: DbExecutor,
  revokedRetentionDays = 30,
): Promise<void> {
  const revokedCutoff = new Date(Date.now() - revokedRetentionDays * 24 * 60 * 60 * 1000);

  await executor
    .delete(refreshTokens)
    .where(
      or(
        lt(refreshTokens.expiresAt, new Date()),
        lt(refreshTokens.revokedAt, revokedCutoff),
      ),
    );
}

/* -------------------------------------------------------------------------- */
/*                               Смена пароля                                 */
/* -------------------------------------------------------------------------- */

/**
 * Смена собственного пароля.
 *
 * После смены все прочие сессии завершаются: если пароль меняют из-за
 * подозрения на компрометацию, оставлять чужие refresh-токены живыми нельзя.
 */
export async function changeOwnPassword(
  db: Database,
  userId: number,
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  const account = await db.query.users.findFirst({
    where: eq(users.id, userId),
    columns: { passwordHash: true },
  });

  if (account === undefined) {
    throw new TRPCError({ code: 'NOT_FOUND', message: 'Сотрудник не найден' });
  }

  if (!(await verifyPassword(currentPassword, account.passwordHash))) {
    throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Текущий пароль указан неверно' });
  }

  if (await verifyPassword(newPassword, account.passwordHash)) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'Новый пароль совпадает с текущим',
    });
  }

  const passwordHash = await hashPassword(newPassword);

  await db.transaction(async (tx) => {
    await tx.update(users).set({ passwordHash }).where(eq(users.id, userId));
    await revokeAllSessions(tx, userId);
  });
}

/**
 * Сброс пароля сотруднику директором.
 * Отдельная функция: текущий пароль здесь не требуется и не должен требоваться.
 */
export async function resetPasswordByManager(
  executor: DbExecutor,
  userId: number,
  newPassword: string,
): Promise<void> {
  const passwordHash = await hashPassword(newPassword);
  await executor.update(users).set({ passwordHash }).where(eq(users.id, userId));
  await revokeAllSessions(executor, userId);
}
