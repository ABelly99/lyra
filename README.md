# Lyra

Synced, animated lyrics for any song, built for your phone. It runs entirely in the browser,
gets lyrics from [LRCLIB](https://lrclib.net), and is hosted on GitHub Pages.

## What it does
- **Search** LRCLIB. Duplicate entries are grouped, and the best-synced version is picked
  automatically: word sync > line sync > plain lyrics.
- **Presents** lyrics on a stage lit by the album's own colors. Lines cascade into place on springs,
  words fill as they're sung, held notes glow letter by letter, and background vocals `(like this)` are set smaller.
  Choruses are detected and labelled.
- **Detects pauses** by learning each song's singing pace. Short breaks get breathing dots that count
  down to the next line. Long instrumentals and solos get a visualizer, live from the mic when it's on.
- **Syncs** with no account and no music-app integration:
  - **Start:** press play in your music app and tap Start at the same moment.
  - **Now:** tap it when you hear a line begin, and it snaps to the nearest line.
  - **Tap a line** to jump to it. Taps are corrected for human reaction time.
  - **±0.5s** nudges.
  - **Mic:** it auto-starts when the music begins and recognizes sung words to find your place.
    It jumps when it's sure, fine-tunes small drift, and compares vocal energy with the lyric timeline
    to correct slow drift.
  - **Delays:** settings for Bluetooth/AirPlay output delay, tap reaction, mic recognition delay and
    highlight lead.
- **No timestamps?** Timing is estimated from the song length and syllable counts, so it roughly works
  immediately. The mic and line taps correct it, or you can **tap-sync** the song once
  (… → Tap-sync this song) and the timing is saved on your device.
- Works offline as an installable PWA (Add to Home Screen) and keeps the screen awake while playing.

Links like `…/lyra/#7510479` open a song directly (the LRCLIB id).

## Run locally
No build step and no dependencies.
```bash
npm start          # python3 -m http.server 8080 → http://localhost:8080
npm test           # parser, timeline, matcher and mic-sync tests (node --test)
npm run check      # syntax check + design-token audit
```
The mic needs HTTPS or localhost. Speech recognition works in Chrome (Android/desktop) and Safari (iOS, with Siri enabled).

## Layout
```
index.html          app shell
css/app.css         all styles; tokens at the top (see DESIGN.md)
js/main.js          screens, controls, song loading
js/stage.js         lyric renderer and animation (springs, word fill, interludes)
js/timeline.js      lyrics → timed lines, words, pauses, chorus tags
js/parse.js         LRC / enhanced LRC / LRCLIB lyricsfile parsers
js/match.js         fuzzy alignment of recognized speech to lyrics
js/mic.js           mic sync (speech, onset, energy correlation, visualizer bands)
js/clock.js         song clock with smooth corrections
js/api.js           LRCLIB, iTunes / Deezer artwork
sw.js               offline cache
```

## Credits
Lyrics: LRCLIB. Artwork: iTunes Search API, with Deezer as a fallback.
Fonts: Bricolage Grotesque and JetBrains Mono (SIL Open Font License).
