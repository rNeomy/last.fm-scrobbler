// Chapter -> https://www.youtube.com/watch?v=O9Dcs9U7rXM
// Wrong Category -> https://www.youtube.com/watch?v=eeSumnHQKvo

// signature of the last track that fired a "play" message; "watch" gets
// triggered by injection, navigation, the play event and chapter changes,
// but only one "play" message may go out per track (per playthrough)
let played = null;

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

  const iframe = document.getElementById('last-fm-core');
  iframe.contentWindow.postMessage({
    method: 'state',
    state: s
  }, '*');
};

const chapter = c => {
  const e = document.querySelector('.ytp-chapter-title-content');
  if (e) {
    const cache = new Set();

    try {
      chapter.observer.disconnect();
    }
    catch (e) {}

    const observer = chapter.observer = new MutationObserver(() => {
      const newTrack = e.textContent;

      if (newTrack && cache.has(newTrack) === false) {
        cache.add(newTrack);

        c(newTrack);
      }
    });
    observer.observe(e, {
      characterData: true,
      attributes: true, childList: true, subtree: true
    });
  }
};

// when moving from the homepage to a video page, there are multiple players in the page
const get = () => {
  return [...document.querySelectorAll('.html5-video-player')].sort((a, b) => {
    return b.offsetHeight - a.offsetHeight;
  }).shift();
};

{
  const iframe = document.getElementById('last-fm-core');

  // send styling
  {
    iframe.contentWindow.postMessage({
      method: 'styling',
      dark: document.documentElement.hasAttribute('dark')
    }, '*');
  }

  let timeout;

  const watch = (title = '', count = 0) => {
    if (location.hostname !== 'music.youtube.com' && location.pathname.startsWith('/watch') === false) {
      return;
    }
    if (iframe) {
      const player = get();
      if (player) {
        const data = player.getVideoData();

        let category;
        if (location.hostname === 'music.youtube.com') {
          category = 'Music';
        }
        else {
          const response = player.getPlayerResponse();
          category = response?.microformat?.playerMicroformatRenderer?.category ||
            response?.microformat?.microformatDataRenderer?.category
        }
        const duration = player.getDuration();


        // in case video data is not ready wait for 0.5s
        if ((!data.author || !category || duration === 0) && count < 10) {
          console.info('Retrying to get video info', count);
          count += 1;
          setTimeout(watch, 500, title, count);
        }
        else {
          // one "play" message per track: a generic call (no chapter title)
          // is a duplicate when this video already posted; a chapter change
          // posts anew
          const videoId = player.getVideoId();
          const duplicate = played && played.videoId === videoId &&
            (title === '' || title === played.title);
          if (duplicate) {
            return;
          }

          // detect state changes
          state(player, iframe);
          // detect chapter changes
          chapter(title => {
            watch(title);
          });

          // prevent multiple requests
          clearTimeout(timeout);

          timeout = setTimeout(() => {
            // record at post time; a later call may still clear this timeout
            played = {videoId, title};
            iframe.contentWindow.postMessage({
              method: 'play',
              category: category || 'NA',
              data,
              duration,
              state: player.getPlayerState(),
              title
            }, '*');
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
        const time = player.getCurrentTime();
        if (time === 0) {
          watch();
        }
      }
    }, true);
  }
  else {
    window.addEventListener('yt-navigate-finish', () => {
      // a navigation starts a fresh playthrough, even when it leads back
      // to the same video
      played = null;
      watch();
    });
  }
}
