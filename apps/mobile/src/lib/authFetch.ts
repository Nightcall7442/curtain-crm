import { DEFAULT_LOCALE, type Locale } from '@curtain-crm/shared';
import { TRPCClientError } from '@trpc/client';

import { Platform } from 'react-native';

import { ensureReadable, readableFailure } from './readableResponse';
import { noteServerTime } from './serverClock';
import { resolveApiUrl } from './trpc';
import { tokenStorage } from './storage';

/**
 * `fetch` с автоматическим обновлением access-токена.
 *
 * Сотрудник открывает приложение в начале смены и не закрывает его весь день,
 * а access-токен живёт 15 минут. Без этой обёртки он получал бы «требуется
 * вход» посреди отметки чек-ина.
 *
 * Обновление идёт ОДНИМ запросом на все параллельные вызовы: refresh-токен
 * на сервере ротируется, и второй одновременный запрос предъявил бы уже
 * отозванный токен — сервер расценил бы это как кражу и погасил все сессии.
 */

/**
 * Чем кончилось обновление.
 *
 * `rejected` — сервер прямо отказал: сессии больше нет, пора на вход.
 * `unavailable` — ответа по существу не было (обрыв, 502 при выкладке, 429):
 * о сессии это не говорит ничего, и токены трогать нельзя. Прежде оба случая
 * были одним `false`, и пропавшая на секунду сеть выкидывала на экран входа.
 * `ended` — за это время человек вышел сам.
 */
type RefreshOutcome = 'refreshed' | 'rejected' | 'unavailable' | 'ended';

let refreshInFlight: Promise<RefreshOutcome> | null = null;

/**
 * Номер сессии: растёт на каждом выходе.
 *
 * Выход ждёт ответа сервера не дольше нескольких секунд, а обновление пары,
 * начатое по дороге, может прийти позже — уже после очистки хранилища. Без
 * этой проверки оно записало бы свежие токены обратно, и вышедший сотрудник
 * на общем телефоне цеха остался бы «вошедшим».
 */
let sessionEpoch = 0;

/** Сессия окончена: начатое до этого обновление токенов не сохраняется. */
export function endSession(): void {
  sessionEpoch += 1;
}

/** Вызывается, когда сессию восстановить не удалось: приложение уходит на вход. */
let onSessionExpired: (() => void) | null = null;

/**
 * Язык, на котором сервер отдаёт сообщения об ошибках (заголовок `x-locale`).
 *
 * Модульная переменная, а не контекст: `authFetch` вызывается из tRPC-линка
 * вне дерева React. Выставляет `LocaleProvider` при каждой смене языка.
 */
let requestLocale: Locale = DEFAULT_LOCALE;

export function setRequestLocale(locale: Locale): void {
  requestLocale = locale;
}

export function setSessionExpiredHandler(handler: (() => void) | null): void {
  onSessionExpired = handler;
}

/** Сколько ждать соседнюю вкладку: замороженная не должна запереть эту навсегда. */
const TAB_LOCK_WAIT_MS = 10_000;

/**
 * Обновление — одно на ВСЕ вкладки браузера.
 *
 * `refreshInFlight` бережёт от двух обновлений внутри страницы, но PWA и
 * открытая рядом вкладка делят один `localStorage`: обе предъявляли один и
 * тот же одноразовый токен, сервер видел кражу и гасил сотруднику все
 * устройства. Замок браузера пускает их по очереди, и вторая находит в
 * хранилище уже свежую пару.
 */
async function refreshOnce(usedAuthorization: string | null): Promise<RefreshOutcome> {
  if (Platform.OS !== 'web') return refreshTokens();

  const run = async (): Promise<RefreshOutcome> => {
    const epoch = sessionEpoch;
    const stored = await tokenStorage.restore();
    if (epoch !== sessionEpoch) return 'ended';
    if (stored !== null && stored.accessToken !== '' && `Bearer ${stored.accessToken}` !== usedAuthorization) {
      return 'refreshed';
    }
    return refreshTokens();
  };

  // Старые браузеры (iOS до 15.4) замков не знают — там остаётся прежнее поведение.
  const locks = (navigator as { locks?: LockManager }).locks;
  if (locks === undefined) return run();

  const waiting = new AbortController();
  const timer = setTimeout(() => {
    waiting.abort();
  }, TAB_LOCK_WAIT_MS);
  let entered = false;
  try {
    return await locks.request('curtain_crm_refresh', { signal: waiting.signal }, () => {
      entered = true;
      clearTimeout(timer);
      return run();
    });
  } catch (error) {
    if (entered) throw error;
    return run();
  } finally {
    clearTimeout(timer);
  }
}

async function refreshTokens(): Promise<RefreshOutcome> {
  const epoch = sessionEpoch;
  const refreshToken = await tokenStorage.getRefreshToken();
  if (refreshToken === null) return 'rejected';

  try {
    const response = await fetch(`${resolveApiUrl()}/auth.refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ json: { refreshToken } }),
    });

    // 400 — токен испорчен, 401 — отозван или истёк, 403 — учётная запись отключена.
    if (response.status === 400 || response.status === 401 || response.status === 403) {
      return epoch === sessionEpoch ? 'rejected' : 'ended';
    }
    if (!response.ok) return 'unavailable';

    const payload: unknown = await response.json();
    const tokens = extractTokens(payload);
    if (tokens === null) return 'unavailable';
    if (epoch !== sessionEpoch) return 'ended';

    await tokenStorage.save(tokens);
    return 'refreshed';
  } catch {
    return 'unavailable';
  }
}

/**
 * Достаёт токены из ответа tRPC.
 *
 * Разбор ручной: обёртка работает ниже клиента tRPC, до его десериализатора,
 * поэтому ответ приходит в «сыром» формате superjson.
 */
function extractTokens(payload: unknown): { accessToken: string; refreshToken: string } | null {
  if (typeof payload !== 'object' || payload === null) return null;

  const result = (payload as { result?: { data?: { json?: unknown } } }).result?.data?.json;
  if (typeof result !== 'object' || result === null) return null;

  const { accessToken, refreshToken } = result as Record<string, unknown>;
  if (typeof accessToken !== 'string' || typeof refreshToken !== 'string') return null;

  return { accessToken, refreshToken };
}

/* -------------------------------------------------------------------------- */
/*                    Ответ, который клиент tRPC не разберёт                  */
/* -------------------------------------------------------------------------- */

const SERVER_UNAVAILABLE: Readonly<Record<Locale, string>> = {
  ru: 'Сервер временно недоступен. Подождите минуту и повторите.',
  uz: "Server vaqtincha mavjud emas. Bir daqiqa kutib, qayta urinib ko'ring.",
};

const NO_CONNECTION: Readonly<Record<Locale, string>> = {
  ru: 'Нет связи с сервером. Проверьте интернет и повторите.',
  uz: "Serverga ulanib bo'lmadi. Internetni tekshirib, qayta urinib ko'ring.",
};

export const authFetch: typeof fetch = async (input, init) => {
  /*
    Язык — в КАЖДОМ запросе, а не только в повторе после обновления
    токена: без заголовка сервер отвечает по-русски, и узбекский
    сотрудник видел русские уведомления и ошибки входа.
  */
  const localized = new Headers(init?.headers);
  localized.set('x-locale', requestLocale);
  init = { ...init, headers: localized };

  let response: Response;
  const sentAt = Date.now();
  try {
    response = await fetch(input, init);
    // Часы сервера — для таймеров смены (см. `serverClock.ts`).
    noteServerTime(response.headers.get('x-server-time'), sentAt, Date.now());
  } catch (error) {
    console.warn(`Нет связи с API: ${String(error)}`);
    return readableFailure(input, NO_CONNECTION[requestLocale], 503);
  }

  /*
    Две попытки, а не одна: пара, которую сохранила соседняя вкладка, за
    время простоя сама могла протухнуть — тогда второй круг её обновит.
  */
  let used = localized.get('authorization');
  for (let attempt = 0; attempt < 2 && response.status === 401; attempt += 1) {
    if ((await tokenStorage.getRefreshToken()) === null) return response;

    refreshInFlight ??= refreshOnce(used).finally(() => {
      refreshInFlight = null;
    });
    const outcome = await refreshInFlight;

    if (outcome === 'ended') return response;
    // Не 401: на него приложение ответило бы выходом, а сессия, скорее всего, жива.
    if (outcome === 'unavailable') return readableFailure(input, NO_CONNECTION[requestLocale], 503);
    if (outcome === 'rejected') {
      await tokenStorage.clear();
      onSessionExpired?.();
      return response;
    }

    const token = tokenStorage.getAccessTokenSync();
    used = token === null ? null : `Bearer ${token}`;
    const headers = new Headers(localized);
    if (used !== null) headers.set('authorization', used);

    try {
      response = await fetch(input, { ...init, headers });
    } catch (error) {
      console.warn(`Нет связи с API после обновления токена: ${String(error)}`);
      return readableFailure(input, NO_CONNECTION[requestLocale], 503);
    }
  }

  return ensureReadable(input, response, SERVER_UNAVAILABLE[requestLocale]);
};

/**
 * Отвечает ли ошибка «сессия недействительна».
 *
 * Отличить отказ сервера от сетевого сбоя важнее, чем кажется: обе ситуации
 * приходят одним исключением, но реакция на них противоположна. На 401 нужно
 * стереть токены и показать вход, на обрыв связи — не трогать ничего и
 * попробовать позже.
 *
 * Проверяется код из полезной нагрузки tRPC и HTTP-статус, а не текст
 * сообщения: сообщения переводятся и меняются, коды — нет. У сетевой ошибки
 * ни того, ни другого нет вовсе, поэтому она честно возвращает `false`.
 */
export function isUnauthorized(error: unknown): boolean {
  if (!(error instanceof TRPCClientError)) return false;

  const data: unknown = error.data;
  if (typeof data !== 'object' || data === null) return false;

  const { code, httpStatus } = data as { code?: unknown; httpStatus?: unknown };

  return code === 'UNAUTHORIZED' || httpStatus === 401;
}
