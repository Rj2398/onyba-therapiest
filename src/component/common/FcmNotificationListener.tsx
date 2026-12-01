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

      unsubscribe = await subscribeToForegroundMessages((payload) => {
        const title =
          payload.notification?.title ||
          payload.data?.title ||
          "New Notification";
        const body =
          payload.notification?.body || payload.data?.body || "";

        toast(body ? `${title}: ${body}` : title, {
          duration: 5000,
        });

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
