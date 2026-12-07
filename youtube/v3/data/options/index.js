'use strict';

const toast = document.getElementById('toast');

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
  document.getElementById('categories').value = prefs.categories.join(', ');
  document.getElementById('blacklistAuthors').value = prefs.blacklistAuthors.join(', ');
  document.getElementById('minTime').value = prefs.minTime;
  document.getElementById('actionUrl').value = prefs.actionUrl;
});
restore();

// these textareas only support comma-separated lists; do not insert newlines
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
    categories: document.getElementById('categories').value.split(/\s*,\s*/).filter((s, i, l) => s && l.indexOf(s) === i),
    blacklistAuthors: document.getElementById('blacklistAuthors').value.split(/\s*,\s*/).filter((s, i, l) => s && l.indexOf(s) === i),
    // invalid input (empty, NaN, non-positive) falls back to the default; the
    // countdown consumes at most 1 hour (the track duration caps it anyway)
    minTime: Math.min(Math.max(1, Math.round(+document.getElementById('minTime').value) || 30), 3600),
    actionUrl: document.getElementById('actionUrl').value.trim()
  }, () => {
    toast.textContent = 'Options saved';
    window.setTimeout(() => toast.textContent = '', 750);
    restore();
  });
});
// reset
document.getElementById('reset').addEventListener('click', e => {
  if (e.detail === 1) {
    toast.textContent = 'Double-click to reset!';
    window.setTimeout(() => toast.textContent = '', 750);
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
  toast.textContent = 'Done!';
  window.setTimeout(() => toast.textContent = '', 750);
}));
