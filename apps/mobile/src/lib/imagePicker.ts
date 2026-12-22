import * as Picker from 'expo-image-picker';
import { Platform } from 'react-native';

/**
 * Выбор снимка — с настоящим сжатием и в браузере.
 *
 * `expo-image-picker` в вебе молча пропускает `quality`: снимок с камеры
 * уходил как есть, 5–8 МБ и ещё треть сверху на base64. На телефоне сжимает
 * сама система, поэтому там вызов передаётся без изменений.
 *
 * Экраны импортируют этот файл вместо `expo-image-picker` — имена те же.
 */
export {
  MediaTypeOptions,
  requestCameraPermissionsAsync,
  requestMediaLibraryPermissionsAsync,
  type ImagePickerOptions,
} from 'expo-image-picker';

/** Длинная сторона снимка после сжатия: шов и цифры на чеке читаются. */
const MAX_SIDE = 2560;
/** Меньше этого (в символах base64, около 400 КБ) сжимать незачем. */
const SMALL_ENOUGH = 550_000;
const DEFAULT_QUALITY = 0.7;

export async function launchCameraAsync(options: Picker.ImagePickerOptions): Promise<Picker.ImagePickerResult> {
  return compressed(await Picker.launchCameraAsync(options), options.quality);
}

export async function launchImageLibraryAsync(
  options: Picker.ImagePickerOptions,
): Promise<Picker.ImagePickerResult> {
  return compressed(await Picker.launchImageLibraryAsync(options), options.quality);
}

async function compressed(
  result: Picker.ImagePickerResult,
  quality: number | undefined,
): Promise<Picker.ImagePickerResult> {
  if (Platform.OS !== 'web' || result.canceled) return result;
  const assets: Picker.ImagePickerAsset[] = [];
  // По одному: несколько полноразмерных снимков в памяти сразу роняют вкладку на айфоне.
  for (const asset of result.assets) assets.push(await compressAsset(asset, quality ?? DEFAULT_QUALITY));
  return { ...result, assets };
}

async function compressAsset(asset: Picker.ImagePickerAsset, quality: number): Promise<Picker.ImagePickerAsset> {
  if (asset.base64 == null || asset.base64.length <= SMALL_ENOUGH) return asset;

  try {
    const image = await loadImage(asset.uri);
    const scale = Math.min(1, MAX_SIDE / Math.max(image.naturalWidth, image.naturalHeight));
    const width = Math.round(image.naturalWidth * scale);
    const height = Math.round(image.naturalHeight * scale);

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (context === null) return asset;
    // У JPEG нет прозрачности: без подложки прозрачный PNG стал бы чёрным.
    context.fillStyle = '#FFFFFF';
    context.fillRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);

    const uri = canvas.toDataURL('image/jpeg', quality);
    const base64 = uri.slice(uri.indexOf(',') + 1);
    if (!uri.startsWith('data:image/jpeg') || base64.length >= asset.base64.length) return asset;

    URL.revokeObjectURL(asset.uri);
    return {
      ...asset,
      uri,
      base64,
      width,
      height,
      mimeType: 'image/jpeg',
      fileName: `${(asset.fileName ?? 'photo').replace(/\.[^.]*$/, '')}.jpg`,
      fileSize: Math.floor((base64.length * 3) / 4),
    };
  } catch {
    // Браузер не смог открыть формат — отправляем исходник: сервер решит, годится ли он.
    return asset;
  }
}

function loadImage(uri: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new window.Image();
    image.onload = () => {
      resolve(image);
    };
    image.onerror = () => {
      reject(new Error('image'));
    };
    image.src = uri;
  });
}
