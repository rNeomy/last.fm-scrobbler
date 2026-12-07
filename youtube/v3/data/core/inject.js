const MARGIN = 10;
const GAP = 8;

const get = () => document.getElementById('last-fm-core');

// pages where the panel applies
const isWatch = () => location.hostname === 'music.youtube.com' ||
  location.pathname.startsWith('/watch');

// the iframe is created hidden; only a show-worthy signal (countdown, message,
// error) makes it visible
let shown = false;

// the biggest visible player on the page (same lookup as "watch.js")
const player = () => {
  return [...document.querySelectorAll('.html5-video-player')]
    .filter(e => e.offsetWidth > 0)
    .sort((a, b) => b.offsetHeight - a.offsetHeight)
    .shift();
};

// places the panel right below the player, right-aligned to its edge; falls
// back to the bottom-right corner of the window when no player is visible
const position = (count = 0) => {
  const iframe = get();
  if (!iframe || iframe.classList.contains('hidden')) {
    return;
  }
  const w = iframe.offsetWidth;
  const h = iframe.offsetHeight;
  if ((w === 0 || h === 0) && count < 10) {
    return setTimeout(position, 100, count + 1);
  }

  const e = player();
  const r = e && e.getBoundingClientRect();
  let x, y;
  if (r && r.width > 0 && r.bottom > 0) {
    // absolute coordinates: the panel is pinned to the player's spot in the
    // page and scrolls together with it (no scroll handling needed)
    x = r.right + scrollX - w;
    y = r.bottom + GAP + scrollY;
  }
  else {
    const bar = location.hostname === 'music.youtube.com' ? 72 : 0;
    x = innerWidth - MARGIN - w + scrollX;
    y = scrollY + innerHeight - MARGIN - h - bar;
  }
  // keep the panel inside the page's left/top edges
  x = Math.max(MARGIN, x);
  y = Math.max(MARGIN, y);
  iframe.style.left = x + 'px';
  iframe.style.top = y + 'px';
};

// hidden until a show-worthy signal arrives or on pages where scrobbling
// does not apply
const sync = () => {
  const iframe = get();
  if (iframe) {
    iframe.classList.toggle('hidden', shown === false || isWatch() === false);
  }
};

// commands from the panel (the iframe cannot touch its own host element)
window.addEventListener('message', e => {
  const iframe = get();
  if (!iframe || e.source !== iframe.contentWindow) {
    return;
  }
  const {method} = e.data || {};
  if (method === 'show') {
    shown = true;
    sync();
    position();
  }
  else if (method === 'hide') {
    shown = false;
    iframe.classList.remove('expanded');
    sync();
  }
  else if (method === 'expand') {
    // expansion is user-driven (the pill's expand button)
    shown = true;
    sync();
    iframe.classList.add('expanded');
    position();
  }
  else if (method === 'collapse') {
    iframe.classList.remove('expanded');
    position();
  }
});

window.addEventListener('resize', () => position());

// theater mode reflows the page without scroll/resize; re-anchor once it settles
document.addEventListener('yt-set-theater-mode-enabled', () => {
  requestAnimationFrame(() => requestAnimationFrame(position));
}, true);

const add = () => setTimeout(() => {
  // already injected
  if (get()) {
    sync();
    return position();
  }
  if (isWatch() === false) {
    return;
  }

  const iframe = document.createElement('iframe');
  iframe.id = 'last-fm-core';
  iframe.title = 'Last.fm Scrobbler';
  iframe.src = chrome.runtime.getURL('/data/core/index.html');
  // popover="manual" promotes the panel to the top layer, so it always stays
  // above YouTube's UI and never auto-dismisses
  iframe.setAttribute('popover', 'manual');

  iframe.addEventListener('load', () => {
    chrome.runtime.sendMessage({
      method: 'inject',
      file: '/data/core/watch.js'
    }, () => chrome.runtime.lastError);
  }, {
    once: true
  });
  document.documentElement.appendChild(iframe);

  if (typeof iframe.showPopover === 'function') {
    iframe.showPopover();
  }
  // no Popover API; win the z-index war instead
  else {
    iframe.style.zIndex = 2147483647;
  }

  sync();
  position();
}, 100);

// a navigation invalidates the pill until the new video reports a state
window.addEventListener('yt-navigate-finish', () => {
  shown = false;
  add();
});
window.addEventListener('play', () => add(), true);
