const assert = require("node:assert/strict");
const { after, test } = require("node:test");

if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = "postgresql://test:test@localhost:5432/test";
}

const { prisma } = require("../src/shared/config/database");
const {
  analyzePost,
  analyzeReplies,
  classifyFormat,
  classifyHook,
  classifyReplyIntent,
  classifySentiment,
  engagementRate,
  extractTopics,
  postingTimeInsights,
  postStats,
} = require("../src/modules/threadsAnalytics/threadsAnalytics.service");
const { getScraperJson } = require("../src/modules/threadsAnalytics/threadsScraper.service");

const originalFetch = globalThis.fetch;
const originalScraperUrl = process.env.THREADS_SCRAPER_URL;
const originalSnapshotMethods = {
  findMany: prisma.threadsPostSnapshot.findMany,
  createMany: prisma.threadsPostSnapshot.createMany,
  deleteMany: prisma.threadsPostSnapshot.deleteMany,
};

after(() => {
  globalThis.fetch = originalFetch;
  prisma.threadsPostSnapshot.findMany = originalSnapshotMethods.findMany;
  prisma.threadsPostSnapshot.createMany = originalSnapshotMethods.createMany;
  prisma.threadsPostSnapshot.deleteMany = originalSnapshotMethods.deleteMany;
  if (originalScraperUrl === undefined) {
    delete process.env.THREADS_SCRAPER_URL;
  } else {
    process.env.THREADS_SCRAPER_URL = originalScraperUrl;
  }
});

test("calculates weighted engagement and engagement rate from scraper stats", () => {
  const post = {
    stats: {
      like_count: 100,
      reply_count: 10,
      repost_count: 5,
      quote_count: 2,
      share_count: null,
    },
  };

  assert.deepEqual(postStats(post), {
    likeCount: 100,
    replyCount: 10,
    repostCount: 5,
    quoteCount: 2,
    totalInteractions: 117,
    weightedEngagementScore: 160,
  });
  assert.equal(engagementRate(117, 1000), 11.7);
  assert.equal(engagementRate(117, 0), null);
});

test("classifies hooks, formats, keywords, and sentiment heuristically", () => {
  assert.equal(classifyHook("Why do you post this?\nSecond line").type, "open_question");
  assert.equal(classifyHook("3 tips to grow\nMore details").type, "listicle");
  assert.equal(classifyFormat({ type: "image" }), "image");
  assert.equal(
    classifyFormat({ type: "text", self_thread_count: 2 }),
    "thread",
  );
  assert.equal(classifySentiment("This is wonderful and helpful").label, "positive");
  assert.equal(classifySentiment("This is terrible and boring").label, "negative");
  assert.equal(classifyReplyIntent("Đúng vậy, chính xác"), "agreement");
  assert.equal(classifyReplyIntent("Không đồng ý, điều đó sai"), "debate");
  assert.equal(classifyReplyIntent("Mua ở đâu, giá bao nhiêu?"), "purchase_question");
  assert.deepEqual(extractTopics([{ text: "#Shopee #Shopee helpful helpful" }]), [
    { term: "helpful", count: 2 },
    { term: "shopee", count: 2 },
  ]);
});

test("builds posting heatmap in a selected timezone and rejects invalid timezones", () => {
  const insights = postingTimeInsights(
    [
      {
        published_at: "2026-12-01T00:00:00Z",
        stats: { like_count: 10, reply_count: 2 },
      },
      {
        published_at: "2026-12-02T00:00:00Z",
        stats: { like_count: 30, reply_count: 5 },
      },
    ],
    "Asia/Ho_Chi_Minh",
    1000,
  );

  assert.equal(insights.timezone, "Asia/Ho_Chi_Minh");
  assert.deepEqual(insights.heatmap, [
    {
      dayOfWeek: 2,
      hour: 7,
      postCount: 1,
      averageWeightedEngagement: 16,
      averageReplyCount: 2,
      averageEngagementRate: 1.2,
    },
    {
      dayOfWeek: 3,
      hour: 7,
      postCount: 1,
      averageWeightedEngagement: 45,
      averageReplyCount: 5,
      averageEngagementRate: 3.5,
    },
  ]);
  assert.equal(insights.averageIntervalHours, 24);
  assert.throws(
    () => postingTimeInsights([], "Not/A_Timezone"),
    /timezone is invalid/,
  );
});

test("forwards allowlisted scraper requests from backend and returns parsed JSON", async () => {
  process.env.THREADS_SCRAPER_URL = "http://localhost:8000";
  let calledUrl;
  globalThis.fetch = async (url, options) => {
    calledUrl = new URL(url);
    assert.equal(options.redirect, "error");
    return new Response(JSON.stringify({ id: "post-123" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  try {
    const result = await getScraperJson("/posts/details", {
      post: "https://www.threads.com/@user/post/abc",
    });

    assert.deepEqual(result, { id: "post-123" });
    assert.equal(calledUrl.origin, "http://localhost:8000");
    assert.equal(calledUrl.pathname, "/posts/details");
    assert.equal(
      calledUrl.searchParams.get("post"),
      "https://www.threads.com/@user/post/abc",
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("analyzes a real scraper-shaped post and stores a snapshot for velocity", async () => {
  process.env.THREADS_SCRAPER_URL = "http://localhost:8000";
  const requests = [];
  const createdSnapshots = [];
  let history = [];
  prisma.threadsPostSnapshot.findMany = async (query) => {
    assert.equal(query.where.userId, "user-123");
    assert.deepEqual(query.where.postId.in, ["post-456"]);
    return history;
  };
  prisma.threadsPostSnapshot.createMany = async ({ data }) => {
    createdSnapshots.push(...data);
  };
  prisma.threadsPostSnapshot.deleteMany = async () => ({ count: 0 });

  globalThis.fetch = async (url) => {
    const parsedUrl = new URL(url);
    requests.push(parsedUrl.pathname);
    const responses = {
      "/posts/details": {
        id: "post-456",
        text: "Why is this so helpful?",
        type: "text",
        published_at: "2026-12-01T12:00:00Z",
        stats: {
          like_count: 20,
          reply_count: 5,
          repost_count: 1,
          quote_count: 0,
          share_count: null,
        },
        author: { username: "test-user" },
      },
      "/posts/replies": {
        post: { id: "post-456" },
        reply_count: 2,
        replies: [
          { text: "Great, thanks!" },
          { text: "This is terrible" },
        ],
      },
      "/users/profile": { username: "test-user", follower_count: 1000 },
    };

    return new Response(JSON.stringify(responses[parsedUrl.pathname]), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  try {
    const first = await analyzePost("user-123", "post-456", "UTC");
    assert.deepEqual(requests, [
      "/posts/details",
      "/posts/replies",
      "/users/profile",
    ]);
    assert.equal(first.analytics.metrics.weightedEngagementScore, 39);
    assert.equal(first.analytics.metrics.engagementRate, 2.6);
    assert.equal(first.analytics.content.hook.type, "open_question");
    assert.equal(first.replies.sentiment.total, 2);
    assert.equal(createdSnapshots.length, 1);
    assert.equal(createdSnapshots[0].userId, "user-123");

    history = [
      {
        userId: "user-123",
        postId: "post-456",
        capturedAt: new Date(Date.now() - 60 * 60 * 1000),
        likeCount: 10,
        replyCount: 1,
        repostCount: 0,
        quoteCount: 0,
      },
    ];
    const second = await analyzePost("user-123", "post-456", "UTC");
    assert.ok(second.analytics.velocity.weightedEngagementPerHour > 0);
    assert.equal(createdSnapshots.length, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
