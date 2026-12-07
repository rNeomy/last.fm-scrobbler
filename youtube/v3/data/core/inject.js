const MARGIN = 10;
const GAP = 8;

const get = () => document.getElementById('last-fm-core');

// pages where the panel applies
const isWatch = () => location.hostname === 'music.youtube.com' ||
  location.pathname.startsWith('/watch');

// the iframe is created hidden; only a show-worthy signal (countdown, message,
// error) makes it visible
let shown = false;

// the biggest visible player on the page (same lookup as "watch.js", which
// falls back to the tallest player when nothing is visible, since it must
// keep reading from a zero-sized one). One pass keeps the tallest visible
// element instead of a sort that reads layout inside its comparator; the
// winner is cached and only re-scanned once it leaves the DOM (navigations
// invalidate it below)
let cachedPlayer = null;
const player = () => {
  if (cachedPlayer?.isConnected && cachedPlayer.offsetWidth > 0) {
    return cachedPlayer;
  }
  let e, h = -1;
  for (const c of document.querySelectorAll('.html5-video-player')) {
    const ch = c.offsetHeight;
    if (c.offsetWidth > 0 && ch > h) {
      e = c;
      h = ch;
    }
  }
  cachedPlayer = e || null;
  return cachedPlayer;
};

// places the panel right below the player, right-aligned to its edge; falls
// back to the bottom-right corner of the window when no player is visible
// pending zero-size retry; a fresh call supersedes it, so overlapping
// invocations never stack parallel timer chains
let retry = 0;
const position = (count = 0) => {
  clearTimeout(retry);
  const iframe = get();
  if (!iframe || iframe.classList.contains('hidden')) {
    return;
  }
  const w = iframe.offsetWidth;
  const h = iframe.offsetHeight;
  if ((w === 0 || h === 0) && count < 10) {
    retry = setTimeout(position, 100, count + 1);
    return;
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
  // keep the panel inside the visible page; the right edge is clamped to the
  // layout viewport (which excludes the scrollbar) so it never slides under
  // it, while left/top wins when the two cannot hold at once. y gets no
  // bottom clamp on purpose: the panel is page-anchored below the player and
  // scrolls together with it, so below-the-fold is expected and reachable
  x = Math.min(x, scrollX + document.documentElement.clientWidth - MARGIN - w);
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

// one positioning run per animation frame: resize fires continuously during
// a window drag and every call would otherwise read layout right after the
// previous call's style writes (forced reflow per event)
let raf = 0;
const schedule = () => {
  if (raf) {
    return;
  }
  raf = requestAnimationFrame(() => {
    raf = 0;
    position();
  });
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
    schedule();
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
    schedule();
  }
  else if (method === 'collapse') {
    iframe.classList.remove('expanded');
    schedule();
  }
});

window.addEventListener('resize', schedule);

// theater mode reflows the page without scroll/resize; re-anchor once it settles
document.addEventListener('yt-set-theater-mode-enabled', () => {
  requestAnimationFrame(() => requestAnimationFrame(schedule));
}, true);

const add = () => {
  // already injected: only re-sync visibility; a play event is not a layout
  // change, so no timer and no re-position
  if (get()) {
    return sync();
  }
  setTimeout(() => {
    // injected in the meantime
    if (get()) {
      sync();
      return schedule();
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
        method: 'inject'
      }, () => chrome.runtime.lastError);
    }, {
      once: true
    });
    document.documentElement.appendChild(iframe);

    // visibility and placement first: a showPopover() throw (e.g. a not yet
    // active prerendered document) must not abort the panel's setup; calling
    // it on an already shown popover is a no-op, not an error
    sync();
    schedule();

    if (typeof iframe.showPopover === 'function') {
      iframe.showPopover();
    }
    // no Popover API; win the z-index war instead
    else {
      iframe.style.zIndex = 2147483647;
    }
  }, 100);
};

// a navigation invalidates the pill until the new video reports a state
window.addEventListener('yt-navigate-finish', () => {
  cachedPlayer = null;
  shown = false;
  add();
});
window.addEventListener('play', () => add(), true);
