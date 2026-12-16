import { synthesizeGeminiSpeech } from './chatApi';
import { detectSpokenLanguageDetails } from './languageDetection';

export type VoicePlaybackState = 'idle' | 'loading' | 'playing' | 'paused';

export function prepareTextForSpeech(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_~>-]{1,3}/g, ' ')
    .replace(/\|/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitIntoSpeechChunks(text: string, maxLen = 190): string[] {
  const cleaned = text.trim();
  if (!cleaned) return [];
  if (cleaned.length <= maxLen) return [cleaned];

  const sentences = cleaned.split(/(?<=[.!?؟،؛\n])\s+/);
  const chunks: string[] = [];
  let current = '';

  for (const s of sentences) {
    if (!s.trim()) continue;
    if ((current + ' ' + s).trim().length <= maxLen) {
      current = (current + ' ' + s).trim();
    } else {
      if (current) chunks.push(current);
      if (s.length <= maxLen) {
        current = s;
      } else {
        const words = s.split(/\s+/);
        let part = '';
        for (const w of words) {
          if ((part + ' ' + w).trim().length <= maxLen) {
            part = (part + ' ' + w).trim();
          } else {
            if (part) chunks.push(part);
            part = w;
          }
        }
        current = part;
      }
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

function pickBestVoice(voices: SpeechSynthesisVoice[], langTag: string): SpeechSynthesisVoice | null {
  if (!voices.length || !langTag) return null;
  const normalizedTarget = langTag.toLowerCase();
  const targetPrefix = normalizedTarget.split('-')[0];

  const matching = voices.filter((v) => {
    const vLang = v.lang.toLowerCase();
    return vLang === normalizedTarget || vLang.startsWith(`${targetPrefix}-`) || vLang === targetPrefix;
  });
  if (!matching.length) return null;

  const scored = matching.map((v) => {
    let score = 0;
    const vLang = v.lang.toLowerCase();
    if (vLang === normalizedTarget) score += 6;
    if (targetPrefix === 'ar' && (vLang === 'ar-sa' || vLang === 'ar-eg' || vLang === 'ar-xa')) {
      score += 2;
    }
    if (/natural|neural|google|microsoft|samantha|thomas|maged|tarik|laila|amira|aurelie|amelie|salma|zariyah/i.test(v.name)) {
      score += 5;
    }
    if (!v.localService) score += 1;
    return { voice: v, score };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored[0]?.voice ?? null;
}

export class CayraVoicePlayer {
  private activeId: string | null = null;
  private state: VoicePlaybackState = 'idle';
  private audioEl: HTMLAudioElement | null = null;
  private speechAbortToken = 0;
  private onStateChange: (id: string | null, state: VoicePlaybackState) => void;
  private onEndedCallback: (() => void) | null = null;

  constructor(onStateChange: (id: string | null, state: VoicePlaybackState) => void) {
    this.onStateChange = onStateChange;
  }

  private emit(id: string | null, state: VoicePlaybackState) {
    this.activeId = id;
    this.state = state;
    this.onStateChange(id, state);
  }

  public getState() {
    return { activeId: this.activeId, state: this.state };
  }

  public stop() {
    this.speechAbortToken += 1;
    this.onEndedCallback = null;

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore browser speechSynthesis cancel quirks
      }
    }

    if (this.audioEl) {
      try {
        this.audioEl.pause();
        this.audioEl.src = '';
      } catch {
        // Ignore audio cleanup quirks
      }
      this.audioEl = null;
    }

    this.emit(null, 'idle');
  }

  public pause() {
    if (this.state !== 'playing') return;
    if (this.audioEl) {
      this.audioEl.pause();
      this.emit(this.activeId, 'paused');
      return;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.pause();
      this.emit(this.activeId, 'paused');
    }
  }

  public resume() {
    if (this.state !== 'paused') return;
    if (this.audioEl) {
      void this.audioEl.play();
      this.emit(this.activeId, 'playing');
      return;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.resume();
      this.emit(this.activeId, 'playing');
    }
  }

  public async speak(params: {
    id: string;
    rawText: string;
    preferredLangCode?: string;
    onEnded?: () => void;
    onError?: (msg: string) => void;
  }): Promise<void> {
    this.stop();

    const speakable = prepareTextForSpeech(params.rawText);
    if (!speakable) {
      params.onEnded?.();
      return;
    }

    const token = ++this.speechAbortToken;
    this.onEndedCallback = params.onEnded ?? null;

    const wholeDetails = detectSpokenLanguageDetails(speakable, params.preferredLangCode);
    const overallLangTag = wholeDetails.code || params.preferredLangCode || 'en-US';

    const hasSynth = typeof window !== 'undefined' && 'speechSynthesis' in window;
    if (hasSynth) {
      let voices = window.speechSynthesis.getVoices();
      if (voices.length === 0) {
        await new Promise<void>((resolve) => {
          const timer = window.setTimeout(resolve, 250);
          const handler = () => {
            window.clearTimeout(timer);
            resolve();
          };
          window.speechSynthesis.addEventListener('voiceschanged', handler, { once: true });
        });
        voices = window.speechSynthesis.getVoices();
      }

      if (token !== this.speechAbortToken) return;

      const overallVoice = pickBestVoice(voices, overallLangTag);
      if (overallVoice || (voices.length > 0 && overallLangTag.startsWith('en'))) {
        this.emit(params.id, 'playing');
        const chunks = splitIntoSpeechChunks(speakable);

        const speakChunk = (index: number) => {
          if (token !== this.speechAbortToken) return;
          if (index >= chunks.length) {
            const cb = this.onEndedCallback;
            this.onEndedCallback = null;
            this.emit(null, 'idle');
            cb?.();
            return;
          }

          // Detect each chunk's language individually so mixed-language responses pronounce each segment naturally
          const chunkDetails = detectSpokenLanguageDetails(chunks[index], overallLangTag);
          const chunkLang = chunkDetails.code || overallLangTag;
          const chunkVoice = pickBestVoice(voices, chunkLang) ?? overallVoice;

          const utterance = new SpeechSynthesisUtterance(chunks[index]);
          utterance.lang = chunkVoice?.lang || chunkLang;
          if (chunkVoice) utterance.voice = chunkVoice;
          utterance.rate = 1.0;
          utterance.pitch = 1.0;

          utterance.onend = () => {
            if (token !== this.speechAbortToken) return;
            speakChunk(index + 1);
          };

          utterance.onerror = (ev) => {
            if (token !== this.speechAbortToken) return;
            if (ev.error === 'interrupted' || ev.error === 'canceled') return;
            void this.playViaGeminiTts(
              params.id,
              speakable,
              overallLangTag,
              token,
              params.onError,
            );
          };

          window.speechSynthesis.speak(utterance);
        };

        speakChunk(0);
        return;
      }
    }

    await this.playViaGeminiTts(params.id, speakable, overallLangTag, token, params.onError);
  }

  private async playViaGeminiTts(
    id: string,
    speakable: string,
    languageCode: string,
    token: number,
    onError?: (msg: string) => void,
  ): Promise<void> {
    this.emit(id, 'loading');
    try {
      const { audioBase64, mimeType } = await synthesizeGeminiSpeech({
        text: speakable,
        languageCode,
      });
      if (token !== this.speechAbortToken) return;

      const audio = new Audio(`data:${mimeType};base64,${audioBase64}`);
      this.audioEl = audio;

      audio.onended = () => {
        if (token !== this.speechAbortToken) return;
        const cb = this.onEndedCallback;
        this.onEndedCallback = null;
        this.audioEl = null;
        this.emit(null, 'idle');
        cb?.();
      };

      audio.onerror = () => {
        if (token !== this.speechAbortToken) return;
        const cb = this.onEndedCallback;
        this.onEndedCallback = null;
        this.audioEl = null;
        this.emit(null, 'idle');
        onError?.('Unable to play voice audio.');
        cb?.();
      };

      this.emit(id, 'playing');
      await audio.play();
    } catch (err) {
      if (token !== this.speechAbortToken) return;
      const cb = this.onEndedCallback;
      this.onEndedCallback = null;
      this.audioEl = null;
      this.emit(null, 'idle');
      onError?.(err instanceof Error ? err.message : 'Unable to generate voice audio.');
      cb?.();
    }
  }
}
