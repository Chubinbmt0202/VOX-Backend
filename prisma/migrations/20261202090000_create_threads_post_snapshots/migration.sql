CREATE TABLE "ThreadsPostSnapshot" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "postId" TEXT NOT NULL,
    "capturedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "likeCount" INTEGER NOT NULL DEFAULT 0,
    "replyCount" INTEGER NOT NULL DEFAULT 0,
    "repostCount" INTEGER NOT NULL DEFAULT 0,
    "quoteCount" INTEGER NOT NULL DEFAULT 0,
    "followerCount" INTEGER,

    CONSTRAINT "ThreadsPostSnapshot_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ThreadsPostSnapshot_userId_postId_capturedAt_idx"
ON "ThreadsPostSnapshot"("userId", "postId", "capturedAt");

ALTER TABLE "ThreadsPostSnapshot"
ADD CONSTRAINT "ThreadsPostSnapshot_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "User"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
