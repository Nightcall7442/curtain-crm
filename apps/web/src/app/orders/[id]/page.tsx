'use client';

import {
  AWAITING_PAYMENT_LABEL,
  canEditOrder,
  isAwaitingPayment,
  ORDER_STATUS_PHASE,
  CORNICE_ROTATION_LABELS_RU,
  CORNICE_STATUS_LABELS_RU,
  CorniceStatus,
  formatInstallSlot,
  formatMaterial,
  formatDimensions,
  INSTALLATION_SCHEDULABLE_STATUSES,
  formatMoney,
  formatPhone,
  isTerminalStatus,
  ORDER_ITEM_KIND_LABELS_RU,
  ORDER_STAGE_FEE_LABELS_RU,
  ORDER_STATUS_LABELS_RU,
  OrderStatus as OrderStatusValue,
  OrderType,
  parseMoney,
  Role,
  ROLE_LABELS_RU,
  stageFeesOfOrderType,
  TransitionKind,
  type AssignableRole,
  type OrderStatus,
} from '@curtain-crm/shared';
import { ArrowLeft, Pencil, Phone, Send } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState, type ReactElement } from 'react';

import { InstallationTimeDialog } from '@/components/orders/InstallationTimeDialog';
import { OrderEditDialog } from '@/components/orders/OrderEditDialog';
import { OrderManagePanel } from '@/components/orders/OrderManagePanel';
import { OrderPackList } from '@/components/orders/OrderPackList';
import { stageFeesFromOrder } from '@/components/orders/StageFeesFields';
import { OrderPhotos } from '@/components/orders/OrderPhotos';
import { ItemMeters } from '@/components/orders/ItemMeters';
import { OrderPayments } from '@/components/orders/OrderPayments';
import { OrderPurchases } from '@/components/orders/OrderPurchases';
import { VoiceRecorder } from '@/components/orders/VoiceRecorder';
import { useAuth } from '@/components/providers/AuthProvider';
import { useToast } from '@/components/providers/ToastProvider';
import { Badge, OrderStatusBadge, OrderTypeBadge, PriorityBadge } from '@/components/ui/Badge';
import { Card, CardBody, CardHeader, EmptyState, ErrorState, Skeleton } from '@/components/ui/Card';
import { Button, controlClass, Field, MoneyInput } from '@/components/ui/Form';
import { trpc } from '@/lib/trpc';
import { cn, formatDate, formatDateTime, formatQuantity } from '@/lib/utils';

/**
 * Карточка заказа.
 *
 * Кнопки действий строятся строго по ответу `orders.availableTransitions`:
 * фронтенд не решает сам, что доступно этой роли. Обязательность комментария
 * тоже приходит оттуда — правило живёт в таблице переходов, а не в двух местах.
 */
export default function OrderDetailPage(): ReactElement {
  const toast = useToast();
  const params = useParams<{ id: string }>();
  const orderId = Number.parseInt(params.id, 10);

  const { isManagement, canDispatch, hasRole, user } = useAuth();
  const utils = trpc.useUtils();
  const isCorniceInstaller = hasRole(Role.CORNICE_INSTALLER);
  const [comment, setComment] = useState('');
  const [pendingStatus, setPendingStatus] = useState<OrderStatus | null>(null);
  const [reason, setReason] = useState('');
  /** Ценники позиций для «Готово — на склад»: `null` — форма закрыта. */
  const [pricing, setPricing] = useState<Record<number, string> | null>(null);
  const [rescheduling, setRescheduling] = useState(false);
  const [editing, setEditing] = useState(false);

  const order = trpc.orders.byId.useQuery({ id: orderId }, { enabled: Number.isInteger(orderId) });
  const transitions = trpc.orders.availableTransitions.useQuery(
    { id: orderId },
    { enabled: Number.isInteger(orderId) },
  );
  const history = trpc.orders.history.useQuery(
    { id: orderId },
    { enabled: Number.isInteger(orderId) },
  );
  const comments = trpc.orderComments.listByOrder.useQuery(
    { orderId },
    { enabled: Number.isInteger(orderId) },
  );
  // Себестоимость и маржа показываются в блоке «Закупки» — там же,
  // где их формируют, чтобы цифра и её причина были на одном экране.

  const refetchAll = async (): Promise<void> => {
    await Promise.all([
      utils.orders.byId.invalidate({ id: orderId }),
      utils.orders.availableTransitions.invalidate({ id: orderId }),
      utils.orders.history.invalidate({ id: orderId }),
    ]);
  };

  const changeStatus = trpc.orders.changeStatus.useMutation({
    async onSuccess(_result, variables) {
      setPendingStatus(null);
      setReason('');
      setPricing(null);
      await refetchAll();
      // Называем новый статус: сотрудник нажимает кнопку перехода десятки раз
      // за смену, и подтверждение «заказ передан на пошив» отличается от
      // «заказ принят» — из одного факта «сохранено» этого не видно.
      toast.success(`Заказ переведён: ${ORDER_STATUS_LABELS_RU[variables.toStatus]}`);
    },
    onError(error) {
      toast.error('Не удалось сменить статус', error.message);
    },
  });

  const corniceMutation = {
    onSuccess: refetchAll,
    onError(error: { message: string }) {
      toast.error('Не получилось', error.message);
    },
  };
  const takeCornice = trpc.orders.takeCornice.useMutation(corniceMutation);
  const finishCornice = trpc.orders.finishCornice.useMutation(corniceMutation);

  const addComment = trpc.orderComments.add.useMutation({
    async onSuccess() {
      setComment('');
      await utils.orderComments.listByOrder.invalidate({ orderId });
    },
    onError(error) {
      // Текст комментария намеренно НЕ очищается при ошибке: он остаётся
      // в поле, и написанное не пропадает вместе с неудачным запросом.
      toast.error('Комментарий не отправлен', error.message);
    },
  });

  if (!Number.isInteger(orderId)) {
    return (
      <Card>
        <ErrorState message="Некорректный номер заказа в адресе страницы" />
      </Card>
    );
  }

  if (order.isError) {
    return (
      <Card>
        <ErrorState
          message={order.error.message}
          onRetry={() => {
            void order.refetch();
          }}
        />
      </Card>
    );
  }

  if (order.isLoading || order.data === undefined) {
    return <Skeleton className="h-96" />;
  }

  const data = order.data;

  /*
    Расценки, которые этому сотруднику видно и по которым есть что показать.

    Скрытые пришли с сервера как `null` — решение принимает API, а не вёрстка:
    спрятанная в разметке сумма всё равно уехала бы клиенту в ответе.

    Нули отсеиваются: у заказов, заведённых до появления расценок, и у любого
    незаполненного этапа стоит ноль, и строка «За пошив: 0 сум» читается
    исполнителем как «мне за это не заплатят», хотя означает «сумму ещё не
    внесли». Руководство видит нули там, где им место, — в окне правки.
  */
  const stageFeeDraft = stageFeesFromOrder(data);
  const visibleStageFees = stageFeesOfOrderType(data.orderType, data.status)
    .map((stage) => [stage, stageFeeDraft[stage]] as const)
    .filter(([, value]) => value.length > 0 && Number.parseFloat(value) > 0);

  return (
    /*
      Две колонки от `lg` (ревизия «Диспетчерская», П2): слева — жизнь заказа
      (позиции, закупки, фото, история, комментарии), справа — узкая колонка
      управления, прилипающая при прокрутке. Раньше все секции шли простынёй
      во всю ширину: на обычном мониторе половина экрана пустовала, а до
      комментариев было шесть прокруток.
    */
    <div className="space-y-4">
      {/* --- Шапка заказа --------------------------------------------------- */}
      <Card>
        <CardBody className="flex flex-wrap items-start gap-4">
          <Link
            href="/orders"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-md border border-subtle text-secondary transition-colors hover:bg-ink/[0.08] hover:text-primary"
            aria-label="К списку заказов"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>

          {/* `basis-[16rem]`: на телефоне блок сумм уходит под заголовок, а не давит его в столбик. */}
          <div className="min-w-0 flex-1 basis-[16rem]">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-heading font-semibold text-primary">
                {data.orderNumber ?? `#${data.id.toString()}`}
              </h2>
              <OrderStatusBadge status={data.status} />
              {isAwaitingPayment(data) && <Badge tone="warning">{AWAITING_PAYMENT_LABEL.ru}</Badge>}
              <PriorityBadge priority={data.priority} />
              <OrderTypeBadge orderType={data.orderType} />
              {user !== null && canEditOrder(data, user) && (
                <Button
                  variant="secondary"
                  size="sm"
                  className="ml-auto"
                  icon={<Pencil className="h-3.5 w-3.5" aria-hidden />}
                  onClick={() => {
                    setEditing(true);
                  }}
                >
                  Изменить
                </Button>
              )}
            </div>

            <p className="mt-1 text-caption text-secondary">
              {data.clientName}
              <a
                href={`tel:${data.clientPhone}`}
                className="ml-3 inline-flex items-center gap-1 hover:text-accent"
              >
                <Phone className="h-3.5 w-3.5" aria-hidden />
                {formatPhone(data.clientPhone)}
              </a>
            </p>

            {data.installAddress !== null && (
              <p className="mt-1 text-footnote text-muted">{data.installAddress}</p>
            )}
          </div>

          <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-footnote sm:grid-cols-3 lg:shrink-0">
            {/* Суммы приходят `null` тем, кому их не показывают, — цеху. */}
            {data.workPrice !== null && (
              <>
                <MoneyItem label="Стоимость работ" value={data.workPrice} />
                {/* Скидка — рядом с ценой: цена уже со скидкой, а сколько сняли и за что — вот. */}
                {data.discountAmount !== null && parseMoney(data.discountAmount) > 0 && (
                  <div>
                    <dt className="text-muted">Скидка</dt>
                    <dd className="text-primary">
                      {`−${formatMoney(parseMoney(data.discountAmount))}`}
                      {data.discountReason !== null && (
                        <span className="block text-overline text-muted">
                          {data.discountReason}
                        </span>
                      )}
                    </dd>
                  </div>
                )}
                <MoneyItem label="Оплачено" value={data.paidAmount} />
                <MoneyItem label="Остаток" value={data.remainingPayment} />
              </>
            )}
            <div>
              <dt className="text-muted">Срок</dt>
              <dd className="text-primary">{formatDate(data.deadline)}</dd>
            </div>
            {(data.installationAt !== null || INSTALLATION_SCHEDULABLE_STATUSES.includes(data.status)) && (
              <div>
                <dt className="text-muted">Установка</dt>
                <dd className="text-primary">
                  {data.installationAt === null ? (
                    <span className="text-muted">время не назначено</span>
                  ) : (
                    `${formatInstallSlot(data.installationAt).date}, ${formatInstallSlot(data.installationAt).time}`
                  )}
                  {/* Перенести можно до выезда и только тем, кто назначает исполнителей. */}
                  {canDispatch && INSTALLATION_SCHEDULABLE_STATUSES.includes(data.status) && (
                    <button
                      type="button"
                      className="ml-2 font-semibold text-accent hover:underline"
                      onClick={() => {
                        setRescheduling(true);
                      }}
                    >
                      {data.installationAt === null ? 'Назначить' : 'Перенести'}
                    </button>
                  )}
                </dd>
              </div>
            )}
            <div>
              <dt className="text-muted">Филиал</dt>
              <dd className="text-primary">{data.branch.name}</dd>
            </div>
            <div>
              <dt className="text-muted">Создал</dt>
              <dd className="text-primary">{data.creator.fullName}</dd>
            </div>
          </dl>
        </CardBody>
      </Card>

      <OrderEditDialog
        order={data}
        open={editing}
        onClose={() => {
          setEditing(false);
        }}
      />

      <InstallationTimeDialog
        open={rescheduling}
        orderId={data.id}
        orderLabel={data.orderNumber ?? `#${data.id.toString()}`}
        current={data.installationAt}
        onClose={() => {
          setRescheduling(false);
        }}
      />

      <div className="grid gap-4 lg:grid-cols-3 lg:items-start">
        {/*
        Правая колонка — управление. `sticky` держит действия под рукой,
        пока левая колонка прокручивается; в один столбец (до `lg`) порядок
        в разметке ставит её ПЕРВОЙ — действия важнее длинных списков.
      */}
        <div className="min-w-0 space-y-4 lg:sticky lg:top-20 lg:order-2">
          {/* --- Действия ------------------------------------------------------- */}
          <Card>
            <CardHeader title="Действия по заказу" />
            <CardBody>
              {transitions.isLoading ? (
                <Skeleton className="h-10" />
              ) : transitions.data === undefined || transitions.data.length === 0 ? (
                <EmptyState
                  message="Доступных действий нет"
                  hint={
                    isCorniceInstaller && data.corniceStatus !== CorniceStatus.NOT_REQUIRED
                      ? 'Карниз — в карточке ниже: взять в работу и отметить готовым'
                      : 'Либо заказ закрыт, либо этот этап ведёт другой сотрудник'
                  }
                />
              ) : (
                <div className="flex flex-wrap gap-2">
                  {transitions.data.map((transition) => (
                    <button
                      key={transition.to}
                      type="button"
                      // Недоступный переход виден, но неактивен: причина — под кнопками.
                      disabled={changeStatus.isPending || transition.blockedReason !== null}
                      title={transition.blockedReason ?? undefined}
                      onClick={() => {
                        if (transition.requiresComment) {
                          setPendingStatus(transition.to);
                          setReason('');
                          return;
                        }
                        // Пошив на склад закрывается с ценниками: после контроля
                        // админ ставит цену, и только с ней штора ложится на полку.
                        if (
                          data.orderType === OrderType.STOCK &&
                          transition.to === OrderStatusValue.COMPLETED
                        ) {
                          setPricing(Object.fromEntries(data.items.map((item) => [item.id, ''])));
                          return;
                        }
                        changeStatus.mutate({ id: orderId, toStatus: transition.to });
                      }}
                      className={
                        transition.kind === TransitionKind.FORWARD
                          ? 'pressable rounded-full border border-positive/40 bg-positive/15 px-3.5 py-1.5 text-caption font-medium text-positive transition-colors hover:bg-positive/25 disabled:opacity-50'
                          : transition.kind === TransitionKind.CANCEL
                            ? 'pressable rounded-full border border-danger/40 bg-danger/15 px-3.5 py-1.5 text-caption font-medium text-danger transition-colors hover:bg-danger/25 disabled:opacity-50'
                            : 'pressable rounded-full border border-warning/40 bg-warning/15 px-3.5 py-1.5 text-caption font-medium text-warning transition-colors hover:bg-warning/25 disabled:opacity-50'
                      }
                    >
                      {transition.label}
                    </button>
                  ))}
                </div>
              )}
              {transitions.data?.map((transition) =>
                transition.blockedReason === null ? null : (
                  <p key={`blocked-${transition.to}`} className="mt-2 text-footnote text-warning">
                    {`«${transition.label}»: ${transition.blockedReason}`}
                  </p>
                ),
              )}

              {/* Форма причины — появляется только для действий, где она обязательна */}
              {pendingStatus !== null && (
                <div className="mt-4 rounded-xl border border-warning/30 bg-warning/5 p-3">
                  <p className="text-caption text-primary">
                    {`Переход в «${ORDER_STATUS_LABELS_RU[pendingStatus]}» требует причины`}
                  </p>
                  <textarea
                    value={reason}
                    onChange={(event) => {
                      setReason(event.target.value);
                    }}
                    rows={2}
                    placeholder="Опишите причину — она попадёт в историю заказа и в уведомление участникам"
                    className={controlClass('md', 'mt-2')}
                  />
                  <div className="mt-2 flex gap-2">
                    <button
                      type="button"
                      disabled={reason.trim().length < 3 || changeStatus.isPending}
                      onClick={() => {
                        changeStatus.mutate({
                          id: orderId,
                          toStatus: pendingStatus,
                          comment: reason.trim(),
                        });
                      }}
                      className="pressable rounded-tile bg-accent px-3.5 py-2 text-caption font-medium text-on-accent hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Подтвердить
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPendingStatus(null);
                      }}
                      className="pressable rounded-xl border border-ink/10 px-3.5 py-2 text-caption text-secondary hover:bg-ink/[0.08] hover:text-primary"
                    >
                      Отмена
                    </button>
                  </div>
                </div>
              )}

              {pricing !== null && (
                <div className="mt-4 rounded-xl border border-positive/30 bg-positive/5 p-3">
                  <p className="text-caption text-primary">
                    Ценник на каждую штору — с ним она ляжет на склад
                  </p>
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    {data.items.map((item, index) => (
                      <Field
                        key={item.id}
                        label={`${(index + 1).toString()}. ${item.model ?? 'Без модели'} · ${ORDER_ITEM_KIND_LABELS_RU[item.kind]} · ${item.widthCm ?? '?'}×${item.heightCm ?? '?'} см`}
                        required
                      >
                        <MoneyInput
                          value={pricing[item.id] ?? ''}
                          onChange={(value) => {
                            setPricing({ ...pricing, [item.id]: value });
                          }}
                          placeholder="0"
                        />
                      </Field>
                    ))}
                  </div>
                  <div className="mt-2 flex gap-2">
                    <button
                      type="button"
                      disabled={
                        changeStatus.isPending ||
                        data.items.some(
                          (item) =>
                            !(Number.parseFloat((pricing[item.id] ?? '').replace(',', '.')) > 0),
                        )
                      }
                      onClick={() => {
                        changeStatus.mutate({
                          id: orderId,
                          toStatus: OrderStatusValue.COMPLETED,
                          stockPrices: data.items.map((item) => ({
                            itemId: item.id,
                            price: Number.parseFloat((pricing[item.id] ?? '').replace(',', '.')),
                          })),
                        });
                      }}
                      className="pressable rounded-tile bg-accent px-3.5 py-2 text-caption font-medium text-on-accent hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Готово — на склад
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPricing(null);
                      }}
                      className="pressable rounded-xl border border-ink/10 px-3.5 py-2 text-caption text-secondary hover:bg-ink/[0.08] hover:text-primary"
                    >
                      Отмена
                    </button>
                  </div>
                </div>
              )}

              {changeStatus.error !== null && (
                <p
                  role="alert"
                  className="mt-3 rounded-xl border border-danger/30 bg-danger/10 px-3 py-2 text-footnote text-danger"
                >
                  {changeStatus.error.message}
                </p>
              )}
            </CardBody>
          </Card>

          {/* --- Управление (руководство и менеджер) ---------------------------- */}
          {canDispatch && (
            <OrderManagePanel
              canSetFees={isManagement}
              orderId={orderId}
              current={{
                master: data.masterId,
                sewer: data.sewerId,
                qc: data.qcId,
                installer: data.installerId,
              }}
              workPrice={data.workPrice ?? '0'}
              paidAmount={data.paidAmount ?? '0'}
              stageFees={stageFeesFromOrder(data)}
              orderType={data.orderType}
              status={data.status}
              isClosed={isTerminalStatus(data.status)}
            />
          )}

          {/*
        Расценки по этапам: исполнитель увидит одну строку — свою, продавец и
        руководство все. Что кому видно, решено сервером (см. выше).
      */}
          {visibleStageFees.length > 0 && (
            <Card>
              <CardHeader title="Расценки по этапам" />
              <CardBody>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-footnote">
                  {visibleStageFees.map(([stage, value]) => (
                    <MoneyItem key={stage} label={ORDER_STAGE_FEE_LABELS_RU[stage]} value={value} />
                  ))}
                </dl>
                <p className="mt-3 text-overline text-muted">
                  Начисляется в зарплату за месяц, в котором заказ закрыт.
                </p>
              </CardBody>
            </Card>
          )}

          {/*
        Карниз — работа мимо цепочки статусов, поэтому у неё своя карточка.

        Показывается только там, где карниз есть: у заказа без карниза,
        пластика и трубы вешать нечего, и пустая строка «карниз не нужен»
        сообщала бы ровно ничего.
      */}
          {data.corniceStatus !== CorniceStatus.NOT_REQUIRED && (
            <Card>
              <CardHeader title="Карниз" />
              <CardBody>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-footnote">
                  <Detail label="Состояние" value={CORNICE_STATUS_LABELS_RU[data.corniceStatus]} />
                  <Detail
                    label="Ставит"
                    value={data.corniceInstaller?.fullName ?? 'ещё никто не взял'}
                  />
                  {data.corniceDoneAt !== null && (
                    <Detail
                      label="Готов"
                      value={formatDateTime(data.corniceDoneAt)}
                      className="col-span-2"
                    />
                  )}
                </dl>
                {isCorniceInstaller && data.corniceStatus === CorniceStatus.PENDING && (
                  <button
                    type="button"
                    disabled={takeCornice.isPending}
                    onClick={() => {
                      takeCornice.mutate({ id: orderId });
                    }}
                    className="pressable mt-3 rounded-full border border-positive/40 bg-positive/15 px-3.5 py-1.5 text-caption font-medium text-positive transition-colors hover:bg-positive/25 disabled:opacity-50"
                  >
                    Взять карниз
                  </button>
                )}

                {data.corniceStatus === CorniceStatus.IN_PROGRESS &&
                  (isManagement || data.corniceInstaller?.id === user?.id) && (
                    <div className="mt-3">
                      <button
                        type="button"
                        disabled={finishCornice.isPending}
                        onClick={() => {
                          finishCornice.mutate({ id: orderId });
                        }}
                        className="pressable rounded-full border border-positive/40 bg-positive/15 px-3.5 py-1.5 text-caption font-medium text-positive transition-colors hover:bg-positive/25 disabled:opacity-50"
                      >
                        Карниз готов
                      </button>
                      <p className="mt-2 text-overline text-muted">
                        Сначала загрузите фото стадии «Карниз» — без снимка работа не принимается.
                      </p>
                    </div>
                  )}

                {!isCorniceInstaller && data.corniceStatus === CorniceStatus.PENDING && (
                  <p className="mt-3 text-overline text-muted">
                    Карнизчик берёт работу сам и закрывает её фотографией стадии «Карниз».
                  </p>
                )}
              </CardBody>
            </Card>
          )}

          {/*
        Руководителю и менеджеру карточка «Исполнители» не показывается: те же
        четыре роли стоят в «Управлении заказом», уже выпадающими списками.
        Читать их дважды незачем.
      */}
          {!canDispatch && (
            <Card>
              <CardHeader title="Исполнители" />
              <CardBody>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-footnote">
                  <Assignee role="master" person={data.master} />
                  <Assignee role="sewer" person={data.sewer} />
                  <Assignee role="qc" person={data.qc} />
                  <Assignee role="installer" person={data.installer} />
                </dl>
              </CardBody>
            </Card>
          )}
        </div>

        {/* --- Левая колонка: жизнь заказа ------------------------------------ */}
        <div className="min-w-0 space-y-4 lg:col-span-2 lg:order-1">
          <section className="grid gap-3">
            {/* --- Позиции ------------------------------------------------------ */}
            <Card>
              <CardHeader title="Позиции заказа" />
              <CardBody>
                {data.items.length === 0 ? (
                  <EmptyState message="В заказе нет позиций" />
                ) : (
                  <ul className="space-y-4">
                    {data.items.map((item, index) => (
                      <li
                        key={item.id}
                        className="rounded-2xl border border-ink/[0.06] bg-ink/[0.04] p-3"
                      >
                        <div className="flex items-baseline justify-between">
                          <span className="text-caption font-medium text-primary">
                            {`${(index + 1).toString()}. ${item.model ?? 'Без модели'}`}
                            {item.readyMadeCode !== null && (
                              <span className="ml-2 font-mono text-footnote text-secondary">
                                {item.readyMadeCode}
                              </span>
                            )}
                          </span>
                          <span className="text-footnote text-muted">
                            {ORDER_ITEM_KIND_LABELS_RU[item.kind]}
                            {item.quantity > 1 ? ` · ${item.quantity.toString()} шт` : ''}
                          </span>
                        </div>

                        {/*
                      `auto-fit`, а не брейкпоинты: ширина карточки зависит
                      от роли, а не от экрана — руководителю позиции показаны
                      во всю ширину, сотруднику в половину. Медиазапросы Tailwind
                      смотрят на окно и в обоих случаях дали бы одно и то же:
                      либо две колонки на всю ширину с провалом посередине,
                      либо четыре — с переносом в узкой.
                    */}
                        <dl className="mt-2 grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-x-5 gap-y-1.5 text-footnote">
                          {item.widthCm !== null && item.heightCm !== null && (
                            <Detail
                              label="Размеры"
                              value={formatDimensions({
                                widthCm: Number.parseFloat(item.widthCm),
                                heightCm: Number.parseFloat(item.heightCm),
                                areaM2: item.areaM2 === null ? 0 : Number.parseFloat(item.areaM2),
                                normalized: '',
                              })}
                            />
                          )}
                          {item.areaM2 !== null && (
                            <Detail
                              label="Площадь"
                              value={`${formatQuantity(Number.parseFloat(item.areaM2), 2)} м²`}
                            />
                          )}
                          {item.materials.length > 0 && (
                            <Detail label="Материалы" value={item.materials.join(', ')} />
                          )}
                          {item.materialOptions.length > 0 && (
                            <Detail
                              label="Опции материала"
                              value={item.materialOptions.join(', ')}
                            />
                          )}
                          {item.color !== null && <Detail label="Цвет" value={item.color} />}
                          {item.portieres.map((portiere, index) => (
                            <Detail
                              key={`${portiere.code}-${index.toString()}`}
                              label={
                                item.portieres.length > 1
                                  ? `Портьера ${(index + 1).toString()}`
                                  : 'Портьера'
                              }
                              value={formatMaterial(portiere)}
                              className="col-span-2"
                            />
                          ))}
                          {item.tulle !== null && (
                            <Detail
                              label="Тюль"
                              value={formatMaterial(item.tulle)}
                              className="col-span-2"
                            />
                          )}
                          {item.protection !== null && (
                            <Detail
                              label="Защита"
                              value={formatMaterial(item.protection)}
                              className="col-span-2"
                            />
                          )}
                          {item.cornice !== null && (
                            <Detail
                              label="Карниз"
                              value={formatMaterial(item.cornice)}
                              className="col-span-2"
                            />
                          )}
                          {item.corniceRotation !== null && (
                            <Detail
                              label="Поворот карниза"
                              value={CORNICE_ROTATION_LABELS_RU[item.corniceRotation]}
                            />
                          )}
                          {item.plastic !== null && (
                            <Detail
                              label="Пластик"
                              value={formatMaterial(item.plastic)}
                              className="col-span-2"
                            />
                          )}
                          {item.pipe !== null && (
                            <Detail
                              label="Труба"
                              value={formatMaterial(item.pipe)}
                              className="col-span-2"
                            />
                          )}
                          {item.accessories.length > 0 && (
                            <Detail
                              label="Аксессуары"
                              value={item.accessories
                                .map(
                                  (accessory) =>
                                    `${accessory.name} × ${accessory.quantity.toString()}` +
                                    (accessory.code === null ? '' : ` (${accessory.code})`),
                                )
                                .join(', ')}
                              className="col-span-2"
                            />
                          )}
                          {item.characteristics !== null && (
                            <Detail
                              label="Характеристики"
                              value={item.characteristics}
                              className="col-span-2"
                            />
                          )}
                        </dl>

                        {item.comment !== null && (
                          <p className="mt-2 text-footnote text-muted">{item.comment}</p>
                        )}

                        {/*
                      Метраж проставляет руководство: продавец у клиента дома
                      его не считает, а «на глазок» всплывает потом в раскрое.
                    */}
                        {canDispatch && <ItemMeters orderId={orderId} item={item} />}
                      </li>
                    ))}
                  </ul>
                )}
              </CardBody>
            </Card>
          </section>

          {/*
        --- Сбор на выезд ---------------------------------------------------

        Только на этапе установки: до него собирать нечего — шторы ещё шьют,
        а карточка со списком стояла бы неделю немым укором.
      */}
          {ORDER_STATUS_PHASE[data.status] === 'installation' && (
            <OrderPackList orderId={orderId} />
          )}

          {/* --- Закупки и фото ------------------------------------------------- */}
          {data.workPrice !== null && (
            <OrderPayments
              orderId={orderId}
              paid={data.paidAmount}
              remaining={data.remainingPayment}
              canAccept={
                data.status !== OrderStatusValue.CANCELLED &&
                (isManagement || data.creator.id === user?.id || data.installer?.id === user?.id)
              }
              canRefund={isManagement}
            />
          )}
          <OrderPurchases orderId={orderId} />
          <OrderPhotos orderId={orderId} orderStatus={data.status} />

          {/* --- История и комментарии ------------------------------------------ */}
          <section className="grid gap-4 xl:grid-cols-2">
            <Card>
              <CardHeader title="История статусов" />
              <CardBody>
                {history.isLoading ? (
                  <Skeleton className="h-32" />
                ) : history.data === undefined || history.data.length === 0 ? (
                  <EmptyState message="История пуста" />
                ) : (
                  // Лента: линия слева и точка на каждом переходе, последний —
                  // неоновой. Список без линии читался как заметки, а не как путь.
                  <ol className="relative ml-1.5 space-y-4 border-l border-ink/15 pl-5">
                    {history.data.map((entry, index) => (
                      <li key={entry.id} className="relative">
                        <span
                          aria-hidden
                          className={cn(
                            'absolute -left-[25px] top-1 h-2.5 w-2.5 rounded-full ring-4 ring-panel',
                            index === history.data.length - 1
                              ? 'bg-accent shadow-[0_0_10px] shadow-accent/70'
                              : 'bg-ink/30',
                          )}
                        />
                        <div className="flex flex-wrap items-center gap-2 text-footnote">
                          {entry.fromStatus !== null && (
                            <>
                              <span className="text-muted">
                                {ORDER_STATUS_LABELS_RU[entry.fromStatus]}
                              </span>
                              <span aria-hidden className="text-muted">
                                →
                              </span>
                            </>
                          )}
                          <span className="font-medium text-primary">
                            {ORDER_STATUS_LABELS_RU[entry.toStatus]}
                          </span>
                        </div>
                        <p className="mt-0.5 text-overline text-muted">
                          {`${entry.changedByName} · ${formatDateTime(entry.createdAt)}`}
                        </p>
                        {entry.comment !== null && (
                          <p className="mt-1 text-footnote text-secondary">{entry.comment}</p>
                        )}
                      </li>
                    ))}
                  </ol>
                )}
              </CardBody>
            </Card>

            <Card>
              <CardHeader title="Комментарии" />
              <CardBody>
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (comment.trim().length === 0) return;
                    addComment.mutate({ orderId, body: comment.trim() });
                  }}
                  className="mb-3 flex gap-2"
                >
                  <input
                    value={comment}
                    onChange={(event) => {
                      setComment(event.target.value);
                    }}
                    placeholder="Написать комментарий участникам заказа"
                    className={controlClass('md', 'min-w-0 flex-1')}
                  />
                  <button
                    type="submit"
                    disabled={addComment.isPending || comment.trim().length === 0}
                    aria-label="Отправить"
                    className="pressable grid h-9 w-9 shrink-0 place-items-center rounded-tile bg-accent text-on-accent hover:bg-accent-strong disabled:opacity-50"
                  >
                    <Send className="h-4 w-4" />
                  </button>
                </form>

                <VoiceRecorder orderId={orderId} />

                {comments.isLoading ? (
                  <Skeleton className="h-24" />
                ) : comments.data === undefined || comments.data.length === 0 ? (
                  <EmptyState message="Комментариев пока нет" />
                ) : (
                  <ul className="space-y-2.5">
                    {comments.data.map((entry) => (
                      <li
                        key={entry.id}
                        className="rounded-2xl border border-ink/[0.06] bg-ink/[0.04] p-2.5"
                      >
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-footnote text-primary">{entry.authorName}</span>
                          <span className="text-overline text-muted">
                            {formatDateTime(entry.createdAt)}
                          </span>
                        </div>

                        {entry.isVoice ? (
                          <div className="mt-1.5">
                            {entry.voiceUrl === null ? (
                              <span className="text-footnote text-muted">
                                Голосовое сообщение недоступно
                              </span>
                            ) : (
                              <audio controls src={entry.voiceUrl} className="h-8 w-full">
                                <track kind="captions" />
                              </audio>
                            )}
                            {entry.body !== null && (
                              <p className="mt-1 text-footnote text-secondary">{entry.body}</p>
                            )}
                          </div>
                        ) : (
                          <p className="mt-1 text-footnote text-secondary">{entry.body}</p>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </CardBody>
            </Card>
          </section>
        </div>
      </div>
    </div>
  );
}

function Detail({
  label,
  value,
  className,
}: {
  readonly label: string;
  readonly value: string;
  /** Для длинных значений вроде характеристик — занять всю ширину сетки. */
  readonly className?: string;
}): ReactElement {
  return (
    <div className={className}>
      <dt className="text-muted">{label}</dt>
      <dd className="whitespace-pre-line text-primary">{value}</dd>
    </div>
  );
}

function MoneyItem({
  label,
  value,
}: {
  readonly label: string;
  readonly value: string | null;
}): ReactElement {
  return (
    <div>
      <dt className="text-muted">{label}</dt>
      <dd className="text-primary">{value === null ? '—' : formatMoney(parseMoney(value))}</dd>
    </div>
  );
}

function Assignee({
  role,
  person,
}: {
  readonly role: AssignableRole;
  readonly person: { readonly fullName: string; readonly phone: string } | null;
}): ReactElement {
  return (
    <div>
      <dt className="text-muted">{ROLE_LABELS_RU[role]}</dt>
      <dd className="text-primary">
        {person === null ? <span className="text-muted">не назначен</span> : person.fullName}
      </dd>
    </div>
  );
}
