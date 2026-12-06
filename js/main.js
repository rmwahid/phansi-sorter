// App shell: page mode (red / black), entry gate and the hash router.

import { h, mount } from "./lib/dom.js";
import { initAnalytics, track, trackPageview } from "./lib/analytics.js";
import { butterflyRow, floatingButterflies } from "./views/common.js";
import { renderMenu } from "./views/menu.js";
import { renderSetup } from "./views/setup.js";
import { renderVote } from "./views/vote.js";
import { renderResult } from "./views/result.js";
import { renderBlog, renderBlogpost } from "./views/blog.js";

const MODE_KEY = "phansiMode";
const GATE_KEY = "phansiGate";

/* ------------------------------------------------------------------- storage */

// Some browser setups throw on storage access (private windows, blocked
// third-party storage, hardened profiles). A throw while reading the page mode
// used to abort the whole boot and leave a red empty page with no hint why, so
// every access goes through these wrappers: the app runs, it just forgets the
// mode and the entry gate.
//
// The storage object is resolved *inside* the try on purpose. Passing
// `sessionStorage` as an argument would evaluate the property getter at the call
// site, outside the guard, and throw exactly as before.
const storageOf = () => (globalThis.sessionStorage ? window.sessionStorage : null);

const readStored = (key) => {
  try {
    return storageOf()?.getItem(key) ?? null;
  } catch {
    return null;
  }
};

const writeStored = (key, value) => {
  try {
    storageOf()?.setItem(key, value);
  } catch {
    // Nothing to do: the value simply does not survive a reload.
  }
};

/* ---------------------------------------------------------------------- mode */

const readMode = () => (readStored(MODE_KEY) === "black" ? "black" : "red");

const applyMode = (mode) => {
  document.body.classList.toggle("mode-black", mode === "black");
  document.body.classList.toggle("mode-red", mode !== "black");
  writeStored(MODE_KEY, mode);
  for (const dot of document.querySelectorAll(".mode-dot")) {
    dot.setAttribute("aria-pressed", String(dot.dataset.mode === mode));
  }
};

/* --------------------------------------------------------------------- gate */

const setupGate = () => {
  const intro = document.getElementById("intro");
  const app = document.getElementById("app");

  const enter = () => {
    writeStored(GATE_KEY, "yes");
    intro.hidden = true;
    app.hidden = false;
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  };

  if (readStored(GATE_KEY) === "yes") {
    intro.hidden = true;
    app.hidden = false;
    return;
  }

  intro.hidden = false;
  app.hidden = true;

  mount(
    document.getElementById("intro-slot"),
    h("img", {
      class: "intro__logo-mark",
      src: "assets/logo/phantomsiita-wordmark.svg",
      alt: "Phantom Siita",
    }),
    h("p", { class: "intro__tool" }, "song sorter"),
    h("p", { class: "intro__question" }, "Are you a Phantom Siita friend?"),
    h("span", { class: "intro__butterflies" }, butterflyRow(3)),
    h(
      "div",
      { class: "intro__actions" },
      h("button", { type: "button", class: "btn btn--primary btn--big", onclick: enter }, "YES"),
      h(
        "button",
        {
          type: "button",
          class: "btn btn--ghost",
          onclick: () => window.open("https://phantomsiita.com/", "_blank", "noopener"),
        },
        "who?"
      )
    )
  );
};

/* ------------------------------------------------------------------- router */

const views = {
  menu: renderMenu,
  setup: renderSetup,
  vote: renderVote,
  result: renderResult,
  blog: renderBlog,
  blogpost: renderBlogpost,
};

let cleanup = null;

/** Route name, ignoring any query string: `#/blogpost?id=203` -> `blogpost`. */
const currentName = () => {
  const hash = location.hash.replace(/^#\/?/, "");
  const name = hash.split("?")[0];
  return Object.prototype.hasOwnProperty.call(views, name) ? name : "menu";
};

const go = (name, { replace = false } = {}) => {
  const hash = name === "menu" ? "#/" : `#/${name}`;
  if (replace) {
    history.replaceState(null, "", hash);
    route();
  } else if (location.hash === hash) {
    route();
  } else {
    location.hash = hash;
  }
};

const route = () => {
  const name = currentName();
  const view = document.getElementById("view");
  if (cleanup) {
    try {
      cleanup();
    } catch (error) {
      console.error("view cleanup failed", error);
    }
    cleanup = null;
  }
  view.textContent = "";
  try {
    const result = views[name](view, { navigate: go, mode: readMode() });
    cleanup = typeof result === "function" ? result : null;
  } catch (error) {
    // A view that throws used to leave an empty page with no explanation. Show
    // the failure on the page instead: the app is a single page, so a silent
    // blank screen is indistinguishable from "nothing loaded".
    console.error(`view ${name} failed`, error);
    view.replaceChildren(
      h(
        "div",
        { class: "shell" },
        h(
          "div",
          { class: "window" },
          h("div", { class: "window__bar" }, "runtime error"),
          h(
            "div",
            { class: "window__text" },
            h("p", {}, `The ${name} screen failed to start.`),
            h("p", { class: "muted" }, String(error instanceof Error ? error.message : error))
          )
        )
      )
    );
  }
  // Butterflies drifting along the edges, refreshed on every visit.
  view.appendChild(floatingButterflies(name === "vote" ? 2 : 4));
  window.scrollTo(0, 0);
  trackPageview(location.hash.replace(/^#/, "") || "/");
};

/* -------------------------------------------------------------------- shell */

const setupShell = () => {
  for (const dot of document.querySelectorAll(".mode-dot")) {
    dot.addEventListener("click", () => {
      applyMode(dot.dataset.mode);
      track("mode-change", { mode: dot.dataset.mode });
    });
  }
};

/* ---------------------------------------------------------------------- boot */

/**
 * Boot failures are the one case the app cannot report through a view, so they
 * get reported straight into the page. Without this a thrown error during boot
 * left both #intro and #app hidden, which renders as a blank page (red or
 * black) with nothing to diagnose.
 */
const reportBootFailure = (error) => {
  console.error("boot failed", error);
  document.getElementById("boot-note")?.remove();
  const intro = document.getElementById("intro");
  const app = document.getElementById("app");
  if (intro) intro.hidden = true;
  if (app) app.hidden = false;

  const view = document.getElementById("view");
  if (!view) return;
  view.replaceChildren(
    h(
      "div",
      { class: "shell" },
      h(
        "div",
        { class: "window" },
        h("div", { class: "window__bar" }, "startup error"),
        h(
          "div",
          { class: "window__text" },
          h("p", {}, "The app could not start in this browser."),
          h("p", { class: "muted" }, String(error instanceof Error ? error.message : error)),
          h(
            "p",
            { class: "muted" },
            "If this is a private window or a hardened profile, storage access is the usual cause."
          )
        )
      )
    )
  );
};

try {
  // Tells the inline watchdog in index.html that the module did load, so it
  // stops waiting instead of reporting a startup failure.
  window.__phansiBooted = true;

  // The app is alive: drop the placeholder before anything else so it can never
  // be mistaken for the real screen.
  document.getElementById("boot-note")?.remove();

  setupShell();
  applyMode(readMode());
  setupGate();
  initAnalytics();
  window.addEventListener("hashchange", route);
  route();
} catch (error) {
  reportBootFailure(error);
}
