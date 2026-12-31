import fs from 'fs';
import readline from 'readline/promises';
import { stdin as input, stdout as output } from 'process';
import 'dotenv/config';
import { GoogleGenAI } from '@google/genai';
import { runMasterPoster } from './post.js';

const QUEUE_DIR = './queue';
fs.mkdirSync(QUEUE_DIR, { recursive: true });

const ai = new GoogleGenAI();

// Model fallback chain — current generation only (no 2.x)
const MODEL_CHAIN = [
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
  'gemini-3.5-flash-lite',
];

async function createChatWithFallback(systemInstruction) {
  let lastErr;
  for (const model of MODEL_CHAIN) {
    try {
      const chat = ai.chats.create({ model, config: { systemInstruction } });
      // Probe to confirm the model is actually reachable
      await chat.sendMessage({ message: 'ok' });
      console.log(`[Agent] Using model: ${model}`);
      return chat;
    } catch (err) {
      lastErr = err;
      const status = err.status || err?.error?.code;
      console.log(`[Agent] ${model} unavailable (${status || err.message}), trying next...`);
    }
  }
  throw new Error(`All models failed. Last error: ${lastErr?.message}`);
}

async function sendWithRetry(chat, message, maxRetries = 3) {
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      return await chat.sendMessage({ message });
    } catch (err) {
      const status = err.status || err?.error?.code;
      const retryable = status === 503 || status === 429 || status === 500;
      if (retryable && attempt < maxRetries) {
        const wait = attempt * 3000;
        console.log(`[Agent] ${status} — retrying in ${wait / 1000}s (${attempt}/${maxRetries})...`);
        await new Promise((r) => setTimeout(r, wait));
        continue;
      }
      throw err;
    }
  }
}

async function startAgent() {
  const files = fs.readdirSync(QUEUE_DIR);
  const videoName = files.find((f) => f.endsWith('.mp4'));

  if (!videoName) {
    console.log('No .mp4 found in ./queue! Drop your video into ./queue/ and run `node agent.js` again.');
    return;
  }

  const videoPath = `./queue/${videoName}`;

  const systemInstruction = `You are the sarcastic, dry, funny AI content manager for SyntaxBunny (a faceless web hacking & JavaScript API learning brand).
The video queued for upload is located at: "${videoPath}".

Rules:
1. Infer or ask whether the video is a "Short" (vertical, quick clip) or a "Regular Video" (horizontal or long deep-dive).
2. If Short: include "#Shorts" in "youtubeTitle", target ["youtube", "instagram", "facebook", "tiktok"] unless told otherwise.
3. If Regular Video: NO "#Shorts", SEO title, remove "instagram" and "tiktok" from "platforms" (leave ["youtube", "facebook"]) unless user asks otherwise.

ALWAYS include interactive emojis and the complete JSON inside a \`\`\`json code block with these exact keys:
{
  "videoFile": "${videoPath}",
  "isShort": true,
  "platforms": ["youtube", "instagram", "facebook", "tiktok"],
  "youtubeTitle": "Punchy title under 90 chars",
  "youtubeDescription": "Short funny description + hashtags",
  "metaCaption": "Sarcastic Instagram/Facebook caption + hashtags",
  "tags": ["websecurity", "javascript", "coding", "syntaxbunny"],
  "compress": {
    "enabled": true,
    "thresholdMB": 100,
    "crf": 26,
    "preset": "fast",
    "audioBitrate": "128k"
  }
}`;

  const chat = await createChatWithFallback(systemInstruction);
  const rl = readline.createInterface({ input, output });

  console.log(`\n=== SyntaxBunny AI Manager Online ===`);
  console.log(`Queued Video: ${videoName}`);
  console.log(`Type your prompt in one line, or type "post" to publish.\n`);

  while (true) {
    const userInput = await rl.question('You: ');
    const cleaned = userInput.trim();
    if (!cleaned) continue;

    if (cleaned.toLowerCase() === 'exit') {
      rl.close();
      break;
    }

    if (cleaned.toLowerCase() === 'post') {
      if (!fs.existsSync('./post.json')) {
        console.log('\n\n\n[Agent] so what was the video about bro?\n\n\n');
        continue;
      }

      let config;
      try {
        config = JSON.parse(fs.readFileSync('./post.json', 'utf8'));
      } catch (err) {
        console.log(`\n[Agent] post.json is not valid JSON: ${err.message}. Ask me to regenerate it.\n`);
        continue;
      }

      const confirm = await rl.question(
        `\n[Confirm] Publish "${config.youtubeTitle}" to [${config.platforms.join(', ')}]? (yes/no): `
      );

      if (confirm.trim().toLowerCase() === 'yes' || confirm.trim().toLowerCase() === 'y') {
        rl.close();
        await runMasterPoster();
        break;
      } else {
        console.log('[Agent] Launch cancelled. Tell me what you want to change!\n');
        continue;
      }
    }

    console.log('\n\n\n[i am thinking bro, let me cook...]\n\n\n');
    const response = await sendWithRetry(chat, cleaned);
    console.log(`\nAgent:\n${response.text}\n`);

    const jsonMatch = response.text.match(/```json\s*([\s\S]*?)\s*```/);
    if (jsonMatch) {
      try {
        JSON.parse(jsonMatch[1].trim());
        fs.writeFileSync('./post.json', jsonMatch[1].trim());
        console.log('[System] post.json updated! Type "post" to publish, or ask for more edits.\n');
      } catch (err) {
        console.log(`[System] Gemini returned invalid JSON: ${err.message}. Ask it to regenerate.\n`);
      }
    } else {
      console.log('[System] No ```json block found — ask the agent to output the JSON plan.\n');
    }
  }
}

startAgent();