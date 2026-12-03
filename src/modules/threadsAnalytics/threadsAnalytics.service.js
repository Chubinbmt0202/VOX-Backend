const { prisma } = require("../../shared/config/database");
const {
  getScraperJson,
  ThreadsScraperError,
} = require("./threadsScraper.service");

const snapshotIntervalMs = 10 * 60 * 1000;
const minVelocityIntervalMs = 5 * 60 * 1000;
const maxVelocityIntervalMs = 3 * 60 * 60 * 1000;
const snapshotRetentionMs = 30 * 24 * 60 * 60 * 1000;
const weights = { like: 1, reply: 3, repost: 4, quote: 5 };
const sentimentWords = {
  positive: new Set([
    "amazing", "awesome", "beautiful", "best", "beyond", "brilliant", "enjoy",
    "excellent", "fantastic", "good", "great", "happy", "helpful", "hope",
    "love", "nice", "perfect", "thank", "thanks", "wonderful", "tot",
    "tuyet", "dep", "hay", "thich", "yeu", "cam", "on", "vui", "totdep",
  ]),
  negative: new Set([
    "angry", "awful", "bad", "boring", "dislike", "hate", "horrible", "sad",
    "terrible", "toxic", "worse", "worst", "xau", "te", "ghet", "buon",
    "chan", "thatvong", "do", "toi",
  ]),
};
const stopWords = new Set([
  "about", "after", "again", "also", "and", "are", "because", "been", "before",
  "being", "but", "can", "could", "did", "does", "doing", "down", "each",
  "for", "from", "get", "has", "have", "her", "here", "him", "his", "how",
  "into", "its", "just", "like", "more", "most", "not", "our", "out", "over",
  "she", "some", "than", "that", "the", "their", "them", "then", "there",
  "these", "they", "this", "those", "through", "too", "very", "was", "were",
  "what", "when", "where", "which", "who", "will", "with", "would", "you",
  "your", "cua", "cho", "cac", "cai", "cung", "dang", "duoc", "la", "là",
  "mot", "một", "nhung", "những", "nay", "này", "nguoi", "người", "nhu",
  "như", "sau", "theo", "thi", "thì", "toi", "tôi", "trong", "va", "và",
  "voi", "với", "www", "https",
]);
const weekdayIndexes = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

class ThreadsAnalyticsError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function asCount(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
}

function postStats(post) {
  const stats = post && post.stats && typeof post.stats === "object" ? post.stats : {};
  const likeCount = asCount(stats.like_count);
  const replyCount = asCount(stats.reply_count);
  const repostCount = asCount(stats.repost_count);
  const quoteCount = asCount(stats.quote_count);
  const totalInteractions = likeCount + replyCount + repostCount + quoteCount;

  return {
    likeCount,
    replyCount,
    repostCount,
    quoteCount,
    totalInteractions,
    weightedEngagementScore:
      likeCount * weights.like +
      replyCount * weights.reply +
      repostCount * weights.repost +
      quoteCount * weights.quote,
  };
}

function engagementRate(totalInteractions, followerCount) {
  const followers = Number(followerCount);
  return Number.isFinite(followers) && followers > 0
    ? Math.round((totalInteractions / followers) * 10000) / 100
    : null;
}

function classifySentiment(text) {
  const tokens = tokenize(text);
  let positive = 0;
  let negative = 0;

  for (const token of tokens) {
    if (sentimentWords.positive.has(token)) positive += 1;
    if (sentimentWords.negative.has(token)) negative += 1;
  }

  const label = positive > negative
    ? "positive"
    : negative > positive
      ? "negative"
      : "neutral";

  return { label, positive, negative, method: "heuristic" };
}

function classifyReplyIntent(text) {
  const normalized =
    typeof text === "string"
      ? text.toLocaleLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      : "";

  if (/\b(?:buy|purchase|price|cost|where can i buy|how much|link dau|mua o dau|bao nhieu|gia)\b/i.test(normalized)) {
    return "purchase_question";
  }
  if (/\b(?:disagree|not true|wrong|however|but|sai|khong dong y|nhung|tranh luan)\b/i.test(normalized)) {
    return "debate";
  }
  if (/\b(?:agree|exactly|true|same|dung|dong y|chuan|chinh xac)\b/i.test(normalized)) {
    return "agreement";
  }
  return "other";
}

function tokenize(text) {
  if (typeof text !== "string") {
    return [];
  }

  return text
    .toLocaleLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .match(/[\p{L}\p{N}#_]+/gu) || [];
}

function classifyHook(text) {
  const opening = typeof text === "string" ? text.split(/\r?\n/).slice(0, 2).join(" ").trim() : "";
  const normalized = opening
    .toLocaleLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

  if (/[?？]/.test(opening) || /^(what|why|how|when|where|who|ban co|ai co|tai sao)\b/i.test(normalized)) {
    return { type: "open_question", opening, method: "heuristic" };
  }
  if (/\b(?:wrong|mistake|stop|never|unpopular|contrary|actually|sai|dung|khong phai|nguoc lai)\b/i.test(normalized)) {
    return { type: "contrarian", opening, method: "heuristic" };
  }
  if (/^\s*(?:\d+[.)]|top\s+\d+|[-*]\s)/i.test(opening) || /\b(?:tips|ways|steps|cach|meo|danh sach)\b/i.test(normalized)) {
    return { type: "listicle", opening, method: "heuristic" };
  }
  if (/\b(?:i|my|me|we|minh|toi|chung toi|hoi|tung)\b/i.test(normalized)) {
    return { type: "personal_story", opening, method: "heuristic" };
  }
  return { type: "statement", opening, method: "heuristic" };
}

function classifyFormat(post) {
  const media = post && post.media && typeof post.media === "object" ? post.media : null;
  const items = media && Array.isArray(media.items) ? media.items : [];
  const type = String(post && post.type || "").toLowerCase();

  if (asCount(post && post.self_thread_count) > 0) return "thread";
  if (items.length > 1 || type.includes("carousel")) return "carousel";
  if (type.includes("video") || (media && media.video)) return "video";
  if (type.includes("image") || (media && (media.image || items.length === 1))) {
    return "image";
  }
  return "text";
}

function extractTopics(posts, limit = 8) {
  const frequencies = new Map();
  for (const post of posts) {
    const text = typeof post.text === "string" ? post.text : "";
    for (const token of tokenize(text)) {
      const cleanToken = token.replace(/^#+/, "");
      if (cleanToken.length < 3 || stopWords.has(cleanToken)) continue;
      frequencies.set(cleanToken, (frequencies.get(cleanToken) || 0) + 1);
    }
  }

  return [...frequencies.entries()]
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .slice(0, limit)
    .map(([term, count]) => ({ term, count }));
}

function analyzeReplies(replies) {
  const counts = { positive: 0, neutral: 0, negative: 0 };
  const intentCounts = {
    agreement: 0,
    debate: 0,
    purchase_question: 0,
    other: 0,
  };
  for (const reply of replies) {
    const sentiment = classifySentiment(reply && reply.text);
    counts[sentiment.label] += 1;
    intentCounts[classifyReplyIntent(reply && reply.text)] += 1;
  }

  const total = replies.length;
  return {
    total,
    sentiment: counts,
    percentages: {
      positive: total ? Math.round((counts.positive / total) * 10000) / 100 : 0,
      neutral: total ? Math.round((counts.neutral / total) * 10000) / 100 : 0,
      negative: total ? Math.round((counts.negative / total) * 10000) / 100 : 0,
    },
    intents: intentCounts,
    method: "heuristic",
  };
}

function contentLength(text) {
  const value = typeof text === "string" ? text.trim() : "";
  return {
    characterCount: value.length,
    wordCount: value ? value.split(/\s+/).length : 0,
  };
}

function formatInsights(posts, followerCount) {
  const groups = new Map();
  for (const post of posts) {
    const format = classifyFormat(post);
    const metrics = postMetrics(post, followerCount);
    const group = groups.get(format) || {
      format,
      count: 0,
      weightedScore: 0,
      engagementRateTotal: 0,
      engagementRateCount: 0,
    };
    group.count += 1;
    group.weightedScore += metrics.weightedEngagementScore;
    if (metrics.engagementRate !== null) {
      group.engagementRateTotal += metrics.engagementRate;
      group.engagementRateCount += 1;
    }
    groups.set(format, group);
  }

  return [...groups.values()]
    .map((group) => ({
      format: group.format,
      postCount: group.count,
      averageWeightedEngagement:
        Math.round((group.weightedScore / group.count) * 100) / 100,
      averageEngagementRate: group.engagementRateCount
        ? Math.round(
            (group.engagementRateTotal / group.engagementRateCount) * 100,
          ) / 100
        : null,
    }))
    .sort((left, right) => right.averageWeightedEngagement - left.averageWeightedEngagement);
}

function getLocalPostTime(date, timeZone) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return {
    dayOfWeek: weekdayIndexes[values.weekday],
    hour: Number(values.hour),
  };
}

function postingTimeInsights(posts, timeZone = "UTC", followerCount) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
  } catch {
    throw new ThreadsAnalyticsError(400, "The timezone is invalid.");
  }

  const timedPosts = posts
    .map((post) => ({
      post,
      date: new Date(post.published_at || post.taken_at || ""),
    }))
    .filter(({ date }) => Number.isFinite(date.getTime()))
    .sort((left, right) => left.date.getTime() - right.date.getTime());
  const dates = timedPosts
    .map(({ date }) => date)
    .sort((left, right) => left.getTime() - right.getTime());
  const buckets = new Map();
  for (const { post, date } of timedPosts) {
    const { dayOfWeek, hour } = getLocalPostTime(date, timeZone);
    if (!Number.isInteger(dayOfWeek)) continue;
    const key = `${dayOfWeek}:${hour}`;
    const metrics = postMetrics(post, followerCount);
    const group = buckets.get(key) || {
      dayOfWeek,
      hour,
      postCount: 0,
      weightedEngagementTotal: 0,
      replyCountTotal: 0,
      engagementRateTotal: 0,
      engagementRateCount: 0,
    };
    group.postCount += 1;
    group.weightedEngagementTotal += metrics.weightedEngagementScore;
    group.replyCountTotal += metrics.replyCount;
    if (metrics.engagementRate !== null) {
      group.engagementRateTotal += metrics.engagementRate;
      group.engagementRateCount += 1;
    }
    buckets.set(key, group);
  }

  const intervals = dates.slice(1).map((date, index) =>
    (date.getTime() - dates[index].getTime()) / (60 * 60 * 1000),
  );
  const spanDays = dates.length > 1
    ? Math.max((dates[dates.length - 1] - dates[0]) / (24 * 60 * 60 * 1000), 1 / 24)
    : null;

  return {
    timezone: timeZone,
    heatmap: [...buckets.values()]
      .map((group) => {
        return {
          dayOfWeek: group.dayOfWeek,
          hour: group.hour,
          postCount: group.postCount,
          averageWeightedEngagement:
            Math.round(
              (group.weightedEngagementTotal / group.postCount) * 100,
            ) / 100,
          averageReplyCount:
            Math.round((group.replyCountTotal / group.postCount) * 100) / 100,
          averageEngagementRate: group.engagementRateCount
            ? Math.round(
                (group.engagementRateTotal / group.engagementRateCount) * 100,
              ) / 100
            : null,
        };
      })
      .sort((left, right) => left.dayOfWeek - right.dayOfWeek || left.hour - right.hour),
    averageIntervalHours: intervals.length
      ? Math.round(
          (intervals.reduce((sum, interval) => sum + interval, 0) / intervals.length) *
            100,
        ) / 100
      : null,
    postsPerDay: spanDays
      ? Math.round((dates.length / spanDays) * 100) / 100
      : null,
  };
}

function makeSnapshotData(userId, post, followerCount, capturedAt) {
  const metrics = postStats(post);
  const rawFollowerCount = Number(followerCount);

  return {
    userId,
    postId: String(post.id),
    capturedAt,
    likeCount: metrics.likeCount,
    replyCount: metrics.replyCount,
    repostCount: metrics.repostCount,
    quoteCount: metrics.quoteCount,
    followerCount:
      Number.isFinite(rawFollowerCount) && rawFollowerCount >= 0
        ? Math.floor(rawFollowerCount)
        : null,
  };
}

function scoreSnapshot(snapshot) {
  return (
    snapshot.likeCount * weights.like +
    snapshot.replyCount * weights.reply +
    snapshot.repostCount * weights.repost +
    snapshot.quoteCount * weights.quote
  );
}

async function captureEngagementVelocities(
  userId,
  posts,
  followerCount,
  now = new Date(),
) {
  const validPosts = posts.filter(
    (post) => post && post.id !== undefined && post.id !== null,
  );
  const postIds = [...new Set(validPosts.map((post) => String(post.id)))];
  if (postIds.length === 0) return new Map();

  const oldestTime = new Date(now.getTime() - maxVelocityIntervalMs);
  const snapshots = await prisma.threadsPostSnapshot.findMany({
    where: {
      userId,
      postId: { in: postIds },
      capturedAt: { gte: oldestTime, lte: now },
    },
    orderBy: { capturedAt: "desc" },
  });

  const snapshotsByPost = new Map();
  for (const snapshot of snapshots) {
    const group = snapshotsByPost.get(snapshot.postId) || [];
    group.push(snapshot);
    snapshotsByPost.set(snapshot.postId, group);
  }

  const velocityByPost = new Map();
  const newSnapshots = [];
  for (const post of validPosts) {
    const postId = String(post.id);
    const history = snapshotsByPost.get(postId) || [];
    const latestSnapshot = history[0];
    const baseline = history.find(
      (snapshot) =>
        now.getTime() - snapshot.capturedAt.getTime() >= minVelocityIntervalMs,
    );

    if (
      !latestSnapshot ||
      now.getTime() - latestSnapshot.capturedAt.getTime() >= snapshotIntervalMs
    ) {
      newSnapshots.push(makeSnapshotData(userId, post, followerCount, now));
    }

    if (!baseline) {
      velocityByPost.set(postId, {
        weightedEngagementPerHour: null,
        reason: "waiting_for_snapshot_at_least_five_minutes_old",
      });
      continue;
    }

    const elapsedHours = (now.getTime() - baseline.capturedAt.getTime()) / 3600000;
    const delta = scoreSnapshot(postStats(post)) - scoreSnapshot(baseline);
    velocityByPost.set(postId, {
      weightedEngagementPerHour: Math.round((delta / elapsedHours) * 100) / 100,
      deltaWeightedEngagement: delta,
      elapsedHours: Math.round(elapsedHours * 100) / 100,
      baselineCapturedAt: baseline.capturedAt,
      currentCapturedAt: now,
    });
  }

  if (newSnapshots.length > 0) {
    await prisma.threadsPostSnapshot.createMany({ data: newSnapshots });
    await prisma.threadsPostSnapshot.deleteMany({
      where: {
        userId,
        capturedAt: { lt: new Date(now.getTime() - snapshotRetentionMs) },
      },
    });
  }

  return velocityByPost;
}

function postMetrics(post, followerCount) {
  const stats = postStats(post);
  return {
    ...stats,
    engagementRate: engagementRate(stats.totalInteractions, followerCount),
  };
}

function flattenThreadPosts(data) {
  if (!data || !Array.isArray(data.threads)) return [];
  return data.threads.flatMap((thread) =>
    thread && Array.isArray(thread.posts) ? thread.posts : [],
  );
}

async function analyzePost(userId, postReference, timeZone = "UTC") {
  if (
    typeof postReference !== "string" ||
    !postReference.trim() ||
    postReference.length > 2048
  ) {
    throw new ThreadsAnalyticsError(400, "A Threads post URL or ID is required.");
  }

  const postValue = postReference.trim();
  const [post, repliesData] = await Promise.all([
    getScraperJson("/posts/details", { post: postValue }),
    getScraperJson("/posts/replies", { post: postValue }),
  ]);
  if (!post || typeof post !== "object" || !post.id) {
    throw new ThreadsAnalyticsError(404, "Threads post was not found.");
  }

  const replies = Array.isArray(repliesData && repliesData.replies)
    ? repliesData.replies
    : [];
  const authorUsername = post.author && post.author.username;
  const profile = authorUsername
    ? await getScraperJson("/users/profile", { user: authorUsername })
    : null;
  const followerCount = profile && profile.follower_count;
  const metrics = postMetrics(post, followerCount);
  const velocities = await captureEngagementVelocities(
    userId,
    [post],
    followerCount,
  );
  const velocity = velocities.get(String(post.id)) || {
    weightedEngagementPerHour: null,
    reason: "missing_post_id",
  };

  return {
    post,
    author: profile || post.author || null,
    replies: {
      ...repliesData,
      items: replies,
      sentiment: analyzeReplies(replies),
    },
    analytics: {
      metrics,
      velocity,
      content: {
        hook: classifyHook(post.text),
        format: classifyFormat(post),
        length: contentLength(post.text),
        topics: extractTopics([post]),
        sentiment: classifySentiment(post.text),
        method: "heuristic",
      },
      methodology: {
        weightedEngagement:
          "likes * 1 + replies * 3 + reposts * 4 + quotes * 5",
        engagementRate:
          "100 * (likes + replies + reposts + quotes) / author follower count",
        velocity:
          "Change in weighted engagement per hour compared with a saved snapshot from the last 3 hours.",
      },
    },
  };
}

async function analyzeUser(userId, username, cursor, timeZone = "UTC") {
  if (typeof username !== "string" || !username.trim() || username.length > 256) {
    throw new ThreadsAnalyticsError(400, "A Threads username is required.");
  }

  const user = username.trim().replace(/^@/, "");
  const [profile, threadsData] = await Promise.all([
    getScraperJson("/users/profile", { user }),
    getScraperJson("/users/threads", { user, cursor }),
  ]);
  const posts = flattenThreadPosts(threadsData).slice(0, 500);
  const followerCount = profile && profile.follower_count;

  const velocities = await captureEngagementVelocities(
    userId,
    posts,
    followerCount,
  );
  const perPost = posts.map((post) => ({
    post,
    metrics: postMetrics(post, followerCount),
    content: {
      hook: classifyHook(post.text),
      format: classifyFormat(post),
      length: contentLength(post.text),
      topics: extractTopics([post]),
      sentiment: classifySentiment(post.text),
    },
    velocity: velocities.get(String(post.id)) || {
      weightedEngagementPerHour: null,
      reason: "missing_post_id",
    },
  }));
  const total = perPost.reduce(
    (result, item) => {
      result.likeCount += item.metrics.likeCount;
      result.replyCount += item.metrics.replyCount;
      result.repostCount += item.metrics.repostCount;
      result.quoteCount += item.metrics.quoteCount;
      result.weightedEngagementScore += item.metrics.weightedEngagementScore;
      return result;
    },
    {
      likeCount: 0,
      replyCount: 0,
      repostCount: 0,
      quoteCount: 0,
      weightedEngagementScore: 0,
    },
  );
  const averageEngagementRate = perPost.filter(
    (item) => item.metrics.engagementRate !== null,
  );
  total.averageEngagementRate = averageEngagementRate.length
    ? Math.round(
        (averageEngagementRate.reduce(
          (sum, item) => sum + item.metrics.engagementRate,
          0,
        ) /
          averageEngagementRate.length) *
          100,
      ) / 100
    : null;
  total.postsAnalyzed = posts.length;

  const hookCounts = new Map();
  for (const item of perPost) {
    const key = item.content.hook.type;
    const group = hookCounts.get(key) || { type: key, postCount: 0 };
    group.postCount += 1;
    hookCounts.set(key, group);
  }

  return {
    profile,
    posts,
    analytics: {
      totals: total,
      velocity: perPost.map(({ post, velocity }) => ({
        postId: String(post.id),
        ...velocity,
      })),
      hooks: [...hookCounts.values()],
      formats: formatInsights(posts, followerCount),
      topics: extractTopics(posts),
      sentiment: analyzeReplies(posts.map((post) => ({ text: post.text }))),
      posting: postingTimeInsights(posts, timeZone, followerCount),
      topPosts: perPost
        .slice()
        .sort(
          (left, right) =>
            right.metrics.weightedEngagementScore -
            left.metrics.weightedEngagementScore,
        )
        .slice(0, Math.max(1, Math.ceil(perPost.length * 0.1)))
        .map(({ post, metrics, content }) => ({ post, metrics, content })),
      methodology: {
        contentAnalysis:
          "Keyword-based heuristic; labels are indicative and not AI-generated.",
        sentiment:
          "Counts positive and negative keywords in post text; use replies analysis on a single-post endpoint for reply sentiment.",
      },
    },
  };
}

module.exports = {
  ThreadsAnalyticsError,
  analyzePost,
  analyzeReplies,
  analyzeUser,
  classifyFormat,
  classifyHook,
  classifyReplyIntent,
  classifySentiment,
  contentLength,
  engagementRate,
  extractTopics,
  flattenThreadPosts,
  formatInsights,
  postingTimeInsights,
  postMetrics,
  postStats,
};
