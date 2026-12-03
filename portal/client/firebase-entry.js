// Bundled locally (scripts/build-client.mjs -> public/vendor/firebase-auth.js) so the page needs no third-party script host.
export { initializeApp } from "firebase/app";
export {
  initializeAuth, inMemoryPersistence, connectAuthEmulator, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  sendEmailVerification, sendPasswordResetEmail, signOut, getMultiFactorResolver, multiFactor, TotpMultiFactorGenerator,
} from "firebase/auth";
