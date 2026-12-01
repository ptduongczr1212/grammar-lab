// Grammar Lab IELTS — Progressive Web App Service Worker
const CACHE_NAME = 'gl-ielts-v7';
const STATIC_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './favicon.png',
  './favicon.svg',
  './favicon.ico',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-192.png',
  './icon-maskable-512.png'
];

// Install Event: Cache essential assets and activate immediately
self.addEventListener('install', event => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => {
      return cache.addAll(STATIC_ASSETS).catch(err => {
        console.warn('Cache prefetch partial warning:', err);
      });
    })
  );
});

// Activate Event: Clean up old caches and claim clients immediately
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys => {
      return Promise.all(
        keys.map(key => {
          if (key !== CACHE_NAME && key !== 'gl-srs-sync') {
            console.log('PWA deleting legacy cache:', key);
            return caches.delete(key);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

// Fetch Event: Network-First Strategy for HTML/Scripts
// This guarantees that any update you push to GitHub Pages is immediately served live!
// If offline, falls back seamlessly to cache.
self.addEventListener('fetch', event => {
  const req = event.request;
  
  // Only handle GET requests for our own origin
  if (req.method !== 'GET' || !req.url.startsWith(self.location.origin)) {
    return;
  }

  // API calls to Google Gemini, Discord or external dictionaries should go direct to network
  if (req.url.includes('googleapis.com') || req.url.includes('discord.com') || req.url.includes('dictionaryapi.dev') || req.url.includes('api.dictionaryapi.dev') || req.url.includes('mymemory.translated.net')) {
    return;
  }

  event.respondWith(
    fetch(req)
      .then(networkRes => {
        if (networkRes && networkRes.status === 200) {
          const resClone = networkRes.clone();
          caches.open(CACHE_NAME).then(cache => {
            cache.put(req, resClone);
          });
        }
        return networkRes;
      })
      .catch(() => {
        // Offline fallback
        return caches.match(req).then(cachedRes => {
          if (cachedRes) return cachedRes;
          if (req.mode === 'navigate') {
            return caches.match('./index.html');
          }
        });
      })
  );
});

// Notification Click Event: Focus or Open app directly
self.addEventListener('notificationclick', event => {
  event.notification.close();
  
  const targetUrl = new URL('./index.html#/practice', self.location.origin).href;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clientList => {
      for (const client of clientList) {
        if (client.url.includes('grammar-lab') && 'focus' in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});

// Check Due Words & Notify (Runs in background even when tabs are closed)
async function checkDueAndNotifyFromSw() {
  try {
    const cache = await caches.open('gl-srs-sync');
    const res = await cache.match('/srs-sync-data.json');
    if (!res) return;
    const data = await res.json();
    if (!data || !Array.isArray(data.vocabList) || data.vocabList.length === 0) return;

    const now = Date.now();
    const dueVocabs = data.vocabList.filter(v => (v.nextReview || 0) <= now);
    if (dueVocabs.length === 0) return;

    // Check last background notification sent to avoid repeating within 2 hours
    const lastSentRes = await cache.match('/srs-last-sw-sent.json');
    let lastSent = 0;
    if (lastSentRes) {
      const lastObj = await lastSentRes.json().catch(() => ({}));
      lastSent = lastObj.time || 0;
    }
    if (now - lastSent < 2 * 60 * 60 * 1000) return;

    // 1. Show System/Browser notification
    await self.registration.showNotification('Grammar Lab IELTS — Lịch ôn tập từ vựng', {
      body: `Hôm nay bạn có ${dueVocabs.length} từ vựng cần ôn tập theo chu kỳ Spaced Repetition!`,
      icon: './icon-192.png',
      badge: './icon-192.png',
      vibrate: [150, 50, 150],
      data: { url: './index.html#/practice' }
    });

    // 2. Send Discord Webhook if configured and enabled
    if (data.autoDiscord && data.webhook) {
      const topItems = dueVocabs.slice(0, 6);
      const wordsText = topItems.map((v, i) => {
        const tag = v.pos === 'Chunk' ? '🧩 ' : '';
        const ipa = v.ipa ? ` \`${v.ipa}\`` : '';
        const mean = v.meaning ? ` — ${v.meaning}` : '';
        return `**${i + 1}. ${tag}${v.word}**${ipa} • Cấp ${v.srsStage || 0}${mean}`;
      }).join('\n');

      const payload = {
        username: 'Grammar Lab IELTS',
        avatar_url: 'https://ptduongczr1212.github.io/grammar-lab/icon-192.png',
        embeds: [
          {
            title: `🎵 Grammar Lab IELTS — Nhắc nhở chạy ngầm: Có ${dueVocabs.length} từ cần ôn!`,
            description: `Hôm nay bạn có **${dueVocabs.length} từ vựng** đã đến hạn ôn tập ngắt quãng (Spaced Repetition). Hãy dành 3–5 phút làm bài để không bị quên nhé!`,
            color: 1947988,
            fields: [
              {
                name: `📚 Danh sách từ cần ôn (${dueVocabs.length} từ)`,
                value: wordsText + (dueVocabs.length > 6 ? `\n*...và ${dueVocabs.length - 6} từ khác.*` : ''),
                inline: false
              },
              {
                name: '🔗 Mở Grammar Lab để làm bài',
                value: '[Bấm vào đây để vào học ngay](https://ptduongczr1212.github.io/grammar-lab/#/practice)',
                inline: false
              }
            ],
            footer: { text: 'Grammar Lab IELTS • Background Sync Worker' },
            timestamp: new Date().toISOString()
          }
        ]
      };

      await fetch(data.webhook, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
    }

    // Save timestamp of last notification
    await cache.put('/srs-last-sw-sent.json', new Response(JSON.stringify({ time: now })));
  } catch (err) {
    console.warn('Background SRS check error:', err);
  }
}

// Periodic Background Sync Event
self.addEventListener('periodicsync', event => {
  if (event.tag === 'srs-due-check' || event.tag === 'srs-periodic-check') {
    event.waitUntil(checkDueAndNotifyFromSw());
  }
});

// Background Sync Event
self.addEventListener('sync', event => {
  if (event.tag === 'srs-background-check') {
    event.waitUntil(checkDueAndNotifyFromSw());
  }
});

// Listen for message from main app (Sync data or Trigger notification)
self.addEventListener('message', event => {
  const data = event.data;
  if (!data) return;

  if (data.type === 'SYNC_SRS_DATA') {
    caches.open('gl-srs-sync').then(cache => {
      cache.put('/srs-sync-data.json', new Response(JSON.stringify({
        webhook: data.webhook,
        autoDiscord: data.autoDiscord,
        vocabList: data.vocabList || [],
        updatedAt: Date.now()
      })));
    });
  } else if (data.type === 'SHOW_NOTIFICATION') {
    self.registration.showNotification(data.title || 'Grammar Lab IELTS', {
      body: data.body || 'Bạn có từ vựng đến lịch ôn tập hôm nay!',
      icon: './icon-192.png',
      badge: './icon-192.png',
      vibrate: [100, 50, 100],
      data: { url: './index.html#/practice' }
    });
  } else if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
