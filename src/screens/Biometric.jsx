import { useEffect, useMemo, useRef, useState } from "react";
import {
  Calendar,
  ChevronDown,
  Clock3,
  Info,
  LoaderCircle,
  MapPin,
  RefreshCw,
  ScanFace,
} from "lucide-react";
import { fetchBiometric } from "../api-client.js";
import { todayISO } from "../calendar-utils.js";
import {
  BIOMETRIC_STATUS_GUIDE,
  biometricStatusInfo,
  buildBiometricWindowDays,
  formatRelativeSyncTime,
  formatVtopBiometricDate,
} from "../biometric-utils.js";
import { demo } from "../demo.js";
import { triggerLightHaptic } from "../native-bridge.js";

export default function Biometric({
  online = true,
  token = null,
  biometric = null,
  semesterId = null,
  demoMode = false,
  onSession,
  onBiometric,
  onSync,
}) {
  const today = todayISO();
  const last7Days = useMemo(() => buildBiometricWindowDays(today), [today]);

  const [selectedDate, setSelectedDate] = useState(today);
  const [daysCache, setDaysCache] = useState(() =>
    biometric?.days && typeof biometric.days === "object" ? biometric.days : {},
  );
  const [searchMeta, setSearchMeta] = useState(() => biometric?.searchMeta || null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [guideOpen, setGuideOpen] = useState(false);
  const [syncedAt, setSyncedAt] = useState(() => biometric?.fetchedAt || null);
  const [nowTick, setNowTick] = useState(() => Date.now());

  const tokenRef = useRef(token);
  tokenRef.current = token;
  const searchMetaRef = useRef(searchMeta);
  searchMetaRef.current = searchMeta;
  const initialLoadedRef = useRef(false);
  const abortRef = useRef(null);

  useEffect(() => {
    if (demoMode || !biometric) return;
    if (biometric.days && typeof biometric.days === "object") {
      setDaysCache((prev) => ({ ...biometric.days, ...prev }));
    }
    if (biometric.fetchedAt) {
      setSyncedAt(biometric.fetchedAt);
    }
    if (biometric.searchMeta && !searchMetaRef.current) {
      setSearchMeta(biometric.searchMeta);
    }
  }, [biometric, demoMode]);

  useEffect(() => {
    if (!syncedAt || demoMode) return undefined;
    const timer = setInterval(() => setNowTick(Date.now()), 30000);
    return () => clearInterval(timer);
  }, [syncedAt, demoMode]);

  const formattedDate = formatVtopBiometricDate(selectedDate) || selectedDate;
  const syncAgoText = demoMode ? "" : formatRelativeSyncTime(syncedAt, nowTick);
  const activeDay = daysCache[selectedDate] || null;
  const records = activeDay?.records || [];

  async function fetchLast7Days(force = false) {
    if (demoMode) {
      const sample = {};
      for (const d of last7Days) {
        sample[d.iso] = {
          available: true,
          date: formatVtopBiometricDate(d.iso),
          records: d.iso === today ? demo.biometric?.records || [] : [],
        };
      }
      setDaysCache(sample);
      setError("");
      return;
    }

    const activeToken = tokenRef.current;
    if (!activeToken) {
      setError("");
      return;
    }
    if (!online) {
      setError("Connect to the internet to check biometric logs.");
      return;
    }
    if (!force && initialLoadedRef.current) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    setError("");
    try {
      const res = await fetchBiometric(
        activeToken,
        last7Days.map((d) => d.iso),
        AbortSignal.any([controller.signal, AbortSignal.timeout(40000)]),
        searchMetaRef.current,
      );
      if (res?.token) onSession?.(res.token);
      const bio = res?.biometric;
      const nextMeta = bio?.searchMeta
        ? bio.searchMeta
        : bio?.sourcePath && bio?.dateField
          ? {
              action: bio.sourcePath,
              dateField: bio.dateField,
              pagePath: bio.pagePath || null,
            }
          : null;
      if (bio?.available && nextMeta) {
        setSearchMeta(nextMeta);
      } else if (bio && !bio.available) {
        setSearchMeta(null);
      }
      if (bio?.days && typeof bio.days === "object") {
        const fetchedNow = new Date().toISOString();
        setSyncedAt(fetchedNow);
        setNowTick(Date.now());
        setDaysCache((prev) => ({ ...prev, ...bio.days }));
        void onBiometric?.(
          {
            ...bio,
            fetchedAt: fetchedNow,
            ...(bio?.available && nextMeta ? { searchMeta: nextMeta } : {}),
          },
          semesterId,
        );
      }
      if (bio && !bio.available && bio.message) {
        setError(bio.message);
      }
      initialLoadedRef.current = true;
    } catch (err) {
      if (controller.signal.aborted) return;
      if (err?.code === "SESSION_EXPIRED") {
        onSession?.(null);
        setError("Session timed out — sync in Profile to refresh biometric logs.");
        return;
      }
      setError(err?.message || "Could not fetch biometric history from VTOP.");
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  async function fetchSingleDate(dateIso) {
    setSelectedDate(dateIso);
    setError("");
    if (Object.hasOwn(daysCache, dateIso)) return;

    if (demoMode) {
      setDaysCache((prev) => ({
        ...prev,
        [dateIso]: {
          available: true,
          date: formatVtopBiometricDate(dateIso),
          records: dateIso === today ? demo.biometric?.records || [] : [],
        },
      }));
      return;
    }

    const activeToken = tokenRef.current;
    if (!online) {
      setError("Connect to the internet to check biometric logs.");
      return;
    }
    if (!activeToken) {
      setError("Sync in Profile to load older biometric dates.");
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    setError("");
    try {
      const res = await fetchBiometric(
        activeToken,
        dateIso,
        AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]),
        searchMetaRef.current,
      );
      if (res?.token) onSession?.(res.token);
      const bio = res?.biometric;
      const nextMeta = bio?.searchMeta
        ? bio.searchMeta
        : bio?.sourcePath && bio?.dateField
          ? {
              action: bio.sourcePath,
              dateField: bio.dateField,
              pagePath: bio.pagePath || null,
            }
          : null;
      if (bio?.available && nextMeta) {
        setSearchMeta(nextMeta);
      }
      if (bio) {
        setDaysCache((prev) => ({ ...prev, [dateIso]: bio }));
        void onBiometric?.(
          {
            available: bio.available,
            notStartedYet: bio.notStartedYet,
            ...(bio?.available && nextMeta ? { searchMeta: nextMeta } : {}),
            days: { [dateIso]: bio },
          },
          semesterId,
        );
        if (!bio.available && bio.message) {
          setError(bio.message);
        }
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      if (err?.code === "SESSION_EXPIRED") {
        onSession?.(null);
        setError("Session timed out — sync in Profile to load older biometric dates.");
        return;
      }
      setError(err?.message || "Could not fetch biometric history from VTOP.");
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  useEffect(() => {
    if (demoMode) {
      void fetchLast7Days(true);
      return;
    }
    const fetchedAge = biometric?.fetchedAt
      ? Date.now() - Date.parse(biometric.fetchedAt)
      : Number.POSITIVE_INFINITY;
    const freshlySynced =
      Boolean(biometric?.days?.[today]) &&
      Number.isFinite(fetchedAge) &&
      fetchedAge < 30 * 60 * 1000;
    if (freshlySynced) {
      initialLoadedRef.current = true;
      return;
    }
    if (token && !initialLoadedRef.current) {
      void fetchLast7Days(true);
    }
    return () => {
      abortRef.current?.abort();
    };
  }, [demoMode, Boolean(token)]);

  return (
    <div className="biometric-screen">
      <section className="biometric-filter-card" aria-label="Biometric History">
        <div className="biometric-filter-head">
          <div className="biometric-title-wrap">
            <ScanFace size={18} aria-hidden="true" />
            <div>
              <h2>Last 7 Days</h2>
              <span>
                {formattedDate}
                {syncAgoText ? ` · ${syncAgoText}` : ""}
              </span>
            </div>
          </div>
          <div className="biometric-head-actions">
            <label className="biometric-date-picker-btn" title="Check another date">
              <Calendar size={14} aria-hidden="true" />
              <span>Date</span>
              <input
                type="date"
                aria-label="Pick any date for biometric history"
                value={selectedDate}
                max={today}
                onChange={(e) => {
                  if (e.target.value) {
                    void triggerLightHaptic();
                    void fetchSingleDate(e.target.value);
                  }
                }}
              />
            </label>
            {!demoMode && token ? (
              <button
                type="button"
                className="icon-button biometric-refresh-btn"
                aria-label="Refresh biometric logs"
                disabled={busy}
                onClick={() => {
                  void triggerLightHaptic();
                  void fetchLast7Days(true);
                }}
              >
                <RefreshCw size={15} className={busy ? "spinning" : ""} />
              </button>
            ) : null}
          </div>
        </div>

        <div className="weekday-tabs biometric-day-tabs" role="group" aria-label="Past 7 days">
          {last7Days.map((day) => {
            const cached = daysCache[day.iso];
            const hasPunches = Boolean(cached?.records?.length);
            return (
              <button
                type="button"
                key={day.iso}
                aria-pressed={selectedDate === day.iso}
                onClick={() => {
                  void triggerLightHaptic();
                  void fetchSingleDate(day.iso);
                }}
              >
                <span>{day.weekday}</span>
                <small>{day.dayNum}</small>
                {hasPunches ? <i className="biometric-day-dot" aria-hidden="true" /> : null}
              </button>
            );
          })}
        </div>
      </section>

      {error ? (
        <div className="notice" role="status">
          <span>{error}</span>
        </div>
      ) : null}

      {busy && !activeDay ? (
        <section className="biometric-state-card">
          <LoaderCircle size={20} className="spinning" />
          <p>Loading biometric logs…</p>
        </section>
      ) : records.length ? (
        <section className="biometric-records-section" aria-label="Punch records">
          <div className="biometric-records-header">
            <span>
              {records.length} {records.length === 1 ? "punch" : "punches"} on{" "}
              {activeDay?.date || formattedDate}
            </span>
          </div>
          <div className="biometric-records-list" role="list">
            {records.map((rec, idx) => {
              const info = biometricStatusInfo(rec.status);
              return (
                <article
                  key={`${rec.slNo || idx}-${rec.punchTime}-${rec.venue}`}
                  className={`biometric-record-card is-${info.tone}`}
                  role="listitem"
                >
                  <div className="biometric-record-top">
                    <div className="biometric-record-main">
                      <span className="biometric-record-time">
                        <Clock3 size={13} aria-hidden="true" />
                        <strong>{rec.punchTime || "Time unavailable"}</strong>
                      </span>
                      <span className="biometric-record-venue">
                        <MapPin size={12} aria-hidden="true" />
                        <span>{rec.venue || "Room not listed"}</span>
                      </span>
                    </div>
                    <span className={`biometric-status-pill is-${info.tone}`}>
                      {info.label}
                    </span>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      ) : !activeDay && !token && !demoMode ? (
        <section className="biometric-state-card">
          <p>Sync your VTOP account to load biometric logs.</p>
          {onSync ? (
            <button type="button" className="text-button" onClick={onSync}>
              Sync now
            </button>
          ) : null}
        </section>
      ) : (
        <section className="biometric-state-card">
          <p>
            {!error && activeDay?.available === false && activeDay?.message
              ? activeDay.message
              : "No data available"}
          </p>
        </section>
      )}

      <section
        className="biometric-guide-section"
        aria-label="Face Biometric Status meanings"
      >
        <button
          type="button"
          className={`biometric-guide-toggle ${guideOpen ? "is-open" : ""}`}
          aria-expanded={guideOpen}
          onClick={() => {
            void triggerLightHaptic();
            setGuideOpen((open) => !open);
          }}
        >
          <span className="biometric-guide-head">
            <Info size={15} aria-hidden="true" />
            <span>Face Biometric Status Guide</span>
          </span>
          <ChevronDown
            size={16}
            className="biometric-guide-chevron"
            aria-hidden="true"
          />
        </button>
        {guideOpen ? (
          <>
            <p className="biometric-guide-subtitle">
              If a status other than <strong>Posted</strong> appears for a class
              you attended, contact your course faculty.
            </p>
            <div className="biometric-guide-list">
              {BIOMETRIC_STATUS_GUIDE.map((item) => (
                <div key={item.status} className="biometric-guide-item">
                  <span className={`biometric-status-pill is-${item.tone}`}>
                    {item.label || item.status}
                  </span>
                  <p>{item.meaning}</p>
                </div>
              ))}
            </div>
          </>
        ) : null}
      </section>
    </div>
  );
}
