/**
 * AevenSpace — Firebase configuration
 * ---------------------------------------------------------------
 * 1. Create a project at https://console.firebase.google.com
 * 2. Project settings → General → "Your apps" → Web app → copy the config
 * 3. Paste the values below (replace every YOUR_… placeholder)
 * 4. Authentication → Sign-in method → enable:
 *      Email/Password, Google, Apple, GitHub
 *    (add each provider's client id / secret where required)
 *
 * Until real keys are filled in, the pages stay fully interactive and
 * show a friendly "not connected yet" message instead of crashing.
 * ---------------------------------------------------------------
 */
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js";

const firebaseConfig = {
  apiKey: "AIzaSyAJ-pwHTkLbri1sIV9SU_fMnMqINiHccjI",
  authDomain: "aevenspace-76c30.firebaseapp.com",
  projectId: "aevenspace-76c30",
  storageBucket: "aevenspace-76c30.firebasestorage.app",
  messagingSenderId: "602597445164",
  appId: "1:602597445164:web:fb802c6cf77d75d4534b89",
  measurementId: "G-H2EE2X420Q",
};

/** True once real Firebase keys have been added above. */
export const isConfigured = !String(firebaseConfig.apiKey).startsWith("YOUR_");

export const app = isConfigured ? initializeApp(firebaseConfig) : null;
export const auth = app ? getAuth(app) : null;
