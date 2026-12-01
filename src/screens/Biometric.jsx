import { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Info,
  LoaderCircle,
  MapPin,
  ScanFace,
  Search,
} from "lucide-react";
import { fetchBiometric } from "../api-client.js";
import { todayISO } from "../calendar-utils.js";
import { shiftDate } from "../schedule.js";
import {
  BIOMETRIC_STATUS_GUIDE,
  biometricStatusInfo,
  formatVtopBiometricDate,
} from "../biometric-utils.js";
import { demo } from "../demo.js";
import { triggerLightHaptic } from "../native-bridge.js";

export default function Biometric({
  online = true,
  token = null,
  demoMode = false,
  onSession,
}) {
  const [selectedDate, setSelectedDate] = useState(() => todayISO());
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [guideOpen, setGuideOpen] = useState(false);
  const abortRef = useRef(null);

  const formattedDate =
    formatVtopBiometricDate(selectedDate) || selectedDate;

  async function loadRecords(dateToLoad = selectedDate) {
    if (demoMode) {
      const target = formatVtopBiometricDate(dateToLoad);
      setResult({
        available: true,
        notStartedYet: false,
        date: target || demo.biometric?.date || "09-Mar-2026",
        records: demo.biometric?.records || [],
      });
      setError("");
      return;
    }
    if (!online) {
      setError("Connect to the internet to check VTOP biometric logs.");
      return;
    }
    if (!token) {
      setResult(null);
      setError("");
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    setError("");
    try {
      const res = await fetchBiometric(
        token,
        dateToLoad,
        AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]),
      );
      if (res?.token) onSession?.(res.token);
      setResult(res?.biometric || null);
    } catch (err) {
      if (controller.signal.aborted) return;
      if (err?.code === "SESSION_EXPIRED") {
        onSession?.(null);
      }
      setError(err?.message || "Could not fetch biometric history from VTOP.");
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  useEffect(() => {
    void loadRecords(selectedDate);
    return () => {
      abortRef.current?.abort();
    };
  }, [demoMode, token]);

  const records = result?.records || [];

  return (
    <div className="biometric-screen">
      <section className="biometric-filter-card" aria-label="Biometric History search">
        <div className="biometric-filter-head">
          <div className="biometric-title-wrap">
            <ScanFace size={18} aria-hidden="true" />
            <div>
              <h2>Biometric History</h2>
              <span>VTOP · Academics → Biometric Info</span>
            </div>
          </div>
          {formattedDate ? (
            <span className="biometric-date-badge">{formattedDate}</span>
          ) : null}
        </div>

        <form
          className="biometric-search-row"
          onSubmit={(e) => {
            e.preventDefault();
            void triggerLightHaptic();
            void loadRecords(selectedDate);
          }}
        >
          <button
            type="button"
            className="icon-button biometric-step-btn"
            aria-label="Previous day"
            onClick={() => {
              void triggerLightHaptic();
              const next = shiftDate(selectedDate, -1);
              setSelectedDate(next);
              if (token || demoMode) void loadRecords(next);
            }}
          >
            <ChevronLeft size={16} />
          </button>

          <input
            type="date"
            aria-label="Select date for biometric history"
            className="biometric-date-input"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
          />

          <button
            type="button"
            className="icon-button biometric-step-btn"
            aria-label="Next day"
            onClick={() => {
              void triggerLightHaptic();
              const next = shiftDate(selectedDate, 1);
              setSelectedDate(next);
              if (token || demoMode) void loadRecords(next);
            }}
          >
            <ChevronRight size={16} />
          </button>

          <button
            type="submit"
            className="button primary biometric-search-btn"
            disabled={busy || (!demoMode && !token)}
          >
            {busy ? (
              <LoaderCircle size={15} className="spinning" />
            ) : (
              <Search size={15} />
            )}
            <span>Search</span>
          </button>
        </form>
      </section>

      {error ? (
        <div className="notice" role="status">
          <span>{error}</span>
        </div>
      ) : null}

      {busy && !result ? (
        <section className="biometric-state-card">
          <LoaderCircle size={20} className="spinning" />
          <p>Checking Biometric History for {formattedDate}…</p>
        </section>
      ) : records.length ? (
        <section className="biometric-records-section" aria-label="Punch records">
          <div className="biometric-records-header">
            <span>
              {records.length} {records.length === 1 ? "punch" : "punches"} on{" "}
              {result?.date || formattedDate}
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
                  {info.contactFaculty ? (
                    <p className="biometric-record-note">
                      {info.meaning} Contact your course faculty if you
                      attended this class.
                    </p>
                  ) : null}
                </article>
              );
            })}
          </div>
        </section>
      ) : (
        <section className="biometric-state-card">
          <p>No data available</p>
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
                    {item.status}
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
