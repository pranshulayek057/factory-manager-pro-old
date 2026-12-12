// 1. Copy this file to firebase-config.js (same folder).
// 2. Paste the web app config from Firebase console > Project settings > Your apps > SDK setup and configuration > Config.
// 3. Commit firebase-config.js with your site. These values identify your Firebase project; they are not
//    passwords. Your data is protected by Firebase Authentication plus the Firestore security rules
//    in firestore.rules, which only let each signed-in user read and write users/{their own uid}.
// Leave this file as is (or delete firebase-config.js) to run in local-only mode on one device.
export const firebaseConfig = {
  apiKey: 'YOUR_API_KEY',
  authDomain: 'YOUR_PROJECT_ID.firebaseapp.com',
  projectId: 'YOUR_PROJECT_ID',
  storageBucket: 'YOUR_PROJECT_ID.appspot.com',
  messagingSenderId: 'YOUR_SENDER_ID',
  appId: 'YOUR_APP_ID',
};
