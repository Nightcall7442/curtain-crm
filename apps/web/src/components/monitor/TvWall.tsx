'use client';

import {
  fitStatusLanes,
  formatIsoDateShort,
  isoWeekdayOf,
  LIVE_STATUS_LABELS,
  LiveStatus,
  MonitorGroup,
  monthName,
  monthNameGenitive,
  QUEUE_STATUS_LABELS,
  QueueStatus,
  shortName,
  sortPeople,
  WALL_LANE_LABELS,
  WALL_LANES,
  WALL_TILE_RATIO,
  wallLaneOf,
  weekdayName,
  WORKSHOP_TIME_ZONE,
  workshopToday,
  type Locale,
  type MonitorGroup as MonitorGroupName,
  type QueueStatus as QueueStatusName,
  type WallLane,
} from '@curtain-crm/shared';
import { Crown, PackageCheck, Ruler, Scissors, ShieldCheck, Truck } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';

import type { RouterOutputs } from '@/lib/trpc';
import { cn, formatNumber } from '@/lib/utils';

import { PersonPhoto } from './PersonPhoto';
import { TV_TEXT, type TvText } from './tvLabels';

/**
 * ТВ «всё сразу».
 *
 * Заказчик (переписка 25.10): «все должны быть видны: швеи по статусам,
 * установщики по статусам; справа — контроль качества, очередь с
 * исполнителями; рядом — очередь на карнизы: номер заказа, исполнитель,
 * статус». Ротации групп и листания нет: экран один, и на нём весь цех.
 *
 * Экран рисуется на холсте шириной 1920 и целиком масштабируется под
 * телевизор (`WallCanvas`). Браузер ТВ с матрицей Full HD часто сообщает
 * странице 960×540, 4K — 1920 или 3840: пока размеры считались от ширины
 * окна с нижними пределами в пикселях, на каждом из них раскладка была своя
 * — подписи наезжали, очередь сжималась до одной строки. Теперь она одна.
 *
 * Читают с нескольких метров, поэтому на холсте нет текста мельче
 * `MIN_FONT`; плитки людей подбирает `fitStatusLanes`.
 */

/** Снимок группы: и `display.board` по ссылке, и `monitor.board` руководителя. */
export type TvBoardData = Omit<RouterOutputs['display']['board'], 'link'>;
type TvPerson = TvBoardData['people'][number];
type TvQueueList = NonNullable<RouterOutputs['display']['queues']['qc']>;
type TvQueueItem = TvQueueList['items'][number];

export interface TvWallQueues {
  /** `null` — очередь на этом экране не показывается (группа выключена). */
  readonly qc: TvQueueList | null;
  readonly cornice: TvQueueList | null;
}

export interface TvWallGroup {
  readonly group: MonitorGroupName;
  /** `null` — снимок ещё грузится. */
  readonly board: TvBoardData | null;
}

/** Выше этого портрет превращается в столб. */
const WALL_TILE_STRETCH = 1.9;

/** Время на ТВ — всегда ташкентское: часовой пояс самого телевизора никто не настраивал. */
const tvTime = (at: Date | number): string =>
  new Intl.DateTimeFormat('ru-RU', { timeZone: WORKSHOP_TIME_ZONE, hour: '2-digit', minute: '2-digit' }).format(at);

function tvDate(now: number, locale: Locale): string {
  const { year, month, day } = workshopToday(new Date(now));
  const weekday = weekdayName(isoWeekdayOf(new Date(Date.UTC(year, month - 1, day))), locale).toLowerCase();
  return locale === 'uz'
    ? `${weekday}, ${day.toString()}-${monthNameGenitive(month, locale)}`
    : `${weekday}, ${day.toString()} ${monthNameGenitive(month, locale)}`;
}

/** Ширина холста: все размеры в этом файле — в его пикселях. */
const CANVAS_WIDTH = 1920;
/** Мельче на стене не прочесть; исключение — инициалы в маленьких кругах вместо фото. */
const MIN_FONT = 18;

/**
 * Холст 1920 точек шириной, растянутый под экран.
 *
 * Высота — по пропорциям экрана, поэтому полей нет ни на 16:9, ни на
 * мониторе 16:10. До первого замера ничего не рисуем: кадр в чужом масштабе
 * мигнул бы при каждой плановой перезагрузке.
 */
function WallCanvas({ children }: { readonly children: ReactNode }): ReactElement {
  const [ref, screen] = useSize();
  const scale = screen.width / CANVAS_WIDTH;
  return (
    <div ref={ref} className="absolute left-0 top-0 h-full w-full overflow-hidden">
      {scale > 0 && (
        <div
          className="wall-col flex flex-col gap-[20px] px-[40px] py-[28px]"
          style={{
            width: CANVAS_WIDTH,
            height: screen.height / scale,
            transform: `scale(${scale.toString()})`,
            transformOrigin: '0 0',
          }}
        >
          {children}
        </div>
      )}
    </div>
  );
}

/** Секундный такт для часов, «обновлено N с назад» и «ждёт 40 мин». */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => {
      window.clearInterval(timer);
    };
  }, []);
  return now;
}

/** Размер области: раскладку плиток и длину очередей считает экран сам. */
function useSize(): [React.RefObject<HTMLDivElement | null>, { width: number; height: number }] {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const element = ref.current;
    if (element === null) return undefined;
    const observer = new ResizeObserver(([entry]) => {
      if (entry !== undefined) setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);
  return [ref, size];
}

/* -------------------------------------------------------------------------- */
/*                                 Цвета полос                                */
/* -------------------------------------------------------------------------- */

/** Цвет полосы — цвет статуса, как на табло в панели: выезд — цветом этапа «Установка». */
const LANE_STYLE: Readonly<Record<WallLane, { dot: string; text: string; ring: string; tint: string }>> = {
  working: {
    dot: 'bg-positive',
    text: 'text-positive',
    ring: 'wall-breathe shadow-[inset_0_0_0_3px_rgb(var(--positive)/1)]',
    tint: 'from-positive/[0.16]',
  },
  trip: {
    dot: 'bg-stage-installation',
    text: 'text-stage-installation',
    ring: 'shadow-[inset_0_0_0_3px_rgb(var(--stage-installation)/0.85)]',
    tint: 'from-stage-installation/[0.16]',
  },
  break: {
    dot: 'bg-warning',
    text: 'text-warning',
    ring: 'shadow-[inset_0_0_0_3px_rgb(var(--warning)/0.85)]',
    tint: 'from-warning/[0.14]',
  },
  idle: {
    dot: 'bg-info',
    text: 'text-info',
    ring: 'shadow-[inset_0_0_0_3px_rgb(var(--info)/0.7)]',
    tint: 'from-info/[0.12]',
  },
  off: {
    dot: 'bg-muted',
    text: 'text-muted',
    ring: 'shadow-[inset_0_0_0_1px_rgb(var(--border-subtle)/1)]',
    tint: 'from-ink/[0.05]',
  },
};

const QUEUE_STYLE: Readonly<Record<QueueStatusName, string>> = {
  [QueueStatus.SEWN]: 'border-stage-sewing/40 bg-stage-sewing/15 text-stage-sewing',
  [QueueStatus.CHECKING]: 'border-stage-qc/40 bg-stage-qc/15 text-stage-qc',
  [QueueStatus.FAILED]: 'border-danger/40 bg-danger/15 text-danger',
  [QueueStatus.WAITING]: 'border-warning/40 bg-warning/15 text-warning',
  [QueueStatus.TAKEN]: 'border-positive/40 bg-positive/15 text-positive',
};

/* -------------------------------------------------------------------------- */
/*                                   Шапка                                    */
/* -------------------------------------------------------------------------- */

function Stat({ value, unit, label, accent }: {
  readonly value: string;
  readonly unit?: string;
  readonly label: string;
  readonly accent?: string;
}): ReactElement {
  return (
    <div className="min-w-0 border-l border-ink/10 pl-[19px]">
      <p className="whitespace-nowrap font-bold tabular-nums leading-none text-primary">
        <span className={cn('text-[46px]', accent)}>{value}</span>
        {unit !== undefined && <span className="ml-[6px] text-[22px] font-medium text-secondary">{unit}</span>}
      </p>
      <p className="mt-[7px] whitespace-nowrap text-[20px] text-secondary">{label}</p>
    </div>
  );
}

function WallHeader({
  groups,
  branchName,
  lastSuccessAt,
  stale,
  locale,
  text,
}: {
  readonly groups: readonly TvWallGroup[];
  readonly branchName: string | null;
  readonly lastSuccessAt: Date | null;
  readonly stale: boolean;
  readonly locale: Locale;
  readonly text: TvText;
}): ReactElement {
  const now = useNow();
  const offline = stale && lastSuccessAt !== null;
  const seconds = lastSuccessAt === null ? 0 : Math.max(0, Math.round((now - lastSuccessAt.getTime()) / 1000));
  const live = [
    lastSuccessAt === null ? text.connecting : offline ? text.offline : text.online,
    branchName ?? text.allBranches,
    lastSuccessAt === null ? null : offline ? text.dataFrom(tvTime(lastSuccessAt)) : text.updatedAgo(seconds),
  ].filter((part) => part !== null);

  const boards = groups.map((entry) => entry.board).filter((board): board is TvBoardData => board !== null);
  const onShift = boards.reduce((sum, board) => sum + board.summary.onShift, 0);
  const headcount = boards.reduce((sum, board) => sum + board.summary.headcount, 0);
  const workshop = groups.find((entry) => entry.group === MonitorGroup.WORKSHOP)?.board ?? null;
  const installation = groups.find((entry) => entry.group === MonitorGroup.INSTALLATION)?.board ?? null;

  return (
    <header className="wall-row flex items-center gap-[31px]">
      <div className="wall-row flex shrink-0 items-center gap-[15px]">
        <span className="grid h-[65px] w-[65px] place-items-center rounded-[24%] bg-accent text-[24px] font-extrabold text-on-accent shadow-[inset_0_1px_0_rgb(255_255_255/0.35)]">
          DH
        </span>
        <div className="leading-tight">
          <p className="text-[20px] font-bold tracking-[0.2em] text-primary">DESIGN HOUSE</p>
          <p className="text-[18px] tracking-[0.2em] text-muted">PARDA BOZOR</p>
        </div>
      </div>
      <span aria-hidden className="w-px self-stretch bg-ink/10" />
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-[46px] font-bold leading-none tracking-tight text-primary">{text.wallTitle}</h1>
        <p className="wall-row mt-[10px] flex items-center gap-[10px] text-[20px] text-secondary">
          <span
            aria-hidden
            className={cn(
              'h-[0.6em] w-[0.6em] shrink-0 rounded-full',
              offline ? 'bg-danger' : lastSuccessAt === null ? 'bg-muted' : 'bg-positive',
            )}
          />
          <span className={cn('truncate', offline && 'font-semibold text-danger')}>{live.join(' · ')}</span>
        </p>
      </div>
      <div className="wall-row flex shrink-0 items-center gap-[26px]">
        {boards.length > 0 && <Stat value={text.of(onShift, headcount)} label={text.onShift} accent="text-positive" />}
        {workshop !== null && (
          <Stat value={formatNumber(workshop.summary.monthTotal, 0)} unit={text.unit[workshop.unit]} label={text.sewnMonth} />
        )}
        {installation !== null && (
          <Stat value={formatNumber(installation.summary.monthTotal, 0)} unit={text.unit[installation.unit]} label={text.installedMonth} />
        )}
      </div>
      <span aria-hidden className="w-px self-stretch bg-ink/10" />
      <div className="shrink-0 text-right">
        <p className="text-[81px] font-bold tabular-nums leading-none tracking-tight text-primary">{tvTime(now)}</p>
        <p className="mt-[8px] text-[24px] text-secondary">{tvDate(now, locale)}</p>
      </div>
    </header>
  );
}

/* -------------------------------------------------------------------------- */
/*                                   Плитка                                   */
/* -------------------------------------------------------------------------- */

/** Строка под именем, когда заказа в руках нет: до какого времени перерыв или почему никого. */
function tileLine(
  person: TvPerson,
  lane: WallLane,
  group: MonitorGroupName,
  locale: Locale,
  text: TvText,
  compact: boolean,
): string | null {
  // В узкой плитке — только время: статус уже написан над полосой.
  if (lane === 'trip' && person.statusSince !== null) {
    return (compact ? text.since : text.tripSince)(tvTime(person.statusSince));
  }
  if (lane === 'break' && person.statusUntil !== null) {
    return (compact ? text.until : text.breakUntil)(tvTime(person.statusUntil));
  }
  if (lane === 'idle') {
    if (group === MonitorGroup.WORKSHOP && person.workstation !== null) return text.workstation(person.workstation);
    return compact ? null : text.noWork;
  }
  if (person.status === LiveStatus.FINISHED && person.statusSince !== null) return text.finishedAt(tvTime(person.statusSince));
  return LIVE_STATUS_LABELS[locale][person.status];
}

/** Уже этого состав заказа и инициал в плитку не входят — остаются номер и фамилия. */
const COMPACT_TILE = 160;

/**
 * Плитка человека: имя, что в руках, выработка за месяц.
 *
 * Номер заказа и состав — отдельными строками: в одной состав обрезался на
 * втором слове. «Просрочен» — под номером заказа, к которому относится, а не
 * поверх фото, где он закрывал выработку.
 */
function WallTile({
  person,
  lane,
  group,
  unit,
  width,
  height,
  locale,
  text,
}: {
  readonly person: TvPerson;
  readonly lane: WallLane;
  readonly group: MonitorGroupName;
  readonly unit: TvBoardData['unit'];
  readonly width: number;
  readonly height: number;
  readonly locale: Locale;
  readonly text: TvText;
}): ReactElement {
  const style = LANE_STYLE[lane];
  const off = lane === 'off';
  const compact = width < COMPACT_TILE;
  const work = lane === 'working' || lane === 'trip' ? person.current[0] : undefined;
  const line = work === undefined ? tileLine(person, lane, group, locale, text, compact) : null;

  return (
    <article
      className="relative flex flex-col overflow-hidden rounded-[16px] border border-ink/[0.06] bg-panel"
      style={{ width, height, fontSize: Math.max(MIN_FONT, width * 0.092) }}
    >
      <div className="relative min-h-0 flex-1">
        <PersonPhoto
          name={person.fullName}
          photoUrl={person.photoUrl}
          variant="tv"
          dimmed={off}
          noPhotoLabel={text.noPhoto}
          className="h-full w-full"
        />
        <span
          aria-hidden
          className={cn('pointer-events-none wall-fill absolute inset-0 bg-gradient-to-t to-transparent to-45%', style.tint)}
        />
        <span className="absolute right-[8px] top-[8px] rounded-full bg-black/75 px-[0.55em] py-[0.1em] font-bold tabular-nums text-white">
          {formatNumber(person.counts.month, 0)}
          {!compact && <span className="ml-[0.25em] font-medium text-white/80">{text.unit[unit]}</span>}
        </span>
        <p
          className="absolute bottom-0 left-0 right-0 truncate px-[0.5em] pb-[0.3em] font-bold leading-tight text-white [text-shadow:0_1px_8px_rgb(0_0_0/0.9)]"
          style={{ fontSize: compact ? MIN_FONT : '1.15em' }}
        >
          {compact ? (person.fullName.trim().split(/\s+/)[0] ?? person.fullName) : shortName(person.fullName)}
        </p>
      </div>
      <div className="px-[0.5em] pb-[0.5em] pt-[0.35em] leading-[1.25] empty:hidden">
        {work === undefined ? (
          line !== null && <p className={cn('line-clamp-2', off ? 'text-muted' : 'text-secondary')}>{line}</p>
        ) : (
          <>
            <p className="truncate font-mono text-[1.05em] font-bold tracking-tight text-primary">{work.orderNumber}</p>
            {!compact && <p className="truncate text-secondary">{work.items.text}</p>}
            {work.overdue && <p className="truncate font-bold text-danger">{text.overdue}</p>}
          </>
        )}
      </div>
      <span aria-hidden className={cn('pointer-events-none wall-fill absolute inset-0 rounded-[16px]', style.ring)} />
    </article>
  );
}

/* -------------------------------------------------------------------------- */
/*                               Панель группы                                */
/* -------------------------------------------------------------------------- */

const GROUP_ICON: Readonly<Record<MonitorGroupName, ReactElement>> = {
  [MonitorGroup.WORKSHOP]: <Scissors aria-hidden className="h-[1em] w-[1em]" />,
  [MonitorGroup.INSTALLATION]: <Truck aria-hidden className="h-[1em] w-[1em]" />,
};

function GroupPanel({ entry, locale, text }: { readonly entry: TvWallGroup; readonly locale: Locale; readonly text: TvText }): ReactElement {
  const [ref, area] = useSize();
  const { board, group } = entry;
  // Полоса «На выезде» и у цеха: человек с ролями швеи и установщика может
  // уехать на установку — пустые полосы не рисуются вовсе.
  const lanes = WALL_LANES;
  const people = board === null ? [] : sortPeople(board.people, 'place');
  const byLane = lanes.map((lane) => people.filter((person) => wallLaneOf(person.status) === lane));

  const gap = 10;
  const laneGap = 26;
  const laneHeader = 36;
  // ~0.6 кегля на знак, плюс точка и число.
  const headerFont = 20;
  const minWidths = lanes.map((lane) => (WALL_LANE_LABELS[locale][lane].length * 0.6 + 3.4) * headerFont);
  const fit = fitStatusLanes(
    byLane.map((list) => list.length),
    { width: area.width, height: area.height, gap, laneGap, laneHeader, minWidths },
  );
  // Свободную высоту панели забирает фото: иначе под рядом плиток оставалась пустая полоса.
  const rowHeight = (area.height - laneHeader - (fit.rows - 1) * gap) / Math.max(1, fit.rows);
  const tileHeight = Math.max(fit.tile * WALL_TILE_RATIO, Math.min(rowHeight, fit.tile * WALL_TILE_STRETCH));

  return (
    <section className="surface-card flex min-h-0 flex-1 flex-col px-[21px] pb-[17px] pt-[15px]">
      <header className="wall-row mb-[12px] flex items-baseline gap-[15px]">
        <h2 className="wall-row flex items-center gap-[10px] text-[26px] font-bold text-primary">
          <span className="text-accent">{GROUP_ICON[group]}</span>
          <span>{text.groupTitle[group]}</span>
        </h2>
        {board !== null && (
          <span className="text-[20px] text-secondary">
            {text.onShift} {text.of(board.summary.onShift, board.summary.headcount)}
          </span>
        )}
      </header>
      <div ref={ref} className="min-h-0 flex-1">
        {board === null ? (
          <div className="h-full animate-pulse rounded-[15px] bg-ink/[0.04]" aria-busy="true" />
        ) : people.length === 0 ? (
          <p className="grid h-full place-items-center text-[23px] text-muted">{text.emptyGroup}</p>
        ) : (
          area.width > 0 && (
            <div className="wall-lanes flex h-full items-start" style={{ gap: laneGap }}>
              {lanes.map((lane, index) => {
                const list = byLane[index] ?? [];
                const cols = fit.cols[index] ?? 0;
                if (list.length === 0 || cols === 0) return null;
                const style = LANE_STYLE[lane];
                return (
                  <div
                    key={lane}
                    className="min-w-0 shrink-0"
                    style={{ width: Math.max(cols * fit.tile + (cols - 1) * gap, Math.min(minWidths[index] ?? 0, area.width)) }}
                  >
                    <div className="wall-row flex items-center gap-[0.45em]" style={{ height: laneHeader, fontSize: headerFont }}>
                      <span aria-hidden className={cn('h-[0.65em] w-[0.65em] shrink-0 rounded-full', style.dot)} />
                      <span className={cn('truncate font-semibold', style.text)}>
                        {WALL_LANE_LABELS[locale][lane]}
                      </span>
                      <span className="ml-auto rounded-full bg-ink/[0.06] px-[0.5em] font-bold tabular-nums text-primary">
                        {list.length.toString()}
                      </span>
                    </div>
                    <div
                      className="grid"
                      style={{ gridTemplateColumns: `repeat(${cols.toString()}, ${fit.tile.toString()}px)`, gap }}
                    >
                      {/* Внутренних id на ТВ нет — ключ по имени и месту. */}
                      {list.map((person, place) => (
                        <WallTile
                          key={`${person.fullName}-${place.toString()}`}
                          person={person}
                          lane={lane}
                          group={group}
                          unit={board.unit}
                          width={fit.tile}
                          height={tileHeight}
                          locale={locale}
                          text={text}
                        />
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )
        )}
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/*                             Лучшие и очереди                               */
/* -------------------------------------------------------------------------- */

const MEDAL: Readonly<Record<number, string>> = {
  1: 'bg-gradient-to-br from-[#f6d58b] to-[#c9962e] text-[#2b1d05]',
  2: 'bg-gradient-to-br from-[#eef2f4] to-[#9eaab1] text-[#1d2427]',
  3: 'bg-gradient-to-br from-[#efb58c] to-[#a8643a] text-[#2b1405]',
};

function Leaders({ board, locale, text }: { readonly board: TvBoardData; readonly locale: Locale; readonly text: TvText }): ReactElement | null {
  const entries = board.podium.entries.slice(0, 3);
  if (entries.length === 0) return null;
  const month = Number.parseInt(board.podium.month.slice(5, 7), 10);

  return (
    <section className="surface-card px-[19px] py-[15px]">
      <h2 className="wall-row mb-[10px] flex items-center gap-[8px] text-[22px] font-bold text-primary">
        <Crown aria-hidden className="h-[1.1em] w-[1.1em] fill-[#f2c94c] text-[#b8860b]" />
        {/* Узбекская фраза начинается с месяца — с прописной, как и русская. */}
        <span className="inline-block first-letter:uppercase">{text.leaders(monthName(month, locale).toLowerCase())}</span>
      </h2>
      <ol className="wall-row flex justify-between gap-[12px]">
        {entries.map((entry, index) => {
          const place = index + 1;
          return (
            <li key={`${entry.fullName}-${place.toString()}`} className="wall-row flex min-w-0 items-center gap-[9px]">
              <div className="relative shrink-0">
                <PersonPhoto
                  name={entry.fullName}
                  photoUrl={entry.photoUrl}
                  variant="podium"
                  noPhotoLabel={text.noPhoto}
                  className={cn(
                    'h-[50px] w-[50px] rounded-full border-2',
                    place === 1 ? 'border-[#e9c46a]' : place === 2 ? 'border-[#c9d3d8]' : 'border-[#d9945f]',
                  )}
                />
                <span
                  className={cn(
                    'absolute -bottom-[6px] -right-[6px] grid h-[28px] w-[28px] place-items-center rounded-full border-2 border-panel text-[18px] font-bold leading-none',
                    MEDAL[place],
                  )}
                >
                  {place.toString()}
                </span>
              </div>
              <div className="min-w-0 leading-tight">
                <p className="truncate text-[18px] font-semibold text-primary">
                  {entry.fullName.trim().split(/\s+/)[0] ?? entry.fullName}
                </p>
                <p className="whitespace-nowrap font-bold tabular-nums text-primary">
                  <span className="text-[24px]">{formatNumber(entry.value, 0)}</span>
                  <span className="ml-[4px] text-[18px] font-medium text-secondary">{text.unit[board.unit]}</span>
                </p>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function QueueRow({ ref, item, now, locale, text }: {
  readonly ref?: React.Ref<HTMLLIElement> | undefined;
  readonly item: TvQueueItem;
  readonly now: number;
  readonly locale: Locale;
  readonly text: TvText;
}): ReactElement {
  const minutes = item.since === null ? null : Math.max(0, Math.floor((now - new Date(item.since).getTime()) / 60_000));
  const timing =
    minutes === null
      ? item.deadline === null
        ? null
        : text.deadline(formatIsoDateShort(item.deadline))
      : item.status === QueueStatus.TAKEN
        ? text.inWork(text.duration(minutes))
        : text.waiting(text.duration(minutes));

  return (
    <li ref={ref} className="wall-row flex items-center gap-[12px] border-t border-ink/10 py-[6px] leading-[1.3] first:border-t-0">
      {item.performers.length > 0 && (
        <div className="flex shrink-0 -space-x-[14px]">
          {item.performers.slice(0, 2).map((person) => (
            <PersonPhoto
              key={person.name}
              name={person.name}
              photoUrl={person.photoUrl}
              variant="podium"
              noPhotoLabel={text.noPhoto}
              className="h-[48px] w-[48px] rounded-full border-2 border-panel"
            />
          ))}
        </div>
      )}
      <div className="min-w-0 flex-1">
        <p className="wall-row flex items-center justify-between gap-[10px]">
          <span className="shrink-0 font-mono text-[24px] font-bold tracking-tight text-primary">{item.orderNumber}</span>
          <span className={cn('truncate rounded-full border px-[10px] text-[18px] font-semibold', QUEUE_STYLE[item.status])}>
            {QUEUE_STATUS_LABELS[locale][item.status]}
          </span>
        </p>
        <p className="wall-row flex items-baseline justify-between gap-[10px] text-[19px] text-secondary">
          <span className="truncate">
            {item.performers.length === 0 ? text.noPerformer : item.performers.map((person) => shortName(person.name)).join(', ')}
          </span>
          {/* Просрочен — срок красным: отдельной строкой он съедал место у следующего заказа. */}
          {(timing !== null || item.overdue) && (
            <span className={cn('shrink-0 tabular-nums', item.overdue && 'font-semibold text-danger')}>{timing ?? text.overdue}</span>
          )}
        </p>
      </div>
    </li>
  );
}

function QueueCard({ title, icon, queue, locale, text }: {
  readonly title: string;
  readonly icon: ReactElement;
  /** `null` — очередь ещё грузится. */
  readonly queue: TvQueueList | null;
  readonly locale: Locale;
  readonly text: TvText;
}): ReactElement {
  const now = useNow();
  const [ref, area] = useSize();
  const firstRow = useRef<HTMLLIElement>(null);
  const items = queue?.items ?? [];
  const total = queue?.total ?? 0;

  /*
    Сколько строк помещается — по НАСТОЯЩЕЙ высоте строки, а не по прикидке:
    прикидка завышала, и рамка молча срезала последние. Первый проход рисует
    всё, замер — до отрисовки кадра, так что срезанной строки не бывает.
    «И ещё N» стоит в заголовке: внизу оно отнимало место у целого заказа.
  */
  // `null` — ещё не мерили: рисуем все строки, чтобы было что мерить.
  const [fits, setFits] = useState<number | null>(null);
  useLayoutEffect(() => {
    // Строка с фото выше строки без него: мерим по самой высокой из нарисованных.
    // `offsetHeight`, а не `getBoundingClientRect`: тот отдал бы размер после масштаба холста.
    const rows = [...(firstRow.current?.parentElement?.children ?? [])].filter(
      (node): node is HTMLElement => node instanceof HTMLElement,
    );
    const row = Math.max(0, ...rows.map((node) => node.offsetHeight));
    if (row <= 0 || area.height <= 0) return;
    setFits(Math.max(1, Math.floor(area.height / row)));
  }, [area.height, area.width, items.length]);

  const visible = fits === null ? items : items.slice(0, Math.min(fits, items.length));
  const hidden = total - visible.length;

  return (
    <section className="surface-card flex min-h-0 flex-1 flex-col px-[19px] pb-[12px] pt-[15px]">
      <h2 className="wall-row mb-[6px] flex items-center gap-[10px] text-[24px] font-bold text-primary">
        <span className="text-accent">{icon}</span>
        <span>{title}</span>
        <span className="wall-row ml-auto flex items-center gap-[12px]">
          {hidden > 0 && <span className="text-[20px] font-medium text-secondary">{text.more(hidden)}</span>}
          <span className="rounded-full bg-ink/[0.07] px-[0.6em] text-[0.85em] tabular-nums">{total.toString()}</span>
        </span>
      </h2>
      <div ref={ref} className="min-h-0 flex-1 overflow-hidden">
        {queue === null ? (
          <div className="h-full animate-pulse rounded-[12px] bg-ink/[0.04]" aria-busy="true" />
        ) : total === 0 ? (
          <p className="wall-row flex h-full items-center justify-center gap-[10px] text-[20px] text-secondary">
            <PackageCheck aria-hidden className="h-[1.2em] w-[1.2em]" />
            <span>{text.queueEmpty}</span>
          </p>
        ) : (
          <ul>
            {visible.map((item, index) => (
              <QueueRow
                key={item.orderNumber}
                ref={index === 0 ? firstRow : undefined}
                item={item}
                now={now}
                locale={locale}
                text={text}
              />
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/*                                   Экран                                    */
/* -------------------------------------------------------------------------- */

export function TvWall({
  groups,
  queues,
  branchName,
  locale,
  lastSuccessAt,
  stale,
  idle,
  overlay,
}: {
  /** Группы этого экрана: выключенной в ссылке здесь нет вовсе. */
  readonly groups: readonly TvWallGroup[];
  /** `null` — очереди ещё грузятся. */
  readonly queues: TvWallQueues | null;
  readonly branchName: string | null;
  readonly locale: Locale;
  readonly lastSuccessAt: Date | null;
  readonly stale: boolean;
  /** Мышь давно не двигалась — курсор спрятан. */
  readonly idle: boolean;
  /** Кнопки поверх экрана (выход для руководителя). */
  readonly overlay?: ReactNode;
}): ReactElement {
  const text = TV_TEXT[locale];
  const workshop = groups.find((entry) => entry.group === MonitorGroup.WORKSHOP) ?? null;
  const installation = groups.find((entry) => entry.group === MonitorGroup.INSTALLATION) ?? null;
  const showQc = workshop !== null;
  const showCornice = installation !== null;

  // Высота панели — по числу людей, но не меньше трети: пустая группа не сжимается в щель.
  const total = groups.reduce((sum, entry) => sum + (entry.board?.people.length ?? 1), 0);
  const weight = (entry: TvWallGroup): number => Math.max(entry.board?.people.length ?? 1, total * 0.36, 1);

  return (
    <div
      className={cn(
        'app-canvas tv-wall fixed inset-0 overflow-hidden',
        idle && 'cursor-none',
      )}
    >
      <WallCanvas>
        <WallHeader
          groups={groups}
          branchName={branchName}
          lastSuccessAt={lastSuccessAt}
          stale={stale}
          locale={locale}
          text={text}
        />

        <div className="wall-row flex min-h-0 flex-1 gap-[19px]">
          <div className="wall-col flex min-h-0 min-w-0 flex-1 flex-col gap-[19px]">
            {groups.map((entry) => (
              <div key={entry.group} className="flex min-h-0 flex-col" style={{ flexGrow: weight(entry), flexBasis: 0 }}>
                <GroupPanel entry={entry} locale={locale} text={text} />
              </div>
            ))}
          </div>

          {(showQc || showCornice) && (
            <aside className="wall-col flex min-h-0 w-[520px] shrink-0 flex-col gap-[19px]">
              {workshop?.board != null && <Leaders board={workshop.board} locale={locale} text={text} />}
              {showQc && (
                <QueueCard
                  title={text.qcTitle}
                  icon={<ShieldCheck aria-hidden className="h-[1em] w-[1em]" />}
                  queue={queues === null ? null : queues.qc}
                  locale={locale}
                  text={text}
                />
              )}
              {showCornice && (
                <QueueCard
                  title={text.corniceTitle}
                  icon={<Ruler aria-hidden className="h-[1em] w-[1em]" />}
                  queue={queues === null ? null : queues.cornice}
                  locale={locale}
                  text={text}
                />
              )}
            </aside>
          )}
        </div>
      </WallCanvas>

      {overlay}
    </div>
  );
}

/** Экран вместо табло: ссылка недействительна или групп на ней нет. */
export function TvMessage({ title, hint }: { readonly title: string; readonly hint: string }): ReactElement {
  return (
    <div className="app-canvas tv-wall fixed inset-0 grid place-items-center p-8 text-center">
      <div className="space-y-[1vw]">
        <span aria-hidden className="mx-auto block h-px w-[4vw] bg-brass" />
        <h1 className="text-[clamp(28px,3vw,88px)] font-bold tracking-tight text-primary">{title}</h1>
        <p className="text-[clamp(16px,1.4vw,40px)] text-secondary">{hint}</p>
      </div>
    </div>
  );
}
