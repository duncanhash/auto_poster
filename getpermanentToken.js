import 'dotenv/config';

const { FB_PAGE_ID } = process.env;
const EXTENDED_USER_TOKEN = 'PASTE_YOUR_EXTENDED_60_DAY_TOKEN_HERE'.trim();


const url = `https://graph.facebook.com/v22.0/${FB_PAGE_ID}?fields=access_token&access_token=${EXTENDED_USER_TOKEN}`;

const res = await fetch(url);
const data = await res.json();

if (!data.access_token) {
  console.error('Error:', data);
} else {
  console.log('\nCopy this NEVER-EXPIRING Page Token into .env as META_PAGE_TOKEN:\n');
  console.log(data.access_token);
}
