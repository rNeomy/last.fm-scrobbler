import {toast, tools, render} from './helper.mjs';
import {lastfm} from '../lastfm/lastfm.mjs';

// commands for inject.js (the script that owns the iframe element in the page)
const post = method => window.parent.postMessage({
  method
}, '*');

// the toolbar button's tooltip (and "!" badge) keep the last skip/error reason
// alive even when the floating panel is hidden and no toast can be shown
const reason = (message, kind) => chrome.runtime.sendMessage({
  method: 'set-title',
  message,
  kind
}).catch(() => {});

// the countdown is visible in the pill and in the expanded panel
const showTimer = value => {
  document.getElementById('ptimer').textContent = value;
  document.getElementById('timer').textContent = value;
};

// the pill hides when there is nothing left to show
const hide = () => {
  document.body.dataset.ui = 'pill';
  post('hide');
};

// surfaces the panel as the pill or, when configured, the expanded panel;
// never shows anything at all when the floating panel is hidden entirely
const show = () => chrome.storage.local.get({
  hidePanel: false,
  expanded: false
}, prefs => {
  if (prefs.hidePanel) {
    return post('hide');
  }
  if (prefs.expanded) {
    document.body.dataset.ui = 'panel';
    post('expand');
  }
  else {
    post('show');
  }
});

// find artist and track name
self.parse = (data, suggestedTitle) => new Promise(resolve => {
  let {title, author} = data;
  title = suggestedTitle || title;
  title = tools.clean(title, 'title');

  let artist = author;
  let track = title;

  const separators = tools.separators.filter(s => title.includes(s));
  if (separators.length) {
    [artist, track] = title.split(separators[0]);
  }

  artist = tools.clean(artist, 'artist');
  track = tools.clean(track, 'track');

  resolve({artist, track});
});

const error = e => {
  reason(e.message, 'error');
  document.body.dataset.mode = 'error';
  // the pill shows a short message; expanding reveals the full one
  document.body.dataset.ui = 'pill';
  post('collapse');
  show();
  const n = document.getElementById('submit');
  n.disabled = true;
  console.error(e);
  toast(e.message, 20, hide, 'Error');
};

const timer = {
  id: -1,
  duration: 30,
  mode: 'active', // disabled, active, paused
  get: () => {
    const duration = timer.duration;
    return ('0' + Math.floor(duration / 60)).substr(-2) + ':' + ('0' + duration % 60).substr(-2);
  },
  update: () => {
    timer.duration -= 1;
    if (timer.duration === 0) {
      timer.stop();
      document.getElementById('submit').click();
    }
    else {
      showTimer(timer.get());
      render();
    }
  },
  stop() {
    clearInterval(timer.id);
    timer.mode = 'disabled';
    timer.paused = false;
    showTimer('00:00');
    render();
    setPause();
  },
  set(duration) {
    chrome.storage.local.get({
      minTime: 30
    }, prefs => {
      timer.now = Date.now();
      timer.duration = Math.min(Math.round(duration) - 10, prefs.minTime);
      timer.stop();
      timer.mode = 'active';
      if (timer.mode === 'active') {
        clearInterval(timer.id);
        timer.id = setInterval(timer.update, 1000);
      }
      // clear the parsing message in both branches
      toast('');
      // a track detected while the player is paused starts paused
      if (timer.startPaused) {
        timer.startPaused = false;
        timer.pause();
      }
      else {
        // first counting value lands in the same paint
        timer.update();
        setPause();
      }
    });
  },
  pause() {
    // one shared paused flag, written by both the player and the button
    if (timer.mode === 'active' && !timer.paused) {
      clearInterval(timer.id);
      timer.paused = true;
      showTimer('paused');
      render();
      setPause();
    }
  },
  resume() {
    if (timer.mode === 'active' && timer.paused) {
      timer.paused = false;
      clearInterval(timer.id);
      timer.id = setInterval(timer.update, 1000);
      timer.update();
      setPause();
    }
  }
};

// the pause/resume buttons mirror the countdown state
const setPause = () => {
  const title = timer.paused ? 'Resume timer' : 'Pause timer';
  const disabled = timer.mode !== 'active';
  for (const id of ['ppause', 'pause']) {
    const e = document.getElementById(id);
    e.classList.toggle('paused', Boolean(timer.paused));
    e.title = title;
    e.disabled = disabled;
  }
};

const play = request => {
  // a new track invalidates the previous track's tooltip and badge
  reason('');
  document.body.dataset.mode = 'parsing';
  document.getElementById('artist').value = '';
  document.getElementById('track').value = '';
  showTimer('00:00');
  toast('parsing...', -1);

  const {data, duration, title, state} = request;
  let {category} = request;

  timer.mode = state === 1 ? 'active' : 'disabled';
  timer.startPaused = state !== 1;

  const channel = (data.author || '').replace(/vevo/i, '');

  console.info('Channel:', channel, 'Category:', category);

  chrome.storage.local.get({
    categories: ['Music', 'Entertainment'],
    pretendToBeMusic: ['full album'],
    blacklistAuthors: [],
    checkCategory: true,
    hideOnUnsupportedCategory: true,
    hideOnShortDuration: true,
    hideOnBlacklist: true,
    hideOnUnknownTrack: true
  }, async prefs => {
    const skip = (msg, duration = 10, silent = false) => {
      reason(msg, 'skip');
      document.body.dataset.mode = 'skip';
      document.body.dataset.ui = 'pill';
      if (silent) {
        // nothing to display; the panel goes away without a message
        console.info(msg);
        // a player state change must not re-surface the panel either
        timer.mode = 'disabled';
        hide();
      }
      else {
        // the pill shows a short message; expanding reveals the full one
        post('collapse');
        show();
        toast(msg, duration, hide, 'Skipped');
      }
    };

    // https://github.com/rNeomy/last.fm-scrobbler/issues/29
    if (prefs.pretendToBeMusic.length && prefs.categories.includes(category) === false) {
      const t = data.title.toLowerCase();
      for (const word of prefs.pretendToBeMusic) {
        if (t.includes(word)) {
          category = 'Music';
          break;
        }
      }
    }

    // whether this track is going to be skipped without any message
    const silent = (prefs.categories.indexOf(category) === -1 && prefs.checkCategory && prefs.hideOnUnsupportedCategory) ||
      (duration <= 30 && prefs.hideOnShortDuration) ||
      (prefs.blacklistAuthors.map(s => s.toLowerCase()).indexOf(channel.toLowerCase()) !== -1 && prefs.hideOnBlacklist);

    // the pill stays hidden until the player reaches a real state
    if (state !== -1 && state !== 3 && silent === false) {
      show();
    }

    if (prefs.categories.indexOf(category) === -1 && prefs.checkCategory) {
      skip(`Scrobbling skipped ("${category}" category is not listed)`, 10, prefs.hideOnUnsupportedCategory);
    }
    else if (duration <= 30) {
      skip(`Scrobbling skipped. Duration is ${duration}s (Less than 30 seconds)`, 10, prefs.hideOnShortDuration);
    }
    else if (prefs.blacklistAuthors.map(s => s.toLowerCase()).indexOf(channel.toLowerCase()) !== -1) {
      skip(`Scrobbling skipped ("${channel}" is in the blacklist)`, 10, prefs.hideOnBlacklist);
    }
    else {
      const o = await self.parse(data, title);
      let {artist} = o;
      const {track} = o;

      chrome.storage.local.get({
        'filter': true
      }, ({filter}) => {
        if (filter) {
          artist = tools.filter(artist);
        }

        document.body.dataset.mode = 'submit';
        document.getElementById('artist').value = artist || '';
        document.getElementById('track').value = track || '';

        document.getElementById('duration').value = duration;

        if (artist && track) {
          const e = document.getElementById('submit');
          e.value = 'Submit';
          e.disabled = false;

          // track.getInfo requires a Last.fm Pro subscription since Dec 1, 2026
          // (issue #35); scrobbling methods remain free. Report now-playing
          // (optional) only when a session already exists and start the counter
          // right away. track.scrobble authenticates on demand.
          chrome.storage.local.get({
            session: null
          }, ({session}) => {
            if (session) {
              lastfm.call({
                method: 'track.updateNowPlaying',
                artist,
                track
              }).catch(e => console.warn('updateNowPlaying failed:', e));
            }
            // start counter
            timer.set(duration);
          });
        }
        else {
          skip('Scrobbling skipped (Unknown artist or track)', 20, prefs.hideOnUnknownTrack);
        }
      });
    }
  });
};

// this is called when a new track is played; only the page hosting the panel
// (the frame where "watch.js" runs) may talk to it — anything else, e.g. other
// frames or scripts, is rejected. Mirrors the source check in "inject.js"
window.addEventListener('message', e => {
  if (e.source !== window.parent) {
    return;
  }
  const {method} = e.data || {};
  if (method === 'play') {
    play(e.data);
  }
  else if (method === 'state') {
    // a real state surfaces the panel while a countdown pipeline exists
    if (e.data.state !== -1 && e.data.state !== 3 && timer.mode === 'active') {
      show();
    }
    timer[e.data.state === 1 ? 'resume' : 'pause']();
  }
  else if (method === 'styling') {
    if (e.data.dark) {
      document.documentElement.classList.add('dark');
    }
  }
});

document.querySelector('form').addEventListener('submit', e => {
  e.preventDefault();
  timer.stop();
  document.body.dataset.mode = 'perform';
  document.getElementById('submit').disabled = true;

  const track = document.getElementById('track').value;
  const artist = document.getElementById('artist').value;

  lastfm.call({
    method: 'track.scrobble',
    track,
    artist,
    timestamp: (timer.now || performance.timeOrigin) / 1000
  }).then(() => document.getElementById('close').click()).catch(error);
});

document.getElementById('expand').addEventListener('click', () => {
  document.body.dataset.ui = 'panel';
  post('expand');
});

document.getElementById('collapse').addEventListener('click', () => {
  document.body.dataset.ui = 'pill';
  post('collapse');
});

const close = () => {
  hide();
  timer.stop();
};

document.getElementById('close').addEventListener('click', close);
document.getElementById('pclose').addEventListener('click', close);

const togglePause = () => timer.paused ? timer.resume() : timer.pause();

document.getElementById('ppause').addEventListener('click', togglePause);
document.getElementById('pause').addEventListener('click', togglePause);

// stop counting on edit
document.getElementById('artist').addEventListener('input', () => timer.stop());
document.getElementById('track').addEventListener('input', () => timer.stop());
