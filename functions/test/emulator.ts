import { deleteApp, initializeApp, type App } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

// emulators:exec sets this; the default matches firebase.json.
const HOST = process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080';

/**
 * Admin Firestore pinned to the local emulator. Each test file passes its own
 * project id so files can run in parallel (and alongside the rules tests)
 * without clearing each other's data.
 */
export function emulatorDb(projectId: string) {
  // Set before the client is created: the Admin SDK reads it at construction,
  // and without it these tests would try to reach a real project.
  process.env.FIRESTORE_EMULATOR_HOST = HOST;
  const app: App = initializeApp({ projectId }, projectId);
  const db: Firestore = getFirestore(app);
  return {
    db,
    clear: async () => {
      const res = await fetch(
        `http://${HOST}/emulator/v1/projects/${projectId}/databases/(default)/documents`,
        { method: 'DELETE' },
      );
      if (!res.ok) throw new Error(`emulator clear failed: ${res.status}`);
    },
    close: () => deleteApp(app),
  };
}
