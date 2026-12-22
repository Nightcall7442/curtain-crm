import {
  AUTO_COMPLETE_PHOTO_STAGE,
  autoCompletesOnInstallPhoto,
  hasAnyRole,
  PHOTO_STAGE_LABELS,
  PHOTO_STAGE_UPLOADER_ROLES,
  PHOTO_STAGES,
  type OrderStatus,
  PhotoStage,
  type PhotoStage as PhotoStageName,
} from '@curtain-crm/shared';
import * as ImagePicker from '../lib/imagePicker';
import { useState, type ReactElement } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { useNeedsShift } from './ShiftRequiredBanner';
import { useAuth } from '../hooks/useAuth';
import { useLocale } from '../hooks/useLocale';
import { trpc } from '../lib/trpc';
import { colors, fonts, opacity, radius, sizes, spacing, typography } from '../theme';

import { Card, CardTitle, Empty, Pill } from './Card';

/**
 * Фотофиксация этапа заказа с телефона.
 *
 * Главный сценарий системы: установщик снимает результат на объекте, и заказ
 * закрывается автоматически. Поэтому загрузка живёт именно здесь, а не только
 * в веб-панели — до компьютера установщик доберётся в лучшем случае вечером.
 *
 * Снимок сжимается перед отправкой: фотография с современного телефона —
 * 4–8 МБ, а в цеху и на объекте связь мобильная. `quality: 0.6` даёт около
 * 500 КБ при полностью читаемой детализации шва.
 */
export function OrderPhotoUpload({
  orderId,
  orderStatus,
}: {
  readonly orderId: number;
  readonly orderStatus: OrderStatus;
}): ReactElement {
  const { t, m } = useLocale();
  const needsShift = useNeedsShift();
  const { user } = useAuth();
  const roles = user?.roles ?? [];

  const utils = trpc.useUtils();
  const [stage, setStage] = useState<PhotoStageName>(PhotoStage.GENERAL);

  const photos = trpc.orderPhotos.listByOrder.useQuery({ orderId });

  const upload = trpc.orderPhotos.upload.useMutation({
    async onSuccess(result, variables) {
      await utils.orderPhotos.listByOrder.invalidate({ orderId });

      // Фото «после установки» меняет статус: закрывает заказ или, при долге,
      // переводит его в «Установка завершена». Обновляем в обоих случаях.
      const installPhoto = variables.stage === AUTO_COMPLETE_PHOTO_STAGE;
      if (result.autoCompleted || installPhoto) {
        await Promise.all([
          utils.orders.byId.invalidate({ id: orderId }),
          utils.orders.availableTransitions.invalidate({ id: orderId }),
          utils.orders.history.invalidate({ id: orderId }),
          utils.orders.list.invalidate(),
        ]);
      }
      if (result.autoCompleted) {
        Alert.alert(m('photo.closedTitle'), m('photo.closedBody'));
      } else if (installPhoto && autoCompletesOnInstallPhoto(orderStatus)) {
        Alert.alert(m('photo.waitsPaymentTitle'), m('photo.waitsPaymentBody'));
      }
    },
    onError(error) {
      Alert.alert(m('photo.uploadError'), error.message);
    },
  });

  /*
    «Общее» — первым, а не последним.

    Оно выбрано по умолчанию, а стояло в конце ленты этапов: у установщика
    от него торчало «Общ» у правого края, у руководителя (девять этапов) его
    не было видно вовсе — непонятно, под каким этапом уйдёт снимок. Первым
    в ленте выбранный этап виден сразу; остальные идут в порядке работы.
  */
  const allowedStages = PHOTO_STAGES.filter((value) =>
    hasAnyRole(roles, PHOTO_STAGE_UPLOADER_ROLES[value]),
  ).sort((a, b) => Number(b === PhotoStage.GENERAL) - Number(a === PhotoStage.GENERAL));

  // То же правило, что применяет сервер: предупреждение «загрузка закроет
  // заказ» и фактическое закрытие не должны расходиться.
  const willClose =
    stage === AUTO_COMPLETE_PHOTO_STAGE && autoCompletesOnInstallPhoto(orderStatus);

  const send = async (fromCamera: boolean): Promise<void> => {
    const permission = fromCamera
      ? await ImagePicker.requestCameraPermissionsAsync()
      : await ImagePicker.requestMediaLibraryPermissionsAsync();

    if (!permission.granted) {
      Alert.alert(
        m('photo.noAccess'),
        fromCamera ? m('photo.allowCamera') : m('photo.allowGallery'),
      );
      return;
    }

    const options: ImagePicker.ImagePickerOptions = {
      // Массив типов, а не `MediaTypeOptions`: тот объявлен устаревшим и на каждый выбор пишет предупреждение.
      mediaTypes: ['images'],
      quality: 0.6,
      base64: true,
      exif: false,
    };

    const result = fromCamera
      ? await ImagePicker.launchCameraAsync(options)
      : await ImagePicker.launchImageLibraryAsync(options);

    if (result.canceled) return;

    const asset = result.assets[0];
    if (asset?.base64 == null) {
      Alert.alert(m('photo.readError'), m('common.tryAgain'));
      return;
    }

    upload.mutate({
      orderId,
      stage,
      file: {
        fileName: asset.fileName ?? 'photo.jpg',
        mimeType: asset.mimeType ?? 'image/jpeg',
        content: asset.base64,
      },
    });
  };

  const confirmAndSend = (fromCamera: boolean): void => {
    // Автозакрытие необратимо для исполнителя — переспрашиваем.
    if (!willClose) {
      void send(fromCamera);
      return;
    }

    Alert.alert(
      m('photo.closeTitle'),
      m('photo.closeBody'),
      [
        { text: m('common.cancel'), style: 'cancel' },
        {
          text: m('photo.uploadAndClose'),
          style: 'destructive',
          onPress: () => {
            void send(fromCamera);
          },
        },
      ],
    );
  };

  if (allowedStages.length === 0) {
    return (
      <Card>
        <CardTitle title={m('photo.title')} icon="camera" />
        <Empty message={m('photo.othersOnly')} hint={m('photo.viewOnly')} />
      </Card>
    );
  }

  return (
    <Card>
      <CardTitle title={m('photo.title')} icon="camera" />

      <Text style={styles.label}>{m('photo.stage')}</Text>
      {/*
        Лента во всю ширину карточки: иначе чип обрезался по линии
        внутреннего отступа, посреди белого поля, и читался как сбой
        отрисовки, а не как «листай дальше».
      */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.stages}
        contentContainerStyle={styles.stagesContent}
      >
        {allowedStages.map((value) => {
          const active = value === stage;
          return (
            <Pressable
              key={value}
              onPress={() => {
                setStage(value);
              }}
              style={[styles.stage, active ? styles.stageActive : null]}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
            >
              <Text style={[styles.stageText, active ? styles.stageTextActive : null]}>
                {t(PHOTO_STAGE_LABELS, value)}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {willClose && (
        <View style={styles.warning}>
          <Text style={styles.warningText}>{m('photo.willClose')}</Text>
        </View>
      )}

      <View style={styles.actions}>
        <Pressable
          disabled={upload.isPending || needsShift}
          onPress={() => {
            confirmAndSend(true);
          }}
          style={({ pressed }) => [
            styles.action,
            styles.actionPrimary,
            pressed ? styles.pressed : null,
            needsShift ? styles.off : null,
          ]}
          accessibilityRole="button"
        >
          {upload.isPending ? (
            <ActivityIndicator color={colors.onAccent} />
          ) : (
            <Text style={styles.actionPrimaryText}>{m('photo.camera')}</Text>
          )}
        </Pressable>

        <Pressable
          disabled={upload.isPending || needsShift}
          onPress={() => {
            confirmAndSend(false);
          }}
          style={({ pressed }) => [
            styles.action,
            styles.actionSecondary,
            pressed ? styles.pressed : null,
            needsShift ? styles.off : null,
          ]}
          accessibilityRole="button"
        >
          <Text style={styles.actionSecondaryText}>{m('photo.gallery')}</Text>
        </Pressable>
      </View>

      {photos.data === undefined || photos.data.length === 0 ? (
        <Empty message={m('photo.none')} />
      ) : (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.gallery}>
          {photos.data.map((photo) => (
            <View key={photo.id} style={styles.photoCard}>
              <Image
                source={{ uri: photo.url }}
                style={styles.photo}
                accessibilityLabel={t(PHOTO_STAGE_LABELS, photo.stage)}
              />
              <View style={styles.photoMeta}>
                <Pill text={t(PHOTO_STAGE_LABELS, photo.stage)} tone="info" />
              </View>
            </View>
          ))}
        </ScrollView>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  // Без смены сервер действие отклонит (412) — кнопка гаснет, как «Отправить».
  off: {
    opacity: opacity.disabled,
  },
  label: {
    ...typography.caption,
    color: colors.textMuted,
    marginBottom: spacing.xs,
  },
  stages: {
    marginBottom: spacing.md,
    marginHorizontal: -spacing.lg,
  },
  stagesContent: {
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
  },
  stage: {
    minHeight: sizes.touchTarget,
    paddingHorizontal: spacing.md,
    // Подпись по центру высоты: без этого строка садилась к верху чипа на 4 px.
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
  },
  stageActive: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  stageText: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  /* Вес — семейством: `fontWeight` поверх Medium в браузере дорисовывается грубым жирным. */
  stageTextActive: {
    fontFamily: fonts.semibold,
    color: colors.onAccent,
  },
  warning: {
    backgroundColor: colors.warningSoft,
    borderRadius: radius.sm,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  warningText: {
    ...typography.caption,
    color: colors.warning,
  },
  actions: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginBottom: spacing.md,
  },
  /*
    Пара кнопок — система `SubmitButton`: высота `buttonHeight`, таблетка,
    основной кегль жирным. Главная — акцентная, вторая — светло-зелёная.
    Прежде здесь были 45 точек, скругление 10 и кегль 14, тогда как
    остальные кнопки карточки заказа — 48 и крупнее: пара выглядела
    кнопками из другого приложения.
  */
  action: {
    flex: 1,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: sizes.buttonHeight,
  },
  actionPrimary: {
    backgroundColor: colors.accent,
  },
  actionSecondary: {
    backgroundColor: colors.accentSoft,
  },
  actionPrimaryText: {
    ...typography.body,
    fontFamily: fonts.bold,
    color: colors.onAccent,
    fontWeight: '700',
    textAlign: 'center',
  },
  actionSecondaryText: {
    ...typography.body,
    fontFamily: fonts.bold,
    color: colors.accentStrong,
    fontWeight: '700',
    textAlign: 'center',
  },
  pressed: {
    opacity: opacity.pressed,
  },
  gallery: {
    marginTop: spacing.xs,
  },
  photoCard: {
    marginRight: spacing.sm,
  },
  photo: {
    width: 108,
    height: 108,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceMuted,
  },
  photoMeta: {
    marginTop: spacing.xs,
    maxWidth: 108,
  },
});
