Put your own video and music files in this folder (public/media).

Use file names with only letters, numbers, dash, underscore and dot. No spaces.
Good:  loop.mp4   chill-beat.mp3
Bad:   my video.mp4

Then list them in data/media.json, for example:

{
  "backgroundVideo": { "title": "90Live", "url": "/media/loop.mp4" },
  "music": [
    { "title": "Chill beat", "url": "/media/chill-beat.mp3" }
  ]
}

Only use video and music you made yourself or have a licence for
(for example royalty-free music that allows use on websites).
Keep the video small (under 10 MB, 10 to 20 seconds, looping) so the site loads fast.
