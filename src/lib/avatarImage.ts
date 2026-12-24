const PHOTO_DATA_URL_PATTERN = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const MAX_INPUT_BYTES = 10 * 1024 * 1024;
export const MAX_PHOTO_DATA_URL_LENGTH = 55000;

export function isValidPhotoDataUrl(val: string | undefined | null): boolean {
  if (!val) return true;
  if (typeof val !== 'string' || val.length > MAX_PHOTO_DATA_URL_LENGTH) return false;
  return PHOTO_DATA_URL_PATTERN.test(val);
}

export function getUserInitials(name?: string | null, email?: string | null): string {
  const source = (name || '').trim() || (email || '').split('@')[0] || 'U';
  const parts = source.split(/[\s._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0] ?? ''}${parts[1][0] ?? ''}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export async function processProfilePictureFile(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please select a valid image file (PNG, JPG, or WebP).');
  }
  if (file.size > MAX_INPUT_BYTES) {
    throw new Error('Selected image must be smaller than 10 MB.');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not read the selected image file.'));
      el.src = objectUrl;
    });

    const side = Math.min(img.naturalWidth || img.width, img.naturalHeight || img.height);
    if (!side || side <= 0) {
      throw new Error('Selected image has invalid dimensions.');
    }
    const sx = Math.floor(((img.naturalWidth || img.width) - side) / 2);
    const sy = Math.floor(((img.naturalHeight || img.height) - side) / 2);

    const attempts: [number, number][] = [
      [160, 0.8],
      [140, 0.72],
      [120, 0.65],
      [96, 0.6],
    ];

    for (const [targetSize, quality] of attempts) {
      const canvas = document.createElement('canvas');
      canvas.width = targetSize;
      canvas.height = targetSize;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Browser canvas is unavailable for image resizing.');
      }
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, targetSize, targetSize);
      ctx.drawImage(img, sx, sy, side, side, 0, 0, targetSize, targetSize);
      const dataUrl = canvas.toDataURL('image/jpeg', quality);
      if (dataUrl.length <= MAX_PHOTO_DATA_URL_LENGTH && PHOTO_DATA_URL_PATTERN.test(dataUrl)) {
        return dataUrl;
      }
    }

    throw new Error('Image could not be compressed small enough. Please choose a simpler photo.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
