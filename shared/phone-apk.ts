import {
  OMNIDESK_ANDROID_VERSION,
  OMNIDESK_APP_DEFAULT_VERSION,
} from './version.ts';

/** Official Android companion APK attached to the current GitHub release. */
export const PHONE_APK_RELEASE_FILENAME = `OmniDeskPhone-${OMNIDESK_ANDROID_VERSION}-release.apk`;

export const PHONE_APK_RELEASE_URL = `https://github.com/Salamony4all/omnidesk/releases/download/v${OMNIDESK_APP_DEFAULT_VERSION}/${PHONE_APK_RELEASE_FILENAME}`;
