import fs from 'fs';
import path from 'path';
import { exec } from 'child_process';
import { uploadToYouTube } from './uploadyoutube.js';
import { uploadToMeta } from './uploadmeta.js';
import { uploadToTikTok } from './uploadtiktok.js';

function compressVideo(inputPath, outputPath, cfg) {
  return new Promise((resolve, reject) => {
    const args = [
      '-y', '-i', `"${inputPath}"`,
      '-c:v', 'libx264',
      '-crf', String(cfg.crf ?? 26),
      '-preset', cfg.preset || 'fast',
      '-c:a', 'aac',
      '-b:a', cfg.audioBitrate || '128k',
      '-movflags', '+faststart',
      `"${outputPath}"`,
    ].join(' ');
    exec(`ffmpeg ${args}`, (error) => {
      if (error) return reject(new Error(`FFmpeg failed: ${error.message}`));
      const before = (fs.statSync(inputPath).size / 1024 / 1024).toFixed(1);
      const after = (fs.statSync(outputPath).size / 1024 / 1024).toFixed(1);
      console.log(`[Compress] ${before} MB → ${after} MB`);
      resolve(outputPath);
    });
  });
}

export async function runMasterPoster() {
  const POSTED_DIR = './posted';
  fs.mkdirSync(POSTED_DIR, { recursive: true });

  const config = JSON.parse(fs.readFileSync('./post.json', 'utf8'));
  const {
    videoFile,
    platforms = [],
    youtubeTitle,
    youtubeDescription,
    metaCaption,
    tags = [],
  } = config;

  if (!fs.existsSync(videoFile)) {
    throw new Error(`Video not found at: ${videoFile}`);
  }

  // ---- Optional compression step ----
  let finalVideo = videoFile;
  const fileSizeMB = fs.statSync(videoFile).size / 1024 / 1024;

  if (config.compress?.enabled && fileSizeMB > (config.compress.thresholdMB ?? 100)) {
    console.log(`[Compress] ${fileSizeMB.toFixed(1)} MB > ${config.compress.thresholdMB} MB, compressing...`);
    const outputPath = videoFile.replace(/\.mp4$/i, '_compressed.mp4');
    await compressVideo(videoFile, outputPath, config.compress);
    finalVideo = outputPath;
  }

  const targets = platforms.map((p) => p.toLowerCase());
  console.log(`\n=== SyntaxBunny Dispatcher Starting ===`);
  console.log(`Target Platforms: ${targets.join(', ')}`);
  console.log(`Video: ${finalVideo}`);

  let allSucceeded = true;

  // 1. YouTube
  if (targets.includes('youtube')) {
    try {
      await uploadToYouTube({
        videoPath: finalVideo,
        title: youtubeTitle,
        description: youtubeDescription,
        tags,
        privacy: 'public',
      });
    } catch (err) {
      allSucceeded = false;
      console.error('[YouTube Failed]:', err.message);
    }
  }

  // 2. Facebook & Instagram (via uploadToMeta — handles size routing internally)
  const postToFb = targets.includes('facebook');
  const postToIg = targets.includes('instagram');
  if (postToFb || postToIg) {
    try {
      await uploadToMeta({
        videoPath: finalVideo,
        fbCaption: metaCaption,
        igCaption: metaCaption,
        postToFb,
        postToIg,
      });
    } catch (err) {
      allSucceeded = false;
      console.error('[Meta Failed]:', err.message);
    }
  }

  // 3. TikTok
  if (targets.includes('tiktok')) {
    try {
      await uploadToTikTok({ videoPath: finalVideo });
    } catch (err) {
      allSucceeded = false;
      console.error('[TikTok Failed]:', err.message);
    }
  }

  // 4. Archive on full success
if (allSucceeded) {
  // Delete the uploaded (possibly compressed) file
  if (fs.existsSync(finalVideo)) {
    fs.unlinkSync(finalVideo);
    console.log(`[Cleanup] Deleted uploaded file: ${finalVideo}`);
  }
  // Delete the original if it differs (compression happened)
  if (finalVideo !== videoFile && fs.existsSync(videoFile)) {
    fs.unlinkSync(videoFile);
    console.log(`[Cleanup] Deleted original file: ${videoFile}`);
  }
  console.log('\n✅ All platforms succeeded! Queue cleaned.');
}
}