# OpenLiteraReader — file map

`index.html` now loads CSS and JS as small, focused files instead of one
giant block. They're plain `<link>`/`<script src>` tags (not ES modules),
so every file shares one global scope — exactly like the original
single-file version — and **load order matters**, which is why the
filenames are numbered.

**This needs a real web server to run.** Opening `index.html` straight
from a phone's Downloads folder generally won't load the linked files —
that's a browser security restriction on local files (no folder access,
just the one file the OS handed over), not a bug here. Serve the whole
`OpenLiteraReader/` folder over HTTP(S) and it behaves exactly like the
single-file version did. Any of these work:

- `python3 -m http.server` from inside the folder, then open `localhost:8000`
  (the reader itself works fine this way — see the note below about the
  one thing that doesn't: the books folder auto-detection)
- Any static host: GitHub Pages, Netlify, Vercel, Cloudflare Pages, etc.
- Your own server — everything except the books-folder auto-detection
  below is still just static files, nothing to build or install

## Looking for something specific?

Opening a book takes you straight into the reader: the PDF's text in one
big, dark, phone-sized column, a chapter at a time. Pages with no text
(covers, photos, scans) show up in the column as pictures of the page.
The back arrow — or the phone's own back button — returns to the start
screen with your books.

| Want to change...                                                        | Look in |
|---|---|
| Colours of the start screen, the drop zone, the book/audiobook shelves    | `css/01-variables-and-landing.css` |
| The dictionary and audiobook panels, the note along the bottom            | `css/02-panels-and-toast.css` |
| The reader: themes, text, top and bottom bars, sheets, reading bubble     | `css/03-text-reader.css` |
| PDF.js setup, shared app state, the `$()` / `escapeHtml()` helpers        | `js/01-core-setup.js` |
| Opening a file, the shelves and their covers, reading a book's chapters    | `js/02-library-and-opening.js` |
| Pulling paragraphs out of a PDF page                                      | `js/03-text-extraction.js` |
| Translation engines (on-device/Google/Lingva/MyMemory/LibreTranslate), languages, cache | `js/04-translation.js` |
| Dictionary lookup, what the phone's back button does                      | `js/05-dictionary-and-back-button.js` |
| Remembering where you stopped, the note along the bottom, shelf progress  | `js/06-reading-position.js` |
| Bookmarks                                                                 | `js/07-bookmarks.js` |
| The reader itself: chapters, page pictures, Aa settings, translate sheet, selection bar, reading bubble, opening/closing a book | `js/08-text-reader.js` |
| Your own PDF library shown on the landing page                            | just add PDFs to `books/` — see below |
| Your own audiobook library shown on the landing page                      | just add audio files to `audiobooks/` — see below |
| How the books/audiobooks folders get scanned automatically                | `build-books-list.js` |
| Installable app (Android/desktop "Add to Home screen"), offline app shell | `manifest.json`, `sw.js`, `icons/` |

`Openlitera.html` is the original single-file version of the app, with
the old page-by-page design. Nothing loads it; it is only kept as a copy.

## Your own library on the landing page

Drop PDFs into the `books/` folder — they're detected automatically and
show up as a tappable shelf under the drop zone, so you don't have to
browse for the same books every time.

- **To add a book:** put the PDF in `books/`, then redeploy.
- **To remove one:** delete the PDF from `books/`, then redeploy.
- **The displayed title comes from the filename** — `war-and-peace.pdf`
  shows up as "War And Peace". Rename the file if you want a different
  title; there's nothing else to edit.
- **Covers are real page-1 thumbnails**, rendered right in the browser
  the moment the shelf loads — no separate image files to manage. A book
  that fails to render (corrupted file, etc.) just falls back to a plain
  document icon instead of breaking the rest of the shelf.
- **No books in the folder** (the default) means the shelf just doesn't
  show up — the landing page looks exactly like it did before this
  feature existed.

This works because `vercel.json` tells Vercel to run
`build-books-list.js` on every deploy — a small script that scans
`books/` and writes `books/books.json` to match, which is the file the
landing page actually reads (`js/02-file-open-and-pages.js`). You should
never need to hand-edit `books/books.json` — it gets overwritten on every
deploy to match whatever's actually in the folder.

**Testing locally without Vercel** (e.g. `python3 -m http.server`) won't
run that build step — a plain static file server just serves whatever's
already in `books/books.json`. Run `node build-books-list.js` yourself
first if you want to test a books-folder change locally before deploying.

## Dictionary lookup

The Dictionary button in the reader's top bar opens a panel with a box to
type any word into; selecting text and tapping **Define** looks up the
first selected word. It calls [dictionaryapi.dev](https://dictionaryapi.dev)
— free, no signup, no API key — for the definition, phonetic spelling, an
audio pronunciation when one's available, example sentences, and
synonyms, and falls back to Wiktionary's own API when that service is
down or has no entry. English only, and it needs an internet connection.

## Audiobooks

Same idea as the PDF library, right below it on the landing page: drop an
audio file (`.mp3`, `.m4a`, `.m4b`, `.ogg`, `.wav`, `.aac`, or `.flac`)
into `audiobooks/` and redeploy — it's auto-detected exactly like the
`books/` folder is, title pulled from the filename the same way. Tapping
one opens a "Now Playing" panel with the browser's own audio player
(play/pause/seek/volume all included, nothing custom-built there). No
cover art — that would mean parsing ID3/MP4 tags client-side across
several audio formats, which felt like a bigger feature than "give me
somewhere to keep audiobooks."

## Installing it like an app (and getting a real .apk)

The site is now a proper installable PWA — `manifest.json` + `sw.js` (a
service worker that caches the app's own files for instant loads and
offline use) + real icons in `icons/`. On Android, Chrome/Brave will
offer **"Install app"** (menu → Install app, or an install icon in the
address bar) once it's live on Vercel — that puts a real icon on the
home screen and opens the app full-screen, no browser address bar, same
as any installed app.

**For an actual `.apk` file** (rather than "just" a home-screen install),
use [PWABuilder](https://www.pwabuilder.com) — free, made by Microsoft,
no account needed to generate a package:

1. Deploy this to Vercel (or wherever) so it has a live HTTPS URL
2. Go to pwabuilder.com, paste that URL, let it analyze the site
3. Click into the Android package option, generate the package
4. Download the `.apk` (there's also a Play-Store-ready `.aab`)

The generated app is a **Trusted Web Activity** — a real Android app
that opens this exact site, not a copy of it, so every future update you
deploy shows up automatically without rebuilding the APK. One optional
extra step: signing the APK and publishing an `assetlinks.json` file
removes the last trace of "this is a website" (a thin address bar) —
PWABuilder's own instructions cover that if you want it fully polished;
the unsigned version works fine without it, just with that address bar
still visible.

## Adding a new file

Anything referenced from *inside* a function or an event callback can
reference code from a file that loads later — those only ever run after
the whole page (all files) has finished loading, so order doesn't matter
there. It only matters for code that runs immediately at the top level,
outside a function — that can only see things a numerically earlier file
already defined. Keep the numeric prefixes in sequence if you add a file,
so the load order stays obvious at a glance.
