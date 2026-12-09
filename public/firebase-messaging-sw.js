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

function resolveSwNotificationUrl(data = {}) {
    if (data.url || data.action_url) return data.url || data.action_url;
    const type = String(data.type || data.code || "").toLowerCase().trim();

    const isPatientType =
        type === "patient_assigned" ||
        type === "patient_reassigned" ||
        type === "patient_converted" ||
        type === "outstanding_balance";

    const isSessionType =
        type === "patient_waiting" ||
        type === "session_starting_soon" ||
        type === "paid_session_booked" ||
        type === "session_booked" ||
        type === "appointment_scheduled" ||
        type === "appointment_added" ||
        type === "appointment_rescheduled" ||
        type === "reservation_confirmed" ||
        type === "reservation_payment_failed" ||
        type === "session_reminder" ||
        type === "pre_session_incomplete" ||
        type === "pre_session_updated" ||
        type === "document_uploaded" ||
        type === "agenda_comment" ||
        type === "ai_summary_ready" ||
        type === "ai_summary_failed" ||
        type === "notes_due" ||
        type === "notes_overdue" ||
        type === "overdue" ||
        type === "parental_consent_required" ||
        type === "consent_received" ||
        type === "consent_pending" ||
        type === "patient_feedback" ||
        type === "task_completed" ||
        type === "payment_partial" ||
        type === "addon_payment_received" ||
        type === "payment_failed";

    const sessionId = data.therapy_session_id || (isSessionType ? data.target_id : null);
    const patientId = data.patient_id || (isPatientType ? data.target_id : null);

    if ((type === "patient_waiting" || type === "session_starting_soon") && sessionId) {
        return `/final-back-to-agenda?therapy_session_id=${sessionId}`;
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
    if (isPatientType) return patientId ? `/patient-profile?id=${patientId}` : "/patient";
    if (sessionId) return `/final-back-to-agenda?session_id=${sessionId}`;
    if (patientId) return `/patient-profile?id=${patientId}`;
    if (
        type === "slot_reserved" ||
        type === "reservation_cancelled" ||
        type === "appointment_cancelled" ||
        type === "daily_agenda" ||
        type === "services_updated"
    ) {
        return "/agenda";
    }
    return "/";
}

// Register notificationclick BEFORE firebase.messaging() so Firebase's internal handler cannot override it
self.addEventListener("notificationclick", (event) => {
    event.stopImmediatePropagation();
    event.notification.close();

    const rawData =
        event.notification?.data?.FCM_MSG?.data ||
        event.notification?.data ||
        {};
    const targetPath = resolveSwNotificationUrl(rawData);
    const fullTargetUrl = new URL(targetPath, self.location.origin).href;

    console.log("🖱️ [FCM Background] Notification clicked:", {
        rawData,
        targetPath,
        fullTargetUrl,
        notificationData: event.notification?.data,
    });

    event.waitUntil(
        clients
            .matchAll({ type: "window", includeUncontrolled: true })
            .then(async (clientList) => {
                for (const client of clientList) {
                    if (client.url && client.url.startsWith(self.location.origin)) {
                        try {
                            // Focus FIRST while notificationclick user activation is still active
                            if ("focus" in client) {
                                await client.focus();
                            }
                            if ("navigate" in client && targetPath !== "/") {
                                await client.navigate(fullTargetUrl);
                            }
                            return client;
                        } catch (err) {
                            console.warn("SW focus/navigate failed, opening new window:", err);
                            if (clients.openWindow) {
                                return clients.openWindow(fullTargetUrl);
                            }
                        }
                    }
                }
                if (clients.openWindow) {
                    return clients.openWindow(fullTargetUrl);
                }
            })
    );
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
        tag: payload.data?.chatId || payload.data?.type || "general-notification",
        data: payload.data || {},
    };

    return self.registration.showNotification(notificationTitle, notificationOptions);
});