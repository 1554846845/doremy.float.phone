self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('push', event => {
  let data = {}; try { data = event.data.json(); } catch {}
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    windows.forEach(client => client.postMessage({ type: 'cloud_proactive_ready' }));
    await self.registration.showNotification(data.title || '小手机', { body: data.body || '', tag: data.tag, icon: '/icon-192.png', data: { url: data.url || '/' } });
  })());
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const target = new URL(event.notification.data.url || '/', self.location.origin);
    if (target.origin !== self.location.origin) return;
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (windows.length) { windows[0].postMessage({ type: 'cloud_proactive_ready' }); return windows[0].focus(); }
    return self.clients.openWindow(target.href);
  })());
});
