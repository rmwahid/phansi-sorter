// Blog archive screen: the member diary, read from the archive API.
//
// Two routes share this module: `blog` (a paginated list) and `blogpost` (one
// post rendered in its published order). The archive stores the body as ordered
// blocks, so the renderer walks `blocks` and looks each media up by id: text,
// image, video, text stay in the same sequence as the source page.

import { h, glyph, formatDate } from "../lib/dom.js";
import { archiveEnabled, fetchBlog, fetchBlogs, fetchWriters, resolveMediaUrl } from "../lib/archive.js";
import { panel, windowBox, notice, butterflyRow } from "./common.js";

const PAGE_SIZE = 12;

/** Placeholder shown when no endpoint is configured or the API is unreachable. */
const notConnected = () =>
  windowBox(
    "archive offline",
    h(
      "p",
      {},
      "The blog archive is not connected in this deployment. Set ",
      h("code", {}, "phansi-api-base"),
      " in index.html to the archive endpoint."
    )
  );

const loading = (label) => h("p", { class: "muted" }, `${label}...`);

const errorBox = (message) =>
  windowBox(
    "archive error",
    h("p", {}, "The archive could not be reached: ", message),
    h(
      "p",
      { class: "muted" },
      "The sorter itself still works; only this screen needs the archive endpoint."
    )
  );

/** One card in the list. `href` is handled by the hash router. */
const blogCard = (blog, onOpen) =>
  h(
    "button",
    { class: "blog-card", type: "button", onclick: () => onOpen(blog.blog_id) },
    blog.thumbnail_url
      ? h("img", {
          class: "blog-card__thumb",
          src: blog.thumbnail_url,
          alt: "",
          loading: "lazy",
          decoding: "async",
        })
      : h("span", { class: "blog-card__thumb blog-card__thumb--empty" }, glyph("heart", "glyph--dim")),
    h(
      "span",
      { class: "blog-card__body" },
      h("span", { class: "blog-card__title" }, blog.title),
      h(
        "span",
        { class: "blog-card__meta" },
        blog.writer,
        " · ",
        formatDate(blog.published_date),
        blog.media_count > 0 ? ` · ${blog.media_count} media` : ""
      )
    )
  );

/* --------------------------------------------------------------- list screen */

export const renderBlog = (root, { navigate }) => {
  if (!archiveEnabled()) {
    root.appendChild(
      h(
        "div",
        { class: "shell" },
        h("h1", { class: "page-title__main" }, "Blog archive"),
        panel("Diary", notConnected())
      )
    );
    return;
  }

  const state = { page: 1, writer: "", q: "" };
  const listSlot = h("div", { class: "blog-list" });
  const pagerSlot = h("div", { class: "blog-pager" });
  const filterSlot = h("div", { class: "blog-filters" });

  const load = async () => {
    listSlot.replaceChildren(loading("loading posts"));
    pagerSlot.replaceChildren();
    try {
      const data = await fetchBlogs({ page: state.page, limit: PAGE_SIZE, writer: state.writer, q: state.q });
      listSlot.replaceChildren(
        ...(data.blogs.length
          ? data.blogs.map(blog => blogCard(blog, id => navigate(`blogpost?id=${id}`)))
          : [h("p", { class: "muted" }, "No posts match this filter.")])
      );

      const pages = data.total_pages || 1;
      pagerSlot.replaceChildren(
        h(
          "button",
          {
            class: "btn btn--ghost",
            type: "button",
            disabled: state.page <= 1,
            onclick: () => {
              state.page -= 1;
              load();
            },
          },
          "Newer"
        ),
        h("span", { class: "muted" }, `page ${state.page} of ${pages}`),
        h(
          "button",
          {
            class: "btn btn--ghost",
            type: "button",
            disabled: state.page >= pages,
            onclick: () => {
              state.page += 1;
              load();
            },
          },
          "Older"
        )
      );
    } catch (error) {
      listSlot.replaceChildren(errorBox(error instanceof Error ? error.message : String(error)));
    }
  };

  const search = h("input", {
    class: "blog-filters__input",
    type: "search",
    placeholder: "search titles",
    "aria-label": "Search post titles",
    onchange: event => {
      state.q = event.target.value.trim();
      state.page = 1;
      load();
    },
  });

  // A native select keeps this keyboard accessible and needs no popup code.
  // The names are Japanese, so matching them by hand with free text was a trap:
  // a single typo meant an empty list with no hint why.
  const writerSelect = h(
    "select",
    {
      class: "blog-filters__input",
      "aria-label": "Filter by member",
      onchange: event => {
        state.writer = event.target.value;
        state.page = 1;
        load();
      },
    },
    h("option", { value: "" }, "All members")
  );

  filterSlot.replaceChildren(search, writerSelect);

  fetchWriters()
    .then(({ writers }) => {
      for (const member of writers) {
        writerSelect.appendChild(
          h("option", { value: member.name }, `${member.name} (${member.count})`)
        );
      }
    })
    .catch(() => {
      // The list still works without the dropdown; leave "All members" only.
    });

  root.appendChild(
    h(
      "div",
      { class: "shell" },
      h(
        "div",
        { class: "page-title" },
        h("span", { class: "page-title__kicker" }, "member diary"),
        h("h1", { class: "page-title__main" }, "Blog archive"),
        h("span", { class: "page-title__sub" }, "posts kept as they were published")
      ),
      panel("Posts", filterSlot, listSlot, pagerSlot)
    )
  );

  load();
};

/* ------------------------------------------------------------- detail screen */

const fileNameFor = (url) => {
  try {
    const parts = new URL(url, location.href).pathname.split("/").filter(Boolean);
    const file = parts[parts.length - 1] || "image";
    const blogId = parts[parts.length - 2] || "post";
    return `phantom-siita-${blogId}-${file}`;
  } catch {
    return "phantom-siita-image";
  }
};

/**
 * Save the image through a blob so the browser writes a file instead of
 * opening a tab. A cross-origin `download` attribute is ignored, so the anchor
 * only works with a same-origin object URL. `resolveMediaUrl` pins the request
 * to the configured archive origin and the fetch refuses redirects.
 */
const saveImage = async (url) => {
  const safe = resolveMediaUrl(url);
  if (!safe) return;

  try {
    const response = await fetch(safe, { redirect: "error", credentials: "omit" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    const link = h("a", { href: objectUrl, download: fileNameFor(safe) });
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  } catch {
    window.open(safe, "_blank", "noopener");
  }
};

/**
 * Image with a loading placeholder.
 *
 * The media route serves the original file and can take a while on a slow link.
 * An <img> without intrinsic size collapses to its 1px border until the first
 * bytes arrive, which is why a post could look like a stray line for seconds.
 * The frame holds a placeholder in that gap, and the image is revealed once it
 * is fully loaded instead of painting top to bottom.
 *
 * Open and download stay reachable while the frame is loading or failed; a
 * failed image can be retried without leaving the post.
 */
const mediaFigure = (kind, medium, caption, loadingLabel = "loading image") => {
  const noun = kind === "video" ? "poster" : "image";
  let figure;

  const status = h("span", { class: "blog-block__status", role: "status" }, loadingLabel);

  const settle = (loaded) => {
    if (!figure) return;
    figure.classList.remove("is-loading");
    figure.classList.add(loaded ? "is-loaded" : "is-error");
    if (!loaded) status.textContent = `${noun} failed to load`;
  };

  const retry = () => {
    figure.classList.remove("is-error");
    figure.classList.add("is-loading");
    status.textContent = loadingLabel;
    const url = new URL(medium.url, location.href);
    // A failed response can be cached, so retry with a URL the browser has not
    // seen yet. The API ignores the query string.
    url.searchParams.set("retry", String(Date.now()));
    image.src = url.toString();
  };

  const image = h("img", {
    class: "blog-block__media",
    alt: "",
    // Detail images are the content, and a lazy image with no intrinsic size
    // can stay at 0x0 and never be considered visible, so it would never load.
    loading: "eager",
    decoding: "async",
    onload: () => settle(true),
    onerror: () => settle(false),
    src: medium.url,
  });

  const actions = h(
    "div",
    { class: "blog-block__actions" },
    h(
      "a",
      {
        class: "blog-block__action",
        href: medium.url,
        target: "_blank",
        rel: "noopener noreferrer",
        title: `Open ${noun} in new tab`,
        "aria-label": `Open ${noun} in new tab`,
      },
      glyph("external", "glyph--lg")
    ),
    h(
      "button",
      {
        class: "blog-block__action",
        type: "button",
        title: `Download ${noun}`,
        "aria-label": `Download ${noun}`,
        onclick: () => saveImage(medium.url),
      },
      glyph("download", "glyph--lg")
    )
  );

  const overlay = h(
    "div",
    { class: "blog-block__overlay" },
    status,
    h("button", { class: "blog-block__retry", type: "button", onclick: retry }, "retry")
  );

  figure = h(
    "figure",
    { class: `blog-block blog-block--${kind} is-loading` },
    h("div", { class: "blog-block__frame" }, image, overlay, actions),
    caption ? h("figcaption", { class: "muted" }, caption) : null
  );

  // A cached image can already be complete before the load listener runs.
  queueMicrotask(() => {
    if (image.complete && image.naturalWidth > 0) settle(true);
  });

  return figure;
};

/** Render one ordered block, resolving its media by id. */
const blockEl = (block, mediaById) => {
  if (block.type === "text") {
    return h("p", { class: "blog-block blog-block--text" }, block.text);
  }

  const medium = mediaById.get(block.media_id);
  if (!medium) return null;

  if (block.type === "video") {
    // Only the poster was archived; the clip lives on the operator machine, so
    // the frame is shown with a note rather than pretending there is a player.
    return mediaFigure(
      "video",
      medium,
      medium.duration ? `video poster · ${medium.duration}s clip` : "video poster",
      "loading poster"
    );
  }

  return mediaFigure("image", medium);
};

export const renderBlogpost = (root, { navigate }) => {
  const requestedId = new URLSearchParams(location.hash.split("?")[1] || "").get("id");
  // The id comes from the address bar, so it becomes a number here and the raw
  // string is discarded: digits only, the one shape a post id has. Downstream
  // code only ever sees an integer, never the text that was typed or pasted.
  const parsedId = Number.parseInt(requestedId || "", 10);
  const blogId = Number.isSafeInteger(parsedId) && parsedId > 0 ? parsedId : null;

  if (!archiveEnabled() || blogId === null) {
    root.appendChild(
      h(
        "div",
        { class: "shell" },
        panel(
          "Post",
          archiveEnabled()
            ? windowBox("no post selected", h("p", {}, "Pick a post from the archive list."))
            : notConnected()
        ),
        h(
          "div",
          { class: "blog-actions" },
          h("button", { class: "btn btn--ghost", type: "button", onclick: () => navigate("blog") }, "Back to posts")
        )
      )
    );
    return;
  }

  const slot = h("div", { class: "blog-post" });
  root.appendChild(
    h(
      "div",
      { class: "shell" },
      h(
        "div",
        { class: "blog-actions" },
        h("button", { class: "btn btn--ghost", type: "button", onclick: () => navigate("blog") }, "Back to posts")
      ),
      slot
    )
  );

  slot.replaceChildren(loading("loading post"));

  fetchBlog(blogId)
    .then(post => {
      const mediaById = new Map(post.media.map(medium => [medium.id, medium]));

      slot.replaceChildren(
        h(
          "article",
          { class: "panel blog-post__article" },
          h(
            "header",
            { class: "blog-post__head" },
            h("h1", { class: "blog-post__title" }, post.title),
            h("p", { class: "blog-post__meta" }, post.writer, " · ", formatDate(post.published_date)),
            butterflyRow(3)
          ),
          // Walking blocks in order is the whole point: the archive keeps
          // text/image/video interleaving and the renderer must not regroup them.
          ...post.blocks.map(block => blockEl(block, mediaById)).filter(Boolean)
        )
      );

      if (post.media.some(medium => medium.kind === "video")) {
        slot.appendChild(
          notice(
            "Video clips are kept outside the archive, so only a frame from the middle of each clip is shown.",
            "info"
          )
        );
      }
    })
    .catch(error => {
      slot.replaceChildren(errorBox(error instanceof Error ? error.message : String(error)));
    });
};
