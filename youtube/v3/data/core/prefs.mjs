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

// the list prefs must be arrays: the play() pipeline maps and iterates them
// unguarded, while storage may hold legacy/corrupt shapes (older options
// pages saved the raw textarea input, so a list can come back as a plain
// string or null). A non-empty string wraps into a one-element array (the
// common legacy case, e.g. "full album"); any other non-array falls back to
// the default
const arrayKeys = ['categories', 'pretendToBeMusic', 'blacklistAuthors'];

// every value entering the cache passes through here — both the batched
// load below and the "onChanged" listener — so a corrupt shape can never
// enter, no matter when it was written; keys without a special shape pass
// through untouched
const coerce = (key, value) => {
  // a removed key falls back to its default (the "onChanged" removal case);
  // the batched load never yields undefined values
  if (value === undefined) {
    return defaults[key];
  }
  if (arrayKeys.includes(key) && !Array.isArray(value)) {
    return typeof value === 'string' && value.trim() ?
      [value.trim()] : defaults[key];
  }
  return value;
};

// the first play()/show() of a page load must not observe defaults while the
// stored values are still in flight; consumers await this gate once
const ready = new Promise(resolve => {
  chrome.storage.local.get(null, all => {
    for (const [key, value] of Object.entries(all)) {
      cache[key] = coerce(key, value);
    }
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
    cache[key] = coerce(key, newValue);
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
  for (const [key, value] of Object.entries(obj)) {
    cache[key] = coerce(key, value);
  }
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
