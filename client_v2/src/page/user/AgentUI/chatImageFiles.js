const MB = 1024 * 1024;
export const chatImageTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const imageLabels = { 'image/jpeg': 'JPG', 'image/png': 'PNG', 'image/webp': 'WebP', 'image/gif': 'GIF' };

function cappedLimit(value, cap, fallback = cap) {
  return Number.isSafeInteger(value) && value > 0 ? Math.min(value, cap) : fallback;
}

export function getChatImageLimits(capability) {
  if (capability?.enabled !== true || !Array.isArray(capability.types)) return null;
  const types = chatImageTypes.filter((type) => capability.types.includes(type));
  if (!types.length) return null;
  return {
    types,
    formatLabel: types.map((type) => imageLabels[type]).join(', '),
    maxImages: cappedLimit(capability.maxImages ?? capability.max_images, 10, 1),
    maxBytes: cappedLimit(capability.maxImageBytes ?? capability.maxBytes ?? capability.max_image_bytes ?? capability.max_bytes, 10 * MB),
    maxTotalBytes: cappedLimit(capability.maxTotalBytes ?? capability.max_total_bytes, 30 * MB),
  };
}

export function imageFileSizeLabel(bytes) {
  return bytes >= MB ? `${Number((bytes / MB).toFixed(2))} MB` : `${Math.max(1, Math.floor(bytes / 1024))} KB`;
}

export function readChatImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ id: crypto.randomUUID(), name: file.name, url: reader.result, size: file.size });
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export function runChatImages(images) {
  return Array.isArray(images) ? images.filter((image) => typeof image?.id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(image.id)) : [];
}
