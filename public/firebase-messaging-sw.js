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
    console.log("📩 [FCM Background] Payload received:", payload);
    // Agar payload.notification bheja gaya hai toh FCM khud show karega
    if (payload.notification) return;

    const notificationTitle = payload.data?.title || "Onyba Notification";
    const notificationOptions = {
        body: payload.data?.body || "",
        icon: payload.data?.icon || "/images/onybalogo.png",
        tag: payload.data?.chatId || "general-notification", // Same chat ke messages stack honge
        data: payload.data || {},
    };

    return self.registration.showNotification(notificationTitle, notificationOptions);
});

function resolveSwNotificationUrl(data = {}) {
    if (data.url || data.action_url) return data.url || data.action_url;
    const type = String(data.type || data.code || "").toLowerCase().trim();
    const sessionId = data.therapy_session_id;
    const patientId = data.patient_id;

    if ((type === "patient_waiting" || type === "session_starting_soon") && sessionId) {
        return `/video-confrenece?therapy_session_id=${sessionId}`;
    }
    if (type === "profile_approved") return "/dashboard";
    if (type === "profile_submitted" || type === "profile_rejected") return "/profile";
    if (type.startsWith("certification") || type === "availability_updated") return "/personal-profile";
    if (
        type === "billing" ||
        type === "paid_invoice" ||
        type === "invoice_paid" ||
        type === "invoice_overdue" ||
        type === "payment_received" ||
        type === "refund_issued" ||
        type === "monthly_invoice_reminder" ||
        type === "invoice_submitted" ||
        type === "payout_released" ||
        type === "payout_failed" ||
        type === "bonus_awarded"
    ) {
        return "/earning";
    }
    if (type === "client_patient_assigned") return "/clinic-patients";
    if (sessionId) return `/final-back-to-agenda?session_id=${sessionId}`;
    if (patientId) return `/patient-profile?id=${patientId}`;
    if (type === "slot_reserved" || type === "reservation_cancelled" || type === "appointment_cancelled" || type === "daily_agenda") {
        return "/agenda";
    }
    return "/";
}

self.addEventListener("notificationclick", (event) => {
    event.notification.close();
    const rawData =
        event.notification?.data?.FCM_MSG?.data ||
        event.notification?.data ||
        {};
    const targetUrl = resolveSwNotificationUrl(rawData);
    console.log("🖱️ [FCM Background] Notification clicked:", {
        rawData,
        targetUrl,
        notificationData: event.notification?.data,
    });

    event.waitUntil(
        clients
            .matchAll({ type: "window", includeUncontrolled: true })
            .then(async (clientList) => {
                for (const client of clientList) {
                    if ("focus" in client) {
                        await client.focus();
                        // FIX: Agar app pehle se khula hai toh specific chat URL par le jao
                        if ("navigate" in client && targetUrl !== "/") {
                            return client.navigate(targetUrl);
                        }
                        return client;
                    }
                }
                if (clients.openWindow) {
                    return clients.openWindow(targetUrl);
                }
            })
    );
});