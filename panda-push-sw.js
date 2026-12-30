// 管理員通知:收系統推播,點了打開連結。不快取任何檔案。
addEventListener('install', () => skipWaiting());
addEventListener('activate', (e) => e.waitUntil(clients.claim()));
addEventListener('push', (e) => {
    let d = {};
    try { d = e.data.json(); } catch (x) {}
    e.waitUntil(registration.showNotification(d.title || 'PandaPanda', { body: d.text || '', icon: '/favicon-256x256.png', data: d.link || '/' }));
});
addEventListener('notificationclick', (e) => {
    e.notification.close();
    e.waitUntil(clients.openWindow(new URL(e.notification.data || '/', registration.scope).href));
});
