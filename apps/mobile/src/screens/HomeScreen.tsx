import {
  CASHLESS_METHODS,
  formatIsoDateShort,
  formatTime,
  isActiveStatus,
  isOverdueDate,
  ORDER_STATUS_LABELS,
  PAYMENT_METHOD_LABELS,
  parseMoney,
  plural,
  PLURAL_EMPLOYEES_GENITIVE,
  RatingScope,
  WORKSHOP_TIME_ZONE,
  yesterdayIso,
} from '@curtain-crm/shared';
import { useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useMemo, useState, type ReactElement } from 'react';
import { Image, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Avatar } from '../components/Avatar';
import { EVENTS_QUERY, EventsBoard } from '../components/EventsBoard';
import { Card, CardLink, CardTitle, Empty, ErrorState, Pill, Row, Skeleton } from '../components/Card';
import { Icon, type IconName } from '../components/Icon';
import { PayTypeBadge } from '../components/PayTypeBadge';
import { TerminalDaySummary } from '../components/TerminalDaySummary';
import { ORDER_CARD_GAP, OrderCard } from '../components/OrderCard';
import { RatingBoard } from '../components/RatingBoard';
import { MonitorTiles } from '../components/monitor/MonitorTiles';
import { useAuth, useCanDispatchOrders, useIsManagement } from '../hooks/useAuth';
import { useLocale } from '../hooks/useLocale';
import { useToday } from '../hooks/useToday';
import type { MessageKey } from '../i18n/messages';
import { serverNow } from '../lib/serverClock';
import { trpc } from '../lib/trpc';
import {
  colors,
  hairline,
  radius,
  sizes,
  spacing,
  tabBarSpace,
  typography,
  opacity,
  fonts,
} from '../theme';

/**
 * Главный экран: что нужно сотруднику в первые пять секунд после запуска.
 *
 * Открыта ли смена, где он в рейтинге, сколько заказов на нём и что горит по
 * срокам. Рядовому сотруднику важны только его собственные задачи, и ничего
 * сверх них он здесь не видит.
 *
 * Руководителю сверху добавляется сводка по цеху. Он открывает приложение с
 * другим вопросом — не «что у меня», а «всё ли идёт», — и ответ на него
 * должен быть первым, без прокрутки.
 *
 * Раскладка собрана по макету: тёмно-зелёная шапка с приветствием, поверх неё
 * приподнятая карточка смены, ниже плитки показателей 2×2. Плитки «Клиенты» и
 * «Продажи» из макета заменены на «Просрочено» и «Закрыто за месяц»:
 * клиентов как сущности в системе пока нет, а показывать выдуманное число
 * на первом экране хуже, чем показать другое, но настоящее.
 */
export function HomeScreen(): ReactElement {
  const { t, m } = useLocale();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const isManager = useIsManagement();
  // Табло видят все, кто ведёт заказы: руководство и менеджер.
  const canDispatch = useCanDispatchOrders();

  const utils = trpc.useUtils();
  // Тот же ключ, что и на экране профиля: снимок берётся из общего кеша.
  const profile = trpc.users.byId.useQuery({ id: user?.id ?? 0 }, { enabled: user !== null });
  const avatarUrl = profile.data?.avatarUrl ?? null;
  const shift = trpc.shifts.current.useQuery();
  const orders = trpc.orders.list.useQuery({ page: 1, pageSize: 50 });
  const unread = trpc.notifications.unreadCount.useQuery();
  const rating = trpc.rating.me.useQuery({ scope: RatingScope.MONTH });
  // Доска внизу экрана: три ближайших события, остальные — на своём экране.
  const events = trpc.events.upcoming.useQuery(EVENTS_QUERY);

  /**
   * Счётчик просроченных — отдельным запросом, а не подсчётом по списку.
   *
   * Список выше берёт первую страницу из 50 записей, и всё, что считалось по
   * нему, врало при большем числе заказов: у продавца с 66 заказами плитка
   * показывала не «сколько есть», а «сколько попало на первую страницу».
   * Здесь запрашивается одна запись ради поля `total`, а отбор делает сервер.
   * `deadlineTo` сравнивает включительно, поэтому граница вчерашняя: срок
   * «сегодня» просрочкой не считается.
   */
  const overdueCount = trpc.orders.list.useQuery({
    page: 1,
    pageSize: 1,
    deadlineTo: yesterdayIso(),
  });

  const active = useMemo(
    () => (orders.data?.items ?? []).filter((order) => isActiveStatus(order.status)),
    [orders.data],
  );

  /**
   * Просроченные для СПИСКА ниже — по загруженной странице.
   *
   * Здесь этого достаточно: показываются пять карточек, а не число. Плитка
   * же берёт `overdueCount`, потому что цифра обязана быть верной.
   */
  const overdue = useMemo(() => active.filter((order) => isOverdueDate(order.deadline)), [active]);

  /** Ближайшие по сроку — то, чем стоит заняться сегодня. */
  const upcoming = useMemo(
    () =>
      [...active]
        .sort((a, b) => {
          if (a.deadline === null) return 1;
          if (b.deadline === null) return -1;
          return a.deadline.localeCompare(b.deadline);
        })
        .slice(0, 5),
    [active],
  );

  const isRefreshing = orders.isFetching && !orders.isLoading;

  const refresh = (): void => {
    void Promise.all([
      utils.shifts.current.invalidate(),
      utils.orders.list.invalidate(),
      utils.notifications.unreadCount.invalidate(),
      utils.rating.me.invalidate(),
    ]);
  };

  // Считается только по полученному ответу: пока его нет, плашка не рисуется вовсе (см. карточку смены ниже).
  const isOnShift = shift.data !== null && shift.data !== undefined;

  return (
    <ScrollView
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl refreshing={isRefreshing} onRefresh={refresh} tintColor={colors.accent} />
      }
    >
      {/*
        Приветствие на хвойной подложке — как в макете. Оно ЗАМЕНЯЕТ системную
        шапку (она скрыта в `TabNavigator`), поэтому верхний отступ берётся из
        безопасной зоны: без него текст уезжает под вырез и часы.
      */}
      <View style={[styles.hero, { paddingTop: insets.top + spacing.lg }]}>
        <View style={styles.heroRow}>
          <View style={styles.heroText}>
            {/* Знак мастерской латунью — как на обложке сайта: приложение и лендинг узнаются как одна вещь. */}
            <Image
              source={LOGO}
              style={styles.heroLogo}
              resizeMode="contain"
              accessibilityIgnoresInvertColors
            />
            <Text style={styles.heroGreeting}>{m(greeting())}</Text>
            <Text style={styles.heroName} numberOfLines={1}>
              {`${firstName(user?.fullName ?? '') ?? m('home.colleague')}!`}
            </Text>
          </View>
          {/*
            Фото сотрудника и вход в профиль.

            Раньше здесь была глухая плашка с инициалами: фото у людей есть,
            а в шапке его не было видно, и нажатие ничего не делало — до
            профиля приходилось идти через нижнюю панель. Теперь это кнопка,
            и она же показывает снимок.

            Профиль запрашивается тем же ключом, что и на экране профиля,
            поэтому второго обращения к серверу не будет: react-query отдаст
            уже загруженное.
          */}
          <Pressable
            onPress={() => {
              navigation.navigate('Profile');
            }}
            accessibilityRole="button"
            accessibilityLabel={m('home.profile')}
            style={({ pressed }) => (pressed ? styles.avatarPressed : null)}
          >
            <Avatar
              uri={avatarUrl}
              size={sizes.touchTarget}
              style={styles.avatar}
              fallback={<Text style={styles.avatarText}>{initials(user?.fullName ?? '')}</Text>}
            />
          </Pressable>
        </View>
      </View>

      {/*
        Сводка по цеху — только руководству и первой карточкой.

        Директор открывает приложение не за своей сменой, а с вопросом «что
        в цеху»: сколько заказов в работе, сколько людей на месте, сколько
        денег за месяц. Ниже своей смены этот вопрос требовал бы прокрутки
        каждое утро.
      */}
      {isManager && (
        <View style={styles.overlap}>
          <WorkshopSummary />
        </View>
      )}
      {isManager && canDispatch && (
        <View style={styles.section}>
          <Text style={styles.sectionHeading}>{m('monitor.title')}</Text>
          <MonitorTiles />
        </View>
      )}
      {/* Те же боковые поля, что у «Цеха сегодня»: карточки стоят одной колонкой. */}
      {isManager && (
        <View style={styles.section}>
          <RevenueCard />
        </View>
      )}
      {isManager && (
        <View style={styles.section}>
          <CashTodayCard />
        </View>
      )}
      {isManager && (
        <View style={styles.section}>
          <TerminalTodayCard />
        </View>
      )}
      {isManager && (
        <View style={styles.section}>
          <MonthCard />
        </View>
      )}

      {/*
        Карточка смены заезжает на подложку — но только когда она первая.

        У `overlap` отрицательный верхний отступ: он и есть тот наезд на
        хвойную шапку. Повесить его на обе карточки нельзя — вторая
        наехала бы уже на первую.
      */}
      {/* Руководство смен не открывает — вместо «текущей смены» ему касса дня. */}
      {!isManager && (
        <View style={styles.overlap}>
          <Card>
            {/*
              Та же иконка смены, что на вкладке «Смена» и в профиле: без неё
              заголовок стоял левее всех остальных.

              Плашка состояния — в строке заголовка и та же, что у карточек
              «Текущая смена» на вкладке «Смена» и в профиле: «Открыта» /
              «Не открыта», зелёная / серая. Здесь стояла своя — «Смена не
              открыта» янтарём под заголовком, — и одно состояние в трёх
              местах называлось по-разному и разным цветом. Янтарь к тому же
              читался предупреждением, хотя смена до прихода на место и не
              должна быть открыта. Короткая подпись дополняет заголовок, а не
              повторяет слово «смена».

              Плашка — только когда ответ получен. «Нет данных» и «смены нет» —
              разные вещи: пока запрос летит или упал, `shift.data` равен
              `undefined`, и утверждать что-либо о смене нельзя (`null` —
              смены действительно нет).
            */}
            <CardTitle
              title={m('home.currentShift')}
              icon="shift"
              action={
                shift.data === undefined ? undefined : (
                  <Pill
                    text={isOnShift ? m('shift.open') : m('shift.notOpen')}
                    tone={isOnShift ? 'positive' : 'neutral'}
                  />
                )
              }
            />

            {/*
              Подробности — тоже только по ответу сервера. Прежняя проверка
              читала «ответа нет» как «смена не открыта»: сотрудник с открытой
              сменой при каждом холодном запуске видел «Отметьтесь на
              вкладке…», а при обрыве связи — навсегда.
            */}
            {shift.data === undefined ? (
              shift.isError ? (
                <ErrorState />
              ) : (
                <Skeleton rows={2} />
              )
            ) : shift.data !== null ? (
              <View>
                <Row label={m('home.branch')} value={shift.data.branchName} />
                <Row label={m('home.shiftStart')} value={timeOf(shift.data.startedAt)} />
              </View>
            ) : (
              <Text style={styles.shiftHint}>{m('home.shiftHint')}</Text>
            )}
          </Card>
        </View>
      )}
      {/* Менеджер ведёт заказы, но смену открывает: табло — под его сменой. */}
      {!isManager && canDispatch && (
        <View style={styles.section}>
          <Text style={styles.sectionHeading}>{m('monitor.title')}</Text>
          <MonitorTiles />
        </View>
      )}

      {/*
        Табло рейтинга.

        Занимает слот, где в макете была полоса «5 / 6 выполнено». Сущности
        «задача» в системе нет, а соревнование — есть, и оно живёт прямо на
        главной: за ссылкой его никто не открывает.
      */}
      <View style={styles.section}>
        <RatingBoard
          data={rating.data}
          isLoading={rating.isLoading}
          isError={rating.isError}
          onPressAll={() => {
            navigation.navigate('Rating');
          }}
        />
      </View>

      {/*
        Плитки показателей 2×2.

        Числа берутся из `total`, который считает сервер по всей выборке,
        а не по загруженной странице. Пока данных нет — прочерк, а не ноль:
        ноль это утверждение «ничего не назначено», и при обрыве связи он
        читался бы как факт.
      */}
      <View style={styles.tiles}>
        <StatTile
          label={m('home.activeOrders')}
          icon="work"
          value={count(orders.data?.total, orders.isError)}
        />
        <StatTile
          label={m('home.overdue')}
          icon="deadline"
          value={count(overdueCount.data?.total, overdueCount.isError)}
          tone={(overdueCount.data?.total ?? 0) > 0 ? 'danger' : 'neutral'}
        />
        <StatTile
          label={m('home.notifications')}
          icon="notifications"
          value={count(unread.data, unread.isError)}
          tone={(unread.data ?? 0) > 0 ? 'accent' : 'neutral'}
        />
        <StatTile
          label={m('home.closedThisMonth')}
          icon="completed"
          value={count(rating.data?.me?.ordersCount, rating.isError)}
          tone="accent"
        />
      </View>

      <View style={styles.section}>
        <Card>
          <CardTitle
            title={m('home.upcoming')}
            icon="deadline"
            action={
              // Единственный вход на экран «Мои задачи»: он показывает заказы,
              // по которым сотрудник МОЖЕТ что-то сделать прямо сейчас, — это
              // другой вопрос, чем «что горит по срокам» ниже.
              <CardLink
                label={m('home.myTasks')}
                onPress={() => {
                  navigation.navigate('TaskList');
                }}
              />
            }
          />
          {/*
            «Заказов нет» — только по полученному списку.

            Пока список грузится или не загрузился, пустое состояние было бы
            ложью того же рода, что ноль в плитке: плитки выше честно пишут
            прочерк, а карточка под ними утверждала «Активных заказов нет».
          */}
          {orders.data === undefined ? (
            orders.isError ? (
              <ErrorState />
            ) : (
              <Skeleton rows={3} />
            )
          ) : upcoming.length === 0 ? (
            <Empty message={m('home.noActiveOrders')} hint={m('home.noActiveOrdersHint')} />
          ) : (
            <View>
              {upcoming.map((order, index) => {
                const late = isOverdueDate(order.deadline);
                return (
                  /*
                    Строка — вход в заказ, как карточки «Просроченных» ниже.
                    Номер набран зелёным, как ссылка, и читался ссылкой, а
                    нажатие ничего не делало.
                  */
                  <Pressable
                    key={order.id}
                    onPress={() => {
                      navigation.navigate('OrderDetail', { orderId: order.id });
                    }}
                    accessibilityRole="button"
                    style={({ pressed }) => [
                      styles.upcomingRow,
                      index < upcoming.length - 1 ? styles.upcomingDivider : null,
                      pressed ? styles.pressed : null,
                    ]}
                  >
                    <Text style={styles.upcomingNumber}>
                      {order.orderNumber ?? `#${order.id.toString()}`}
                    </Text>
                    {/* Две строки, а не многоточие: статус и есть ответ на вопрос «что с заказом». */}
                    <Text style={styles.upcomingStatus} numberOfLines={2}>
                      {t(ORDER_STATUS_LABELS, order.status)}
                    </Text>
                    {/* Прошедший срок — терракотой, как «просрочен» в карточках ниже: чёрным он читался будущим. */}
                    <Text style={[styles.upcomingDeadline, late ? styles.upcomingLate : null]}>
                      {formatIsoDateShort(order.deadline)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          )}
        </Card>
      </View>

      {overdue.length > 0 && (
        <View style={styles.section}>
          <Text style={styles.sectionHeading}>{m('home.overdueOrders')}</Text>
          {/*
            Промежуток между карточками задаёт стопка, а не карточка: свой
            нижний отступ последней карточки прибавлялся к шагу экрана, и до
            «Ближайших событий» выходило 28 точек вместо общих 16.
          */}
          <View style={styles.overdueList}>
          {overdue.slice(0, 5).map((order) => (
            <OrderCard
              key={order.id}
              orderNumber={order.orderNumber ?? `#${order.id.toString()}`}
              clientName={order.clientName}
              clientPhone={order.clientPhone}
              status={order.status}
              priority={order.priority}
              deadline={order.deadline}
              workPrice={order.workPrice}
              remaining={order.remainingPayment}
              installationAt={order.installationAt}
              onPress={() => {
                navigation.navigate('OrderDetail', { orderId: order.id });
              }}
            />
          ))}
          </View>
        </View>
      )}

      {/*
        Дни рождения — в самом низу, по решению владельца.

        Место выбрано верно: экран открывают ради смены и заказов, и
        поздравления не должны их оттеснять. Но и прятать их некуда — до
        низа доходят, а рядом с просроченными заказами карточка с лицами
        читается как передышка.
      */}
      <View style={styles.section}>
        {/*
          Не загрузилось — так и пишем. Пустой массив вместо ошибки рисовал
          три пустых места «+ Мероприятие», то есть «событий нет», а это
          неправда: их просто не удалось получить.
        */}
        {events.data === undefined && events.isError ? (
          <Card>
            <CardTitle title={m('events.title')} icon="calendar" />
            <ErrorState />
          </Card>
        ) : (
          <EventsBoard
            events={events.data ?? []}
            isLoading={events.isLoading}
            onShowAll={() => {
              navigation.navigate('Events');
            }}
          />
        )}
      </View>
    </ScrollView>
  );
}

/* -------------------------------------------------------------------------- */

/** Час по Ташкенту: один форматтер на модуль, а не новый на каждый рендер. */
const WORKSHOP_HOUR = new Intl.DateTimeFormat('en-US', {
  timeZone: WORKSHOP_TIME_ZONE,
  hour: 'numeric',
  hourCycle: 'h23',
});

/**
 * Приветствие по времени суток.
 *
 * Час — по Ташкенту и по часам сервера, а не телефона: «Доброе утро» в
 * восемь вечера — мелочь, которая сразу читается как неработающее
 * приложение, а у телефона с чужим поясом или сбитыми часами она была.
 */
function greeting(): MessageKey {
  // Час — частью формата, а не разбором строки: «9 PM» превратился бы в NaN.
  const part = WORKSHOP_HOUR.formatToParts(serverNow()).find((entry) => entry.type === 'hour');
  const parsed = Number(part?.value);
  const hour = Number.isFinite(parsed) ? parsed % 24 : new Date().getHours();

  if (hour < 6) return 'home.greetingNight';
  if (hour < 12) return 'home.greetingMorning';
  if (hour < 18) return 'home.greetingDay';

  return 'home.greetingEvening';
}

/**
 * Имя из ФИО.
 *
 * Берётся ВТОРОЕ слово, потому что в базе порядок «Фамилия Имя». Это не
 * догадка: штат перенесён из кадрового файла мастерской, где столбцы так и
 * называются — `Familya`, затем `Ism`, — и записи выглядят как «Oktamova
 * Aziza», «Rustamov Muzaffar».
 *
 * Раньше бралось первое слово: демо-данные были записаны наоборот («Малика
 * Юсупова»), и по ним казалось, что имя идёт первым. С приходом настоящих
 * сотрудников приложение начало здороваться по фамилии — «Доброй ночи,
 * Oktamova!».
 *
 * Одно слово в ФИО — берём его: у человека без фамилии в базе имя всё
 * равно единственное, что есть.
 */
function firstName(fullName: string): string | null {
  const parts = fullName
    .trim()
    .split(/\s+/)
    .filter((part) => part.length > 0);

  // Пустое ФИО в базе технически возможно, а приветствие «Доброе утро, !»
  // выглядит как сбой. `null` — и экран подставит нейтральное обращение.
  return parts[1] ?? parts[0] ?? null;
}

/**
 * Число для плитки.
 *
 * Пока данных нет и при ошибке — прочерк. Ноль здесь был бы утверждением
 * («заказов в работе нет»), которое при обрыве связи оказывается ложью:
 * четыре нуля на первом экране читаются как «мне ничего не назначили».
 */
function count(value: number | undefined, isError: boolean): string {
  if (isError || value === undefined) return '—';

  return value.toString();
}

/** Время в формате `08:00`. */
function timeOf(value: string | Date): string {
  return formatTime(value);
}

/**
 * Инициалы для аватара в шапке: «Юсупова Малика» → «ЮМ».
 *
 * Фотографии может не быть вовсе, а пустой круг в шапке читается как
 * сломавшаяся картинка. Инициалы — честная замена.
 */
function initials(fullName: string): string {
  const parts = fullName
    .trim()
    .split(/\s+/)
    .filter((part) => part.length > 0);
  const letters = parts.slice(0, 2).map((part) => (part[0] ?? '').toUpperCase());

  return letters.join('') === '' ? '—' : letters.join('');
}

function StatTile({
  label,
  icon,
  value,
  tone = 'neutral',
}: {
  readonly label: string;
  readonly icon: IconName;
  readonly value: string;
  readonly tone?: 'neutral' | 'danger' | 'accent';
}): ReactElement {
  const color =
    tone === 'danger' ? colors.danger : tone === 'accent' ? colors.accent : colors.textPrimary;
  // Плитка иконки тонируется в тон значения: терракотовая у «Просрочено»,
  // зелёная у остальных — как в макете «Хвоя UI».
  const chipBg = tone === 'danger' ? colors.dangerSoft : colors.accentSoft;
  const chipFg = tone === 'danger' ? colors.danger : colors.accent;

  return (
    <Card style={styles.tile}>
      <View style={[styles.tileIcon, { backgroundColor: chipBg }]}>
        <Icon name={icon} size={17} color={chipFg} />
      </View>
      <Text style={[styles.tileValue, { color }]}>{value}</Text>
      <Text style={styles.tileLabel} numberOfLines={2}>
        {label}
      </Text>
    </Card>
  );
}

/* -------------------------------------------------------------------------- */

/**
 * Сводка по цеху для руководителя.
 *
 * Три числа, а не двенадцать: заказы в работе, люди на смене и выручка за
 * месяц. Полный дашборд с динамикой по неделям — работа для большого
 * экрана; здесь нужен ответ на утренний вопрос «всё ли идёт», а не разбор.
 *
 * Просроченные вынесены отдельной строкой и красным: это единственное в
 * сводке, что требует действия сегодня.
 */
/** Сколько имён видно сразу; остальные — за «Ещё N». */
const ON_SHIFT_PREVIEW = 5;

function WorkshopSummary(): ReactElement {
  const { m } = useLocale();
  const dashboard = trpc.reports.dashboard.useQuery({});
  /* Кто именно на смене: цифра «2 чел.» без имён не отвечала на вопрос владельца «кто они?». */
  const onShift = trpc.shifts.openNow.useQuery();
  // В полную смену это шестнадцать строк, и карточка вытесняла кассу за экран.
  const [allShown, setAllShown] = useState(false);
  const shiftRows = onShift.data ?? [];
  const hidden = allShown ? 0 : Math.max(0, shiftRows.length - ON_SHIFT_PREVIEW);

  if (dashboard.data === undefined) {
    return (
      <CardPlaceholder
        title={m('home.workshopToday')}
        icon="branch"
        isError={dashboard.isError}
        rows={3}
      />
    );
  }

  const { data } = dashboard;
  const attention = data.productionStages.reduce((sum, stage) => sum + stage.count, 0);

  return (
    <Card>
      <CardTitle title={m('home.workshopToday')} icon="branch" />

      <Row label={m('home.ordersInWork')} value={data.activeOrders.toString()} />
      <Row label={m('home.onShift')} value={m('home.people', { n: data.employeesOnShift })} />
      {shiftRows.slice(0, shiftRows.length - hidden).map((row) => {
        const clock = (value: Date | string): string => formatTime(value);
        const left = row.endedAt !== null;
        return (
          <View key={`${row.userId.toString()}-${String(row.startedAt)}`} style={styles.onShiftRow}>
            <Text style={[styles.onShiftName, left ? styles.onShiftLeft : null]} numberOfLines={1}>
              {row.fullName}
              {row.onTrip ? ` · ${m('home.onTrip')}` : row.onBreak ? ` · ${m('home.onBreak')}` : ''}
              {row.autoClosed ? ` · ${m('home.autoClosed')}` : ''}
            </Text>
            <Text style={[styles.onShiftTime, left ? styles.onShiftLeft : null]}>
              {left
                ? `${clock(row.startedAt)} – ${clock(row.endedAt as Date)}`
                : m('home.since', { time: clock(row.startedAt) })}
            </Text>
          </View>
        );
      })}
      {(hidden > 0 || allShown) && (
        /*
          Настоящая цель в 44 точки, а не строка в 20 с `hitSlop`: в браузере
          `hitSlop` не работает, и «Ещё 11» ловилась пальцем через раз.
        */
        <Pressable
          onPress={() => {
            setAllShown((value) => !value);
          }}
          accessibilityRole="button"
          style={({ pressed }) => [styles.onShiftMore, pressed ? styles.pressed : null]}
        >
          <Text style={styles.onShiftMoreText}>
            {hidden > 0 ? m('manage.more', { n: hidden }) : m('stock.collapse')}
          </Text>
        </Pressable>
      )}
      <Row label={m('home.inProduction')} value={attention.toString()} />
    </Card>
  );
}

/**
 * Выручка — сегодня, с понедельника и с первого числа.
 *
 * Одно число на всю систему (`reports.revenue`): все деньги от клиентов
 * любым способом, где бы они ни лежали — на руках, в кассе или на счёте, —
 * минус возвраты. Раньше «выручкой за месяц» здесь была сумма закрытых
 * заказов: без готовых штор, витрины и предоплат, и с кассой она не
 * сходилась. С какого дня считается неделя и месяц — написано в строке.
 */
function RevenueCard(): ReactElement {
  const { m, money } = useLocale();
  const revenue = trpc.reports.revenue.useQuery({});

  /*
    Текст ошибки — свой, а не из ответа. При обрыве связи пакетный запрос
    получает одну ошибку на всех, и остальным процедурам пакета достаётся
    служебное английское «Missing result» — его и показывала карточка.
  */
  if (revenue.isError) {
    return <CardPlaceholder title={m('home.revenue')} icon="paid" isError rows={3} />;
  }
  if (revenue.data === undefined) {
    return <CardPlaceholder title={m('home.revenue')} icon="paid" isError={false} rows={3} />;
  }
  const { today, week, month } = revenue.data;

  return (
    <Card>
      <CardTitle title={m('home.revenue')} icon="paid" />
      <Row label={m('home.revenueTodayRow')} value={money(today.net)} />
      <Row
        label={m('home.revenueWeek', { date: formatIsoDateShort(week.since) })}
        value={money(week.net)}
      />
      <Row
        label={m('home.revenueMonthSince', { date: formatIsoDateShort(month.since) })}
        value={money(month.net)}
      />
      {month.refunds > 0 && (
        <Text style={styles.revenueNote}>{m('home.revenueRefunds', { sum: money(month.refunds) })}</Text>
      )}
      <Text style={styles.revenueNote}>{m('home.revenueNote')}</Text>
    </Card>
  );
}

/**
 * Деньги за сегодня — своей карточкой, не строками в «Цехе сегодня».
 *
 * Заказы, люди и производство — про работу; выручка и касса — про деньги.
 * Выручка — карточкой выше; здесь — где деньги лежат: в кассе, на счёте,
 * на руках. Полный разбор по источникам и сдачам — за «Подробнее», в кассе
 * дня.
 */
function CashTodayCard(): ReactElement {
  const { t, m, money } = useLocale();
  const navigation = useNavigation();
  const day = useToday();
  const today = trpc.payments.summary.useQuery({ day });
  const onHands = trpc.payments.onHands.useQuery();

  // Не загрузилась — так и говорим: пропавшая карточка читалась как «денег нет».
  if (today.isError) {
    return <CardPlaceholder title={m('home.cashToday')} icon="paid" isError rows={3} />;
  }
  if (today.data === undefined) {
    return <CardPlaceholder title={m('home.cashToday')} icon="paid" isError={false} rows={3} />;
  }
  const byUser = onHands.data?.byUser ?? [];
  const onHandsTotal = byUser.reduce((sum, row) => sum + parseMoney(row.onHands), 0);

  return (
    <Card>
      <CardTitle
        title={m('home.cashToday')}
        icon="paid"
        action={
          /*
            Общая ссылка шапки, как «Подробнее» у рейтинга ниже: цель 44
            точки. Своя подпись с `hitSlop` была целью 72×18 — в браузере
            `hitSlop` не работает вовсе, — и на одном экране одна и та же
            ссылка выходила двух размеров.
          */
          <CardLink
            label={m('rating.more')}
            accessibilityLabel={`${m('home.cashToday')}: ${m('rating.more')}`}
            onPress={() => {
              navigation.navigate('CashDesk');
            }}
          />
        }
      />
      <Row label={m('cashDay.inKassa')} value={money(today.data.balance.cash.total)} />
      {/* Безнал — выручка сегодняшнего дня по способам (минус возвраты), не накопленный остаток. */}
      {CASHLESS_METHODS.map((method) => (
        <Row
          key={method}
          label={t(PAYMENT_METHOD_LABELS, method)}
          value={money(today.data.byMethod[method] - today.data.refundsByMethod[method])}
        />
      ))}
      <Row
        label={
          byUser.length === 0
            ? m('cashDay.onHands')
            : `${m('cashDay.onHands')} · ${m('cashDay.onHandsWho', {
                n: byUser.length,
                who: plural(byUser.length, PLURAL_EMPLOYEES_GENITIVE),
              })}`
        }
        value={money(onHandsTotal)}
        valueColor={onHandsTotal > 0 ? colors.warning : undefined}
      />
    </Card>
  );
}

/**
 * Терминал — чеки, пробитые сегодня: сотрудник, сумма, время.
 *
 * Владелец хочет видеть их с главной, не заходя в кассу: это задание
 * продавцов на день, и вечером вопрос «пробили ли три» — такой же, как
 * «сколько в кассе». За «Подробнее» — те же чеки с фото.
 */
function TerminalTodayCard(): ReactElement {
  const { m, money } = useLocale();
  const navigation = useNavigation();
  const today = trpc.terminalChecks.today.useQuery();

  if (today.data === undefined) {
    return (
      <CardPlaceholder title={m('terminal.home')} icon="paid" isError={today.isError} rows={3} />
    );
  }
  const { count, target, rows, summary } = today.data;

  return (
    <Card>
      <CardTitle
        title={m('terminal.home')}
        icon="paid"
        action={
          <CardLink
            label={m('rating.more')}
            accessibilityLabel={`${m('terminal.home')}: ${m('rating.more')}`}
            onPress={() => {
              navigation.navigate('TerminalChecks');
            }}
          />
        }
      />
      <Row
        label={m('terminal.progress', { n: count, target })}
        value={
          count >= target ? m('terminal.done') : m('terminal.remaining', { n: target - count })
        }
        valueColor={count >= target ? colors.positive : colors.warning}
      />
      {rows.length === 0 ? (
        <Empty message={m('terminal.homeEmpty')} />
      ) : (
        /*
          Чек — две строки: «кто и когда», под ней «чем и сколько».

          В одну строку имя, значок, сумма и время не помещались: имя
          ужималось до «Фару…», а значки вставали каждый на своём месте —
          ширина имени зависела от суммы справа. Во второй строке значок
          всегда стоит у левого края, а сумма у правого, и обе колонки
          читаются сверху вниз.
        */
        rows.map((row) => (
          <View key={row.id} style={styles.terminalRow}>
            <View style={styles.terminalLine}>
              <Text style={styles.terminalName}>{row.fullName}</Text>
              <Text style={styles.terminalTime}>{formatTime(row.createdAt)}</Text>
            </View>
            <View style={styles.terminalLine}>
              <PayTypeBadge type={row.payType} />
              <Text style={styles.terminalAmount}>{money(parseMoney(row.amount))}</Text>
            </View>
          </View>
        ))
      )}
      {summary != null && summary.count > 0 && (
        <TerminalDaySummary summary={summary} title={m('terminal.todayTotal')} />
      )}
    </Card>
  );
}

/**
 * Месяц — отдельной карточкой, не хвостом «Цеха сегодня».

 * В одной карточке «выручка сегодня» и «выручка за месяц» стояли через
 * строку и читались как одно число дважды; владелец попросил развести.
 * Здесь месяц — то, что копится: выручка и маржа.
 */
function MonthCard(): ReactElement {
  const { m } = useLocale();
  const dashboard = trpc.reports.dashboard.useQuery({});
  /*
    Деньги отдельным запросом: выручку за месяц дашборд знает, а
    себестоимость и маржу считает только `reports.finance` — по закупкам,
    списанным на закрытые заказы. Без них выручка отвечала бы лишь на
    половину вопроса.
  */
  const now = new Date();
  const finance = trpc.reports.finance.useQuery({
    year: now.getFullYear(),
    month: now.getMonth() + 1,
  });

  if (dashboard.data === undefined) {
    return (
      <CardPlaceholder title={m('home.month')} icon="calendar" isError={dashboard.isError} rows={2} />
    );
  }
  const { data } = dashboard;

  return (
    <Card>
      <CardTitle title={m('home.month')} icon="calendar" />
      {/*
        Не «Выручка»: это сумма работ заказов, закрытых в этом месяце, —
        основа маржи ниже. Выручка (деньги) — в карточке «Выручка» выше.
      */}
      <Row label={m('home.completedValue')} value={data.revenueThisMonthFormatted} />

      {/*
        Маржа рядом с выручкой, а не вместо неё: выручка говорит, сколько
        сделали, маржа — сколько на этом осталось. Процент нужен потому, что
        одна и та же сумма при разной выручке означает разное.

        Себестоимость отдельной строкой не показана: на первом экране важен
        итог, а разбор по закупкам живёт в карточке конкретного заказа.
      */}
      {finance.data !== undefined && (
        <Row
          label={m('home.margin')}
          value={
            finance.data.marginPercent === null
              ? finance.data.marginFormatted
              : `${finance.data.marginFormatted} · ${finance.data.marginPercent.toString()} %`
          }
          valueColor={finance.data.marginMinor < 0 ? colors.danger : colors.textPrimary}
        />
      )}
    </Card>
  );
}

/**
 * Карточка руководителя, пока данных нет: заголовок и заглушка или ошибка.
 *
 * Раньше такие карточки на время загрузки возвращали `null`. Обёртка с
 * отступом оставалась, и пустые обёртки складывались в дыру в 48–80 px
 * между «Табло» и «Рейтингом», а потом карточки появлялись разом и
 * сдвигали экран. При ошибке «Терминал» и «За месяц» исчезали молча — и
 * пропажа читалась как «чеков нет».
 *
 * Заголовок рисуется сразу: место карточки и её смысл видны до ответа
 * сервера, приезжают только цифры.
 */
function CardPlaceholder({
  title,
  icon,
  isError,
  rows,
}: {
  readonly title: string;
  readonly icon: IconName;
  readonly isError: boolean;
  readonly rows: number;
}): ReactElement {
  return (
    <Card>
      <CardTitle title={title} icon={icon} />
      {isError ? <ErrorState /> : <Skeleton rows={rows} />}
    </Card>
  );
}

// eslint-disable-next-line @typescript-eslint/no-require-imports
const LOGO = require('../../assets/logo.png') as number;

const styles = StyleSheet.create({
  heroLogo: {
    width: 44,
    height: 28,
    // Без перекраски — файл и так белый, как на входе; латунный владелец попросил убрать.
    marginBottom: spacing.sm,
  },
  onShiftRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingLeft: spacing.md,
    paddingVertical: 2,
  },
  onShiftName: {
    ...typography.footnote,
    color: colors.textSecondary,
    flex: 1,
  },
  onShiftTime: {
    ...typography.footnote,
    color: colors.textMuted,
  },
  onShiftLeft: {
    opacity: opacity.disabled,
  },
  onShiftMore: {
    alignSelf: 'flex-start',
    minHeight: sizes.touchTarget,
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
  },
  onShiftMoreText: {
    ...typography.footnote,
    fontFamily: fonts.semibold,
    color: colors.accent,
  },
  terminalRow: {
    gap: spacing.xs,
    paddingVertical: spacing.sm,
    borderTopWidth: hairline,
    borderTopColor: colors.border,
  },
  terminalLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  terminalName: {
    ...typography.body,
    color: colors.textPrimary,
    // Имя переносится, а не обрезается: кто пробил чек — главное в строке.
    flexShrink: 1,
    minWidth: 0,
  },
  terminalAmount: {
    ...typography.value,
    color: colors.textPrimary,
    // Значок может отсутствовать (старый чек) — сумма всё равно у правого края.
    marginLeft: 'auto',
    fontVariant: ['tabular-nums'],
  },
  terminalTime: {
    ...typography.caption,
    color: colors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  revenueNote: {
    ...typography.footnote,
    color: colors.textMuted,
    marginTop: spacing.sm,
  },
  content: {
    paddingBottom: tabBarSpace,
    gap: spacing.lg,
  },
  hero: {
    backgroundColor: colors.header,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    // Нижний отступ большой намеренно: на подложку заезжает карточка смены.
    paddingBottom: spacing.xl + spacing.lg,
    // Тот же радиус, что у карточек, — без собственного «почти такого же» числа.
    borderBottomLeftRadius: radius.lg,
    borderBottomRightRadius: radius.lg,
  },
  heroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  heroText: {
    flex: 1,
    minWidth: 0,
  },
  heroGreeting: {
    ...typography.body,
    color: colors.headerText,
    opacity: opacity.pressed,
  },
  heroName: {
    // Ступень шкалы, а не 27 «между» ступенями: приветствие и есть `largeTitle`.
    ...typography.largeTitle,
    color: colors.headerText,
    marginTop: 2,
  },
  avatar: {
    // Фото — и кнопка профиля: размер цели нажатия, не меньше.
    width: sizes.touchTarget,
    height: sizes.touchTarget,
    borderRadius: radius.pill,
    backgroundColor: colors.headerRaised,
    /*
      Кольцо — хвойное, а не белое. Портреты сняты на светлом фоне, и белая
      обводка сливалась с фоном снимка в одно светлое пятно на тёмной шапке:
      владелец показал крупным планом. Зелёное кольцо отделяет фото от шапки
      и само в ней растворяется.
    */
    borderWidth: 2,
    borderColor: colors.headerRaised,
    alignItems: 'center',
    justifyContent: 'center',
    // Обрезает фото по кругу — без этого снимок торчал бы за рамкой углами.
    overflow: 'hidden',
  },
  avatarPressed: {
    opacity: opacity.pressed,
  },
  avatarText: {
    fontFamily: fonts.extrabold,
    color: colors.headerText,
    fontSize: 14,
    fontWeight: '800',
  },
  overlap: {
    paddingHorizontal: spacing.lg,
    // Ровно столько, чтобы карточка легла на хвойную подложку. Снизу —
    // общий шаг экрана: отрицательный нижний отступ оставлял под первой
    // карточкой 8 px вместо 16, и заголовок «Табло» прилипал к ней.
    marginTop: -(spacing.xl + spacing.sm),
  },
  shiftHint: {
    ...typography.caption,
    color: colors.textMuted,
  },
  pressed: {
    opacity: opacity.pressed,
  },
  section: {
    paddingHorizontal: spacing.lg,
  },
  overdueList: {
    gap: ORDER_CARD_GAP,
  },
  tiles: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
  },
  tile: {
    /**
     * Две в ряд.
     *
     * Базовая ширина заведомо МЕНЬШЕ половины, а добор до края делает
     * `flexGrow`. Было `48%`: вместе с промежутком в 12 px это 96 % ширины
     * плюс 12 px, то есть больше строки — на экране 320 px плитки
     * переставали помещаться по две и вставали в столбик.
     *
     * Проценты и фиксированный промежуток в одной строке складывать нельзя:
     * они меряются в разных единицах, и равенство держится только на той
     * ширине, на которой смотрели.
     */
    flexBasis: '40%',
    flexGrow: 1,
    paddingVertical: spacing.lg,
  },
  tileIcon: {
    width: 34,
    height: 34,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.sm,
  },
  tileValue: {
    ...typography.largeTitle,
    /**
     * Табличные цифры.
     *
     * Четыре плитки стоят сеткой 2×2, и числа в них читаются как колонка.
     * В пропорциональном начертании единица уже остальных цифр, поэтому
     * «11» и «14» получают разную ширину, и вторая строка съезжает
     * относительно первой на глаз заметно.
     */
    fontVariant: ['tabular-nums'],
  },
  tileLabel: {
    ...typography.caption,
    color: colors.textMuted,
  },
  upcomingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    // Промежуток между всеми тремя колонками: обрезанный статус упирался в дату вплотную.
    gap: spacing.md,
    minHeight: sizes.touchTarget,
    paddingVertical: spacing.md,
  },
  /* Волосяная линия и без черты под последней строкой — как в «Рейтинге»: там её дублирует край карточки. */
  upcomingDivider: {
    borderBottomWidth: hairline,
    borderBottomColor: colors.border,
  },
  upcomingNumber: {
    ...typography.value,
    color: colors.accent,
    /*
      Табличные цифры: номера одного формата («DH-000499») получают
      одинаковую ширину, и колонка статусов начинается на одной вертикали.
      В пропорциональном начертании она гуляла на 3–5 px от строки к строке.
    */
    fontVariant: ['tabular-nums'],
  },
  upcomingStatus: {
    ...typography.caption,
    color: colors.textSecondary,
    flex: 1,
    minWidth: 0,
  },
  upcomingDeadline: {
    ...typography.caption,
    fontFamily: fonts.semibold,
    color: colors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  upcomingLate: {
    color: colors.danger,
  },
  sectionHeading: {
    ...typography.sectionTitle,
    color: colors.textPrimary,
    marginBottom: spacing.md,
  },
});
