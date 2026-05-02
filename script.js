const newsGrid = document.getElementById("newsGrid");
const yearNode = document.getElementById("year");
const themeToggle = document.getElementById("themeToggle");
const newsStatus = document.getElementById("newsStatus");
const REFRESH_INTERVAL_MS = 5 * 60 * 1000;
const MAX_NEWS_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const NEWS_STORAGE_KEY = "aerox_news_cache_v1";
const API_URLS = [
  "https://dev.to/api/articles?per_page=12&tag=programming",
  "https://dev.to/api/articles?per_page=12&tag=technology",
];

function isLikelyEnglish(text) {
  const value = (text || "").toLowerCase();
  if (!value.trim()) {
    return true;
  }

  const nonAsciiCount = (value.match(/[^\x00-\x7f]/g) || []).length;
  if (nonAsciiCount > 6) {
    return false;
  }

  // Heuristic guard against non-English content from mixed feeds.
  const foreignWordMatches =
    value.match(
      /\b(que|para|com|uma|não|mais|sobre|como|isso|essa|una|del|con|por|pero|desde|esta|estas|estos|los|las)\b/g,
    ) || [];

  return foreignWordMatches.length < 3;
}

function renderNews(items) {
  if (!items.length) {
    newsGrid.innerHTML = `
      <article class="news-card">
        <h3>No live headlines right now</h3>
        <p>Please check back in a few minutes.</p>
      </article>
    `;
    return;
  }

  newsGrid.innerHTML = items
    .map(
      (item) => `
      <article class="news-card">
        <img class="news-image" src="${item.image}" alt="${item.title}">
        <div class="news-body">
          <div class="news-meta">
            <span>${item.category}</span>
            <span>${item.time}</span>
          </div>
          <h3><a href="${item.url}" target="_blank" rel="noopener noreferrer">${item.title}</a></h3>
          <p>${item.summary}</p>
        </div>
      </article>
    `,
    )
    .join("");
}

function getRelativeTime(inputDate) {
  const diff = Date.now() - new Date(inputDate).getTime();
  const minute = 60 * 1000;
  const hour = 60 * minute;
  const day = 24 * hour;

  if (diff < hour) {
    return `${Math.max(1, Math.floor(diff / minute))}m ago`;
  }
  if (diff < day) {
    return `${Math.floor(diff / hour)}h ago`;
  }
  return `${Math.floor(diff / day)}d ago`;
}

function categoryFromArticle(article) {
  const tags = Array.isArray(article.tag_list)
    ? article.tag_list.join(" ")
    : "";
  const text =
    `${article.title} ${article.description || ""} ${tags}`.toLowerCase();
  if (
    text.includes("ai") ||
    text.includes("machine learning") ||
    text.includes("llm")
  ) {
    return "AI";
  }
  if (
    text.includes("javascript") ||
    text.includes("python") ||
    text.includes("react") ||
    text.includes("api")
  ) {
    return "Coding";
  }
  if (
    text.includes("chip") ||
    text.includes("device") ||
    text.includes("hardware")
  ) {
    return "Devices";
  }
  if (
    text.includes("cloud") ||
    text.includes("devops") ||
    text.includes("kubernetes")
  ) {
    return "Cloud";
  }
  return "Tech";
}

function buildSummary(article) {
  const base = (article.description || "").trim();
  const author = article.user?.name ? `By ${article.user.name}.` : "";
  const tags = Array.isArray(article.tag_list)
    ? article.tag_list.filter(Boolean).slice(0, 3).join(", ")
    : "";
  const topics = tags ? `Topics: ${tags}.` : "";
  const combined = `${base} ${author} ${topics}`.replace(/\s+/g, " ").trim();
  if (!combined) {
    return "Read the full article for details.";
  }
  return combined.length > 260 ? `${combined.slice(0, 257)}...` : combined;
}

function pruneOldNews(items) {
  const now = Date.now();
  return items.filter((item) => {
    const created = new Date(item.createdAt).getTime();
    return Number.isFinite(created) && now - created <= MAX_NEWS_AGE_MS;
  });
}

function loadCachedNews() {
  try {
    const raw = localStorage.getItem(NEWS_STORAGE_KEY);
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return pruneOldNews(parsed);
  } catch {
    return [];
  }
}

function saveCachedNews(items) {
  localStorage.setItem(NEWS_STORAGE_KEY, JSON.stringify(items));
}

function mergeNews(existing, incoming) {
  const mergedById = new Map();
  for (const article of [...existing, ...incoming]) {
    const previous = mergedById.get(article.id);
    if (
      !previous ||
      new Date(article.createdAt) > new Date(previous.createdAt)
    ) {
      mergedById.set(article.id, article);
    }
  }
  return pruneOldNews(Array.from(mergedById.values())).sort(
    (a, b) => new Date(b.createdAt) - new Date(a.createdAt),
  );
}

function normalizeArticles(items) {
  return items
    .filter((item) => item.title && item.url && item.published_at)
    .filter((item) =>
      isLikelyEnglish(`${item.title} ${item.description || ""}`),
    )
    .map((item) => ({
      id: String(item.id),
      title: item.title,
      url: item.url,
      image:
        item.cover_image ||
        `https://picsum.photos/seed/${encodeURIComponent(item.title)}/640/360`,
      category: categoryFromArticle(item),
      time: getRelativeTime(item.published_at),
      summary: buildSummary(item),
      createdAt: item.published_at,
    }));
}

async function fetchLiveNews() {
  const responses = await Promise.all(API_URLS.map((url) => fetch(url)));
  const payloads = await Promise.all(
    responses.map((response) => {
      if (!response.ok) {
        throw new Error("Failed to fetch live articles.");
      }
      return response.json();
    }),
  );

  const merged = payloads.flatMap((payload) =>
    normalizeArticles(payload || []),
  );
  const uniqueById = new Map();
  for (const article of merged) {
    if (!uniqueById.has(article.id)) {
      uniqueById.set(article.id, article);
    }
  }

  return Array.from(uniqueById.values()).sort(
    (a, b) => new Date(b.createdAt) - new Date(a.createdAt),
  );
}

let cachedNews = loadCachedNews();

async function refreshNews() {
  try {
    newsStatus.textContent = "Refreshing live headlines...";
    const liveNews = await fetchLiveNews();
    cachedNews = mergeNews(cachedNews, liveNews);
    saveCachedNews(cachedNews);
    renderNews(cachedNews);
    newsStatus.textContent = `Last updated: ${new Date().toLocaleTimeString()} | ${cachedNews.length} saved articles | Removes after 1 week`;
  } catch (error) {
    cachedNews = pruneOldNews(cachedNews);
    renderNews(cachedNews);
    newsStatus.textContent = cachedNews.length
      ? "Unable to refresh now. Showing saved articles."
      : "Unable to refresh now. Retrying automatically.";
  }
}

function setupTheme() {
  const saved = localStorage.getItem("theme");
  if (saved === "dark") {
    document.body.classList.add("dark");
    themeToggle.textContent = "Light";
  }

  themeToggle.addEventListener("click", () => {
    document.body.classList.toggle("dark");
    const isDark = document.body.classList.contains("dark");
    localStorage.setItem("theme", isDark ? "dark" : "light");
    themeToggle.textContent = isDark ? "Light" : "Dark";
  });
}

yearNode.textContent = new Date().getFullYear();
setupTheme();
renderNews(cachedNews);
refreshNews();
setInterval(refreshNews, REFRESH_INTERVAL_MS);
