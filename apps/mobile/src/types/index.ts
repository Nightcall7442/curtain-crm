import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { MonitorGroup } from '@curtain-crm/shared';

/**
 * Карты маршрутов навигации.
 *
 * Типизированы целиком: попытка перейти на несуществующий экран или забыть
 * обязательный параметр (`orderId`) не доживёт до рантайма.
 */

/** Стек внутри вкладок: детальные экраны, открывающиеся поверх табов. */
export type RootStackParamList = {
  Tabs: undefined;
  OrderDetail: { orderId: number };
  TaskList: undefined;
  Rating: undefined;
  /**
   * `mode: 'stock'` — тот же экран заводит пошив для склада: без клиента и
   * установки, той же формой позиций. Кнопка «Готовые шторы» на «Работе»
   * открывает именно этот режим — продажа с полки переехала на экран склада.
   */
  OrderCreate: { mode?: 'custom' | 'stock' } | undefined;
  /** Правка заказа: открывается карандашом из шапки карточки заказа. */
  OrderEdit: { orderId: number };
  /** Продажа со склада: штора уже выбрана на полке — подставляется первой позицией. */
  SellReadyMade: { readyMadeItemId?: number } | undefined;
  DayOff: undefined;
  PersonalWorkCreate: undefined;
  /**
   * Касса — деньги: отчёт дня, терминал, свои чеки, инкассация. Сама
   * продажа по кодам — на «Метраже»: владелец попросил развести их по
   * двум экранам, оба открываются с «Работы».
   */
  CashDesk: undefined;
  Metraj: undefined;
  SaleDetail: { saleId: number };
  TaskDetail: { taskId: number };
  PurchasePrices: undefined;
  Employees: undefined;
  /** Все ближайшие события — всем; на главной только три. */
  Events: undefined;

  /*
    Экраны руководителя. Отдельной вкладки им не дали намеренно: нижняя
    панель одна на всех, и пятая вкладка, видимая двоим из восемнадцати,
    сделала бы её разной у разных людей.
  */
  Management: undefined;
  DayOffApprovals: undefined;
  RatingBoard: undefined;
  PayrollApprovals: undefined;
  TaskAssign: undefined;
  ReadyMadeStock: undefined;
  TerminalChecks: undefined;
  /** Табло группы — руководству и менеджеру. */
  MonitorBoard: { group: MonitorGroup };
  MonitorPerson: { userId: number };
};

export type RootStackScreenProps<TRoute extends keyof RootStackParamList> =
  NativeStackScreenProps<RootStackParamList, TRoute>;

/** Вкладки нижней панели. */
export type TabParamList = {
  Home: undefined;
  Work: undefined;
  CheckInOut: undefined;
  Notifications: undefined;
  Profile: undefined;
};

/**
 * Регистрация типов в глобальном пространстве React Navigation.
 *
 * Даёт типобезопасный `useNavigation()` без явного параметра типа
 * в каждом экране.
 */
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace ReactNavigation {
    /*
      Вкладки включены наравне со стеком.

      React Navigation умеет переходить на вкладку из экрана, лежащего
      внутри неё, — `navigate('Profile')` с любого экрана работает. Но пока
      здесь был только `RootStackParamList`, компилятор о вкладках не знал
      и такой переход не пропускал, хотя в рантайме он законен.
    */
    interface RootParamList extends RootStackParamList, TabParamList {}
  }
}
