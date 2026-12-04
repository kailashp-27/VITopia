import { Capacitor, registerPlugin } from "@capacitor/core";
import { Haptics, ImpactStyle } from "@capacitor/haptics";
import { StatusBar, Style } from "@capacitor/status-bar";
import { THEMES, getSavedThemeId } from "./theme.js";
import { buildWidgetSnapshot } from "./widget-snapshot.js";

const VtopiaWidget = registerPlugin("VtopiaWidget");

export function isCapacitorNative() {
  try {
    return typeof window !== "undefined" && Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export async function syncNativeStatusBar(theme) {
  if (!isCapacitorNative() || !theme) return;
  try {
    await StatusBar.setOverlaysWebView({ overlay: false });
    await StatusBar.setBackgroundColor({ color: theme.bg || "#000000" });
    await StatusBar.setStyle({
      style: theme.group === "light" ? Style.Light : Style.Dark,
    });
  } catch {}
}

export async function pushWidgetSnapshot(data, demoMode = false, themeId) {
  if (!isCapacitorNative()) return;
  try {
    const snapshot = buildWidgetSnapshot({ data, demoMode, themeId });
    await VtopiaWidget.updateSnapshot({ snapshot: JSON.stringify(snapshot) });
  } catch {}
}

export async function clearWidgetSnapshot(themeId) {
  if (!isCapacitorNative()) return;
  try {
    const snapshot = buildWidgetSnapshot({ data: null, demoMode: false, themeId });
    await VtopiaWidget.updateSnapshot({ snapshot: JSON.stringify(snapshot) });
  } catch {}
}

export async function pinNativeWidget(kind) {
  if (!isCapacitorNative()) return { requested: false, supported: false };
  return VtopiaWidget.pinWidget({ kind });
}

export async function requestSyncNotificationPermission() {
  if (!isCapacitorNative()) return;
  try {
    await VtopiaWidget.requestNotificationPermission();
  } catch {}
}

export async function showSyncNotification({
  title = "Syncing VTOP",
  message = "",
  progress = 0,
  max = 100,
  indeterminate = false,
  ongoing = true,
  done = false,
} = {}) {
  if (!isCapacitorNative() || !message) return;
  try {
    await VtopiaWidget.showSyncNotification({
      title,
      message,
      progress,
      max,
      indeterminate,
      ongoing,
      done,
    });
  } catch {}
}

export async function cancelSyncNotification() {
  if (!isCapacitorNative()) return;
  try {
    await VtopiaWidget.cancelSyncNotification();
  } catch {}
}

export async function saveBackgroundCredentials({
  username,
  password,
  semesterId = "",
  apiBase = "",
} = {}) {
  if (!isCapacitorNative() || !username || !password) return false;
  try {
    const res = await VtopiaWidget.saveBackgroundCredentials({
      username,
      password,
      semesterId,
      apiBase,
    });
    return Boolean(res?.saved);
  } catch {
    return false;
  }
}

export async function clearBackgroundCredentials() {
  if (!isCapacitorNative()) return;
  try {
    await VtopiaWidget.clearBackgroundCredentials();
  } catch {}
}

export async function configureBackgroundSync({
  enabled = false,
  intervalHours = 12,
} = {}) {
  if (!isCapacitorNative()) return null;
  try {
    return await VtopiaWidget.configureBackgroundSync({
      enabled: Boolean(enabled),
      intervalHours: intervalHours === 24 ? 24 : 12,
    });
  } catch {
    return null;
  }
}

export async function getBackgroundSyncStatus() {
  if (!isCapacitorNative()) return null;
  try {
    return await VtopiaWidget.getBackgroundSyncStatus();
  } catch {
    return null;
  }
}

export async function triggerBackgroundSyncNow() {
  if (!isCapacitorNative()) return false;
  try {
    const res = await VtopiaWidget.triggerBackgroundSyncNow();
    return Boolean(res?.queued);
  } catch {
    return false;
  }
}

export async function updateNativeMarksBaseline(semesterId, marks) {
  if (!isCapacitorNative() || !semesterId || !Array.isArray(marks)) return;
  try {
    await VtopiaWidget.updateMarksBaseline({
      semesterId,
      marksJson: JSON.stringify(marks),
    });
  } catch {}
}

export async function consumePendingBackgroundSync() {
  if (!isCapacitorNative()) return null;
  try {
    const res = await VtopiaWidget.consumePendingBackgroundSync();
    if (!res?.payload || typeof res.payload !== "string") return null;
    return JSON.parse(res.payload);
  } catch {
    return null;
  }
}

export async function scheduleNativeTodoReminder({
  id,
  text,
  courseCode = "",
  triggerAtMs,
} = {}) {
  if (!isCapacitorNative() || !id || !text || !Number.isFinite(triggerAtMs)) {
    return false;
  }
  try {
    const res = await VtopiaWidget.scheduleTodoReminder({
      id,
      text,
      courseCode: courseCode || "",
      triggerAtMs: Math.round(triggerAtMs),
    });
    return Boolean(res?.scheduled);
  } catch {
    return false;
  }
}

export async function cancelNativeTodoReminder(id) {
  if (!isCapacitorNative() || !id) return;
  try {
    await VtopiaWidget.cancelTodoReminder({ id });
  } catch {}
}

export async function requestNativeCameraPermission() {
  if (!isCapacitorNative()) return true;
  try {
    const res = await VtopiaWidget.requestCameraPermission();
    return Boolean(res?.granted);
  } catch {
    return false;
  }
}

export async function saveNativeQrImage(dataUrl, fileName) {
  if (!isCapacitorNative()) return null;
  return VtopiaWidget.saveQrImage({ dataUrl, fileName });
}

const HAPTICS_STORAGE_KEY = "vtopia_haptics_enabled";

export function isHapticsEnabled() {
  try {
    const val = localStorage.getItem(HAPTICS_STORAGE_KEY);
    return val === null ? true : val === "true";
  } catch {
    return true;
  }
}

export function setHapticsEnabled(enabled) {
  try {
    localStorage.setItem(HAPTICS_STORAGE_KEY, String(Boolean(enabled)));
  } catch {}
}

export async function triggerLightHaptic() {
  if (!isHapticsEnabled()) return;
  if (!isCapacitorNative()) return;
  try {
    await Haptics.impact({ style: ImpactStyle.Light });
  } catch {}
}

export async function getNativeAppVersion() {
  if (!isCapacitorNative()) return null;
  try {
    const info = await VtopiaWidget.getAppVersion();
    const versionCode = Number(info?.versionCode);
    const versionName =
      typeof info?.versionName === "string" ? info.versionName : "";
    if (!Number.isInteger(versionCode) || versionCode <= 0) return null;
    return { versionCode, versionName };
  } catch {
    return null;
  }
}

export async function openNativeExternalUrl(url) {
  if (typeof url !== "string" || !url.startsWith("https://")) return;
  if (isCapacitorNative()) {
    try {
      await VtopiaWidget.openExternalUrl({ url });
      return;
    } catch {}
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

export function initNativeBridge({ onNavigate, onThemeChange } = {}) {
  if (!isCapacitorNative()) return () => {};

  const savedId = getSavedThemeId();
  const initialTheme =
    THEMES.find((t) => t.id === savedId) ||
    THEMES.find((t) => t.id === "amoled-black") ||
    THEMES[0];
  void syncNativeStatusBar(initialTheme);

  const handleThemeEvent = (event) => {
    const theme = event?.detail;
    if (!theme) return;
    void syncNativeStatusBar(theme);
    onThemeChange?.(theme);
  };
  window.addEventListener("vtopia-theme-change", handleThemeEvent);

  let listenerHandle = null;
  let active = true;

  VtopiaWidget.addListener("widgetNavigate", (payload) => {
    if (active && payload?.target) {
      onNavigate?.(payload.target);
    }
  })
    .then((handle) => {
      if (active) listenerHandle = handle;
      else handle?.remove?.();
    })
    .catch(() => {});

  VtopiaWidget.getLaunchTarget()
    .then((res) => {
      if (active && res?.target) {
        onNavigate?.(res.target);
      }
    })
    .catch(() => {});

  return () => {
    active = false;
    window.removeEventListener("vtopia-theme-change", handleThemeEvent);
    listenerHandle?.remove?.();
  };
}
