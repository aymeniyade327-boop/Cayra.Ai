export type LanguageMode = 'auto' | 'en' | 'ar' | 'fr';

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  photoURL: string;
  preferredLanguage: LanguageMode;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface Conversation {
  id: string;
  ownerId: string;
  title: string;
  language: LanguageMode;
  messageCount: number;
  lastMessagePreview: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface ChatMessage {
  id: string;
  ownerId: string;
  conversationId: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: Date;
}
