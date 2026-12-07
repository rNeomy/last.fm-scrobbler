// the panel's DOM is static; resolve each id once and keep the reference
const els = {};
const byId = id => els[id] ||= document.getElementById(id);

// reflect the toast/timer state in the collapsed pill; hovering shows the
// current artist - track (or the toast message when there is none). The
// countdown re-renders every second with unchanged inputs, so writes are
// skipped unless a value actually changed
const render = () => {
  const t = byId('ptoast').textContent;
  const artist = byId('artist').value;
  const track = byId('track').value;
  const info = artist && track ? `${artist} - ${track}` : t;
  const status = t ? 'toast' : 'timer';
  const pill = byId('pill');
  if (pill.dataset.status !== status) {
    pill.dataset.status = status;
  }
  if (pill.title !== info) {
    pill.title = info;
  }
  const pstatus = byId('pstatus');
  if (pstatus.title !== info) {
    pstatus.title = info;
  }
};

const toast = (msg, duration = 10, c = () => {}, pill = msg) => {
  const e = byId('toast');
  const p = byId('ptoast');
  // the panel always gets the full message; the pill can show a short label
  e.title = e.textContent = msg;
  p.textContent = pill;
  // hovering the pill text reveals the full message
  p.title = msg;
  clearTimeout(toast.id);
  render();
  if (duration > 0) {
    toast.id = setTimeout(() => {
      e.title = e.textContent = '';
      p.textContent = '';
      p.title = '';
      render();
      c();
    }, duration * 1000);
  }
};

const tools = {
  // the order is irrelevant; parse() picks the separator by position
  separators: [
    ' -- ', '--', ' - ', ' – ', ' — ',
    ' // ', ' / ', '-', '–', '—', ':', '|', '///', '/'
  ],
  // strips leading chapter stamps and track numbers from either side of the
  // split; the delimiter must be explicit (. ) - :) so a bare space does not
  // cut names like "50 Cent" or "2 Chainz"
  prefixes(title) {
    return title
      // e.g. 00:00 01. Bad Company - Riptide
      .replace(/^(?:\d{1,2}:){1,2}\d{2}\s+/, '')
      // e.g. 1. Dance, Baby!
      .replace(/^\d{1,3}\s*[.)\-:]\s+/, '');
  },
  clean(originalTitle, type) {
    // watch.js may post an empty "data" object (the player API never became
    // ready); an empty result lets the caller skip the track gracefully
    // instead of crashing the pipeline
    if (typeof originalTitle !== 'string') {
      return '';
    }

    if (type === 'title') {
      return tools.prefixes(
        originalTitle.replace(/^\[[^\]]+\]\s*-*\s*/i, '')
      );
    }

    originalTitle = originalTitle
      // e.g. Love and Thunder - Topic
      // e.g. Love and Thunder | Official Teaser
      .replace(/\s+[|-]\s+(topic|video|videoclipe|series|event|live|clipe|audio|official|oficial|hd|version|music|4k|lyric|promo|album).*/ig, '')
      .replace(/^- /, '')
      .replace('VEVO', '')
      // e.g. Adele - Oh My God (Official Video)
      .replace(/\(.*(video|videoclipe|series|event|live|clipe|audio|official|oficial|hd|version|music|4k|lyric|promo|album).*\)/ig, '')
      // e.g. Adele - Oh My God [Official Video]
      .replace(/\[.*(video|videoclipe|series|event|live|clipe|audio|official|oficial|hd|version|music|4k|lyric|promo|album).*\]/ig, '');
    originalTitle = tools.prefixes(originalTitle);

    if (type === 'artist') {
      // e.g. Prince: The Story of 'Sign O’ The Times’ Ep. 1
      originalTitle = originalTitle.split(':')[0];
    }
    return originalTitle.trim();
  },
  filter(track) {
    return track.replace(/\[.+\]/, '').trim();
  }
};

export {
  toast,
  tools,
  render,
  byId
};
