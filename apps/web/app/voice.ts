import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { locationError, type Turn } from "./common";

const subscribe = () => () => {};
const supported = () =>
  typeof window.speechSynthesis?.speak === "function" &&
  typeof window.SpeechSynthesisUtterance === "function";
const seconds = 30;
const limit = 5 * 1024 * 1024;

function encode(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.readAsDataURL(blob);
  });
}

export function useVoice(
  active: boolean,
  last: Turn | undefined,
  insert: (text: string) => void,
) {
  const [phase, setPhase] = useState<
    "idle" | "permission" | "recording" | "transcribing"
  >("idle");
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState("");
  const [speak, setSpeak] = useState(false);
  const available = useSyncExternalStore(subscribe, supported, () => false);
  const current = useRef<{
    controller: AbortController;
    recorder?: MediaRecorder;
  } | null>(null);
  const pending = useRef<string | undefined>(undefined);

  // Only speak a turn observed in progress. Never replay restored conversation history.
  useEffect(() => {
    if (!available || !speak || !active) return;
    if (last && !last.complete && !last.system) {
      if (pending.current !== last.id) window.speechSynthesis.cancel();
      pending.current = last.id;
    } else if (last?.complete && pending.current === last.id) {
      pending.current = undefined;
      const utterance = new SpeechSynthesisUtterance(last.reply);
      utterance.lang = "en-IN";
      window.speechSynthesis.speak(utterance);
    }
  }, [last, available, speak, active]);
  useEffect(() => {
    if (!active || !speak || !available) return;
    return () => {
      pending.current = undefined;
      window.speechSynthesis.cancel();
    };
  }, [active, speak, available]);

  useEffect(() => {
    if (!active) return;
    const abort = () => current.current?.controller.abort();
    window.addEventListener("pagehide", abort);
    return () => {
      window.removeEventListener("pagehide", abort);
      abort();
    };
  }, [active]);

  async function record() {
    if (current.current) {
      const rec = current.current.recorder;
      if (rec?.state === "recording") rec.stop();
      else current.current.controller.abort();
      return;
    }
    setError("");
    if (
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      setError(
        "Recording is unavailable. Use HTTPS and a browser with microphone support, or type your message.",
      );
      return;
    }
    const mediaType = ["audio/webm;codecs=opus", "audio/mp4"].find((t) =>
      MediaRecorder.isTypeSupported(t),
    );
    if (!mediaType) {
      setError(
        "This browser can’t record a supported format. Please type your message.",
      );
      return;
    }
    if (speak && available) window.speechSynthesis.cancel();
    const controller = new AbortController();
    const { signal } = controller;
    current.current = { controller };
    setElapsed(0);
    setPhase("permission");
    let stream: MediaStream | undefined;
    let timer: number | undefined, timeout: number | undefined;
    const release = () => {
      window.clearInterval(timer);
      window.clearTimeout(timeout);
      stream?.getTracks().forEach((track) => track.stop());
      stream = undefined;
    };
    signal.addEventListener(
      "abort",
      () => {
        release();
        current.current = null;
        setPhase("idle");
      },
      { once: true },
    );
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
      if (signal.aborted) {
        release();
        return;
      }
      const recorder = new MediaRecorder(stream, {
        mimeType: mediaType,
        audioBitsPerSecond: 64000,
      });
      current.current = { controller, recorder };
      const parts: Blob[] = [];
      let size = 0;
      recorder.ondataavailable = (e) => {
        if (signal.aborted || !e.data.size) return;
        size += e.data.size;
        if (size > limit) {
          setError("Recording exceeds 5 MB. Try a shorter message.");
          controller.abort();
        } else parts.push(e.data);
      };
      recorder.onerror = () => {
        if (signal.aborted) return;
        setError("Recording failed. Check your microphone and try again.");
        controller.abort();
      };
      recorder.onstop = async () => {
        release();
        if (signal.aborted) return;
        setPhase("transcribing");
        try {
          if (!size) {
            setError("No audio recorded. Please try again.");
            return;
          }
          const audio = await encode(new Blob(parts, { type: mediaType }));
          const res = await fetch("/api/voice/transcribe", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ audio, mediaType }),
            signal,
          });
          const data = await res.json();
          if (signal.aborted) return;
          if (data.code === locationError) {
            window.dispatchEvent(new Event(locationError));
            return;
          }
          if (
            res.ok &&
            typeof data.transcript === "string" &&
            data.transcript.trim()
          ) {
            insert(data.transcript.trim());
          } else if (data.code === "NO_SPEECH" || res.ok) {
            setError("No speech detected. Please record again.");
          } else if (res.status === 429 || data.code === "MODEL_LIMIT") {
            setError("Voice limit reached. Type your message or try later.");
          } else
            setError(
              "Couldn’t transcribe the recording. Try again or type your message.",
            );
        } catch {
          if (!signal.aborted)
            setError("Transcription failed. Try again or type your message.");
        } finally {
          controller.abort();
        }
      };
      recorder.start(1000);
      setPhase("recording");
      const began = Date.now();
      timer = window.setInterval(
        () =>
          setElapsed(
            Math.min(seconds, Math.floor((Date.now() - began) / 1000)),
          ),
        250,
      );
      timeout = window.setTimeout(() => {
        if (recorder.state === "recording") recorder.stop();
      }, seconds * 1000);
    } catch (e) {
      if (signal.aborted) return;
      setError(
        e instanceof Error && e.name === "NotAllowedError"
          ? "Microphone access denied. Allow it in browser settings or type your message."
          : "Microphone unavailable. Check your device or type your message.",
      );
      controller.abort();
    }
  }
  return { record, phase, elapsed, error, speak, setSpeak, available };
}
