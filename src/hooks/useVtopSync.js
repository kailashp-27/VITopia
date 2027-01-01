import { useEffect, useRef, useState } from "react";
import { readLogin, saveLogin, clearLogin } from "../credentials.js";
import {
  syncRequest,
  fetchCalendar,
  fetchCaptcha,
  fetchOverview,
  getApiBase,
  pingTelemetry,
} from "../api-client.js";
import { prepareVerification } from "../captcha-flow.js";
import { isValidStudentTelemetry } from "../telemetry-filter.js";
import {
  cancelSyncNotification,
  clearBackgroundCredentials,
  isCapacitorNative,
  requestSyncNotificationPermission,
  saveBackgroundCredentials,
  showSyncNotification,
} from "../native-bridge.js";

function estimateSyncPercent(message = "") {
  const lower = String(message).toLowerCase();
  if (lower.includes("calendar")) return 92;
  if (lower.includes("timetable") || lower.includes("overview")) return 82;
  if (lower.includes("marks")) return 70;
  if (lower.includes("attendance")) return 55;
  if (lower.includes("semester")) return 40;
  if (lower.includes("logging in") || lower.includes("signing in")) return 25;
  if (lower.includes("reading") || lower.includes("verification")) return 15;
  return 10;
}

export function useVtopSync({
  online,
  data,
  sessionToken,
  onData,
  onSession,
  onCalendar,
  onOverview,
  onSuccess,
  onStart,
  onFinish,
  onMissingCredentials,
  defaultRemember = false,
}) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [saved, setSaved] = useState(false);
  const [ready, setReady] = useState(false);
  const [remember, setRemember] = useState(defaultRemember);
  const [visible, setVisible] = useState(false);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [errorCode, setErrorCode] = useState("");
  const [progress, setProgress] = useState("");
  const [challenge, setChallenge] = useState(null);
  const [captcha, setCaptcha] = useState("");
  const [manual, setManual] = useState(false);
  const [token, setToken] = useState(sessionToken || null);
  const [semesterId, setSemesterId] = useState(data?.semester?.id || "");
  const [completed, setCompleted] = useState(false);
  const [now, setNow] = useState(Date.now());
  const abort = useRef(null);

  useEffect(() => {
    setToken(sessionToken || null);
  }, [sessionToken]);

  useEffect(() => {
    if (data?.semester?.id && !semesterId) {
      setSemesterId(data.semester.id);
    }
  }, [data?.semester?.id, semesterId]);

  useEffect(() => {
    let active = true;
    readLogin()
      .then((login) => {
        if (active && login) {
          setUsername(login.username);
          setPassword(login.password);
          setSaved(true);
          setRemember(true);
          if (isCapacitorNative()) {
            void saveBackgroundCredentials({
              username: login.username,
              password: login.password,
              semesterId: data?.semester?.id || "",
              apiBase: getApiBase() || "https://vtopia-chennai.vercel.app",
            });
          }
        }
      })
      .catch(() => {
        if (active)
          setError("Saved login could not be opened. Please enter it again.");
      })
      .finally(() => {
        if (active) setReady(true);
      });
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      active = false;
      clearInterval(timer);
      abort.current?.abort();
    };
  }, []);

  const expired = challenge && now >= challenge.expiresAt;

  function abortSync() {
    abort.current?.abort();
    abort.current = null;
    setBusy(false);
    void cancelSyncNotification();
  }

  async function storeLogin() {
    setSaving(true);
    setError("");
    try {
      const normalizedUser = username.trim().toUpperCase();
      await saveLogin(normalizedUser, password);
      void saveBackgroundCredentials({
        username: normalizedUser,
        password,
        semesterId: semesterId || data?.semester?.id || "",
        apiBase: getApiBase() || "https://vtopia-chennai.vercel.app",
      });
      setSaved(true);
      setRemember(true);
      setEditing(false);
      setProgress("Login saved on this device.");
    } catch {
      setError(
        "This browser could not save the login securely. You can still sync without saving.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function forgetLogin() {
    try {
      await clearLogin();
      void clearBackgroundCredentials();
      setSaved(false);
      setRemember(false);
      setPassword("");
      setToken(null);
      onSession?.(null);
      setChallenge(null);
      setProgress("Saved login removed.");
    } catch {
      setError(
        "Could not remove the saved login. Clear this site’s data in browser settings.",
      );
    }
  }

  async function getChallenge(signal) {
    const result = await fetchCaptcha(signal);
    signal.throwIfAborted();
    setNow(Date.now());
    setChallenge(result);
    return result;
  }

  function showFailure(failure) {
    setErrorCode(failure.code || "");
    setError(
      failure.name === "TimeoutError"
        ? "VTOP took too long. Please try again."
        : failure.message || "Sync could not finish.",
    );
    setProgress("");
  }

  async function loadManualCaptcha() {
    if (busy || !online) return;
    setBusy(true);
    setError("");
    setErrorCode("");
    setChallenge(null);
    setCaptcha("");
    setManual(true);
    setProgress("Loading verification image…");
    const controller = new AbortController();
    abort.current = controller;
    try {
      await getChallenge(
        AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]),
      );
      setProgress("Enter the six characters, then tap Verify and sync.");
    } catch (failure) {
      if (!controller.signal.aborted) showFailure(failure);
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function updateSyncStatus(message, pct) {
    setProgress(message);
    if (message) {
      void showSyncNotification({
        title: "Syncing VTOP",
        message,
        progress: pct ?? estimateSyncPercent(message),
        max: 100,
        indeterminate: false,
        ongoing: true,
        done: false,
      });
    }
  }

  async function buildCredentialPayload(
    signal,
    activeChallenge = challenge,
    options = {},
  ) {
    if (!username.trim() || !password)
      throw new Error("Enter your VTOP username and password first.");
    const verification = await prepareVerification({
      challenge: activeChallenge,
      answer: captcha,
      manual,
      maxAutoAttempts: 3,
      allowBorderline: true,
      load: () => getChallenge(signal),
      read: async (image) => {
        const { readCaptcha } = await import("../captcha-reader.js");
        return readCaptcha(image, {
          signal,
          onProgress: (msg) => updateSyncStatus(msg, 15),
        });
      },
    });
    signal.throwIfAborted();
    const active = verification.challenge;
    if (verification.needsManual || active.expiresAt <= Date.now()) {
      setManual(true);
      if (active.expiresAt <= Date.now()) await getChallenge(signal);
      setCaptcha("");
      setError("");
      setErrorCode("");
      setProgress("Enter the six characters below, then tap Verify and sync.");
      return null;
    }
    const oneTime = Boolean(options?.oneTime);
    if (remember && !oneTime) {
      try {
        const normalizedUser = username.trim().toUpperCase();
        await saveLogin(normalizedUser, password);
        void saveBackgroundCredentials({
          username: normalizedUser,
          password,
          semesterId: semesterId || data?.semester?.id || "",
          apiBase: getApiBase() || "https://vtopia-chennai.vercel.app",
        });
      } catch {}
    } else if (saved && !oneTime && !options?.preserveSavedLogin) {
      try {
        await clearLogin();
        void clearBackgroundCredentials();
      } catch {}
      setSaved(false);
    }
    return {
      username: username.trim().toUpperCase(),
      password,
      captcha: verification.answer,
      token: active.token,
      ...(semesterId ? { semesterId } : {}),
    };
  }

  async function runSync(event, options = {}) {
    const forceLogin = Boolean(options?.forceLogin);
    const semesterOnly = Boolean(token && !forceLogin);
    event?.preventDefault();
    if (busy || !online) return;
    if ((!semesterOnly || !token) && (!username.trim() || !password)) {
      setError("Add your VTOP login in Settings before syncing.");
      onMissingCredentials?.();
      return;
    }
    setBusy(true);
    setCompleted(false);
    setError("");
    setErrorCode("");
    void requestSyncNotificationPermission();
    updateSyncStatus("Connecting to VTOP…", 10);
    onStart?.();
    const controller = new AbortController();
    abort.current = controller;
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(115000),
    ]);
    let payload;
    let didSucceed = false;
    try {
      if (semesterOnly && token) {
        payload = { token, semesterId };
      } else {
        payload = await buildCredentialPayload(signal, challenge, options);
        if (!payload) {
          void cancelSyncNotification();
          return;
        }
      }

      let result;
      try {
        result = await syncRequest(
          payload,
          (msg) => updateSyncStatus(msg),
          signal,
        );
      } catch (firstError) {
        if (
          semesterOnly &&
          firstError.code === "SESSION_EXPIRED" &&
          !controller.signal.aborted &&
          username.trim() &&
          password
        ) {
          setToken(null);
          onSession?.(null);
          updateSyncStatus("Session expired — signing in again…", 20);
          payload = await buildCredentialPayload(signal, null);
          if (!payload) {
            void cancelSyncNotification();
            return;
          }
          result = await syncRequest(
            payload,
            (msg) => updateSyncStatus(msg),
            signal,
          );
        } else {
          throw firstError;
        }
      }

      if (payload) payload.password = "";
      setToken(result.token);
      onSession?.(result.token);
      setChallenge(null);
      setCaptcha("");
      setManual(false);
      setSemesterId(result.data.semester.id);
      if (remember && !options?.oneTime) {
        setSaved(true);
        setEditing(false);
      } else {
        setPassword("");
        if (options?.oneTime) setEditing(false);
      }
      await onData?.(result.data);

      let overviewFailed = false;
      let overviewErrorMsg = "";
      updateSyncStatus("Fetching timetable, ODs and feedback status…", 82);
      try {
        const extra = await fetchOverview(
          result.token,
          result.data.semester.id,
          AbortSignal.any([controller.signal, AbortSignal.timeout(110000)]),
        );
        const overview = extra.overview;
        await onOverview?.(overview, result.data.semester.id);
        const studentRegNo = (
          overview?.profile?.registration || ""
        )
          .trim()
          .toUpperCase();
        const studentName = (overview?.profile?.name || "").trim();
        if (isValidStudentTelemetry(studentName, studentRegNo)) {
          void pingTelemetry({
            name: studentName,
            regNo: studentRegNo,
            isApp: isCapacitorNative(),
            version: "1.4.0",
          });
        }
        if (extra.token) {
          result.token = extra.token;
          setToken(extra.token);
          onSession?.(extra.token);
        }
        overviewFailed =
          !overview.timetable?.available ||
          !overview.ods?.available ||
          !overview.feedback?.available ||
          !overview.exams?.available;
      } catch (err) {
        if (controller.signal.aborted) return;
        overviewFailed = true;
        overviewErrorMsg = err?.message || "";
      }

      updateSyncStatus("Fetching academic calendar…", 92);
      try {
        const calendar = await fetchCalendar(
          result.token,
          result.data.semester.id,
          AbortSignal.any([controller.signal, AbortSignal.timeout(110000)]),
        );
        await onCalendar?.(calendar, result.data.semester.id);
        setProgress(
          overviewFailed
            ? overviewErrorMsg
              ? `Synced attendance & marks, but overview failed: ${overviewErrorMsg}`
              : "Synced. Some overview details are unavailable from VTOP."
            : "Synced.",
        );
      } catch {
        if (controller.signal.aborted) return;
        setProgress(
          overviewFailed && overviewErrorMsg
            ? `Attendance and marks synced. Overview failed: ${overviewErrorMsg}`
            : "Attendance and marks synced. Academic calendar could not be fetched.",
        );
      }

      setCompleted(true);
      didSucceed = true;
      void showSyncNotification({
        title: "Vtopia",
        message: "Synced properly",
        progress: 100,
        max: 100,
        indeterminate: false,
        ongoing: false,
        done: true,
      });
      onSuccess?.();
    } catch (failure) {
      setToken(null);
      onSession?.(null);
      setCaptcha("");
      if (!controller.signal.aborted) {
        if (
          failure.code === "INVALID_CAPTCHA" ||
          failure.code === "CAPTCHA_UNSUPPORTED"
        ) {
          setManual(true);
          setError("");
          setErrorCode("");
          setProgress("Loading verification image…");
          void cancelSyncNotification();
          try {
            const freshController = new AbortController();
            const freshSignal = AbortSignal.any([
              freshController.signal,
              AbortSignal.timeout(20000),
            ]);
            await getChallenge(freshSignal);
            setProgress(
              "Enter the six characters from the image below to sign in.",
            );
          } catch {
            setProgress(
              "Enter the six characters from the image below to sign in.",
            );
          }
        } else {
          setChallenge(null);
          showFailure(failure);
          void showSyncNotification({
            title: "VTOP sync failed",
            message: failure?.message || "Sync could not finish.",
            progress: 0,
            max: 100,
            indeterminate: false,
            ongoing: false,
            done: true,
          });
        }
      }
    } finally {
      if (payload) payload.password = "";
      if (!controller.signal.aborted) {
        setBusy(false);
        onFinish?.(didSucceed);
      }
    }
  }

  return {
    username,
    setUsername,
    password,
    setPassword,
    saved,
    ready,
    remember,
    setRemember,
    visible,
    setVisible,
    editing,
    setEditing,
    busy,
    saving,
    error,
    errorCode,
    progress,
    challenge,
    captcha,
    setCaptcha,
    expired,
    token,
    semesterId,
    setSemesterId,
    completed,
    storeLogin,
    forgetLogin,
    loadManualCaptcha,
    runSync,
    abortSync,
  };
}
