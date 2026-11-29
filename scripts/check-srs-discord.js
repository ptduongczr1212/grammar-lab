/**
 * Grammar Lab IELTS — Cloud SRS Discord Notification Runner
 * Runs in GitHub Actions scheduled cron to notify due vocabulary 24/7
 */

const fs = require('fs');
const path = require('path');

async function run() {
  const webhookUrl = process.env.DISCORD_WEBHOOK;
  const syncFilePath = path.join(__dirname, '..', 'data', 'user_srs_sync.json');

  let syncData = null;
  if (fs.existsSync(syncFilePath)) {
    try {
      const content = fs.readFileSync(syncFilePath, 'utf8');
      syncData = JSON.parse(content);
    } catch (e) {
      console.warn('Could not parse user_srs_sync.json:', e.message);
    }
  }

  const effectiveWebhook = webhookUrl || (syncData && syncData.webhook);
  if (!effectiveWebhook) {
    console.log('No Discord webhook configured (neither in process.env.DISCORD_WEBHOOK nor data/user_srs_sync.json). Skipping.');
    return;
  }

  const vocabList = (syncData && Array.isArray(syncData.vocabList)) ? syncData.vocabList : [];
  const now = Date.now();
  const dueVocabs = vocabList.filter(v => (v.nextReview || 0) <= now);
  const isForce = process.argv.includes('--force') || process.env.FORCE_NOTIFY === 'true';

  if (dueVocabs.length === 0 && !isForce) {
    console.log(`Checked ${vocabList.length} words. 0 words are due right now. Next check will run on schedule.`);
    return;
  }

  const listToNotify = dueVocabs.length > 0 ? dueVocabs : vocabList.slice(0, 5);
  const count = dueVocabs.length > 0 ? dueVocabs.length : listToNotify.length;

  const topItems = listToNotify.slice(0, 8);
  const wordsText = topItems.map((v, i) => {
    const ipa = v.ipa ? ` \`${v.ipa}\`` : '';
    const stg = v.srsStage || 0;
    const mean = v.meaning ? ` — ${v.meaning}` : '';
    return `**${i + 1}. ${v.word}**${ipa} • Cấp ${stg}${mean}`;
  }).join('\n');

  const payload = {
    username: 'Grammar Lab IELTS',
    avatar_url: 'https://ptduongczr1212.github.io/grammar-lab/icon-192.png',
    embeds: [
      {
        title: `☁️ Grammar Lab IELTS — Nhắc nhở đám mây: Có ${count} từ vựng cần ôn!`,
        description: `Chào bạn! Hôm nay bạn có **${count} từ vựng** đã đến hạn ôn tập ngắt quãng (Spaced Repetition). Hãy dành 3–5 phút làm bài để duy trì phản xạ nhớ sâu nhé!`,
        color: 1947988, // #1DB954 Spotify Green
        fields: [
          {
            name: `📚 Danh sách từ cần ôn (${count} từ)`,
            value: wordsText + (listToNotify.length > 8 ? `\n*...và ${listToNotify.length - 8} từ khác.*` : ''),
            inline: false
          },
          {
            name: '🔗 Mở Grammar Lab để làm bài',
            value: '[Bấm vào đây để vào học ngay](https://ptduongczr1212.github.io/grammar-lab/#/practice)',
            inline: false
          }
        ],
        footer: { text: 'Grammar Lab IELTS • Cloud Cron Worker (GitHub Actions)' },
        timestamp: new Date().toISOString()
      }
    ]
  };

  console.log(`Sending Discord notification for ${count} words to webhook...`);
  const res = await fetch(effectiveWebhook, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Discord Webhook failed with status ${res.status}: ${txt}`);
  }

  console.log('Discord notification sent successfully!');
}

run().catch(err => {
  console.error('Error running Discord SRS check:', err);
  process.exit(1);
});
