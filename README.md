# Song Sheet

Lyrics-and-chords song sheet for our worship band. One page per song section, chords over the lyrics, set lists by date, a tuner, and chord charts for guitar, piano and bass.

## Files

- `index.html` – the whole app. This is the page GitHub Pages serves.
- `Code.gs` – the Google Apps Script behind the shared song list. It lives in the band's Google Sheet (Extensions → Apps Script); it's kept here only as a backup. It doesn't run on GitHub.

## Where things are stored

- **Songs and set lists:** the band's Google Sheet ("Songs" and "Schedule" tabs), through the Apps Script web app.
- **Per-phone settings** (text size, lyrics-only, tuner instrument): each phone's browser.

## Updating

- **App changes:** replace `index.html` here and commit. GitHub Pages updates within a minute or two.
- **Script changes:** paste the new `Code.gs` into Apps Script, then Deploy → Manage deployments → pencil → Version: New version → Deploy. The /exec address stays the same.

The band passcode is stored in Apps Script (Project Settings → Script properties → `PASSCODE`), never in this repository.
