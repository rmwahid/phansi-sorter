// Archive API client tests.
//
// The client must stay completely silent until a base URL is configured, and it
// must build the request URLs the archive service expects. `fetch` is stubbed so
// nothing leaves the machine.

import test from "node:test";
import assert from "node:assert/strict";

const metas = new Map();
globalThis.document = {
  querySelector: (selector) => {
    const match = selector.match(/meta\[name="([^"]+)"\]/);
    if (!match) return null;
    return metas.has(match[1]) ? { content: metas.get(match[1]) } : null;
  },
};

// `resolveMediaUrl` checks against the page origin, which the browser supplies.
globalThis.location = {
  href: "https://phansi-sorter.pages.dev/",
  origin: "https://phansi-sorter.pages.dev",
};

const requests = [];
let payload = { blogs: [], total: 0, page: 1, total_pages: 0 };
globalThis.fetch = async (url) => {
  requests.push(String(url));
  return {
    ok: true,
    json: async () => payload,
  };
};

const { archiveEnabled, fetchBlogs, fetchBlog, resolveMediaUrl } = await import(
  "../js/lib/archive.js"
);

test("stays disabled while the meta tag is empty", () => {
  metas.clear();
  assert.equal(archiveEnabled(), false);
});

test("reports the base URL from the meta tag, without a trailing slash", async () => {
  metas.set("phansi-api-base", "https://api.example.com/ps/");
  assert.equal(archiveEnabled(), true);
  await fetchBlogs();
  assert.equal(requests.at(-1), "https://api.example.com/ps/blogs?page=1&limit=20");
});

test("encodes paging, writer and search into the query string", async () => {
  metas.set("phansi-api-base", "https://api.example.com/ps");
  await fetchBlogs({ page: 3, limit: 12, writer: "凛花", q: "旅行" });
  const url = new URL(requests.at(-1));
  assert.equal(url.pathname, "/ps/blogs");
  assert.equal(url.searchParams.get("page"), "3");
  assert.equal(url.searchParams.get("limit"), "12");
  assert.equal(url.searchParams.get("writer"), "凛花");
  assert.equal(url.searchParams.get("q"), "旅行");
});

test("fetches a single post by id", async () => {
  metas.set("phansi-api-base", "https://api.example.com/ps");
  await fetchBlog(203);
  assert.equal(requests.at(-1), "https://api.example.com/ps/blogs/203");
});

test("rejects an id that is not a number instead of requesting it", async () => {
  metas.set("phansi-api-base", "https://api.example.com/ps");
  const before = requests.length;

  for (const bad of ["../writers", "203/../writers", "", "abc", "-1", "2.5"]) {
    await assert.rejects(() => fetchBlog(bad), /invalid blog id/);
  }

  assert.equal(requests.length, before, "no request may leave for an invalid id");
});

test("clamps paging values instead of forwarding nonsense", async () => {
  metas.set("phansi-api-base", "https://api.example.com/ps");
  await fetchBlogs({ page: "abc", limit: "9999" });
  const url = new URL(requests.at(-1));
  assert.equal(url.searchParams.get("page"), "1");
  assert.equal(url.searchParams.get("limit"), "100");
});

test("ignores a base URL whose scheme is not http(s)", async () => {
  for (const bad of ["javascript:alert(1)", "data:text/html,x", "file:///etc/passwd"]) {
    metas.set("phansi-api-base", bad);
    assert.equal(archiveEnabled(), false, `must not accept ${bad}`);
  }
});

test("accepts only the same-origin /img proxy path", () => {
  assert.equal(
    resolveMediaUrl("/img/217/img_0.jpeg"),
    "https://phansi-sorter.pages.dev/img/217/img_0.jpeg"
  );
  assert.equal(
    resolveMediaUrl("https://phansi-sorter.pages.dev/img/217/video_1.jpg"),
    "https://phansi-sorter.pages.dev/img/217/video_1.jpg"
  );

  for (const bad of [
    "https://evil.example.com/img/217/img_0.jpeg",
    "https://api.example.com/ps/media/217/img_0.jpeg",
    "https://phansi-sorter.pages.dev/ps/media/217/img_0.jpeg",
    "https://phansi-sorter.pages.dev/img/../ps/media/217/img_0.jpeg",
    "https://phansi-sorter.pages.dev/img/217/evil.svg",
    "https://phansi-sorter.pages.dev/img/217/img_0.jpeg/extra",
    "https://user:pass@phansi-sorter.pages.dev/img/217/img_0.jpeg",
    "javascript:alert(1)",
    "data:image/jpeg;base64,AA==",
  ]) {
    assert.equal(resolveMediaUrl(bad), null, `must reject ${bad}`);
  }
});

test("rewrites API media URLs to the local /img proxy", async () => {
  metas.set("phansi-api-base", "https://api.example.com/ps");

  payload = {
    blogs: [
      { blog_id: 217, thumbnail_url: "https://api.example.com/ps/media/217/img_0.jpeg" },
      { blog_id: 216, thumbnail_url: null },
    ],
    total: 2,
    page: 1,
    total_pages: 1,
  };

  const list = await fetchBlogs();
  assert.equal(list.blogs[0].thumbnail_url, "/img/217/img_0.jpeg");
  assert.equal(list.blogs[1].thumbnail_url, null);

  payload = {
    blog_id: 217,
    thumbnail_url: "https://api.example.com/ps/media/217/img_0.jpeg",
    blocks: [],
    media: [
      { id: 1, kind: "image", url: "https://api.example.com/ps/media/217/img_0.jpeg" },
      { id: 2, kind: "video", url: "https://api.example.com/ps/media/217/video_1.jpg" },
    ],
  };

  const post = await fetchBlog(217);
  assert.equal(post.thumbnail_url, "/img/217/img_0.jpeg");
  assert.deepEqual(post.media.map(medium => medium.url), [
    "/img/217/img_0.jpeg",
    "/img/217/video_1.jpg",
  ]);
});
