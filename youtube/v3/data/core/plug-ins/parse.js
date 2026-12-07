// https://github.com/rNeomy/last.fm-scrobbler/issues/27

{
  document.querySelector('form').addEventListener('submit', () => {
    const track = document.getElementById('track').value;
    const artist = document.getElementById('artist').value;

    const oTrack = document.getElementById('track').dataset.value;
    const oArtist = document.getElementById('artist').dataset.value;

    // save user-edited tracks; when a rename is already active the inputs
    // (renamed) and the dataset (parsed original) differ on every submit,
    // so skip the write when the stored rename already matches
    const saved = (self.prefs.get('renames') || {})[oArtist + '|' + oTrack];
    if ((track !== oTrack || artist !== oArtist) &&
        (!saved || saved.artist !== artist || saved.track !== track)) {
      console.info('Save custom parsing...');
      // "prefs.set" mirrors the rename into the in-memory cache, so the next
      // "self.parse" call reads it back without a storage round-trip
      self.prefs.set({
        renames: {
          ...self.prefs.get('renames'),
          [oArtist + '|' + oTrack]: {artist, track}
        }
      }).catch(e => console.warn('Save custom parsing failed:', e));
    }
  });

  self.parse = new Proxy(self.parse, {
    // the second trap argument is the call's "this" (kept distinct from the
    // global "self", which holds the prefs cache)
    apply(target, thisArg, args) {
      return Reflect.apply(target, thisArg, args).then(({artist, track}) => {
        const renames = self.prefs.get('renames');
        const key = artist + '|' + track;

        document.getElementById('track').dataset.value = track;
        document.getElementById('artist').dataset.value = artist;
        if (renames[key]) {
          return renames[key];
        }
        return {artist, track};
      });
    }
  });
}
