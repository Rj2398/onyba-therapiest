importScripts("https://www.gstatic.com/firebasejs/10.12.0/firebase-app-compat.js");
importScripts("https://www.gstatic.com/firebasejs/10.12.0/firebase-messaging-compat.js");

firebase.initializeApp({
    apiKey: "AIzaSyDImTRWd5Q4l8zgx2JJDH1WINT0_AQ41RQ",
    authDomain: "onyba-app.firebaseapp.com",
    projectId: "onyba-app",
    storageBucket: "onyba-app.firebasestorage.app",
    messagingSenderId: "269246565948",
    appId: "1:269246565948:web:4afb81b8de6efb66537d39",
    measurementId: "G-81VXF3Z626"
});

const messaging = firebase.messaging();

self.addEventListener("install", () => {
    self.skipWaiting();
});

self.addEventListener("activate", (event) => {
    event.waitUntil(self.clients.claim());
});

messaging.onBackgroundMessage((payload) => {
    console.log("Background Message received:", payload);

    // FCM automatically displays notifications when payload.notification is present.
    // Only manually showNotification for data-only messages to avoid duplicates.
    if (payload.notification) return;

    const notificationTitle = payload.data?.title || "Onyba Notification";
    const notificationOptions = {
        body: payload.data?.body || "",
        icon: payload.data?.icon || "/images/onybalogo.png",
        data: payload.data || {},
    };

    return self.registration.showNotification(notificationTitle, notificationOptions);
});

self.addEventListener("notificationclick", (event) => {
    event.notification.close();
    const targetUrl = event.notification?.data?.url || "/";

    event.waitUntil(
        clients
            .matchAll({ type: "window", includeUncontrolled: true })
            .then((clientList) => {
                for (const client of clientList) {
                    if ("focus" in client) {
                        return client.focus();
                    }
                }
                if (clients.openWindow) {
                    return clients.openWindow(targetUrl);
                }
            })
    );
});