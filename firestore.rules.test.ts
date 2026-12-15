/**
 * Security Rules Invariant Verification Specification for Cayra.Ai
 * Validates the "Dirty Dozen" adversarial payload constraints against blueprint boundaries.
 */

export const BLUEPRINT_LIMITS = {
  ID_REGEX: /^[a-zA-Z0-9_-]+$/,
  MAX_ID_LENGTH: 128,
  MAX_DISPLAY_NAME_LENGTH: 120,
  MAX_EMAIL_LENGTH: 200,
  MAX_PHOTO_URL_LENGTH: 1000,
  MAX_TITLE_LENGTH: 120,
  MAX_PREVIEW_LENGTH: 240,
  MAX_MESSAGE_LENGTH: 50000,
  ALLOWED_LANGUAGES: ['auto', 'en', 'ar', 'fr'] as const,
  ALLOWED_ROLES: ['user', 'assistant'] as const,
};

export interface DirtyDozenCase {
  name: string;
  expectedResult: 'PERMISSION_DENIED';
  violatedInvariant: string;
}

export const DIRTY_DOZEN_CASES: DirtyDozenCase[] = [
  { name: 'Unauthenticated conversation list', expectedResult: 'PERMISSION_DENIED', violatedInvariant: 'isSignedIn()' },
  { name: 'Cross-user profile PII read', expectedResult: 'PERMISSION_DENIED', violatedInvariant: 'request.auth.uid == userId' },
  { name: 'Unverified email spoof', expectedResult: 'PERMISSION_DENIED', violatedInvariant: 'request.auth.token.email_verified == true' },
  { name: 'Identity spoofing on conversation create', expectedResult: 'PERMISSION_DENIED', violatedInvariant: 'data.ownerId == request.auth.uid' },
  { name: 'Shadow field injection (isAdmin: true)', expectedResult: 'PERMISSION_DENIED', violatedInvariant: 'data.keys().hasOnly(...)' },
  { name: 'Client timestamp forgery', expectedResult: 'PERMISSION_DENIED', violatedInvariant: 'incoming().createdAt == request.time' },
  { name: 'Path variable poisoning', expectedResult: 'PERMISSION_DENIED', violatedInvariant: 'isValidId(conversationId)' },
  { name: 'Ownership hijack via update', expectedResult: 'PERMISSION_DENIED', violatedInvariant: 'incoming().ownerId == existing().ownerId' },
  { name: 'Blanket query scraping without ownerId filter', expectedResult: 'PERMISSION_DENIED', violatedInvariant: 'resource.data.ownerId == request.auth.uid' },
  { name: 'Orphaned message injection', expectedResult: 'PERMISSION_DENIED', violatedInvariant: 'isConversationOwner(conversationId)' },
  { name: 'Cross-user message insertion', expectedResult: 'PERMISSION_DENIED', violatedInvariant: 'isConversationOwner(conversationId)' },
  { name: 'Oversized message payload (> 50,000 chars)', expectedResult: 'PERMISSION_DENIED', violatedInvariant: 'data.content.size() <= 50000' },
];
