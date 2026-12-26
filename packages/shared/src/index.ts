/**
 * `@curtain-crm/shared` — единственный источник правды для доменных
 * перечислений, констант и чистых утилит.
 *
 * Правило монорепозитория: `apps/api`, `apps/web` и `apps/mobile` НЕ содержат
 * собственных строковых литералов ролей, статусов и стадий — всё импортируется
 * отсюда. Пакет не зависит ни от Drizzle, ни от tRPC, ни от React, поэтому
 * пригоден и для бэкенда, и для React Native.
 */

/* Перечисления */
export * from './enums/role.enum';
export * from './i18n/locale';
export * from './enums/orderStatus.enum';
export * from './enums/orderType.enum';
export * from './enums/orderItemKind.enum';
export * from './enums/corniceRotation.enum';
export * from './enums/corniceStatus.enum';
export * from './enums/payment.enum';
export * from './enums/priority.enum';
export * from './enums/photoStage.enum';
export * from './enums/notificationType.enum';
export * from './enums/payroll.enum';
export * from './enums/staff.enum';
export * from './enums/task.enum';
export * from './enums/personalWork.enum';
export * from './enums/dayOff.enum';
export * from './enums/discipline.enum';
export * from './enums/monitor.enum';

/* Константы */
export * from './constants/calendar';
export * from './constants/catalog';
export * from './constants/rating';
export * from './constants/personalBreak';
export * from './constants/packList';
export * from './constants/stageFee';
export * from './constants/discipline';
export * from './constants/terminalCheck';
export * from './constants/shift';
export * from './constants/lateRequest';
export * from './constants/sewerCategory';
export * from './constants/monitor';

/* Табло */
export * from './monitor/liveStatus';
export * from './monitor/dayOff';
export * from './monitor/items';
export * from './monitor/board';
export * from './monitor/tvLayout';
export * from './monitor/plan';
export * from './monitor/installSlot';
export * from './monitor/boardPhoto';
export * from './monitor/wallLayout';
export * from './monitor/wallSections';
export * from './monitor/queues';

/* Правила заказа */
export * from './orders/rules';

/* Зарплата */
export * from './payroll/shiftPay';

/* Терминальные чеки */
export * from './payments/terminalChecks';

/* Опоздания: пояснение, ступень и оценка месяца по фактам */
export * from './lateness/description';
export * from './lateness/evaluate';

/* Типы */
export * from './types/orderItemAccessory';
export * from './types/orderItemMaterial';

/* Утилиты */
export * from './utils/dates';
export * from './utils/geolocation';
export * from './utils/phone';
export * from './utils/plural';
export * from './utils/dimensions';
export * from './utils/money';
