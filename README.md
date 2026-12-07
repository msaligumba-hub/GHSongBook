# GH Song Book

Lyrics-and-chords song book for the Greater Heights Christian Worship Center worship band. One page per song section, chords over the lyrics, set lists by date, a tuner, and chord charts for guitar, piano and bass.

## Files

- `index.html` – the whole app. This is the page GitHub Pages serves.
- `apple-touch-icon.png`, `icon-192.png`, `icon-512.png` – the church logo, used as the icon when someone adds the site to their phone's home screen. (The small browser-tab icon is built into `index.html`.)
- `manifest.webmanifest` – lets phones install the site like an app.
- `sw.js` – saves the app on each phone so it still opens without internet.
- `Code.gs` – the Google Apps Script behind the shared song list. It lives in the band's Google Sheet (Extensions → Apps Script); it's kept here only as a backup. It doesn't run on GitHub.

## Features

Songs one section per page, Listen (follows the singer) and voice commands, set lists by date with a key for each song, leader mode (one phone moves everyone's screen), click track, tuner, chord charts (guitar, piano, bass), capo shapes, number chords (1-4-5), reference links, song history, printable set lists, light/dark theme, works offline.

## Signing in

- Everyone signs in with their **name and a 4–6 digit PIN**. Phones stay signed in for 90 days.
- **Roles:** Admin (everything, plus members), Leader (edit band songs and set lists, lead), Musician (view, follow, own versions).
- **My version:** anyone can save their own copy of a song's chords. Only they see it; the band chart doesn't change.
- **Invite links:** an Admin creates a one-time link for a chosen role (Songs → Band settings → Members → Invite someone). The person opens it, enters their name and chooses their PIN. Links expire after 7 days and can be cancelled.
- **First-time setup:** the `PASSCODE` script property is the setup word that creates the first Admin.
- PINs are stored scrambled in the Members tab. Five wrong PINs lock that name for 10 minutes.
- The login screen shows a daily encouraging verse (King James Version, public domain). Signed-in members see it once a day when they open the app.

## Where things are stored

- **Songs and set lists:** the band's Google Sheet ("Songs" and "Schedule" tabs), through the Apps Script web app.
- **Members and personal versions:** the "Members" and "Personal" tabs. Sign-in sessions live in the script's properties.
- **Leader mode:** where the leader is (song and section) is kept in the Apps Script's short-term cache, not in the Sheet.
- **Per-phone settings** (text size, lyrics-only, tuner instrument): each phone's browser.

## Updating

- **App changes:** replace `index.html` here and commit. GitHub Pages updates within a minute or two.
- **Script changes:** paste the new `Code.gs` into Apps Script, then Deploy → Manage deployments → pencil → Version: New version → Deploy. The /exec address stays the same.

The band passcode is stored in Apps Script (Project Settings → Script properties → `PASSCODE`), never in this repository.
