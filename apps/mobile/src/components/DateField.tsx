import DateTimePicker, { type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { formatIsoDate } from '@curtain-crm/shared';
import { useState, type ReactElement } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { useLocale } from '../hooks/useLocale';
import { colors, hairline, opacity, radius, sizes, spacing, typography } from '../theme';

import { BottomSheet } from './BottomSheet';
import { Icon } from './Icon';
import { SubmitButton } from './SubmitButton';
import { WebPickerInput } from './WebPickerInput';

/**
 * Дата — системным календарём, а не строкой «2026-09-15» с клавиатуры.
 *
 * Набирать дату цифрами с дефисами стоя у клиента — верный способ получить
 * «2026-9-15» и отказ формы. Календарь у телефона уже есть; он и открывается.
 * Значение наружу уходит той же строкой `YYYY-MM-DD`, что и раньше, поэтому
 * проверки и отправка в вызывающих экранах не меняются.
 *
 * iOS показывает календарь в шторке снизу (сам по себе он вклинился бы в
 * форму), Android — своим диалогом, которому шторка не нужна.
 */
export function DateField({
  value,
  onChange,
  placeholder,
  emptyText,
  invalid = false,
  minimumDate,
  clearable = true,
}: {
  /** `YYYY-MM-DD` или пустая строка. */
  readonly value: string;
  readonly onChange: (value: string) => void;
  /** Имя поля: подпись пустого поля, заголовок шторки и подпись для чтеца. */
  readonly placeholder: string;
  /**
   * Текст пустого поля, если имя уже стоит подписью над ним. Иначе под
   * «Срок» в пустом поле стояло снова «Срок», под «С» — «С», и форма
   * выглядела недоделанной.
   */
  readonly emptyText?: string;
  readonly invalid?: boolean;
  readonly minimumDate?: Date;
  /**
   * Показывать ли «очистить» у выбранной даты.
   *
   * `false` — у обязательного фильтра («День» в кассе и терминальных
   * чеках): пустой день там подменяется сегодняшним, и крестик, который
   * ничего не стирает, выглядел сломанным. Вместо него остаётся значок
   * календаря — поле по-прежнему видно как выбор даты.
   */
  readonly clearable?: boolean;
}): ReactElement {
  const { m, locale } = useLocale();
  const [open, setOpen] = useState(false);
  const [focused, setFocused] = useState(false);

  const selected = value === '' ? new Date() : new Date(`${value}T00:00:00`);

  const apply = (event: DateTimePickerEvent, date?: Date): void => {
    // Android закрывает диалог сам и на «Отмена» присылает `dismissed`.
    if (Platform.OS === 'android') setOpen(false);
    if (event.type === 'dismissed' || date === undefined) return;
    onChange(toIso(date));
  };

  /*
    В браузере (приложение на pardabozor.uz/app) календаря от
    `@react-native-community/datetimepicker` не существует вовсе: у пакета
    нет веб-реализации, и шторка открывалась пустой.

    Календарь берётся у браузера (на телефоне это тот же системный), но
    само поле рисуется тем же, что в приложении, — подпись, дата
    `ДД.ММ.ГГГГ` и значок. Голый `<input type="date">` показывал дату по
    правилам браузера: «10/05/2026» вместо 05.10.2026 (читается как 10 мая),
    «mm/dd/yyyy» вместо подсказки и чёрный значок браузера рядом с нашим.
    Поле браузера невидимо и лежит поверх нашего (`WebPickerInput`).
  */
  const isWeb = Platform.OS === 'web';
  const showClear = clearable && value !== '';
  const content = (
    <>
      <Text style={[styles.value, value === '' ? styles.placeholder : null]} numberOfLines={1}>
        {value === '' ? (emptyText ?? placeholder) : formatIsoDate(value)}
      </Text>
      {/*
        Значок календаря — пока даты нет; с датой на его месте «очистить».
        Оба сразу не помещались в половинное поле («С» / «По»): дата
        обрезалась до «20.11.202».
      */}
      {!showClear && <Icon name="calendar" size={18} color={colors.textMuted} />}
    </>
  );

  return (
    <>
      <View style={styles.control}>
        {isWeb ? (
          <View style={styles.field}>
            {content}
            <WebPickerInput
              type="date"
              value={value}
              label={placeholder}
              onFocusChange={setFocused}
              onChange={onChange}
              {...(minimumDate === undefined ? {} : { min: toIso(minimumDate) })}
            />
          </View>
        ) : (
          <Pressable
            onPress={() => {
              setOpen(true);
            }}
            accessibilityRole="button"
            accessibilityLabel={value === '' ? placeholder : `${placeholder}: ${formatIsoDate(value)}`}
            style={({ pressed }) => [styles.field, pressed ? styles.pressed : null]}
          >
            {content}
          </Pressable>
        )}

        {showClear && (
          <Pressable
            onPress={() => {
              onChange('');
            }}
            accessibilityRole="button"
            accessibilityLabel={m('common.clear')}
            style={({ pressed }) => [styles.clear, pressed ? styles.pressed : null]}
          >
            <Icon name="close" size={18} color={colors.textMuted} />
          </Pressable>
        )}

        {/*
          Рамка — отдельным слоем поверх, а не `borderWidth` самого поля.
          Рамка съедала по точке сверху и снизу, и кнопка внутри выходила 44
          при поле ввода в 46: зона нажатия и замер расходились с видимой
          высотой. Слой нажатий не перехватывает.
        */}
        <View style={[styles.frame, focused ? styles.focused : null, invalid ? styles.invalid : null]} />
      </View>

      {open && Platform.OS === 'android' && (
        <DateTimePicker
          value={selected}
          mode="date"
          display="calendar"
          onChange={apply}
          {...(minimumDate === undefined ? {} : { minimumDate })}
        />
      )}

      {Platform.OS === 'ios' && (
        <BottomSheet
          visible={open}
          title={placeholder}
          onClose={() => {
            setOpen(false);
          }}
        >
          <DateTimePicker
            value={selected}
            mode="date"
            display="inline"
            locale={locale === 'uz' ? 'uz' : 'ru'}
            // Шторка всегда светлая, а календарь брал цвет текста у системной
            // темы: на тёмной системе цифры выходили белым по белому.
            themeVariant="light"
            accentColor={colors.accent}
            onChange={apply}
            {...(minimumDate === undefined ? {} : { minimumDate })}
          />
          {/* Общая кнопка приложения — той же высоты и веса, что в других шторках. */}
          <SubmitButton
            label={m('common.confirm')}
            onPress={() => {
              if (value === '') onChange(toIso(selected));
              setOpen(false);
            }}
          />
        </BottomSheet>
      )}
    </>
  );
}

/** Календарная дата по местному времени — без сдвига через UTC. */
function toIso(date: Date): string {
  const month = (date.getMonth() + 1).toString().padStart(2, '0');
  const day = date.getDate().toString().padStart(2, '0');
  return `${date.getFullYear().toString()}-${month}-${day}`;
}

const styles = StyleSheet.create({
  control: {
    flexDirection: 'row',
    alignItems: 'stretch',
    // Та же высота, что у `Input`: поле даты в форме не ниже соседних полей.
    minHeight: sizes.controlHeight,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
  },
  frame: {
    ...StyleSheet.absoluteFill,
    borderRadius: radius.md,
    borderWidth: hairline,
    borderColor: colors.border,
    pointerEvents: 'none',
  },
  focused: {
    borderColor: colors.accent,
  },
  invalid: {
    borderColor: colors.danger,
  },
  pressed: {
    opacity: opacity.pressed,
  },
  field: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    // Рамка теперь лежит поверх, а не сдвигает содержимое: толщина рамки
    // прибавлена к отступу, чтобы дата стояла по одной вертикали с текстом
    // в соседних полях ввода.
    paddingHorizontal: spacing.md + hairline,
  },
  value: {
    ...typography.body,
    color: colors.textPrimary,
    flex: 1,
  },
  placeholder: {
    color: colors.textMuted,
  },
  clear: {
    // Полная цель для пальца; влево заходит на отступ поля, чтобы крестик
    // стоял от рамки там же, где стоял значок календаря.
    width: sizes.touchTarget,
    marginLeft: -spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
