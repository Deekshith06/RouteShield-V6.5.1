/**
 * V5 Optional Offline Voice Assistance & Safe Maneuver Speech Scheduler.
 *
 * Security & Honesty Contract:
 * - Never assumes Web Speech `SpeechRecognition` runs offline; marks it `requiresOnlineOrOsModel`.
 * - Inspects `speechSynthesis.getVoices()` and checks `localService` attribute honestly.
 * - Uses Push-to-Talk to prevent background mic capture & battery drain.
 * - Critical maneuver announcements pre-empt optional conversational speech replies.
 */

export interface OfflineVoiceCapabilities {
  speechSynthesisSupported: boolean;
  localTtsVoicesCount: number;
  speechRecognitionPresent: boolean;
  browserSttGuaranteedOffline: false;
  offlineLocalVoiceAvailable: boolean;
  capabilityNote: string;
}

export function inspectOfflineVoiceCapabilities(): OfflineVoiceCapabilities {
  const ttsSupported =
    typeof window !== "undefined" &&
    "speechSynthesis" in window &&
    typeof SpeechSynthesisUtterance !== "undefined";
  let localCount = 0;
  if (ttsSupported) {
    try {
      const voices = window.speechSynthesis.getVoices();
      localCount = voices.filter((v) => v.localService).length;
    } catch {
      localCount = 0;
    }
  }
  const sttPresent =
    typeof window !== "undefined" &&
    Boolean(
      (window as unknown as Record<string, unknown>).SpeechRecognition ||
        (window as unknown as Record<string, unknown>).webkitSpeechRecognition,
    );

  const note = !ttsSupported
    ? "Text-to-speech unavailable in this browser runtime; visual guidance active."
    : localCount > 0
      ? `${localCount} OS-local speech voice(s) detected for TTS. Push-to-talk browser STT may require connectivity unless an on-device Vosk/whisper.cpp runtime is installed on Android/desktop.`
      : "System speech synthesis present; local offline voice status unconfirmed by browser until voices populate.";

  return {
    speechSynthesisSupported: ttsSupported,
    localTtsVoicesCount: localCount,
    speechRecognitionPresent: sttPresent,
    browserSttGuaranteedOffline: false,
    offlineLocalVoiceAvailable: ttsSupported && localCount > 0,
    capabilityNote: note,
  };
}

let activeManeuverLockUntilMs = 0;

export function speakManeuverPriority(text: string, lang = "en-IN"): boolean {
  activeManeuverLockUntilMs = Date.now() + 2800;
  return speakSafely(text, lang, true);
}

export function speakAssistantReplyIfIdle(text: string, lang = "en-IN"): boolean {
  if (Date.now() < activeManeuverLockUntilMs) {
    // Critical navigation guidance owns audio focus; never interrupt a turn warning
    return false;
  }
  return speakSafely(text, lang, false);
}

function speakSafely(text: string, lang: string, cancelPrior: boolean): boolean {
  try {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return false;
    const synth = window.speechSynthesis;
    if (!synth || typeof SpeechSynthesisUtterance === "undefined") return false;
    const isOffline = typeof navigator !== "undefined" && navigator.onLine === false;
    const voices = typeof synth.getVoices === "function" ? synth.getVoices() : [];
    const localVoice =
      voices.find((v) => v.localService && v.lang.toLowerCase().startsWith(lang.slice(0, 2).toLowerCase())) ??
      voices.find((v) => v.localService);
    if (isOffline && !localVoice) {
      return false;
    }
    if (cancelPrior) synth.cancel();
    const clean = text.replace(/[*_`#]/g, " ").slice(0, 320);
    const u = new SpeechSynthesisUtterance(clean);
    u.lang = lang;
    if (localVoice) u.voice = localVoice;
    u.rate = 1.0;
    synth.speak(u);
    return true;
  } catch {
    return false;
  }
}

export interface PushToTalkSession {
  stop: () => void;
}

export function startPushToTalkRecognition(
  onTranscript: (text: string) => void,
  onError: (msg: string) => void,
  lang = "en-IN",
  onEnd: () => void = () => {},
): PushToTalkSession | null {
  if (typeof window === "undefined") {
    onError("Voice recognition unavailable outside browser.");
    return null;
  }
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    onError("Browser speech-to-text requires online or OS speech services; use Android Vosk companion or text chips offline.");
    return null;
  }
  const w = window as unknown as Record<string, unknown>;
  const Ctor = (w.SpeechRecognition || w.webkitSpeechRecognition) as
    | (new () => {
        lang: string;
        interimResults: boolean;
        maxAlternatives: number;
        onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
        onerror: ((ev: { error?: string }) => void) | null;
        onend: (() => void) | null;
        abort?: () => void;
        start: () => void;
        stop: () => void;
      })
    | undefined;
  if (!Ctor) {
    onError("Browser voice input unsupported here; type your query or use quick chips.");
    return null;
  }
  try {
    const rec = new Ctor();
    rec.lang = lang;
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    let active = true;
    let permission: PermissionStatus | undefined;
    const finish = () => {
      if (!active) return;
      active = false;
      permission?.removeEventListener("change", checkPermission);
      window.removeEventListener?.("offline", stop);
      rec.onresult = null; rec.onerror = null; rec.onend = null;
      onEnd();
    };
    const stop = () => {
      if (!active) return;
      finish();
      try { if (rec.abort) rec.abort(); else rec.stop(); } catch { /* already stopped */ }
    };
    const checkPermission = () => {
      if (active && permission?.state === "denied") {
        stop();
        onError("Microphone permission revoked; use text input.");
      }
    };
    rec.onend = finish;
    rec.onresult = (ev) => {
      if (!active) return;
      const spoken = ev.results?.[0]?.[0]?.transcript?.trim();
      if (spoken) onTranscript(spoken);
    };
    rec.onerror = (ev) => {
      if (!active) return;
      const code = ev?.error || "unavailable";
      onError(
        code === "network"
          ? "Browser speech-to-text requires connectivity (use Android companion Vosk/whisper.cpp or text search offline)."
          : `Voice input ended (${code}).`,
      );
      finish();
    };
    try { rec.start(); } catch (error) { finish(); throw error; }
    if (active) {
      window.addEventListener?.("offline", stop);
      // Engines without microphone permission querying use recognition errors as fallback.
      if (typeof navigator !== "undefined" && navigator.permissions?.query) {
        void navigator.permissions.query({ name: "microphone" as PermissionName }).then((status) => {
          if (!active) return;
          permission = status;
          status.addEventListener("change", checkPermission);
          checkPermission();
        }).catch(() => {});
      }
    }
    return { stop };
  } catch {
    onError("Unable to start voice capture.");
    return null;
  }
}
