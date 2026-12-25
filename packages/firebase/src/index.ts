// Shared Firebase client init and Firestore type definitions.
export { MAX_ITEMS_PER_USER } from './limits';
export { getFirebaseApp, getFirebaseAuth, getDb, getLiteDb, getFirebaseMessaging } from './client';
export { getFirebaseConfig, useEmulators } from './config';
export {
  signInWithGoogleIdToken,
  signInAnonymouslyDev,
  signOutUser,
  observeAuthState,
  type AuthUser,
} from './auth';
export type {
  Item,
  ItemHistory,
  Alert,
  AlertType,
  ItemData,
  User,
  FcmToken,
  Site,
  ListingType,
  ItemStatus,
  BidStatus,
  NotificationPrefs,
  NotificationState,
  FsTimestamp,
  WithId,
} from './types';
