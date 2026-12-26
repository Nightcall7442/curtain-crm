'use client';

import {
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
  WALL_SECTION_LABELS,
  WALL_SECTIONS,
  wallLaneOf,
  weekdayName,
  WORKSHOP_TIME_ZONE,
  workshopToday,
  type Locale,
  type MonitorGroup as MonitorGroupName,
  type WallSection,
} from '@curtain-crm/shared';
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';

import type { RouterOutputs } from '@/lib/trpc';
import { cn, formatNumber, initials } from '@/lib/utils';

import { TV_TEXT, type TvText } from './tvLabels';

/**
 * ТВ «всё сразу»: весь цех на одном экране, без ротации и листания.
 *
 * Одна сетка на весь экран — шесть равных колонок. Швеи занимают две, утюг,
 * карнизчики, установщики и очереди — по одной. Человек — строка с фото, и
 * высота строки во всех колонках общая, поэтому люди разных блоков стоят на
 * одних линиях. Рамок и карточек нет: блоки разделяет воздух.
 *
 * Цветов два, и оба значат одно: зелёный — работает, красный — просрочено.
 * Остальное — белый и серый (`tv-*` в globals.css).
 *
 * Экран рисуется на холсте шириной 1920 и целиком масштабируется под
 * телевизор: 960×540, 1366×768 и 4K показывают одно и то же. Браузеры ТВ
 * бывают уровня Chrome 76: без `gap` во flex и без `inset`.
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

/* -------------------------------------------------------------------------- */
/*                               Холст и сетка                                */
/* -------------------------------------------------------------------------- */

const CANVAS_WIDTH = 1920;
const PAD_X = 48;
const COLUMNS = 6;
const COLUMN_GAP = 34;
const COLUMN = (CANVAS_WIDTH - 2 * PAD_X - (COLUMNS - 1) * COLUMN_GAP) / COLUMNS;

const GRID = {
  display: 'grid',
  gridTemplateColumns: `repeat(${COLUMNS.toString()}, ${COLUMN.toString()}px)`,
  columnGap: COLUMN_GAP,
} as const;

const span = (columns: number): { gridColumn: string } => ({ gridColumn: `span ${columns.toString()}` });

/** Меньше рядов — строки выросли бы в плакат. */
const MIN_ROWS = 4;
/** Фото — портрет: шире 112 длинная фамилия рядом уже не встаёт полным кеглем. */
const PHOTO_WIDTH = 112;
const PHOTO_HEIGHT = 150;

/** Размер области: высоту строки экран считает сам. */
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

function WallCanvas({ children }: { readonly children: ReactNode }): ReactElement {
  const [ref, screen] = useSize();
  const scale = screen.width / CANVAS_WIDTH;
  return (
    <div ref={ref} className="absolute left-0 top-0 h-full w-full overflow-hidden">
      {scale > 0 && (
        <div
          className="flex flex-col"
          style={{
            width: CANVAS_WIDTH,
            height: screen.height / scale,
            padding: `34px ${PAD_X.toString()}px 30px`,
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

/** Секундный такт для часов и «ждёт 40 мин». */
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

const surname = (fullName: string): string => fullName.trim().split(/\s+/)[0] ?? fullName;

/** Кегль, при котором строка входит целиком: фамилия не кончается многоточием. */
const fitFont = (value: string, width: number, base: number, glyph = 0.6): number =>
  Math.min(base, width / (Math.max(1, value.length) * glyph));

/* -------------------------------------------------------------------------- */
/*                                   Шапка                                    */
/* -------------------------------------------------------------------------- */

function Figure({ value, label }: { readonly value: string; readonly label: string }): ReactElement {
  return (
    <div className="whitespace-nowrap">
      <p className="text-[44px] font-semibold tabular-nums leading-[48px]">{value}</p>
      <p className="tv-second mt-[6px] text-[20px] leading-[26px]">{label}</p>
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
  const boards = groups.map((entry) => entry.board).filter((board): board is TvBoardData => board !== null);
  const onShift = boards.reduce((sum, board) => sum + board.summary.onShift, 0);
  const headcount = boards.reduce((sum, board) => sum + board.summary.headcount, 0);

  return (
    <header className="shrink-0" style={GRID}>
      <img src="/logo.png" alt="Design House" width={127} height={81} className="h-[81px] w-[127px]" />
      {boards.length > 0 && <Figure value={text.of(onShift, headcount)} label={text.onShift} />}
      {boards.map((board) => (
        <Figure
          key={board.group}
          value={`${formatNumber(board.summary.monthTotal, 0)} ${text.unit[board.unit]}`}
          label={board.group === MonitorGroup.WORKSHOP ? text.sewnMonth : text.installedMonth}
        />
      ))}
      {/* Связь — только когда её нет: «онлайн» на стене ничего не сообщает. */}
      <div className="text-[20px] leading-[26px]" style={{ gridColumn: '5' }}>
        {branchName !== null && <p className="tv-second">{branchName}</p>}
        {stale && lastSuccessAt !== null && (
          <p className="tv-late font-semibold">
            {text.offline}, {text.dataFrom(tvTime(lastSuccessAt))}
          </p>
        )}
      </div>
      <div className="whitespace-nowrap" style={{ gridColumn: '6' }}>
        <p className="text-[64px] font-semibold tabular-nums leading-[48px] tracking-[-0.02em]">{tvTime(now)}</p>
        <p className="tv-second mt-[6px] text-[20px] leading-[26px]">{tvDate(now, locale)}</p>
      </div>
    </header>
  );
}

/** Заголовок колонки. Линия под ним — одна на всех колонках. */
function Heading({ title, note }: { readonly title: string; readonly note: string | null }): ReactElement {
  return (
    <h2 className="tv-line flex h-[46px] items-baseline justify-between whitespace-nowrap border-b text-[25px] font-semibold leading-[34px]">
      <span>{title}</span>
      {note !== null && <span className="tv-second text-[20px] font-normal tabular-nums">{note}</span>}
    </h2>
  );
}

/* -------------------------------------------------------------------------- */
/*                                   Люди                                     */
/* -------------------------------------------------------------------------- */

interface SectionData {
  readonly section: WallSection;
  readonly unit: TvBoardData['unit'];
  /** Кто на смене; `null` — снимок ещё грузится. */
  readonly people: readonly TvPerson[] | null;
  /** Кто не на смене: стоят не в блоке, а строкой внизу. */
  readonly off: readonly TvPerson[];
}

const SECTION_GROUP: Readonly<Record<WallSection, MonitorGroupName>> = {
  sewing: MonitorGroup.WORKSHOP,
  ironing: MonitorGroup.WORKSHOP,
  cornice: MonitorGroup.INSTALLATION,
  installation: MonitorGroup.INSTALLATION,
};

/** Люди блока: сначала работающие, дальше по статусам, внутри статуса — по месту. */
function sectionData(section: WallSection, groups: readonly TvWallGroup[]): SectionData | null {
  const entry = groups.find((candidate) => candidate.group === SECTION_GROUP[section]);
  if (entry === undefined) return null;
  const { board } = entry;
  if (board === null) return { section, people: null, off: [], unit: 'pieces' };
  const mine = sortPeople(
    board.people.filter((person) => person.section === section),
    'place',
  );
  return {
    section,
    unit: board.unit,
    people: WALL_LANES.filter((lane) => lane !== 'off').flatMap((lane) =>
      mine.filter((person) => wallLaneOf(person.status) === lane),
    ),
    off: mine.filter((person) => wallLaneOf(person.status) === 'off'),
  };
}

/** Фото; нет его или не открылось — инициалы на ровном поле. */
function Photo({
  person,
  width,
  height,
}: {
  readonly person: TvPerson;
  readonly width: number;
  readonly height: number;
}): ReactElement {
  const [brokenUrl, setBrokenUrl] = useState<string | null>(null);
  const { photoUrl, fullName } = person;
  if (photoUrl !== null && photoUrl !== brokenUrl) {
    return (
      <img
        src={photoUrl}
        alt={fullName}
        decoding="async"
        onError={() => {
          setBrokenUrl(photoUrl);
        }}
        className="block rounded-[4px] object-cover object-[50%_25%]"
        style={{ width, height }}
      />
    );
  }
  return (
    <span
      className="tv-blank tv-second grid place-items-center rounded-[4px] font-medium"
      style={{ width, height, fontSize: width * 0.32 }}
    >
      {initials(fullName)}
    </span>
  );
}

/** До какого времени перерыв или с какого выезд. */
function statusTime(person: TvPerson, text: TvText): string | null {
  if (person.status === LiveStatus.BREAK && person.statusUntil !== null) return text.until(tvTime(person.statusUntil));
  if (person.status === LiveStatus.TRIP && person.statusSince !== null) return text.since(tvTime(person.statusSince));
  return null;
}

function PersonRow({
  person,
  section,
  unit,
  height,
  locale,
  text,
}: {
  readonly person: TvPerson;
  readonly section: WallSection;
  readonly unit: TvBoardData['unit'];
  readonly height: number;
  readonly locale: Locale;
  readonly text: TvText;
}): ReactElement {
  const photoHeight = Math.min(PHOTO_HEIGHT, Math.max(height * 0.8, Math.min(height - 12, 70)));
  const photoWidth = Math.min(PHOTO_WIDTH, photoHeight);
  const width = COLUMN - photoWidth - 16;
  // Выезд — тоже работа, просто не в цеху.
  const working = person.status === LiveStatus.WORKING || person.status === LiveStatus.TRIP;
  const work = working ? person.current[0] : undefined;
  const late = work?.overdue === true;
  const base = Math.max(19, Math.min(25, height * 0.2));
  const small = Math.min(20, base - 1);
  const full = shortName(person.fullName);
  const name = full.length * base * 0.6 <= width ? full : surname(person.fullName);
  const status = work?.orderNumber ?? LIVE_STATUS_LABELS[locale][person.status];
  const time = work === undefined ? statusTime(person, text) : null;
  const roomy = height >= 126;
  // Гладильщик не шьёт: «0 шт» читалось бы как «ничего не сделал».
  const total = `${formatNumber(person.counts.month, 0)} ${text.unit[unit]}`;
  const count = section === 'ironing' && person.counts.month === 0 ? null : roomy ? text.perMonth(total) : total;

  // Просрочка или время — третьей строкой, выработка — четвёртой, а в низкой строке — через точку.
  const extra = late ? text.overdue : time;
  const lines = [extra, count].filter((line) => line !== null);
  const note = lines.length === 0 ? null : roomy ? (lines[0] ?? null) : lines.join(' · ');
  const fourth = roomy ? (lines[1] ?? null) : null;

  return (
    <article style={{ height }}>
      <div className="flex items-center" style={{ height: photoHeight }}>
        <div className={cn('shrink-0', !working && 'opacity-60')}>
          <Photo person={person} width={photoWidth} height={photoHeight} />
        </div>
        {/* Зелёная черта — работает. Место под неё есть у всех: имена стоят ровно. */}
        <span
          aria-hidden
          className={cn('w-[4px] shrink-0', working && 'tv-working')}
          style={{ height: photoHeight, borderRadius: '0 2px 2px 0' }}
        />
        <div className="ml-[12px] whitespace-nowrap leading-[1.3]">
          <p className="font-semibold" style={{ fontSize: fitFont(name, width, base) }}>
            {name}
          </p>
          <p
            className={cn('tabular-nums', late ? 'tv-late font-semibold' : work === undefined && 'tv-second')}
            style={{ fontSize: fitFont(status, width, small) }}
          >
            {status}
          </p>
          {/* Высоты на три строки нет — остаются имя и заказ или статус. */}
          {height >= 84 && note !== null && (
            <p className="tv-second tabular-nums" style={{ fontSize: fitFont(note, width, Math.min(19, small), 0.54) }}>
              {late && <span className="tv-late">{text.overdue}</span>}
              {late ? note.slice(text.overdue.length) : note}
            </p>
          )}
          {fourth !== null && (
            <p className="tv-second tabular-nums" style={{ fontSize: fitFont(fourth, width, Math.min(19, small), 0.54) }}>
              {fourth}
            </p>
          )}
        </div>
      </div>
    </article>
  );
}

function SectionColumn({
  data,
  columns,
  rowHeight,
  locale,
  text,
}: {
  readonly data: SectionData;
  readonly columns: number;
  readonly rowHeight: number;
  readonly locale: Locale;
  readonly text: TvText;
}): ReactElement {
  const { section, people, off, unit } = data;
  const count = people?.length ?? 0;
  const perColumn = Math.max(1, Math.ceil(count / columns));

  return (
    <section style={span(columns)}>
      <Heading
        title={WALL_SECTION_LABELS[locale][section]}
        note={people === null ? null : text.of(count, count + off.length)}
      />
      {people !== null && count === 0 && (
        <p className="tv-second pt-[22px] text-[20px]">{off.length > 0 ? text.nobodyOnShift : text.emptyGroup}</p>
      )}
      <div className="flex pt-[10px]">
        {Array.from({ length: columns }, (_, column) => (
          <div key={column} style={{ width: COLUMN, marginLeft: column === 0 ? 0 : COLUMN_GAP }}>
            {/* Внутренних id на ТВ нет — ключ по имени и месту. */}
            {(people ?? []).slice(column * perColumn, (column + 1) * perColumn).map((person, index) => (
              <PersonRow
                key={`${person.fullName}-${index.toString()}`}
                person={person}
                section={section}
                unit={unit}
                height={rowHeight}
                locale={locale}
                text={text}
              />
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/*                                  Очереди                                   */
/* -------------------------------------------------------------------------- */

const QUEUE_ROW = 62;
/** Заголовок второй очереди с отступом сверху. */
const QUEUE_HEADING = 46 + 26 + 10;

function QueueRow({
  item,
  now,
  height,
  locale,
  text,
}: {
  readonly item: TvQueueItem;
  readonly now: number;
  readonly height: number;
  readonly locale: Locale;
  readonly text: TvText;
}): ReactElement {
  const minutes = item.since === null ? null : Math.max(0, Math.floor((now - new Date(item.since).getTime()) / 60_000));
  const timing =
    minutes === null
      ? item.deadline === null
        ? null
        : text.deadline(formatIsoDateShort(item.deadline))
      : (item.status === QueueStatus.TAKEN ? text.inWork : text.waiting)(text.duration(minutes));
  const who = item.performers[0];

  return (
    <li className="flex flex-col justify-center whitespace-nowrap" style={{ height }}>
      <p className="flex items-baseline justify-between leading-[28px]">
        <span className="text-[21px] font-semibold tabular-nums">{item.orderNumber}</span>
        <span className={cn('text-[18px] tabular-nums', item.overdue ? 'tv-late' : 'tv-second')}>
          {timing ?? (item.overdue ? text.overdue : null)}
        </span>
      </p>
      <p className="tv-second truncate text-[18px] leading-[24px]">
        {QUEUE_STATUS_LABELS[locale][item.status]}
        {who !== undefined && ` · ${shortName(who.name)}`}
      </p>
    </li>
  );
}

function QueueColumn({
  queues,
  showQc,
  showCornice,
  columns,
  height,
  locale,
  text,
}: {
  /** `null` — очереди ещё грузятся. */
  readonly queues: TvWallQueues | null;
  readonly showQc: boolean;
  readonly showCornice: boolean;
  readonly columns: number;
  readonly height: number;
  readonly locale: Locale;
  readonly text: TvText;
}): ReactElement {
  const now = useNow();
  const both = showQc && showCornice;
  const slots = Math.max(2, Math.floor((height - (both ? QUEUE_HEADING : 0)) / QUEUE_ROW));
  const rowHeight = (height - (both ? QUEUE_HEADING : 0)) / slots;
  const qcTotal = queues?.qc?.items.length ?? 0;
  const corniceTotal = queues?.cornice?.items.length ?? 0;
  // Место пополам; короткая очередь отдаёт лишнее длинной.
  const half = Math.floor(slots / 2);
  const qcRows = both ? Math.max(1, Math.min(qcTotal, Math.max(half, slots - corniceTotal))) : slots;

  const list = (title: string, queue: TvQueueList | null | undefined, rows: number, first: boolean): ReactElement => (
    <div style={{ marginTop: first ? 0 : 26 }}>
      <Heading title={title} note={queue == null ? null : queue.total.toString()} />
      <ul className="pt-[10px]">
        {queue?.total === 0 && (
          <li className="tv-second flex items-center text-[20px]" style={{ height: rowHeight }}>
            {text.queueEmpty}
          </li>
        )}
        {(queue?.items ?? []).slice(0, rows).map((item) => (
          <QueueRow key={item.orderNumber} item={item} now={now} height={rowHeight} locale={locale} text={text} />
        ))}
      </ul>
    </div>
  );

  return (
    <aside style={span(columns)}>
      {showQc && list(text.qcTitle, queues?.qc, qcRows, true)}
      {showCornice && list(text.corniceTitle, queues?.cornice, both ? slots - qcRows : slots, !showQc)}
    </aside>
  );
}

/* -------------------------------------------------------------------------- */
/*                         Низ: лучшие и не на смене                          */
/* -------------------------------------------------------------------------- */

function Footer({
  board,
  off,
  locale,
  text,
}: {
  /** Цех: лучшие за месяц — по швеям. `null` — цеха на экране нет. */
  readonly board: TvBoardData | null;
  readonly off: readonly TvPerson[];
  readonly locale: Locale;
  readonly text: TvText;
}): ReactElement | null {
  const best = board?.podium.entries.slice(0, 3) ?? [];
  if (best.length === 0 && off.length === 0) return null;
  const month = board === null ? 1 : Number.parseInt(board.podium.month.slice(5, 7), 10);
  const reasons = [LiveStatus.DAY_OFF, LiveStatus.ABSENT, LiveStatus.FINISHED]
    .map((status) => ({ status, names: off.filter((person) => person.status === status).map((p) => surname(p.fullName)) }))
    .filter((reason) => reason.names.length > 0);

  return (
    <footer className="tv-line shrink-0 border-t pt-[16px] text-[20px] leading-[28px]" style={GRID}>
      {best.length > 0 && board !== null && (
        <div className="whitespace-nowrap" style={span(2)}>
          {/* Узбекская фраза начинается с месяца — с прописной, как и русская. */}
          <p className="font-semibold first-letter:uppercase">{text.leaders(monthName(month, locale).toLowerCase())}</p>
          <p className="tv-second">
            {best.map((entry, index) => (
              <span key={entry.fullName} className="mr-[22px]">
                {(index + 1).toString()}. {surname(entry.fullName)}{' '}
                <span className="tv-ink tabular-nums">{formatNumber(entry.value, 0)}</span>
              </span>
            ))}
          </p>
        </div>
      )}
      {off.length > 0 && (
        <div style={span(best.length > 0 ? 4 : 6)}>
          <p className="font-semibold">
            {WALL_LANE_LABELS[locale].off} <span className="tv-second font-normal">{off.length.toString()}</span>
          </p>
          <p className="tv-second">
            {reasons.map((reason) => (
              <span key={reason.status} className="mr-[22px]">
                {LIVE_STATUS_LABELS[locale][reason.status]}: {reason.names.join(', ')}
              </span>
            ))}
          </p>
        </div>
      )}
    </footer>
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
  const sections = WALL_SECTIONS.map((section) => sectionData(section, groups)).filter((data) => data !== null);
  const workshop = groups.find((entry) => entry.group === MonitorGroup.WORKSHOP);
  const showCornice = groups.some((entry) => entry.group === MonitorGroup.INSTALLATION);
  const both = workshop !== undefined && showCornice;
  // Шесть колонок заняты всегда: одна группа на экране делит их между собой.
  const columnsOf = (section: WallSection): number =>
    both ? (section === 'sewing' ? 2 : 1) : section === 'sewing' ? 3 : section === 'ironing' ? 1 : 2;

  return (
    <div className={cn('tv-wall', idle && 'cursor-none')}>
      <WallCanvas>
        <WallHeader
          groups={groups}
          branchName={branchName}
          lastSuccessAt={lastSuccessAt}
          stale={stale}
          locale={locale}
          text={text}
        />
        <WallBody
          sections={sections}
          columnsOf={columnsOf}
          renderQueues={(height) => (
            <QueueColumn
              queues={queues}
              showQc={workshop !== undefined}
              showCornice={showCornice}
              columns={both ? 1 : 2}
              height={height}
              locale={locale}
              text={text}
            />
          )}
          locale={locale}
          text={text}
        />
        <Footer board={workshop?.board ?? null} off={sections.flatMap((data) => data.off)} locale={locale} text={text} />
      </WallCanvas>
      {overlay}
    </div>
  );
}

function WallBody({
  sections,
  columnsOf,
  renderQueues,
  locale,
  text,
}: {
  readonly sections: readonly SectionData[];
  readonly columnsOf: (section: WallSection) => number;
  readonly renderQueues: (height: number) => ReactElement;
  readonly locale: Locale;
  readonly text: TvText;
}): ReactElement {
  const [ref, area] = useSize();
  const rows = Math.max(
    MIN_ROWS,
    ...sections.map((data) => Math.ceil((data.people?.length ?? 0) / columnsOf(data.section))),
  );
  // 46 — заголовок с линией, 10 — отступ под ним.
  const height = area.height - 46 - 10;

  return (
    <div ref={ref} className="mb-[18px] mt-[34px] min-h-0 flex-1 overflow-hidden">
      {height > 0 && (
        <div style={GRID}>
          {sections.map((data) => (
            <SectionColumn
              key={data.section}
              data={data}
              columns={columnsOf(data.section)}
              rowHeight={height / rows}
              locale={locale}
              text={text}
            />
          ))}
          {renderQueues(height)}
        </div>
      )}
    </div>
  );
}

/** Экран вместо табло: ссылка недействительна или групп на ней нет. */
export function TvMessage({ title, hint }: { readonly title: string; readonly hint: string }): ReactElement {
  return (
    <div className="tv-wall grid place-items-center p-8 text-center">
      <div>
        <h1 className="text-[clamp(28px,3vw,88px)] font-semibold tracking-tight">{title}</h1>
        <p className="tv-second mt-[1vw] text-[clamp(16px,1.4vw,40px)]">{hint}</p>
      </div>
    </div>
  );
}
