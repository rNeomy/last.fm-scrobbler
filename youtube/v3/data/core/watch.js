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

// chapter changes are detected on the player's subtree: the title node is
// not stable (UI rebuilds may replace it, or create it late), so the node is
// re-resolved on every callback instead of being observed directly. Only the
// previous title is remembered; anything different is a new chapter, so a
// title that repeats later in the video is reported again
const chapter = (player, c) => {
  try {
    chapter.observer.disconnect();
  }
  catch (e) {}

  chapter.last = null;

  const observer = chapter.observer = new MutationObserver(() => {
    const newTrack = player.querySelector('.ytp-chapter-title-content')?.textContent;

    if (newTrack && newTrack !== chapter.last) {
      chapter.last = newTrack;

      c(newTrack);
    }
  });
  observer.observe(player, {
    characterData: true, childList: true, subtree: true
  });
};

// when moving from the homepage to a video page, there are multiple players
// in the page; one pass keeps the tallest one instead of a sort that reads
// layout inside its comparator
const get = () => {
  let e, h = -1;
  for (const c of document.querySelectorAll('.html5-video-player')) {
    const ch = c.offsetHeight;
    if (ch > h) {
      e = c;
      h = ch;
    }
  }
  return e || null;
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

  const watch = (title = '', count = 0) => {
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
          const response = player.getPlayerResponse?.();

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
              watch(title, count);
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
            // record at post time; a later call may still clear this timeout
            played = {videoId, title};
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
              title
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
      // a pending post from the previous track must not fire after it
      clearTimeout(timeout);
      watch();
    });
  }
}
