import fs from 'fs';
import 'dotenv/config';

const { TIKTOK_CLIENT_KEY, TIKTOK_CLIENT_SECRET } = process.env;

const TOKEN_ENDPOINT = 'https://open.tiktokapis.com/v2/oauth/token/';
const UPLOAD_INIT_ENDPOINT = 'https://open.tiktokapis.com/v2/post/publish/inbox/video/init/';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Fetch with retry for transient network errors
async function fetchRetry(url, options, label, maxRetries = 3) {
  let lastErr;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetch(url, options);
      if (res.ok) return res;
      const data = await res.json().catch(() => ({}));
      lastErr = new Error(`${label} HTTP ${res.status}: ${JSON.stringify(data)}`);
      if (res.status >= 500 && attempt < maxRetries) {
        console.log(`[${label}] HTTP ${res.status}, retrying (${attempt}/${maxRetries})...`);
        await sleep(3000 * attempt);
        continue;
      }
      throw lastErr;
    } catch (err) {
      lastErr = err;
      if (attempt < maxRetries) {
        console.log(`[${label}] Network error: ${err.message}, retrying (${attempt}/${maxRetries})...`);
        await sleep(3000 * attempt);
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

async function getValidTikTokToken() {
  const tokenData = JSON.parse(fs.readFileSync('./tiktok_token.json', 'utf8'));

  const res = await fetchRetry(
    TOKEN_ENDPOINT,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_key: TIKTOK_CLIENT_KEY,
        client_secret: TIKTOK_CLIENT_SECRET,
        grant_type: 'refresh_token',
        refresh_token: tokenData.refresh_token,
      }),
    },
    'TikTok Token'
  );

  const freshTokens = await res.json();
  if (!freshTokens.access_token) {
    throw new Error(`TikTok Token Refresh Failed: ${JSON.stringify(freshTokens)}`);
  }

  fs.writeFileSync('./tiktok_token.json', JSON.stringify(freshTokens, null, 2));
  return freshTokens.access_token;
}

// TikTok chunk calculation: total_chunk_count = floor(video_size / chunk_size)
// or single chunk when video_size <= 64 MB
function calculateChunks(videoSize) {
  const MAX_CHUNK = 64 * 1024 * 1024; // 64 MB
  if (videoSize <= MAX_CHUNK) {
    return { chunkSize: videoSize, totalChunks: 1 };
  }
  const totalChunks = Math.ceil(videoSize / MAX_CHUNK);
  const chunkSize = Math.floor(videoSize / totalChunks);
  return { chunkSize, totalChunks };
}

export async function uploadToTikTok({ videoPath }) {
  try {
    console.log('\n[TikTok] Refreshing token & initializing draft upload...');
    const access_token = await getValidTikTokToken();
    const videoBuffer = fs.readFileSync(videoPath);
    const videoSize = videoBuffer.length;

    const { chunkSize, totalChunks } = calculateChunks(videoSize);
    console.log(`[TikTok] File size: ${(videoSize / 1024 / 1024).toFixed(1)} MB | chunk_size: ${(chunkSize / 1024 / 1024).toFixed(1)} MB | total_chunks: ${totalChunks}`);

    // Init upload session
    const initRes = await fetchRetry(
      UPLOAD_INIT_ENDPOINT,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${access_token}`,
          'Content-Type': 'application/json; charset=UTF-8',
        },
        body: JSON.stringify({
          source_info: {
            source: 'FILE_UPLOAD',
            video_size: videoSize,
            chunk_size: chunkSize,
            total_chunk_count: totalChunks,
          },
        }),
      },
      'TikTok Init'
    );

    const initData = await initRes.json();
    if (initData.error?.code !== 'ok') {
      throw new Error(`TikTok Init Error: ${JSON.stringify(initData)}`);
    }

    const { upload_url, publish_id } = initData.data;

    // Upload chunks sequentially
    for (let i = 0; i < totalChunks; i++) {
      const start = i * chunkSize;
      const end = i === totalChunks - 1 ? videoSize : start + chunkSize;
      const chunk = videoBuffer.subarray(start, end);

      console.log(`[TikTok] Uploading chunk ${i + 1}/${totalChunks} (bytes ${start}–${end - 1})...`);
      const uploadRes = await fetchRetry(
        upload_url,
        {
          method: 'PUT',
          headers: {
            'Content-Type': 'video/mp4',
            'Content-Range': `bytes ${start}-${end - 1}/${videoSize}`,
          },
          body: chunk,
        },
        `TikTok Chunk ${i + 1}`
      );

      await uploadRes.text().catch(() => {});
    }

    console.log(`[TikTok] Sent to your TikTok Inbox/Drafts! Publish ID: ${publish_id}`);
  } catch (err) {
    const causeMsg = err.cause ? ` -> ${err.cause.code || err.cause.message}` : '';
    throw new Error(`${err.message}${causeMsg}`);
  }
}