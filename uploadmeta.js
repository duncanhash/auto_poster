import fs from 'fs';
import 'dotenv/config';
import { v2 as cloudinary } from 'cloudinary';

const { FB_PAGE_ID, IG_USER_ID, META_PAGE_TOKEN } = process.env;
const GRAPH_URL = 'https://graph.facebook.com/v22.0';
const GRAPH_VIDEO_URL = GRAPH_URL.replace('graph.', 'graph-video.');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Generic Meta fetch with retry on transient errors
async function metaFetch(url, options, label) {
  const maxRetries = 3;
  let lastErr;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetch(url, options);
      const data = await res.json();
      if (res.ok) return data;

      const isTransient = data.error?.is_transient === true;
      lastErr = new Error(`${label} Error: ${JSON.stringify(data)}`);
      if (isTransient && attempt < maxRetries) {
        console.log(`[${label}] Transient error, retrying (${attempt}/${maxRetries})...`);
        await sleep(5000 * attempt);
        continue;
      }
      throw lastErr;
    } catch (err) {
      lastErr = err;
      if (attempt < maxRetries) {
        console.log(`[${label}] Network error, retrying (${attempt}/${maxRetries})...`);
        await sleep(5000 * attempt);
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

// Cloudinary upload_large wrapped in a Promise (fixes Stream return issue)
function uploadLargeVideo(videoPath, options) {
  return new Promise((resolve, reject) => {
    cloudinary.uploader.upload_large(
      videoPath,
      options,
      (error, result) => {
        if (error) reject(error);
        else resolve(result);
      }
    );
  });
}

// ---------- Facebook direct resumable upload (large files > 95 MB) ----------
export async function uploadDirectlyToFacebook(videoPath, caption) {
  console.log('\n[Facebook] Starting resumable upload to Meta (bypassing Cloudinary)...');
  const fileSize = fs.statSync(videoPath).size;
  const videoBuffer = fs.readFileSync(videoPath);

  // PHASE 1: START
  const startData = await metaFetch(
    `${GRAPH_URL}/${FB_PAGE_ID}/videos`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        upload_phase: 'start',
        file_size: fileSize,
        access_token: META_PAGE_TOKEN,
      }),
    },
    'FB Start'
  );

  const upload_session_id = startData.upload_session_id;
  let start_offset = Number(startData.start_offset);
  let end_offset = Number(startData.end_offset);

  // PHASE 2: TRANSFER
  while (start_offset < end_offset) {
    console.log(`[Facebook] Uploading bytes ${start_offset}–${end_offset} of ${fileSize}...`);
    const chunk = videoBuffer.subarray(start_offset, end_offset);

    const transferData = await metaFetch(
      `${GRAPH_VIDEO_URL}/${FB_PAGE_ID}/videos`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          file_offset: String(start_offset),
          Authorization: `OAuth ${META_PAGE_TOKEN}`,
        },
        body: chunk,
      },
      'FB Transfer'
    );

    start_offset = Number(transferData.start_offset);
    end_offset = Number(transferData.end_offset);
  }

  // PHASE 3: FINISH
  console.log('[Facebook] All bytes uploaded. Finalizing post...');
  const finishData = await metaFetch(
    `${GRAPH_URL}/${FB_PAGE_ID}/videos`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        upload_phase: 'finish',
        upload_session_id,
        description: caption,
        access_token: META_PAGE_TOKEN,
      }),
    },
    'FB Finish'
  );

  console.log('[Facebook] Live! Post ID:', finishData.id);
}

// ---------- Master Meta uploader ----------
export async function uploadToMeta({
  videoPath,
  fbCaption,
  igCaption,
  postToFb = true,
  postToIg = true,
}) {
  if (!postToFb && !postToIg) return;

  const fileSizeMB = fs.statSync(videoPath).size / (1024 * 1024);

  // Large file path: direct resumable upload to FB only
  if (fileSizeMB > 95) {
    console.log(`\n[Meta] Video is ${fileSizeMB.toFixed(1)} MB (> 95 MB Cloudinary limit).`);
    if (postToIg) console.log('[Instagram] Skipping IG because file exceeds 95 MB.');
    if (postToFb) await uploadDirectlyToFacebook(videoPath, fbCaption);
    return;
  }

  // Small file: Cloudinary bridge
  let cloudinaryPublicId = null;

  try {
    console.log('\n[Cloudinary] Uploading temporary video bridge...');
    const uploadResult = await uploadLargeVideo(videoPath, {
      resource_type: 'video',
      folder: 'syntaxbunny_temp',
      chunk_size: 20000000,
    });

    const videoUrl = uploadResult.secure_url;
    cloudinaryPublicId = uploadResult.public_id;

    if (!videoUrl) {
      throw new Error(`Cloudinary returned no secure_url. Response: ${JSON.stringify(uploadResult)}`);
    }
    console.log('[Cloudinary] Temporary URL ready:', videoUrl);

    // ---------- Facebook ----------
    if (postToFb) {
      console.log('[Facebook] Publishing to SyntaxBunny Page...');
      const fbData = await metaFetch(
        `${GRAPH_URL}/${FB_PAGE_ID}/videos`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            file_url: videoUrl,
            description: fbCaption,
            access_token: META_PAGE_TOKEN,
          }),
        },
        'Facebook'
      );
      console.log('[Facebook] Live! Post ID:', fbData.id);
    }

    // ---------- Instagram ----------
    if (postToIg) {
      console.log('[Instagram] Creating Reels container...');
      console.log('[Instagram] video_url =', videoUrl);

      const igContainerData = await metaFetch(
        `${GRAPH_URL}/${IG_USER_ID}/media`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            media_type: 'REELS',
            video_url: videoUrl,
            caption: igCaption,
            access_token: META_PAGE_TOKEN,
          }),
        },
        'IG Container'
      );

      const creationId = igContainerData.id;
      console.log('[Instagram] Container created, id =', creationId);

      // Poll until processing is finished
      let status = 'IN_PROGRESS';
      while (status === 'IN_PROGRESS') {
        await sleep(5000);
        const statusData = await metaFetch(
          `${GRAPH_URL}/${creationId}?fields=status_code&access_token=${META_PAGE_TOKEN}`,
          { method: 'GET' },
          'IG Status'
        );
        status = statusData.status_code;
        console.log('[Instagram] Status:', status);
        if (status === 'ERROR') {
          throw new Error(`IG processing failed: ${JSON.stringify(statusData)}`);
        }
      }

      // Publish
      const igPublishData = await metaFetch(
        `${GRAPH_URL}/${IG_USER_ID}/media_publish`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            creation_id: creationId,
            access_token: META_PAGE_TOKEN,
          }),
        },
        'IG Publish'
      );
      console.log('[Instagram] Live! Media ID:', igPublishData.id);
    }
  } finally {
    if (cloudinaryPublicId) {
      await cloudinary.uploader.destroy(cloudinaryPublicId, { resource_type: 'video' });
      console.log('[Cloudinary] Temporary video deleted.');
    }
  }
}