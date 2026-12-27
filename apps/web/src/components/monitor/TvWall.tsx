'use client';

import {
  formatIsoDateShort,
  isoWeekdayOf,
  LIVE_STATUS_LABELS,
  LiveStatus,
  MonitorGroup,
  monthName,
  monthNameGenitive,
  planWall,
  QUEUE_STATUS_LABELS,
  QueueStatus,
  shortName,
  sortPeople,
  WALL_LANE_LABELS,
  WALL_LANES,
  WALL_SECTION_LABELS,
  WALL_SECTIONS,
  wallLaneOf,
  weekdayName,
  WORKSHOP_TIME_ZONE,
  workshopToday,
  type Locale,
  type MonitorGroup as MonitorGroupName,
  type QueueStatus as QueueStatusName,
  type WallLane,
  type WallSection,
} from '@curtain-crm/shared';
import { Crown, Megaphone, PackageCheck, Ruler, Scissors, ShieldCheck, Truck, Wrench } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react';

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
 * телевизор (`WallCanvas`): 960×540, 1366×768 и 4K показывают одно и то же.
 *
 * Слева — блоки людей, справа — «Лучшие», ОТК и карнизы. Размер блока идёт
 * от числа людей в нём (`planWall`): плитки заполняют его до краёв и одной
 * высоты на весь экран. Кто не на смене — тонкой полосой внизу: в блоках
 * только те, кто сейчас в цеху или на выезде.
 * Читают с нескольких метров: мельче `MIN_FONT` текст становится, только
 * когда людей столько, что имя иначе не входит в плитку.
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
  /** SMM — не группа табло. Нет поля — ответил сервер прошлой версии, такое бывает минуту при выкате. */
  readonly smm?: readonly TvPerson[];
}

export interface TvWallGroup {
  readonly group: MonitorGroupName;
  /** `null` — снимок ещё грузится. */
  readonly board: TvBoardData | null;
}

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
          className="wall-col flex flex-col gap-[20px] px-[40px] py-[22px]"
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
/*                               Цвета статусов                               */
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
    <div className="min-w-0 border-l border-ink/10 pl-[20px]">
      <p className="whitespace-nowrap font-bold tabular-nums leading-none text-primary">
        <span className={cn('text-[40px]', accent)}>{value}</span>
        {unit !== undefined && <span className="ml-[6px] text-[22px] font-medium text-secondary">{unit}</span>}
      </p>
      <p className="mt-[7px] whitespace-nowrap text-[18px] text-secondary">{label}</p>
    </div>
  );
}

function WallHeader({
  groups,
  queues,
  branchName,
  lastSuccessAt,
  stale,
  locale,
  text,
}: {
  readonly groups: readonly TvWallGroup[];
  readonly queues: TvWallQueues | null;
  readonly branchName: string | null;
  readonly lastSuccessAt: Date | null;
  readonly stale: boolean;
  readonly locale: Locale;
  readonly text: TvText;
}): ReactElement {
  const now = useNow();
  const offline = stale && lastSuccessAt !== null;
  const live = [
    lastSuccessAt === null ? text.connecting : offline ? text.offline : text.online,
    branchName ?? text.allBranches,
    lastSuccessAt === null ? null : offline ? text.dataFrom(tvTime(lastSuccessAt)) : null,
  ].filter((part) => part !== null);

  const boards = groups.map((entry) => entry.board).filter((board): board is TvBoardData => board !== null);
  const smm = queues?.smm ?? [];
  const onShift =
    boards.reduce((sum, board) => sum + board.summary.onShift, 0) + smm.filter((person) => wallLaneOf(person.status) !== 'off').length;
  const headcount = boards.reduce((sum, board) => sum + board.summary.headcount, 0) + smm.length;
  const workshop = groups.find((entry) => entry.group === MonitorGroup.WORKSHOP)?.board ?? null;
  const installation = groups.find((entry) => entry.group === MonitorGroup.INSTALLATION)?.board ?? null;

  return (
    <header className="wall-row flex items-center gap-[24px]">
      <div className="wall-row flex shrink-0 items-center gap-[15px]">
        <img src="/logo.png" alt="Design House" width={157} height={100} className="h-[100px] w-[157px]" />
      </div>
      <span aria-hidden className="w-px self-stretch bg-ink/10" />
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-[40px] font-bold leading-[1.2] tracking-tight text-primary">{text.wallTitle}</h1>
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
      <div className="wall-row flex shrink-0 items-center gap-[20px]">
        {boards.length > 0 && <Stat value={text.of(onShift, headcount)} label={text.onShift} accent="text-positive" />}
        {workshop !== null && (
          <Stat value={formatNumber(workshop.summary.monthTotal, 0)} unit={text.unit[workshop.unit]} label={text.sewnMonth} />
        )}
        {installation !== null && (
          <Stat value={formatNumber(installation.summary.monthTotal, 0)} unit={text.unit[installation.unit]} label={text.installedMonth} />
        )}
        {queues?.qc != null && <Stat value={queues.qc.total.toString()} label={text.qcTitle} />}
        {queues?.cornice != null && <Stat value={queues.cornice.total.toString()} label={text.corniceTitle} />}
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

/** Вторая строка под именем, когда заказа в руках нет: время или машинка. */
function tileDetail(person: TvPerson, section: WallSection, text: TvText): string | null {
  if (person.status === LiveStatus.BREAK) return person.statusUntil === null ? null : text.until(tvTime(person.statusUntil));
  if (person.status === LiveStatus.TRIP) return person.statusSince === null ? null : text.since(tvTime(person.statusSince));
  if (section === 'smm') return person.statusSince === null ? null : text.since(tvTime(person.statusSince));
  if (person.status === LiveStatus.IDLE) return section !== 'sewing' || person.workstation === null ? null : text.workstation(person.workstation);
  return null;
}

/** Уже этого — только фамилия, без инициала. */
const COMPACT_TILE = 200;

/** Уже этого у числа нет единицы: «23 buyurtma» закрывает лицо. */
const UNIT_TILE = 270;

/** Ниже этого счётчик и инициалы мельче: на фото остаётся место для лица. */
const SHORT_TILE = 150;

/** Ниже этого состав заказа под номером не помещается: фото важнее. */
const ITEMS_TILE_HEIGHT = 270;

/** Кегль, при котором имя входит целиком: «Нормуродова» не должна кончаться многоточием. */
const nameFont = (name: string, width: number, base: number): number =>
  Math.max(11, Math.min(base, (width - 18) / (name.length * 0.64)));

/**
 * Плитка человека. Все плитки блока одинаковые: сверху выработка, внизу фото —
 * имя, под ним статус и заказ. Просроченный заказ — красным на месте статуса.
 */
function WallTile({ person, section, unit, width, height, locale, text }: {
  readonly person: TvPerson;
  readonly section: WallSection;
  readonly unit: TvBoardData['unit'];
  readonly width: number;
  readonly height: number;
  readonly locale: Locale;
  readonly text: TvText;
}): ReactElement {
  const lane = wallLaneOf(person.status);
  const style = LANE_STYLE[lane];
  const work = lane === 'working' || lane === 'trip' ? person.current[0] : undefined;
  const detail = work === undefined ? tileDetail(person, section, text) : work.orderNumber;
  const overdue = work?.overdue === true;
  const short = height < SHORT_TILE;
  const name = width < COMPACT_TILE ? (person.fullName.trim().split(/\s+/)[0] ?? person.fullName) : shortName(person.fullName);
  // Гладильщик и SMM не шьют: «0 шт» на их фото читалось бы как «ничего не сделал».
  const showCount = section !== 'smm' && (section !== 'ironing' || person.counts.month > 0);
  // Людей мало — плитка крупная, и текст растёт вместе с ней.
  const zoom = Math.max(1, Math.min(1.35, width / 170, height / 200));
  const base = MIN_FONT * zoom;
  const line = { height: 23 * zoom, lineHeight: `${(23 * zoom).toString()}px` };

  return (
    <article className="relative flex shrink-0 flex-col overflow-hidden rounded-[16px] bg-panel" style={{ width, height }}>
      <div className="relative min-h-0 flex-1">
        <PersonPhoto
          name={person.fullName}
          photoUrl={person.photoUrl}
          variant="tv"
          noPhotoLabel={text.noPhoto}
          className={cn('h-full w-full', short ? 'text-[11px]' : width < COMPACT_TILE ? 'text-[15px]' : 'text-[20px]')}
        />
        <span
          aria-hidden
          className={cn('pointer-events-none wall-fill absolute inset-0 bg-gradient-to-t to-transparent to-45%', style.tint)}
        />
        {showCount && (
          <span
            className={cn(
              'absolute rounded-full bg-black/75 font-bold tabular-nums text-white',
              short ? 'right-[5px] top-[5px] px-[7px] text-[15px] leading-[20px]' : 'right-[8px] top-[8px] px-[10px] text-[18px] leading-[26px]',
            )}
          >
            {formatNumber(person.counts.month, 0)}
            {width >= UNIT_TILE && <span className="ml-[4px] font-medium text-white/80">{text.unit[unit]}</span>}
          </span>
        )}
        <p
          className="absolute bottom-0 left-0 right-0 whitespace-nowrap px-[9px] pb-[5px] font-bold leading-tight text-white [text-shadow:0_1px_8px_rgb(0_0_0/0.9)]"
          style={{ fontSize: nameFont(name, width, 20 * zoom) }}
        >
          {name}
        </p>
      </div>
      <div className="px-[9px] pb-[8px] pt-[5px]" style={{ fontSize: base }}>
        <p
          className={cn('whitespace-nowrap font-semibold first-letter:uppercase', overdue ? 'text-danger' : style.text)}
          style={{ ...line, fontSize: nameFont(overdue ? text.overdue : LIVE_STATUS_LABELS[locale][person.status], width, base) }}
        >
          {overdue ? text.overdue : LIVE_STATUS_LABELS[locale][person.status]}
        </p>
        {/* Пустая вторая строка держит высоту: имена в ряду стоят на одной линии. */}
        <p
          className={cn('whitespace-nowrap', work === undefined ? 'text-secondary' : 'font-mono font-bold tracking-tight text-primary')}
          style={{ ...line, fontSize: nameFont(detail ?? '', width, base) }}
        >
          {detail}
        </p>
        {height >= ITEMS_TILE_HEIGHT && (
          <p className="truncate text-secondary" style={line}>
            {work?.items.text}
          </p>
        )}
      </div>
      <span aria-hidden className={cn('pointer-events-none wall-fill absolute inset-0 rounded-[16px]', style.ring)} />
    </article>
  );
}

/* -------------------------------------------------------------------------- */
/*                                Блок людей                                  */
/* -------------------------------------------------------------------------- */

const SECTION_ICON: Readonly<Record<WallSection, ReactElement>> = {
  sewing: <Scissors aria-hidden className="h-[1em] w-[1em]" />,
  // Утюга в lucide нет — нарисован в той же манере.
  ironing: (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-[1em] w-[1em]"
    >
      <path d="M2 18a9 9 0 0 1 9-9h9l2 9Z" />
      <path d="M9 5h8a3 3 0 0 1 3 4" />
      <path d="M8 14h7" />
    </svg>
  ),
  cornice: <Wrench aria-hidden className="h-[1em] w-[1em]" />,
  installation: <Truck aria-hidden className="h-[1em] w-[1em]" />,
  smm: <Megaphone aria-hidden className="h-[1em] w-[1em]" />,
};

const SECTION_GROUP: Readonly<Record<Exclude<WallSection, 'smm'>, MonitorGroupName>> = {
  sewing: MonitorGroup.WORKSHOP,
  ironing: MonitorGroup.WORKSHOP,
  cornice: MonitorGroup.INSTALLATION,
  installation: MonitorGroup.INSTALLATION,
};

const TILE_GAP = 10;

interface SectionData {
  readonly section: WallSection;
  /** Кто на смене; `null` — снимок ещё грузится. */
  readonly people: readonly TvPerson[] | null;
  /** Кто не на смене: стоят не в блоке, а в полосе внизу. */
  readonly off: readonly TvPerson[];
  readonly unit: TvBoardData['unit'];
}

function splitByShift(people: readonly TvPerson[]): Pick<SectionData, 'people' | 'off'> {
  const inLane = (lane: WallLane): TvPerson[] => people.filter((person) => wallLaneOf(person.status) === lane);
  return { people: WALL_LANES.filter((lane) => lane !== 'off').flatMap(inLane), off: inLane('off') };
}

/** Люди блока: сначала работающие, дальше по статусам, внутри статуса — по месту. */
function sectionData(section: WallSection, groups: readonly TvWallGroup[], smm: readonly TvPerson[]): SectionData | null {
  // Блок SMM — только когда такой сотрудник есть.
  if (section === 'smm') return smm.length === 0 ? null : { section, unit: 'pieces', ...splitByShift(smm) };
  const entry = groups.find((candidate) => candidate.group === SECTION_GROUP[section]);
  if (entry === undefined) return null;
  const { board } = entry;
  if (board === null) return { section, people: null, off: [], unit: 'pieces' };
  const mine = sortPeople(board.people.filter((person) => person.section === section), 'place');
  return { section, unit: board.unit, ...splitByShift(mine) };
}

/** Поля блока и рамки между блоками. Заголовок: 14 сверху, строка 34 и 10 под ней; 17 снизу. */
const PANEL_GAP = 19;
const PANEL_X = 19;
const PANEL_CHROME = { chromeX: 2 * PANEL_X, chromeY: 14 + 34 + 10 + 17 };

const sectionNote = ({ people, off }: SectionData, text: TvText): string =>
  people === null ? '' : text.of(people.length, people.length + off.length);

/** Ширина, в которую входят значок, название и «4 из 5». */
const headingWidth = (data: SectionData, locale: Locale, text: TvText): number =>
  2 * PANEL_X + 35 + WALL_SECTION_LABELS[locale][data.section].length * 14.5 + 12 + sectionNote(data, text).length * 9.5;

/** Блоки людей: раскладку считает `planWall`, здесь она только рисуется. */
function Sections({ sections, locale, text }: {
  readonly sections: readonly SectionData[];
  readonly locale: Locale;
  readonly text: TvText;
}): ReactElement {
  const [ref, area] = useSize();
  const plan = useMemo(
    () =>
      planWall(
        sections.map((data) => ({ count: data.people?.length ?? 0, minWidth: headingWidth(data, locale, text) })),
        { width: area.width, height: area.height, panelGap: PANEL_GAP, tileGap: TILE_GAP, ...PANEL_CHROME },
      ),
    [sections, locale, text, area.width, area.height],
  );

  return (
    <div ref={ref} className="min-w-0 flex-1 overflow-hidden">
      {area.width > 0 &&
        plan.rows.map((row, index) => (
          <div key={index} className="flex" style={{ height: row.height, marginTop: index === 0 ? 0 : PANEL_GAP }}>
            {row.panels.map((panel, place) => {
              const data = sections[panel.index];
              return data === undefined ? null : (
                <div key={data.section} className="shrink-0" style={{ width: panel.width, marginLeft: place === 0 ? 0 : PANEL_GAP }}>
                  <SectionPanel
                    data={data}
                    cols={panel.cols}
                    width={panel.width - PANEL_CHROME.chromeX}
                    height={row.height - PANEL_CHROME.chromeY}
                    locale={locale}
                    text={text}
                  />
                </div>
              );
            })}
          </div>
        ))}
    </div>
  );
}

/**
 * Блок людей. Плитки занимают его целиком и тогда, когда людей меньше, чем
 * клеток: последний ряд делит ширину на своих, а недостающий ряд отдаёт
 * высоту остальным — пустых углов в блоке нет.
 */
function SectionPanel({ data, cols, width, height, locale, text }: {
  readonly data: SectionData;
  readonly cols: number;
  /** Место под плитки. */
  readonly width: number;
  readonly height: number;
  readonly locale: Locale;
  readonly text: TvText;
}): ReactElement {
  const { section, people, off, unit } = data;
  const rows = Array.from({ length: Math.ceil((people?.length ?? 0) / cols) }, (_, row) =>
    (people ?? []).slice(row * cols, (row + 1) * cols),
  );
  const tileHeight = (height - (rows.length - 1) * TILE_GAP) / rows.length;

  return (
    <section className="surface-card flex h-full flex-col px-[19px] pb-[17px] pt-[14px]">
      <h2 className="wall-row mb-[10px] flex shrink-0 items-center gap-[10px] text-[25px] font-bold leading-[34px] text-primary">
        <span className="shrink-0 text-accent">{SECTION_ICON[section]}</span>
        <span className="whitespace-nowrap">{WALL_SECTION_LABELS[locale][section]}</span>
        <span aria-hidden className="flex-1" />
        <span className="whitespace-nowrap text-[19px] font-medium text-secondary">{sectionNote(data, text)}</span>
      </h2>
      {people === null ? (
        <div className="min-h-0 flex-1 animate-pulse rounded-[15px] bg-ink/[0.04]" aria-busy="true" />
      ) : people.length === 0 ? (
        <p className="grid min-h-0 flex-1 place-items-center text-center text-[20px] text-muted">
          {off.length > 0 ? text.nobodyOnShift : text.emptyGroup}
        </p>
      ) : (
        rows.map((row, index) => (
          <div key={index} className="flex" style={{ marginTop: index === 0 ? 0 : TILE_GAP }}>
            {/* Внутренних id на ТВ нет — ключ по имени и месту. */}
            {row.map((person, place) => (
              <div key={`${person.fullName}-${place.toString()}`} style={{ marginLeft: place === 0 ? 0 : TILE_GAP }}>
                <WallTile
                  person={person}
                  section={section}
                  unit={unit}
                  width={(width - (row.length - 1) * TILE_GAP) / row.length}
                  height={tileHeight}
                  locale={locale}
                  text={text}
                />
              </div>
            ))}
          </div>
        ))
      )}
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/*                               Не на смене                                  */
/* -------------------------------------------------------------------------- */

/** Человек в полосе: столько занимают фото, фамилия и «Смена закрыта». */
const OFF_WIDTH = 182;
const OFF_PER_ROW = 8;
/** Больше двух рядов — только фамилии: иначе полоса отнимала бы место у блоков. */
const OFF_NAMES_FROM = OFF_PER_ROW * 2 + 1;
const OFF_NAME_WIDTH = 145;
const OFF_NAMES_PER_ROW = 10;

/**
 * Кто не на смене — внизу, мелко и приглушённо: видно, что про человека не
 * забыли, но внимание остаётся на тех, кто работает. Утром, пока не
 * отметился никто, в ней одни фамилии, а блоки над ней пустые.
 */
function OffShift({ people, locale, text }: {
  readonly people: readonly TvPerson[];
  readonly locale: Locale;
  readonly text: TvText;
}): ReactElement {
  const namesOnly = people.length >= OFF_NAMES_FROM;
  const width = namesOnly ? OFF_NAME_WIDTH : OFF_WIDTH;
  const perRow = namesOnly ? OFF_NAMES_PER_ROW : OFF_PER_ROW;

  return (
    <section className="surface-card flex shrink-0 items-center px-[19px] py-[6px]">
      <h2 className="w-[270px] shrink-0 whitespace-nowrap text-[21px] font-semibold text-secondary">
        {WALL_LANE_LABELS[locale].off}
        <span className="ml-[12px] rounded-full bg-ink/[0.07] px-[12px] text-[19px] tabular-nums">{people.length.toString()}</span>
      </h2>
      <ul className="grid" style={{ gridTemplateColumns: `repeat(${perRow.toString()}, ${width.toString()}px)` }}>
        {people.map((person, index) => {
          const name = person.fullName.trim().split(/\s+/)[0] ?? person.fullName;
          const key = `${person.fullName}-${index.toString()}`;
          if (namesOnly) {
            return (
              <li
                key={key}
                className="whitespace-nowrap leading-[28px] text-secondary"
                style={{ fontSize: nameFont(name, OFF_NAME_WIDTH, MIN_FONT) }}
              >
                {name}
              </li>
            );
          }
          return (
            <li key={key} className="flex h-[52px] items-center">
              <PersonPhoto
                name={person.fullName}
                photoUrl={person.photoUrl}
                variant="podium"
                dimmed
                noPhotoLabel={text.noPhoto}
                className="h-[40px] w-[40px] shrink-0 rounded-full opacity-70"
              />
              <div className="ml-[9px] whitespace-nowrap leading-[20px]">
                <p className="font-medium text-secondary" style={{ fontSize: nameFont(name, OFF_WIDTH - 40, MIN_FONT) }}>
                  {name}
                </p>
                <p className="text-[16px] text-muted">{LIVE_STATUS_LABELS[locale][person.status]}</p>
              </div>
            </li>
          );
        })}
      </ul>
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
    <section className="surface-card shrink-0 px-[19px] pb-[9px] pt-[13px]">
      <h2 className="wall-row mb-[10px] flex items-center gap-[8px] text-[22px] font-bold text-primary">
        <Crown aria-hidden className="h-[1.1em] w-[1.1em] fill-[#f2c94c] text-[#b8860b]" />
        {/* Узбекская фраза начинается с месяца — с прописной, как и русская. */}
        <span className="inline-block first-letter:uppercase">{text.leaders(monthName(month, locale).toLowerCase())}</span>
      </h2>
      <ol className="grid grid-cols-3">
        {entries.map((entry, index) => {
          const place = index + 1;
          return (
            <li key={`${entry.fullName}-${place.toString()}`} className="min-w-0 text-center leading-tight">
              <div className="relative mx-auto h-[54px] w-[54px]">
                <PersonPhoto
                  name={entry.fullName}
                  photoUrl={entry.photoUrl}
                  variant="podium"
                  noPhotoLabel={text.noPhoto}
                  className={cn(
                    'h-[54px] w-[54px] rounded-full border-2',
                    place === 1 ? 'border-[#e9c46a]' : place === 2 ? 'border-[#c9d3d8]' : 'border-[#d9945f]',
                  )}
                />
                <span
                  className={cn(
                    'absolute -bottom-[5px] -right-[9px] grid h-[28px] w-[28px] place-items-center rounded-full border-2 border-panel text-[17px] font-bold leading-none',
                    MEDAL[place],
                  )}
                >
                  {place.toString()}
                </span>
              </div>
              <p className="mt-[6px] truncate text-[18px] font-semibold text-primary">
                {entry.fullName.trim().split(/\s+/)[0] ?? entry.fullName}
              </p>
              <p className="whitespace-nowrap font-bold tabular-nums text-primary">
                <span className="text-[23px]">{formatNumber(entry.value, 0)}</span>
                <span className="ml-[4px] text-[18px] font-medium text-secondary">{text.unit[board.unit]}</span>
              </p>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function QueueRow({ height, item, now, locale, text }: {
  readonly height: number;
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
    <li className="wall-row flex items-center gap-[12px] border-t border-ink/10 leading-[1.3] first:border-t-0" style={{ height }}>
      {item.performers[0] !== undefined && (
        <PersonPhoto
          name={item.performers[0].name}
          photoUrl={item.performers[0].photoUrl}
          variant="podium"
          noPhotoLabel={text.noPhoto}
          className="h-[48px] w-[48px] shrink-0 rounded-full border-2 border-panel"
        />
      )}
      <div className="min-w-0 flex-1">
        <p className="wall-row flex items-center justify-between gap-[10px]">
          <span className="shrink-0 font-mono text-[24px] font-bold tracking-tight text-primary">{item.orderNumber}</span>
          <span className={cn('truncate rounded-full border px-[10px] text-[18px] font-semibold', QUEUE_STYLE[item.status])}>
            {QUEUE_STATUS_LABELS[locale][item.status]}
          </span>
        </p>
        <p className="wall-row flex items-baseline justify-between gap-[10px] text-[18px] text-secondary">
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

/** Номер, исполнитель и воздух вокруг них. */
const QUEUE_ROW_MIN = 55;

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
  const items = queue?.items ?? [];
  const total = queue?.total ?? 0;

  // Лишняя высота делится между строками поровну: очередь доходит до низа карточки ровно.
  const fits = Math.max(1, Math.floor(area.height / QUEUE_ROW_MIN));
  const visible = items.slice(0, fits);

  return (
    <section className="surface-card flex min-h-0 flex-1 flex-col px-[19px] pb-[10px] pt-[14px]">
      <h2 className="wall-row mb-[6px] flex items-center gap-[10px] text-[25px] font-bold leading-[34px] text-primary">
        <span className="text-accent">{icon}</span>
        <span className="whitespace-nowrap">{title}</span>
        <span aria-hidden className="flex-1" />
        <span className="rounded-full bg-ink/[0.07] px-[0.6em] text-[0.85em] tabular-nums">{total.toString()}</span>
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
            {visible.map((item) => (
              <QueueRow
                key={item.orderNumber}
                height={area.height / fits}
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

  const smm = queues?.smm;
  const sections = useMemo(
    () => WALL_SECTIONS.map((section) => sectionData(section, groups, smm ?? [])).filter((data) => data !== null),
    [groups, smm],
  );
  const off = sections.flatMap((data) => data.off);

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
          queues={queues}
          branchName={branchName}
          lastSuccessAt={lastSuccessAt}
          stale={stale}
          locale={locale}
          text={text}
        />

        <div className="flex min-h-0 flex-1">
          <Sections sections={sections} locale={locale} text={text} />
          <aside className="wall-col ml-[19px] flex w-[446px] min-h-0 shrink-0 flex-col gap-[19px]">
            {workshop?.board != null && <Leaders board={workshop.board} locale={locale} text={text} />}
            {workshop !== null && (
              <QueueCard
                title={text.qcTitle}
                icon={<ShieldCheck aria-hidden className="h-[1em] w-[1em]" />}
                queue={queues === null ? null : queues.qc}
                locale={locale}
                text={text}
              />
            )}
            {installation !== null && (
              <QueueCard
                title={text.corniceTitle}
                icon={<Ruler aria-hidden className="h-[1em] w-[1em]" />}
                queue={queues === null ? null : queues.cornice}
                locale={locale}
                text={text}
              />
            )}
          </aside>
        </div>

        {off.length > 0 && <OffShift people={off} locale={locale} text={text} />}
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
