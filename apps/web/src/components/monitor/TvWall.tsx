'use client';

import {
  formatIsoDateShort,
  isoWeekdayOf,
  MonitorGroup,
  monthNameGenitive,
  QUEUE_STATUS_LABELS,
  QueueStatus,
  shortName,
  weekdayName,
  workshopToday,
  type Locale,
  type MonitorGroup as MonitorGroupName,
  type QueueStatus as QueueStatusName,
} from '@curtain-crm/shared';
import { useEffect, useState, type ReactElement, type ReactNode } from 'react';

import type { RouterOutputs } from '@/lib/trpc';
import { cn, formatNumber } from '@/lib/utils';

import { TV_TEXT, type TvText } from './tvLabels';
import { TvRail } from './TvRail';
import { tvTime, useSize, type TvBoardData } from './tvRuntime';

/**
 * ТВ «всё сразу» — мастерская штор, а не панель показателей.
 *
 * Заказчик (переписка 25.10): «все должны быть видны: швеи по статусам,
 * установщики по статусам; справа — контроль качества, очередь с
 * исполнителями; рядом — очередь на карнизы: номер заказа, исполнитель,
 * статус». Люди — шторы на карнизе (`TvRail`), очереди — бумажные бирки.
 *
 * Экран рисуется на холсте шириной 1920 и целиком масштабируется под
 * телевизор (`WallCanvas`): браузер ТВ с матрицей Full HD часто сообщает
 * странице 960×540, и размеры «от ширины окна» давали на каждом телевизоре
 * свою раскладку. Текста мельче 18 точек холста нет.
 *
 * Отступы — `margin`, а не `gap`: браузеры ТВ 2020–2021 годов (Chrome
 * 76–79) не знают его во flex.
 */

export type { TvBoardData } from './tvRuntime';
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

function tvDate(now: number, locale: Locale): string {
  const { year, month, day } = workshopToday(new Date(now));
  const weekday = weekdayName(isoWeekdayOf(new Date(Date.UTC(year, month - 1, day))), locale).toLowerCase();
  return locale === 'uz'
    ? `${weekday}, ${day.toString()}-${monthNameGenitive(month, locale)}`
    : `${weekday}, ${day.toString()} ${monthNameGenitive(month, locale)}`;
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

/** Ширина холста: все размеры табло — в его пикселях. */
const CANVAS_WIDTH = 1920;

/**
 * Холст 1920 точек шириной, растянутый под экран.
 *
 * Высота — по пропорциям экрана, поэтому полей нет ни на 16:9, ни на 16:10.
 * До первого замера ничего не рисуем: кадр в чужом масштабе мигнул бы при
 * каждой плановой перезагрузке.
 */
function WallCanvas({ children }: { readonly children: ReactNode }): ReactElement {
  const [ref, screen] = useSize();
  const scale = screen.width / CANVAS_WIDTH;
  return (
    <div ref={ref} className="absolute left-0 top-0 h-full w-full overflow-hidden">
      {scale > 0 && (
        <div
          className="flex flex-col px-[36px] pb-[20px] pt-[24px]"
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

/* -------------------------------------------------------------------------- */
/*                                   Шапка                                    */
/* -------------------------------------------------------------------------- */

function Figure({ value, unit, label }: { readonly value: string; readonly unit?: string; readonly label: string }): ReactElement {
  return (
    <p className="ml-[52px] whitespace-nowrap leading-none">
      <span className="font-editorial text-[54px] font-bold">{value}</span>
      {unit !== undefined && <span className="ml-[8px] text-[24px]">{unit}</span>}
      <span className="mt-[8px] block text-[21px] text-[#c9c3b2]">{label}</span>
    </p>
  );
}

function WallHeader({ groups, branchName, lastSuccessAt, stale, locale, text }: {
  readonly groups: readonly TvWallGroup[];
  readonly branchName: string | null;
  readonly lastSuccessAt: Date | null;
  readonly stale: boolean;
  readonly locale: Locale;
  readonly text: TvText;
}): ReactElement {
  const now = useNow();
  const offline = stale && lastSuccessAt !== null;
  const boards = groups.map((entry) => entry.board).filter((board): board is TvBoardData => board !== null);
  const onShift = boards.reduce((sum, board) => sum + board.summary.onShift, 0);
  const headcount = boards.reduce((sum, board) => sum + board.summary.headcount, 0);

  const planned = boards.some((board) => board.people.some((person) => person.plan !== null));
  const legend = planned ? text.legend : text.legendBest;

  return (
    <header className="flex h-[96px] shrink-0 items-center">
      <p className="font-editorial text-[100px] font-bold leading-none [font-variant-numeric:lining-nums_tabular-nums]">{tvTime(now)}</p>
      <div className="ml-[28px]">
        <p className="whitespace-nowrap text-[28px] font-semibold leading-tight">{tvDate(now, locale)}</p>
        {offline ? (
          <p className="mt-[4px] whitespace-nowrap rounded-[3px] bg-[#b3261e] px-[10px] text-[21px] font-bold leading-[30px] text-white">
            {text.offline} · {text.dataFrom(tvTime(lastSuccessAt))}
          </p>
        ) : (
          <p className="mt-[4px] max-w-[660px] truncate text-[21px] text-[#c9c3b2]">
            {lastSuccessAt === null ? text.connecting : [branchName, legend].filter((part) => part !== null).join(' · ')}
          </p>
        )}
      </div>
      <div className="ml-auto flex items-center [font-variant-numeric:lining-nums]">
        {boards.length > 0 && <Figure value={text.of(onShift, headcount)} label={text.onShift} />}
        {groups.map(({ group, board }) =>
          board === null ? null : (
            <Figure
              key={group}
              value={formatNumber(board.summary.monthTotal, 0)}
              unit={text.unit[board.unit]}
              label={group === MonitorGroup.WORKSHOP ? text.sewnMonth : text.installedMonth}
            />
          ),
        )}
      </div>
      <img src="/logo.png" alt="Design House" className="ml-[60px] h-[84px] w-auto" />
    </header>
  );
}

/* -------------------------------------------------------------------------- */
/*                                   Бирки                                    */
/* -------------------------------------------------------------------------- */

/** Цвет штампа на бирке — тёмный: печать по светлой бумаге. */
const STAMP: Readonly<Record<QueueStatusName, string>> = {
  [QueueStatus.SEWN]: '#6b3f8f',
  [QueueStatus.CHECKING]: '#1c5f8c',
  [QueueStatus.FAILED]: '#b3261e',
  [QueueStatus.WAITING]: '#8a5200',
  [QueueStatus.TAKEN]: '#17694a',
};

const TICKET = 88;
const TICKET_GAP = 9;

function Ticket({ item, now, locale, text }: {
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
  const names = item.performers.map((person) => shortName(person.name)).join(', ');

  return (
    <li
      className="relative flex flex-col justify-center rounded-[4px] bg-[#f3ead8] pl-[46px] pr-[16px] text-[#17211c] shadow-[0_4px_10px_rgb(0_0_0/0.35)]"
      style={{ height: TICKET, marginBottom: TICKET_GAP }}
    >
      {/* Отверстие под нитку, как у бирки на рулоне. */}
      <span aria-hidden className="absolute left-[14px] top-[36px] h-[16px] w-[16px] rounded-full bg-[#12231c] shadow-[0_0_0_3px_#c4963f]" />
      <p className="flex items-center justify-between leading-none">
        <span className="font-mono text-[30px] font-bold tracking-tight">{item.orderNumber}</span>
        <span
          className="ml-[10px] truncate rounded-[3px] border-[2px] px-[8px] text-[18px] font-bold leading-[26px]"
          style={{ color: STAMP[item.status], borderColor: STAMP[item.status] }}
        >
          {QUEUE_STATUS_LABELS[locale][item.status]}
        </span>
      </p>
      <p className="mt-[7px] flex items-baseline justify-between text-[20px] leading-[1.2]">
        <span className="truncate">{names === '' ? text.noPerformer : names}</span>
        {(timing !== null || item.overdue) && (
          <span className={cn('ml-[10px] shrink-0 font-semibold', item.overdue && 'text-[#b3261e]')}>{timing ?? text.overdue}</span>
        )}
      </p>
    </li>
  );
}

function TicketQueue({ title, queue, locale, text }: {
  readonly title: string;
  /** `null` — очередь ещё грузится. */
  readonly queue: TvQueueList | null;
  readonly locale: Locale;
  readonly text: TvText;
}): ReactElement {
  const now = useNow();
  const [ref, area] = useSize();
  const fits = Math.max(1, Math.floor((area.height + TICKET_GAP) / (TICKET + TICKET_GAP)));
  const visible = (queue?.items ?? []).slice(0, fits);
  const hidden = (queue?.total ?? 0) - visible.length;

  return (
    <section className="flex min-h-0 flex-1 flex-col">
      <h2 className="flex h-[44px] shrink-0 items-baseline whitespace-nowrap">
        <span className="font-editorial text-[30px] font-bold text-[#e6bd6a]">{title}</span>
        {hidden > 0 && <span className="ml-auto text-[21px] text-[#c9c3b2]">{text.more(hidden)}</span>}
      </h2>
      <div ref={ref} className="min-h-0 flex-1 overflow-hidden">
        {queue !== null && queue.total === 0 ? (
          <p className="pt-[24px] text-[24px] text-[#c9c3b2]">{text.queueEmpty}</p>
        ) : (
          <ul>
            {area.height > 0 &&
              visible.map((item) => <Ticket key={item.orderNumber} item={item} now={now} locale={locale} text={text} />)}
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
  const showQc = groups.some((entry) => entry.group === MonitorGroup.WORKSHOP);
  const showCornice = groups.some((entry) => entry.group === MonitorGroup.INSTALLATION);

  // Высота карниза — по числу людей, но не меньше двух пятых: пустая группа не сжимается в щель.
  const total = groups.reduce((sum, entry) => sum + (entry.board?.people.length ?? 1), 0);
  const weight = (entry: TvWallGroup): number => Math.max(entry.board?.people.length ?? 1, total * 0.42, 1);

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

        <div className="mt-[18px] flex min-h-0 flex-1">
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            {groups.map((entry, index) => (
              <div
                key={entry.group}
                className="min-h-0"
                style={{ flexGrow: weight(entry), flexBasis: 0, marginTop: index === 0 ? 0 : 14 }}
              >
                <TvRail group={entry.group} board={entry.board} locale={locale} text={text} />
              </div>
            ))}
          </div>

          <aside className="ml-[36px] flex min-h-0 w-[464px] shrink-0 flex-col">
            {showQc && <TicketQueue title={text.qcTitle} queue={queues === null ? null : queues.qc} locale={locale} text={text} />}
            {showCornice && (
              <TicketQueue title={text.corniceTitle} queue={queues === null ? null : queues.cornice} locale={locale} text={text} />
            )}
          </aside>
        </div>
      </WallCanvas>

      {overlay}
    </div>
  );
}

/** Экран вместо табло: ссылка недействительна или групп на ней нет. */
export function TvMessage({ title, hint }: { readonly title: string; readonly hint: string }): ReactElement {
  return (
    <div className="tv-wall grid place-items-center p-8 text-center">
      <div>
        <h1 className="font-editorial text-[clamp(28px,3.4vw,120px)] font-bold">{title}</h1>
        <p className="mt-[1vw] text-[clamp(16px,1.6vw,56px)] text-[#c9c3b2]">{hint}</p>
      </div>
    </div>
  );
}
