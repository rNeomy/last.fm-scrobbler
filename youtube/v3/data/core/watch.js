// Chapter -> https://www.youtube.com/watch?v=O9Dcs9U7rXM
// Wrong Category -> https://www.youtube.com/watch?v=eeSumnHQKvo
// Live -> https://www.youtube.com/watch?v=jfKfPfyJRdk

// signature of the last track that fired a "play" message; "watch" gets
// triggered by injection, navigation, the play event and chapter changes,
// but only one "play" message may go out per track (per playthrough)
let played = null;

// generation of the current track: bumped by navigation (and by a new track
// on Music, where navigation events are not fired). Retry chains and the
// debounced post outlive the "watch" call that started them, so every async
// step re-validates its captured generation and bails out when a newer
// track owns the player; nothing stale may keep polling or reach the panel
let generation = 0;

// the panel iframe is owned by "inject.js", which may remove and re-create it
// at any time; a detached iframe reports a null "contentWindow", so every use
// is a fresh, guarded lookup
const panel = () => document.getElementById('last-fm-core');

// posts a message into the panel's frame; silently no-ops while it is gone
const post = message => panel()?.contentWindow?.postMessage(message, '*');

// monitor pause and resume
const state = player => {
  player.removeEventListener('onStateChange', state.watch);
  player.addEventListener('onStateChange', state.watch);
};
state.watch = s => {
  state.value = s;

  // a finished track may be replayed; allow it to post "play" again
  if (s === 0) {
    played = null;
  }

  post({
    method: 'state',
    state: s
  });
};

// chapter changes are detected on the title's own corner of the player
// instead of the whole player subtree: the time display alone mutates about
// once per second while playing and the controls churn on every
// interaction, so watching the player would wake the observer for nothing.
// The title node is not stable (UI rebuilds may replace it, or create it
// late), so it is re-resolved on every callback and the observers follow it:
// the title's parent carries its text and node changes, the parent's parent
// carries the replacement of that parent. Only the last reported title is
// remembered; anything different is a new chapter, so a title that repeats
// later in the video is reported again
const chapter = (player, c) => {
  try {
    chapter.observer.disconnect();
  }
  catch (e) {}
  try {
    chapter.anchor.disconnect();
  }
  catch (e) {}

  // the title node is re-resolved from the player on every callback
  const resolve = () => player.querySelector('.ytp-chapter-title-content');

  // reports a title that differs from the last reported one; the very first
  // title is only remembered here, the "play" post reports it when its own
  // title is empty (see the debounced post below)
  const report = content => {
    const newTrack = content?.textContent || null;

    if (newTrack && newTrack !== chapter.last) {
      chapter.last = newTrack;

      c(newTrack);
    }
  };

  // (re)points the observers at the current title: its parent is watched
  // for text and node changes and its parent's parent for the parent being
  // replaced; the latter is childList only, since it also holds the time
  // display, whose once-per-second text changes must stay out of here.
  // Without a title (chapters unknown yet) the player's insertions are
  // watched until one shows up
  const observe = () => {
    chapter.observer.disconnect();
    chapter.anchor.disconnect();

    const content = chapter.content;

    if (content) {
      chapter.observer.observe(content.parentNode, {
        characterData: true, childList: true, subtree: true
      });
      chapter.anchor.observe(content.parentNode.parentNode, {childList: true});
    }
    else {
      chapter.observer.observe(player, {childList: true, subtree: true});
    }
  };

  // one callback for both observers: a mutation may be a title change or a
  // title (re)appearance, so the title is re-resolved before it is read
  const callback = () => {
    const content = resolve();

    if (content !== chapter.content) {
      chapter.content = content;
      observe();
    }

    report(content);
  };

  chapter.observer = new MutationObserver(callback);
  chapter.anchor = new MutationObserver(callback);

  chapter.content = resolve();
  chapter.last = chapter.content?.textContent || null;

  observe();
};

// when moving from the homepage to a video page, there are multiple players
// in the page; one pass keeps the tallest ones instead of a sort that reads
// layout inside its comparator, and prefers a visible one so a zero-layout
// player (hidden, collapsed) cannot win over the main one. The winner is
// cached and only re-scanned once it leaves the DOM (navigations invalidate
// it below), so the retries and chapter changes stop re-reading layout on
// every tick. "inject.js" runs the same lookup in the isolated world (the
// two scripts cannot share code) but gives up when nothing is visible;
// here the tallest player is still accepted as a last resort, since Music's
// audio-only mode keeps the API-bearing player in the DOM at zero size and
// a null would abandon scrobbling altogether
let cachedPlayer = null;
const get = () => {
  if (cachedPlayer?.isConnected) {
    return cachedPlayer;
  }
  let e, h = -1, v, vh = -1;
  for (const c of document.querySelectorAll('.html5-video-player')) {
    const ch = c.offsetHeight;
    if (ch > h) {
      e = c;
      h = ch;
    }
    if (c.offsetWidth > 0 && ch > vh) {
      v = c;
      vh = ch;
    }
  }
  cachedPlayer = v || e || null;
  return cachedPlayer;
};

{
  // send styling
  {
    post({
      method: 'styling',
      dark: document.documentElement.hasAttribute('dark')
    });
  }

  let timeout;

  const watch = (title = '', count = 0, s = {}) => {
    // the generation of the track this invocation belongs to; continuations
    // (a retry tick, the debounced post) re-validate it before acting
    const g = generation;
    if (location.hostname !== 'music.youtube.com' && location.pathname.startsWith('/watch') === false) {
      return;
    }
    if (panel()?.contentWindow) {
      const player = get();
      if (player) {
        // the player element can exist while its JS API is not attached yet
        // (or is already being torn down); any failure is treated like
        // "data not ready" and lands in the retry below
        let data, category, duration, live = false;
        try {
          data = player.getVideoData();
          // the response is comparatively expensive and constant for the
          // lifetime of a track (a navigation bumps the generation, which
          // kills this chain), so the first success is kept across the
          // retry ticks ("s" travels down the chain); only an unsuccessful
          // call (the API is still warming up) is tried again
          const response = s.response ??= player.getPlayerResponse?.();

          if (location.hostname === 'music.youtube.com') {
            category = 'Music';
          }
          else {
            category = response?.microformat?.playerMicroformatRenderer?.category ||
              response?.microformat?.microformatDataRenderer?.category;
          }
          // a live stream reports a zero duration for its whole lifetime;
          // that zero is final, not a sign of missing metadata. "isLive"
          // flips to false once the stream ends, so replays (which have a
          // real duration) take the normal path. An upcoming broadcast
          // (premiere/waiting room) has no "endTimestamp" either, but its
          // "isLiveNow" is already false; only a true flag, or a legacy
          // response without the flag at all, counts as live here
          const broadcast = response?.microformat?.playerMicroformatRenderer?.liveBroadcastDetails;
          live = response?.videoDetails?.isLive === true ||
            (Boolean(broadcast) && broadcast?.endTimestamp === undefined &&
              broadcast?.isLiveNow !== false);
          duration = player.getDuration();
        }
        catch (e) {
          console.info('Player API not ready', e);
        }

        // in case video data is not ready retry every 0.5s for up to 20s;
        // a live stream's zero duration is final, so it must not retry
        if ((!data?.author || !category || (!duration && !live)) && count < 40) {
          console.info('Retrying to get video info', count);
          count += 1;
          setTimeout(() => {
            // a newer navigation (or track) owns the player now; this chain
            // is stale and must not keep polling
            if (g === generation) {
              watch(title, count, s);
            }
          }, 500);
        }
        else {
          // one "play" message per track: a generic call (no chapter title)
          // is a duplicate when this video already posted; a chapter change
          // posts anew
          const videoId = player.getVideoId?.() ?? data?.video_id ?? '';
          const duplicate = played && played.videoId === videoId &&
            (title === '' || title === played.title);
          if (duplicate) {
            return;
          }

          // detect state changes
          state(player);
          // detect chapter changes
          chapter(player, title => {
            watch(title);
          });

          // prevent multiple requests
          clearTimeout(timeout);

          timeout = setTimeout(() => {
            // the user may have navigated away during the debounce; a stale
            // post must not reach the panel (the handlers below also clear
            // this timeout, this check covers every other path)
            if (g !== generation) {
              return;
            }
            // a generic call (navigation, play event) carries no chapter
            // title; the displayed one names the track being scrobbled and
            // is read at post time, when the title node has settled. This
            // replaces the old echo, where the chapter observer fired the
            // current title back into "watch" on its first mutation: that
            // echo relied on the player's per-second mutations to trigger,
            // which the narrowed chapter observer no longer guarantees
            const track = title ||
              player.querySelector('.ytp-chapter-title-content')?.textContent || '';

            // record at post time; a later call may still clear this timeout
            played = {videoId, title: track};
            post({
              method: 'play',
              category: category || 'NA',
              // "data" is unset when the API never became ready; the panel
              // expects an object
              data: data || {},
              duration: duration || 0,
              // a zero duration is expected for a live stream; the panel
              // starts a fixed countdown for it instead of skipping
              live,
              state: player.getPlayerState?.() ?? -1,
              title: track
            });
          }, 300);
        }
      }
      else {
        console.warn('Cannot detect YouTube player');
      }
    }
  };
  watch(); // "watch.js" is injected when 'yt-navigate-finish' is dispatched

  // on YouTube Music, "yt-navigate-finish" event is not fired on new tracks
  if (location.hostname === 'music.youtube.com') {
    window.addEventListener('play', () => {
      const player = get();
      if (player) {
        const time = player.getCurrentTime?.();
        if (time === 0) {
          // a new track supersedes the previous one, like a navigation does
          generation += 1;
          clearTimeout(timeout);
          watch();
        }
      }
    }, true);
  }
  else {
    window.addEventListener('yt-navigate-finish', () => {
      // a navigation starts a fresh playthrough, even when it leads back
      // to the same video
      generation += 1;
      played = null;
      // the player element of the previous page is gone; the next lookup
      // re-scans for the new page's player
      cachedPlayer = null;
      // a pending post from the previous track must not fire after it
      clearTimeout(timeout);
      watch();
    });
  }
}
