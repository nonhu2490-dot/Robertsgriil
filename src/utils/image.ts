const ALLOWED_UPLOAD_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

const MAX_DIMENSION = 1280;
const TARGET_QUALITY = 0.82;
const DIRECT_PASS_MAX_BYTES = 220 * 1024;

export interface PreparedImage {
  blob: Blob;
  contentType: string;
  extension: string;
}

function extensionForMime(mime: string): string {
  if (mime === 'image/png') return 'png';
  if (mime === 'image/webp') return 'webp';
  if (mime === 'image/gif') return 'gif';
  return 'jpg';
}

function loadImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Não foi possível ler esta imagem.'));
    };
    img.src = objectUrl;
  });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

/**
 * Resizes and compresses large phone/camera photos in the browser so uploads
 * stay fast on 3G and comfortably under Vercel's 4.5 MB serverless limit.
 */
export async function prepareImageForUpload(file: File): Promise<PreparedImage> {
  const lowerName = (file.name || '').toLowerCase();
  const inferredType =
    file.type ||
    (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')
      ? 'image/jpeg'
      : lowerName.endsWith('.png')
      ? 'image/png'
      : lowerName.endsWith('.webp')
      ? 'image/webp'
      : lowerName.endsWith('.gif')
      ? 'image/gif'
      : lowerName.endsWith('.heic') || lowerName.endsWith('.heif')
      ? 'image/heic'
      : '');

  if (!inferredType || !inferredType.startsWith('image/')) {
    throw new Error('Selecione um arquivo de imagem válido (JPG, PNG, WebP ou GIF).');
  }

  if (inferredType === 'image/svg+xml' || lowerName.endsWith('.svg')) {
    throw new Error('Formato SVG não é permitido. Envie JPG, PNG ou WebP.');
  }

  // Keep small already-compatible images (including animated GIFs) untouched
  if (
    ALLOWED_UPLOAD_TYPES.has(inferredType) &&
    file.size <= DIRECT_PASS_MAX_BYTES &&
    inferredType === 'image/gif'
  ) {
    return { blob: file, contentType: inferredType, extension: extensionForMime(inferredType) };
  }

  try {
    const img = await loadImageElement(file);
    const naturalW = img.naturalWidth || img.width;
    const naturalH = img.naturalHeight || img.height;

    if (
      ALLOWED_UPLOAD_TYPES.has(inferredType) &&
      file.size <= DIRECT_PASS_MAX_BYTES &&
      naturalW <= MAX_DIMENSION &&
      naturalH <= MAX_DIMENSION
    ) {
      return { blob: file, contentType: inferredType, extension: extensionForMime(inferredType) };
    }

    const scale = Math.min(1, MAX_DIMENSION / Math.max(naturalW, naturalH, 1));
    const width = Math.max(1, Math.round(naturalW * scale));
    const height = Math.max(1, Math.round(naturalH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Navegador sem suporte a processamento de imagem.');
    }
    ctx.drawImage(img, 0, 0, width, height);

    // Prefer WebP for crisp small payloads; fallback to JPEG
    let outMime = 'image/webp';
    let outBlob = await canvasToBlob(canvas, outMime, TARGET_QUALITY);
    if (!outBlob || outBlob.type !== 'image/webp') {
      outMime = 'image/jpeg';
      outBlob = await canvasToBlob(canvas, outMime, TARGET_QUALITY);
    }
    if (!outBlob) {
      throw new Error('Falha ao comprimir a imagem.');
    }

    // Second pass if still unusually large (e.g., very detailed photo)
    if (outBlob.size > 1.8 * 1024 * 1024) {
      const smaller = await canvasToBlob(canvas, 'image/jpeg', 0.68);
      if (smaller && smaller.size < outBlob.size) {
        outBlob = smaller;
        outMime = 'image/jpeg';
      }
    }

    return {
      blob: outBlob,
      contentType: outMime,
      extension: extensionForMime(outMime),
    };
  } catch (err) {
    if (ALLOWED_UPLOAD_TYPES.has(inferredType) && file.size <= 3.5 * 1024 * 1024) {
      return { blob: file, contentType: inferredType, extension: extensionForMime(inferredType) };
    }
    throw err instanceof Error
      ? err
      : new Error('Não foi possível preparar a imagem para envio.');
  }
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Falha ao ler imagem.'));
      }
    };
    reader.onerror = () => reject(new Error('Falha ao converter imagem.'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Produces a crisp compact WebP/JPEG Data URL (~40-90 KB) so uploads from a
 * phone gallery still work reliably even if external Blob/Storage buckets fail.
 */
export async function compressImageToCompactDataUrl(
  file: File,
  maxBytes = 92 * 1024
): Promise<string> {
  const img = await loadImageElement(file);
  const naturalW = img.naturalWidth || img.width;
  const naturalH = img.naturalHeight || img.height;

  const dimensions = [760, 580, 420];
  const qualities = [0.76, 0.62, 0.48];

  for (const maxDim of dimensions) {
    const scale = Math.min(1, maxDim / Math.max(naturalW, naturalH, 1));
    const width = Math.max(1, Math.round(naturalW * scale));
    const height = Math.max(1, Math.round(naturalH * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;
    ctx.drawImage(img, 0, 0, width, height);

    for (const q of qualities) {
      let blob = await canvasToBlob(canvas, 'image/webp', q);
      if (!blob || blob.type !== 'image/webp') {
        blob = await canvasToBlob(canvas, 'image/jpeg', q);
      }
      if (blob && blob.size <= maxBytes) {
        return blobToDataUrl(blob);
      }
    }
  }

  // Last small fallback pass
  const scale = Math.min(1, 360 / Math.max(naturalW, naturalH, 1));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(naturalW * scale));
  canvas.height = Math.max(1, Math.round(naturalH * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Navegador sem suporte a processamento de imagem.');
  }
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const finalBlob =
    (await canvasToBlob(canvas, 'image/webp', 0.45)) ||
    (await canvasToBlob(canvas, 'image/jpeg', 0.45));
  if (!finalBlob) {
    throw new Error('Não foi possível otimizar a imagem.');
  }
  return blobToDataUrl(finalBlob);
}

