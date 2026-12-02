"use client";

import { useEffect } from "react";
import toast from "react-hot-toast";
import { useAuth } from "@/src/app/UserProvider";
import {
  requestFcmToken,
  subscribeToForegroundMessages,
} from "@/src/utils/firebaseConfig";

export default function FcmNotificationListener() {
  const { isAuthenticated } = useAuth();

  useEffect(() => {
    if (!isAuthenticated) return;

    let unsubscribe: (() => void) | null = null;
    let isMounted = true;

    const setupPushNotifications = async () => {
      await requestFcmToken();
      if (!isMounted) return;

      unsubscribe = await subscribeToForegroundMessages(async (payload) => {
        const title =
          payload.notification?.title ||
          payload.data?.title ||
          "New Notification";
        const body =
          payload.notification?.body || payload.data?.body || "";
        const icon =
          payload.notification?.icon ||
          payload.data?.icon ||
          "/images/onybalogo.png";

        toast(body ? `${title}: ${body}` : title, {
          duration: 5000,
        });

        if (
          typeof window !== "undefined" &&
          "Notification" in window &&
          Notification.permission === "granted"
        ) {
          try {
            if ("serviceWorker" in navigator) {
              const reg = await navigator.serviceWorker.ready;
              await reg.showNotification(title, {
                body,
                icon,
                data: payload.data || {},
              });
            } else {
              const notification = new Notification(title, { body, icon });
              notification.onclick = () => {
                window.focus();
                notification.close();
              };
            }
          } catch {
            const notification = new Notification(title, { body, icon });
            notification.onclick = () => {
              window.focus();
              notification.close();
            };
          }
        }

        window.dispatchEvent(new Event("unreadNotificationCountUpdated"));
      });
    };

    setupPushNotifications();

    return () => {
      isMounted = false;
      if (unsubscribe) {
        unsubscribe();
      }
    };
  }, [isAuthenticated]);

  return null;
}
