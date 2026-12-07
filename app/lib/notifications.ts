import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { router } from "expo-router";
import { supabase } from "./supabase/client";
import { savePushToken } from "./supabase/profile";

// ── Configuration ─────────────────────────────────────────────────────────────

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

// ── Channels (Android) ────────────────────────────────────────────────────────

export async function setupNotificationChannels() {
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync("reminders", {
      name: "Bill Reminders",
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 250, 250],
      lightColor: "#D1A920", // accent color (gold)
    });
  }
}

// ── Permissions ───────────────────────────────────────────────────────────────

export async function requestNotificationPermissions(): Promise<boolean> {
  const { status: existingStatus } = await Notifications.getPermissionsAsync();
  let finalStatus = existingStatus;
  
  if (existingStatus !== "granted") {
    const { status } = await Notifications.requestPermissionsAsync();
    finalStatus = status;
  }
  
  return finalStatus === "granted";
}

// ── Push Token Registration ───────────────────────────────────────────────────

export async function registerForPushNotifications(userId: string): Promise<string | null> {
  const hasPermission = await requestNotificationPermissions();
  if (!hasPermission) return null;

  try {
    // Android: register the raw FCM token — push-sender delivers via FCM V1
    // directly (no Expo account/project needed). Other platforms: keep the
    // Expo push token flow.
    const tokenData =
      Platform.OS === "android"
        ? await Notifications.getDevicePushTokenAsync()
        : await Notifications.getExpoPushTokenAsync({
            ...(process.env.EXPO_PUBLIC_EAS_PROJECT_ID
              ? { projectId: process.env.EXPO_PUBLIC_EAS_PROJECT_ID }
              : {}),
          });
    const pushToken = tokenData.data;

    const { data: { session } } = await supabase.auth.getSession();
    if (session?.user.id !== userId) return null;
    await savePushToken(userId, pushToken, Platform.OS);

    return pushToken;
  } catch (error: any) {
    if (error?.message?.includes("projectId")) {
      console.warn("Push notifications skipped: no EXPO_PUBLIC_EAS_PROJECT_ID set. Email reminders still work.");
      return null;
    }
    console.error("Failed to register for push notifications:", error);
    return null;
  }
}

export async function cancelAllReminders() {
  try {
    await Notifications.cancelAllScheduledNotificationsAsync();
  } catch (error) {
    console.error("Error canceling notifications:", error);
  }
}

async function cancelLegacyReminders() {
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(scheduled
    .filter(({ content }) => content.data?.occurrenceId && content.data?.ruleId)
    .map(({ identifier }) => Notifications.cancelScheduledNotificationAsync(identifier)));
}

// ── Listeners ─────────────────────────────────────────────────────────────────

export function setupNotificationListeners() {
  void setupNotificationChannels().catch((error) => console.error("Error setting up reminders:", error));
  // The server now delivers daily pushes. Clear alerts saved by older builds.
  void cancelLegacyReminders().catch((error) => console.error("Error clearing old reminders:", error));

  // Handle tap on notification — defer to avoid navigation context errors
  const responseSubscription = Notifications.addNotificationResponseReceivedListener(response => {
    const data = response.notification.request.content.data;
    if (data?.billId) {
      setTimeout(() => {
        router.push(`/bill/${data.billId}`);
      }, 500);
    } else if (data?.reminderType === "daily") {
      setTimeout(() => router.push("/(tabs)/dashboard"), 500);
    }
  });

  return () => {
    responseSubscription.remove();
  };
}
