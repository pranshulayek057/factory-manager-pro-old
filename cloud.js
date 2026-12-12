// Firebase adapter (Auth + Firestore). Loaded lazily from the self-hosted SDK in /lib/firebase,
// so the app shell boots and works fully offline even if Firebase never loads.
// Every path is users/{uid}/{collection}/{docId}; the security rules lock each user to their own uid.

let sdk = null;

export async function loadFirebase(config) {
  if (sdk) return sdk;
  if (!config || !config.apiKey || !config.projectId) return null;
  const [appMod, authMod, fsMod] = await Promise.all([
    import('./firebase-app.js'),
    import('./firebase-auth.js'),
    import('./firebase-firestore.js'),
  ]);
  const app = appMod.initializeApp(config);
  const auth = authMod.getAuth(app);
  // We keep our own IndexedDB copy and outbox, so Firestore runs with its default memory cache.
  const db = fsMod.getFirestore(app);
  // For local testing only: { emulators: { auth: 'http://127.0.0.1:9099', firestore: { host: '127.0.0.1', port: 8080 } } }
  if (config.emulators?.auth) authMod.connectAuthEmulator(auth, config.emulators.auth, { disableWarnings: true });
  if (config.emulators?.firestore) fsMod.connectFirestoreEmulator(db, config.emulators.firestore.host, config.emulators.firestore.port);
  sdk = { app, auth, db, authMod, fsMod };
  return sdk;
}

export function firebaseReady() {
  return !!sdk;
}

export const Auth = {
  onChange(cb) {
    if (!sdk) { cb(null); return () => {}; }
    return sdk.authMod.onAuthStateChanged(sdk.auth, cb);
  },
  signIn(email, password) {
    return sdk.authMod.signInWithEmailAndPassword(sdk.auth, email, password);
  },
  signUp(email, password) {
    return sdk.authMod.createUserWithEmailAndPassword(sdk.auth, email, password);
  },
  reset(email) {
    return sdk.authMod.sendPasswordResetEmail(sdk.auth, email);
  },
  signOut() {
    return sdk.authMod.signOut(sdk.auth);
  },
  current() {
    return sdk?.auth?.currentUser || null;
  },
};

/** Firestore does not accept `undefined`; a JSON round trip drops it and copies the object. */
function clean(o) {
  return JSON.parse(JSON.stringify(o));
}

export class FirestoreRemote {
  constructor(uid) {
    if (!sdk) throw new Error('firebase_not_loaded');
    this.uid = uid;
  }

  _col(col) {
    const { fsMod, db } = sdk;
    return fsMod.collection(db, 'users', this.uid, col);
  }

  _doc(col, id) {
    const { fsMod, db } = sdk;
    return fsMod.doc(db, 'users', this.uid, col, id);
  }

  /** Atomic compare-and-set inside a Firestore transaction. */
  async push(col, id, payload, { baseRev, opId }) {
    const { fsMod, db } = sdk;
    const ref = this._doc(col, id);
    return fsMod.runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      if (snap.exists()) {
        const cur = snap.data();
        if (cur.lastOpId === opId) return { result: 'already' };
        if ((cur.rev || 0) > (baseRev || 0)) return { result: 'conflict', remote: cur };
      }
      tx.set(ref, clean(payload));
      return { result: 'written' };
    });
  }

  async fetchSince(col, sinceMs = 0) {
    const { fsMod } = sdk;
    const q = fsMod.query(this._col(col), fsMod.where('updatedAtMs', '>', sinceMs || 0));
    const snap = await fsMod.getDocs(q);
    return snap.docs.map((d) => d.data());
  }

  subscribe(col, sinceMs, onRecords) {
    const { fsMod } = sdk;
    const q = fsMod.query(this._col(col), fsMod.where('updatedAtMs', '>', sinceMs || 0));
    return fsMod.onSnapshot(
      q,
      (snap) => {
        const docs = snap.docChanges().filter((c) => c.type !== 'removed').map((c) => c.doc.data());
        if (docs.length) onRecords(docs);
      },
      () => { /* listener errors surface through the next manual sync */ },
    );
  }
}
