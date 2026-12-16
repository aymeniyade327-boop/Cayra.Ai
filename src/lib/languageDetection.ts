export interface DetectedSpokenLanguage {
  code: string;
  name: string;
  primaryLanguage: string;
  languages: string[];
  isMixed: boolean;
  dialect: 'algerian' | 'egyptian' | 'gulf' | 'levantine' | null;
}

export interface VoiceLanguageOption {
  code: string; // 'auto' or BCP-47 tag e.g. 'ar-DZ', 'ar-SA', 'en-US', 'fr-FR'
  shortLabel: string;
  label: string;
}

export const VOICE_LANGUAGE_OPTIONS: ReadonlyArray<VoiceLanguageOption> = [
  { code: 'auto', shortLabel: 'Auto', label: 'Auto-Detect (All Languages)' },
  { code: 'ar-DZ', shortLabel: 'الجزائرية', label: 'Algerian Arabic (الدارجة الجزائرية)' },
  { code: 'ar-SA', shortLabel: 'العربية', label: 'Arabic (العربية الفصحى)' },
  { code: 'en-US', shortLabel: 'EN', label: 'English' },
  { code: 'fr-FR', shortLabel: 'FR', label: 'Français (French)' },
  { code: 'es-ES', shortLabel: 'ES', label: 'Español (Spanish)' },
  { code: 'de-DE', shortLabel: 'DE', label: 'Deutsch (German)' },
  { code: 'it-IT', shortLabel: 'IT', label: 'Italiano (Italian)' },
  { code: 'pt-PT', shortLabel: 'PT', label: 'Português (Portuguese)' },
  { code: 'tr-TR', shortLabel: 'TR', label: 'Türkçe (Turkish)' },
  { code: 'nl-NL', shortLabel: 'NL', label: 'Nederlands (Dutch)' },
  { code: 'ru-RU', shortLabel: 'RU', label: 'Русский (Russian)' },
  { code: 'ja-JP', shortLabel: 'JA', label: '日本語 (Japanese)' },
  { code: 'ko-KR', shortLabel: 'KO', label: '한국어 (Korean)' },
  { code: 'zh-CN', shortLabel: 'ZH', label: '中文 (Chinese)' },
  { code: 'hi-IN', shortLabel: 'HI', label: 'हिन्दी (Hindi)' },
];

export const QUICK_VOICE_LANGUAGE_CODES = ['auto', 'ar-DZ', 'ar-SA', 'en-US', 'fr-FR'] as const;

function normalizeArabicScriptForMatching(text: string): string {
  return text
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ی/g, 'ي')
    .replace(/ک/g, 'ك')
    .replace(/ة/g, 'ه');
}

const ALGERIAN_ARABIC_REGEX =
  /(?:^|[\s،,.؟!])(واش|وش|راك|راكي|راكم|راني|راه|راهم|حاب|حابه|حابين|نحب|كاش|مكانش|ماكانش|ماكاش|علاه|علاش|وقتاش|وقتا|وين|وينتا|كيفاش|كفاش|بزاف|برك|بركا|خويا|خوتي|ختي|صحا|يعطيك الصحه|يرحم والديك|لاباس|زعما|نخدم|تخدم|يخدم|ندير|دير|يدير|ديرلي|نسقسيك|نسقسي|سقسي|نقولك|قولي|مانيش|ماشي|شحال|ديجا|تاع|نتاع|هادا|هادي|هاذو|هكدا|هكا|مليح|مليحه|الزاير|دزاير|جزاير|الجزائر|صحبي|تعيش|يعيشك|غدوه|البارح|ضرك|ضروك|دروك|شويه|كلش|والو|ماعنديش|منقدرش|بصح|معلاباليش|علابالي|سمحلي|ياخو|فهمتني|مافهمتش|رانا|راكم|وليت|حابب)(?=$|[\s،,.؟!])/g;

const ALGERIAN_LATIN_REGEX =
  /\b(wach|wash|rak|raki|rani|kifach|kifech|bzzaf|bezzaf|khoya|khouya|sahit|saha|labas|3lah|waktach|machi|manich|chhal|bessah|walou|kayan|makach|makanch|ndir|nkhdem|dzair|bled|ya3tik)\b/i;

const EGYPTIAN_ARABIC_REGEX =
  /(?:^|[\s،,.؟!])(ازيك|إزيك|عامل ايه|عايز|عاوز|علشان|عشان|كده|اوي|دلوقتي|معلش|بتاع|ازاي|فين|امتى|ليه|النهارده)(?=$|[\s،,.؟!])/;

const GULF_ARABIC_REGEX =
  /(?:^|[\s،,.؟!])(شلونك|شخبارك|وشلون|ودي|هالحين|الحين|ابغى|ابي|وايد|مرره|زين)(?=$|[\s،,.؟!])/;

const LEVANTINE_ARABIC_REGEX =
  /(?:^|[\s،,.؟!])(كيفك|شو|هيك|بدي|ليش|هلق|منيح|منيحه|كتير|عنجد)(?=$|[\s،,.؟!])/;

function scoreLatinLanguages(clean: string): {
  bestCode: string;
  bestName: string;
  bestScore: number;
  frenchScore: number;
  englishScore: number;
} {
  const frenchAccents = (clean.match(/[àâäéèêëïîôöùûüÿçœæÀÂÄÉÈÊËÎÏÔÖÙÛÜŸÇŒÆ]/g) ?? []).length;
  const frenchApostrophes = (
    clean.match(/\b(?:l|d|qu|c|j|n|m|t|s|jusqu|lorsqu|puisqu|quoiqu)'[A-Za-zÀ-ÖØ-öø-ÿ]/gi) ?? []
  ).length;
  const frenchWords = (
    clean.match(
      /\b(bonjour|bonsoir|salut|merci|oui|non|comment|pourquoi|quand|combien|quel|quelle|quoi|qui|est|sont|suis|sommes|êtes|avez|avons|ont|fait|faire|peux|peut|pouvez|veux|veut|voulez|voudrais|dois|doit|explique|expliquer|donne|parle|aide|aidez|moi|toi|je|tu|il|elle|nous|vous|ils|elles|le|la|les|un|une|des|du|au|aux|de|et|ou|mais|donc|avec|sans|pour|dans|sur|sous|entre|chez|depuis|très|beaucoup|plusieurs|davantage|moins|bien|aussi|tout|tous|rien|jamais|toujours|maintenant|ici|ce|cet|cette|ces|mon|ma|mes|ton|ta|tes|son|sa|ses|notre|votre|ça|cela|voici|voilà|aujourd'hui|français|projet|nouveau)\b/gi,
    ) ?? []
  ).length;
  const frenchScore = frenchAccents * 2 + frenchApostrophes * 3 + frenchWords * 2;

  const englishWords = (
    clean.match(
      /\b(hello|hi|hey|thanks|thank|yes|no|the|is|are|am|was|were|be|been|what|why|how|when|where|which|who|explain|please|help|create|build|write|give|tell|show|make|do|does|did|with|from|that|this|these|those|have|has|had|can|could|will|would|should|may|might|must|about|into|for|of|to|in|on|at|by|your|you|they|we|he|she|it|my|our|their|his|her|and|or|but|because|so|if|then|very|more|less|also|always|never|now|here|there|today|english|one|two|three|four|five|six|seven|eight|nine|ten|equals|good|great|fine|well|need|want|know|think|like|work|time|people|way|new|use|just|some|any|many|much|most|other|only|really|actually|something|anything|everything|nothing|question|answer|language|voice|speak|listen|read|sure|okay|welcome|sorry)\b/gi,
    ) ?? []
  ).length;
  const englishApostrophes = (
    clean.match(/\b(?:i'm|you're|we're|they're|it's|that's|don't|doesn't|didn't|can't|won't|wouldn't|shouldn't|what's|how's)\b/gi) ??
    []
  ).length;
  const englishScore = englishWords * 2 + englishApostrophes * 3;

  const spanishScore =
    (clean.match(/[ñ¿¡áíóúü]/gi) ?? []).length * 2 +
    (
      clean.match(
        /\b(hola|gracias|buenos|buenas|cómo|como|qué|que|por|para|pero|muy|donde|dónde|cuando|cuándo|quién|quien|soy|estoy|estás|está|tengo|tienes|puedo|puedes|quiero|hacer|explica|ayuda|por favor|el|la|los|las|un|una|unos|con|sin|sobre|hoy|español)\b/gi,
      ) ?? []
    ).length *
      2;

  const germanScore =
    (clean.match(/[ßäöüÄÖÜ]/g) ?? []).length * 3 +
    (
      clean.match(
        /\b(hallo|guten|danke|bitte|wie|warum|wann|wer|was|wo|nicht|und|oder|aber|ich|du|er|sie|wir|ihr|ist|sind|bin|haben|kann|kannst|möchte|machen|erkläre|hilfe|der|die|das|ein|eine|mit|für|auf|über|heute|deutsch)\b/gi,
      ) ?? []
    ).length *
      2;

  const italianScore =
    (clean.match(/[àèéìíîòóùú]/gi) ?? []).length +
    (
      clean.match(
        /\b(ciao|buongiorno|grazie|prego|come|perché|perche|quando|dove|chi|cosa|sono|sei|abbiamo|posso|puoi|voglio|fare|spiega|aiuto|per favore|il|lo|la|gli|le|un|una|con|senza|oggi|italiano)\b/gi,
      ) ?? []
    ).length *
      2;

  const portugueseScore =
    (clean.match(/[ãõçáéíóúâêô]/gi) ?? []).length * 2 +
    (
      clean.match(
        /\b(olá|ola|obrigado|obrigada|bom dia|boa tarde|como|porque|quando|onde|quem|sou|estou|está|tenho|posso|pode|quero|fazer|explica|ajuda|por favor|não|nao|sim|os|as|um|uma|com|sem|hoje|português|você|voce)\b/gi,
      ) ?? []
    ).length *
      2;

  const turkishScore =
    (clean.match(/[ğışöüçĞİŞÖÜÇ]/g) ?? []).length * 3 +
    (
      clean.match(
        /\b(merhaba|selam|teşekkürler|tesekkurler|nasılsın|nasilsin|nedir|neden|nasıl|nasil|nerede|kim|evet|hayır|hayir|lütfen|lutfen|yardım|yardim|ben|sen|biz|siz|bir|ve|ama|için|icin|ile|bugün|bugun|türkçe)\b/gi,
      ) ?? []
    ).length *
      2;

  const dutchScore =
    (
      clean.match(
        /\b(hallo|bedankt|alsjeblieft|hoe|waarom|wanneer|waar|wie|wat|niet|wel|het|een|van|voor|met|naar|ik|jij|wij|jullie|ben|bent|is|zijn|kan|wil|vandaag|nederlands)\b/gi,
      ) ?? []
    ).length * 2;

  const polishScore =
    (clean.match(/[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/g) ?? []).length * 3 +
    (
      clean.match(
        /\b(cześć|czesc|dziękuję|dziekuje|proszę|prosze|jak|dlaczego|kiedy|gdzie|kto|co|tak|nie|jest|jestem|mam|mogę|moge|pomoc|dzisiaj|polski)\b/gi,
      ) ?? []
    ).length *
      2;

  const indonesianScore =
    (
      clean.match(
        /\b(halo|terima kasih|apa|bagaimana|mengapa|kapan|dimana|siapa|saya|aku|kamu|anda|kami|kita|tidak|bukan|bisa|mau|tolong|jelaskan|hari ini|indonesia)\b/gi,
      ) ?? []
    ).length * 2;

  const kabyleScore =
    (clean.match(/[čḍǧḥṛṣṭẓɣɛ]/gi) ?? []).length * 3 +
    (
      clean.match(/\b(azul|amek|telliḍ|tellid|tanemmirt|tamazight|taqbaylit|yelha|mačči|macci)\b/gi) ??
      []
    ).length *
      3;

  const candidates = [
    { code: 'fr-FR', name: 'French', score: frenchScore },
    { code: 'en-US', name: 'English', score: englishScore },
    { code: 'es-ES', name: 'Spanish', score: spanishScore },
    { code: 'de-DE', name: 'German', score: germanScore },
    { code: 'it-IT', name: 'Italian', score: italianScore },
    { code: 'pt-PT', name: 'Portuguese', score: portugueseScore },
    { code: 'tr-TR', name: 'Turkish', score: turkishScore },
    { code: 'nl-NL', name: 'Dutch', score: dutchScore },
    { code: 'pl-PL', name: 'Polish', score: polishScore },
    { code: 'id-ID', name: 'Indonesian', score: indonesianScore },
    { code: 'kab-DZ', name: 'Kabyle / Tamazight', score: kabyleScore },
  ].sort((a, b) => b.score - a.score);

  const top = candidates[0];
  return {
    bestCode: top.score > 0 ? top.code : '',
    bestName: top.score > 0 ? top.name : 'Auto-Detected',
    bestScore: top.score,
    frenchScore,
    englishScore,
  };
}

export function detectSpokenLanguageDetails(
  rawText: string,
  explicitHintCode?: string,
): DetectedSpokenLanguage {
  const clean = rawText
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/\[Attached (?:image|file):[^\]]*\]/gi, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .trim();

  if (!clean) {
    return {
      code: explicitHintCode && explicitHintCode !== 'auto' ? explicitHintCode : '',
      name: 'Auto-Detected',
      primaryLanguage: 'Auto-Detected',
      languages: [],
      isMixed: false,
      dialect: null,
    };
  }

  const tifinaghChars = (clean.match(/[\u2D30-\u2D7F]/g) ?? []).length;
  const arabicScriptChars = (clean.match(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/g) ?? []).length;
  const persianUrduExclusiveChars = (clean.match(/[پچژگٹڈڑںےھ]/g) ?? []).length;
  const hiraganaKatakanaChars = (clean.match(/[\u3040-\u309F\u30A0-\u30FF]/g) ?? []).length;
  const hangulChars = (clean.match(/[\uAC00-\uD7AF\u1100-\u11FF]/g) ?? []).length;
  const hanChars = (clean.match(/[\u4E00-\u9FFF]/g) ?? []).length;
  const cyrillicChars = (clean.match(/[\u0400-\u04FF]/g) ?? []).length;
  const ukrainianExclusiveChars = (clean.match(/[\u0404\u0406\u0407\u0490\u0491]/g) ?? []).length;
  const devanagariChars = (clean.match(/[\u0900-\u097F]/g) ?? []).length;
  const bengaliChars = (clean.match(/[\u0980-\u09FF]/g) ?? []).length;
  const thaiChars = (clean.match(/[\u0E00-\u0E7F]/g) ?? []).length;
  const greekChars = (clean.match(/[\u0370-\u03FF]/g) ?? []).length;
  const hebrewChars = (clean.match(/[\u0590-\u05FF]/g) ?? []).length;
  const latinChars = (clean.match(/[A-Za-zÀ-ÖØ-öø-ÿ]/g) ?? []).length;

  if (tifinaghChars >= 2 && arabicScriptChars === 0 && latinChars < 3) {
    return { code: 'tzm-MA', name: 'Tamazight', primaryLanguage: 'Tamazight', languages: ['Tamazight'], isMixed: false, dialect: null };
  }
  if (hiraganaKatakanaChars >= 1) {
    return { code: 'ja-JP', name: 'Japanese', primaryLanguage: 'Japanese', languages: ['Japanese'], isMixed: false, dialect: null };
  }
  if (hangulChars >= 1) {
    return { code: 'ko-KR', name: 'Korean', primaryLanguage: 'Korean', languages: ['Korean'], isMixed: false, dialect: null };
  }
  if (hanChars >= 1 && hiraganaKatakanaChars === 0) {
    return { code: 'zh-CN', name: 'Chinese', primaryLanguage: 'Chinese', languages: ['Chinese'], isMixed: false, dialect: null };
  }
  if (cyrillicChars >= 2) {
    const isUk = ukrainianExclusiveChars >= 1;
    return {
      code: isUk ? 'uk-UA' : 'ru-RU',
      name: isUk ? 'Ukrainian' : 'Russian',
      primaryLanguage: isUk ? 'Ukrainian' : 'Russian',
      languages: [isUk ? 'Ukrainian' : 'Russian'],
      isMixed: false,
      dialect: null,
    };
  }
  if (devanagariChars >= 2) {
    return { code: 'hi-IN', name: 'Hindi', primaryLanguage: 'Hindi', languages: ['Hindi'], isMixed: false, dialect: null };
  }
  if (bengaliChars >= 2) {
    return { code: 'bn-BD', name: 'Bengali', primaryLanguage: 'Bengali', languages: ['Bengali'], isMixed: false, dialect: null };
  }
  if (thaiChars >= 2) {
    return { code: 'th-TH', name: 'Thai', primaryLanguage: 'Thai', languages: ['Thai'], isMixed: false, dialect: null };
  }
  if (greekChars >= 2) {
    return { code: 'el-GR', name: 'Greek', primaryLanguage: 'Greek', languages: ['Greek'], isMixed: false, dialect: null };
  }
  if (hebrewChars >= 2) {
    return { code: 'he-IL', name: 'Hebrew', primaryLanguage: 'Hebrew', languages: ['Hebrew'], isMixed: false, dialect: null };
  }

  const latinStats = latinChars >= 2 ? scoreLatinLanguages(clean) : null;

  if (arabicScriptChars >= 1) {
    const normalizedAr = normalizeArabicScriptForMatching(clean);
    const algerianHits = (normalizedAr.match(ALGERIAN_ARABIC_REGEX) ?? []).length;

    if (persianUrduExclusiveChars >= 2 && algerianHits === 0) {
      const isUrdu = /[ٹڈڑںےھ]/.test(clean);
      const name = isUrdu ? 'Urdu' : 'Persian';
      const code = isUrdu ? 'ur-PK' : 'fa-IR';
      return { code, name, primaryLanguage: name, languages: [name], isMixed: false, dialect: null };
    }

    let dialect: DetectedSpokenLanguage['dialect'] = null;
    let arName = 'Arabic';
    let arCode = explicitHintCode === 'ar-DZ' ? 'ar-DZ' : 'ar-SA';

    if (algerianHits >= 1 || explicitHintCode === 'ar-DZ') {
      dialect = 'algerian';
      arName = 'Algerian Arabic';
      arCode = 'ar-DZ';
    } else if (EGYPTIAN_ARABIC_REGEX.test(normalizedAr)) {
      dialect = 'egyptian';
      arName = 'Egyptian Arabic';
      arCode = 'ar-EG';
    } else if (GULF_ARABIC_REGEX.test(normalizedAr)) {
      dialect = 'gulf';
      arName = 'Arabic (Gulf)';
      arCode = 'ar-SA';
    } else if (LEVANTINE_ARABIC_REGEX.test(normalizedAr)) {
      dialect = 'levantine';
      arName = 'Arabic (Levantine)';
      arCode = 'ar-LB';
    }

    const latinWords = clean.match(/[A-Za-zÀ-ÖØ-öø-ÿ]{2,}/g) ?? [];
    if (latinStats && latinWords.length >= 2) {
      if (latinStats.frenchScore >= 2 && latinStats.frenchScore >= latinStats.englishScore) {
        return {
          code: arCode,
          name: `Mixed (${arName} + French)`,
          primaryLanguage: arName,
          languages: [arName, 'French'],
          isMixed: true,
          dialect,
        };
      }
      if (latinStats.englishScore >= 4 && latinStats.englishScore > latinStats.frenchScore) {
        return {
          code: arCode,
          name: `Mixed (${arName} + English)`,
          primaryLanguage: arName,
          languages: [arName, 'English'],
          isMixed: true,
          dialect,
        };
      }
      if (latinStats.bestScore >= 4 && latinStats.bestName !== 'Auto-Detected') {
        return {
          code: arCode,
          name: `Mixed (${arName} + ${latinStats.bestName})`,
          primaryLanguage: arName,
          languages: [arName, latinStats.bestName],
          isMixed: true,
          dialect,
        };
      }
    }

    return {
      code: arCode,
      name: arName,
      primaryLanguage: arName,
      languages: [arName],
      isMixed: false,
      dialect,
    };
  }

  if (ALGERIAN_LATIN_REGEX.test(clean)) {
    const frenchExtra = latinStats && latinStats.frenchScore >= 4;
    return {
      code: 'ar-DZ',
      name: frenchExtra ? 'Mixed (Algerian Arabic + French)' : 'Algerian Arabic',
      primaryLanguage: 'Algerian Arabic',
      languages: frenchExtra ? ['Algerian Arabic', 'French'] : ['Algerian Arabic'],
      isMixed: Boolean(frenchExtra),
      dialect: 'algerian',
    };
  }

  if (latinStats) {
    if (latinStats.frenchScore >= 4 && latinStats.englishScore >= 4) {
      const frFirst = latinStats.frenchScore >= latinStats.englishScore;
      const primary = frFirst ? 'French' : 'English';
      const secondary = frFirst ? 'English' : 'French';
      return {
        code: frFirst ? 'fr-FR' : 'en-US',
        name: `Mixed (${primary} + ${secondary})`,
        primaryLanguage: primary,
        languages: [primary, secondary],
        isMixed: true,
        dialect: null,
      };
    }

    if (latinStats.bestScore > 0) {
      return {
        code: latinStats.bestCode,
        name: latinStats.bestName,
        primaryLanguage: latinStats.bestName,
        languages: [latinStats.bestName],
        isMixed: false,
        dialect: null,
      };
    }
  }

  if (explicitHintCode && explicitHintCode !== 'auto') {
    const opt = VOICE_LANGUAGE_OPTIONS.find((o) => o.code === explicitHintCode);
    const name = opt?.label || explicitHintCode;
    return {
      code: explicitHintCode,
      name,
      primaryLanguage: name,
      languages: [name],
      isMixed: false,
      dialect: explicitHintCode === 'ar-DZ' ? 'algerian' : null,
    };
  }

  return {
    code: '',
    name: 'Auto-Detected',
    primaryLanguage: 'Auto-Detected',
    languages: [],
    isMixed: false,
    dialect: null,
  };
}

export function getVoiceOptionLabel(code: string): string {
  return VOICE_LANGUAGE_OPTIONS.find((o) => o.code === code)?.label ?? code;
}
