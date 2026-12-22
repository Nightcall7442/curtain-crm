import type { ReactElement } from 'react';

/**
 * Невидимое поле браузера ПОВЕРХ нашего — его и нажимает палец.
 *
 * Общее для всех полей даты и времени в PWA: `DateField`, `TimeField` и
 * время установки. Вид рисует наше поле под ним, выбор — системный.
 *
 * Раньше нажатие ловила наша кнопка, а календарь открывался программно —
 * `showPicker()`. На айфоне это ненадёжно: Safari открывает календарь на
 * настоящее касание поля, а программный вызов может пройти молча, без
 * ошибки, и запасной путь не включался. Касание самого поля работает везде.
 *
 * `showPicker()` остался для мыши: на компьютере щелчок по тексту поля
 * только ставит курсор, а календарь открывает один лишь значок браузера.
 *
 * Родитель обязан быть `View` размером с нажимаемую область.
 */
export function WebPickerInput({
  type,
  value,
  label,
  min,
  onChange,
  onFocusChange,
}: {
  readonly type: 'date' | 'time';
  readonly value: string;
  /** Имя поля для чтеца. */
  readonly label: string;
  readonly min?: string;
  readonly onChange: (value: string) => void;
  /** Само поле невидимо, поэтому фокус показывает рамка нашего поля. */
  readonly onFocusChange: (focused: boolean) => void;
}): ReactElement {
  return (
    <input
      type={type}
      value={value}
      aria-label={label}
      {...(min === undefined ? {} : { min })}
      onChange={(event) => {
        onChange(event.target.value);
      }}
      onFocus={() => {
        onFocusChange(true);
      }}
      onBlur={() => {
        onFocusChange(false);
      }}
      onClick={(event) => {
        if (!window.matchMedia('(pointer: fine)').matches) return;
        try {
          event.currentTarget.showPicker();
        } catch {
          // Старый браузер: остаётся ввод с клавиатуры.
        }
      }}
      style={overlay}
    />
  );
}

const overlay = {
  position: 'absolute',
  left: 0,
  top: 0,
  width: '100%',
  height: '100%',
  margin: 0,
  padding: 0,
  border: 'none',
  boxSizing: 'border-box',
  opacity: 0,
  cursor: 'pointer',
  // Мельче 16 точек Safari на айфоне приближает страницу при касании поля.
  fontSize: 16,
} as const;
