import {toast, tools, render} from './helper.mjs';
import {lastfm} from '../lastfm/lastfm.mjs';

// commands for inject.js (the script that owns the iframe element in the page)
const post = method => window.parent.postMessage({
  method
}, '*');

// the toolbar button's tooltip (and "!" skip / "e" error badges) keep the
// last skip/error reason alive even when the floating panel is hidden and no
// toast can be shown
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
  // watch.js posts an empty "data" object when the player API never became
  // ready; empty results make the caller skip the track instead of crashing
  let {title = '', author = ''} = data || {};
  title = suggestedTitle || title;
  title = tools.clean(title, 'title');

  let artist = author;
  let track = title;

  // the intended separator is the most deliberate one: spaced variants
  // (e.g. " - ") beat unspaced ones ("/" inside names like AC/DC), then the
  // earliest position wins and ties go to the longest match (" -- " over
  // "--"). Everything after the first hit belongs to the track, so titles
  // like "Artist - Track - Remix" do not lose their tail
  const cands = tools.separators
    .filter(s => title.includes(s))
    .map(s => ({s, i: title.indexOf(s)}));
  if (cands.length) {
    const spaced = cands.filter(({s}) => s.startsWith(' ') && s.endsWith(' '));
    const {s, i} = (spaced.length ? spaced : cands).reduce((b, c) =>
      !b || c.i < b.i || (c.i === b.i && c.s.length > b.s.length) ? c : b
    , null);
    artist = title.slice(0, i);
    track = title.slice(i + s.length);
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

// a failed scrobble must stay retryable: the inputs still hold this track,
// so restore the "submit" mode (error mode hides them), re-enable the
// button, and cancel the 20s auto-hide that would make it unreachable
const scrobbleFailed = e => {
  error(e);
  toast(e.message, 0, null, 'Error');
  document.body.dataset.mode = 'submit';
  document.getElementById('submit').disabled = false;
};

// sequence token for the async play() pipeline: chrome.storage callbacks may
// resolve out of order (and user actions may land mid-pipeline), so every
// checkpoint below bails out unless it still belongs to the newest track
let playSeq = 0;

const timer = {
  id: -1,
  duration: 30, // remaining seconds; recomputed from "endAt" on every tick
  endAt: 0, // wall-clock deadline (ms); immune to tab throttling drift
  mode: 'active', // disabled, active, paused
  get: () => {
    const duration = Math.max(0, timer.duration);
    const minutes = Math.floor(duration / 60);
    // only the seconds field is guaranteed to be 0-59; minutes may exceed 99
    return (minutes < 100 ? ('0' + minutes).substr(-2) : minutes) +
      ':' + ('0' + duration % 60).substr(-2);
  },
  // (re)arms the interval from the remaining seconds and paints the current
  // value without consuming one; every (re)start must go through this
  start() {
    timer.endAt = Date.now() + timer.duration * 1000;
    clearInterval(timer.id);
    timer.id = setInterval(timer.update, 1000);
    showTimer(timer.get());
    render();
  },
  update: () => {
    // derive the remaining time from the deadline, not from the number of
    // ticks received: throttled or suspended tabs catch up on the next tick;
    // rounded up so the scrobble never fires a moment before it is due
    timer.duration = Math.ceil((timer.endAt - Date.now()) / 1000);
    if (timer.duration <= 0) {
      timer.stop();
      // submit what the timer started counting: the inputs may already be
      // cleared or overwritten by a newer track by the time the countdown
      // reaches zero
      doScrobble(timer.pending.artist, timer.pending.track)
        .then(() => document.getElementById('close').click())
        .catch(scrobbleFailed);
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
  set(duration, seq, startPaused) {
    chrome.storage.local.get({
      minTime: 30
    }, prefs => {
      // a stale track's request (or one already stopped by the user) must
      // not arm the countdown
      if (seq !== playSeq) {
        return;
      }
      // the scrobble timestamp is the playback start, not the arm time: a
      // track detected while paused starts counting on its first resume, so
      // stamp there instead (0 = no stamp yet)
      timer.now = startPaused ? 0 : Date.now();
      // self-heal a corrupt minTime (older options pages saved the raw
      // input, so NaN, 0 and negatives may already be in storage)
      const minTime = Math.round(prefs.minTime);
      timer.duration = Math.min(Math.round(duration) - 10, minTime > 0 ? minTime : 30);
      timer.stop();
      timer.mode = 'active';
      // remember what this countdown is for; the inputs may change before
      // the countdown reaches zero
      timer.pending = {
        artist: document.getElementById('artist').value,
        track: document.getElementById('track').value
      };
      // clear the parsing message in both branches
      toast('');
      // a track detected while the player is paused starts paused; so does
      // one whose player (or user) paused while the pipeline was running
      if (startPaused) {
        timer.start();
        timer.pause();
      }
      else {
        // the first counting value lands in the same paint, and the
        // countdown is a full duration long (nothing is consumed up front)
        timer.start();
        setPause();
      }
    });
  },
  pause() {
    // one shared paused flag, written by both the player and the button
    if (timer.mode === 'active' && !timer.paused) {
      clearInterval(timer.id);
      // freeze the remaining wall-clock time; a paused countdown must not
      // fire, and resuming restarts from exactly where it stopped
      timer.duration = Math.max(0, Math.ceil((timer.endAt - Date.now()) / 1000));
      timer.paused = true;
      showTimer('paused');
      render();
      setPause();
    }
  },
  resume() {
    if (timer.mode === 'active' && timer.paused) {
      timer.paused = false;
      // the first resume marks the playback start of a track that was
      // detected while paused; later resumes keep the original stamp
      timer.now = timer.now || Date.now();
      // restart from the frozen remainder; no second is consumed up front
      timer.start();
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
  // any newer play() or user action invalidates this pipeline; every async
  // checkpoint below re-validates the token before touching the DOM or timer
  const seq = ++playSeq;

  // a new track invalidates the previous track's tooltip and badge
  reason('');
  document.body.dataset.mode = 'parsing';
  document.getElementById('artist').value = '';
  document.getElementById('track').value = '';
  showTimer('00:00');
  // ...and its scrobble timestamp: a stale stamp from the previous track
  // must not leak into a manual submit before the new countdown arms
  timer.now = 0;
  toast('parsing...', -1);

  // a malformed message (no data/duration) must land in the skip path, not
  // crash the pipeline
  const {data = {}, duration = 0, title, state = -1} = request;
  let {category} = request;

  // one shared flag: the countdown starts paused when the player is not
  // playing yet
  const startPaused = state !== 1;
  timer.mode = state === 1 ? 'active' : 'disabled';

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
    // a newer track took over while the prefs were being fetched
    if (seq !== playSeq) {
      return;
    }
    // an unexpected failure must surface the error UI; an escape here
    // would leave the panel stuck on the "parsing..." toast forever
    try {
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
        const t = (data.title || '').toLowerCase();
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
        // "parse" reads the renames storage internally; the track may be
        // stale by the time its result lands
        if (seq !== playSeq) {
          return;
        }
        let {artist} = o;
        const {track} = o;

        chrome.storage.local.get({
          'filter': true
        }, ({filter}) => {
          if (seq !== playSeq) {
            return;
          }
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
              if (seq !== playSeq) {
                return;
              }
              if (session) {
                lastfm.call({
                  method: 'track.updateNowPlaying',
                  artist,
                  track
                }).catch(e => console.warn('updateNowPlaying failed:', e));
              }
              // start counter; the countdown inherits a pause that happened
              // while this pipeline was running
              timer.set(duration, seq, startPaused || timer.paused);
            });
          }
          else {
            skip('Scrobbling skipped (Unknown artist or track)', 20, prefs.hideOnUnknownTrack);
          }
        });
      }
    }
    catch (e) {
      error(e);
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

// the scrobble timestamp: the track's playback start (stamped by the timer)
// in whole seconds, as the Last.fm API expects; a track that was never
// armed scrobbles "now" instead — never the panel iframe's load time
const trackStart = () => Math.round((timer.now || Date.now()) / 1000);

const doScrobble = (artist, track, timestamp = trackStart()) => {
  timer.stop();
  document.body.dataset.mode = 'perform';
  document.getElementById('submit').disabled = true;

  return lastfm.call({
    method: 'track.scrobble',
    track,
    artist,
    timestamp
  });
};

document.querySelector('form').addEventListener('submit', e => {
  e.preventDefault();
  // an explicit submit invalidates any pipeline still in flight
  playSeq += 1;

  doScrobble(
    document.getElementById('artist').value,
    document.getElementById('track').value
  ).then(() => document.getElementById('close').click()).catch(scrobbleFailed);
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
  // closing the panel cancels the countdown and any pipeline still in flight
  playSeq += 1;
  hide();
  timer.stop();
};

document.getElementById('close').addEventListener('click', close);
document.getElementById('pclose').addEventListener('click', close);

const togglePause = () => timer.paused ? timer.resume() : timer.pause();

document.getElementById('ppause').addEventListener('click', togglePause);
document.getElementById('pause').addEventListener('click', togglePause);

// stop counting on edit; any pipeline still in flight must neither overwrite
// the edit nor re-arm the timer afterwards
const onEdit = () => {
  playSeq += 1;
  timer.stop();
};
document.getElementById('artist').addEventListener('input', onEdit);
document.getElementById('track').addEventListener('input', onEdit);
