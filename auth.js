import fs from 'fs';
import http from 'http';
import { google } from 'googleapis';

// 1. Read your Google Cloud app credentials from disk
const credentials = JSON.parse(fs.readFileSync('./client_secret.json', 'utf8'));
const { client_id, client_secret } = credentials.installed;

// 2. Define where Google will send the temporary auth code after you click "Allow"
const REDIRECT_URI = 'http://localhost:3000/oauth2callback';

// 3. Initialize the OAuth2 client with your app's ID, secret, and callback URL
const oauth2Client = new google.auth.OAuth2(client_id, client_secret, REDIRECT_URI);

// 4. Define the exact permission scope (Principle of Least Privilege: upload only)
const SCOPES = ['https://www.googleapis.com/auth/youtube.upload'];


// 5. Generate the Google consent URL
const authUrl = oauth2Client.generateAuthUrl({
  access_type: 'offline', // Crucial: tells Google to issue a long-lived refresh_token
  prompt: 'consent',      // Forces Google to show the consent screen so refresh_token is guaranteed
  scope: SCOPES,
});

console.log('\n1. Open this URL in your SyntaxBunny browser profile:\n');
console.log(authUrl);
console.log('\n2. Waiting for Google to redirect back to localhost:3000...\n');

// 6. Spin up a temporary local HTTP server to catch Google's redirect
const server = http.createServer(async (req, res) => {
  if (req.url.startsWith('/oauth2callback')) {
    // Extract the ?code=... parameter from the incoming URL
    const url = new URL(req.url, REDIRECT_URI);
    const code = url.searchParams.get('code');

    if (!code) {
      res.end('Error: No authorization code received.');
      return;
    }

    try {
      // 7. Exchange the one-time authorization code for your access_token & refresh_token
      const { tokens } = await oauth2Client.getToken(code);

      // 8. Save those tokens locally so you never have to log in again
      fs.writeFileSync('./token.json', JSON.stringify(tokens, null, 2));

      res.end('SyntaxBunny authenticated! You can close this tab and check your terminal.');
      console.log('Success! token.json has been created in your project folder.');
    } catch (err) {
      console.error('Failed to exchange code for tokens:', err.message);
      res.end('Authentication failed. Check your terminal.');
    } finally {
      server.close(); // Shut down the temporary server
    }
  }
});

server.listen(3000);
