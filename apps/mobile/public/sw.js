/*
  Service worker приложения в браузере.

  Делает две вещи и больше ничего: даёт браузеру повод считать страницу
  приложением («установить на главный экран») и держит бандл в кеше, чтобы
  открытие в цеху с плохой связью не упиралось в три мегабайта заново.

  Данные НЕ кешируются: заказы, смены и касса ходят на `/trpc` мимо
  worker'а. Показать вчерашнюю кассу как сегодняшнюю хуже, чем показать
  ошибку сети.
*/

const CACHE = 'design-house-app-v1';

/** Файлы бандла: имя содержит хеш содержимого, поэтому устаревших не бывает. */
const isBuildAsset = (path) => path.startsWith('/app/_expo/') || path.startsWith('/app/assets/');

/**
 * Кладёт в кеш стартовую страницу вместе с её бандлом.
 *
 * Только парой. При первом открытии бандл загружался раньше, чем появлялся
 * worker, в кеш не попадал, и без сети страница открывалась пустой. А после
 * выкладки в кеше оставалась страница от дня установки. Сначала бандл, потом
 * страница: обрыв посередине оставляет прежнюю рабочую пару. Бандлы прошлых
 * версий убираются — по три мегабайта каждый.
 */
const saveShell = async (response) => {
  if (!response.ok || response.redirected) return;
  const html = await response.clone().text();
  const bundles = [...html.matchAll(/(?:src|href)="(\/app\/_expo\/[^"]+)"/g)].map((match) => match[1]);
  if (bundles.length === 0) return;

  const cache = await caches.open(CACHE);
  let isNewVersion = false;
  for (const path of bundles) {
    if ((await cache.match(path)) !== undefined) continue;
    await cache.add(path);
    isNewVersion = true;
  }
  await cache.put('/app/', response);

  // Версия та же — не чистим: части, догруженные по требованию (сканер), в странице не названы.
  if (!isNewVersion) return;
  for (const request of await cache.keys()) {
    const { pathname } = new URL(request.url);
    if (pathname.startsWith('/app/_expo/') && !bundles.includes(pathname)) await cache.delete(request);
  }
};

self.addEventListener('install', (event) => {
  event.waitUntil(
    fetch('/app/', { cache: 'no-cache' })
      .then(saveShell)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith('/app')) return;

  // Переход на страницу: сначала сеть — свежая версия приложения после
  // выкладки важнее мгновенного открытия. Нет сети — отдаём сохранённую.
  if (request.mode === 'navigate') {
    const fromNetwork = fetch(request);
    if (url.pathname === '/app/' || url.pathname === '/app') {
      // Копия снимается раньше, чем ответ уйдёт странице: прочитанное тело не скопировать.
      const copy = fromNetwork.then((response) => response.clone());
      event.waitUntil(copy.then(saveShell).catch(() => undefined));
    }
    event.respondWith(fromNetwork.catch(() => caches.match('/app/').then((hit) => hit ?? Response.error())));
    return;
  }

  if (!isBuildAsset(url.pathname)) return;

  event.respondWith(
    caches.match(request).then(
      (hit) =>
        hit ??
        fetch(request).then((response) => {
          if (response.ok) {
            const copy = response.clone();
            void caches.open(CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        }),
    ),
  );
});
