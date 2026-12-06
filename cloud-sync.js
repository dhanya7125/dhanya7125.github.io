(() => {
  const config = window.SM_FIREBASE_CONFIG || {};
  const requiredConfig = ["apiKey", "authDomain", "projectId", "appId"];
  const configured = requiredConfig.every((key) => typeof config[key] === "string" && config[key].trim());
  const chunkSize = 400_000;
  const maxBackupBytes = 75 * 1024 * 1024;
  const callbacks = new Set();
  let auth;
  let firestore;
  let currentUser = null;
  let initialized = false;
  let sdkPromise = Promise.resolve();
  let initializationError = null;

  function loadScript(source) {
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = source;
      script.onload = resolve;
      script.onerror = () => {
        script.remove();
        reject(new Error("Firebase could not load. Check the internet connection and try again."));
      };
      document.head.appendChild(script);
    });
  }

  function startSdkLoad() {
    sdkPromise = Promise.resolve()
      .then(() => window.firebase?.initializeApp
        ? undefined
        : loadScript("https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js"))
      .then(() => window.firebase?.auth
        ? undefined
        : loadScript("https://www.gstatic.com/firebasejs/10.14.1/firebase-auth-compat.js"))
      .then(() => window.firebase?.firestore
        ? undefined
        : loadScript("https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore-compat.js"))
      .then(() => {
        initializationError = null;
        initialize();
      })
      .catch((error) => {
        initializationError = error;
        console.error("Firebase cloud sync could not start.", error);
        callbacks.forEach((callback) => callback(null));
      });
    return sdkPromise;
  }

  function initialize() {
    if (initialized) return;
    if (!configured) {
      initialized = true;
      return;
    }
    if (!window.firebase?.initializeApp) return;
    initialized = true;
    const app = window.firebase.apps.length ? window.firebase.app() : window.firebase.initializeApp(config);
    auth = app.auth();
    firestore = app.firestore();
    auth.setPersistence(window.firebase.auth.Auth.Persistence.LOCAL).catch((error) => {
      console.error("Could not keep the cloud account signed in on this device.", error);
    });
    auth.onAuthStateChanged((user) => {
      currentUser = user;
      callbacks.forEach((callback) => callback(user));
    });
  }

  function requireReady() {
    initialize();
    if (!configured) throw new Error("Cloud sync is not configured yet. Add your Firebase project details first.");
    if (initializationError) throw initializationError;
    if (!auth || !firestore) throw new Error("Firebase could not start. Check the internet connection and Firebase setup.");
  }

  async function ensureReady() {
    if (initializationError && configured) {
      initializationError = null;
      startSdkLoad();
    }
    await sdkPromise;
    requireReady();
  }

  function requireVerifiedUser() {
    requireReady();
    if (!currentUser) throw new Error("Sign in with Google to use cloud sync.");
    if (!currentUser.providerData?.some((provider) => provider.providerId === "google.com")) {
      throw new Error("Sign in with Google to use cloud sync.");
    }
    if (!currentUser.emailVerified) throw new Error("Google did not verify this account email. Choose a verified Google account.");
    return currentUser;
  }

  function inventoryDocument(uid) {
    return firestore.collection("users").doc(uid).collection("inventory").doc("current");
  }

  function bytesToBase64(bytes) {
    let binary = "";
    const windowSize = 0x8000;
    for (let offset = 0; offset < bytes.length; offset += windowSize) {
      binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + windowSize, bytes.length)));
    }
    return btoa(binary);
  }

  function base64ToBytes(value) {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  }

  async function readInventory() {
    await ensureReady();
    const user = requireVerifiedUser();
    const reference = inventoryDocument(user.uid);
    const snapshot = await reference.get({ source: "server" });
    if (!snapshot.exists) return null;
    const metadata = snapshot.data();
    if (!Number.isInteger(metadata.chunkCount) || metadata.chunkCount < 1 || metadata.chunkCount > 300) {
      throw new Error("The shared inventory backup has an invalid size.");
    }
    const chunks = [];
    for (let start = 0; start < metadata.chunkCount; start += 20) {
      const batch = await Promise.all(Array.from(
        { length: Math.min(20, metadata.chunkCount - start) },
        (_, offset) => reference.collection("chunks").doc(`${metadata.syncId}-${start + offset}`).get({ source: "server" }),
      ));
      chunks.push(...batch);
    }
    if (chunks.some((chunk) => !chunk.exists)) throw new Error("The shared inventory backup is incomplete. No local data was changed.");
    const encoded = chunks.map((chunk, index) => {
      const record = chunk.data();
      if (record.syncId !== metadata.syncId || record.index !== index || typeof record.content !== "string") {
        throw new Error("The shared inventory backup failed validation. No local data was changed.");
      }
      return record.content;
    }).join("");
    const bytes = base64ToBytes(encoded);
    if (bytes.length > maxBackupBytes) throw new Error("The shared inventory backup is larger than 75 MB.");
    const parsed = JSON.parse(new TextDecoder().decode(bytes));
    if (!parsed || !Array.isArray(parsed.products) || !Array.isArray(parsed.contacts)
        || !Array.isArray(parsed.transactions) || !Array.isArray(parsed.movements)) {
      throw new Error("The shared inventory backup has an invalid record structure.");
    }
    return { data: parsed, revision: metadata.revision, syncId: metadata.syncId, updatedAt: metadata.updatedAt || null };
  }

  async function saveInventory(data, expectedRevision) {
    await ensureReady();
    const user = requireVerifiedUser();
    if (!Number.isInteger(expectedRevision) || expectedRevision < 0) throw new Error("Cloud revision is invalid.");
    const bytes = new TextEncoder().encode(JSON.stringify(data));
    if (!bytes.length || bytes.length > maxBackupBytes) throw new Error("Cloud sync supports inventory backups up to 75 MB.");
    const encoded = bytesToBase64(bytes);
    const chunks = encoded.match(new RegExp(`.{1,${chunkSize}}`, "g")) || [];
    if (chunks.length > 300) throw new Error("This inventory has too many images or records to sync.");

    const reference = inventoryDocument(user.uid);
    const syncId = window.crypto?.randomUUID
      ? window.crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    for (let start = 0; start < chunks.length; start += 20) {
      const batch = firestore.batch();
      chunks.slice(start, start + 20).forEach((content, offset) => {
        const index = start + offset;
        batch.set(reference.collection("chunks").doc(`${syncId}-${index}`), { syncId, index, content });
      });
      await batch.commit();
    }

    let previousSyncId = "";
    const nextRevision = expectedRevision + 1;
    try {
      await firestore.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(reference);
        const actualRevision = snapshot.exists ? snapshot.data().revision : 0;
        if (actualRevision !== expectedRevision) {
          const error = new Error("Inventory changed on another device. Choose which copy to keep.");
          error.code = "cloud-conflict";
          error.revision = actualRevision;
          throw error;
        }
        previousSyncId = snapshot.exists ? snapshot.data().syncId || "" : "";
        transaction.set(reference, {
          revision: nextRevision,
          syncId,
          chunkCount: chunks.length,
          updatedAt: window.firebase.firestore.FieldValue.serverTimestamp(),
          updatedBy: user.uid,
        });
      });
    } catch (error) {
      await removeChunks(reference, syncId).catch((cleanupError) => {
        console.warn("Could not remove unused cloud backup chunks.", cleanupError);
      });
      throw error;
    }

    if (previousSyncId) await removeChunks(reference, previousSyncId).catch((error) => {
      console.warn("Old cloud backup chunks could not be cleaned up.", error);
    });
    return { revision: nextRevision, syncId };
  }

  async function removeChunks(reference, syncId) {
    const query = await reference.collection("chunks").where("syncId", "==", syncId).get();
    const documents = query.docs;
    for (let start = 0; start < documents.length; start += 400) {
      const batch = firestore.batch();
      documents.slice(start, start + 400).forEach((document) => batch.delete(document.ref));
      await batch.commit();
    }
  }

  function observeInventory(onChange, onError) {
    const user = requireVerifiedUser();
    return inventoryDocument(user.uid).onSnapshot((snapshot) => {
      if (!snapshot.exists) {
        onChange(null);
        return;
      }
      readInventory().then(onChange).catch(onError);
    }, onError);
  }

  function signInWithGoogle() {
    if (initializationError) return ensureReady().then(() => beginGoogleSignIn());
    if (!window.AndroidGoogleAuth) {
      requireReady();
      return beginGoogleSignIn();
    }
    return ensureReady().then(() => beginGoogleSignIn());
  }

  function beginGoogleSignIn() {
    const provider = new window.firebase.auth.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    if (window.AndroidGoogleAuth) {
      if (typeof config.googleWebClientId !== "string" || !config.googleWebClientId.trim()) {
        return Promise.reject(new Error("Add the Firebase Web OAuth client ID to firebase-config.js before building the Android app."));
      }
      return new Promise((resolve, reject) => {
        window.onAndroidGoogleSignInResult = (idToken, errorMessage) => {
          window.onAndroidGoogleSignInResult = null;
          if (errorMessage) {
            reject(new Error(errorMessage));
            return;
          }
          if (!idToken) {
            reject(new Error("Google sign-in did not return an ID token."));
            return;
          }
          const credential = window.firebase.auth.GoogleAuthProvider.credential(idToken);
          auth.signInWithCredential(credential).then(resolve, reject);
        };
        try {
          window.AndroidGoogleAuth.signIn(config.googleWebClientId);
        } catch (error) {
          window.onAndroidGoogleSignInResult = null;
          reject(error);
        }
      });
    }
    return auth.signInWithPopup(provider).then((result) => result.user);
  }

  initialize();
  if (configured && !window.firebase?.initializeApp) {
    startSdkLoad();
  }
  window.SMCloudSync = {
    configured,
    isReady: () => Boolean(auth && firestore && !initializationError),
    error: () => initializationError?.message || "",
    currentUser: () => currentUser,
    signInWithGoogle,
    onAuthStateChanged(callback) {
      callbacks.add(callback);
      callback(currentUser);
      return () => callbacks.delete(callback);
    },
    async signOut() {
      await ensureReady();
      await auth.signOut();
    },
    readInventory,
    saveInventory,
    observeInventory,
  };
})();
