import { canDispatchOrders, isManagement, Role } from '@curtain-crm/shared';
import { createContext, useContext } from 'react';

/**
 * Состояние аутентификации мобильного приложения.
 *
 * Контекст объявлен здесь, а провайдер — в `App.tsx`: так экраны импортируют
 * только хук и не тянут за собой дерево провайдеров.
 */

export interface AuthUser {
  readonly id: number;
  readonly fullName: string;
  readonly phone: string;
  readonly roles: readonly Role[];
  /** Фиксированный выходной, ISO-день недели 1–7; `null` — нет. */
  readonly weeklyDayOff: number | null;
  readonly branchIds: readonly number[];
  readonly primaryBranchId: number | null;
}

export interface AuthState {
  readonly user: AuthUser | null;
  /** Идёт восстановление сессии при запуске приложения. */
  readonly isRestoring: boolean;
  /** Вход сохранён, но проверить его не вышло: нет связи или сервер не ответил. */
  readonly restoreFailed: boolean;
  readonly retryRestore: () => void;
  readonly signIn: (phone: string, password: string) => Promise<void>;
  readonly signOut: () => Promise<void>;
  /**
   * Мгновенный вход в сохранённый аккаунт — без пароля, по его токену.
   *
   * Бросает исключение, если сервер токен не принял: он мог истечь, а
   * аккаунт — быть отключён. Вызывающий показывает сообщение и убирает
   * запись из списка.
   */
  readonly switchAccount: (userId: number) => Promise<void>;
  /**
   * Уйти на экран входа, НЕ гася текущую сессию.
   *
   * Отличие от `signOut`: сервер о выходе не узнаёт и запись в списке
   * быстрого входа остаётся живой. Без этого второй аккаунт добавить было
   * нечем — обычный выход стирает предыдущий, и список никогда не набирался.
   */
  readonly addAccount: () => Promise<void>;
  /**
   * Войти под сотрудником без его пароля. Только для директора.
   *
   * Сессию выдаёт сервер (`auth.impersonate`, закрыт `ceoProcedure`) и
   * записывает это в журнал. Скрытие кнопки в интерфейсе — удобство, а не
   * защита: вызов у остальных откажет.
   */
  readonly impersonate: (userId: number) => Promise<void>;
  /** Ошибка последней попытки входа — сообщение с сервера, на русском. */
  readonly signInError: string | null;
  readonly isSigningIn: boolean;
}

export const AuthContext = createContext<AuthState | null>(null);

export function useAuth(): AuthState {
  const context = useContext(AuthContext);
  if (context === null) {
    throw new Error('useAuth должен вызываться внутри AuthContext.Provider');
  }
  return context;
}

/**
 * Директор или администратор.
 *
 * Скрытие кнопок по этой проверке — удобство, а не защита: каждая
 * управленческая процедура закрыта `managementProcedure` на сервере и
 * откажет тому, кто дотянется до неё в обход интерфейса. Экран лишь не
 * показывает того, что всё равно не сработает.
 */
export function useIsManagement(): boolean {
  const { user } = useAuth();
  return isManagement(user?.roles ?? []);
}

/**
 * Ведёт ли сотрудник заказы целиком: директор, администратор или менеджер.
 *
 * Уже, чем `useIsManagement`: менеджер назначает исполнителей и ставит цену,
 * но не видит расценок, экономики и не отменяет заказы. Как и везде, это
 * удобство: сервер закрывает `orderDispatchProcedure` и откажет остальным.
 */
export function useCanDispatchOrders(): boolean {
  const { user } = useAuth();
  return canDispatchOrders(user?.roles ?? []);
}

/**
 * Директор — и только он.
 *
 * Отличается от `useIsManagement`: админ сюда не входит. Кадровые действия
 * (принять, отключить, выдать роль) закрыты на сервере `ceoProcedure`, и
 * показывать админу раздел, который ему откажет, значило бы обещать
 * несуществующее право.
 */
export function useIsCeo(): boolean {
  const { user } = useAuth();
  return (user?.roles ?? []).includes(Role.CEO);
}
