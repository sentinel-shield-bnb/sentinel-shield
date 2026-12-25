// Shows the alerts of the owner's panel. It holds no key: the browser has already decrypted what arrives,
// with one that never leaves this device. It keeps no copy of any page and answers no request.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (e) => {
  let m = {};
  try {
    m = e.data.json();
  } catch (x) {
    // an alert that can't be read is still shown: a browser takes the permission back from whoever hides them
  }
  e.waitUntil(self.registration.showNotification(m.title || 'Shield', {
    body: m.body || 'Open your panel to see what has happened.', tag: m.tag || 'shield', renotify: Boolean(m.tag),
    icon: 'icono-192.png', badge: 'insignia.png', timestamp: m.at || Date.now(),
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const abiertas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const panel = abiertas.find((c) => new URL(c.url).pathname.endsWith('/panel.html'));
    if (panel) return panel.focus();
    return self.clients.openWindow('panel.html');
  })());
});
