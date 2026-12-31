import fs from 'fs';
import { google } from 'googleapis';

const credentials = JSON.parse(fs.readFileSync('./client_secret.json', 'utf8'));
const tokens = JSON.parse(fs.readFileSync('./token.json', 'utf8'));
const { client_id, client_secret } = credentials.installed;

const redirectUri = 'http://localhost:3000/oauth2callback';
const oauth2Client = new google.auth.OAuth2(client_id, client_secret, redirectUri);
oauth2Client.setCredentials(tokens);

const youtube = google.youtube({
  version: 'v3',
  auth: oauth2Client,
});

export async function uploadToYouTube({
  videoPath,
  title,
  description,
  tags = [],
  privacy = 'public',
}) {
  console.log('\n[YouTube] Starting upload...');

  const params = {
    part: ['snippet', 'status'],
    requestBody: {
      snippet: {
        title: title || 'SyntaxBunny Daily Log #Shorts',
        description: description || '',
        tags,
        categoryId: '28', // Science & Technology
      },
      status: {
        privacyStatus: privacy,
        selfDeclaredMadeForKids: false,
      },
    },
    media: {
      body: null,
      mimeType: 'video/mp4',
    },
  };

  const maxRetries = 3;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      // Fresh stream each attempt — consumed streams can't be reused
      params.media.body = fs.createReadStream(videoPath);

      const response = await youtube.videos.insert(params);
      const videoId = response.data.id;
      console.log(`[YouTube] Live! Video ID: ${videoId}`);
      console.log(`[YouTube] Watch: https://youtube.com/shorts/${videoId}`);
      return videoId;
    } catch (err) {
      const isReset =
        err.code === 'ECONNRESET' ||
        err.message?.includes('ECONNRESET') ||
        err.message?.includes('socket hang up');

      console.error(`[YouTube] Attempt ${attempt}/${maxRetries} failed: ${err.message}`);

      if (isReset && attempt < maxRetries) {
        const wait = attempt * 5000;
        console.log(`[YouTube] Retrying in ${wait / 1000}s...`);
        await new Promise((r) => setTimeout(r, wait));
        continue;
      }
      throw err;
    }
  }
}