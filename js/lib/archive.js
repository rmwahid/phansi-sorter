// Read-only client for the Phantom Siita archive API.
//
// The archive itself lives outside this repo: one manual scrape fills Supabase,
// and a small service next to it serves the result. The base URL comes from a
// <meta> tag so the deployment domain is never baked into code, the same pattern
// the analytics module uses:
//
//   <meta name="phansi-api-base" content="https://api.example.com/ps" />
//
// While the tag is empty the blog screen says the archive is not connected and
// no request leaves the page, so local development stays offline.
//
// Every request goes through `request()`, which builds the URL from a validated
// base and a path assembled only from checked values. The caller-facing inputs
// (blog id, page, limit) are data from the URL hash, so none of them is trusted
// to be anything other than what the endpoint expects.

/** Only http(s) endpoints are accepted, so a stray value cannot ask for another scheme. */
const normaliseBase = (raw) => {
  const value = (raw || "").trim().replace(/\/$/, "");
  if (!value) return "";

  let url;
  try {
    url = new URL(value);
  } catch {
    return "";
  }
  return url.protocol === "https:" || url.protocol === "http:" ? value : "";
};

const baseUrl = () =>
  normaliseBase(document.querySelector('meta[name="phansi-api-base"]')?.content);

/** True when an archive endpoint has been configured for this deployment. */
export const archiveEnabled = () => Boolean(baseUrl());

/**
 * Resolve a path against the configured base and return the final URL, or throw.
 *
 * The check is on the finished URL, not on the base alone: the only host a
 * request may reach is the one the page was configured with, and the path may
 * not climb out of it (`/../`). That keeps a value taken from the address bar
 * from turning into a request somewhere else.
 */
const resolveUrl = (path) => {
  const base = baseUrl();
  if (!base) throw new Error("archive is not configured");

  const target = new URL(`${base}${path}`);
  const allowed = new URL(base);

  if (target.origin !== allowed.origin) {
    throw new Error("archive request outside the configured endpoint");
  }
  if (!target.pathname.startsWith(`${allowed.pathname.replace(/\/$/, "")}/`)) {
    throw new Error("archive request outside the configured endpoint");
  }

  return target.href;
};

const request = async (path) => {
  const url = resolveUrl(path);
  const response = await fetch(url, { headers: { Accept: "application/json" } });
  if (!response.ok) {
    throw new Error(`archive answered ${response.status}`);
  }
  return response.json();
};

/** Loopback, link-local, private, CGNAT, and multicast ranges. */
const PRIVATE_HOST =
  /^(localhost|127\.|0\.|10\.|169\.254\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.|100\.(6[4-9]|[7-9][0-9]|1[0-1][0-9]|12[0-7])\.|22[4-9]\.|23[0-9]\.|24[0-9]\.|25[0-5]\.)/i;

/**
 * Validate a media URL the API returned before the browser fetches it again.
 *
 * The download button re-fetches the image to turn it into a blob, so the URL
 * must stay on the configured endpoint: http(s), same origin as the API base,
 * under /media/, without credentials, and not on a loopback or private host.
 * The caller fetches with `redirect: "error"` so a redirect cannot move the
 * request somewhere else after this check.
 */
export const resolveMediaUrl = (value) => {
  const base = baseUrl();
  if (!base) return null;

  let target;
  let allowed;
  try {
    target = new URL(value);
    allowed = new URL(base);
  } catch {
    return null;
  }

  if (target.protocol !== "https:" && target.protocol !== "http:") return null;
  if (target.username || target.password) return null;
  if (target.origin !== allowed.origin) return null;

  const host = target.hostname.toLowerCase();
  if (PRIVATE_HOST.test(host) || host.endsWith(".local") || host.endsWith(".internal")) {
    return null;
  }
  if (host === "[::1]" || /^(fc|fd|fe80)/.test(host)) return null;

  const prefix = allowed.pathname.replace(/\/$/, "");
  if (!target.pathname.startsWith(`${prefix}/media/`)) return null;

  return target.href;
};

/** Positive integer, or null when the value is not one. */
const asPositiveInt = (value) => {
  if (!/^\d{1,9}$/.test(String(value))) return null;
  const number = Number(value);
  return number >= 1 ? number : null;
};

/** Page size and number are clamped rather than rejected: a stray value in the
 *  hash should still show something, just within what the endpoint allows. */
const clamp = (value, fallback, max) => {
  const number = asPositiveInt(value) ?? fallback;
  return Math.min(number, max);
};

/**
 * Members that have archived posts, with counts, for the filter dropdown.
 * Returns `{ writers: [{ name, count }] }`.
 */
export const fetchWriters = () => request("/writers");

/**
 * One page of posts, newest first.
 * Returns `{ blogs, total, page, total_pages }`.
 */
export const fetchBlogs = ({ page = 1, limit = 20, writer = "", q = "" } = {}) => {
  const safePage = clamp(page, 1, 10000);
  const safeLimit = clamp(limit, 20, 100);

  const params = new URLSearchParams({ page: String(safePage), limit: String(safeLimit) });
  if (writer) params.set("writer", writer);
  if (q) params.set("q", q);
  return request(`/blogs?${params.toString()}`);
};

/**
 * One post with its ordered body.
 * `blocks` carry `{ index, type, text, media_id }`; `media` carry
 * `{ id, kind, url, ... }`, and images/videos are resolved by that id.
 *
 * The id comes from the hash, so it is checked to be digits before it is used:
 * anything else would be an invented endpoint, not a post.
 */
export const fetchBlog = (blogId) => {
  const id = asPositiveInt(blogId);
  if (id === null) return Promise.reject(new Error("invalid blog id"));
  return request(`/blogs/${id}`);
};
