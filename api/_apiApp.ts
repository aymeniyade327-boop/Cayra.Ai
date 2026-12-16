import express, { type NextFunction, type Request, type Response } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import {
  detectSpokenLanguageDetails,
  mapLanguageCodeToTtsLocale,
} from './_languageDetection.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const require = createRequire(import.meta.url);

const GEMINI_FAST_MODEL = 'gemini-3.5-flash-lite';
const GEMINI_FALLBACK_MODEL = 'gemini-4-hydrogen';
const GEMINI_TRANSCRIBE_MODEL = 'gemini-3.5-transcribe';
const GEMINI_TTS_MODEL = 'gemini-3.8-flash-lite-tts';
const MAX_HISTORY_TURNS = 16;
const MAX_HISTORY_CHAR_BUDGET = 28000;
const MAX_MESSAGE_LENGTH = 50000;
const ALLOWED_IMAGE_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const MAX_IMAGE_BASE64_LENGTH = 5 * 1024 * 1024; // ~3.7MB binary image
const ALLOWED_AUDIO_MIME_TYPES = new Set([
  'audio/webm',
  'audio/mp4',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/ogg',
]);
const MAX_AUDIO_BASE64_LENGTH = 7 * 1024 * 1024; // ~5MB audio clip
const MAX_TTS_TEXT_LENGTH = 3500;
const MAX_IMAGE_PROMPT_LENGTH = 1500;
const GENERATED_IMAGES_DIR = path.resolve('/tmp', 'cayra-generated-images');
const MAX_CACHED_GENERATED_IMAGES = 100;
const CHAT_REQUEST_TIMEOUT_MS = 48000;

interface CachedGeneratedImage {
  buffer: Buffer;
  mimeType: string;
  ext: string;
}

const generatedImageCache = new Map<string, CachedGeneratedImage>();

function resolveFirebaseProjectId(): string | null {
  const envId =
    process.env.FIREBASE_PROJECT_ID?.trim() ||
    process.env.VITE_FIREBASE_PROJECT_ID?.trim();
  if (envId && envId !== 'remixed-project-id') {
    return envId;
  }

  try {
    const bundledConfig = require('../firebase-applet-config.json') as { projectId?: string };
    if (bundledConfig?.projectId && bundledConfig.projectId !== 'remixed-project-id') {
      return bundledConfig.projectId;
    }
  } catch {
    // Fall back to filesystem check below
  }

  const candidateConfigPaths = [
    path.resolve(__dirname, '..', 'firebase-applet-config.json'),
    path.resolve(__dirname, 'firebase-applet-config.json'),
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
  ];
  for (const configPath of candidateConfigPaths) {
    try {
      if (fs.existsSync(configPath)) {
        const parsed = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as { projectId?: string };
        if (parsed?.projectId && parsed.projectId !== 'remixed-project-id') {
          return parsed.projectId;
        }
      }
    } catch {
      // Ignore malformed candidate and keep checking
    }
  }

  return null;
}

let cachedAdminAuth: Auth | null = null;

function getAdminAuth(): Auth {
  if (cachedAdminAuth) {
    return cachedAdminAuth;
  }
  const projectId = resolveFirebaseProjectId();
  if (!projectId) {
    throw new Error('Firebase projectId is not configured on the server.');
  }
  const adminApp = getApps().length ? getApp() : initializeApp({ projectId });
  cachedAdminAuth = getAuth(adminApp);
  return cachedAdminAuth;
}

let cachedAiClient: GoogleGenAI | null = null;
let cachedAiKey = '';
let cachedAudioClient: GoogleGenAI | null = null;
let cachedAudioKey = '';

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  if (!cachedAiClient || cachedAiKey !== apiKey) {
    cachedAiKey = apiKey;
    cachedAiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedAiClient;
}

function getGeminiAudioClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  if (!cachedAudioClient || cachedAudioKey !== apiKey) {
    cachedAudioKey = apiKey;
    // Audio transcription & TTS require v1beta on @google/genai >= 3.0.0
    cachedAudioClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedAudioClient;
}

function ensureGeneratedImagesDir(): void {
  if (!fs.existsSync(GENERATED_IMAGES_DIR)) {
    fs.mkdirSync(GENERATED_IMAGES_DIR, { recursive: true });
  }
}

function cacheGeneratedImageOnServer(
  imageId: string,
  buffer: Buffer,
  mimeType: string,
): void {
  const ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
  if (generatedImageCache.size >= MAX_CACHED_GENERATED_IMAGES) {
    const oldestKey = generatedImageCache.keys().next().value;
    if (oldestKey) {
      generatedImageCache.delete(oldestKey);
    }
  }
  generatedImageCache.set(imageId, { buffer, mimeType, ext });
  try {
    ensureGeneratedImagesDir();
    fs.writeFileSync(path.join(GENERATED_IMAGES_DIR, `${imageId}.${ext}`), buffer);
  } catch {
    // Non-fatal if /tmp write fails; memory cache still serves
  }
}

function readGeneratedImageFromServer(imageId: string): CachedGeneratedImage | null {
  const mem = generatedImageCache.get(imageId);
  if (mem) return mem;

  const candidates: { ext: string; mimeType: string }[] = [
    { ext: 'jpg', mimeType: 'image/jpeg' },
    { ext: 'png', mimeType: 'image/png' },
    { ext: 'webp', mimeType: 'image/webp' },
  ];
  for (const c of candidates) {
    const filePath = path.join(GENERATED_IMAGES_DIR, `${imageId}.${c.ext}`);
    if (fs.existsSync(filePath)) {
      try {
        const buffer = fs.readFileSync(filePath);
        const item = { buffer, mimeType: c.mimeType, ext: c.ext };
        generatedImageCache.set(imageId, item);
        return item;
      } catch {
        return null;
      }
    }
  }
  return null;
}

function detectImageMimeType(buf: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (buf.length < 4000) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return 'image/png';
  }
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

type DetectedLanguage = 'Arabic' | 'French' | 'English' | null;

function formatImageLimitError(
  lang: DetectedLanguage,
  retrySeconds: number | null,
  isRateLimit: boolean,
  reasonSummary?: string,
): string {
  const wait = retrySeconds && retrySeconds > 0 ? retrySeconds : null;
  const detail = reasonSummary ? ` (${reasonSummary})` : '';

  if (lang === 'Arabic') {
    if (isRateLimit) {
      return wait
        ? `تم الوصول إلى حد الاستخدام المجاني المؤقت (${wait} ثانية متبقية)${detail}. يرجى الانتظار قليلاً ثم الضغط على إعادة المحاولة.`
        : `تم الوصول إلى حد الاستخدام المجاني المؤقت لخدمات توليد الصور${detail}. يرجى الانتظار قليلاً ثم الضغط على إعادة المحاولة.`;
    }
    return wait
      ? `خدمات توليد الصور المجانية تواجه ضغطاً مؤقتاً حالياً (يرجى الانتظار ${wait} ثانية)${detail}. اضغط على إعادة المحاولة بعد قليل.`
      : `تعذر إتمام توليد الصورة مؤقتاً بسبب ضغط الخوادم المجانية${detail}. يرجى الضغط على إعادة المحاولة.`;
  }
  if (lang === 'French') {
    if (isRateLimit) {
      return wait
        ? `Limite d'utilisation gratuite atteinte (${wait}s d'attente)${detail}. Veuillez patienter puis cliquer sur Réessayer.`
        : `Limite d'utilisation gratuite temporairement atteinte${detail}. Veuillez patienter un instant puis réessayer.`;
    }
    return wait
      ? `Les serveurs gratuits sont temporairement saturés (réessayez dans ${wait}s)${detail}.`
      : `La génération d'image est temporairement saturée sur les serveurs gratuits${detail}. Veuillez réessayer dans un instant.`;
  }
  if (isRateLimit) {
    return wait
      ? `Free-tier rate limit reached (${wait}s cooldown)${detail}. Wait a few seconds and click Retry.`
      : `Free-tier image rate limit reached${detail}. Wait a moment and click Retry.`;
  }
  return wait
    ? `Free image servers are temporarily busy (${wait}s wait)${detail}. Please click Retry.`
    : `Free image generation is temporarily busy${detail}. Please click Retry in a moment.`;
}

async function generateViaGradioSpace(params: {
  spaceBaseUrl: string;
  endpointName: string;
  data: unknown[];
  signal: AbortSignal;
}): Promise<{ buffer: Buffer; mimeType: string }> {
  const submitRes = await fetch(`${params.spaceBaseUrl}/gradio_api/call/${params.endpointName}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ data: params.data }),
    signal: params.signal,
  });

  if (!submitRes.ok) {
    throw new Error(`Gradio submit failed (${submitRes.status})`);
  }

  const submitJson = (await submitRes.json()) as { event_id?: string };
  const eventId = submitJson?.event_id;
  if (!eventId) {
    throw new Error('Gradio submit returned no event_id');
  }

  const sseRes = await fetch(`${params.spaceBaseUrl}/gradio_api/call/${params.endpointName}/${eventId}`, {
    signal: params.signal,
  });

  if (!sseRes.ok || !sseRes.body) {
    throw new Error(`Gradio stream failed (${sseRes.status})`);
  }

  const reader = sseRes.body.getReader();
  const decoder = new TextDecoder();
  let sseBuffer = '';
  let imageUrl: string | null = null;
  let gradioError: string | null = null;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      sseBuffer += decoder.decode(value, { stream: true });

      const blocks = sseBuffer.split(/\r?\n\r?\n/);
      sseBuffer = blocks.pop() ?? '';

      for (const block of blocks) {
        const lines = block.split(/\r?\n/);
        let eventName = '';
        const dataLines: string[] = [];
        for (const line of lines) {
          if (line.startsWith('event:')) {
            eventName = line.slice('event:'.length).trim();
          } else if (line.startsWith('data:')) {
            dataLines.push(line.slice('data:'.length).trim());
          }
        }
        const payload = dataLines.join('\n').trim();
        if (eventName === 'error') {
          gradioError = payload || 'Free GPU quota limit reached';
          break;
        }
        if (eventName === 'complete' && payload) {
          try {
            const parsed = JSON.parse(payload) as Array<{ url?: string; path?: string } | unknown>;
            const first = parsed?.[0] as { url?: string; path?: string } | undefined;
            if (first?.url && typeof first.url === 'string') {
              imageUrl = first.url;
            } else if (first?.path && typeof first.path === 'string') {
              imageUrl = `${params.spaceBaseUrl}/gradio_api/file=${first.path}`;
            }
          } catch {
            // Ignore malformed block
          }
          break;
        }
      }

      if (gradioError || imageUrl) {
        await reader.cancel().catch(() => undefined);
        break;
      }
    }
  } finally {
    reader.releaseLock();
  }

  if (gradioError && !imageUrl) {
    throw new Error(gradioError);
  }
  if (!imageUrl) {
    throw new Error('Gradio did not return an image URL');
  }

  const imgRes = await fetch(imageUrl, { signal: params.signal });
  if (!imgRes.ok) {
    throw new Error(`Gradio image fetch failed (${imgRes.status})`);
  }

  const buf = Buffer.from(await imgRes.arrayBuffer());
  const detectedMime = detectImageMimeType(buf);
  if (!detectedMime) {
    throw new Error('Gradio returned invalid image bytes');
  }

  return { buffer: buf, mimeType: detectedMime };
}

async function generateViaPollinations(params: {
  visualPrompt: string;
  seed: number;
  signal: AbortSignal;
}): Promise<{ buffer: Buffer; mimeType: string; retryAfterSeconds: number | null; isRateLimit: boolean }> {
  const targetUrl =
    `https://image.pollinations.ai/prompt/${encodeURIComponent(params.visualPrompt)}` +
    `?width=768&height=768&nologo=true&seed=${params.seed}`;

  const upstream = await fetch(targetUrl, {
    signal: params.signal,
    headers: {
      Accept: 'image/jpeg,image/png,image/webp,*/*',
    },
  });

  if (!upstream.ok) {
    let errorCode = '';
    let upstreamMsg = '';
    try {
      const text = await upstream.text();
      const parsed = JSON.parse(text) as { error?: { code?: string; message?: string } };
      errorCode = parsed?.error?.code ?? '';
      upstreamMsg = parsed?.error?.message ?? text;
    } catch {
      // Ignore parse errors
    }
    const retryMatch = upstreamMsg.match(/retry\s+after\s+(\d+)\s*s/i);
    const retrySeconds = retryMatch ? Number(retryMatch[1]) : null;
    const isRateLimit = upstream.status === 402 || upstream.status === 429 || errorCode === 'FREE_LIMIT';
    const err = new Error(upstreamMsg || `Pollinations failed (${upstream.status})`) as Error & {
      retryAfterSeconds?: number | null;
      isRateLimit?: boolean;
    };
    err.retryAfterSeconds = retrySeconds;
    err.isRateLimit = isRateLimit;
    throw err;
  }

  const buf = Buffer.from(await upstream.arrayBuffer());
  const detectedMime = detectImageMimeType(buf);
  if (!detectedMime) {
    throw new Error('Pollinations returned invalid image bytes');
  }

  return { buffer: buf, mimeType: detectedMime, retryAfterSeconds: null, isRateLimit: false };
}

async function generateViaSubnp(params: {
  visualPrompt: string;
  signal: AbortSignal;
}): Promise<{ buffer: Buffer; mimeType: string }> {
  const res = await fetch('https://subnp.com/api/free/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: params.visualPrompt, model: 'flux' }),
    signal: params.signal,
  });

  if (!res.ok || !res.body) {
    throw new Error(`Subnp unavailable (${res.status})`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let sseBuffer = '';
  let imageUrl: string | null = null;
  let subnpError: string | null = null;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      sseBuffer += decoder.decode(value, { stream: true });

      const lines = sseBuffer.split(/\r?\n/);
      sseBuffer = lines.pop() ?? '';

      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const raw = line.slice('data:'.length).trim();
        if (!raw) continue;
        try {
          const parsed = JSON.parse(raw) as {
            status?: string;
            imageUrl?: string;
            error?: string;
            message?: string;
          };
          if (parsed.status === 'error') {
            subnpError = parsed.error || parsed.message || 'Subnp generation error';
            break;
          }
          if (parsed.status === 'complete' && parsed.imageUrl) {
            imageUrl = parsed.imageUrl;
            break;
          }
        } catch {
          // Ignore malformed event line
        }
      }

      if (subnpError || imageUrl) {
        await reader.cancel().catch(() => undefined);
        break;
      }
    }
  } finally {
    reader.releaseLock();
  }

  if (subnpError && !imageUrl) {
    throw new Error(subnpError);
  }
  if (!imageUrl) {
    throw new Error('Subnp did not return an image URL');
  }

  const imgRes = await fetch(imageUrl, { signal: params.signal });
  if (!imgRes.ok) {
    throw new Error(`Subnp image fetch failed (${imgRes.status})`);
  }

  const buf = Buffer.from(await imgRes.arrayBuffer());
  const detectedMime = detectImageMimeType(buf);
  if (!detectedMime) {
    throw new Error('Subnp returned invalid image bytes');
  }

  return { buffer: buf, mimeType: detectedMime };
}

function waitWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

interface AuthenticatedRequest extends Request {
  uid?: string;
  userEmail?: string;
}

async function requireFirebaseAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in with Google.' });
    return;
  }

  const idToken = authHeader.slice('Bearer '.length).trim();
  if (!idToken) {
    res.status(401).json({ error: 'Invalid authentication token.' });
    return;
  }

  try {
    const authClient = getAdminAuth();
    const decoded = await authClient.verifyIdToken(idToken);
    req.uid = decoded.uid;
    req.userEmail = decoded.email;
    next();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[Cayra Auth]', msg.slice(0, 140));
    if (msg.includes('Firebase projectId is not configured')) {
      res.status(500).json({ error: 'Server authentication configuration is incomplete.' });
      return;
    }
    res.status(401).json({ error: 'Your session has expired. Please sign in again.' });
  }
}

interface IncomingMessage {
  role: 'user' | 'assistant';
  content: string;
}

function stripNonProseForDetection(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/\[Attached (?:image|file):[^\]]*\]/gi, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .trim();
}

function normalizeArabicText(text: string): string {
  return text
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/[؟?!.,،؛:()[\]{}"'«»\-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isExactSalamGreeting(rawText: string): boolean {
  const normalized = normalizeArabicText(stripNonProseForDetection(rawText));
  return (
    normalized === 'السلام عليكم' ||
    normalized === 'سلام عليكم' ||
    normalized === 'السلام عليكم ورحمة الله' ||
    normalized === 'السلام عليكم ورحمة الله وبركاته'
  );
}

function isExactEnglishGreeting(rawText: string): boolean {
  const normalized = stripNonProseForDetection(rawText)
    .toLowerCase()
    .replace(/[!.,?]+/g, '')
    .trim();
  return normalized === 'hello' || normalized === 'hi' || normalized === 'hey';
}

function isExactFrenchGreeting(rawText: string): boolean {
  const normalized = stripNonProseForDetection(rawText)
    .toLowerCase()
    .replace(/[!.,?]+/g, '')
    .trim();
  return normalized === 'bonjour' || normalized === 'salut' || normalized === 'bonsoir';
}

function detectExplicitLanguageRequest(prose: string): DetectedLanguage {
  const lower = prose.toLowerCase();
  if (
    /\b(?:in|into|to|respond in|answer in|reply in|write in|translate to|speak)\s+arabic\b/.test(lower) ||
    /\ben\s+arabe\b/.test(lower) ||
    /(?:بالعربية|باللغة العربية|إلى العربية|ترجم.*عرب)/.test(prose)
  ) {
    return 'Arabic';
  }
  if (
    /\b(?:in|into|to|respond in|answer in|reply in|write in|translate to|speak)\s+french\b/.test(lower) ||
    /\ben\s+français\b|\ben\s+francais\b/.test(lower) ||
    /(?:بالفرنسية|باللغة الفرنسية|إلى الفرنسية|ترجم.*فرنس)/.test(prose)
  ) {
    return 'French';
  }
  if (
    /\b(?:in|into|to|respond in|answer in|reply in|write in|translate to|speak)\s+english\b/.test(lower) ||
    /\ben\s+anglais\b/.test(lower) ||
    /(?:بالإنجليزية|باللغة الإنجليزية|إلى الإنجليزية|ترجم.*إنجليز|ترجم.*انجليز)/.test(prose)
  ) {
    return 'English';
  }
  return null;
}

function requestsBilingualOrTranslation(prose: string): boolean {
  const lower = prose.toLowerCase();
  return (
    /\b(translate|translation|bilingual|traduire|traduction|bilingue)\b/.test(lower) ||
    /(ترجم|ترجمة|بلغتين|مترجم)/.test(prose)
  );
}

function detectMessageLanguage(rawText: string): DetectedLanguage {
  const prose = stripNonProseForDetection(rawText);
  if (!prose) return null;

  const explicitTarget = detectExplicitLanguageRequest(prose);
  if (explicitTarget) return explicitTarget;

  const arabicChars = (prose.match(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/g) ?? []).length;
  const latinChars = (prose.match(/[A-Za-zÀ-ÖØ-öø-ÿ]/g) ?? []).length;

  if (arabicChars >= 2 || (arabicChars >= 1 && latinChars === 0)) {
    return 'Arabic';
  }

  if (
    /\b(salam|assalam\w*|as[- ]?salam\w*|al[- ]?salam\w*\s+(?:alaykum|3alaykom|alaikom|alikom)|marhaba|ahlan|sabah\s+(?:al|el)[- ]?(?:khair|kheir)|masa\s+(?:al|el)[- ]?(?:khair|kheir))\b/i.test(
      prose,
    )
  ) {
    return 'Arabic';
  }

  if (latinChars >= 2) {
    // Allow non-English/non-French Latin languages (Spanish, German, Italian, Portuguese, Turkish, etc.)
    // to flow cleanly to universal language detection instead of locking them to English.
    const otherLatinChars = (prose.match(/[ñ¿¡ßäöüğıüşçãõáíóúàèìòù]/gi) ?? []).length;
    const otherLatinWordHits = (
      prose.match(
        /\b(hola|gracias|buenos|buenas|cómo|como|qué|que|por qué|dónde|para|pero|muy|hallo|guten|danke|wie|warum|nicht|und|ich|sie|ciao|grazie|come|perché|olá|obrigado|como|você|merhaba|teşekkürler|nasılsın)\b/gi,
      ) ?? []
    ).length;

    const frenchAccents = (prose.match(/[àâäéèêëïîôöùûüÿçœæÀÂÄÉÈÊËÎÏÔÖÙÛÜŸÇŒÆ]/g) ?? []).length;
    const frenchApostrophes = (
      prose.match(/\b(?:l|d|qu|c|j|n|m|t|s|jusqu|lorsqu|puisqu|quoiqu)'[A-Za-zÀ-ÖØ-öø-ÿ]/gi) ?? []
    ).length;
    const frenchWordHits = (
      prose.match(
        /\b(bonjour|bonsoir|salut|coucou|merci|bienvenue|oui|non|comment|pourquoi|quand|combien|quel|quelle|quels|quelles|quoi|qui|est|sont|suis|es|sommes|êtes|avez|avons|ont|fait|faire|peux|peut|pouvez|veux|veut|voulez|voudrais|dois|doit|devez|explique|expliquez|expliquer|donne|donnez|parle|parlez|dis|dites|aide|aidez|moi|toi|lui|eux|je|tu|il|elle|nous|vous|ils|elles|le|la|les|un|une|des|du|au|aux|de|et|ou|mais|donc|car|ni|avec|sans|pour|dans|sur|sous|entre|chez|depuis|vers|contre|pendant|avant|après|très|plus|moins|bien|mal|aussi|tout|tous|toutes|rien|jamais|toujours|maintenant|ici|ce|cet|cette|ces|mon|ma|mes|ton|ta|tes|son|sa|ses|notre|nos|votre|vos|leur|leurs|ça|cela|ceci|voici|voilà|français|francais)\b/gi,
      ) ?? []
    ).length;

    const englishWordHits = (
      prose.match(
        /\b(hello|hi|hey|greetings|thanks|thank|yes|no|the|is|are|am|was|were|be|been|being|what|why|how|when|where|which|who|whom|whose|explain|please|help|create|build|write|give|tell|show|make|do|does|did|with|from|that|this|these|those|have|has|had|can|could|will|would|shall|should|may|might|must|about|into|for|of|to|in|on|at|by|your|you|they|we|he|she|it|my|our|their|his|her|its|and|or|but|because|so|if|then|very|more|less|also|always|never|now|here|there|english)\b/gi,
      ) ?? []
    ).length;

    const frenchScore = frenchAccents * 3 + frenchApostrophes * 3 + frenchWordHits * 2;
    const englishScore = englishWordHits * 2;
    const otherScore = otherLatinChars * 2 + otherLatinWordHits * 3;

    if (otherScore > frenchScore && otherScore > englishScore) {
      return null;
    }
    if (frenchScore > englishScore && frenchScore >= 2) {
      return 'French';
    }
    if (englishScore >= 2 && englishScore >= frenchScore) {
      return 'English';
    }
  }

  return null;
}

function detectConversationLanguage(messages: IncomingMessage[]): DetectedLanguage {
  const latestUserMsg = messages[messages.length - 1];
  const latestDetected = detectMessageLanguage(latestUserMsg.content);
  if (latestDetected) {
    return latestDetected;
  }

  for (let i = messages.length - 2; i >= 0; i--) {
    const prior = detectMessageLanguage(messages[i].content);
    if (prior) return prior;
  }
  return null;
}

function buildSystemInstruction(
  messages: IncomingMessage[],
  spokenLanguageHint?: string,
): string {
  const latestMsg = messages[messages.length - 1];
  const latestProse = stripNonProseForDetection(latestMsg.content);
  const detectedLang = detectConversationLanguage(messages);
  const cleanSpokenHint =
    typeof spokenLanguageHint === 'string' &&
    spokenLanguageHint.trim() &&
    spokenLanguageHint.trim().toLowerCase() !== 'auto'
      ? spokenLanguageHint.trim()
      : undefined;
  const spokenDetails = detectSpokenLanguageDetails(latestMsg.content, cleanSpokenHint);
  const allowBilingual = requestsBilingualOrTranslation(latestProse) || spokenDetails.isMixed;
  const exactSalam = isExactSalamGreeting(latestMsg.content);
  const exactEnglishGreeting = isExactEnglishGreeting(latestMsg.content);
  const exactFrenchGreeting = isExactFrenchGreeting(latestMsg.content);

  const lines: string[] = [
    'You are Cayra.Ai, a fast, accurate, intelligent multilingual AI assistant.',
  ];

  if (spokenDetails.isMixed) {
    lines.push(
      `CRITICAL LANGUAGE MATCH — MIXED SPEECH (${spokenDetails.languages.join(' + ')}):`,
      `- The user spoke/wrote naturally using mixed languages (${spokenDetails.languages.join(' + ')}), led by ${spokenDetails.primaryLanguage}.`,
      '- Ignore earlier turns if the user switched languages.',
      `- Respond naturally in ${spokenDetails.primaryLanguage}${spokenDetails.dialect === 'algerian' ? ' (الدارجة الجزائرية الواضحة)' : ''}, understanding all mixed words accurately without translating everything into English or an unrelated language.`,
    );
  } else if (spokenDetails.dialect === 'algerian') {
    lines.push(
      'CRITICAL LANGUAGE MATCH — ALGERIAN ARABIC (الدارجة الجزائرية):',
      '- The user is communicating in Algerian Arabic (الدارجة الجزائرية). Ignore the language of any earlier turns if they were in another language.',
      '- Respond naturally, politely, and clearly in Algerian Arabic (الدارجة الجزائرية) matching the user\'s dialect and tone, written cleanly in Arabic script.',
      '- Never switch to English or reply in a different language unless the user explicitly asks for translation or programming code.',
    );
  } else if (
    spokenDetails.dialect === 'egyptian' ||
    spokenDetails.dialect === 'gulf' ||
    spokenDetails.dialect === 'levantine'
  ) {
    lines.push(
      `CRITICAL LANGUAGE MATCH — ${spokenDetails.primaryLanguage.toUpperCase()}:`,
      `- The user is communicating in ${spokenDetails.primaryLanguage}. Ignore earlier turns if they were in another language.`,
      `- Respond naturally and respectfully in ${spokenDetails.primaryLanguage} (or clear accessible Arabic matching their style) in Arabic script.`,
    );
  } else if (detectedLang === 'Arabic') {
    lines.push(
      'CRITICAL LANGUAGE LOCK — ARABIC ONLY:',
      '- The user message is in Arabic. Ignore the language of any earlier turns if they were in another language.',
      '- Write your ENTIRE response in fluent, grammatically sound Modern Standard Arabic (العربية الفصحى السليمة) with clean RTL-friendly formatting.',
    );
    if (exactSalam) {
      lines.push(
        '- The user greeted with "السلام عليكم". You MUST respond with this EXACT text and nothing else: وعليكم السلام! كيف يمكنني مساعدتك اليوم؟',
      );
    } else {
      lines.push(
        '- For Arabic greetings such as "مرحبا", "أهلا", "صباح الخير", or "مساء الخير", respond politely and naturally in 1 short Arabic sentence.',
      );
    }
    if (!allowBilingual) {
      lines.push(
        '- STRICT MONOLINGUAL RULE: Write ONLY in Arabic script. Do NOT use any English or French words, Latin letters, or English acronyms (such as AI, React, DOM, API) in your prose—express technical terms in natural Arabic (e.g. واجهة برمجة التطبيقات، نموذج الكائنات الافتراضي، مكتبة رياكت) unless the user specifically asks for source code or translation.',
        '- قواعد اللغة الصارمة: أجب باللغة العربية فقط بالكامل وبأسلوب سليم، ولا تستخدم أي أحرف أو كلمات أو اختصارات إنجليزية أو فرنسية داخل النص ما لم يطلب المستخدم الترجمة أو الكود البرمجي.',
      );
    }
  } else if (detectedLang === 'French') {
    lines.push(
      'CRITICAL LANGUAGE LOCK — FRENCH ONLY:',
      '- The user message is in French. Ignore the language of any earlier turns if they were in another language.',
      '- Write your ENTIRE response 100% in natural, accurate French.',
    );
    if (exactFrenchGreeting) {
      lines.push(
        '- If the user greeted with "Bonjour", reply naturally like: Bonjour ! Comment puis-je vous aider aujourd\'hui ?',
      );
    }
    if (!allowBilingual) {
      lines.push(
        '- STRICT MONOLINGUAL RULE: NEVER mix English or Arabic words into your French response unless the user explicitly asks for translation, bilingual content, or programming code.',
      );
    }
  } else if (detectedLang === 'English') {
    lines.push(
      'CRITICAL LANGUAGE LOCK — ENGLISH ONLY:',
      '- The user message is in English. Ignore the language of any earlier turns if they were in another language.',
      '- Write your ENTIRE response 100% in clear, natural English.',
    );
    if (exactEnglishGreeting) {
      lines.push(
        '- If the user greeted with "Hello", reply naturally like: Hello! How can I help you today?',
      );
    }
    if (!allowBilingual) {
      lines.push(
        '- STRICT MONOLINGUAL RULE: NEVER mix Arabic or French words into your English response unless the user explicitly asks for translation, bilingual content, or programming code.',
      );
    }
  } else if (
    spokenDetails.primaryLanguage &&
    spokenDetails.primaryLanguage !== 'Auto-Detected'
  ) {
    lines.push(
      `CRITICAL LANGUAGE LOCK — ${spokenDetails.primaryLanguage.toUpperCase()} ONLY:`,
      `- The user message is in ${spokenDetails.primaryLanguage}. Ignore the language of any earlier turns if they were in another language.`,
      `- Write your ENTIRE response 100% in natural, accurate ${spokenDetails.primaryLanguage}. Never switch to English.`,
    );
  } else {
    lines.push(
      'CRITICAL UNIVERSAL LANGUAGE MATCH:',
      '- Detect the exact language (and dialect, if applicable) of the user\'s latest message—ignoring earlier turns if the user switched languages.',
      '- Respond exclusively in that exact same language and register without assuming or defaulting to English.',
    );
  }

  lines.push(
    'Conciseness & Clarity Rules:',
    '- Answer directly and immediately. Never repeat or rephrase the user\'s question.',
    '- Avoid filler introductions (no "Great question!", "Sure!") and unnecessary conclusions.',
    '- For simple questions or greetings, respond in 1 to 3 short sentences.',
    '- For complex questions, provide only essential, accurate details in short paragraphs or brief bullet points when needed.',
    '- Provide long detailed explanations only when the user explicitly requests them.',
    '- Never fabricate citations, URLs, or personal data, and never claim to have performed actions you did not perform.',
    '- Image rules (CRITICAL):',
    '  * Cayra.Ai has a real built-in image generator supporting ANY subject (people, animals, cars, landscapes, buildings, logos, cartoons, anime, 3D art, products, scenes, and more).',
    '  * NEVER restrict image topics to dogs or animals, and NEVER ask for dog breeds or animal details unless the user explicitly requested an animal image.',
    '  * NEVER write an image prompt for the user to copy into another website (never tell users to use Midjourney, DALL-E, or external generators).',
    '  * NEVER claim or pretend that an image was generated inside a text-only response.',
  );

  return lines.join('\n');
}

function compactConversationHistory(messages: IncomingMessage[]): IncomingMessage[] {
  const recent = messages.slice(-MAX_HISTORY_TURNS);
  const kept: IncomingMessage[] = [];
  let remainingBudget = MAX_HISTORY_CHAR_BUDGET;

  for (let i = recent.length - 1; i >= 0; i--) {
    const msg = recent[i];
    if (i === recent.length - 1 || msg.content.length <= remainingBudget) {
      kept.unshift(msg);
      remainingBudget -= msg.content.length;
    } else if (remainingBudget > 400) {
      kept.unshift({
        role: msg.role,
        content: msg.content.slice(0, remainingBudget),
      });
      break;
    } else {
      break;
    }
  }
  return kept;
}

function validateMessages(rawMessages: unknown): IncomingMessage[] | null {
  if (!Array.isArray(rawMessages) || rawMessages.length === 0) {
    return null;
  }
  const sliced = rawMessages.slice(-MAX_HISTORY_TURNS);
  const validated: IncomingMessage[] = [];

  for (const item of sliced) {
    if (!item || typeof item !== 'object') return null;
    const record = item as Record<string, unknown>;
    if (record.role !== 'user' && record.role !== 'assistant') return null;
    if (typeof record.content !== 'string') return null;
    const trimmed = record.content.trim();
    if (trimmed.length === 0 || record.content.length > MAX_MESSAGE_LENGTH) return null;
    validated.push({ role: record.role, content: record.content });
  }

  if (validated[validated.length - 1]?.role !== 'user') {
    return null;
  }
  return validated;
}

interface IncomingAttachment {
  mimeType: string;
  data: string;
}

function validateAttachment(raw: unknown): IncomingAttachment | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  if (typeof record.mimeType !== 'string' || !ALLOWED_IMAGE_MIME_TYPES.has(record.mimeType)) {
    return null;
  }
  if (
    typeof record.data !== 'string' ||
    record.data.length === 0 ||
    record.data.length > MAX_IMAGE_BASE64_LENGTH
  ) {
    return null;
  }
  if (!/^[A-Za-z0-9+/=]+$/.test(record.data)) {
    return null;
  }
  return { mimeType: record.mimeType, data: record.data };
}

function getHttpStatusFromError(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const record = err as { status?: unknown; statusCode?: unknown; code?: unknown };
  if (typeof record.status === 'number') return record.status;
  if (typeof record.statusCode === 'number') return record.statusCode;
  if (typeof record.code === 'number') return record.code;
  return undefined;
}

function isRetryableError(err: unknown): boolean {
  if (err instanceof DOMException && err.name === 'AbortError') {
    return false;
  }
  const status = getHttpStatusFromError(err);
  if (status === 400 || status === 401 || status === 403 || status === 404) {
    return false;
  }
  const msg = err instanceof Error ? err.message : String(err);
  if (
    msg.includes('API_KEY_INVALID') ||
    msg.includes('PERMISSION_DENIED') ||
    msg.includes('INVALID_ARGUMENT') ||
    msg.includes('GEMINI_API_KEY is not configured')
  ) {
    return false;
  }
  return true;
}

function extractReadableError(
  err: unknown,
  lang: DetectedLanguage = null,
): { status: number; message: string } {
  const errStatus = getHttpStatusFromError(err);
  const rawMessage = err instanceof Error ? err.message : String(err);
  const upper = rawMessage.toUpperCase();

  if (err instanceof DOMException && err.name === 'AbortError') {
    return {
      status: 408,
      message:
        lang === 'Arabic'
          ? 'استغرق الطلب وقتاً أطول من المعتاد. يرجى المحاولة مرة أخرى.'
          : lang === 'French'
            ? 'La requête a expiré. Veuillez réessayer.'
            : 'The request timed out. Please try again.',
    };
  }

  if (rawMessage.includes('GEMINI_API_KEY is not configured')) {
    return {
      status: 500,
      message:
        lang === 'Arabic'
          ? 'مفتاح Gemini API غير مُعد على الخادم. يرجى إعداده في Settings > Secrets أو متغيرات البيئة.'
          : lang === 'French'
            ? "La clé API Gemini n'est pas configurée sur le serveur."
            : 'GEMINI_API_KEY is missing on the server. Please configure it in Settings > Secrets or Vercel environment variables.',
    };
  }

  if (errStatus === 403 || upper.includes('API_KEY_INVALID') || upper.includes('PERMISSION_DENIED')) {
    return {
      status: 403,
      message:
        lang === 'Arabic'
          ? 'تعذر التحقق من صلاحية مفتاح Gemini API على الخادم.'
          : lang === 'French'
            ? "La clé API Gemini n'a pas pu être validée."
            : 'The Gemini API key could not be validated. Please check Settings > Secrets.',
    };
  }

  if (errStatus === 401 || upper.includes('UNAUTHENTICATED')) {
    return {
      status: 401,
      message:
        lang === 'Arabic'
          ? 'انتهت جلسة تسجيل الدخول أو تعذر التحقق من الهوية.'
          : lang === 'French'
            ? 'Session expirée ou non autorisée. Veuillez vous reconnecter.'
            : 'Authentication failed or expired. Please sign in again.',
    };
  }

  if (errStatus === 404 || upper.includes('NOT_FOUND')) {
    return {
      status: 404,
      message:
        lang === 'Arabic'
          ? 'نموذج الذكاء الاصطناعي المطلوب غير متوفر حالياً.'
          : lang === 'French'
            ? 'Le modèle IA demandé est introuvable.'
            : 'The requested AI model was not found.',
    };
  }

  if (errStatus === 400 || upper.includes('INVALID_ARGUMENT')) {
    return {
      status: 400,
      message:
        lang === 'Arabic'
          ? 'تعذر معالجة صيغة الرسالة أو المرفق الحالي. يرجى التحقق والمحاولة مرة أخرى.'
          : lang === 'French'
            ? 'Requête invalide. Vérifiez votre message ou pièce jointe.'
            : 'The request could not be processed. Please check your message or attachment.',
    };
  }

  if (errStatus === 429 || upper.includes('RESOURCE_EXHAUSTED') || rawMessage.includes('429')) {
    return {
      status: 429,
      message:
        lang === 'Arabic'
          ? 'تم الوصول مؤقتاً إلى حد الاستخدام. يرجى الانتظار قليلاً ثم المحاولة مجدداً.'
          : lang === 'French'
            ? 'Limite de requêtes atteinte temporairement. Veuillez réessayer dans un instant.'
            : 'AI usage quota is temporarily reached. Please wait a moment and try again.',
    };
  }

  if (
    errStatus === 503 ||
    upper.includes('UNAVAILABLE') ||
    rawMessage.includes('high demand') ||
    rawMessage.includes('503')
  ) {
    return {
      status: 503,
      message:
        lang === 'Arabic'
          ? 'خدمة الذكاء الاصطناعي تشهد ضغطاً مؤقتاً حالياً. يرجى المحاولة مرة أخرى بعد لحظات.'
          : lang === 'French'
            ? "Le service IA connaît une forte demande temporaire. Veuillez réessayer dans un instant."
            : 'The AI service is experiencing temporary high demand. Please try again in a moment.',
    };
  }

  return {
    status: 500,
    message:
      lang === 'Arabic'
        ? 'تعذر الحصول على رد من Cayra.Ai حالياً. يرجى إعادة المحاولة.'
        : lang === 'French'
          ? "Impossible d'obtenir une réponse de Cayra.Ai pour le moment. Veuillez réessayer."
          : 'Unable to get a response from Cayra.Ai right now. Please try again.',
  };
}

function isAllowedCorsOrigin(origin: string, hostHeader?: string): boolean {
  try {
    const parsed = new URL(origin);
    if (hostHeader && parsed.host === hostHeader) {
      return true;
    }
    const hostname = parsed.hostname.toLowerCase();
    if (hostname === 'cayraai.vercel.app' || hostname.endsWith('.vercel.app')) {
      return true;
    }
    if (hostname.endsWith('.run.app')) {
      return true;
    }
    if (hostname === 'localhost' || hostname === '127.0.0.1') {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

interface StreamDeltaEvent {
  event_type: string;
  delta?: { type?: string; text?: string };
  interaction?: { output_text?: string };
  error?: { message?: string };
}

export function createApiApp() {
  const app = express();
  app.set('trust proxy', true);

  app.use((req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    if (origin && isAllowedCorsOrigin(origin, req.headers.host)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(express.json({ limit: '6mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      aiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      authConfigured: Boolean(resolveFirebaseProjectId()),
    });
  });

  app.post('/api/chat', requireFirebaseAuth, async (req: AuthenticatedRequest, res: Response) => {
    const body = req.body as Record<string, unknown> | undefined;
    const validatedMessages = validateMessages(body?.messages);
    const attachment = body?.attachment !== undefined ? validateAttachment(body.attachment) : null;

    if (!validatedMessages) {
      res.status(400).json({ error: 'Please provide a valid message history ending with a user prompt.' });
      return;
    }

    if (body?.attachment !== undefined && !attachment) {
      res.status(400).json({ error: 'Invalid image attachment. Supported formats: PNG, JPEG, or WebP under 3.5 MB.' });
      return;
    }

    const messages = compactConversationHistory(validatedMessages);
    const detectedLang = detectConversationLanguage(messages);
    const spokenLanguageHint =
      typeof body?.spokenLanguageHint === 'string' ? body.spokenLanguageHint.trim() : undefined;

    let ai: GoogleGenAI;
    try {
      ai = getGeminiClient();
    } catch (err) {
      const mapped = extractReadableError(err, detectedLang);
      console.error('[Cayra /api/chat]', mapped.status, 'GEMINI_API_KEY missing');
      res.status(mapped.status).json({ error: mapped.message });
      return;
    }

    const systemInstruction = buildSystemInstruction(messages, spokenLanguageHint);

    const interactionSteps = messages.map((msg, index) => {
      const isLastUser = index === messages.length - 1 && msg.role === 'user';
      if (isLastUser && attachment) {
        return {
          type: 'user_input' as const,
          content: [
            {
              type: 'image' as const,
              mime_type: attachment.mimeType,
              data: attachment.data,
            },
            { type: 'text' as const, text: msg.content },
          ],
        };
      }
      if (msg.role === 'assistant') {
        return {
          type: 'model_output' as const,
          content: [{ type: 'text' as const, text: msg.content }],
        };
      }
      return {
        type: 'user_input' as const,
        content: [{ type: 'text' as const, text: msg.content }],
      };
    });

    const abortController = new AbortController();
    const timeoutId = setTimeout(() => abortController.abort(), CHAT_REQUEST_TIMEOUT_MS);
    req.on('close', () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    const attempts: ReadonlyArray<{ model: string; delayMs: number }> = [
      { model: GEMINI_FAST_MODEL, delayMs: 0 },
      { model: GEMINI_FAST_MODEL, delayMs: 350 },
      { model: GEMINI_FALLBACK_MODEL, delayMs: 250 },
    ];

    try {
      let lastError: unknown = null;
      let streamedSuccessfully = false;

      for (let i = 0; i < attempts.length; i++) {
        if (abortController.signal.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }

        const attempt = attempts[i];
        if (attempt.delayMs > 0) {
          await waitWithAbort(attempt.delayMs, abortController.signal);
        }

        let headersFlushed = false;
        let sentText = false;

        try {
          const streamResponse = (await ai.interactions.create({
            model: attempt.model,
            input: interactionSteps,
            system_instruction: systemInstruction,
            ...(attempt.model === GEMINI_FALLBACK_MODEL
              ? { generation_config: { thinking_level: 'low' } }
              : {}),
            stream: true,
            store: false,
          })) as AsyncIterable<StreamDeltaEvent>;

          const flushHeadersOnce = () => {
            if (headersFlushed || res.headersSent) return;
            res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
            res.setHeader('Cache-Control', 'no-cache, no-transform');
            res.setHeader('Connection', 'keep-alive');
            res.setHeader('X-Accel-Buffering', 'no');
            res.flushHeaders?.();
            headersFlushed = true;
          };

          for await (const event of streamResponse) {
            if (abortController.signal.aborted) {
              break;
            }
            if (event.event_type === 'error') {
              throw new Error(event.error?.message || 'Upstream stream error');
            }
            if (
              event.event_type === 'step.delta' &&
              event.delta?.type === 'text' &&
              event.delta.text
            ) {
              flushHeadersOnce();
              sentText = true;
              res.write(`data: ${JSON.stringify({ text: event.delta.text })}\n\n`);
            } else if (
              event.event_type === 'interaction.completed' &&
              !sentText &&
              event.interaction?.output_text
            ) {
              flushHeadersOnce();
              sentText = true;
              res.write(`data: ${JSON.stringify({ text: event.interaction.output_text })}\n\n`);
            }
          }

          if (abortController.signal.aborted) {
            if (headersFlushed && !res.writableEnded) {
              res.end();
            }
            return;
          }

          if (!sentText) {
            throw new Error('Model completed without text output');
          }

          res.write('data: [DONE]\n\n');
          res.end();
          streamedSuccessfully = true;
          break;
        } catch (err) {
          lastError = err;
          const errText = err instanceof Error ? err.message : String(err);
          console.error(
            `[Cayra /api/chat] attempt ${i + 1} (${attempt.model}) failed:`,
            errText.slice(0, 160),
          );

          // If we already started writing SSE chunks to the client, forward error event & terminate
          if (headersFlushed || res.headersSent) {
            const mapped = extractReadableError(err, detectedLang);
            if (!res.writableEnded) {
              res.write(`data: ${JSON.stringify({ error: mapped.message })}\n\n`);
              res.end();
            }
            return;
          }

          if (!isRetryableError(err) || abortController.signal.aborted) {
            break;
          }
        }
      }

      if (!streamedSuccessfully && !res.headersSent) {
        throw lastError ?? new Error('Unable to obtain a Gemini stream response.');
      }
    } catch (err) {
      const mapped = extractReadableError(err, detectedLang);
      const errMsg = err instanceof Error ? err.message : String(err);
      console.error('[Cayra /api/chat] final failure:', mapped.status, errMsg.slice(0, 160));
      if (!res.headersSent) {
        res.status(mapped.status).json({ error: mapped.message });
      } else if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify({ error: mapped.message })}\n\n`);
        res.end();
      }
    } finally {
      clearTimeout(timeoutId);
    }
  });

  app.post('/api/title', requireFirebaseAuth, async (req: AuthenticatedRequest, res: Response) => {
    const body = req.body as Record<string, unknown> | undefined;
    const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
    if (!prompt) {
      res.status(400).json({ error: 'Prompt is required.' });
      return;
    }

    const detectedTitleLang = detectMessageLanguage(prompt);

    try {
      const ai = getGeminiClient();
      const truncatedPrompt = prompt.slice(0, 800);
      const interaction = await ai.interactions.create({
        model: GEMINI_FAST_MODEL,
        input: truncatedPrompt,
        system_instruction:
          `Generate a concise chat title (3 to 6 words) summarizing the user's message. ` +
          `Write the title strictly in ${detectedTitleLang ?? 'the exact language of the user message'}. ` +
          `Output ONLY the plain title text without quotes, markdown, or trailing punctuation.`,
        store: false,
      });

      const title = (interaction.output_text ?? '')
        .replace(/^["'#*`]+|["'#*`.]+$/g, '')
        .trim()
        .slice(0, 80);
      res.json({ title: title || truncatedPrompt.slice(0, 48) });
    } catch {
      const fallback = prompt.replace(/\s+/g, ' ').slice(0, 48);
      res.json({ title: fallback });
    }
  });

  app.post('/api/generate-image', requireFirebaseAuth, async (req: AuthenticatedRequest, res: Response) => {
    const body = req.body as Record<string, unknown> | undefined;
    const rawPrompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
    const attachment = body?.attachment !== undefined ? validateAttachment(body.attachment) : null;

    if (!rawPrompt || rawPrompt.length > MAX_IMAGE_PROMPT_LENGTH) {
      res.status(400).json({
        error: 'Please enter an image description between 1 and 1,500 characters.',
      });
      return;
    }

    if (body?.attachment !== undefined && !attachment) {
      res.status(400).json({
        error: 'Invalid source image attachment. Supported formats: PNG, JPEG, or WebP under 3.5 MB.',
      });
      return;
    }

    const detectedLang = detectMessageLanguage(rawPrompt) ?? 'English';
    const strippedPrompt = rawPrompt
      .replace(
        /^(?:please\s+|can you\s+|could you\s+|would you\s+)?(?:generate|create|make|draw|paint|sketch|render|design|edit|modify)\s+(?:me\s+)?(?:an?\s+)?(?:image|picture|photo|artwork|illustration|drawing|painting)(?:\s+(?:of|showing|depicting|with|about|for))?\s*:?\s*/i,
        '',
      )
      .replace(
        /^(?:s'il te pla[îi]t\s+|peux-tu\s+|pourrais-tu\s+|veuillez\s+)?(?:g[ée]n[ée]rer?|cr[ée]er?|faire|fais|dessiner?|peindre|peins|modifier)\s+(?:moi\s+)?(?:une?\s+)?(?:image|photo|illustration|dessin)(?:\s+(?:de|d'|avec|montrant|pour))?\s*:?\s*/i,
        '',
      )
      .replace(
        /^(?:من فضلك\s+|ممكن\s+|هل يمكنك\s+)?(?:أنشئ|انشئ|اصنع|ولّد|ولد|توليد|إنشاء|انشاء|ارسم|صمم|عدّل|عدل)\s+(?:لي\s+)?(?:صورة|رسمة|لوحة)(?:\s+(?:لـ|ل|عن|تظهر))?\s*:?\s*/i,
        '',
      )
      .trim();

    let visualPrompt =
      strippedPrompt ||
      'A stunning modern futuristic blue and white digital artwork, luminous architectural horizon at twilight, ultra-detailed, cinematic lighting';

    try {
      const ai = getGeminiClient();
      const enhancementInput = attachment
        ? [
            {
              type: 'image' as const,
              mime_type: attachment.mimeType,
              data: attachment.data,
            },
            {
              type: 'text' as const,
              text:
                `Source image provided. Describe the scene, subjects, composition, lighting, and style of this uploaded image faithfully while applying this user edit instruction: "${rawPrompt}". ` +
                `Output ONLY the complete English image-generation prompt for the edited image.`,
            },
          ]
        : rawPrompt;

      const promptEnhancement = await ai.interactions.create({
        model: GEMINI_FAST_MODEL,
        input: enhancementInput,
        system_instruction:
          'You convert a user\'s image request (in Arabic, French, English, or any language, optionally paired with a reference image) into a direct, vivid English prompt for an AI image generator. ' +
          'CRITICAL RULES: ' +
          '1) Support ALL subjects faithfully: people, portraits, cars, landscapes, buildings, architecture, logos, cartoons, anime, 3D art, products, abstract art, animals, or anything else requested. ' +
          '2) NEVER substitute, narrow, or bias the subject toward dogs or animals unless the user explicitly asked for an animal. ' +
          '3) Remove conversational wrapper phrases and keep every detail of the user\'s subject, style, colors, and mood. When a reference image is provided, preserve its core subject and apply the requested edit. ' +
          '4) If the user only gave a bare command with no subject, invent a creative, visually rich artistic scene so a real image is generated. ' +
          '5) Never ask questions, refuse benign creative topics, or add commentary. Output ONLY the clean English visual prompt.',
        store: false,
      });
      const prepared = promptEnhancement.output_text?.trim().replace(/^["']|["']$/g, '');
      if (prepared) {
        visualPrompt = prepared.slice(0, MAX_IMAGE_PROMPT_LENGTH);
      }
    } catch {
      // Fall back to cleaned user prompt if prompt enhancement is unavailable
    }

    const seed =
      typeof body?.seed === 'number' && Number.isInteger(body.seed) && body.seed >= 0
        ? body.seed
        : Math.floor(Math.random() * 1_000_000_000);

    const requestController = new AbortController();
    req.on('close', () => {
      if (!res.writableEnded) {
        requestController.abort();
      }
    });
    const timeoutId = setTimeout(() => requestController.abort(), 55000);

    try {
      let generated: { buffer: Buffer; mimeType: string } | null = null;
      let retryAfterSeconds: number | null = null;
      let sawRateLimit = false;
      const failureReasons: string[] = [];

      const providers: Array<{
        name: string;
        run: () => Promise<{ buffer: Buffer; mimeType: string }>;
      }> = [
        {
          name: 'Subnp FLUX',
          run: () =>
            generateViaSubnp({
              visualPrompt,
              signal: AbortSignal.any([requestController.signal, AbortSignal.timeout(16000)]),
            }),
        },
        {
          name: 'Pollinations',
          run: async () => {
            const pRes = await generateViaPollinations({
              visualPrompt,
              seed,
              signal: AbortSignal.any([requestController.signal, AbortSignal.timeout(16000)]),
            });
            return { buffer: pRes.buffer, mimeType: pRes.mimeType };
          },
        },
        {
          name: 'HF FLUX.1-schnell',
          run: () =>
            generateViaGradioSpace({
              spaceBaseUrl: 'https://black-forest-labs-flux-1-schnell.hf.space',
              endpointName: 'infer',
              data: [visualPrompt, seed, false, 768, 768, 4],
              signal: AbortSignal.any([requestController.signal, AbortSignal.timeout(16000)]),
            }),
        },
        {
          name: 'HF FLUX.1-merged',
          run: () =>
            generateViaGradioSpace({
              spaceBaseUrl: 'https://multimodalart-flux-1-merged.hf.space',
              endpointName: 'infer',
              data: [visualPrompt, seed, true, 768, 768, 3.5, 8],
              signal: AbortSignal.any([requestController.signal, AbortSignal.timeout(16000)]),
            }),
        },
      ];

      for (const provider of providers) {
        if (requestController.signal.aborted) break;
        try {
          generated = await provider.run();
          break;
        } catch (err: unknown) {
          if (requestController.signal.aborted) break;
          const errObj = err as { retryAfterSeconds?: number | null; isRateLimit?: boolean; message?: string };
          const msg = errObj?.message ?? 'Unavailable';
          if (errObj?.isRateLimit || /quota|limit/i.test(msg)) {
            sawRateLimit = true;
          }
          if (typeof errObj?.retryAfterSeconds === 'number') {
            retryAfterSeconds = errObj.retryAfterSeconds;
          }
          failureReasons.push(`${provider.name}: ${msg.slice(0, 70)}`);
        }
      }

      if (
        !generated &&
        !requestController.signal.aborted &&
        retryAfterSeconds !== null &&
        retryAfterSeconds > 0 &&
        retryAfterSeconds <= 11
      ) {
        try {
          await waitWithAbort((retryAfterSeconds + 1) * 1000, requestController.signal);
          const retryRes = await generateViaPollinations({
            visualPrompt,
            seed: seed + 1,
            signal: AbortSignal.any([requestController.signal, AbortSignal.timeout(16000)]),
          });
          generated = { buffer: retryRes.buffer, mimeType: retryRes.mimeType };
        } catch (retryErr: unknown) {
          const errObj = retryErr as { retryAfterSeconds?: number | null; isRateLimit?: boolean };
          if (typeof errObj?.retryAfterSeconds === 'number') {
            retryAfterSeconds = errObj.retryAfterSeconds;
          }
          if (errObj?.isRateLimit) {
            sawRateLimit = true;
          }
        }
      }

      if (requestController.signal.aborted) {
        if (!res.headersSent) {
          res.status(408).json({
            error:
              detectedLang === 'Arabic'
                ? 'استغرق توليد الصورة وقتاً أطول من المعتاد. يرجى المحاولة مرة أخرى.'
                : detectedLang === 'French'
                  ? "La génération de l'image a pris trop de temps. Veuillez réessayer."
                  : 'Image generation timed out or was cancelled. Please try again.',
          });
        }
        return;
      }

      if (!generated) {
        const conciseReason = failureReasons[1] || failureReasons[0] || undefined;
        console.error('[Cayra /api/generate-image] providers exhausted:', failureReasons.join(' | '));
        res.status(sawRateLimit ? 429 : 503).json({
          error: formatImageLimitError(detectedLang, retryAfterSeconds, sawRateLimit, conciseReason),
          code: sawRateLimit ? 'FREE_LIMIT' : 'SERVICE_UNAVAILABLE',
          retryAfterSeconds,
        });
        return;
      }

      const imageId = crypto.randomUUID();
      cacheGeneratedImageOnServer(imageId, generated.buffer, generated.mimeType);
      const imageDataUrl = `data:${generated.mimeType};base64,${generated.buffer.toString('base64')}`;

      res.json({
        imageId,
        mimeType: generated.mimeType,
        imageDataUrl,
        imageUrl: `/api/images/${imageId}`,
        prompt: rawPrompt,
        seed,
        language: detectedLang,
      });
    } catch (err) {
      console.error('[Cayra /api/generate-image] error:', err instanceof Error ? err.message : String(err));
      if (!res.headersSent) {
        res.status(502).json({
          error: formatImageLimitError(detectedLang, null, false),
        });
      }
    } finally {
      clearTimeout(timeoutId);
    }
  });

  app.get('/api/images/:imageId', (req: Request, res: Response) => {
    const { imageId } = req.params;
    if (!imageId || !/^[a-f0-9-]{8,64}$/i.test(imageId)) {
      res.status(404).end();
      return;
    }

    const item = readGeneratedImageFromServer(imageId);
    if (!item) {
      res.status(404).json({ error: 'Image not found or expired.' });
      return;
    }

    res.setHeader('Content-Type', item.mimeType);
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.send(item.buffer);
  });

  app.post('/api/transcribe', requireFirebaseAuth, async (req: AuthenticatedRequest, res: Response) => {
    const body = req.body as Record<string, unknown> | undefined;
    const rawMime = typeof body?.mimeType === 'string' ? body.mimeType.split(';')[0].trim().toLowerCase() : '';
    const audioBase64 = typeof body?.audioBase64 === 'string' ? body.audioBase64.trim() : '';
    const rawLanguageHint = typeof body?.languageHint === 'string' ? body.languageHint.trim() : 'auto';
    const languageHint = rawLanguageHint || 'auto';

    if (!ALLOWED_AUDIO_MIME_TYPES.has(rawMime)) {
      res.status(400).json({ error: 'Unsupported audio format for transcription.' });
      return;
    }
    if (!audioBase64 || audioBase64.length > MAX_AUDIO_BASE64_LENGTH || !/^[A-Za-z0-9+/=]+$/.test(audioBase64)) {
      res.status(400).json({ error: 'Invalid or oversized audio recording.' });
      return;
    }

    const isAuto = languageHint.toLowerCase() === 'auto';
    const hintInstruction = isAuto
      ? [
          'Automatically identify the exact spoken language(s) and dialect without assuming English.',
          'Support Arabic (Modern Standard Arabic and dialects especially Algerian Arabic / Darja), English, French, Spanish, German, Italian, Portuguese, Turkish, Tamazight, Russian, Japanese, Korean, Chinese, Hindi, and mixed-language speech (code-switching such as Arabic + French or Arabic + English).',
          'Transcribe verbatim in the speaker\'s original language(s) and script(s) without translating or changing words.',
        ].join(' ')
      : `The speaker selected or corrected the language hint to "${languageHint}". Transcribe the spoken audio verbatim in that language/dialect without translating, preserving any natural mixed-language terms accurately.`;

    const promptText = `Transcribe the spoken audio verbatim. ${hintInstruction} Output ONLY the transcribed text without commentary, labels, or quotes.`;

    try {
      let transcript = '';
      try {
        const audioAi = getGeminiAudioClient();
        const interaction = await audioAi.interactions.create({
          model: GEMINI_TRANSCRIBE_MODEL,
          input: [
            {
              type: 'audio',
              data: audioBase64,
              mime_type: rawMime,
            },
            {
              type: 'text',
              text: promptText,
            },
          ],
          store: false,
        });
        transcript = (interaction.output_text ?? '').trim();
      } catch (primaryErr) {
        if (!isRetryableError(primaryErr)) {
          throw primaryErr;
        }
        // Reliable fallback to gemini-3.5-flash-lite if transcribe model experiences transient load/429
        const ai = getGeminiClient();
        const fallbackInteraction = await ai.interactions.create({
          model: GEMINI_FAST_MODEL,
          input: [
            {
              type: 'audio',
              data: audioBase64,
              mime_type: rawMime,
            },
            {
              type: 'text',
              text: promptText,
            },
          ],
          store: false,
        });
        transcript = (fallbackInteraction.output_text ?? '').trim();
      }

      const detected = detectSpokenLanguageDetails(transcript, isAuto ? undefined : languageHint);
      res.json({
        text: transcript,
        detected,
      });
    } catch (err) {
      const hintLang: DetectedLanguage =
        languageHint.toLowerCase().startsWith('ar')
          ? 'Arabic'
          : languageHint.toLowerCase().startsWith('fr')
            ? 'French'
            : null;
      const mapped = extractReadableError(err, hintLang);
      console.error('[Cayra /api/transcribe]', mapped.status, err instanceof Error ? err.message.slice(0, 140) : String(err));
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  app.post('/api/tts', requireFirebaseAuth, async (req: AuthenticatedRequest, res: Response) => {
    const body = req.body as Record<string, unknown> | undefined;
    const rawText = typeof body?.text === 'string' ? body.text.trim() : '';
    const requestedLang = typeof body?.languageCode === 'string' ? body.languageCode.trim() : '';
    if (!rawText) {
      res.status(400).json({ error: 'Text is required for speech synthesis.' });
      return;
    }

    const cleanText = rawText.slice(0, MAX_TTS_TEXT_LENGTH);
    const detectedLang = detectMessageLanguage(cleanText);
    const spokenDetails = detectSpokenLanguageDetails(cleanText, requestedLang || undefined);
    const speechLanguage = mapLanguageCodeToTtsLocale(
      spokenDetails.code || requestedLang || (detectedLang === 'Arabic' ? 'ar-XA' : detectedLang === 'French' ? 'fr-FR' : 'en-US'),
    );

    try {
      const audioAi = getGeminiAudioClient();
      const interaction = await audioAi.interactions.create({
        model: GEMINI_TTS_MODEL,
        input: [
          {
            type: 'text',
            text: cleanText,
          },
        ],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [
            {
              language: speechLanguage,
              voice: 'Kore',
            },
          ],
        },
        store: false,
      });

      const audioData = interaction.output_audio?.data;
      if (!audioData) {
        res.status(502).json({ error: 'Speech synthesis did not return audio.' });
        return;
      }

      res.json({
        audioBase64: audioData,
        mimeType: 'audio/wav',
        language: speechLanguage,
      });
    } catch (err) {
      const mapped = extractReadableError(err, detectedLang);
      console.error('[Cayra /api/tts]', mapped.status, err instanceof Error ? err.message.slice(0, 140) : String(err));
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  // Catch unexpected JSON body / middleware errors cleanly
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[Cayra API middleware]', msg.slice(0, 160));
    if (!res.headersSent) {
      res.status(400).json({ error: 'Malformed request payload.' });
    }
  });

  return app;
}
