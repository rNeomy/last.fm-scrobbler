// reflect the toast/timer state in the collapsed pill; hovering shows the
// current artist - track (or the toast message when there is none)
const render = () => {
  const t = document.getElementById('ptoast').textContent;
  const artist = document.getElementById('artist').value;
  const track = document.getElementById('track').value;
  const info = artist && track ? `${artist} - ${track}` : t;
  document.getElementById('pill').dataset.status = t ? 'toast' : 'timer';
  document.getElementById('pill').title = info;
  document.getElementById('pstatus').title = info;
};

const toast = (msg, duration = 10, c = () => {}, pill = msg) => {
  const e = document.getElementById('toast');
  const p = document.getElementById('ptoast');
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
  separators: [
    ' -- ', '--', ' - ', ' – ', ' — ',
    ' // ', '-', '–', '—', ':', '|', '///', '/'
  ],
  clean(originalTitle, type) {
    if (type === 'title') {
      return originalTitle.replace(/^\[[^\]]+\]\s*-*\s*/i, '');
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
      .replace(/\[.*(video|videoclipe|series|event|live|clipe|audio|official|oficial|hd|version|music|4k|lyric|promo|album).*\]/ig, '')
      // e.g. 1. Dance, Baby!
      // e.g. 00:00 01. Bad Company - Riptide
      .replace(/^\d[ \d.:-]+/, '');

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
  render
};
