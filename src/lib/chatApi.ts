import { auth } from './firebase';
import { applyCayraWatermark } from './imageWatermark';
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

export async function streamGeminiResponse(params: {
  messages: ApiChatMessage[];
  language: LanguageMode;
  attachment?: ChatImageAttachment | null;
  signal: AbortSignal;
  onChunk: (delta: string) => void;
}): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in with Google to chat with Cayra.Ai.');
  }

  const token = await user.getIdToken();
  const compactMessages = params.messages.slice(-MAX_API_CONTEXT_MESSAGES);

  let response: Response;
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
        ...(params.attachment ? { attachment: params.attachment } : {}),
      }),
      signal: params.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new Error('Network error. Please check your connection and try again.');
  }

  if (!response.ok) {
    let errorText = 'Unable to get a response from Cayra.Ai.';
    try {
      const errData = (await response.json()) as { error?: string };
      if (errData?.error) errorText = errData.error;
    } catch {
      // Ignore JSON parse fallback
    }
    throw new Error(errorText);
  }

  if (!response.body) {
    throw new Error('Streaming is not supported in this browser.');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let fullText = '';

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const events = buffer.split('\n\n');
      buffer = events.pop() ?? '';

      for (const event of events) {
        const lines = event.split('\n');
        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          const payload = line.slice(6).trim();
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
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    if (err instanceof TypeError) {
      throw new Error('Connection interrupted while streaming. Please try again.');
    }
    throw err;
  }

  if (!fullText.trim()) {
    throw new Error('Cayra.Ai returned an empty response. Please try again.');
  }

  return fullText;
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
  signal: AbortSignal;
}): Promise<GeneratedImageResult> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in with Google to generate images.');
  }

  const token = await user.getIdToken();
  let response: Response;
  try {
    response = await fetch('/api/generate-image', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ prompt: params.prompt }),
      signal: params.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new Error('Network error while generating image. Please check your connection.');
  }

  if (!response.ok) {
    let errorText = 'Unable to generate image right now. Please try again.';
    try {
      const errData = (await response.json()) as { error?: string };
      if (errData?.error) errorText = errData.error;
    } catch {
      // Ignore JSON parse fallback
    }
    throw new Error(errorText);
  }

  const result = (await response.json()) as GeneratedImageResult;
  const watermarkedDataUrl = await applyCayraWatermark(result.imageDataUrl, result.mimeType);
  return {
    ...result,
    imageDataUrl: watermarkedDataUrl,
  };
}
