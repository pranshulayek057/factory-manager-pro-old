# Bundled libraries (pinned, self-hosted, no CDN)

| File | Library | Version | Licence | Source |
|---|---|---|---|---|
| lib/jspdf.umd.min.js | jsPDF | 2.5.2 | MIT | npm `jspdf@2.5.2` dist/jspdf.umd.min.js |
| lib/chart.umd.min.js | Chart.js | 4.4.7 | MIT | npm `chart.js@4.4.7` dist/chart.umd.js |
| lib/firebase/firebase-app.js | Firebase JS SDK | 11.1.0 | Apache-2.0 | npm `firebase@11.1.0` firebase-app.js |
| lib/firebase/firebase-auth.js | Firebase JS SDK | 11.1.0 | Apache-2.0 | npm `firebase@11.1.0` firebase-auth.js (import path made relative) |
| lib/firebase/firebase-firestore.js | Firebase JS SDK | 11.1.0 | Apache-2.0 | npm `firebase@11.1.0` firebase-firestore.js (import path made relative) |

PNG/JPG receipts are drawn with the browser's own Canvas API, so html2canvas is not needed.
Source-map comments were removed so the service worker does not request missing .map files.
