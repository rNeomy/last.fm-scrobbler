/* globals md5 */
'use strict';

import {prefs} from '../core/prefs.mjs';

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
        // "prefs.set" mirrors the session into the panel's in-memory cache
        // synchronously, so the recursive "lastfm.call" retry reads it back
        // without a storage round-trip; a failed write rejects, hence
        // "lastfm.call" never re-authenticates against an unstored session
        prefs.set({
          session: json.session
        }).then(resolve, reject);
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
// ran in parallel and wiped the cached copy), re-authenticating again would
// open interactive OAuth windows forever
lastfm.call = async (request, watch = () => {}, retried = false) => {
  await prefs.ready;
  const session = prefs.get('session');
  if (session) {
    watch('fetch');
    return lastfm.fetch({
      ...request,
      sk: session.key,
      username: session.name
    });
  }
  else if (retried) {
    throw Error('Last.fm session is not available');
  }
  watch('authenticate');
  await lastfm.authenticate();
  return lastfm.call(request, watch, true);
};

export {
  lastfm
};
