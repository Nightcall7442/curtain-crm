import * as Location from 'expo-location';
import { useCallback, useState } from 'react';
import { Platform } from 'react-native';
import { useLocale } from './useLocale';

/**
 * Получение координат для отметки смены.
 *
 * Разрешение запрашивается в момент нажатия кнопки, а не при запуске
 * приложения: системный диалог без объяснения контекста чаще отклоняют,
 * а без геолокации отметить смену нельзя вовсе.
 *
 * Точность `Balanced`, а не `Highest`: радиус филиала — 100 метров, а
 * максимальная точность держит GPS включённым дольше и заметно ест батарею.
 */

export interface Coordinates {
  readonly latitude: number;
  readonly longitude: number;
}

export interface LocationState {
  readonly requestPosition: () => Promise<Coordinates | null>;
  readonly isRequesting: boolean;
  /** Понятное пользователю объяснение отказа. */
  readonly error: string | null;
}

/** Сколько ждать точного места, прежде чем согласиться на приблизительное. */
const PRECISE_WAIT_MS = 15_000;
const COARSE_WAIT_MS = 10_000;

/** Отказ в доступе — код 1 у `GeolocationPositionError`. */
const PERMISSION_DENIED = 1;

/**
 * Место в браузере — напрямую, мимо `expo-location`.
 *
 * Его веб-версия просит `maximumAge: Infinity`: браузер вправе отдать место,
 * где человек был утром, и смена отмечалась бы по нему. Точный GPS она при
 * этом не включает, а срока ожидания не ставит вовсе. Здесь место всегда
 * свежее; не поймался GPS в цеху за отведённое время — берём по сети.
 */
async function browserPosition(): Promise<Coordinates> {
  const ask = (enableHighAccuracy: boolean, timeout: number): Promise<Coordinates> =>
    new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(
        ({ coords }) => {
          resolve({ latitude: coords.latitude, longitude: coords.longitude });
        },
        reject,
        { enableHighAccuracy, timeout, maximumAge: 0 },
      );
    });

  try {
    return await ask(true, PRECISE_WAIT_MS);
  } catch (error) {
    if (isPermissionDenied(error)) throw error;
    return ask(false, COARSE_WAIT_MS);
  }
}

const isPermissionDenied = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === PERMISSION_DENIED;

export function useLocation(): LocationState {
  const { m } = useLocale();
  const [isRequesting, setIsRequesting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const requestPosition = useCallback(async (): Promise<Coordinates | null> => {
    setIsRequesting(true);
    setError(null);

    try {
      if (Platform.OS === 'web') return await browserPosition();

      const permission = await Location.requestForegroundPermissionsAsync();

      if (permission.status !== Location.PermissionStatus.GRANTED) {
        setError(
          permission.canAskAgain
            ? m('geo.denied')
            : m('geo.blocked'),
        );
        return null;
      }

      const services = await Location.hasServicesEnabledAsync();
      if (!services) {
        setError(m('geo.off'));
        return null;
      }

      const position = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });

      return {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
      };
    } catch (failure) {
      setError(m(Platform.OS === 'web' && isPermissionDenied(failure) ? 'geo.denied' : 'geo.failed'));
      return null;
    } finally {
      setIsRequesting(false);
    }
  }, [m]);

  return { requestPosition, isRequesting, error };
}
