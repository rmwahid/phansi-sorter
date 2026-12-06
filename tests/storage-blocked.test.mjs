// Storage-blocked behaviour tests.
//
// Private windows and hardened profiles do not just return null from
// localStorage, they throw on the property access itself. That used to abort the
// boot and leave a blank page, so the store has to degrade to "nothing is
// remembered" while the app keeps working.

import test from "node:test";
import assert from "node:assert/strict";

const boom = () => {
  throw new DOMException("The operation is insecure.", "SecurityError");
};

// Throwing accessors, the way a blocked origin behaves.
Object.defineProperty(globalThis, "localStorage", { get: boom, configurable: true });

const {
  activeSongIds,
  createSession,
  defaultDraftState,
  loadDraft,
  loadSession,
  saveDraft,
  saveSession,
  clearSession,
} = await import("../js/lib/store.js");

const { songs } = await import("../js/data/songs.js");

test("loading returns null instead of throwing when storage is blocked", () => {
  assert.equal(loadSession(), null);
  assert.equal(loadDraft(), null);
});

test("saving does not throw when storage is blocked", () => {
  const session = createSession({ songIds: songs.slice(0, 3).map((song) => song.id), filterLabel: "test" });
  assert.doesNotThrow(() => saveSession(session));
  assert.doesNotThrow(() => saveDraft(defaultDraftState()));
  assert.doesNotThrow(() => clearSession());
});

test("the default draft still works without persistence", () => {
  const draft = defaultDraftState();
  assert.equal(activeSongIds(draft).length, songs.length);
});
