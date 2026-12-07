import { initializeApp, getApps, getApp } from "firebase/app";
import { getAnalytics } from "firebase/analytics";
import { getFirestore } from "firebase/firestore";
import {
    getMessaging,
    getToken,
    isSupported,
    onMessage,
    type Messaging,
    type MessagePayload,
} from "firebase/messaging";

const firebaseConfig = {
    apiKey: "AIzaSyDImTRWd5Q4l8zgx2JJDH1WINT0_AQ41RQ",
    authDomain: "onyba-app.firebaseapp.com",
    projectId: "onyba-app",
    storageBucket: "onyba-app.firebasestorage.app",
    messagingSenderId: "269246565948",
    appId: "1:269246565948:web:4afb81b8de6efb66537d39",
    measurementId: "G-81VXF3Z626"
};

// Safe initialization for Next.js SSR & Hot Reload
const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);

export const analytics = typeof window !== "undefined" ? getAnalytics(app) : null;
export const db = getFirestore(app);

let messagingInstance: Messaging | null = null;

export const getFirebaseMessaging = async (): Promise<Messaging | null> => {
    if (typeof window === "undefined") return null;
    if (messagingInstance) return messagingInstance;
    try {
        const supported = await isSupported();
        if (!supported) return null;
        messagingInstance = getMessaging(app);
        return messagingInstance;
    } catch (error) {
        console.error("Firebase Messaging not supported:", error);
        return null;
    }
};

export const requestFcmToken = async (): Promise<string | null> => {
    if (
        typeof window === "undefined" ||
        !("Notification" in window) ||
        !("serviceWorker" in navigator)
    ) {
        return null;
    }

    try {
        let permission = Notification.permission;
        if (permission === "default") {
            permission = await Notification.requestPermission();
        }
        if (permission !== "granted") {
            return null;
        }

        const registration = await navigator.serviceWorker.register(
            "/firebase-messaging-sw.js",
            { updateViaCache: "none" }
        );
        await registration.update().catch(() => { });
        await navigator.serviceWorker.ready;

        const messaging = await getFirebaseMessaging();
        if (!messaging) return null;

        const vapidKey = process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY;
        if (!vapidKey) {
            console.warn(
                "NEXT_PUBLIC_FIREBASE_VAPID_KEY is not set; FCM web push token may fail."
            );
        }

        const token = await getToken(messaging, {
            ...(vapidKey ? { vapidKey } : {}),
            serviceWorkerRegistration: registration,
        });

        if (token) {
            try {
                window.localStorage.setItem("fcm_token", token);
            } catch {
                // ignore storage errors
            }
            return token;
        }

        return null;
    } catch (error) {
        console.error("Failed to get FCM token:", error);
        return null;
    }
};

export const subscribeToForegroundMessages = async (
    callback: (payload: MessagePayload) => void
): Promise<(() => void) | null> => {
    const messaging = await getFirebaseMessaging();
    if (!messaging) return null;
    return onMessage(messaging, callback);
};

export default app;