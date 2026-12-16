function getMimeFromDataUrl(src: string): 'image/jpeg' | 'image/png' | 'image/webp' {
  if (src.startsWith('data:image/png')) return 'image/png';
  if (src.startsWith('data:image/webp')) return 'image/webp';
  return 'image/jpeg';
}

/**
 * Stamps a subtle, professional "Cayra.Ai" white watermark with a soft drop
 * shadow into the bottom-right corner of a generated image.
 * Always leaves uploaded/non-generated images untouched because it is only
 * invoked for Cayra.Ai generated image assets.
 */
export async function applyCayraWatermark(
  imageSrc: string,
  preferredMimeType?: string,
): Promise<string> {
  if (typeof document === 'undefined') {
    return imageSrc;
  }

  return new Promise((resolve) => {
    const img = new Image();
    if (!imageSrc.startsWith('data:')) {
      img.crossOrigin = 'anonymous';
    }

    img.onload = () => {
      try {
        const width = img.naturalWidth || img.width;
        const height = img.naturalHeight || img.height;
        if (!width || !height) {
          resolve(imageSrc);
          return;
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(imageSrc);
          return;
        }

        ctx.drawImage(img, 0, 0, width, height);

        const minDim = Math.min(width, height);
        const fontSize = Math.max(13, Math.min(24, Math.round(minDim * 0.026)));
        const padX = Math.max(12, Math.round(width * 0.024));
        const padY = Math.max(10, Math.round(height * 0.022));

        ctx.save();
        ctx.font = `600 ${fontSize}px "Plus Jakarta Sans", system-ui, -apple-system, BlinkMacSystemFont, sans-serif`;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'bottom';
        ctx.direction = 'ltr';

        // Subtle dark drop shadow for visibility across bright and dark backgrounds
        ctx.shadowColor = 'rgba(0, 0, 0, 0.58)';
        ctx.shadowBlur = Math.max(3, Math.round(fontSize * 0.25));
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 1;

        ctx.fillStyle = 'rgba(255, 255, 255, 0.84)';
        ctx.fillText('Cayra.Ai', width - padX, height - padY);
        ctx.restore();

        const outputMime =
          preferredMimeType === 'image/png' ||
          preferredMimeType === 'image/webp' ||
          preferredMimeType === 'image/jpeg'
            ? preferredMimeType
            : getMimeFromDataUrl(imageSrc);

        const watermarkedDataUrl = canvas.toDataURL(outputMime, 0.94);
        resolve(watermarkedDataUrl || imageSrc);
      } catch {
        resolve(imageSrc);
      }
    };

    img.onerror = () => {
      resolve(imageSrc);
    };

    img.src = imageSrc;
  });
}
