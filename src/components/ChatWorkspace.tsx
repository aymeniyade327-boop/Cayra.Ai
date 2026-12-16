import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { signOut, type User } from 'firebase/auth';
import {
  ArrowUp,
  Check,
  Copy,
  Edit3,
  FileText,
  ImagePlus,
  Loader2,
  LogOut,
  Menu,
  MessageSquare,
  PanelLeftClose,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { auth } from '../lib/firebase';
import {
  buildConversationTitle,
  generateFreeImage,
  streamGeminiResponse,
} from '../lib/chatApi';
import {
  createConversation,
  deleteConversationWithMessages,
  LIMITS,
  renameConversation,
  saveExchangeToConversation,
  subscribeConversations,
  subscribeMessages,
} from '../lib/firestoreService';
import {
  formatImagePreview,
  formatMessageForChatContext,
  parseGeneratedImageMessage,
  serializeGeneratedImageMessage,
} from '../lib/generatedImageFormat';
import { cacheGeneratedImage } from '../lib/imageCache';
import {
  CayraVoicePlayer,
  type VoicePlaybackState,
} from '../lib/voiceService';
import type {
  ChatMessage,
  Conversation,
  UserProfile,
} from '../types';
import { CayraLogo } from './CayraLogo';
import { GeneratedImageCard } from './GeneratedImageCard';
import { detectTextDirection, MarkdownMessage } from './MarkdownMessage';

interface ChatWorkspaceProps {
  user: User;
  profile: UserProfile;
}

function groupConversationsByDate(conversations: Conversation[]) {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 86400000;
  const startOfWeek = startOfToday - 6 * 86400000;

  const groups: { label: string; items: Conversation[] }[] = [
    { label: 'Today', items: [] },
    { label: 'Yesterday', items: [] },
    { label: 'Previous 7 days', items: [] },
    { label: 'Older', items: [] },
  ];

  for (const conv of conversations) {
    const t = conv.updatedAt.getTime();
    if (t >= startOfToday) {
      groups[0].items.push(conv);
    } else if (t >= startOfYesterday) {
      groups[1].items.push(conv);
    } else if (t >= startOfWeek) {
      groups[2].items.push(conv);
    } else {
      groups[3].items.push(conv);
    }
  }

  return groups.filter((g) => g.items.length > 0);
}

function getInitials(name: string, email: string): string {
  const src = name.trim() || email.trim() || 'U';
  const parts = src.split(/\s+/);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return src.slice(0, 2).toUpperCase();
}

function detectDirectImageRequest(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 1500) return false;

  const lower = trimmed.toLowerCase();

  // Never treat questions/analysis requests as image generation
  if (
    /^(?:what|why|how|when|where|who|explain|analyze|analyse|describe|summarize|tell me about)\b/i.test(lower) ||
    /^(?:ما|ماذا|لماذا|كيف|متى|أين|اشرح|حلل|صف|لخص)\s/.test(trimmed) ||
    /^(?:qu'est-ce|pourquoi|comment|quand|où|explique|analyse|décris|résume)\b/i.test(lower)
  ) {
    return false;
  }

  const hasExplicitVisualMediaNoun =
    /\b(?:image|picture|photo|photograph|artwork|illustration|drawing|painting|portrait|wallpaper|poster|logo|avatar|render)\b/i.test(
      lower,
    ) ||
    /(?:صورة|صور|رسمة|لوحة|شعار|خلفية|بورتريه)/.test(trimmed) ||
    /\b(?:image|photo|illustration|dessin|peinture|tableau|portrait|logo|affiche|fond d'écran|rendu)\b/i.test(
      lower,
    );

  // Exclude code/text/document generation only when no explicit visual media noun is requested
  if (
    !hasExplicitVisualMediaNoun &&
    (/\b(code|script|function|component|app|website|program|algorithm|sql|query|table|list|summary|essay|story|poem|article|email|letter|plan|outline|report|resume|cv|equation|formula|conclusion|attention)\b/.test(
      lower,
    ) ||
      /(كود|برنامج|تطبيق|موقع|دالة|جدول|قائمة|ملخص|مقال|قصة|قصيدة|رسالة|بريد|خطة|تقرير|معادلة)/.test(
        trimmed,
      ))
  ) {
    return false;
  }

  // English direct image generation requests
  if (
    /^(?:please\s+|can you\s+|could you\s+|would you\s+|i want(?:\s+you\s+to)?\s+|i need\s+|help me\s+|let'?s\s+)?(?:generate|create|make|draw|paint|sketch|render|design|illustrate|produce|show me|give me)\s+(?:me\s+)?(?:a|an|the)?\s*(?:new\s+|custom\s+|realistic\s+|modern\s+|minimalist\s+|futuristic\s+|beautiful\s+|cute\s+|cool\s+|epic\s+|professional\s+|3d\s+|2d\s+|anime\s+|cartoon\s+)?(?:image|picture|photo|photograph|artwork|art|illustration|drawing|painting|portrait|wallpaper|poster|logo|icon|avatar|character|scene|landscape|render|car|building|house)(?:\b|$)/i.test(
      trimmed,
    ) ||
    /^(?:please\s+|can you\s+|could you\s+)?(?:draw|paint|sketch|illustrate|render)\s+(?:me\s+)?(?:a|an|the)?\s*\S+/i.test(
      trimmed,
    ) ||
    /^(?:i want|i need|give me|show me)\s+(?:an?\s+)?(?:image|picture|photo|illustration|drawing|logo)\b/i.test(
      trimmed,
    )
  ) {
    return true;
  }

  // Arabic direct image generation requests
  if (
    /^(?:من فضلك\s+|لو سمحت\s+|ممكن\s+|هل يمكنك\s+|أريد\s+|اريد\s+|ابغى\s+|ابي\s+|عايز\s+|هات\s+)?(?:أنشئ|انشئ|اصنع|ولّد|ولد|توليد|إنشاء|انشاء|ارسم|صمم|أصنع|أرسم|اعمل|أعطني|اعطني)?\s*(?:لي\s+)?(?:صورة|صور|رسمة|رسم|لوحة|شعار|تصميم|شخصية|مشهد|منظر|خلفية|بورتريه)(?:\s|$)/.test(
      trimmed,
    ) ||
    /^(?:من فضلك\s+|ممكن\s+)?(?:ارسم|صمم)\s+(?:لي\s+)?\S+/.test(trimmed)
  ) {
    return true;
  }

  // French direct image generation requests
  if (
    /^(?:s'il te pla[îi]t\s+|peux-tu\s+|pourrais-tu\s+|je veux(?:\s+que tu)?\s+|je voudrais\s+|veuillez\s+)?(?:g[ée]n[èe]re|g[ée]n[ée]rer|cr[ée]e|cr[ée]er|fais|faire|dessine|dessiner|peins|peindre|con[çc]ois|concevoir|illustre|illustrer|donne-moi|montre-moi)?\s*(?:moi\s+)?(?:une?|le|la|du|des)?\s*(?:nouvelle?\s+|belle?\s+|jolie?\s+|petite?\s+|superbe?\s+)?(?:image|photo|illustration|dessin|peinture|tableau|portrait|logo|ic[ôo]ne|fond d'[ée]cran|affiche|sc[èe]ne|paysage|personnage|rendu)(?:\b|$)/i.test(
      trimmed,
    ) ||
    /^(?:s'il te pla[îi]t\s+|peux-tu\s+)?(?:dessine|dessiner|peins|peindre)\s+(?:moi\s+)?\S+/i.test(
      trimmed,
    )
  ) {
    return true;
  }

  return false;
}

export function ChatWorkspace({
  user,
  profile,
}: ChatWorkspaceProps) {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [conversationsLoading, setConversationsLoading] = useState(true);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);

  const [inputText, setInputText] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  // Streaming, image generation & pending exchange state
  const [isStreaming, setIsStreaming] = useState(false);
  const [isGeneratingImage, setIsGeneratingImage] = useState(false);
  const [isImageMode, setIsImageMode] = useState(false);
  const [pendingUserText, setPendingUserText] = useState<string | null>(null);
  const [streamingAssistantText, setStreamingAssistantText] = useState('');
  const [chatError, setChatError] = useState<string | null>(null);
  const [lastFailedPrompt, setLastFailedPrompt] = useState<string | null>(null);
  const [lastFailedAction, setLastFailedAction] = useState<'chat' | 'image'>('chat');
  const [lastFailedAttachment, setLastFailedAttachment] = useState<{ mimeType: string; data: string } | null>(null);

  // Sidebar & Rename / Delete states
  const [isDesktopSidebarOpen, setIsDesktopSidebarOpen] = useState(true);
  const [isMobileDrawerOpen, setIsMobileDrawerOpen] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);
  const [avatarFailed, setAvatarFailed] = useState(false);

  // Composer "+" menu & attachment state
  const [isPlusMenuOpen, setIsPlusMenuOpen] = useState(false);
  const [pendingAttachment, setPendingAttachment] = useState<
    | { kind: 'image'; name: string; mimeType: string; data: string; previewUrl: string }
    | { kind: 'text'; name: string; content: string }
    | null
  >(null);

  // TTS playback state
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [playbackState, setPlaybackState] = useState<VoicePlaybackState>('idle');

  const abortControllerRef = useRef<AbortController | null>(null);
  const isSubmittingRef = useRef(false);
  const liveImageUrlsRef = useRef<Record<string, string>>({});
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const plusMenuRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const voicePlayerRef = useRef<CayraVoicePlayer | null>(null);
  const isBusy = isStreaming || isGeneratingImage;

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeConversationId) ?? null,
    [conversations, activeConversationId],
  );

  // Subscribe to user's private conversation history
  useEffect(() => {
    setConversationsLoading(true);
    const unsubscribe = subscribeConversations(
      user.uid,
      (list) => {
        setConversations(list);
        setConversationsLoading(false);
      },
      (err) => {
        console.error(err);
        setConversationsLoading(false);
        setChatError('Unable to load conversation history. Please refresh.');
      },
    );
    return unsubscribe;
  }, [user.uid]);

  // Subscribe to active conversation's messages
  useEffect(() => {
    if (!activeConversationId) {
      setMessages([]);
      setMessagesLoading(false);
      return;
    }

    setMessagesLoading(true);
    const unsubscribe = subscribeMessages(
      user.uid,
      activeConversationId,
      (list) => {
        setMessages(list);
        setMessagesLoading(false);
      },
      (err) => {
        console.error(err);
        setMessagesLoading(false);
        setChatError('Unable to load messages for this conversation.');
      },
    );
    return unsubscribe;
  }, [user.uid, activeConversationId]);

  // Auto-scroll to bottom when messages or stream updates (instant during streaming to prevent animation lag)
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({
      behavior: isBusy ? 'auto' : 'smooth',
      block: 'end',
    });
  }, [messages.length, pendingUserText, streamingAssistantText, isBusy]);

  // Initialize shared voice output player and clean up on unmount
  useEffect(() => {
    const player = new CayraVoicePlayer((id, state) => {
      setSpeakingMessageId(id);
      setPlaybackState(state);
    });
    voicePlayerRef.current = player;

    return () => {
      abortControllerRef.current?.abort();
      player.stop();
    };
  }, []);

  // Auto-resize composer textarea cleanly
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [inputText]);

  // Close "+" menu on outside click or Escape
  useEffect(() => {
    if (!isPlusMenuOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (plusMenuRef.current && !plusMenuRef.current.contains(event.target as Node)) {
        setIsPlusMenuOpen(false);
      }
    };
    const handleEsc = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsPlusMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [isPlusMenuOpen]);

  const filteredConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        c.lastMessagePreview.toLowerCase().includes(q),
    );
  }, [conversations, searchQuery]);

  const groupedConversations = useMemo(
    () => groupConversationsByDate(filteredConversations),
    [filteredConversations],
  );

  const stopVoicePlayback = () => {
    voicePlayerRef.current?.stop();
  };

  const handleNewChat = () => {
    if (isBusy) {
      abortControllerRef.current?.abort();
      setIsStreaming(false);
      setIsGeneratingImage(false);
    }
    stopVoicePlayback();
    setActiveConversationId(null);
    setMessages([]);
    setPendingUserText(null);
    setStreamingAssistantText('');
    setChatError(null);
    setLastFailedPrompt(null);
    setIsImageMode(false);
    setIsMobileDrawerOpen(false);
    window.setTimeout(() => textareaRef.current?.focus(), 60);
  };

  const handleSelectConversation = (convId: string) => {
    if (convId === activeConversationId) {
      setIsMobileDrawerOpen(false);
      return;
    }
    if (isBusy) {
      abortControllerRef.current?.abort();
      setIsStreaming(false);
      setIsGeneratingImage(false);
    }
    stopVoicePlayback();
    setActiveConversationId(convId);
    setPendingUserText(null);
    setStreamingAssistantText('');
    setChatError(null);
    setLastFailedPrompt(null);
    setIsImageMode(false);
    setIsMobileDrawerOpen(false);
  };

  const handleStartRename = (conv: Conversation) => {
    setRenamingId(conv.id);
    setRenameValue(conv.title);
    setDeletingId(null);
  };

  const handleSaveRename = async (convId: string) => {
    const trimmed = renameValue.trim();
    setRenamingId(null);
    if (!trimmed) return;
    const target = conversations.find((c) => c.id === convId);
    if (target && target.title === trimmed) return;
    try {
      await renameConversation(convId, trimmed);
    } catch {
      setChatError('Could not rename conversation. Please try again.');
    }
  };

  const handleConfirmDelete = async (convId: string) => {
    if (isDeleting) return;
    setIsDeleting(true);
    try {
      await deleteConversationWithMessages(user.uid, convId);
      if (activeConversationId === convId) {
        setActiveConversationId(null);
        setMessages([]);
      }
      setDeletingId(null);
    } catch {
      setChatError('Could not delete conversation. Please try again.');
    } finally {
      setIsDeleting(false);
    }
  };

  const handleCopyMessage = async (id: string, content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedMessageId(id);
      window.setTimeout(() => {
        setCopiedMessageId((prev) => (prev === id ? null : prev));
      }, 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleStopStreaming = () => {
    abortControllerRef.current?.abort();
  };

  const handleFileSelected = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    setIsPlusMenuOpen(false);
    if (!file) return;

    setChatError(null);
    const allowedImages = new Set(['image/png', 'image/jpeg', 'image/webp']);
    if (allowedImages.has(file.type)) {
      if (file.size > 3.5 * 1024 * 1024) {
        setChatError('Please choose an image smaller than 3.5 MB.');
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const result = typeof reader.result === 'string' ? reader.result : '';
        const commaIdx = result.indexOf(',');
        if (commaIdx === -1) return;
        const base64 = result.slice(commaIdx + 1);
        setPendingAttachment({
          kind: 'image',
          name: file.name,
          mimeType: file.type,
          data: base64,
          previewUrl: result,
        });
      };
      reader.readAsDataURL(file);
      return;
    }

    // Text / code / markdown / CSV document
    if (file.size > 250 * 1024) {
      setChatError('Text files must be under 250 KB.');
      return;
    }
    try {
      const text = await file.text();
      if (!text.trim()) {
        setChatError('The selected file is empty.');
        return;
      }
      setPendingAttachment({
        kind: 'text',
        name: file.name,
        content: text.slice(0, 40000),
      });
    } catch {
      setChatError('Could not read the selected file.');
    }
  };

  const handleGenerateImage = async (
    rawPrompt?: string,
    attachmentOverride?: { mimeType: string; data: string } | null,
  ) => {
    const activeImageAttachment =
      attachmentOverride !== undefined
        ? attachmentOverride
        : !rawPrompt && pendingAttachment?.kind === 'image'
          ? { mimeType: pendingAttachment.mimeType, data: pendingAttachment.data }
          : null;

    const prompt = (rawPrompt ?? inputText).trim() || (activeImageAttachment ? 'Enhance and reimagine this image' : '');
    if (!prompt || isBusy || isSubmittingRef.current) return;

    if (prompt.length > 1500) {
      setChatError('Please keep image descriptions under 1,500 characters.');
      return;
    }

    isSubmittingRef.current = true;
    if (!rawPrompt) {
      setInputText('');
      setPendingAttachment(null);
      setIsImageMode(false);
    }
    setChatError(null);
    setLastFailedPrompt(null);
    setLastFailedAttachment(null);
    setLastFailedAction('image');
    setPendingUserText(prompt);
    setIsGeneratingImage(true);

    const controller = new AbortController();
    abortControllerRef.current = controller;

    let targetConversationId = activeConversationId;
    let isBrandNewChat = false;

    try {
      const result = await generateFreeImage({
        prompt,
        attachment: activeImageAttachment,
        signal: controller.signal,
      });

      liveImageUrlsRef.current[result.imageId] = result.imageDataUrl;
      void cacheGeneratedImage(result.imageId, result.imageDataUrl);

      if (!targetConversationId) {
        isBrandNewChat = true;
        const initialTitle = buildConversationTitle(prompt);
        targetConversationId = await createConversation(user.uid, initialTitle, 'auto');
        setActiveConversationId(targetConversationId);
      }

      const finalTitle =
        isBrandNewChat || messages.length === 0
          ? buildConversationTitle(prompt)
          : (activeConversation?.title ?? buildConversationTitle(prompt));

      const assistantPayload = serializeGeneratedImageMessage({
        id: result.imageId,
        prompt: result.prompt,
        seed: result.seed,
        mimeType: result.mimeType,
        language: result.language,
      });

      await saveExchangeToConversation({
        uid: user.uid,
        conversationId: targetConversationId,
        userText: prompt,
        assistantText: assistantPayload,
        title: finalTitle,
        language: 'auto',
        nextMessageCount: (activeConversation?.messageCount ?? messages.length) + 2,
        previewOverride: formatImagePreview(result.prompt, result.language),
      });

      setPendingUserText(null);
    } catch (err: unknown) {
      const isAbort = err instanceof DOMException && err.name === 'AbortError';
      if (isAbort) {
        setPendingUserText(null);
      } else {
        const msg =
          err instanceof Error
            ? err.message
            : 'Unable to generate image right now. Please try again.';
        setChatError(msg);
        setLastFailedPrompt(prompt);
        setLastFailedAttachment(activeImageAttachment);
        setLastFailedAction('image');
        setPendingUserText(null);
      }
    } finally {
      isSubmittingRef.current = false;
      setIsGeneratingImage(false);
      abortControllerRef.current = null;
    }
  };

  const handleGenerateImageButtonClick = () => {
    if (isBusy || isSubmittingRef.current) return;
    if (inputText.trim() || pendingAttachment?.kind === 'image') {
      void handleGenerateImage();
      return;
    }
    setIsImageMode((prev) => !prev);
    window.setTimeout(() => textareaRef.current?.focus(), 40);
  };

  const sendMessage = async (
    rawPrompt?: string,
    retryImageAttachment?: { mimeType: string; data: string } | null,
  ) => {
    if (isBusy || isSubmittingRef.current) return;

    if (!rawPrompt && isImageMode && (!pendingAttachment || pendingAttachment.kind === 'image')) {
      await handleGenerateImage();
      return;
    }

    const typedPrompt = (rawPrompt ?? inputText).trim();
    const activeAttachment = rawPrompt ? null : pendingAttachment;

    if (!typedPrompt && !activeAttachment && !retryImageAttachment) return;

    // Support image editing directly when user attaches an image and explicitly asks to edit/restyle it
    const isImageEditRequest =
      activeAttachment?.kind === 'image' &&
      /\b(edit|modify|change|transform|restyle|turn into|make it|add|remove|replace|convert)\b|(?:\b(?:modifie|change|transforme|ajoute|retire)\b)|(?:عدّل|عدل|غيّر|غير|حوّل|حول|أضف|اضف|احذف|اجعل)/i.test(
        typedPrompt,
      );
    if (isImageEditRequest && activeAttachment?.kind === 'image') {
      await handleGenerateImage(undefined, {
        mimeType: activeAttachment.mimeType,
        data: activeAttachment.data,
      });
      return;
    }

    // If user typed a direct image request in normal chat (with no file/image attachment), generate the image directly
    if (!activeAttachment && !retryImageAttachment && (!rawPrompt || lastFailedAction === 'image') && detectDirectImageRequest(typedPrompt)) {
      if (!rawPrompt) {
        setInputText('');
      }
      await handleGenerateImage(typedPrompt);
      return;
    }

    let prompt = typedPrompt;
    let imagePayload: { mimeType: string; data: string } | null = retryImageAttachment ?? null;

    if (activeAttachment?.kind === 'text') {
      const fileSection = `[Attached file: ${activeAttachment.name}]\n\`\`\`\n${activeAttachment.content}\n\`\`\``;
      const prevText = messages[messages.length - 1]?.content ?? '';
      const isArabicConv = detectTextDirection(prevText) === 'rtl';
      const isFrenchConv = /[àâäéèêëïîôöùûüÿçœæ]|\b(bonjour|merci|explique|analyser)\b/i.test(prevText);
      const defaultFilePrompt = isArabicConv
        ? 'يرجى تحليل هذا الملف بالتفصيل:'
        : isFrenchConv
          ? 'Veuillez analyser ce fichier en détail :'
          : 'Analyze this file:';
      prompt = typedPrompt ? `${typedPrompt}\n\n${fileSection}` : `${defaultFilePrompt}\n\n${fileSection}`;
    } else if (activeAttachment?.kind === 'image') {
      imagePayload = { mimeType: activeAttachment.mimeType, data: activeAttachment.data };
      const imageNote = `[Attached image: ${activeAttachment.name}]`;
      const prevText = messages[messages.length - 1]?.content ?? '';
      const isArabicConv = detectTextDirection(prevText) === 'rtl';
      const isFrenchConv = /[àâäéèêëïîôöùûüÿçœæ]|\b(bonjour|merci|explique|analyser)\b/i.test(prevText);
      const defaultImagePrompt = isArabicConv
        ? 'يرجى تحليل هذه الصورة بالتفصيل.'
        : isFrenchConv
          ? 'Veuillez analyser cette image en détail.'
          : 'Please analyze this image in detail.';
      prompt = typedPrompt ? `${imageNote}\n\n${typedPrompt}` : `${imageNote}\n\n${defaultImagePrompt}`;
    }

    if (prompt.length > LIMITS.MAX_MESSAGE) {
      setChatError(
        `Your prompt is ${prompt.length.toLocaleString()} characters. Please keep prompts under ${LIMITS.MAX_MESSAGE.toLocaleString()} characters.`,
      );
      return;
    }

    isSubmittingRef.current = true;

    if (!rawPrompt) {
      setInputText('');
      setPendingAttachment(null);
    }
    setChatError(null);
    setLastFailedPrompt(null);
    setLastFailedAttachment(null);
    setLastFailedAction('chat');
    setPendingUserText(prompt);
    setStreamingAssistantText('');
    setIsStreaming(true);

    const controller = new AbortController();
    abortControllerRef.current = controller;

    let targetConversationId = activeConversationId;
    let isBrandNewChat = false;
    let accumulated = '';

    try {
      const historyForApi = [
        ...messages.map((m) => ({
          role: m.role,
          content: formatMessageForChatContext(m.content),
        })),
        { role: 'user' as const, content: prompt },
      ];

      const fullReply = await streamGeminiResponse({
        messages: historyForApi,
        language: 'auto',
        attachment: imagePayload,
        signal: controller.signal,
        onChunk: (delta) => {
          accumulated += delta;
          setStreamingAssistantText(accumulated);
        },
      });

      if (!targetConversationId) {
        isBrandNewChat = true;
        const initialTitle = buildConversationTitle(typedPrompt || activeAttachment?.name || prompt);
        targetConversationId = await createConversation(user.uid, initialTitle, 'auto');
        setActiveConversationId(targetConversationId);
      }

      const finalTitle =
        isBrandNewChat || messages.length === 0
          ? buildConversationTitle(typedPrompt || activeAttachment?.name || prompt)
          : (activeConversation?.title ?? buildConversationTitle(prompt));

      const nextCount = (activeConversation?.messageCount ?? messages.length) + 2;

      await saveExchangeToConversation({
        uid: user.uid,
        conversationId: targetConversationId,
        userText: prompt,
        assistantText: fullReply,
        title: finalTitle,
        language: 'auto',
        nextMessageCount: nextCount,
      });

      setPendingUserText(null);
      setStreamingAssistantText('');
    } catch (err: unknown) {
      const isAbort =
        err instanceof DOMException && err.name === 'AbortError';

      if (isAbort) {
        if (accumulated.trim()) {
          try {
            if (!targetConversationId) {
              const initialTitle = buildConversationTitle(typedPrompt || activeAttachment?.name || prompt);
              targetConversationId = await createConversation(user.uid, initialTitle, 'auto');
              setActiveConversationId(targetConversationId);
            }
            const partialTitle =
              activeConversation?.title ?? buildConversationTitle(typedPrompt || activeAttachment?.name || prompt);
            await saveExchangeToConversation({
              uid: user.uid,
              conversationId: targetConversationId,
              userText: prompt,
              assistantText: accumulated.trim(),
              title: partialTitle,
              language: 'auto',
              nextMessageCount: (activeConversation?.messageCount ?? messages.length) + 2,
            });
          } catch {
            // Ignore secondary save failure on manual abort
          }
        }
        setPendingUserText(null);
        setStreamingAssistantText('');
      } else {
        const msg =
          err instanceof Error
            ? err.message
            : 'Unable to reach Cayra.Ai right now. Please try again.';
        setChatError(msg);
        setLastFailedPrompt(prompt);
        setLastFailedAttachment(imagePayload);
        setPendingUserText(null);
        setStreamingAssistantText('');
      }
    } finally {
      isSubmittingRef.current = false;
      setIsStreaming(false);
      abortControllerRef.current = null;
    }
  };

  const handleSpeakMessage = (msgId: string, content: string) => {
    setChatError(null);
    void voicePlayerRef.current?.speak({
      id: msgId,
      rawText: content,
      onError: (errMsg) => setChatError(errMsg),
    });
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void sendMessage();
    }
  };

  const handleSignOut = async () => {
    abortControllerRef.current?.abort();
    stopVoicePlayback();
    try {
      await signOut(auth);
    } catch (err) {
      console.error('Sign out error:', err);
    }
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#f5f8ff] border-r border-blue-100 select-none">
      {/* Sidebar Brand & Collapse */}
      <div className="px-4 py-4 flex items-center justify-between gap-2 border-b border-blue-100/80">
        <button
          type="button"
          onClick={handleNewChat}
          className="flex items-center gap-2.5 text-left cursor-pointer"
        >
          <CayraLogo size={30} />
          <span className="text-base font-bold tracking-tight text-slate-950 whitespace-nowrap">
            Cayra<span className="text-blue-600">.Ai</span>
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            setIsDesktopSidebarOpen(false);
            setIsMobileDrawerOpen(false);
          }}
          aria-label="Close sidebar"
          className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-blue-100/60 transition-colors cursor-pointer"
        >
          <PanelLeftClose className="w-4 h-4 hidden lg:block" />
          <X className="w-4 h-4 lg:hidden" />
        </button>
      </div>

      {/* New Chat Black CTA + Search */}
      <div className="p-3.5 space-y-2.5">
        <button
          type="button"
          onClick={handleNewChat}
          className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-neutral-950 text-white text-sm font-medium hover:bg-neutral-800 active:scale-[0.99] transition-all cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>New chat</span>
        </button>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search conversations..."
            aria-label="Search conversations"
            className="w-full pl-8 pr-3 py-2 text-xs bg-white border border-blue-100 rounded-lg text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-blue-400"
          />
        </div>
      </div>

      {/* Conversation History List */}
      <div className="flex-1 overflow-y-auto bm-scroll px-2.5 pb-4 space-y-5">
        {conversationsLoading ? (
          <div className="px-2 space-y-2.5 pt-2">
            {[1, 2, 3, 4].map((item) => (
              <div key={item} className="h-11 rounded-lg bg-blue-100/50 animate-pulse" />
            ))}
          </div>
        ) : groupedConversations.length === 0 ? (
          <div className="px-3 py-8 text-center">
            <MessageSquare className="w-6 h-6 text-blue-300 mx-auto mb-2" />
            <p className="text-xs font-medium text-slate-600">
              {searchQuery ? 'No matching chats found' : 'No saved conversations yet'}
            </p>
            <p className="text-[11px] text-slate-400 mt-1">
              {searchQuery
                ? 'Try a different search keyword'
                : 'Start a conversation to save it here'}
            </p>
          </div>
        ) : (
          groupedConversations.map((group) => (
            <div key={group.label} className="space-y-1">
              <p className="px-2.5 pb-1 text-[11px] font-semibold text-slate-400">
                {group.label}
              </p>
              {group.items.map((conv) => {
                const isActive = conv.id === activeConversationId;
                const isRenaming = renamingId === conv.id;
                const isConfirmingDelete = deletingId === conv.id;

                return (
                  <div
                    key={conv.id}
                    className={`group relative rounded-xl transition-colors ${
                      isActive
                        ? 'bg-white border border-blue-200 shadow-xs'
                        : 'hover:bg-white/80 border border-transparent'
                    }`}
                  >
                    {isRenaming ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          void handleSaveRename(conv.id);
                        }}
                        className="flex items-center gap-1.5 p-2"
                      >
                        <input
                          type="text"
                          autoFocus
                          maxLength={LIMITS.MAX_TITLE}
                          value={renameValue}
                          onChange={(e) => setRenameValue(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') setRenamingId(null);
                          }}
                          className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-blue-50/50 border border-blue-300 rounded-lg text-slate-900 focus:outline-none"
                          aria-label="Conversation title"
                        />
                        <button
                          type="submit"
                          aria-label="Save title"
                          className="p-1.5 rounded-lg bg-neutral-950 text-white hover:bg-neutral-800 cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setRenamingId(null)}
                          aria-label="Cancel rename"
                          className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </form>
                    ) : isConfirmingDelete ? (
                      <div className="p-2.5 space-y-2">
                        <p className="text-xs font-medium text-slate-800 truncate">
                          Delete &ldquo;{conv.title}&rdquo;?
                        </p>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={isDeleting}
                            onClick={() => void handleConfirmDelete(conv.id)}
                            className="flex-1 px-2.5 py-1.5 rounded-lg bg-neutral-950 text-white text-[11px] font-medium hover:bg-neutral-800 disabled:opacity-60 cursor-pointer"
                          >
                            {isDeleting ? 'Deleting...' : 'Delete'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeletingId(null)}
                            className="flex-1 px-2.5 py-1.5 rounded-lg bg-slate-100 text-slate-700 text-[11px] font-medium hover:bg-slate-200 cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center">
                        <button
                          type="button"
                          onClick={() => handleSelectConversation(conv.id)}
                          className="flex-1 min-w-0 text-left px-3 py-2.5 cursor-pointer"
                        >
                          <p
                            dir={detectTextDirection(conv.title)}
                            className={`text-xs font-medium truncate ${
                              isActive ? 'text-blue-700' : 'text-slate-800'
                            }`}
                          >
                            {conv.title}
                          </p>
                          <p className="text-[11px] text-slate-400 truncate mt-0.5 tabular-nums">
                            {conv.messageCount} {conv.messageCount === 1 ? 'message' : 'messages'}
                          </p>
                        </button>

                        <div
                          className={`flex items-center gap-0.5 pr-1.5 transition-opacity ${
                            isActive
                              ? 'opacity-100'
                              : 'opacity-100 lg:opacity-0 lg:group-hover:opacity-100 lg:group-focus-within:opacity-100'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleStartRename(conv);
                            }}
                            aria-label={`Rename ${conv.title}`}
                            title="Rename chat"
                            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-800 hover:bg-slate-100 transition-colors cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setDeletingId(conv.id);
                              setRenamingId(null);
                            }}
                            aria-label={`Delete ${conv.title}`}
                            title="Delete chat"
                            className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ))
        )}
      </div>

      {/* Signed-In Google User Footer */}
      <div className="p-3.5 border-t border-blue-100 bg-white/70 flex items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          {profile.photoURL && !avatarFailed ? (
            <img
              src={profile.photoURL}
              alt={profile.displayName || 'User avatar'}
              referrerPolicy="no-referrer"
              onError={() => setAvatarFailed(true)}
              className="w-8 h-8 rounded-full object-cover border border-blue-100 shrink-0"
            />
          ) : (
            <div className="w-8 h-8 rounded-full bg-blue-600 text-white text-xs font-semibold flex items-center justify-center shrink-0">
              {getInitials(profile.displayName, profile.email)}
            </div>
          )}
          <div className="min-w-0">
            <p className="text-xs font-semibold text-slate-900 truncate">
              {profile.displayName || 'Google User'}
            </p>
            <p className="text-[11px] text-slate-500 truncate">{profile.email}</p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleSignOut}
          title="Sign out"
          aria-label="Sign out"
          className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors shrink-0 cursor-pointer"
        >
          <LogOut className="w-4 h-4" />
        </button>
      </div>
    </div>
  );

  return (
    <div className="h-screen h-dvh w-full bg-white flex overflow-hidden">
      {/* Desktop Sidebar */}
      {isDesktopSidebarOpen && (
        <aside className="hidden lg:block w-72 shrink-0 h-full">
          {sidebarContent}
        </aside>
      )}

      {/* Mobile Slide-Over Sidebar */}
      {isMobileDrawerOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/35 backdrop-blur-[1px]"
            onClick={() => setIsMobileDrawerOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-72 max-w-[85vw] h-full shadow-xl">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Chat Area */}
      <div className="flex-1 min-w-0 flex flex-col h-full bg-white">
        {/* Top Bar */}
        <header className="px-4 sm:px-6 py-3 border-b border-slate-100 flex items-center justify-between gap-4 bg-white shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setIsMobileDrawerOpen(true)}
              aria-label="Open menu"
              className="lg:hidden p-2 rounded-lg text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>

            <button
              type="button"
              onClick={() => setIsDesktopSidebarOpen((prev) => !prev)}
              aria-label={isDesktopSidebarOpen ? 'Close menu' : 'Open menu'}
              aria-expanded={isDesktopSidebarOpen}
              className="hidden lg:flex p-2 rounded-lg text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>

            <button
              type="button"
              onClick={handleNewChat}
              className="flex items-center gap-2 min-w-0 cursor-pointer"
            >
              {!isDesktopSidebarOpen && (
                <CayraLogo size={26} className="hidden lg:block shrink-0" />
              )}
              <span className="text-sm font-bold tracking-tight text-slate-950 whitespace-nowrap">
                Cayra<span className="text-blue-600">.Ai</span>
              </span>
            </button>
          </div>
        </header>

        {/* Scrollable Message Viewport */}
        <main className="flex-1 overflow-y-auto bm-scroll px-4 sm:px-6">
          <div className="max-w-3xl mx-auto py-4 sm:py-6">
            {messagesLoading ? (
              <div className="space-y-6 pt-6">
                <div className="h-14 w-3/4 ml-auto rounded-2xl bg-blue-50 animate-pulse" />
                <div className="h-28 w-full rounded-2xl bg-slate-100 animate-pulse" />
              </div>
            ) : messages.length === 0 && !pendingUserText ? (
              /* Welcome / New Chat Empty State */
              <div className="min-h-[55vh] flex items-center justify-center py-8">
                <div className="text-center space-y-2.5 max-w-xl mx-auto">
                  <div className="flex justify-center mb-3">
                    <CayraLogo size={46} />
                  </div>
                  <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-950 [text-wrap:balance]">
                    How can Cayra.Ai help you today?
                  </h2>
                  <p className="text-sm sm:text-base text-slate-500 leading-relaxed">
                    Ask questions in English, Arabic, or French. Your chats are saved privately to your account.
                  </p>
                </div>
              </div>
            ) : (
              /* Persisted Messages + Live Streaming Turn */
              <div className="space-y-7 pb-4">
                {messages.map((msg) => {
                  const isUser = msg.role === 'user';
                  const dir = detectTextDirection(msg.content);
                  const isCopied = copiedMessageId === msg.id;

                  if (isUser) {
                    return (
                      <div key={msg.id} className="flex justify-end">
                        <div className="group max-w-[88%] sm:max-w-[80%] space-y-1.5">
                          <div
                            dir={dir}
                            className="bg-blue-50 border border-blue-100 text-slate-900 rounded-2xl px-5 py-3.5 text-[15px] leading-relaxed whitespace-pre-wrap break-words"
                          >
                            {msg.content}
                          </div>
                          <div className="flex justify-end opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                            <button
                              type="button"
                              onClick={() => void handleCopyMessage(msg.id, msg.content)}
                              className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-slate-700 px-2 py-0.5 rounded-md cursor-pointer"
                            >
                              {isCopied ? (
                                <>
                                  <Check className="w-3 h-3 text-blue-600" />
                                  <span className="text-blue-600">Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3 h-3" />
                                  <span>Copy</span>
                                </>
                              )}
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  }

                  const imageMeta = parseGeneratedImageMessage(msg.content);

                  return (
                    <div key={msg.id} className="flex items-start gap-3.5">
                      <div className="mt-1 shrink-0">
                        <CayraLogo size={28} />
                      </div>
                      <div className="flex-1 min-w-0 space-y-2.5">
                        {imageMeta ? (
                          <GeneratedImageCard
                            meta={imageMeta}
                            initialDataUrl={liveImageUrlsRef.current[imageMeta.id]}
                            disabled={isBusy}
                            onRegenerate={(promptToRetry) => void handleGenerateImage(promptToRetry)}
                          />
                        ) : (
                          <>
                            <MarkdownMessage content={msg.content} />
                            <div className="flex flex-wrap items-center gap-2 pt-1">
                              <button
                                type="button"
                                onClick={() => void handleCopyMessage(msg.id, msg.content)}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-600 hover:text-slate-950 hover:border-slate-300 transition-colors cursor-pointer"
                              >
                                {isCopied ? (
                                  <>
                                    <Check className="w-3.5 h-3.5 text-blue-600" />
                                    <span className="text-blue-700">Copied</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy className="w-3.5 h-3.5" />
                                    <span>Copy response</span>
                                  </>
                                )}
                              </button>

                              {speakingMessageId === msg.id ? (
                                <>
                                  {playbackState === 'loading' ? (
                                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-blue-200 bg-blue-50 text-xs font-medium text-blue-700">
                                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                      <span>Preparing audio...</span>
                                    </span>
                                  ) : playbackState === 'paused' ? (
                                    <button
                                      type="button"
                                      onClick={() => voicePlayerRef.current?.resume()}
                                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-neutral-950 text-white text-xs font-medium hover:bg-neutral-800 transition-colors cursor-pointer"
                                    >
                                      <Play className="w-3.5 h-3.5 fill-current" />
                                      <span>Resume</span>
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => voicePlayerRef.current?.pause()}
                                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-neutral-950 text-white text-xs font-medium hover:bg-neutral-800 transition-colors cursor-pointer"
                                    >
                                      <Pause className="w-3.5 h-3.5" />
                                      <span>Pause</span>
                                    </button>
                                  )}

                                  <button
                                    type="button"
                                    onClick={() => voicePlayerRef.current?.stop()}
                                    aria-label="Stop reading response"
                                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-600 hover:text-slate-950 hover:border-slate-300 transition-colors cursor-pointer"
                                  >
                                    <Square className="w-3 h-3 fill-current" />
                                    <span>Stop</span>
                                  </button>
                                </>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => handleSpeakMessage(msg.id, msg.content)}
                                  aria-label="Listen to response"
                                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-600 hover:text-blue-700 hover:border-blue-300 hover:bg-blue-50/50 transition-colors cursor-pointer"
                                >
                                  <Volume2 className="w-3.5 h-3.5" />
                                  <span>Listen</span>
                                </button>
                              )}
                            </div>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}

                {/* Optimistic Pending User Prompt */}
                {pendingUserText && (
                  <div className="flex justify-end">
                    <div
                      dir={detectTextDirection(pendingUserText)}
                      className="max-w-[88%] sm:max-w-[80%] bg-blue-50 border border-blue-100 text-slate-900 rounded-2xl px-5 py-3.5 text-[15px] leading-relaxed whitespace-pre-wrap break-words"
                    >
                      {pendingUserText}
                    </div>
                  </div>
                )}

                {/* Active Streaming Assistant Response */}
                {isStreaming && (
                  <div className="flex items-start gap-3.5">
                    <div className="mt-1 shrink-0">
                      <CayraLogo size={28} />
                    </div>
                    <div className="flex-1 min-w-0">
                      {streamingAssistantText ? (
                        <div className="space-y-1.5">
                          <MarkdownMessage content={streamingAssistantText} />
                          <span
                            aria-hidden="true"
                            className="inline-block w-2 h-2 rounded-full bg-blue-600 animate-pulse"
                          />
                        </div>
                      ) : (
                        <div
                          role="status"
                          aria-label="Generating response"
                          className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-2xl bg-blue-50/70 border border-blue-100"
                        >
                          <span className="w-1.5 h-1.5 rounded-full bg-blue-600 animate-bounce [animation-delay:-0.3s]" />
                          <span className="w-1.5 h-1.5 rounded-full bg-blue-600 animate-bounce [animation-delay:-0.15s]" />
                          <span className="w-1.5 h-1.5 rounded-full bg-blue-600 animate-bounce" />
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Active Image Generation Loading Card */}
                {isGeneratingImage && (
                  <div className="flex items-start gap-3.5">
                    <div className="mt-1 shrink-0">
                      <CayraLogo size={28} />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div
                        role="status"
                        aria-label="Generating image"
                        className="max-w-md rounded-2xl border border-blue-100 bg-gradient-to-br from-blue-50/80 via-white to-blue-50/60 p-6 flex flex-col items-center justify-center gap-3 aspect-square"
                      >
                        <div className="w-11 h-11 rounded-2xl bg-blue-600/10 border border-blue-200 flex items-center justify-center">
                          <Sparkles className="w-5 h-5 text-blue-600 animate-pulse" />
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span className="w-1.5 h-1.5 rounded-full bg-blue-600 animate-bounce [animation-delay:-0.3s]" />
                          <span className="w-1.5 h-1.5 rounded-full bg-blue-600 animate-bounce [animation-delay:-0.15s]" />
                          <span className="w-1.5 h-1.5 rounded-full bg-blue-600 animate-bounce" />
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* Real Error Banner with Retry */}
                {chatError && (
                  <div
                    role="alert"
                    className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <p dir={detectTextDirection(chatError)} className="text-xs sm:text-sm text-red-800">
                      {chatError}
                    </p>
                    {lastFailedPrompt && (
                      <button
                        type="button"
                        onClick={() =>
                          void (lastFailedAction === 'image'
                            ? handleGenerateImage(lastFailedPrompt, lastFailedAttachment)
                            : sendMessage(lastFailedPrompt, lastFailedAttachment))
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-neutral-950 text-white text-xs font-medium hover:bg-neutral-800 shrink-0 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>
                          {detectTextDirection(chatError) === 'rtl'
                            ? 'إعادة المحاولة'
                            : /\b(réessayer|génération|limite|veuillez|serveurs)\b/i.test(chatError)
                              ? 'Réessayer'
                              : 'Retry'}
                        </span>
                      </button>
                    )}
                  </div>
                )}

                <div ref={messagesEndRef} />
              </div>
            )}
          </div>
        </main>

        {/* Bottom Prompt Composer */}
        <footer className="px-4 sm:px-6 pt-2 pb-4 sm:pb-5 bg-white shrink-0">
          <div className="max-w-3xl mx-auto">
            <div className="border border-blue-200 bg-white rounded-2xl shadow-xs focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-100 transition-all p-2.5 sm:p-3">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,text/*,.md,.json,.csv,.ts,.tsx,.js,.jsx,.py,.html,.css"
                onChange={(e) => void handleFileSelected(e)}
                className="hidden"
              />

              {pendingAttachment && (
                <div className="px-2 pb-2 flex items-center">
                  <div className="inline-flex items-center gap-2.5 px-3 py-1.5 rounded-xl bg-blue-50 border border-blue-100 max-w-full">
                    {pendingAttachment.kind === 'image' ? (
                      <img
                        src={pendingAttachment.previewUrl}
                        alt={pendingAttachment.name}
                        className="w-8 h-8 rounded-lg object-cover border border-blue-200 shrink-0"
                      />
                    ) : (
                      <FileText className="w-4 h-4 text-blue-600 shrink-0" />
                    )}
                    <span className="text-xs font-medium text-slate-800 truncate max-w-[200px]">
                      {pendingAttachment.name}
                    </span>
                    <button
                      type="button"
                      onClick={() => setPendingAttachment(null)}
                      aria-label="Remove attachment"
                      className="p-1 rounded-md text-slate-400 hover:text-slate-800 hover:bg-blue-100/70 transition-colors cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}

              <textarea
                ref={textareaRef}
                rows={1}
                dir="auto"
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                onKeyDown={handleKeyDown}
                maxLength={LIMITS.MAX_MESSAGE}
                placeholder={
                  isImageMode
                    ? 'Describe the image you want to generate in English, العربية, or Français...'
                    : 'Ask Cayra.Ai in English, العربية, or Français...'
                }
                aria-label={isImageMode ? 'Image prompt for Cayra.Ai' : 'Message Cayra.Ai'}
                className="w-full resize-none bg-transparent px-2 py-1.5 text-[15px] text-slate-900 placeholder:text-slate-400 focus:outline-none max-h-[220px] bm-scroll leading-relaxed"
              />

              <div className="flex items-center justify-between gap-2 sm:gap-3 pt-2 px-1">
                <div className="flex items-center gap-2 sm:gap-2.5 flex-wrap">
                  <div ref={plusMenuRef} className="relative">
                    <button
                      type="button"
                      onClick={() => setIsPlusMenuOpen((prev) => !prev)}
                      aria-label="Add attachment or start new chat"
                      aria-expanded={isPlusMenuOpen}
                      className="w-9 h-9 rounded-xl bg-neutral-950 text-white hover:bg-neutral-800 flex items-center justify-center transition-colors cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                    </button>

                    {isPlusMenuOpen && (
                      <div
                        role="menu"
                        className="absolute bottom-11 left-0 z-30 w-52 rounded-xl border border-blue-100 bg-white shadow-lg p-1.5 space-y-0.5"
                      >
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            fileInputRef.current?.click();
                          }}
                          className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium text-slate-800 hover:bg-blue-50 hover:text-blue-700 transition-colors cursor-pointer"
                        >
                          <ImagePlus className="w-4 h-4 text-blue-600 shrink-0" />
                          <span>Upload image or file</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setIsPlusMenuOpen(false);
                            handleNewChat();
                          }}
                          className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium text-slate-800 hover:bg-blue-50 hover:text-blue-700 transition-colors cursor-pointer"
                        >
                          <Plus className="w-4 h-4 text-blue-600 shrink-0" />
                          <span>New chat</span>
                        </button>
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={handleGenerateImageButtonClick}
                    aria-pressed={isImageMode}
                    className={`inline-flex items-center gap-1.5 px-3 h-9 rounded-xl text-xs font-medium transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50 ${
                      isImageMode
                        ? 'bg-neutral-950 text-white hover:bg-neutral-800'
                        : 'border border-blue-200 bg-white text-slate-800 hover:bg-blue-50 hover:border-blue-300'
                    }`}
                  >
                    <Sparkles className={`w-3.5 h-3.5 ${isImageMode ? 'text-blue-400' : 'text-blue-600'}`} />
                    <span>Generate Image</span>
                  </button>

                  {inputText.length > 500 && (
                    <span className="text-[11px] tabular-nums text-slate-500">
                      {inputText.length.toLocaleString()} / {LIMITS.MAX_MESSAGE.toLocaleString()}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {isBusy ? (
                    <button
                      type="button"
                      onClick={handleStopStreaming}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-neutral-950 text-white text-xs font-medium hover:bg-neutral-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Square className="w-3.5 h-3.5 fill-current" />
                      <span>Stop</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void sendMessage()}
                      disabled={!inputText.trim() && !pendingAttachment}
                      aria-label={isImageMode ? 'Generate image' : 'Send message'}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-neutral-950 text-white text-xs font-medium hover:bg-neutral-800 disabled:bg-slate-200 disabled:text-slate-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed"
                    >
                      <span>{isImageMode ? 'Generate' : 'Send'}</span>
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
            <p className="mt-2 text-center text-[11px] text-slate-400">
              Cayra.Ai can make mistakes. Verify critical information.
            </p>
          </div>
        </footer>
      </div>
    </div>
  );
}
