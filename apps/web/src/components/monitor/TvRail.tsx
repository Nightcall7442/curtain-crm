'use client';

import {
  fitStatusLanes,
  LIVE_STATUS_LABELS,
  LiveStatus,
  MonitorGroup,
  monthName,
  shortName,
  sortPeople,
  WALL_LANE_LABELS,
  WALL_LANES,
  wallLaneOf,
  type Locale,
  type MonitorGroup as MonitorGroupName,
  type WallLane,
} from '@curtain-crm/shared';
import { useEffect, useRef, useState, type ReactElement } from 'react';

import { cn, formatNumber, initials } from '@/lib/utils';

import { drawFabric, HEM_SPARE, type FabricColor } from './fabric';
import type { TvText } from './tvLabels';
import { tvTime, useSize, type TvBoardData } from './tvRuntime';

/**
 * Карниз с людьми группы: человек — штора, её длина — доля плана месяца.
 *
 * В цеху шьют шторы, поэтому «до пола — готово» понятно без подписи и с
 * другого конца зала. Цвет ткани — статус; лента сантиметра слева — шкала;
 * белые метки по краям шторы — где человеку надо быть сегодня.
 */

type TvPerson = TvBoardData['people'][number];

/** Ткань каждого статуса — цвета, которые не спутать издалека. */
const FABRIC: Readonly<Record<WallLane, FabricColor>> = {
  working: { shade: [6, 58, 38], base: [22, 132, 86], light: [74, 200, 142] },
  trip: { shade: [58, 34, 84], base: [122, 82, 164], light: [178, 142, 214] },
  break: { shade: [104, 42, 14], base: [196, 98, 42], light: [240, 156, 92] },
  idle: { shade: [26, 52, 82], base: [68, 112, 158], light: [130, 172, 210] },
  off: { shade: [36, 38, 35], base: [70, 73, 68], light: [104, 107, 100] },
};
const swatch = ([r, g, b]: readonly [number, number, number]): string => `rgb(${r.toString()},${g.toString()},${b.toString()})`;

/** Левое поле: название группы вдоль стены и лента сантиметра. */
const GUTTER = 122;
const LANE_HEADER = 44;
const ROW_GAP = 18;
/** Штора уже этого — людей лучше развесить на два карниза. */
const MIN_CURTAIN = 104;
/** Уже этого состав заказа и инициал не входят — остаются фамилия и номер. */
const COMPACT = 150;
const MAX_CURTAIN = 200;
/** От верха ряда до карниза и от карниза до ткани. */
const RAIL_Y = 12;
const FABRIC_Y = 20;

interface RowGeometry {
  readonly height: number;
  readonly photo: number;
  readonly label: number;
  /** Отметка 0% — сразу под биркой. */
  readonly zero: number;
  /** Отметка 100%. */
  readonly floor: number;
}

function rowGeometry(height: number, compact: boolean): RowGeometry {
  const label = compact ? 62 : 108;
  const floor = height - HEM_SPARE;
  const photo = Math.max(48, Math.min(168, (floor - FABRIC_Y - label) * 0.52));
  return { height, photo, label, zero: FABRIC_Y + 10 + photo + label, floor };
}

/** Строка бирки, когда заказа в руках нет: до какого времени перерыв или почему никого. */
function tagLine(
  person: TvPerson,
  lane: WallLane,
  group: MonitorGroupName,
  locale: Locale,
  text: TvText,
  compact: boolean,
): string | null {
  if (lane === 'trip' && person.statusSince !== null) return text.since(tvTime(person.statusSince));
  if (lane === 'break' && person.statusUntil !== null) return text.until(tvTime(person.statusUntil));
  if (lane === 'idle') {
    if (group !== MonitorGroup.WORKSHOP || person.workstation === null) return null;
    return compact ? `№${person.workstation.toString()}` : text.workstation(person.workstation);
  }
  if (person.status === LiveStatus.FINISHED && person.statusSince !== null) return text.until(tvTime(person.statusSince));
  return LIVE_STATUS_LABELS[locale][person.status];
}

function Fabric({ width, height, lane, seed, fringe }: {
  readonly width: number;
  readonly height: number;
  readonly lane: WallLane;
  readonly seed: number;
  readonly fringe: boolean;
}): ReactElement {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (ref.current !== null) drawFabric(ref.current, { width, height, color: FABRIC[lane], seed, fringe });
  }, [width, height, lane, seed, fringe]);
  return <canvas ref={ref} aria-hidden className="block" style={{ width, height: height + HEM_SPARE }} />;
}

/** Фото на шторе; нет его — инициалы, вышитые латунной ниткой прямо по ткани. */
function Portrait({ person, dimmed, height }: {
  readonly person: TvPerson;
  readonly dimmed: boolean;
  readonly height: number;
}): ReactElement {
  const [brokenUrl, setBrokenUrl] = useState<string | null>(null);
  if (person.photoUrl === null || person.photoUrl === brokenUrl) {
    return (
      <span
        className="flex h-full w-full items-end justify-center font-editorial leading-none font-bold text-[#f0d08c] [text-shadow:0_2px_3px_rgb(0_0_0/0.55)]"
        style={{ fontSize: Math.min(84, height * 0.62), opacity: dimmed ? 0.45 : 1 }}
      >
        {initials(person.fullName)}
      </span>
    );
  }
  return (
    <img
      src={person.photoUrl}
      alt={person.fullName}
      decoding="async"
      onError={() => {
        setBrokenUrl(person.photoUrl);
      }}
      className={cn('h-full w-full rounded-[3px] object-cover object-[50%_25%]', dimmed && 'opacity-60 grayscale')}
    />
  );
}

function Curtain({ person, lane, group, unit, width, row, share, place, month, locale, text }: {
  readonly person: TvPerson;
  readonly lane: WallLane;
  readonly group: MonitorGroupName;
  readonly unit: TvBoardData['unit'];
  readonly width: number;
  readonly row: RowGeometry;
  /** Доля полной длины; больше единицы — план перевыполнен. */
  readonly share: number;
  /** Место в прошлом месяце, 1–3; иначе `null`. */
  readonly place: number | null;
  readonly month: string;
  readonly locale: Locale;
  readonly text: TvText;
}): ReactElement {
  const compact = width < COMPACT;
  const work = lane === 'working' || lane === 'trip' ? person.current[0] : undefined;
  const line = work === undefined ? tagLine(person, lane, group, locale, text, compact) : null;
  const done = share >= 1;
  const range = row.floor - row.zero;
  const hem = row.zero + range * Math.min(1, Math.max(0, share));
  const full = row.floor - FABRIC_Y;
  const seed = [...person.fullName].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 997, 7) / 50;

  // Штора опускается сверху: сначала собрана у карниза, потом доходит до своей длины.
  const [hung, setHung] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setHung(true);
    }, 60);
    return () => {
      window.clearTimeout(timer);
    };
  }, []);
  const lift = (hung ? hem : row.zero) - row.floor;
  // Число — под подолом; у длинной шторы места под ним нет, и оно ложится на ткань.
  const inside = row.floor - hem < 46;
  const expected =
    person.plan === null || lane === 'off' ? null : row.zero + range * Math.min(1, person.plan.expectedPercent / 100);

  return (
    <article className="relative" style={{ width, height: row.height }}>
      {/* Кольца на карнизе. */}
      {[0.12, 0.5, 0.88].map((at) => (
        <span
          key={at}
          aria-hidden
          className="absolute h-[18px] w-[12px] rounded-full border-[3px] border-[#d9b268]"
          style={{ left: width * at - 6, top: RAIL_Y - 5 }}
        />
      ))}

      <div
        className={cn('absolute left-0 overflow-hidden', lane === 'working' && 'wall-sway')}
        style={{ top: FABRIC_Y, width, height: full + HEM_SPARE, animationDelay: `${(-seed * 0.7).toFixed(2)}s` }}
      >
        <div className="wall-drop" style={{ transform: `translateY(${lift.toFixed(1)}px)` }}>
          <Fabric width={width} height={full} lane={lane} seed={seed} fringe={done} />
        </div>
      </div>

      {/* По краям, а не во всю ширину: посередине число, и нитка его перечёркивала. */}
      {expected !== null && (
        <span
          aria-hidden
          className="absolute left-0 right-0 flex justify-between"
          style={{ top: expected - 2 }}
        >
          <span className="h-[4px] bg-white shadow-[0_1px_3px_rgb(0_0_0/0.7)]" style={{ width: width * 0.17 }} />
          <span className="h-[4px] bg-white shadow-[0_1px_3px_rgb(0_0_0/0.7)]" style={{ width: width * 0.17 }} />
        </span>
      )}

      <div className="absolute" style={{ top: FABRIC_Y + 6, left: 10, right: 10, height: row.photo - 4 }}>
        <Portrait person={person} dimmed={lane === 'off'} height={row.photo} />
        {place !== null && (
          <span
            className="absolute left-[-10px] top-[2px] whitespace-nowrap rounded-[3px] bg-[#e6bd6a] px-[8px] text-[18px] font-bold leading-[26px] text-[#2a1c05] shadow-[0_2px_5px_rgb(0_0_0/0.45)]"
          >
            №{place.toString()}
            {!compact && ` · ${month}`}
          </span>
        )}
      </div>

      {/* Бирка: светлая, как настоящая вшивная, — имя и заказ читаются на любой ткани. */}
      <div
        className="absolute flex flex-col justify-center overflow-hidden rounded-[3px] leading-[1.22] shadow-[0_3px_8px_rgb(0_0_0/0.4)]"
        style={{
          top: FABRIC_Y + 6 + row.photo,
          left: 4,
          right: 4,
          padding: compact ? '0 5px' : '0 7px',
          height: row.label - 4,
          backgroundColor: lane === 'off' ? '#a9a596' : '#f3ead8',
          color: '#17211c',
        }}
      >
        <p className="truncate font-bold" style={{ fontSize: compact ? 18 : 22, letterSpacing: '-0.02em' }}>
          {compact ? (person.fullName.trim().split(/\s+/)[0] ?? person.fullName) : shortName(person.fullName)}
        </p>
        {work !== undefined && (
          <p
            className={cn('truncate font-mono font-bold', work.overdue && 'text-[#b3261e]')}
            style={{ fontSize: compact ? 18 : 21, letterSpacing: compact ? '-0.07em' : '-0.04em' }}
          >
            {work.orderNumber}
          </p>
        )}
        {work !== undefined && !compact && <p className="truncate text-[18px] tracking-[-0.02em]">{work.items.text}</p>}
        {work?.overdue === true && !compact && (
          <p className="truncate text-[18px] font-bold leading-[1.1] text-[#b3261e]">{text.overdue}</p>
        )}
        {line !== null && <p className="truncate text-[18px] tracking-[-0.02em]">{line}</p>}
      </div>

      <p
        className="wall-drop absolute left-0 right-0 top-0 whitespace-nowrap text-center font-editorial font-bold leading-none text-[#f3ead8] [font-variant-numeric:lining-nums] [text-shadow:0_2px_4px_rgb(0_0_0/0.6)]"
        style={{ transform: `translateY(${((hung ? hem : row.zero) + (inside ? -46 : 12)).toFixed(1)}px)` }}
      >
        <span className="text-[34px]">{formatNumber(person.counts.month, 0)}</span>
        {!compact && <span className="ml-[5px] font-sans text-[18px] font-medium">{text.unit[unit]}</span>}
      </p>
    </article>
  );
}

/** Лента сантиметра: 0 — под биркой, низ — пол. */
function Tape({ row, top, bottom }: { readonly row: RowGeometry; readonly top: string; readonly bottom: string }): ReactElement {
  const length = row.floor - row.zero;
  const ticks = Math.max(4, Math.floor(length / 9));
  return (
    <div
      className="absolute w-[54px] rounded-[2px] bg-[#e9c65a] text-[18px] font-bold leading-none text-[#231a04] shadow-[0_3px_8px_rgb(0_0_0/0.4)]"
      style={{ left: 54, top: row.zero, height: length }}
    >
      {Array.from({ length: ticks - 1 }, (_, index) => {
        const at = (length * (index + 1)) / ticks;
        // Внизу место занято подписью «100%».
        if (at > length - 26) return null;
        return (
          <span
            key={index}
            aria-hidden
            className="absolute right-0 h-[2px] bg-[#231a04]"
            style={{ top: at, width: (index + 1) % 5 === 0 ? 20 : 10 }}
          />
        );
      })}
      <span className="absolute left-[4px] top-[5px]">{top}</span>
      <span className="absolute bottom-[5px] left-[4px] tracking-tight">{bottom}</span>
    </div>
  );
}

export function TvRail({ group, board, locale, text }: {
  readonly group: MonitorGroupName;
  /** `null` — снимок ещё грузится. */
  readonly board: TvBoardData | null;
  readonly locale: Locale;
  readonly text: TvText;
}): ReactElement {
  const [ref, area] = useSize();
  const people = board === null ? [] : sortPeople(board.people, 'place');
  const byLane = WALL_LANES.map((lane) => people.filter((person) => wallLaneOf(person.status) === lane));
  const width = Math.max(0, area.width - GUTTER);
  const gap = 10;
  const laneGap = 30;
  const minWidths = WALL_LANES.map((lane) => WALL_LANE_LABELS[locale][lane].length * 12.5 + 64);

  const fitIn = (rows: number): ReturnType<typeof fitStatusLanes> =>
    fitStatusLanes(
      byLane.map((list) => list.length),
      { width, height: area.height, gap, laneGap, laneHeader: LANE_HEADER, minWidths, rows },
    );
  // Один карниз, пока шторы не слишком узкие; больше трёх рядов по высоте не прочесть.
  const fit = [1, 2, 3].map(fitIn).find((option) => option.tile >= MIN_CURTAIN) ?? fitIn(3);
  const tile = Math.min(MAX_CURTAIN, fit.tile);
  const rows = Math.max(1, fit.rows);
  const rowHeight = (area.height - LANE_HEADER - (rows - 1) * ROW_GAP) / rows;
  const row = rowGeometry(rowHeight, tile < COMPACT || rows > 1);

  /*
    Длина шторы — доля плана. Плана ни у кого нет — доля от лучшего в
    группе, и на ленте вместо процентов штуки. У одного человека без плана
    среди людей с планом мерка — средний план группы.
  */
  const targets = people.map((person) => person.plan?.target ?? 0).filter((target) => target > 0);
  const byPlan = targets.length > 0;
  const averageTarget = targets.reduce((sum, target) => sum + target, 0) / Math.max(1, targets.length);
  const best = Math.max(1, ...people.map((person) => person.counts.month));
  const shareOf = (person: TvPerson): number =>
    person.plan !== null && person.plan.target > 0
      ? person.counts.month / person.plan.target
      : // Без плана «выполнен» не бывает — до бахромы такая штора не доходит.
        Math.min(0.999, person.counts.month / (byPlan ? averageTarget : best));

  const podium = new Map(board?.podium.entries.slice(0, 3).map((entry, index) => [entry.fullName, index + 1]));
  const month = board === null ? '' : monthName(Number.parseInt(board.podium.month.slice(5, 7), 10), locale).toLowerCase();

  return (
    <section ref={ref} className="relative h-full w-full">
      <h2
        className="absolute left-0 top-0 flex h-full w-[44px] rotate-180 items-center justify-center whitespace-nowrap font-editorial text-[36px] font-bold leading-none text-[#e6bd6a]"
        style={{ writingMode: 'vertical-rl', textOrientation: 'sideways' }}
      >
        {text.groupTitle[group]}
      </h2>

      {board !== null && people.length === 0 && (
        <p className="absolute left-[122px] top-[45%] text-[24px] text-[#c9c3b2]">{text.emptyGroup}</p>
      )}

      {area.width > 0 &&
        people.length > 0 &&
        board !== null &&
        Array.from({ length: rows }, (_, index) => {
          const top = LANE_HEADER + index * (rowHeight + ROW_GAP);
          return (
            <div key={index} className="absolute left-0 right-0" style={{ top, height: rowHeight }}>
              <span
                aria-hidden
                className="absolute right-0 h-[9px] rounded-full bg-[linear-gradient(180deg,#f6dc9d,#c4963f_55%,#7d5a1f)] shadow-[0_5px_9px_rgb(0_0_0/0.45)]"
                style={{ left: GUTTER - 20, top: RAIL_Y }}
              />
              {/* Пол: сюда доходит штора с выполненным планом. */}
              <span
                aria-hidden
                className="absolute right-0 h-[3px] bg-[#e6bd6a]/70"
                style={{ left: 54, top: row.floor + 1 }}
              />
              <Tape row={row} top="0" bottom={byPlan ? '100%' : best.toString()} />
            </div>
          );
        })}

      {area.width > 0 && board !== null && people.length > 0 && (
        <div className="absolute bottom-0 right-0 top-0 flex justify-between" style={{ left: GUTTER }}>
          {WALL_LANES.map((lane, index) => {
            const list = byLane[index] ?? [];
            const cols = fit.cols[index] ?? 0;
            if (list.length === 0 || cols === 0) return null;
            return (
              <div
                key={lane}
                className="relative shrink-0"
                style={{ width: Math.max(cols * tile + (cols - 1) * gap, Math.min(minWidths[index] ?? 0, width)) }}
              >
                <p className="flex items-center whitespace-nowrap" style={{ height: LANE_HEADER - 6 }}>
                  <span
                    aria-hidden
                    className="mr-[10px] h-[20px] w-[20px] rounded-[3px]"
                    style={{ backgroundColor: swatch(FABRIC[lane].light) }}
                  />
                  <span className="text-[22px] font-semibold">{WALL_LANE_LABELS[locale][lane]}</span>
                  <span className="ml-[10px] font-editorial text-[30px] font-bold leading-none [font-variant-numeric:lining-nums] text-[#e6bd6a]">
                    {list.length.toString()}
                  </span>
                </p>
                {/* Внутренних id на ТВ нет — ключ по имени и месту. */}
                {list.map((person, at) => (
                  <div
                    key={`${person.fullName}-${at.toString()}`}
                    className="absolute"
                    style={{
                      left: (at % cols) * (tile + gap),
                      top: LANE_HEADER + Math.floor(at / cols) * (rowHeight + ROW_GAP),
                    }}
                  >
                    <Curtain
                      person={person}
                      lane={lane}
                      group={group}
                      unit={board.unit}
                      width={tile}
                      row={row}
                      share={shareOf(person)}
                      place={podium.get(person.fullName) ?? null}
                      month={month}
                      locale={locale}
                      text={text}
                    />
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
