import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import type { ChatMessage, Conversation, LanguageMode, UserProfile } from '../types';
import { db, handleFirestoreError, OperationType } from './firebase';

export const LIMITS = {
  MAX_DISPLAY_NAME: 120,
  MAX_EMAIL: 200,
  MAX_PHOTO_URL: 1000,
  MAX_TITLE: 120,
  MAX_PREVIEW: 240,
  MAX_MESSAGE: 50000,
};

function toDate(value: unknown): Date {
  if (value instanceof Timestamp) {
    return value.toDate();
  }
  if (value instanceof Date) {
    return value;
  }
  return new Date();
}

function clampText(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return text.slice(0, maxLen);
}

export async function ensureUserProfile(user: User): Promise<UserProfile> {
  const userPath = `users/${user.uid}`;
  const userRef = doc(db, 'users', user.uid);

  const safeDisplayName = clampText((user.displayName ?? '').trim(), LIMITS.MAX_DISPLAY_NAME);
  const safeEmail = clampText((user.email ?? 'user@example.com').trim(), LIMITS.MAX_EMAIL);
  const safePhoto = clampText((user.photoURL ?? '').trim(), LIMITS.MAX_PHOTO_URL);

  try {
    const snap = await getDoc(userRef);
    if (!snap.exists()) {
      await setDoc(userRef, {
        uid: user.uid,
        displayName: safeDisplayName,
        email: safeEmail,
        photoURL: safePhoto,
        preferredLanguage: 'auto',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return {
        uid: user.uid,
        displayName: safeDisplayName,
        email: safeEmail,
        photoURL: safePhoto,
        preferredLanguage: 'auto',
      };
    }

    const data = snap.data();
    const preferredLanguage: LanguageMode =
      data.preferredLanguage === 'en' ||
      data.preferredLanguage === 'ar' ||
      data.preferredLanguage === 'fr'
        ? data.preferredLanguage
        : 'auto';

    // Sync Google profile details only when changed to minimize writes
    if (
      data.displayName !== safeDisplayName ||
      data.email !== safeEmail ||
      data.photoURL !== safePhoto
    ) {
      await updateDoc(userRef, {
        displayName: safeDisplayName,
        email: safeEmail,
        photoURL: safePhoto,
        preferredLanguage,
        updatedAt: serverTimestamp(),
      });
    }

    return {
      uid: user.uid,
      displayName: safeDisplayName,
      email: safeEmail,
      photoURL: safePhoto,
      preferredLanguage,
      createdAt: toDate(data.createdAt),
      updatedAt: toDate(data.updatedAt),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }
}

export async function updateUserPreferredLanguage(
  uid: string,
  preferredLanguage: LanguageMode,
): Promise<void> {
  const userPath = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      preferredLanguage,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, userPath);
  }
}

export function subscribeConversations(
  uid: string,
  onData: (conversations: Conversation[]) => void,
  onError: (err: Error) => void,
): Unsubscribe {
  const q = query(
    collection(db, 'conversations'),
    where('ownerId', '==', uid),
    limit(100),
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const list: Conversation[] = snapshot.docs.map((docSnap) => {
        const d = docSnap.data();
        const lang: LanguageMode =
          d.language === 'en' || d.language === 'ar' || d.language === 'fr'
            ? d.language
            : 'auto';
        return {
          id: docSnap.id,
          ownerId: String(d.ownerId ?? uid),
          title: String(d.title ?? 'New chat'),
          language: lang,
          messageCount: typeof d.messageCount === 'number' ? d.messageCount : 0,
          lastMessagePreview: String(d.lastMessagePreview ?? ''),
          createdAt: toDate(d.createdAt),
          updatedAt: toDate(d.updatedAt),
        };
      });
      // Sort client-side to avoid requiring composite Firestore indexes
      list.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'conversations');
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

export function subscribeMessages(
  uid: string,
  conversationId: string,
  onData: (messages: ChatMessage[]) => void,
  onError: (err: Error) => void,
): Unsubscribe {
  const path = `conversations/${conversationId}/messages`;
  const q = query(
    collection(db, 'conversations', conversationId, 'messages'),
    where('ownerId', '==', uid),
    limit(200),
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const list: ChatMessage[] = snapshot.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          id: docSnap.id,
          ownerId: String(d.ownerId ?? uid),
          conversationId: String(d.conversationId ?? conversationId),
          role: d.role === 'assistant' ? 'assistant' : 'user',
          content: String(d.content ?? ''),
          createdAt: toDate(d.createdAt),
        };
      });
      list.sort((a, b) => {
        const diff = a.createdAt.getTime() - b.createdAt.getTime();
        if (diff !== 0) return diff;
        if (a.role === b.role) return 0;
        return a.role === 'user' ? -1 : 1;
      });
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

export async function createConversation(
  uid: string,
  title: string,
  language: LanguageMode,
): Promise<string> {
  const convRef = doc(collection(db, 'conversations'));
  const safeTitle = clampText(title.trim() || 'New conversation', LIMITS.MAX_TITLE);
  try {
    await setDoc(convRef, {
      ownerId: uid,
      title: safeTitle,
      language,
      messageCount: 0,
      lastMessagePreview: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return convRef.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `conversations/${convRef.id}`);
  }
}

export async function renameConversation(
  conversationId: string,
  title: string,
): Promise<void> {
  const safeTitle = clampText(title.trim(), LIMITS.MAX_TITLE);
  if (!safeTitle) return;
  const path = `conversations/${conversationId}`;
  try {
    await updateDoc(doc(db, 'conversations', conversationId), {
      title: safeTitle,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateConversationLanguage(
  conversationId: string,
  language: LanguageMode,
): Promise<void> {
  const path = `conversations/${conversationId}`;
  try {
    await updateDoc(doc(db, 'conversations', conversationId), {
      language,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function saveExchangeToConversation(params: {
  uid: string;
  conversationId: string;
  userText: string;
  assistantText: string;
  title: string;
  language: LanguageMode;
  nextMessageCount: number;
  previewOverride?: string;
}): Promise<void> {
  const {
    uid,
    conversationId,
    userText,
    assistantText,
    title,
    language,
    nextMessageCount,
    previewOverride,
  } = params;

  const safeUserText = clampText(userText.trim(), LIMITS.MAX_MESSAGE);
  const safeAssistantText = clampText(assistantText.trim(), LIMITS.MAX_MESSAGE);
  const safeTitle = clampText(title.trim() || 'New conversation', LIMITS.MAX_TITLE);
  const previewSource = (previewOverride ?? safeAssistantText).replace(/\s+/g, ' ').trim();
  const safePreview = clampText(previewSource, LIMITS.MAX_PREVIEW);

  const convRef = doc(db, 'conversations', conversationId);
  const messagesCol = collection(db, 'conversations', conversationId, 'messages');
  const userMsgRef = doc(messagesCol);
  const assistantMsgRef = doc(messagesCol);

  const batch = writeBatch(db);
  batch.set(userMsgRef, {
    ownerId: uid,
    conversationId,
    role: 'user',
    content: safeUserText,
    createdAt: serverTimestamp(),
  });
  batch.set(assistantMsgRef, {
    ownerId: uid,
    conversationId,
    role: 'assistant',
    content: safeAssistantText,
    createdAt: serverTimestamp(),
  });
  batch.update(convRef, {
    title: safeTitle,
    language,
    messageCount: Math.min(10000, Math.max(0, nextMessageCount)),
    lastMessagePreview: safePreview,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `conversations/${conversationId}`);
  }
}

export async function deleteConversationWithMessages(
  uid: string,
  conversationId: string,
): Promise<void> {
  const convPath = `conversations/${conversationId}`;
  try {
    const messagesQuery = query(
      collection(db, 'conversations', conversationId, 'messages'),
      where('ownerId', '==', uid),
      limit(500),
    );
    const snapshot = await getDocs(messagesQuery);

    // Delete message documents in batches of 400 while parent still exists (Master Gate requirement)
    const docs = snapshot.docs;
    for (let i = 0; i < docs.length; i += 400) {
      const batch = writeBatch(db);
      for (const msgDoc of docs.slice(i, i + 400)) {
        batch.delete(msgDoc.ref);
      }
      await batch.commit();
    }

    await deleteDoc(doc(db, 'conversations', conversationId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, convPath);
  }
}
