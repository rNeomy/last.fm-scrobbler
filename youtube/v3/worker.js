// the manifest name prefixes every tooltip written by the "set-title"
// branch below; resolving it once here keeps the per-message handler free
// of repeated getManifest() calls
const {name} = chrome.runtime.getManifest();

chrome.runtime.onMessage.addListener((request, sender) => {
  if (request.method === 'inject') {
    // watch.js is the only file this extension ever injects; hardcode it here
    // so the message protocol carries no injection primitive
    const tabId = sender.tab?.id;
    if (tabId === undefined) {
      return;
    }
    chrome.scripting.executeScript({
      target: {
        tabId,
        frameIds: [sender.frameId]
      },
      files: ['/data/core/watch.js'],
      world: 'MAIN'
    }).catch(e => console.warn('executeScript:', e));
  }
  else if (request.method === 'set-title') {
    // the tooltip (and the "!" skip / "e" error badges) mirrors the last
    // skip/error reason of the current track; this is the only place the
    // reason survives when the floating panel is hidden and no toast can be
    // shown. An empty message resets both to the defaults
    const tabId = sender.tab?.id;
    // without a tab the title/badge would apply globally; not intended
    if (tabId === undefined) {
      return;
    }
    chrome.action.setTitle({
      tabId,
      title: request.message ? name + ': ' + request.message : name
    }).catch(e => console.warn('action.setTitle:', e));
    // "!" marks a skip, "e" marks an error
    chrome.action.setBadgeText({
      tabId,
      text: request.message ? (request.kind === 'error' ? 'e' : '!') : ''
    }).catch(e => console.warn('action.setBadgeText:', e));
    if (request.message) {
      chrome.action.setBadgeBackgroundColor({
        tabId,
        color: request.kind === 'error' ? '#d93025' : '#f29900'
      }).catch(e => console.warn('action.setBadgeBackgroundColor:', e));
    }
  }
});

/* Action Button */
{
  const {action, storage, tabs} = chrome;
  action.onClicked.addListener(() => storage.local.get({
    actionUrl: 'https://www.last.fm/'
  }, ({actionUrl}) => {
    const url = (actionUrl || '').trim();
    // an empty URL disables the click action
    if (url) {
      tabs.create({
        url: /^https?:\/\//i.test(url) ? url : 'https://' + url
      }).catch(e => console.warn('tabs.create:', e));
    }
  }));
}

/* FAQs & Feedback */
{
  const {management, runtime: {onInstalled, setUninstallURL, getManifest}, storage, tabs} = chrome;
  if (navigator.webdriver !== true) {
    const {homepage_url: page, name, version} = getManifest();
    onInstalled.addListener(({reason, previousVersion}) => {
      management.getSelf(({installType}) => installType === 'normal' && storage.local.get({
        'faqs': true,
        'last-update': 0
      }, prefs => {
        if (reason === 'install' || (prefs.faqs && reason === 'update')) {
          const doUpdate = (Date.now() - prefs['last-update']) / 1000 / 60 / 60 / 24 > 45;
          if (doUpdate && previousVersion !== version) {
            tabs.query({active: true, currentWindow: true}, tbs => tabs.create({
              url: page + '&version=' + version + (previousVersion ? '&p=' + previousVersion : '') + '&type=' + reason,
              active: reason === 'install',
              ...(tbs && tbs.length && {index: tbs[0].index + 1})
            }));
            storage.local.set({'last-update': Date.now()});
          }
        }
      }));
    });
    setUninstallURL(page + '&rd=feedback&name=' + encodeURIComponent(name) + '&version=' + version);
  }
}
