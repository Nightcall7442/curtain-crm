/**
 * Рисует полотно шторы: складки, подол, бахрома.
 *
 * Один раз в холст, а не градиентами CSS: складки у настоящей ткани разной
 * ширины и подол по ним волнистый, а телевизору потом остаётся двигать
 * готовую картинку.
 */

export interface FabricColor {
  readonly shade: readonly [number, number, number];
  readonly base: readonly [number, number, number];
  readonly light: readonly [number, number, number];
}

export interface FabricOptions {
  readonly width: number;
  readonly height: number;
  readonly color: FabricColor;
  /** У каждого человека складки свои. */
  readonly seed: number;
  /** План выполнен — подол с латунной бахромой. */
  readonly fringe: boolean;
}

/** Запас под волну подола и бахрому — ниже отметки, до которой висит штора. */
export const HEM_SPARE = 16;

const mix = (a: readonly [number, number, number], b: readonly [number, number, number], t: number): string => {
  const at = (index: 0 | 1 | 2): number => Math.round(a[index] + (b[index] - a[index]) * t);
  return `rgb(${at(0).toString()},${at(1).toString()},${at(2).toString()})`;
};

export function drawFabric(canvas: HTMLCanvasElement, { width, height, color, seed, fringe }: FabricOptions): void {
  const density = 2;
  canvas.width = Math.ceil(width * density);
  canvas.height = Math.ceil((height + HEM_SPARE) * density);
  const ctx = canvas.getContext('2d');
  if (ctx === null) return;
  ctx.scale(density, density);
  ctx.clearRect(0, 0, width, height + HEM_SPARE);

  const folds = Math.max(3, Math.round(width / 27));
  const step = 1 / density;
  const phaseAt = (x: number): number => {
    const u = x / width;
    return Math.PI * 2 * (folds * u + 0.32 * Math.sin(u * 5.1 + seed) + 0.17 * Math.sin(u * 12.7 + seed * 2.3));
  };
  const hemAt = (x: number): number => height + 3.5 * Math.sin(phaseAt(x) - 0.6);

  for (let x = 0; x < width; x += step) {
    const phase = phaseAt(x);
    // Гребень складки узкий и светлый, впадина широкая и тёмная, со второй, мелкой волной.
    const ridge = Math.pow(0.5 + 0.5 * Math.cos(phase), 1.5);
    const fine = 0.07 * Math.sin(phase * 2.6 + seed);
    const thread = (Math.sin(x * 91.7 + seed * 13) * 43758.5453) % 1;
    const light = Math.min(1, Math.max(0, ridge * 0.92 + fine + thread * 0.045));
    ctx.fillStyle = light < 0.5 ? mix(color.shade, color.base, light * 2) : mix(color.base, color.light, (light - 0.5) * 2);
    ctx.fillRect(x, 0, step + 0.3, hemAt(x));
  }

  // Свет падает сверху, у карниза — тень от него самого.
  ctx.globalCompositeOperation = 'source-atop';
  const fall = ctx.createLinearGradient(0, 0, 0, height);
  fall.addColorStop(0, 'rgba(0,0,0,0.5)');
  fall.addColorStop(0.07, 'rgba(255,255,255,0.07)');
  fall.addColorStop(0.55, 'rgba(0,0,0,0)');
  fall.addColorStop(1, 'rgba(0,0,0,0.28)');
  ctx.fillStyle = fall;
  ctx.fillRect(0, 0, width, height + HEM_SPARE);
  ctx.globalCompositeOperation = 'source-over';

  // Подшитый подол: строчка идёт по той же волне, что и край.
  ctx.lineWidth = 1.6;
  ctx.setLineDash([6, 4]);
  ctx.strokeStyle = fringe ? 'rgba(236,200,120,0.95)' : 'rgba(255,255,255,0.34)';
  ctx.beginPath();
  for (let x = 2; x <= width - 2; x += 2) ctx.lineTo(x, hemAt(x) - 9);
  ctx.stroke();
  ctx.setLineDash([]);

  if (fringe) {
    ctx.lineWidth = 1.7;
    for (let x = 1.5; x < width - 1; x += 3.4) {
      ctx.strokeStyle = mix([150, 108, 44], [246, 214, 138], 0.5 + 0.5 * Math.cos(phaseAt(x)));
      ctx.beginPath();
      ctx.moveTo(x, hemAt(x) - 1);
      ctx.lineTo(x + Math.sin(x + seed) * 0.8, hemAt(x) + 11);
      ctx.stroke();
    }
  }
}
