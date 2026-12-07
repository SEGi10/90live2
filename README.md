# 90Live

A minimalist full-stack football website.

- **Scores and table**: from the free football-data.org API (sample data until you add a key)
- **Accounts**: sign up, log in, log out (MongoDB)
- **Follow teams**: log in, then tap a team in the table
- **Highlights**: official YouTube videos you choose
- **Live**: streams you have permission to show

## Folder layout

```
90live/
  server.js          backend (Node.js + Express)
  db.js              database code (MongoDB)
  chat.js            fan chat (real-time, WebSockets)
  package.json       list of libraries
  .env.example       template for your secret keys
  data/
    sample.json      sample scores and table (used when no API key)
    highlights.json  your highlight videos
    streams.json     your permitted live streams
  public/
    index.html       the page
    style.css        the look
    app.js           the frontend code
```

## Run it

1. Install Node.js (LTS) from https://nodejs.org
2. Open this folder in VS Code, then open the terminal (Ctrl + `)
3. Install the libraries (one time):

   ```
   npm install
   ```

4. Connect MongoDB (see the next section), then start the server:

   ```
   npm start
   ```

5. Open http://localhost:3000

Stop the server with Ctrl + C.

## Connect MongoDB

1. Copy `.env.example` and rename the copy to `.env` (exactly, with the dot).
2. Open `.env` and replace `paste_your_mongodb_connection_string_here` with your connection string.
   - MongoDB Atlas: Database > Connect > Drivers > copy the string. Replace `<password>` with your database user's password.
   - Local MongoDB: `mongodb://127.0.0.1:27017`
3. Atlas only: go to Network Access and add your current IP address, or the server cannot connect.
4. If your password has symbols like `@` or `#`, they must be URL-encoded (`@` becomes `%40`), or use a simple password.
5. Run `npm start`. You should see `Connected to MongoDB.`

The database is named `90live`. The server creates the collections `users`, `sessions` and `favorites` by itself.

Never share your `.env` file or upload it to GitHub.

## Today's vibe (music square)

A soft, animated square on the front page, labelled **Today's vibe!!**.

**For visitors:**
- Tap the square and the music starts. There are no Play or Next buttons.
- Songs follow each other automatically and the playlist loops.
- The poster fades in when music plays and changes with every song. A song without a poster shows soft colours.
- Tap the square again to pause or resume.
- The music stops by itself when the visitor watches a live stream, a short, or a highlight. They tap the square to continue afterwards.
- For YouTube videos (highlights, shorts) the site cannot see inside the video, so it stops the music when the visitor clicks into the video to watch it.

**For you (admin), every day:**
1. Log in with your admin email.
2. Under the square click **Edit today's playlist**.
3. For each song: type the title (and artist), choose the song file (MP3, M4A, OGG or WAV, up to 10 MB) and a poster image (JPG, PNG or WebP, up to 3 MB), then click **Add song**.
4. **Remove** deletes one song. **Clear all** empties the playlist so you can start a new day.
5. Visitors get the new playlist the next time they open or refresh the site.

Songs and posters are stored in MongoDB, so there is nothing to copy and nothing to redeploy. A free MongoDB Atlas database has 512 MB, so clearing yesterday's songs keeps you well under it.

Only upload music you made or have a licence for. Music from commercial artists is copyrighted.

If you still have songs listed under `music` in `data/media.json`, the older background music bar also appears. Leave `music` empty (`[]`) so only Today's vibe plays. Starting Today's vibe pauses the older bar.

## Fan chat (one room per team)

- Scroll to **Fan chat** and pick a team. Each team has its own room, and messages appear instantly.
- **Anyone can read.** Only **logged-in users can write**.
- Each account chooses a **unique nickname** the first time (emails are never shown). Nicknames with "admin", "moderator", "staff" or "90live" are blocked, except for the admin.
- Rules enforced by the server: no links, 300 letters per message, one message every 1.5 seconds, 15 messages per minute.
- Messages delete themselves after 7 days (MongoDB does this automatically).
- As admin you see a **Delete** button on every message, and your messages carry an **Admin** tag.
- It needs the `ws` library: run `npm install` once after unzipping.
- Moderation is manual. If someone is rude, delete the message. Say so if you want a way to block users, and I can add it.

## Match reminders

- Logged-in users see a **Remind me** button on upcoming matches. It turns into **Reminder set** when saved.
- Saved matches appear in the **My reminders** box above the scores (stored in MongoDB, so they follow the user on any device).
- **Turn on alerts** asks the browser for permission. After that, a pop-up appears 15 minutes before kick-off, but only while 90Live is open in a browser tab. Reminders are not emailed or sent to phones.
- Only upcoming matches have the button. With real data (an API key) it shows on matches that have not started yet. The sample data has three upcoming matches.

## Front-page boxes: Shorts and Latest news

Under the hero there are two boxes:

- **Shorts** (left): a tall video player with Prev and Next buttons, for celebration videos.
- **Latest news and posts** (right): your 5 newest news items. Click a poster to see it full size.

To add shorts, edit `data/shorts.json`:

```json
[
  { "title": "Last-minute winner", "videoId": "PASTE_11_CHARACTER_YOUTUBE_ID" },
  { "title": "My own goal clip", "url": "/media/goal.mp4" }
]
```

- `videoId` is the 11 characters of a YouTube video or Short link (for a Short like `youtube.com/shorts/ABCDEFGHIJK`, use `ABCDEFGHIJK`).
- `url` is your own video file in `public/media` (names without spaces).
- Only use videos you made, have a licence for, or that the owner allows to be embedded (for example an official club or league channel). Do not copy other people's videos.
- Restart the server and refresh after editing.

## Post news with posters (admin)

1. Open `.env` and add your own email: `ADMIN_EMAIL=you@example.com`
2. Restart the server (Ctrl + C, then `npm start`).
3. On the website, sign up (or log in) with that same email.
4. In the News section a **Post news** button appears (only for you). Add a headline, optional text and a poster image (JPG, PNG, WebP or GIF, up to 3 MB).
5. Everyone can read the news. Visitors can click a poster to see it full size. Only you see the **Delete** button.

Posters are stored inside MongoDB, so they are not lost when you deploy the site later.
Only post images you made or have the right to use.

## Get real scores (free)

1. Register at https://www.football-data.org/client/register and copy your API key.
2. Open `.env` and replace `paste_your_key_here` with your key.
3. Stop the server (Ctrl + C) and run `npm start` again.

## Add highlights

Only use official sources (for example a league's or club's own YouTube channel) and videos that allow embedding.

Open a YouTube video. The ID is the 11 characters after `v=` in the link. Edit `data/highlights.json`:

```json
[
  { "title": "Match highlights", "videoId": "PASTE_11_CHARACTER_ID" }
]
```

## Background video and music

1. Put your video and music files in the `public/media` folder. Use names without spaces (`loop.mp4`, `chill-beat.mp3`).
2. Edit `data/media.json`:

```json
{
  "backgroundVideo": { "title": "90Live", "url": "/media/loop.mp4" },
  "music": [
    { "title": "Chill beat", "url": "/media/chill-beat.mp3" }
  ]
}
```

3. Restart the server (Ctrl + C, then `npm start`) and refresh the page.

Notes:
- The video plays silently, looping, inside a box at the top of the page.
- Music starts when the visitor first clicks or taps anywhere on the page, because browsers block sound until then. A Play/Pause bar at the bottom lets them stop it, skip, and change volume.
- Only use video and music you made or have a licence for.
- Keep the video small (under 10 MB) so the site loads fast.

## Add live streams

Live streams are only visible to logged-in (signed-up) users. The server checks this, so logged-out visitors cannot get the stream links.

Only add streams you own or have written permission to show (for example a local club or college league). Edit `data/streams.json`:

```json
[
  { "title": "Club match", "url": "https://example.com/stream/index.m3u8", "note": "Saturday 4 PM" }
]
```

Links ending in `.m3u8` (HLS) and normal video links (`.mp4`) both work.
Do not add restreams of paid broadcasts. That is copyright infringement.

## Quick checks

- http://localhost:3000/api/health shows the server status
- http://localhost:3000/api/me shows `{"user":null}` when logged out
- http://localhost:3000/api/matches?competition=PL shows scores as JSON
"# 90live2" 
