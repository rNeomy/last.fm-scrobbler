// one batched "storage.local" read per page load feeds this in-memory cache;
// the play() pipeline, the panel visibility and the Last.fm session used to
// issue sequential chrome.storage round-trips per track (and per player state
// change), each gating the next step of the chain

// single source of truth for the default values; these used to be duplicated
// in "index.mjs", "plug-ins/parse.js" and the options page
const defaults = {
  categories: ['Music', 'Entertainment'],
  pretendToBeMusic: ['full album'],
  blacklistAuthors: [],
  checkCategory: true,
  filter: true,
  hideOnUnsupportedCategory: true,
  hideOnShortDuration: true,
  hideOnBlacklist: true,
  hideOnUnknownTrack: true,
  hidePanel: false,
  expanded: false,
  minTime: 30,
  renames: {},
  session: null
};

const cache = {
  ...defaults
};

// the first play()/show() of a page load must not observe defaults while the
// stored values are still in flight; consumers await this gate once
const ready = new Promise(resolve => {
  chrome.storage.local.get(null, all => {
    Object.assign(cache, all);
    resolve();
  });
});

// fires in every context (options page saves, worker writes, and this
// context's own writes); a removed key (the options page "reset" runs
// "storage.local.clear") falls back to its default, matching the old
// "get({key: defaultValue})" semantics
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') {
    return;
  }
  for (const [key, {newValue}] of Object.entries(changes)) {
    cache[key] = newValue === undefined ? defaults[key] : newValue;
  }
});

const get = key => cache[key];

// synchronous snapshot of every pref; play() destructures once per pipeline
// so a pref changed mid-pipeline applies to the next track, exactly like the
// old per-callback reads did
const snapshot = () => ({
  ...cache
});

// write-through: the cache is updated synchronously so a read right after a
// write (e.g. "lastfm.authenticate" storing the session and the recursive
// "lastfm.call" retry reading it back) cannot observe a stale value; a failed
// write leaves the cache ahead of storage, which callers already treat as
// fatal (they reject)
const set = obj => new Promise((resolve, reject) => {
  Object.assign(cache, obj);
  chrome.storage.local.set(obj, () => {
    if (chrome.runtime.lastError) {
      reject(chrome.runtime.lastError);
    }
    else {
      resolve();
    }
  });
});

const prefs = {
  get,
  snapshot,
  set,
  ready
};

// "plug-ins/parse.js" is a classic script and cannot import modules; the
// script order in "index.html" guarantees it runs after this module
self.prefs = prefs;

export {
  prefs
};
