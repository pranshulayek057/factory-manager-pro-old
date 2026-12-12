# Factory Manager Pro

An offline-first web app (PWA) for small garment factories. It keeps workers, attendance, piece-rate production, worker payments and advances, factory and personal expenses, a cashbook with Cash vs Bank/UPI reconciliation, and PDF/PNG/JPG receipts. It works in English and हिन्दी, in light and dark mode, on phones and laptops, and with no internet.

Cost: ₹0 a month. It is hosted on GitHub Pages, with Firebase Authentication and Firestore on the free Spark plan. All libraries are bundled in `lib/`.

## Quick start

1. **Try it on one device:** serve this folder with any static server, for example `python3 -m http.server`, and open it. Choose "Use on this device only". No setup is needed.
2. **Sync across your phone and laptop:** follow "Firebase Spark setup" in [`docs/REPORT.md`](docs/REPORT.md). Copy `firebase-config.example.js` to `firebase-config.js` and fill in your project's values.
3. **Put it online for free:** follow "Deploy to GitHub Pages" in the same report.

## What's in the folder

| Path | What it is |
|---|---|
| `index.html`, `css/`, `js/` | The app. `js/core` holds money maths, the local database, sync, ledger and backup. `js/ui` holds the screens |
| `sw.js`, `manifest.json`, `icons/` | Offline caching and install-as-app support |
| `lib/` | jsPDF 2.5.2, Chart.js 4.4.7 and the Firebase SDK 11.1.0, pinned, with licences (`lib/VERSIONS.md`) |
| `firebase-config.example.js` | Template for your Firebase config. It holds no keys |
| `firestore.rules` | Security rules: each user can only reach `users/{their uid}` |
| `firebase.json` | Used only to run the local Firestore emulator for tests |
| `tests/` | Automated tests: logic, security rules (emulator) and real-browser tests |
| `docs/REPORT.md` | Architecture and quotas, Firebase setup, the exact rules, QA report 1–30, backup and deployment guide, known limitations |

## Keep your data safe

- Let the app sync when you're online. The header badge shows Pending (N) until it has.
- Export a JSON backup weekly from **Settings → Backup & restore**, and keep it in two places.
- Read "Known limitations" in `docs/REPORT.md` before relying on the app for important records.
