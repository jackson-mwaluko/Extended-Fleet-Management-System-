-- Per-user read position in Fleet chat threads (unread counts on mobile).
CREATE TABLE "MessageThreadRead" (
    "id" TEXT NOT NULL,
    "threadId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "lastReadAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MessageThreadRead_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "MessageThreadRead_threadId_userId_key" ON "MessageThreadRead"("threadId", "userId");
CREATE INDEX "MessageThreadRead_userId_idx" ON "MessageThreadRead"("userId");

-- Latest-message and unread lookups per thread.
CREATE INDEX IF NOT EXISTS "Message_threadId_createdAt_idx" ON "Message"("threadId", "createdAt");
