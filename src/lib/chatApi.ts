import { auth } from './firebase';
import { applyCayraWatermark } from './imageWatermark';
import {
  detectSpokenLanguageDetails,
  type DetectedSpokenLanguage,
} from './languageDetection';
import type { LanguageMode } from '../types';

export interface ApiChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface ChatImageAttachment {
  mimeType: string;
  data: string;
}

const MAX_API_CONTEXT_MESSAGES = 16;
const CHAT_TIMEOUT_MS = 55000;
const IMAGE_TIMEOUT_MS = 60000;

type ErrorLang = 'Arabic' | 'French' | 'English';

function detectPromptErrorLanguage(text: string): ErrorLang {
  if (/[\u0600-\u06FF]/.test(text)) return 'Arabic';
  if (
    /[àâäéèêëïîôöùûüÿçœæ]/i.test(text) ||
    /\b(bonjour|salut|merci|comment|pourquoi|générer|image)\b/i.test(text)
  ) {
    return 'French';
  }
  return 'English';
}

function formatHttpFallbackError(status: number, lang: ErrorLang, serverText?: string): string {
  const cleanServerText = serverText?.trim();
  if (cleanServerText && !cleanServerText.startsWith('<!') && !cleanServerText.startsWith('<html')) {
    if (!/FUNCTION_INVOCATION_FAILED/i.test(cleanServerText) && cleanServerText.length < 220) {
      return cleanServerText;
    }
  }

  if (lang === 'Arabic') {
    switch (status) {
      case 400:
        return 'تعذر معالجة صيغة الرسالة. يرجى التحقق والمحاولة مرة أخرى.';
      case 401:
        return 'انتهت جلسة تسجيل الدخول. يرجى تسجيل الدخول مرة أخرى.';
      case 403:
        return 'غير مصرح بالوصول إلى الخدمة أو مفتاح API غير صالح.';
      case 404:
        return 'مسار الخدمة غير متوفر حالياً على الخادم.';
      case 429:
        return 'تم تجاوز حد الطلبات مؤقتاً. يرجى الانتظار قليلاً ثم إعادة المحاولة.';
      default:
        return 'تعذر الاتصال بخادم Cayra.Ai مؤقتاً. يرجى إعادة المحاولة بعد لحظات.';
    }
  }

  if (lang === 'French') {
    switch (status) {
      case 400:
        return 'Requête invalide. Vérifiez votre message et réessayez.';
      case 401:
        return 'Votre session a expiré. Veuillez vous reconnecter.';
      case 403:
        return 'Accès refusé ou clé API invalide sur le serveur.';
      case 404:
        return 'Le point de terminaison API est introuvable sur le serveur.';
      case 429:
        return 'Trop de requêtes. Veuillez patienter un instant puis réessayer.';
      default:
        return "Impossible d'obtenir une réponse de Cayra.Ai pour le moment. Veuillez réessayer.";
    }
  }

  switch (status) {
    case 400:
      return 'Invalid request. Please check your message or attachment and try again.';
    case 401:
      return 'Your session expired. Please sign in with Google again.';
    case 403:
      return 'Access denied or server API key could not be verified.';
    case 404:
      return 'The Cayra.Ai API endpoint could not be found on the server.';
    case 429:
      return 'Too many requests right now. Please wait a few seconds and retry.';
    case 502:
    case 503:
    case 504:
      return 'Cayra.Ai server is temporarily busy or timed out. Please retry.';
    default:
      return 'Unable to get a response from Cayra.Ai right now. Please retry.';
  }
}

function createTimedAbortSignal(externalSignal: AbortSignal, timeoutMs: number): {
  signal: AbortSignal;
  isTimedOut: () => boolean;
  cleanup: () => void;
} {
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => {
    controller.abort(externalSignal.reason);
  };

  if (externalSignal.aborted) {
    controller.abort(externalSignal.reason);
  } else {
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const timer = window.setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException('Request timeout', 'AbortError'));
  }, timeoutMs);

  return {
    signal: controller.signal,
    isTimedOut: () => timedOut,
    cleanup: () => {
      window.clearTimeout(timer);
      externalSignal.removeEventListener('abort', onExternalAbort);
    },
  };
}

async function waitBrief(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  await new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

async function readErrorFromResponse(response: Response, lang: ErrorLang): Promise<string> {
  try {
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const errData = (await response.json()) as { error?: string };
      if (errData?.error) return errData.error;
    } else {
      const text = await response.text();
      return formatHttpFallbackError(response.status, lang, text);
    }
  } catch {
    // Ignore read fallback
  }
  return formatHttpFallbackError(response.status, lang);
}

export async function streamGeminiResponse(params: {
  messages: ApiChatMessage[];
  language: LanguageMode;
  spokenLanguageHint?: string;
  attachment?: ChatImageAttachment | null;
  signal: AbortSignal;
  onChunk: (delta: string) => void;
}): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in with Google to chat with Cayra.Ai.');
  }

  const compactMessages = params.messages.slice(-MAX_API_CONTEXT_MESSAGES);
  const latestPrompt = compactMessages[compactMessages.length - 1]?.content ?? '';
  const errLang = detectPromptErrorLanguage(latestPrompt);

  const timed = createTimedAbortSignal(params.signal, CHAT_TIMEOUT_MS);

  try {
    let response: Response | null = null;
    let forceTokenRefresh = false;

    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await user.getIdToken(forceTokenRefresh);
      try {
        response = await fetch('/api/chat', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            messages: compactMessages,
            language: params.language,
            ...(params.spokenLanguageHint ? { spokenLanguageHint: params.spokenLanguageHint } : {}),
            ...(params.attachment ? { attachment: params.attachment } : {}),
          }),
          signal: timed.signal,
        });
      } catch (err) {
        if (params.signal.aborted) {
          throw err;
        }
        if (timed.isTimedOut()) {
          throw new Error(
            errLang === 'Arabic'
              ? 'انتهت مهلة الاتصال بالخادم. يرجى المحاولة مرة أخرى.'
              : errLang === 'French'
                ? 'Le délai de connexion a expiré. Veuillez réessayer.'
                : 'Request timed out while waiting for Cayra.Ai. Please try again.',
          );
        }
        if (attempt === 0) {
          await waitBrief(350, timed.signal);
          continue;
        }
        throw new Error(
          errLang === 'Arabic'
            ? 'تعذر الاتصال بالشبكة. يرجى التحقق من الإنترنت والمحاولة مجدداً.'
            : errLang === 'French'
              ? 'Erreur réseau. Vérifiez votre connexion et réessayez.'
              : 'Network error. Please check your connection and try again.',
        );
      }

      if (response.status === 401 && attempt === 0) {
        forceTokenRefresh = true;
        continue;
      }

      if ((response.status === 502 || response.status === 503 || response.status === 504) && attempt === 0) {
        await waitBrief(350, timed.signal);
        continue;
      }

      break;
    }

    if (!response) {
      throw new Error(formatHttpFallbackError(500, errLang));
    }

    if (!response.ok) {
      const errorText = await readErrorFromResponse(response, errLang);
      throw new Error(errorText);
    }

    if (!response.body) {
      throw new Error('Streaming is not supported in this browser.');
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let fullText = '';

    const processEvents = (blocks: string[]) => {
      for (const event of blocks) {
        const lines = event.split(/\r?\n/);
        for (const line of lines) {
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (!payload || payload === '[DONE]') continue;

          try {
            const parsed = JSON.parse(payload) as { text?: string; error?: string };
            if (parsed.error) {
              throw new Error(parsed.error);
            }
            if (parsed.text) {
              fullText += parsed.text;
              params.onChunk(parsed.text);
            }
          } catch (err) {
            if (err instanceof SyntaxError) continue;
            throw err;
          }
        }
      }
    };

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const events = buffer.split(/\r?\n\r?\n/);
        buffer = events.pop() ?? '';
        processEvents(events);
      }

      buffer += decoder.decode();
      if (buffer.trim()) {
        processEvents(buffer.split(/\r?\n\r?\n/));
      }
    } catch (err) {
      if (params.signal.aborted) {
        throw err;
      }
      if (timed.isTimedOut()) {
        throw new Error(
          errLang === 'Arabic'
            ? 'استغرق الرد وقتاً طويلاً. يرجى المحاولة مرة أخرى.'
            : errLang === 'French'
              ? 'La réponse a expiré. Veuillez réessayer.'
              : 'Response timed out while streaming. Please try again.',
        );
      }
      if (err instanceof TypeError) {
        throw new Error(
          errLang === 'Arabic'
            ? 'انقطع الاتصال أثناء استلام الرد. يرجى إعادة المحاولة.'
            : errLang === 'French'
              ? 'Connexion interrompue pendant la réponse. Veuillez réessayer.'
              : 'Connection interrupted while streaming. Please try again.',
        );
      }
      throw err;
    }

    if (!fullText.trim()) {
      throw new Error(
        errLang === 'Arabic'
          ? 'لم يُرجع الخادم نصاً في الرد. يرجى المحاولة مرة أخرى.'
          : errLang === 'French'
            ? "Cayra.Ai n'a renvoyé aucun texte. Veuillez réessayer."
            : 'Cayra.Ai returned an empty response. Please try again.',
      );
    }

    return fullText;
  } finally {
    timed.cleanup();
  }
}

export function buildConversationTitle(prompt: string): string {
  const cleaned = prompt
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\[Attached (?:image|file):[^\]]*\]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return 'New conversation';
  if (cleaned.length <= 52) return cleaned;

  const slice = cleaned.slice(0, 52);
  const lastSpace = slice.lastIndexOf(' ');
  return (lastSpace > 20 ? slice.slice(0, lastSpace) : slice).trim();
}

export interface GeneratedImageResult {
  imageId: string;
  mimeType: string;
  imageDataUrl: string;
  imageUrl: string;
  prompt: string;
  seed: number;
  language: 'Arabic' | 'French' | 'English';
}

export async function generateFreeImage(params: {
  prompt: string;
  attachment?: ChatImageAttachment | null;
  signal: AbortSignal;
}): Promise<GeneratedImageResult> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in with Google to generate images.');
  }

  const errLang = detectPromptErrorLanguage(params.prompt);
  const timed = createTimedAbortSignal(params.signal, IMAGE_TIMEOUT_MS);

  try {
    let response: Response | null = null;
    let forceTokenRefresh = false;

    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await user.getIdToken(forceTokenRefresh);
      try {
        response = await fetch('/api/generate-image', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            prompt: params.prompt,
            ...(params.attachment ? { attachment: params.attachment } : {}),
          }),
          signal: timed.signal,
        });
      } catch (err) {
        if (params.signal.aborted) {
          throw err;
        }
        if (timed.isTimedOut()) {
          throw new Error(
            errLang === 'Arabic'
              ? 'استغرق توليد الصورة وقتاً أطول من المعتاد. يرجى المحاولة مرة أخرى.'
              : errLang === 'French'
                ? "La génération de l'image a expiré. Veuillez réessayer."
                : 'Image generation timed out. Please try again.',
          );
        }
        if (attempt === 0) {
          await waitBrief(350, timed.signal);
          continue;
        }
        throw new Error('Network error while generating image. Please check your connection.');
      }

      if (response.status === 401 && attempt === 0) {
        forceTokenRefresh = true;
        continue;
      }

      break;
    }

    if (!response) {
      throw new Error('Unable to generate image right now. Please try again.');
    }

    if (!response.ok) {
      const errorText = await readErrorFromResponse(response, errLang);
      throw new Error(errorText);
    }

    const result = (await response.json()) as GeneratedImageResult;
    const watermarkedDataUrl = await applyCayraWatermark(result.imageDataUrl, result.mimeType);
    return {
      ...result,
      imageDataUrl: watermarkedDataUrl,
    };
  } finally {
    timed.cleanup();
  }
}

export interface TranscribeAudioResult {
  text: string;
  detected: DetectedSpokenLanguage;
}

export async function transcribeAudioBase64(params: {
  audioBase64: string;
  mimeType: string;
  languageHint?: string;
}): Promise<TranscribeAudioResult> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in with Google to use voice input.');
  }

  const token = await user.getIdToken();
  const res = await fetch('/api/transcribe', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(params),
  });

  if (!res.ok) {
    const errText = await readErrorFromResponse(res, 'English');
    throw new Error(errText);
  }

  const data = (await res.json()) as {
    text?: string;
    detected?: DetectedSpokenLanguage;
  };
  const text = (data.text ?? '').trim();
  const detected =
    data.detected ??
    detectSpokenLanguageDetails(
      text,
      params.languageHint && params.languageHint !== 'auto' ? params.languageHint : undefined,
    );
  return { text, detected };
}

export async function synthesizeGeminiSpeech(params: {
  text: string;
  languageCode?: string;
}): Promise<{ audioBase64: string; mimeType: string; language: string }> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in with Google to use voice playback.');
  }

  const errLang = detectPromptErrorLanguage(params.text);
  const token = await user.getIdToken();
  const res = await fetch('/api/tts', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      text: params.text,
      ...(params.languageCode ? { languageCode: params.languageCode } : {}),
    }),
  });

  if (!res.ok) {
    const errText = await readErrorFromResponse(res, errLang);
    throw new Error(errText);
  }

  return (await res.json()) as { audioBase64: string; mimeType: string; language: string };
}
