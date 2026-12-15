export type GeneratedImageLanguage = 'Arabic' | 'French' | 'English';

export interface GeneratedImageMeta {
  id: string;
  prompt: string;
  seed: number;
  mimeType: string;
  language: GeneratedImageLanguage;
}

const IMAGE_MARKER_PREFIX = '[CAYRA_IMAGE]';
const LEGACY_IMAGE_MARKER_PREFIX = '[BLUEMIND_IMAGE]';

export function serializeGeneratedImageMessage(meta: GeneratedImageMeta): string {
  return `${IMAGE_MARKER_PREFIX}${JSON.stringify({
    id: meta.id,
    prompt: meta.prompt.slice(0, 1500),
    seed: meta.seed,
    mimeType: meta.mimeType,
    language: meta.language,
  })}`;
}

export function parseGeneratedImageMessage(content: string): GeneratedImageMeta | null {
  let rawJson = '';
  if (content.startsWith(IMAGE_MARKER_PREFIX)) {
    rawJson = content.slice(IMAGE_MARKER_PREFIX.length).trim();
  } else if (content.startsWith(LEGACY_IMAGE_MARKER_PREFIX)) {
    rawJson = content.slice(LEGACY_IMAGE_MARKER_PREFIX.length).trim();
  } else {
    return null;
  }
  if (!rawJson) return null;

  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    if (typeof parsed.id !== 'string' || typeof parsed.prompt !== 'string') {
      return null;
    }
    const language: GeneratedImageLanguage =
      parsed.language === 'Arabic' || parsed.language === 'French'
        ? parsed.language
        : 'English';
    return {
      id: parsed.id,
      prompt: parsed.prompt,
      seed: typeof parsed.seed === 'number' ? parsed.seed : 0,
      mimeType: typeof parsed.mimeType === 'string' ? parsed.mimeType : 'image/jpeg',
      language,
    };
  } catch {
    return null;
  }
}

export function formatMessageForChatContext(content: string): string {
  const imageMeta = parseGeneratedImageMessage(content);
  if (!imageMeta) return content;
  return `[Generated image for prompt: ${imageMeta.prompt}]`;
}

export function formatImagePreview(prompt: string, language: GeneratedImageLanguage): string {
  const clean = prompt.replace(/\s+/g, ' ').trim();
  if (language === 'Arabic') return `صورة: ${clean}`;
  if (language === 'French') return `Image : ${clean}`;
  return `Image: ${clean}`;
}
