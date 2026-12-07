'use strict';

const toast = document.getElementById('toast');

// a fresh message clears the pending timer so it always gets its full display time
let tid;
const notify = msg => {
  clearTimeout(tid);
  toast.textContent = msg;
  tid = window.setTimeout(() => toast.textContent = '', 750);
};

// storage may hold legacy/corrupt shapes (a raw string, null, ...); join
// arrays and pass strings through so a bad value can never abort the restore
// of the remaining preferences
const list = value => Array.isArray(value) ? value.join(', ') :
  (typeof value === 'string' ? value : '');

const restore = () => chrome.storage.local.get({
  categories: ['Music', 'Entertainment'],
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
  actionUrl: 'https://www.last.fm/'
}, prefs => {
  document.getElementById('checkCategory').checked = prefs.checkCategory;
  document.getElementById('filter').checked = prefs.filter;
  document.getElementById('hideOnUnsupportedCategory').checked = prefs.hideOnUnsupportedCategory;
  document.getElementById('hideOnShortDuration').checked = prefs.hideOnShortDuration;
  document.getElementById('hideOnBlacklist').checked = prefs.hideOnBlacklist;
  document.getElementById('hideOnUnknownTrack').checked = prefs.hideOnUnknownTrack;
  document.getElementById('hidePanel').checked = prefs.hidePanel;
  document.getElementById('expanded').checked = prefs.expanded;
  document.getElementById('categories').value = list(prefs.categories);
  document.getElementById('blacklistAuthors').value = list(prefs.blacklistAuthors);
  document.getElementById('minTime').value = prefs.minTime;
  document.getElementById('actionUrl').value = prefs.actionUrl;
});
restore();

// keep the lists single-line while typing (Enter is swallowed); pasted
// newlines are tolerated and treated as separators on save
for (const id of ['categories', 'blacklistAuthors']) {
  document.getElementById(id).addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
    }
  });
}

document.getElementById('save').addEventListener('click', () => {
  chrome.storage.local.set({
    filter: document.getElementById('filter').checked,
    checkCategory: document.getElementById('checkCategory').checked,
    hideOnUnsupportedCategory: document.getElementById('hideOnUnsupportedCategory').checked,
    hideOnShortDuration: document.getElementById('hideOnShortDuration').checked,
    hideOnBlacklist: document.getElementById('hideOnBlacklist').checked,
    hideOnUnknownTrack: document.getElementById('hideOnUnknownTrack').checked,
    hidePanel: document.getElementById('hidePanel').checked,
    expanded: document.getElementById('expanded').checked,
    categories: document.getElementById('categories').value.split(/\s*[\r\n,]+\s*/).filter((s, i, l) => s && l.indexOf(s) === i),
    blacklistAuthors: document.getElementById('blacklistAuthors').value.split(/\s*[\r\n,]+\s*/).filter((s, i, l) => s && l.indexOf(s) === i),
    // empty/NaN/zero falls back to the default, negatives are clamped to 1,
    // and the countdown consumes at most 1 hour (the track duration caps it)
    minTime: Math.min(Math.max(1, Math.round(+document.getElementById('minTime').value) || 30), 3600),
    actionUrl: document.getElementById('actionUrl').value.trim()
  }, () => {
    notify('Options saved');
    restore();
  });
});
// reset
document.getElementById('reset').addEventListener('click', e => {
  if (e.detail === 1) {
    notify('Double-click to reset!');
  }
  else {
    localStorage.clear();
    chrome.storage.local.clear(() => {
      chrome.runtime.reload();
      window.close();
    });
  }
});
// support
document.getElementById('support').addEventListener('click', () => chrome.tabs.create({
  url: chrome.runtime.getManifest().homepage_url + '&rd=donate'
}));
// clean
document.getElementById('clean').addEventListener('click', () => chrome.storage.local.set({
  renames: {}
}, () => {
  notify('Done!');
}));
