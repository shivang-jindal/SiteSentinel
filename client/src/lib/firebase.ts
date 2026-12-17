/**
 * Google sign-in through Firebase.
 *
 * The Firebase web configuration is public by design: it identifies the
 * project, not a person. It is read from VITE_* variables at build time. When
 * it is missing the button renders disabled instead of failing after a click.
 */

import type { Auth } from 'firebase/auth';

const config = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

export const googleSignInConfigured =
  typeof config.apiKey === 'string' &&
  config.apiKey.length > 0 &&
  typeof config.authDomain === 'string' &&
  config.authDomain.length > 0 &&
  typeof config.projectId === 'string' &&
  config.projectId.length > 0 &&
  typeof config.appId === 'string' &&
  config.appId.length > 0;

/** The person closed the popup. That is not an error worth showing. */
export class GoogleSignInCancelled extends Error {
  constructor() {
    super('Google sign-in was cancelled.');
    this.name = 'GoogleSignInCancelled';
  }
}

/**
 * A sign-in failure whose message is written for the person in front of the
 * screen: what happened and what they can do about it.
 */
export class GoogleSignInError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GoogleSignInError';
  }
}

/** Turns Firebase's error code into an actionable message. */
function messageForCode(code: string | undefined): string {
  switch (code) {
    case 'auth/popup-blocked':
      return 'Your browser blocked the Google sign-in popup. Allow popups for this site and try again.';
    case 'auth/unauthorized-domain':
      return 'This domain is not authorized for Google sign-in. Add it under Authentication → Settings → Authorized domains in the Firebase console.';
    case 'auth/operation-not-allowed':
      return 'Google sign-in is not enabled for this Firebase project. Enable the Google provider in the Firebase console.';
    case 'auth/invalid-api-key':
    case 'auth/api-key-not-valid':
      return 'Google sign-in is misconfigured for this deployment. Check the Firebase web configuration.';
    case 'auth/network-request-failed':
      return 'Network error during Google sign-in. Check your connection and try again.';
    case 'auth/too-many-requests':
      return 'Too many sign-in attempts. Wait a moment and try again.';
    default:
      return 'Google sign-in failed. Please try again.';
  }
}

let authPromise: Promise<Auth> | null = null;

async function firebaseAuth(): Promise<Auth> {
  authPromise ??= (async () => {
    const { initializeApp, getApps } = await import('firebase/app');
    const { getAuth } = await import('firebase/auth');
    const app =
      getApps()[0] ??
      initializeApp({
        apiKey: config.apiKey as string,
        authDomain: config.authDomain as string,
        projectId: config.projectId as string,
        appId: config.appId as string,
      });
    return getAuth(app);
  })();
  return authPromise;
}

/** Opens the Google popup and resolves with a Firebase ID token. */
export async function requestGoogleIdToken(): Promise<string> {
  if (!googleSignInConfigured) {
    throw new Error('Google sign-in is not configured for this deployment.');
  }

  const { GoogleAuthProvider, signInWithPopup } = await import('firebase/auth');
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });

  try {
    const credential = await signInWithPopup(await firebaseAuth(), provider);
    return await credential.user.getIdToken();
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      throw new GoogleSignInCancelled();
    }
    throw new GoogleSignInError(messageForCode(code));
  }
}
