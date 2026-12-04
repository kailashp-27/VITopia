import { Fragment, useState, useEffect, useRef } from "react";
import QRCode from "qrcode";
import jsQR from "jsqr";
import {
  ArrowLeft,
  QrCode,
  UserPlus,
  Users,
  Copy,
  Check,
  Download,
  Camera,
  Upload,
  X,
  MapPin,
  AlertCircle,
  Palette,
} from "lucide-react";
import {
  encodeTimetableShare,
  decodeTimetableShare,
  getClassForPeriod,
  getSavedFriends,
  saveFriend,
  removeFriend,
  updateFriendColor,
  PERIODS,
  DAYS_OF_WEEK,
  FRIEND_COLORS,
} from "../timetable-share.js";
import { useBackOverlay } from "../hooks/useBackOverlay.js";
import {
  isCapacitorNative,
  requestNativeCameraPermission,
  saveNativeQrImage,
  triggerLightHaptic,
} from "../native-bridge.js";

const DAY_SHORT = {
  MON: "Mo",
  TUE: "Tu",
  WED: "We",
  THU: "Th",
  FRI: "Fr",
};

function MatrixTimeHeader() {
  return (
    <div className="friend-matrix-axis" aria-hidden="true">
      <span className="friend-axis-spacer" />
      <span className="friend-axis-group">AM · 8:00–1:20</span>
      <span className="friend-axis-lunch" title="Lunch 1:20–2:00" />
      <span className="friend-axis-group">PM · 2:00–7:25</span>
    </div>
  );
}

// Sample friend for demo mode / optional preview
const DEFAULT_DEMO_FRIEND = {
  id: "friend_demo_student",
  name: "Student",
  regNo: "99REG0011",
  color: FRIEND_COLORS[0],
  classes: [
    { code: "BMAT201L", title: "Complex Variables", day: "MON", start: "08:00", end: "08:50", slot: "C1", venue: "TT-412" },
    { code: "BMAT201L", title: "Complex Variables", day: "MON", start: "08:55", end: "09:45", slot: "C2", venue: "TT-412" },
    { code: "BMAT201L", title: "Complex Variables", day: "MON", start: "09:50", end: "10:40", slot: "C3", venue: "TT-412" },
    { code: "BCSE303L", title: "Operating Systems", day: "MON", start: "14:00", end: "15:45", slot: "L1+L2", venue: "AB3-402" },
    { code: "BCSE303L", title: "Operating Systems", day: "MON", start: "15:50", end: "17:35", slot: "L3+L4", venue: "AB3-402" },
    { code: "BCSE303L", title: "Operating Systems", day: "TUE", start: "14:00", end: "16:40", slot: "L11+L12", venue: "AB1-305" },
    { code: "BCSE303L", title: "Operating Systems", day: "TUE", start: "16:45", end: "18:30", slot: "L13+L14", venue: "AB1-305" },
    { code: "BCSE308L", title: "Computer Networks", day: "WED", start: "08:55", end: "09:45", slot: "D1", venue: "AB3-305" },
    { code: "BCSE308L", title: "Computer Networks", day: "WED", start: "14:00", end: "16:40", slot: "L15+L16", venue: "AB3-205" },
    { code: "BENG101L", title: "Technical English", day: "THU", start: "11:40", end: "12:30", slot: "E1", venue: "TT-201" },
    { code: "BENG101L", title: "Technical English", day: "THU", start: "14:00", end: "16:40", slot: "L17+L18", venue: "TT-205" },
    { code: "BCSE309L", title: "Software Engineering", day: "FRI", start: "08:00", end: "09:45", slot: "L21+L22", venue: "AB2-101" },
    { code: "BCSE309L", title: "Software Engineering", day: "FRI", start: "14:00", end: "16:40", slot: "L23+L24", venue: "AB2-101" },
  ],
};

export default function ShareTimetable({
  data,
  demoMode = false,
  onNavigate,
  onBack,
}) {
  // Read current student name and registration from synced VTOP profile
  const profile = data?.overview?.profile || data?.profile || {};
  const studentName = profile.name || data?.student?.name || "Student";
  const regNo = profile.registration || profile.regNo || "";
  const accountKey = regNo || (demoMode ? "DEMO" : studentName);
  const myClasses = data?.overview?.timetable?.classes || data?.timetable?.classes || [];

  // Load saved friends scoped to the active account
  const [friends, setFriends] = useState([]);
  const [selectedFriendId, setSelectedFriendId] = useState(null);

  useEffect(() => {
    const saved = getSavedFriends(accountKey);
    const list = !saved.length && demoMode ? [DEFAULT_DEMO_FRIEND] : saved;
    setFriends(list);
    setSelectedFriendId((prev) =>
      prev === "ALL" && list.length > 1
        ? "ALL"
        : list.some((f) => f.id === prev)
          ? prev
          : list.length > 1
            ? "ALL"
            : list[0]?.id || null,
    );
  }, [accountKey, demoMode]);

  // Modals & Sheets
  const [showQrModal, setShowQrModal] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [addMode, setAddMode] = useState("camera"); // 'camera' | 'upload' | 'paste'
  const [pasteInput, setPasteInput] = useState("");
  const [copied, setCopied] = useState(false);
  const [qrSaveNotice, setQrSaveNotice] = useState("");
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [statusAlert, setStatusAlert] = useState(null);
  const [selectedCell, setSelectedCell] = useState(null); // { day, period, friend }

  // Video & Scan Canvas refs
  const videoRef = useRef(null);
  const scanCanvasRef = useRef(null);
  const streamRef = useRef(null);
  const animFrameRef = useRef(null);
  const lastScanAtRef = useRef(0);
  const scanningLockRef = useRef(false);
  const scanPassCountRef = useRef(0);
  const barcodeDetectorRef = useRef(null);
  const cameraSessionRef = useRef(0);
  const [cameraActive, setCameraActive] = useState(false);

  // Generate compact share code for current logged-in student
  const shareCode = encodeTimetableShare(studentName, regNo, myClasses);

  const isAllMode = friends.length > 1 && selectedFriendId === "ALL";
  const activeFriend = isAllMode
    ? null
    : friends.find((f) => f.id === selectedFriendId) || friends[0] || null;

  // Render crisp QR Code in modal using exact integer module scaling
  useEffect(() => {
    let active = true;
    if (showQrModal && myClasses.length > 0) {
      setQrSaveNotice("");
      QRCode.toDataURL(shareCode, {
        scale: 6,
        margin: 4,
        errorCorrectionLevel: "L",
        color: {
          dark: "#000000",
          light: "#ffffff",
        },
      })
        .then((url) => {
          if (active) setQrDataUrl(url);
        })
        .catch((error) => {
          console.error("QR Code generation error:", error);
        });
    }
    return () => {
      active = false;
    };
  }, [showQrModal, shareCode, myClasses.length]);

  // Clean up camera stream
  const stopCamera = () => {
    cameraSessionRef.current += 1;
    scanningLockRef.current = false;
    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      try {
        videoRef.current.pause();
        videoRef.current.srcObject = null;
      } catch {}
    }
    setCameraActive(false);
  };

  useBackOverlay(Boolean(selectedCell), () => setSelectedCell(null));
  useBackOverlay(showQrModal, () => setShowQrModal(false));
  useBackOverlay(showAddModal, () => {
    stopCamera();
    setShowAddModal(false);
  });

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, []);

  useEffect(() => {
    if (!showAddModal || addMode !== "camera") {
      stopCamera();
      return;
    }
    const timer = setTimeout(() => {
      void startCamera();
    }, 100);
    return () => clearTimeout(timer);
  }, [showAddModal, addMode]);

  const getBarcodeDetector = () => {
    if (typeof window === "undefined" || typeof window.BarcodeDetector !== "function") {
      return null;
    }
    if (!barcodeDetectorRef.current) {
      try {
        barcodeDetectorRef.current = new window.BarcodeDetector({
          formats: ["qr_code"],
        });
      } catch {
        return null;
      }
    }
    return barcodeDetectorRef.current;
  };

  const applyAdaptiveBinarize = (ctx, w, h) => {
    const imgData = ctx.getImageData(0, 0, w, h);
    const d = imgData.data;
    let sum = 0;
    const pixels = d.length / 4;
    for (let i = 0; i < d.length; i += 16) {
      sum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    }
    const avg = sum / Math.max(1, Math.ceil(pixels / 4));
    const threshold = Math.min(190, Math.max(85, Math.round(avg * 0.94)));
    for (let i = 0; i < d.length; i += 4) {
      const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      const bin = lum > threshold ? 255 : 0;
      d[i] = bin;
      d[i + 1] = bin;
      d[i + 2] = bin;
    }
    ctx.putImageData(imgData, 0, 0);
  };

  const decodeQrFromCanvas = async (
    canvas,
    { allowInvert = false, skipBarcodeDetector = false } = {},
  ) => {
    if (!skipBarcodeDetector) {
      const detector = getBarcodeDetector();
      if (detector) {
        try {
          const hits = await detector.detect(canvas);
          const match = hits.find((h) => h?.rawValue);
          if (match?.rawValue) return match.rawValue;
        } catch {}
      }
    }
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const code = jsQR(imageData.data, imageData.width, imageData.height, {
      inversionAttempts: allowInvert ? "attemptBoth" : "dontInvert",
    });
    return code?.data || null;
  };

  // Start Camera
  const startCamera = async () => {
    const sessionId = ++cameraSessionRef.current;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setStatusAlert(null);
    try {
      const granted = await requestNativeCameraPermission();
      if (sessionId !== cameraSessionRef.current) return;
      if (!granted) {
        setStatusAlert({
          type: "error",
          text: "Camera permission was denied. Allow camera access in device settings or use Upload / Paste Code.",
        });
        return;
      }
      if (!navigator?.mediaDevices?.getUserMedia) {
        setStatusAlert({
          type: "error",
          text: "Camera not supported on this device. Use image upload or paste code.",
        });
        return;
      }
      let stream = null;
      const attempts = [
        {
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
          audio: false,
        },
        {
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        },
        { video: { facingMode: "environment" }, audio: false },
        { video: true, audio: false },
      ];
      let lastErr = null;
      for (const constraints of attempts) {
        try {
          stream = await navigator.mediaDevices.getUserMedia(constraints);
          break;
        } catch (err) {
          lastErr = err;
        }
      }
      if (!stream) throw lastErr || new Error("Camera unavailable");
      if (sessionId !== cameraSessionRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;
      const track = stream.getVideoTracks?.()?.[0];
      if (track?.applyConstraints) {
        void track
          .applyConstraints({ advanced: [{ focusMode: "continuous" }] })
          .catch(() => {});
      }
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.setAttribute("playsinline", "true");
        videoRef.current.muted = true;
        await videoRef.current.play();
        if (sessionId !== cameraSessionRef.current) return;
        setCameraActive(true);
        lastScanAtRef.current = 0;
        scanPassCountRef.current = 0;
        requestScanFrame();
      }
    } catch (err) {
      console.error("Camera access error:", err);
      if (sessionId !== cameraSessionRef.current) return;
      setStatusAlert({
        type: "error",
        text: "Could not start camera. Allow camera access or use Upload QR screenshot / Paste Code.",
      });
    }
  };

  const requestScanFrame = () => {
    animFrameRef.current = requestAnimationFrame(scanVideoFrame);
  };

  const decodeLiveFrame = async (video, canvas, passIndex) => {
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;

    // Pass 1: High-detail center ROI matching the on-screen scan frame
    const minSide = Math.min(vw, vh);
    const roiSize = Math.max(120, Math.round(minSide * 0.72));
    const sx = Math.max(0, Math.round((vw - roiSize) / 2));
    const sy = Math.max(0, Math.round((vh - roiSize) / 2));
    const roiOut = Math.min(720, Math.max(480, roiSize));
    canvas.width = roiOut;
    canvas.height = roiOut;
    ctx.drawImage(video, sx, sy, roiSize, roiSize, 0, 0, roiOut, roiOut);

    let decoded = await decodeQrFromCanvas(canvas, {
      allowInvert: passIndex % 3 === 0,
    });
    if (decoded) return decoded;

    // Pass 2 (every 2nd tick): Adaptive contrast-stretched center crop for backlit screen glare
    if (passIndex % 2 === 1) {
      applyAdaptiveBinarize(ctx, roiOut, roiOut);
      decoded = await decodeQrFromCanvas(canvas, {
        allowInvert: true,
        skipBarcodeDetector: true,
      });
      if (decoded) return decoded;
    }

    // Pass 3 (every 3rd tick): Full frame (for off-center/distant QR) or mirrored crop (for mirrored webcams)
    if (passIndex % 3 === 2) {
      const fullScale = Math.min(1, 960 / Math.max(vw, vh));
      const fw = Math.max(1, Math.round(vw * fullScale));
      const fh = Math.max(1, Math.round(vh * fullScale));
      canvas.width = fw;
      canvas.height = fh;
      ctx.drawImage(video, 0, 0, fw, fh);
      decoded = await decodeQrFromCanvas(canvas, { allowInvert: false });
      if (decoded) return decoded;
    } else if (passIndex % 6 === 4) {
      canvas.width = roiOut;
      canvas.height = roiOut;
      ctx.save();
      ctx.translate(roiOut, 0);
      ctx.scale(-1, 1);
      ctx.drawImage(video, sx, sy, roiSize, roiSize, 0, 0, roiOut, roiOut);
      ctx.restore();
      decoded = await decodeQrFromCanvas(canvas, {
        allowInvert: true,
        skipBarcodeDetector: true,
      });
      if (decoded) return decoded;
    }

    return null;
  };

  const scanVideoFrame = () => {
    const video = videoRef.current;
    const canvas = scanCanvasRef.current;
    if (!video || !canvas || !streamRef.current) return;

    const now = performance.now();
    if (
      video.readyState >= video.HAVE_CURRENT_DATA &&
      video.videoWidth > 0 &&
      video.videoHeight > 0 &&
      !scanningLockRef.current &&
      now - lastScanAtRef.current >= 110
    ) {
      lastScanAtRef.current = now;
      scanningLockRef.current = true;
      const passIndex = scanPassCountRef.current++;

      void decodeLiveFrame(video, canvas, passIndex)
        .then((decodedText) => {
          if (decodedText && handleImportCode(decodedText)) {
            return;
          }
          if (decodedText) {
            // Brief cooldown after showing validation error (e.g., own QR or non-Vtopia QR)
            lastScanAtRef.current = performance.now() + 1200;
          }
          if (streamRef.current) {
            scanningLockRef.current = false;
            requestScanFrame();
          }
        })
        .catch(() => {
          if (streamRef.current) {
            scanningLockRef.current = false;
            requestScanFrame();
          }
        });
      return;
    }
    requestScanFrame();
  };

  // Image file upload
  const handleFileUpload = (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setStatusAlert(null);
    const reader = new FileReader();
    reader.onerror = () => {
      setStatusAlert({
        type: "error",
        text: "Could not read the selected image file.",
      });
    };
    reader.onload = (event) => {
      const img = new Image();
      img.onerror = () => {
        setStatusAlert({
          type: "error",
          text: "Unsupported image format. Try PNG or JPG.",
        });
      };
      img.onload = async () => {
        const canvas = document.createElement("canvas");
        const ctx = canvas.getContext("2d", { willReadFrequently: true });

        const tryDetect = async (
          w,
          h,
          sx = 0,
          sy = 0,
          sw = img.width,
          sh = img.height,
          sharpen = false,
          allowInvert = false,
          detectorOnly = false,
        ) => {
          canvas.width = w;
          canvas.height = h;
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, w, h);
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = "high";
          ctx.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
          if (detectorOnly) {
            const detector = getBarcodeDetector();
            if (!detector) return null;
            try {
              const hits = await detector.detect(canvas);
              return hits.find((hit) => hit?.rawValue)?.rawValue || null;
            } catch {
              return null;
            }
          }
          if (sharpen) {
            applyAdaptiveBinarize(ctx, w, h);
          }
          return decodeQrFromCanvas(canvas, { allowInvert });
        };

        const yieldFrame = () => new Promise((resolve) => setTimeout(resolve, 0));

        let found = null;
        const iw = img.naturalWidth || img.width;
        const ih = img.naturalHeight || img.height;
        const maxSide = Math.max(iw, ih);

        // 1. Hardware BarcodeDetector pass first (sub-50ms)
        const fastScale = maxSide > 1600 ? 1600 / maxSide : 1;
        found = await tryDetect(
          Math.max(1, Math.round(iw * fastScale)),
          Math.max(1, Math.round(ih * fastScale)),
          0,
          0,
          iw,
          ih,
          false,
          false,
          true,
        );

        // 2. Fast medium-resolution jsQR passes before heavy full-resolution scan
        if (!found) {
          for (const cap of [1000, 1400, 720]) {
            await yieldFrame();
            const scale = Math.min(1, cap / maxSide);
            found = await tryDetect(
              Math.max(1, Math.round(iw * scale)),
              Math.max(1, Math.round(ih * scale)),
              0,
              0,
              iw,
              ih,
              false,
              false,
            );
            if (found) break;
          }
        }

        // 3. Center-crop + adaptive contrast passes for phone screenshots with dark modal backdrops
        if (!found) {
          const minSide = Math.min(iw, ih);
          const cropConfigs = [
            { size: Math.round(minSide * 0.85), cy: 0.5 },
            { size: Math.round(minSide * 0.65), cy: 0.48 },
            { size: Math.round(minSide * 0.78), cy: 0.42 },
            { size: Math.round(minSide * 0.78), cy: 0.58 },
          ];
          for (const cfg of cropConfigs) {
            await yieldFrame();
            const cropSize = Math.max(120, cfg.size);
            const sx = Math.max(0, Math.round((iw - cropSize) / 2));
            const sy = Math.max(0, Math.min(ih - cropSize, Math.round(ih * cfg.cy - cropSize / 2)));
            const outSize = Math.min(960, Math.max(640, cropSize));
            found =
              (await tryDetect(outSize, outSize, sx, sy, cropSize, cropSize, false, true)) ||
              (await tryDetect(outSize, outSize, sx, sy, cropSize, cropSize, true, true));
            if (found) break;
          }
        }

        // 4. Full-res fallback for very high-density images
        if (!found && maxSide > 1400) {
          await yieldFrame();
          const fullScale = maxSide > 2200 ? 2200 / maxSide : 1;
          found = await tryDetect(
            Math.max(1, Math.round(iw * fullScale)),
            Math.max(1, Math.round(ih * fullScale)),
            0,
            0,
            iw,
            ih,
            false,
            true,
          );
        }

        if (found) {
          handleImportCode(found);
        } else {
          setStatusAlert({
            type: "error",
            text: "No valid QR code found in this image. Try cropping closer to the QR or use Paste Code.",
          });
        }
      };
      img.src = event.target.result;
    };
    reader.readAsDataURL(file);
  };

  // Import code handler
  const handleImportCode = (raw) => {
    const decoded = decodeTimetableShare(raw);
    if (!decoded || !Array.isArray(decoded.classes) || !decoded.classes.length) {
      setStatusAlert({
        type: "error",
        text: "Invalid or empty timetable code. Make sure your friend has synced their VTOP timetable first.",
      });
      return false;
    }

    // Prevent importing one's own timetable accidentally
    if (
      regNo &&
      decoded.regNo &&
      decoded.regNo.trim().toUpperCase() === regNo.trim().toUpperCase()
    ) {
      setStatusAlert({
        type: "error",
        text: "That’s your own timetable! Share it with a friend or scan your friend’s QR code.",
      });
      return false;
    }

    stopCamera();
    const updated = saveFriend(decoded, accountKey);
    setFriends(updated);
    const newFriend =
      updated.find(
        (f) =>
          (decoded.regNo && f.regNo === decoded.regNo) ||
          f.name === decoded.name,
      ) || updated[0];
    setSelectedFriendId(newFriend?.id || null);
    setPasteInput("");
    setShowAddModal(false);
    setStatusAlert(null);
    return true;
  };

  const handleCopyCode = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareCode);
      } else {
        const el = document.createElement("textarea");
        el.value = shareCode;
        el.setAttribute("readonly", "");
        el.style.position = "absolute";
        el.style.left = "-9999px";
        document.body.appendChild(el);
        el.select();
        document.execCommand("copy");
        document.body.removeChild(el);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      const el = document.createElement("textarea");
      el.value = shareCode;
      el.setAttribute("readonly", "");
      el.style.position = "absolute";
      el.style.left = "-9999px";
      document.body.appendChild(el);
      el.select();
      document.execCommand("copy");
      document.body.removeChild(el);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleDownloadQR = async () => {
    void triggerLightHaptic();
    const safeFileName = `${(studentName || "vtopia").replace(/\s+/g, "_")}_timetable_qr.png`;
    let dataUrl = qrDataUrl;
    if (!dataUrl) {
      try {
        dataUrl = await QRCode.toDataURL(shareCode, {
          scale: 8,
          margin: 4,
          errorCorrectionLevel: "L",
          color: {
            dark: "#000000",
            light: "#ffffff",
          },
        });
      } catch {}
    }
    if (!dataUrl) return;

    if (isCapacitorNative()) {
      try {
        const res = await saveNativeQrImage(dataUrl, safeFileName);
        setQrSaveNotice(
          res?.method === "share"
            ? "Opened share sheet to save or send QR."
            : "Saved to Gallery (Pictures/Vtopia).",
        );
      } catch {
        setQrSaveNotice("Could not save QR image. Use Copy Share Code instead.");
      }
      return;
    }

    const a = document.createElement("a");
    a.href = dataUrl;
    a.download = safeFileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setQrSaveNotice("QR image downloaded.");
  };

  const handleDeleteFriend = (id) => {
    if (id === DEFAULT_DEMO_FRIEND.id && !getSavedFriends(accountKey).length) {
      setFriends([]);
      setSelectedFriendId(null);
      return;
    }
    const updated = removeFriend(id, accountKey);
    setFriends(updated);
    if (selectedFriendId === id) {
      setSelectedFriendId(updated.length ? updated[0].id : null);
    }
  };

  const cycleFriendColor = (id) => {
    const friend = friends.find((f) => f.id === id);
    if (!friend) return;
    const currentColorHex = friend.color?.hex;
    const currentIdx = FRIEND_COLORS.findIndex((c) => c.hex === currentColorHex);
    const nextIdx = (currentIdx + 1) % FRIEND_COLORS.length;
    const nextColor = FRIEND_COLORS[nextIdx];
    const updated = updateFriendColor(id, nextColor, accountKey);
    setFriends(updated.length ? updated : friends.map((f) => (f.id === id ? { ...f, color: nextColor } : f)));
  };

  const handleCellClick = (day, period, friend = null) => {
    const myClass = getClassForPeriod(myClasses, day, period);
    if (!friend && isAllMode) {
      const friendEntries = friends.map((f) => ({
        friend: f,
        friendClass: getClassForPeriod(f.classes, day, period),
      }));
      setSelectedCell({
        day,
        period,
        mode: "all",
        myClass,
        friendEntries,
      });
      return;
    }

    const targetFriend = friend || activeFriend;
    const friendClass = targetFriend
      ? getClassForPeriod(targetFriend.classes, day, period)
      : null;

    setSelectedCell({
      day,
      period,
      mode: "single",
      friend: targetFriend,
      myClass,
      friendClass,
    });
  };

  return (
    <div className="friend-schedule-container">
      {/* 1. Header matching user screenshot */}
      <header className="friend-schedule-header">
        <button
          type="button"
          className="friend-header-back"
          aria-label="Back to Profile"
          onClick={() => (onBack ? onBack() : onNavigate("profile"))}
        >
          <ArrowLeft size={22} />
        </button>
        <div className="friend-header-text">
          <h1 className="friend-header-title">Friends’ Schedule</h1>
          <span className="friend-header-subtitle">{studentName}</span>
        </div>
        <div className="friend-header-actions">
          <button
            type="button"
            className="friend-qr-icon-btn"
            aria-label="Show my QR Code"
            title="Show my timetable QR"
            onClick={() => setShowQrModal(true)}
          >
            <QrCode size={20} />
          </button>
          <button
            type="button"
            className="friend-add-btn"
            onClick={() => {
              setStatusAlert(null);
              setShowAddModal(true);
            }}
          >
            <UserPlus size={16} />
            <span>Add Friends</span>
          </button>
        </div>
      </header>

      {/* 2. Card 1: My schedule */}
      <section className="friend-card-section">
        <h2 className="friend-card-title">My schedule</h2>
        <div className="friend-grid-matrix-box">
          <div className="friend-matrix-grid">
            <MatrixTimeHeader />
            {DAYS_OF_WEEK.map((day) => (
              <div key={day} className="friend-matrix-row">
                <span className="friend-day-tag">{DAY_SHORT[day] || day}</span>
                {PERIODS.map((p) => {
                  const item = getClassForPeriod(myClasses, day, p);
                  return (
                    <Fragment key={p.id}>
                      <button
                        type="button"
                        className={`friend-slot-box ${item ? "is-booked-user" : "is-empty"}`}
                        aria-label={`${day} ${p.label} (${p.start}–${p.end}): ${item ? item.code || item.title : "Free"}`}
                        onClick={() => handleCellClick(day, p)}
                      />
                      {p.id === 6 ? (
                        <span
                          className="friend-lunch-divider"
                          aria-hidden="true"
                          title="Lunch break (13:20–14:00)"
                        />
                      ) : null}
                    </Fragment>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 3. Card 2: Friends */}
      <section className="friend-card-section">
        <h2 className="friend-card-title">Friends ({friends.length})</h2>
        {friends.length === 0 ? (
          <div className="friend-empty-prompt">
            <p>No friends added yet.</p>
            <button
              type="button"
              className="friend-prompt-btn"
              onClick={() => {
                setStatusAlert(null);
                setShowAddModal(true);
              }}
            >
              <UserPlus size={15} />
              <span>Add Friend</span>
            </button>
          </div>
        ) : (
          <div className="friend-pills-row">
            {friends.length > 1 ? (
              <button
                type="button"
                className={`friend-chip-pill friend-all-pill ${isAllMode ? "selected" : ""}`}
                onClick={() => setSelectedFriendId("ALL")}
              >
                <span className="friend-chip-badge all-badge">
                  <Users size={12} />
                </span>
                <span className="friend-chip-label">
                  All Friends ({friends.length})
                </span>
              </button>
            ) : null}
            {friends.map((f) => {
              const isSelected = !isAllMode && f.id === activeFriend?.id;
              const color = f.color || FRIEND_COLORS[0];
              return (
                <div
                  key={f.id}
                  className={`friend-chip-pill ${isSelected ? "selected" : ""}`}
                  onClick={() => setSelectedFriendId(f.id)}
                  role="button"
                  tabIndex={0}
                >
                  <span
                    className="friend-chip-badge"
                    style={{ backgroundColor: color.hex }}
                  >
                    {(f.name || "S").charAt(0).toUpperCase()}
                  </span>
                  <span className="friend-chip-label">{f.name || "Student"}</span>
                  <button
                    type="button"
                    className="friend-chip-color-btn"
                    title="Change friend color"
                    aria-label="Change friend color"
                    onClick={(e) => {
                      e.stopPropagation();
                      cycleFriendColor(f.id);
                    }}
                  >
                    <Palette size={12} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="friend-chip-remove-btn"
                    title="Remove friend"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteFriend(f.id);
                    }}
                  >
                    <X size={12} />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 4. Card 3: Schedule comparison */}
      {friends.length > 0 && (isAllMode || activeFriend) ? (
        <section className="friend-card-section">
          <div className="friend-card-heading-row">
            <h2 className="friend-card-title">Schedule comparison</h2>
            <span className="friend-mode-badge">
              {isAllMode
                ? `You + All (${friends.length})`
                : `You + ${activeFriend.name}`}
            </span>
          </div>
          <div className="friend-legend-row" aria-hidden="true">
            <span className="friend-legend-item">
              <i className="legend-dot user" /> You
            </span>
            {isAllMode ? (
              <span className="friend-legend-item">
                <i className="legend-dot all-free" /> Everyone free
              </span>
            ) : (
              <span className="friend-legend-item">
                <i
                  className="legend-dot"
                  style={{
                    backgroundColor: activeFriend.color?.hex || "#f59e0b",
                  }}
                />{" "}
                {activeFriend.name}
              </span>
            )}
          </div>
          <div className="friend-grid-matrix-box">
            <div className="friend-matrix-grid">
              <MatrixTimeHeader />
              {DAYS_OF_WEEK.map((day) => (
                <div key={day} className="friend-matrix-row">
                  <span className="friend-day-tag">{DAY_SHORT[day] || day}</span>
                  {PERIODS.map((p) => {
                    const myClass = getClassForPeriod(myClasses, day, p);
                    let cellClass = "is-empty";
                    let customStyle = {};
                    let ariaDesc = "Free";

                    if (isAllMode) {
                      const busyFriends = friends.filter((f) =>
                        Boolean(getClassForPeriod(f.classes, day, p)),
                      );
                      if (!myClass && busyFriends.length === 0) {
                        cellClass = "is-all-free";
                        ariaDesc = "Everyone is free";
                      } else if (myClass && busyFriends.length === 0) {
                        cellClass = "is-booked-user";
                        ariaDesc = `Only you: ${myClass.code}`;
                      } else if (!myClass && busyFriends.length === 1) {
                        const fColor = busyFriends[0].color || FRIEND_COLORS[0];
                        cellClass = "is-booked-friend";
                        customStyle = { backgroundColor: fColor.hex };
                        ariaDesc = `${busyFriends[0].name} busy`;
                      } else {
                        const palette = [
                          ...(myClass ? ["var(--accent)"] : []),
                          ...busyFriends.map(
                            (f) => (f.color || FRIEND_COLORS[0]).hex,
                          ),
                        ];
                        const stops = palette
                          .map((c, idx) => {
                            const startPct = Math.round((idx / palette.length) * 100);
                            const endPct = Math.round(((idx + 1) / palette.length) * 100);
                            return `${c} ${startPct}% ${endPct}%`;
                          })
                          .join(", ");
                        cellClass = "is-booked-both";
                        customStyle = {
                          background: `linear-gradient(135deg, ${stops})`,
                        };
                        ariaDesc = `${(myClass ? 1 : 0) + busyFriends.length} in class`;
                      }
                    } else {
                      const fClass = getClassForPeriod(
                        activeFriend.classes,
                        day,
                        p,
                      );
                      const fColor = activeFriend.color || FRIEND_COLORS[0];
                      if (myClass && !fClass) {
                        cellClass = "is-booked-user";
                        ariaDesc = `You: ${myClass.code}`;
                      } else if (!myClass && fClass) {
                        cellClass = "is-booked-friend";
                        customStyle = { backgroundColor: fColor.hex };
                        ariaDesc = `${activeFriend.name}: ${fClass.code}`;
                      } else if (myClass && fClass) {
                        cellClass = "is-booked-both";
                        customStyle = {
                          background: `linear-gradient(135deg, var(--accent) 50%, ${fColor.hex} 50%)`,
                        };
                        ariaDesc = "Both have classes";
                      } else {
                        ariaDesc = "Both free!";
                      }
                    }

                    return (
                      <Fragment key={p.id}>
                        <button
                          type="button"
                          className={`friend-slot-box ${cellClass}`}
                          style={customStyle}
                          aria-label={`${day} ${p.label} (${p.start}–${p.end}): ${ariaDesc}`}
                          onClick={() => handleCellClick(day, p)}
                        />
                        {p.id === 6 ? (
                          <span
                            className="friend-lunch-divider"
                            aria-hidden="true"
                            title="Lunch break (13:20–14:00)"
                          />
                        ) : null}
                      </Fragment>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </section>
      ) : null}

      {/* 5. Card 4+: Dedicated Individual Friend Cards */}
      {friends.map((f) => {
        const color = f.color || FRIEND_COLORS[0];
        return (
          <section key={f.id} className="friend-card-section friend-individual-card">
            <div className="friend-individual-header">
              <span
                className="friend-large-avatar"
                style={{ backgroundColor: color.hex }}
              >
                {(f.name || "S").charAt(0).toUpperCase()}
              </span>
              <div className="friend-individual-meta">
                <h3 className="friend-individual-name">{f.name || "Student"}</h3>
                <span className="friend-individual-reg">
                  {f.regNo || "Synced Timetable"}
                </span>
              </div>
            </div>

            <div className="friend-grid-matrix-box">
              <div className="friend-matrix-grid">
                <MatrixTimeHeader />
                {DAYS_OF_WEEK.map((day) => (
                  <div key={day} className="friend-matrix-row">
                    <span className="friend-day-tag">{DAY_SHORT[day] || day}</span>
                    {PERIODS.map((p) => {
                      const item = getClassForPeriod(f.classes, day, p);
                      return (
                        <Fragment key={p.id}>
                          <button
                            type="button"
                            className={`friend-slot-box ${item ? "is-booked-friend" : "is-empty"}`}
                            style={item ? { backgroundColor: color.hex } : {}}
                            aria-label={`${day} ${p.label} (${p.start}–${p.end}): ${item ? item.code || item.title : "Free"}`}
                            onClick={() => handleCellClick(day, p, f)}
                          />
                          {p.id === 6 ? (
                            <span
                              className="friend-lunch-divider"
                              aria-hidden="true"
                              title="Lunch break (13:20–14:00)"
                            />
                          ) : null}
                        </Fragment>
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>
          </section>
        );
      })}

      {/* 6. Period Detail Bottom Sheet */}
      {selectedCell ? (
        <div
          className="modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelectedCell(null);
          }}
        >
          <div className="friend-period-sheet" role="dialog" aria-modal="true">
            <div className="friend-sheet-handle" />
            <div className="friend-sheet-header">
              <div>
                <span className="friend-sheet-day">
                  {selectedCell.day} · {selectedCell.period.label}
                </span>
                <h3 className="friend-sheet-time">
                  {selectedCell.period.start} – {selectedCell.period.end}
                </h3>
              </div>
              <button
                type="button"
                className="friend-sheet-close"
                onClick={() => setSelectedCell(null)}
              >
                <X size={18} />
              </button>
            </div>

            <div className="friend-sheet-comparison-grid">
              {/* My schedule block */}
              <div className="friend-sheet-block user-side">
                <div className="friend-block-label">
                  <span className="friend-dot user-dot" />
                  <strong>My Class ({studentName})</strong>
                </div>
                {selectedCell.myClass ? (
                  <div className="friend-block-course">
                    <span className="friend-block-title">
                      {selectedCell.myClass.title || selectedCell.myClass.code}
                    </span>
                    <div className="friend-block-details">
                      <span className="friend-detail-pill">
                        {selectedCell.myClass.code}
                      </span>
                      {selectedCell.myClass.slot ? (
                        <span className="friend-detail-pill">
                          Slot {selectedCell.myClass.slot}
                        </span>
                      ) : null}
                      {selectedCell.myClass.venue ? (
                        <span className="friend-detail-pill venue">
                          <MapPin size={11} /> {selectedCell.myClass.venue}
                        </span>
                      ) : null}
                    </div>
                  </div>
                ) : (
                  <div className="friend-block-free">
                    <span>✨ Free period (No class)</span>
                  </div>
                )}
              </div>

              {/* Friend's schedule blocks (All Friends or Single) */}
              {selectedCell.mode === "all" && selectedCell.friendEntries ? (
                selectedCell.friendEntries.map(({ friend, friendClass }) => (
                  <div key={friend.id} className="friend-sheet-block friend-side">
                    <div className="friend-block-label">
                      <span
                        className="friend-dot"
                        style={{
                          backgroundColor: friend.color?.hex || "#f59e0b",
                        }}
                      />
                      <strong>{friend.name}’s Class</strong>
                    </div>
                    {friendClass ? (
                      <div className="friend-block-course">
                        <span className="friend-block-title">
                          {friendClass.title || friendClass.code}
                        </span>
                        <div className="friend-block-details">
                          <span className="friend-detail-pill">
                            {friendClass.code}
                          </span>
                          {friendClass.slot ? (
                            <span className="friend-detail-pill">
                              Slot {friendClass.slot}
                            </span>
                          ) : null}
                          {friendClass.venue ? (
                            <span className="friend-detail-pill venue">
                              <MapPin size={11} /> {friendClass.venue}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    ) : (
                      <div className="friend-block-free">
                        <span>✨ Free period (No class)</span>
                      </div>
                    )}
                  </div>
                ))
              ) : selectedCell.friend ? (
                <div className="friend-sheet-block friend-side">
                  <div className="friend-block-label">
                    <span
                      className="friend-dot"
                      style={{
                        backgroundColor:
                          selectedCell.friend.color?.hex || "#f59e0b",
                      }}
                    />
                    <strong>
                      {selectedCell.friend.name}’s Class
                    </strong>
                  </div>
                  {selectedCell.friendClass ? (
                    <div className="friend-block-course">
                      <span className="friend-block-title">
                        {selectedCell.friendClass.title ||
                          selectedCell.friendClass.code}
                      </span>
                      <div className="friend-block-details">
                        <span className="friend-detail-pill">
                          {selectedCell.friendClass.code}
                        </span>
                        {selectedCell.friendClass.slot ? (
                          <span className="friend-detail-pill">
                            Slot {selectedCell.friendClass.slot}
                          </span>
                        ) : null}
                        {selectedCell.friendClass.venue ? (
                          <span className="friend-detail-pill venue">
                            <MapPin size={11} /> {selectedCell.friendClass.venue}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  ) : (
                    <div className="friend-block-free">
                      <span>✨ Free period (No class)</span>
                    </div>
                  )}
                </div>
              ) : null}
            </div>

            {/* Verdict Banner */}
            {selectedCell.mode === "all" && selectedCell.friendEntries ? (() => {
              const myC = selectedCell.myClass;
              const freeFriends = selectedCell.friendEntries.filter(
                (e) => !e.friendClass,
              );
              const allFree = !myC && freeFriends.length === selectedCell.friendEntries.length;
              const norm = (v) => (v || "").trim().toUpperCase();
              const sameRoomMatches = myC
                ? selectedCell.friendEntries.filter(
                    ({ friendClass }) =>
                      friendClass &&
                      norm(friendClass.code) === norm(myC.code) &&
                      norm(friendClass.venue) &&
                      norm(friendClass.venue) === norm(myC.venue),
                  )
                : [];
              const verdictClass = allFree
                ? "both-free"
                : sameRoomMatches.length
                  ? "same-class"
                  : "busy";

              return (
                <div className={`friend-sheet-verdict ${verdictClass}`}>
                  {allFree ? (
                    <span>🎉 Everyone is free during this period!</span>
                  ) : sameRoomMatches.length ? (
                    <span>
                      👥 You &{" "}
                      {sameRoomMatches.map((m) => m.friend.name).join(", ")}{" "}
                      have this class together ({myC.venue})!
                    </span>
                  ) : !myC && freeFriends.length > 0 ? (
                    <span>
                      You &{" "}
                      {freeFriends.map((m) => m.friend.name).join(", ")}{" "}
                      are free right now.
                    </span>
                  ) : freeFriends.length > 0 ? (
                    <span>
                      {freeFriends.map((m) => m.friend.name).join(", ")}{" "}
                      {freeFriends.length === 1 ? "is" : "are"} free.
                    </span>
                  ) : (
                    <span>Everyone has a class during this period.</span>
                  )}
                </div>
              );
            })() : selectedCell.friend ? (() => {
              const norm = (v) => (v || "").trim().toUpperCase();
              const myC = selectedCell.myClass;
              const fC = selectedCell.friendClass;
              const sameCourse = myC && fC && norm(myC.code) === norm(fC.code);
              const myVenue = norm(myC?.venue);
              const fVenue = norm(fC?.venue);
              const sameClassRoom = Boolean(
                sameCourse && myVenue && fVenue && myVenue === fVenue,
              );
              const diffClassRoomSameCourse = Boolean(sameCourse && !sameClassRoom);

              let verdictClass = "busy";
              if (!myC && !fC) verdictClass = "both-free";
              else if (sameClassRoom) verdictClass = "same-class";

              return (
                <div className={`friend-sheet-verdict ${verdictClass}`}>
                  {!myC && !fC ? (
                    <span>🎉 Both of you are free during this period!</span>
                  ) : sameClassRoom ? (
                    <span>
                      👥 You both have this class together ({myC.venue})!
                    </span>
                  ) : diffClassRoomSameCourse ? (
                    <span>
                      {myVenue && fVenue
                        ? `Same course (${myC.code}), but different classes (${myC.venue} vs ${fC.venue}).`
                        : `Same course (${myC.code}); room details unavailable to confirm if together.`}
                    </span>
                  ) : !myC && fC ? (
                    <span>
                      You are free while {selectedCell.friend.name} has {fC.code}.
                    </span>
                  ) : myC && !fC ? (
                    <span>
                      You have {myC.code} while {selectedCell.friend.name} is free.
                    </span>
                  ) : (
                    <span>Both of you have different classes scheduled.</span>
                  )}
                </div>
              );
            })() : null}
          </div>
        </div>
      ) : null}

      {/* 7. Modal: My QR Code */}
      {showQrModal ? (
        <div
          className="modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowQrModal(false);
          }}
        >
          <div className="friend-modal-card" role="dialog" aria-modal="true">
            <button
              type="button"
              className="friend-modal-close"
              onClick={() => setShowQrModal(false)}
            >
              <X size={20} />
            </button>
            <h2 className="friend-modal-title">My Timetable QR</h2>
            <p className="friend-modal-subtitle">
              {studentName} {regNo ? `· ${regNo}` : ""} ({myClasses.length} classes)
            </p>

            {myClasses.length > 0 ? (
              <>
                <div className="friend-qr-canvas-box">
                  {qrDataUrl ? (
                    <img
                      src={qrDataUrl}
                      alt={`${studentName} timetable QR code`}
                      className="friend-qr-canvas"
                    />
                  ) : null}
                </div>

                <p className="friend-qr-instructions">
                  Have your friend scan this QR code with VITopia to instantly compare
                  schedules and identify free periods together!
                </p>

                <div className="friend-modal-actions">
                  <button
                    type="button"
                    className="friend-modal-btn primary"
                    onClick={handleCopyCode}
                  >
                    {copied ? <Check size={16} /> : <Copy size={16} />}
                    <span>{copied ? "Copied!" : "Copy Share Code"}</span>
                  </button>
                  <button
                    type="button"
                    className="friend-modal-btn secondary"
                    onClick={handleDownloadQR}
                  >
                    <Download size={16} />
                    <span>Save QR Image</span>
                  </button>
                </div>
                {qrSaveNotice ? (
                  <p className="friend-qr-save-note" role="status">
                    {qrSaveNotice}
                  </p>
                ) : null}
              </>
            ) : (
              <div className="friend-status-banner error">
                <AlertCircle size={16} />
                <span>
                  No classes synced yet. Sync your VTOP account from Profile first to
                  generate your timetable QR code.
                </span>
              </div>
            )}
          </div>
        </div>
      ) : null}

      {/* 8. Modal: Add Friends */}
      {showAddModal ? (
        <div
          className="modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              stopCamera();
              setShowAddModal(false);
            }
          }}
        >
          <div className="friend-modal-card" role="dialog" aria-modal="true">
            <button
              type="button"
              className="friend-modal-close"
              onClick={() => {
                stopCamera();
                setShowAddModal(false);
              }}
            >
              <X size={20} />
            </button>
            <h2 className="friend-modal-title">Add Friend’s Timetable</h2>
            <p className="friend-modal-subtitle">
              Scan or import your friend’s QR code to view their schedule.
            </p>

            <div className="friend-add-tabs">
              <button
                type="button"
                className={`friend-tab-toggle ${addMode === "camera" ? "active" : ""}`}
                onClick={() => {
                  setAddMode("camera");
                }}
              >
                <Camera size={15} />
                <span>Camera</span>
              </button>
              <button
                type="button"
                className={`friend-tab-toggle ${addMode === "upload" ? "active" : ""}`}
                onClick={() => {
                  stopCamera();
                  setAddMode("upload");
                }}
              >
                <Upload size={15} />
                <span>Upload</span>
              </button>
              <button
                type="button"
                className={`friend-tab-toggle ${addMode === "paste" ? "active" : ""}`}
                onClick={() => {
                  stopCamera();
                  setAddMode("paste");
                }}
              >
                <Copy size={15} />
                <span>Paste Code</span>
              </button>
            </div>

            {statusAlert ? (
              <div className={`friend-status-banner ${statusAlert.type}`}>
                <AlertCircle size={15} />
                <span>{statusAlert.text}</span>
              </div>
            ) : null}

            {/* Mode: Camera */}
            {addMode === "camera" ? (
              <div className="friend-camera-container">
                <video
                  ref={videoRef}
                  className="friend-video-preview"
                  autoPlay
                  playsInline
                  muted
                />
                <canvas ref={scanCanvasRef} style={{ display: "none" }} />
                <div className="friend-camera-overlay">
                  <div className="friend-scan-frame" />
                </div>
                {!cameraActive ? (
                  <button
                    type="button"
                    className="friend-start-cam-btn"
                    onClick={startCamera}
                  >
                    <Camera size={16} />
                    <span>Start Scanner</span>
                  </button>
                ) : (
                  <span className="friend-scan-live-text">
                    Align QR code within the frame to scan
                  </span>
                )}
              </div>
            ) : null}

            {/* Mode: Upload */}
            {addMode === "upload" ? (
              <div className="friend-upload-container">
                <label className="friend-dropzone">
                  <Upload size={32} />
                  <span>Tap to choose QR screenshot from gallery</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleFileUpload}
                    style={{ display: "none" }}
                  />
                </label>
              </div>
            ) : null}

            {/* Mode: Paste */}
            {addMode === "paste" ? (
              <div className="friend-paste-container">
                <textarea
                  className="friend-paste-input"
                  rows={4}
                  placeholder="Paste your friend's vtopia:tt:... code here"
                  value={pasteInput}
                  onChange={(e) => setPasteInput(e.target.value)}
                />
                <button
                  type="button"
                  className="friend-modal-btn primary full"
                  disabled={!pasteInput.trim()}
                  onClick={() => handleImportCode(pasteInput)}
                >
                  <UserPlus size={16} />
                  <span>Import Schedule</span>
                </button>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
