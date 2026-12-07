/* globals md5 */
'use strict';

const lastfm = {
  key: atob('M2VjNzY1MGEzZmE5MGY3ZGE3YWE5NmFjMzNmMTIzNjc='),
  secret: atob('NzExMzM5YzBjNTQ4ZDJiOWJiMmQ1ZWRmYzg5YzlmY2Q=')
};

lastfm.fetch = obj => {
  obj['api_key'] = lastfm.key;
  obj['api_sig'] = md5(Object.keys(obj).sort().map(k => k + obj[k]).join('') + lastfm.secret);
  obj.format = 'json';

  const url = 'https://ws.audioscrobbler.com/2.0/?' +
    Object.entries(obj).map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&');

  // a hung request must not strand the caller (e.g. the Submit button stays
  // disabled forever); Last.fm answers in seconds or not at all
  const ctl = new AbortController();
  const tid = setTimeout(() => ctl.abort(), 30000);
  return fetch(url, {
    method: 'POST',
    signal: ctl.signal
  }).finally(() => {
    clearTimeout(tid);
  }).catch(e => {
    throw Error(e.name === 'AbortError' ? 'Last.fm did not respond in 30 seconds' : e.message);
  }).then(res => res.json().catch(() => ({})).then(json => {
    // the API reports many failures with HTTP 200 + {"error": ...}; letting
    // those through would let callers treat a failed scrobble as a success
    if (json.error) {
      throw Error(json.message || ('Last.fm Error: ' + json.error));
    }
    if (res.ok) {
      return json;
    }
    // forward the API's own message (e.g. "Pro Required ...", issue #35)
    throw Error(json.message || ('Network Error: ' + res.status));
  }));
};

lastfm.authenticate = () => new Promise((resolve, reject) => {
  const ru = chrome.identity.getRedirectURL('oauth.html');
  chrome.identity.launchWebAuthFlow({
    'url': 'https://www.last.fm/api/auth?api_key=' + lastfm.key +
      '&cb=' + encodeURIComponent(ru) +
      // a firefox mess!
      '&redirect_uri=' + encodeURIComponent(ru),
    'interactive': true
  }, url => {
    if (chrome.runtime.lastError || !url) {
      return reject(chrome.runtime.lastError || Error('Empty response from chrome.identity.launchWebAuthFlow'));
    }
    // "error" payloads already reject inside "lastfm.fetch"; what is left
    // here is either a proper session or an unexpected one
    lastfm.fetch({
      method: 'auth.getSession',
      token: url.split('token=').pop().split('&').shift()
    }).then(json => {
      if (json && json.session) {
        chrome.storage.local.set({
          session: json.session
        }, () => {
          // a failed write would leave the caller without a session and
          // "lastfm.call" re-authenticating forever
          if (chrome.runtime.lastError) {
            reject(chrome.runtime.lastError);
          }
          else {
            resolve();
          }
        });
      }
      else {
        // e.g. HTTP 200 with an empty/unexpected body; reject instead of
        // leaving this promise unsettled forever
        reject(Error((json && json.message) || 'Unexpected authentication response'));
      }
    }).catch(reject);
  });
});

// "retried" bounds the authenticate/fetch loop to a single retry: if the
// freshly stored session still does not read back (e.g. "storage.local.clear"
// ran in parallel), re-authenticating again would open interactive OAuth
// windows forever
lastfm.call = (request, watch = () => {}, retried = false) => new Promise((resolve, reject) => {
  chrome.storage.local.get({
    session: null
  }, prefs => {
    if (prefs.session) {
      watch('fetch');
      lastfm.fetch({
        ...request,
        sk: prefs.session.key,
        username: prefs.session.name
      }).then(resolve, reject);
    }
    else if (retried) {
      reject(Error('Last.fm session is not available'));
    }
    else {
      watch('authenticate');
      lastfm.authenticate().then(() => {
        lastfm.call(request, watch, true).then(resolve, reject);
      }, reject);
    }
  });
});

export {
  lastfm
};
