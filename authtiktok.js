import fs from 'fs';
import http from 'http';
import crypto from 'crypto';
import 'dotenv/config';

const { TIKTOK_CLIENT_KEY, TIKTOK_CLIENT_SECRET } = process.env;
const REDIRECT_URI = 'http://localhost:3000/tiktok/callback';

// 1. Generate PKCE verifier and SHA-256 challenge
const codeVerifier = crypto.randomBytes(32).toString('hex');
const codeChallenge = crypto
  .createHash('sha256')
  .update(codeVerifier)
  .digest('hex');

const csrfState = crypto.randomBytes(16).toString('hex');

// 2. Build the full OAuth URL safely via array join
const authBase = ['https:', '', 'www.tiktok.com', 'v2', 'auth', 'authorize', ''].join('/');
const authUrl =
  `${authBase}` +
  `?client_key=${TIKTOK_CLIENT_KEY}` +
  `&scope=video.upload` +
  `&response_type=code` +
  `&redirect_uri=${encodeURIComponent(REDIRECT_URI)}` +
  `&state=${csrfState}` +
  `&code_challenge=${codeChallenge}` +
  `&code_challenge_method=S256`;

console.log('\n1. Open this URL in your SyntaxBunny browser profile:\n');
console.log(authUrl);
console.log('\n2. Waiting for TikTok to redirect back to localhost:3000...\n');

const server = http.createServer(async (req, res) => {
  if (req.url.startsWith('/tiktok/callback')) {
    const url = new URL(req.url, REDIRECT_URI);
    const code = url.searchParams.get('code');

    if (!code) {
      res.end('Error: No authorization code received from TikTok.');
      return;
    }

    try {
      const tokenEndpoint = ['https://open.tiktokapis.com', 'v2', 'oauth', 'token', ''].join('/');
      const tokenRes = await fetch(tokenEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_key: TIKTOK_CLIENT_KEY,
          client_secret: TIKTOK_CLIENT_SECRET,
          code,
          grant_type: 'authorization_code',
          redirect_uri: REDIRECT_URI,
          code_verifier: codeVerifier,
        }),
      });

      const tokens = await tokenRes.json();
      if (!tokenRes.ok || tokens.error) {
        throw new Error(JSON.stringify(tokens));
      }

      fs.writeFileSync('./tiktok_token.json', JSON.stringify(tokens, null, 2));
      res.end('SyntaxBunny TikTok authenticated! Close this tab and check your terminal.');
      console.log('Success! tiktok_token.json created.');
    } catch (err) {
      console.error('TikTok token exchange failed:', err.message);
      res.end('Authentication failed. Check your terminal.');
    } finally {
      server.close();
    }
  }
});

server.listen(3000);
