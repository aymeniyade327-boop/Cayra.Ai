# Cayra.Ai Security Specification

## 1. Data Invariants
1. **Strict Private Ownership**: Every `UserProfile` (`/users/{userId}`), `Conversation` (`/conversations/{conversationId}`), and `Message` (`/conversations/{conversationId}/messages/{messageId}`) belongs strictly to a single authenticated, email-verified user (`request.auth.uid`). No cross-user reads, list queries, updates, or deletes are permitted.
2. **Master Gate Sync**: Every message in `/conversations/{conversationId}/messages/{messageId}` must belong to a parent conversation whose `ownerId == request.auth.uid`, verified via `get()`, and `incoming().conversationId` must match the `{conversationId}` path wildcard.
3. **Immutable Ownership & Temporal Integrity**: `uid`, `ownerId`, `conversationId`, and `createdAt` are immutable after creation. All `createdAt` and `updatedAt` timestamps must equal `request.time`.
4. **Strict Field Allowlists & Volumetric Caps**: Every write uses `hasAll` + `hasOnly` (on create) and `affectedKeys().hasOnly(...)` (on update), with explicit type checks and `.size()` caps (`content` <= 50,000 chars, `title` <= 120 chars, IDs `^[a-zA-Z0-9_\-]+$` <= 128 chars).

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Unauthenticated Conversation List**: `LIST /conversations` with `auth == null` -> DENIED.
2. **Cross-User Profile PII Read**: `GET /users/other_uid` as `user_a` -> DENIED.
3. **Unverified Email Spoof**: `CREATE /conversations/conv_1` where `email_verified == false` -> DENIED.
4. **Identity Spoofing on Create**: `CREATE /conversations/conv_1` as `user_a` with `ownerId: "user_b"` -> DENIED.
5. **Shadow Field Injection on Profile**: `CREATE /users/user_a` with extra `isAdmin: true` -> DENIED (`hasOnly` check).
6. **Client Timestamp Forgery**: `CREATE /conversations/conv_1` with backdated `createdAt` != `request.time` -> DENIED.
7. **Path Variable Poisoning**: `CREATE /conversations/conv$bad*id` -> DENIED (`isValidId` regex).
8. **Ownership Hijack via Update**: `UPDATE /conversations/conv_1` attempting to change `ownerId` -> DENIED (`affectedKeys().hasOnly` + immutability check).
9. **Blanket Query Scraping**: `LIST /conversations` without `where('ownerId', '==', auth.uid)` -> DENIED (`resource.data.ownerId == request.auth.uid`).
10. **Orphaned Message Injection**: `CREATE /conversations/nonexistent/messages/msg_1` -> DENIED (`get()` parent check).
11. **Cross-User Message Insertion**: `CREATE /conversations/conv_owned_by_b/messages/msg_1` as `user_a` -> DENIED (`isConversationOwner`).
12. **Denial-of-Wallet Oversized Payload**: `CREATE /conversations/conv_1/messages/msg_1` with `content` > 50,000 characters or `title` > 120 characters -> DENIED.
