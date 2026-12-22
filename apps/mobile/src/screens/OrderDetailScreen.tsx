import {
  AWAITING_PAYMENT_LABEL,
  canEditOrder,
  formatIsoDate,
  formatPhone,
  isAwaitingPayment,
  ORDER_ITEM_KIND_LABELS,
  ORDER_STAGE_FEE_LABELS,
  ORDER_STATUS_LABELS,
  ORDER_STATUS_PHASE,
  ORDER_TYPE_LABELS,
  type OrderStatus,
  OrderStatus as OrderStatusValue,
  OrderType,
  parseMoney,
  Role,
  ROLE_LABELS,
  stageFeesOfOrderType,
  TransitionKind,
  INSTALLATION_SCHEDULABLE_STATUSES,
} from '@curtain-crm/shared';
import { BlurTargetView, BlurView } from 'expo-blur';
import { useNavigation } from '@react-navigation/native';
import { useEffect, useRef, useState, type ReactElement } from 'react';
import {
  ActivityIndicator,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { BottomSheet } from '../components/BottomSheet';
import { HeaderIconButton } from '../components/HeaderIconButton';
import { OrderPayments } from '../components/OrderPayments';
import { Card, CardTitle, Empty, ErrorState, Pill, Row } from '../components/Card';
import { orderStatusTone } from '../components/OrderCard';
import { OrderManagement } from '../components/OrderManagement';
import { ShiftRequiredBanner, useNeedsShift } from '../components/ShiftRequiredBanner';
import { OrderCommentsCard } from '../components/order/OrderCommentsCard';
import { OrderCorniceCard } from '../components/order/OrderCorniceCard';
import { useInstallSlotLabel } from '../components/order/InstallationTimeRow';
import { OrderItemsCard } from '../components/order/OrderItemsCard';
import { OrderPackList } from '../components/OrderPackList';
import { Field, Input, MoneyInput } from '../components/Field';
import { Icon } from '../components/Icon';
import { OrderPhotoUpload } from '../components/OrderPhotoUpload';
import { Stepper } from '../components/Stepper';
import { useAuth, useCanDispatchOrders, useIsManagement } from '../hooks/useAuth';
import { useLocale } from '../hooks/useLocale';
import { notifyError, notifySuccess } from '../lib/haptics';
import { trpc } from '../lib/trpc';
import { colors, fonts, hairline, opacity, radius, sizes, spacing, typography } from '../theme';
import type { RootStackScreenProps } from '../types';

/**
 * Карточка заказа.
 *
 * Кнопки действий приходят с сервера (`orders.availableTransitions`):
 * приложение не решает само, что доступно этой роли на этом этапе, и не
 * дублирует правила перехода. Обязательность причины тоже приходит оттуда.
 */
export function OrderDetailScreen({ route }: RootStackScreenProps<'OrderDetail'>): ReactElement {
  const { orderId } = route.params;
  const { t, m, money, locale } = useLocale();
  const installSlotLabel = useInstallSlotLabel();

  const utils = trpc.useUtils();
  const [pendingStatus, setPendingStatus] = useState<OrderStatus | null>(null);
  const [reason, setReason] = useState('');
  /** Ценники позиций для «Готово — на склад»; `null` — форма закрыта. */
  const [pricing, setPricing] = useState<Record<number, string> | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  /*
    Расценки закрыты, пока их не откроют глазом.

    Заказ смотрят в цехе и при клиенте, через плечо, и «за установку 200 000»
    на виду — это чужая зарплата, прочитанная посторонним. Прячем показ, а не
    данные: что человеку видеть можно, решил сервер (`maskStageFees`), и
    открытый глаз ничего сверх этого не покажет.
  */
  const [feesShown, setFeesShown] = useState(false);
  /** Что размывать на Android: там размытию нужна явная цель. */
  const feesTarget = useRef<View>(null);

  const isManager = useIsManagement();
  /** Менеджер: назначает и ставит цену, но без расценок и экономики. */
  const canDispatch = useCanDispatchOrders();
  const { user } = useAuth();

  const order = trpc.orders.byId.useQuery({ id: orderId });
  const transitions = trpc.orders.availableTransitions.useQuery({ id: orderId });
  /*
    Без смены сервер отклонит любое действие с заказом (412): кнопки этапа
    гаснут, а баннер сверху говорит почему и ведёт на «Смену».
  */
  const needsShift = useNeedsShift();

  /*
    Карандаш в шапке — тем, кому сервер разрешит правку (`canEditOrder`):
    руководству и менеджеру у открытого заказа, автору — до принятия.
  */
  const navigation = useNavigation();
  const editable = order.data !== undefined && user !== null && canEditOrder(order.data, user);
  useEffect(() => {
    navigation.setOptions({
      headerRight: editable
        ? () => (
            /*
              Та же кнопка шапки, что «назад» и «склад» в `RootNavigator`: в
              браузере рамка 48 с отступом 4 от края, на телефоне — система.
            */
            <HeaderIconButton
              label={m('order.edit')}
              edge="right"
              onPress={() => {
                navigation.navigate('OrderEdit', { orderId });
              }}
            >
              <Icon name="edit" size={22} color={colors.headerText} />
            </HeaderIconButton>
          )
        : undefined,
    });
  }, [navigation, editable, orderId, m]);

  const refresh = async (): Promise<void> => {
    await Promise.all([
      utils.orders.byId.invalidate({ id: orderId }),
      utils.orders.availableTransitions.invalidate({ id: orderId }),
      utils.orders.list.invalidate(),
    ]);
  };

  const changeStatus = trpc.orders.changeStatus.useMutation({
    onSuccess: async () => {
      // Переход состоялся — лёгкое подтверждение вибрацией.
      notifySuccess();
      setPendingStatus(null);
      setReason('');
      setPricing(null);
      await refresh();
    },
    onError: () => {
      notifyError();
    },
  });

  /** Запуск перехода: с причиной — через форму, без — сразу. */
  const startTransition = (toStatus: OrderStatus, requiresComment: boolean): void => {
    setSheetOpen(false);
    if (requiresComment) {
      setPendingStatus(toStatus);
      setReason('');
      return;
    }
    // Пошив на склад закрывается с ценниками: после контроля админ ставит
    // цену, и только с ней штора ложится на полку.
    if (order.data?.orderType === OrderType.STOCK && toStatus === OrderStatusValue.COMPLETED) {
      setPricing(Object.fromEntries(order.data.items.map((item) => [item.id, ''])));
      return;
    }
    changeStatus.mutate({ id: orderId, toStatus });
  };
  const priceOf = (value: string | undefined): number => {
    const parsed = Number.parseFloat((value ?? '').replace(/\s/g, '').replace(',', '.'));
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  };

  if (order.isLoading) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator size="large" color={colors.accent} />
      </View>
    );
  }

  /*
    «Не найден» — только когда сервер так и ответил (или закрыл доступ).

    Прежде любая ошибка рисовалась серой заглушкой с текстом сервера: при
    сбое API узбекский интерфейс показывал английское «Internal server
    error», а подсказка «вы больше не участвуете в заказе» стояла и при
    обрыве связи. Сбой — это `ErrorState`: своё оформление, понятный текст
    и кнопка повтора.
  */
  const errorCode = order.error?.data?.code;
  if (order.data === undefined && (errorCode === 'NOT_FOUND' || errorCode === 'FORBIDDEN')) {
    return (
      <View style={styles.loading}>
        <Empty message={m('order.notFound')} hint={m('order.notFoundHint')} />
      </View>
    );
  }

  if (order.data === undefined) {
    return (
      <View style={styles.loading}>
        <ErrorState
          onRetry={() => Promise.all([order.refetch(), transitions.refetch()])}
        />
      </View>
    );
  }

  const data = order.data;
  /*
    У отменённого заказа нет этапов. Деньги по нему — как на сайте и на
    сервере: «Остаток» и приём оплаты остаются (бывает плата за отмену).
  */
  const isCancelled = data.status === OrderStatusValue.CANCELLED;

  /*
    Расценки, которые видно этому сотруднику: скрытые пришли с сервера как
    `null` — решает API, а не экран. У готовых штор из четырёх этапов
    применима только установка.

    Нули отсеиваются: у незаполненного этапа стоит ноль, и строка
    «За пошив: 0 сум» читается исполнителем как «мне за это не заплатят»,
    хотя означает «сумму ещё не внесли».
  */
  const stageFeeValue: Readonly<Record<string, string | null>> = {
    measurement: data.measurementFee,
    cutting: data.cuttingFee,
    sewing: data.sewingFee,
    qc: data.qcFee,
    cornice: data.corniceFee,
    installation: data.installationFee,
  };

  /*
    Руководителю показываем и нулевые строки, исполнителю — нет.

    У незаполненного этапа стоит ноль, и «За пошив: 0 сум» читается швеёй как
    «мне за это не заплатят», хотя означает «сумму ещё не внесли». А вот
    директору нужен именно полный список: пропущенная строка — это забытая
    расценка, и заметить её можно только там, где она должна была быть.
  */
  const visibleStageFees = stageFeesOfOrderType(data.orderType, data.status)
    .map((stage) => [stage, stageFeeValue[stage] ?? null] as const)
    .filter(
      (entry): entry is readonly [(typeof entry)[0], string] =>
        entry[1] !== null && (isManager || Number.parseFloat(entry[1]) > 0),
    );

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <ShiftRequiredBanner />
      <Card>
        <View style={styles.headerRow}>
          <Text style={styles.orderNumber}>{data.orderNumber ?? `#${data.id.toString()}`}</Text>
          <View style={styles.headerPills}>
            {isAwaitingPayment(data) && (
              <Pill text={AWAITING_PAYMENT_LABEL[locale]} tone="warning" />
            )}
            <Pill
              text={t(ORDER_STATUS_LABELS, data.status)}
              tone={orderStatusTone(data.status, data.deadline)}
            />
          </View>
        </View>

        {/*
          Готовые шторы помечаются явно: у такого заказа нет ни замера, ни
          пошива, и продавец, открывший карточку, должен видеть это сразу —
          иначе он ждёт от неё этапов, которых у неё не будет. Пошив метки
          не получает: это обычный случай, а не особенность.
        */}
        {data.orderType === OrderType.READY_MADE && (
          <View style={styles.typeRow}>
            <Pill text={t(ORDER_TYPE_LABELS, data.orderType)} tone="positive" />
          </View>
        )}

        <Text style={styles.client}>{data.clientName}</Text>

        <Pressable
          onPress={() => {
            void Linking.openURL(`tel:${data.clientPhone}`);
          }}
          style={({ pressed }) => [styles.callButton, pressed ? styles.pressed : null]}
          accessibilityRole="button"
          accessibilityLabel={m('order.callClient', { name: data.clientName })}
        >
          <Icon name="call" size={14} color={colors.accentStrong} />
          <Text style={styles.callText}>{formatPhone(data.clientPhone)}</Text>
        </Pressable>

        <View style={styles.details}>
          <Row label={m('order.deadline')} value={formatIsoDate(data.deadline)} />
          {(data.installationAt !== null || INSTALLATION_SCHEDULABLE_STATUSES.includes(data.status)) && (
            <Row
              label={m('install.title')}
              value={data.installationAt === null ? m('install.notSet') : installSlotLabel(data.installationAt)}
              // Пустое — как ниже в строке установки: приглушённым обычным, не жирным чёрным.
              empty={data.installationAt === null}
            />
          )}
          {/* Суммы приходят `null` тем, кому их не показывают, — цеху. */}
          {data.workPrice !== null && data.paidAmount !== null && (
            <>
              <Row label={m('order.price')} value={money(parseMoney(data.workPrice))} />
              {/* Цена уже со скидкой; сколько сняли и за что — строкой рядом. */}
              {data.discountAmount !== null && parseMoney(data.discountAmount) > 0 && (
                <>
                  <Row
                    label={m('order.discount')}
                    value={`−${money(parseMoney(data.discountAmount))}`}
                  />
                  {/*
                    Причина — своей строкой под суммой, а не хвостом подписи:
                    в подписи длинная причина («Постоянный клиент, акция на
                    тюль и карнизы») разрасталась в три этажа и теснила сумму.
                  */}
                  {data.discountReason !== null && (
                    <Text style={styles.discountReason}>{data.discountReason}</Text>
                  )}
                </>
              )}
              <Row label={m('order.paid')} value={money(parseMoney(data.paidAmount))} />
              <Row
                label={m('order.remaining')}
                value={
                  data.remainingPayment === null ? '—' : money(parseMoney(data.remainingPayment))
                }
              />
            </>
          )}
          <Row label={m('order.branch')} value={data.branch.name} />
          <Row label={m('order.createdBy')} value={data.creator.fullName} />
        </View>
        {data.workPrice !== null && (
          <OrderPayments
            orderId={orderId}
            remaining={data.remainingPayment}
            canAccept={
              data.status !== OrderStatusValue.CANCELLED &&
              (isManager || data.creator?.id === user?.id || data.installer?.id === user?.id)
            }
          />
        )}

        {/*
          Расценки по этапам. Сервер вернул `null` вместо тех, что этому
          сотруднику видеть не положено: швея увидит здесь одну строку —
          свою, — а продавец и руководство все.

          Ничего не выводим, если видимых нет: пустой заголовок «Расценки» у
          исполнителя, которому сумму ещё не проставили, читается как «мне не
          заплатят».
        */}
        {visibleStageFees.length > 0 && (
          <View style={styles.details}>
            <Pressable
              onPress={() => {
                setFeesShown((shown) => !shown);
              }}
              accessibilityRole="button"
              accessibilityLabel={feesShown ? m('order.hideFees') : m('order.showFees')}
              style={styles.feesHeader}
            >
              <Text style={styles.feesTitle}>{m('order.stageFees')}</Text>
              <Icon name={feesShown ? 'eyeOff' : 'eye'} size={18} color={colors.textSecondary} />
            </Pressable>

            <View>
              {/*
                В браузере размывается само содержимое, а не подложка под
                заслонкой. `backdrop-filter` у заслонки оставлял резкими
                крайние буквы каждой строки, а верхняя строка, уезжая под
                шапку при прокрутке, читалась целиком — суммы угадывались.
                `filter` размывает текст на всю ширину и при любой прокрутке.
              */}
              <BlurTargetView
                ref={feesTarget}
                style={Platform.OS === 'web' && !feesShown ? styles.feesWebBlur : null}
              >
                {visibleStageFees.map(([stage, value]) => (
                  <Row
                    key={stage}
                    label={t(ORDER_STAGE_FEE_LABELS, stage)}
                    value={
                      Number.parseFloat(value) > 0 ? money(parseMoney(value)) : m('order.feeNotSet')
                    }
                  />
                ))}
              </BlurTargetView>

              {/*
                Заслонка поверх сумм, а не `display: none`: строки остаются на
                месте, и карточка не прыгает при каждом нажатии глаза.

                На Android `expo-blur` по умолчанию НЕ размывает — рисует
                полупрозрачную плашку, и в APK суммы читались сквозь неё, а в
                PWA размывал браузер. Настоящее размытие там включается
                явно: способ `dimezisBlurView` и цель — `BlurTargetView`
                вокруг строк. Делитель интенсивности 1 вместо 4 по умолчанию —
                чтобы суммы не читались, а не слегка расплывались.
              */}
              {!feesShown && Platform.OS !== 'web' && (
                <BlurView
                  intensity={24}
                  tint="light"
                  blurTarget={feesTarget}
                  blurMethod="dimezisBlurView"
                  blurReductionFactor={1}
                  pointerEvents="none"
                  style={[StyleSheet.absoluteFill, styles.feesVeil]}
                />
              )}
            </View>
          </View>
        )}

        {/*
          Метка — значок общего набора `Icon`, а не эмодзи 📍: тот рисовался
          системным цветным шрифтом, на Android и в браузере по-разному, и
          выбивался из зелёных линейных значков. `Icon` стиля не принимает,
          поэтому сдвиг к первой строке адреса несёт обёртка.
        */}
        {data.installAddress !== null && (
          <View style={styles.addressRow}>
            <View style={styles.addressIcon}>
              <Icon name="location" size={ADDRESS_ICON} color={colors.textMuted} />
            </View>
            <Text style={styles.address}>{data.installAddress}</Text>
          </View>
        )}
      </Card>

      {/* --- Этапы конвейера --------------------------------------------- */}
      {/* У отменённого заказа этапов нет: `Stepper` пуст, и карточка вокруг
          него оставалась бы пустой белой полосой. */}
      {!isCancelled && (
        <Card>
          <Stepper status={data.status} />
        </Card>
      )}

      {/* --- Действия ---------------------------------------------------- */}
      <Card>
        <CardTitle title={m('order.actions')} icon="priority" />

        {transitions.isLoading ? (
          <ActivityIndicator color={colors.accent} />
        ) : transitions.data === undefined || transitions.data.length === 0 ? (
          <Empty message={m('order.noActions')} hint={m('order.noActionsHint')} />
        ) : (
          /*
            Главное действие — крупной сплошной кнопкой, остальное — в шторке.
            По макету «Хвоя UI»: чаще всего нужен следующий шаг конвейера, и
            он не должен делить внимание с откатом и отменой; те доступны
            за «Все действия…» поверх контекста, без ухода с экрана.
          */
          <View style={styles.actions}>
            {(() => {
              const list = transitions.data;
              const primary =
                list.find((entry) => entry.kind === TransitionKind.FORWARD) ?? list[0];
              if (primary === undefined) return null;

              return (
                <>
                  {/* Недоступный переход виден, но неактивен — и говорит почему. */}
                  <Pressable
                    disabled={changeStatus.isPending || primary.blockedReason !== null || needsShift}
                    onPress={() => {
                      startTransition(primary.to, primary.requiresComment);
                    }}
                    style={({ pressed }) => [
                      styles.primaryAction,
                      primary.kind === TransitionKind.FORWARD ? null : styles.primaryActionMuted,
                      pressed ? styles.pressed : null,
                      changeStatus.isPending || primary.blockedReason !== null || needsShift
                        ? styles.disabled
                        : null,
                    ]}
                    accessibilityRole="button"
                    accessibilityState={{
                      disabled: changeStatus.isPending || primary.blockedReason !== null || needsShift,
                    }}
                  >
                    <Text style={styles.primaryActionText}>{primary.label}</Text>
                  </Pressable>
                  {primary.blockedReason !== null && (
                    <Text style={styles.blockedHint}>{primary.blockedReason}</Text>
                  )}

                  {list.length > 1 && (
                    <Pressable
                      disabled={needsShift}
                      onPress={() => {
                        setSheetOpen(true);
                      }}
                      style={({ pressed }) => [
                        styles.moreAction,
                        pressed ? styles.pressed : null,
                        needsShift ? styles.disabled : null,
                      ]}
                      accessibilityRole="button"
                      accessibilityState={{ disabled: needsShift }}
                    >
                      <Text style={styles.moreActionText}>
                        {m('order.allActions', { n: list.length })}
                      </Text>
                    </Pressable>
                  )}
                </>
              );
            })()}
          </View>
        )}

        {pendingStatus !== null && (
          <View style={styles.reasonBlock}>
            <Text style={styles.reasonTitle}>
              {m('order.reasonRequired', { status: t(ORDER_STATUS_LABELS, pendingStatus) })}
            </Text>
            {/*
              Общее поле, а не свой `TextInput`: глобальное правило в
              `public/index.html` снимает кольцо фокуса браузера, и у
              самодельного поля в PWA фокуса не было видно вовсе. `Input`
              рисует его рамкой акцента и в браузере растёт вместе с текстом.
            */}
            <Input
              value={reason}
              onChangeText={setReason}
              placeholder={m('order.reasonPlaceholder')}
              multiline
              style={styles.reasonInput}
            />
            <View style={styles.reasonButtons}>
              <Pressable
                disabled={reason.trim().length < 3 || changeStatus.isPending}
                onPress={() => {
                  changeStatus.mutate({
                    id: orderId,
                    toStatus: pendingStatus,
                    comment: reason.trim(),
                  });
                }}
                style={({ pressed }) => [
                  styles.confirmButton,
                  reason.trim().length < 3 ? styles.disabled : null,
                  pressed ? styles.pressed : null,
                ]}
                accessibilityRole="button"
                accessibilityState={{ disabled: reason.trim().length < 3 || changeStatus.isPending }}
              >
                <Text style={styles.confirmText}>{m('common.confirm')}</Text>
              </Pressable>

              <Pressable
                onPress={() => {
                  setPendingStatus(null);
                }}
                style={({ pressed }) => [styles.cancelButton, pressed ? styles.pressed : null]}
                accessibilityRole="button"
              >
                <Text style={styles.cancelText}>{m('common.cancel')}</Text>
              </Pressable>
            </View>
          </View>
        )}

        {pricing !== null && (
          <View style={styles.reasonBlock}>
            <Text style={styles.reasonTitle}>{m('order.stockPrices')}</Text>
            {data.items.map((item, index) => (
              <Field
                key={item.id}
                label={`${(index + 1).toString()}. ${item.model ?? m('order.noModel')} · ${t(ORDER_ITEM_KIND_LABELS, item.kind)} · ${item.widthCm ?? '?'}×${item.heightCm ?? '?'}`}
                required
              >
                <MoneyInput
                  value={pricing[item.id] ?? ''}
                  onChangeText={(value) => {
                    setPricing({ ...pricing, [item.id]: value });
                  }}
                  placeholder="0"
                />
              </Field>
            ))}
            <View style={styles.reasonButtons}>
              <Pressable
                disabled={
                  changeStatus.isPending ||
                  data.items.some((item) => priceOf(pricing[item.id]) <= 0)
                }
                onPress={() => {
                  changeStatus.mutate({
                    id: orderId,
                    toStatus: OrderStatusValue.COMPLETED,
                    stockPrices: data.items.map((item) => ({
                      itemId: item.id,
                      price: priceOf(pricing[item.id]),
                    })),
                  });
                }}
                style={({ pressed }) => [
                  styles.confirmButton,
                  data.items.some((item) => priceOf(pricing[item.id]) <= 0)
                    ? styles.disabled
                    : null,
                  pressed ? styles.pressed : null,
                ]}
                accessibilityRole="button"
              >
                <Text style={styles.confirmText}>{m('common.confirm')}</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  setPricing(null);
                }}
                style={({ pressed }) => [styles.cancelButton, pressed ? styles.pressed : null]}
                accessibilityRole="button"
              >
                <Text style={styles.cancelText}>{m('common.cancel')}</Text>
              </Pressable>
            </View>
          </View>
        )}

        {changeStatus.error !== null && (
          <View style={styles.error} accessibilityRole="alert">
            <Text style={styles.errorText}>{changeStatus.error.message}</Text>
          </View>
        )}
      </Card>

      {/* --- Позиции ------------------------------------------------------ */}
      <OrderItemsCard orderId={orderId} items={data.items} isManager={canDispatch} />

      {/*
        --- Сбор на выезд -----------------------------------------------------

        Только на этапе установки: до него собирать нечего — шторы ещё шьют.
      */}
      {ORDER_STATUS_PHASE[data.status] === 'installation' && <OrderPackList orderId={data.id} />}

      {/* --- Карниз ---------------------------------------------------------- */}
      <OrderCorniceCard order={data} />

      {/* --- Фотофиксация --------------------------------------------------- */}
      <OrderPhotoUpload orderId={orderId} orderStatus={data.status} />

      {/* --- Исполнители --------------------------------------------------- */}
      <Card>
        <CardTitle title={m('order.executors')} icon="people" />
        {/* «не назначен» — приглушённо, как в карточке «Назначение»: иначе
            заглушка набрана тем же жирным чёрным, что и имена, и читается
            как фамилия. */}
        {(
          [
            [Role.MASTER, data.master, m('order.notAssignedM')],
            [Role.SEWER, data.sewer, m('order.notAssignedF')],
            [Role.QC, data.qc, m('order.notAssignedM')],
            [Role.INSTALLER, data.installer, m('order.notAssignedM')],
          ] as const
        ).map(([role, person, placeholder]) => (
          <Row
            key={role}
            label={t(ROLE_LABELS, role)}
            value={person?.fullName ?? placeholder}
            empty={person === null}
          />
        ))}
      </Card>

      {/*
        Управление заказом — руководству и менеджеру.

        Стоит после «Исполнителей» и перед комментариями: сначала админ
        видит, кто на заказе и что с ним, и только потом меняет назначение,
        цену и расценки. Обратный порядок звал бы править не глядя.
        Менеджеру расценки и экономика не показываются (`isFullAccess`).
      */}
      {canDispatch && (
        <OrderManagement
          isFullAccess={isManager}
          orderId={orderId}
          orderType={data.orderType}
          status={data.status}
          workPrice={data.workPrice ?? '0'}
          paidAmount={data.paidAmount ?? '0'}
          fees={{
            measurementFee: data.measurementFee,
            cuttingFee: data.cuttingFee,
            sewingFee: data.sewingFee,
            qcFee: data.qcFee,
            corniceFee: data.corniceFee,
            installationFee: data.installationFee,
          }}
          assignees={{
            [Role.MASTER]: data.master,
            [Role.SEWER]: data.sewer,
            [Role.QC]: data.qc,
            [Role.INSTALLER]: data.installer,
          }}
          installationAt={data.installationAt}
        />
      )}

      {/* --- Комментарии ---------------------------------------------------- */}
      <OrderCommentsCard orderId={orderId} />

      {/* --- Шторка со всеми действиями ----------------------------------- */}
      <BottomSheet
        visible={sheetOpen}
        title={m('order.orderActions')}
        onClose={() => {
          setSheetOpen(false);
        }}
      >
        {(transitions.data ?? []).map((transition) => {
          const look =
            transition.kind === TransitionKind.FORWARD
              ? { icon: 'forward' as const, bg: colors.accentSoft, fg: colors.accent }
              : transition.kind === TransitionKind.CANCEL
                ? { icon: 'cancelled' as const, bg: colors.dangerSoft, fg: colors.danger }
                : { icon: 'rolledBack' as const, bg: colors.warningSoft, fg: colors.warning };

          return (
            <Pressable
              key={transition.to}
              disabled={changeStatus.isPending || transition.blockedReason !== null}
              onPress={() => {
                startTransition(transition.to, transition.requiresComment);
              }}
              style={({ pressed }) => [
                styles.sheetRow,
                pressed ? styles.sheetRowPressed : null,
                transition.blockedReason === null ? null : styles.disabled,
              ]}
              accessibilityRole="button"
            >
              <View style={[styles.sheetIcon, { backgroundColor: look.bg }]}>
                <Icon name={look.icon} size={17} color={look.fg} />
              </View>
              <View style={styles.sheetTextWrap}>
                <Text style={[styles.sheetLabel, { color: look.fg }]}>{transition.label}</Text>
                {transition.blockedReason !== null ? (
                  <Text style={styles.sheetHint}>{transition.blockedReason}</Text>
                ) : (
                  transition.requiresComment && (
                    <Text style={styles.sheetHint}>{m('order.willAskReason')}</Text>
                  )
                )}
              </View>
            </Pressable>
          );
        })}
      </BottomSheet>
    </ScrollView>
  );
}

/** Метка адреса: под строку подписи (18), по центру первой строки. */
const ADDRESS_ICON = 16;

const styles = StyleSheet.create({
  content: {
    padding: spacing.lg,
    gap: spacing.lg,
    paddingBottom: spacing.xl * 2,
  },
  loading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.background,
    padding: spacing.xl,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    // Не поместились рядом с номером — плашки переносятся под него целиком,
    // а не режутся многоточием: статус — главное, что есть в карточке.
    flexWrap: 'wrap',
    columnGap: spacing.sm,
    rowGap: spacing.xs,
  },
  typeRow: {
    flexDirection: 'row',
    marginTop: spacing.sm,
  },
  orderNumber: {
    // Номер не сжимается: при двух бейджах переносятся они, а не «DH-000515».
    flexShrink: 0,
    fontFamily: fonts.extrabold,
    fontSize: 18,
    fontWeight: '800',
    letterSpacing: -0.2,
    color: colors.textPrimary,
  },
  client: {
    ...typography.body,
    color: colors.textPrimary,
    marginTop: spacing.sm,
  },
  callButton: {
    minHeight: sizes.touchTarget,
    marginTop: spacing.sm,
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    backgroundColor: colors.accentSoft,
  },
  callText: {
    ...typography.caption,
    // Насыщенность — семейством: у каждого начертания свой файл, и вес на
    // семействе Medium браузер рисовал бы поддельным жирным.
    fontFamily: fonts.semibold,
    color: colors.accentStrong,
    fontWeight: '600',
  },
  pressed: {
    opacity: opacity.pressed,
  },
  details: {
    marginTop: spacing.md,
    paddingTop: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  feesHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    // Цель в палец ростом, а строка — прежней высоты: лишнее забирают
    // отрицательные поля (`hitSlop` в браузере не работает).
    minHeight: sizes.touchTarget,
    marginTop: -spacing.md,
    marginBottom: spacing.xs - spacing.md,
  },
  feesTitle: {
    ...typography.caption,
    fontFamily: fonts.bold,
    color: colors.textSecondary,
    fontWeight: '700',
  },
  feesWebBlur: {
    filter: 'blur(6px)',
  },
  feesVeil: {
    borderRadius: radius.sm,
    backgroundColor: 'rgba(246, 248, 246, 0.72)',
    overflow: 'hidden',
  },
  discountReason: {
    ...typography.caption,
    color: colors.textMuted,
    // Подтянута к своей строке «Скидка»: это пояснение к ней, а не новая.
    marginTop: -spacing.xs,
    paddingBottom: spacing.xs,
  },
  addressRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.xs,
    marginTop: spacing.md,
  },
  addressIcon: {
    // Значок по центру первой строки адреса, а не у верхнего края блока.
    marginTop: (typography.caption.lineHeight - ADDRESS_ICON) / 2,
  },
  address: {
    ...typography.caption,
    color: colors.textSecondary,
    flex: 1,
    minWidth: 0,
  },
  actions: {
    gap: spacing.sm,
  },
  /*
    Кнопки экрана — одна система, та же, что у `SubmitButton`: высота
    `buttonHeight`, таблетка, подпись основным кеглем жирным начертанием.
    Прежде на одной карточке заказа жили четыре высоты (44, 46, 48, 52) и
    три скругления: «Пошив завершён» выглядел кнопкой из другого
    приложения рядом с «Сохранить цену» и «Принять оплату».
  */
  primaryAction: {
    minHeight: sizes.buttonHeight,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
  },
  primaryActionMuted: {
    backgroundColor: colors.header,
  },
  primaryActionText: {
    ...typography.body,
    fontFamily: fonts.bold,
    color: colors.onAccent,
    fontWeight: '700',
    textAlign: 'center',
  },
  /* Второе действие — светло-зелёная таблетка, как `SubmitButton variant="secondary"`. */
  moreAction: {
    minHeight: sizes.buttonHeight,
    borderRadius: radius.pill,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
  },
  moreActionText: {
    ...typography.body,
    fontFamily: fonts.bold,
    color: colors.accentStrong,
    fontWeight: '700',
    textAlign: 'center',
  },
  sheetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.xs,
    // Подсветка нажатия шире строки на свой отступ, а значки стоят ровно
    // под заголовком шторки: внутренний отступ съедается внешним минусом.
    marginHorizontal: -spacing.xs,
    borderRadius: radius.md,
  },
  sheetRowPressed: {
    backgroundColor: colors.surfaceMuted,
  },
  sheetIcon: {
    width: 36,
    height: 36,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetTextWrap: {
    flex: 1,
    minWidth: 0,
  },
  sheetLabel: {
    ...typography.headline,
  },
  sheetHint: {
    ...typography.footnote,
    color: colors.textMuted,
    marginTop: 1,
  },
  blockedHint: {
    ...typography.footnote,
    color: colors.warning,
    marginTop: spacing.xs,
    textAlign: 'center',
  },
  headerPills: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    flexShrink: 1,
    gap: spacing.xs,
    justifyContent: 'flex-end',
  },
  reasonBlock: {
    marginTop: spacing.lg,
    padding: spacing.md,
    borderRadius: radius.sm,
    backgroundColor: colors.warningSoft,
  },
  reasonTitle: {
    ...typography.caption,
    fontFamily: fonts.semibold,
    color: colors.warning,
    fontWeight: '600',
  },
  reasonInput: {
    marginTop: spacing.sm,
  },
  reasonButtons: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  /* Пара «Подтвердить · Отмена» — те же таблетки, что и остальные кнопки экрана. */
  confirmButton: {
    minHeight: sizes.buttonHeight,
    flex: 1,
    backgroundColor: colors.accent,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmText: {
    ...typography.body,
    fontFamily: fonts.bold,
    color: colors.onAccent,
    fontWeight: '700',
    textAlign: 'center',
  },
  cancelButton: {
    minHeight: sizes.buttonHeight,
    flex: 1,
    borderWidth: hairline,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelText: {
    ...typography.body,
    fontFamily: fonts.bold,
    color: colors.textSecondary,
    fontWeight: '700',
    textAlign: 'center',
  },
  disabled: {
    opacity: opacity.disabled,
  },
  error: {
    marginTop: spacing.md,
    backgroundColor: colors.dangerSoft,
    borderRadius: radius.sm,
    padding: spacing.md,
  },
  errorText: {
    ...typography.caption,
    color: colors.danger,
  },
});
