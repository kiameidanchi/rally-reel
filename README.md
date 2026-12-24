# Rally Reel

Film your volleyball games straight to Google Drive and get edited highlights with one tap. Film as a team on several phones and get one highlight reel from every angle.

**Try it:** [kiameidanchi.github.io/rally-reel](https://kiameidanchi.github.io/rally-reel/) on your phone, then "Add to Home Screen". Just looking? Open the [demo](https://kiameidanchi.github.io/rally-reel/?demo): fake camera, nothing saved.

![Rally Reel on a phone: home screen, team setup and 6-2 rotations](docs/screens.png)

## What it does

- **Record to Drive, not your phone.** Video is filmed in 10-second pieces that upload to a "Volleyball Highlights" folder in your own Google Drive.
- **One-tap highlights.** It listens and watches while you film (ball hits, the whistle, cheering, movement), picks the best rallies and edits them with an intro, labels, fades and a slow-mo play of the match.
- **Rooms.** Friends join with a 6-letter code or QR code, everyone taps "I'm ready", and all phones start together. The highlights line every phone up on one timeline and show each rally from the angle with the most action. Rooms close after 30 days. They run on Google's Firebase, which refused every connection from Iran when we tested it in December 2026, so they probably don't work there without a VPN.
- **Great play button.** Tap it while filming and that moment always makes the cut.
- **Positions.** A 6-2 rotation guide for all six rotations, from serve receive to defence.

## How it's built

Plain JavaScript, no framework and no server of its own. It's a PWA on GitHub Pages, with each user's video in their own Google Drive (`drive.file` scope, so the app only sees files it created) and Firebase Firestore for rooms.

`npm test` runs the highlight finder on made-up matches, and the whole app in a browser with a pretend Google. MIT licence.

Setup, release steps and testing without a phone are in [SETUP.md](SETUP.md). Privacy: [privacy.html](privacy.html).
