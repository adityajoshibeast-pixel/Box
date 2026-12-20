import { useRef, useState } from "react";

function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

// Our own video player. The <video> element itself carries no `controls`
// attribute at all, so the browser draws none of its own UI on top of it -
// no play bar, no "..." overflow menu, no download icon, nothing to send to
// AirPlay/Cast. We still use a real <video> (not a canvas) for the actual
// decoding, because that is what stays smooth and battery-friendly on a
// phone; only the controls on top are ours.
export default function VideoPlayer({ src, title, onReady, onError }) {
  const videoRef = useRef(null);
  const wrapRef = useRef(null);
  const retriesRef = useRef(0);
  const [playing, setPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [muted, setMuted] = useState(false);
  const [status, setStatus] = useState("loading"); // loading | ready | error
  // A mobile connection can drop a single segment fetch without the file
  // itself being broken, so the first failure gets one silent retry (a fresh
  // `load()`) before we tell the person it could not play at all.
  const MAX_RETRIES = 2;

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused || video.ended) {
      video.play().catch(() => {});
    } else {
      video.pause();
    }
  };

  const handleSeek = (event) => {
    const video = videoRef.current;
    const value = Number(event.target.value);
    if (!video || !Number.isFinite(value)) return;
    video.currentTime = value;
    setCurrentTime(value);
  };

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
    setMuted(video.muted);
  };

  const toggleFullscreen = () => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    if (document.fullscreenElement) {
      document.exitFullscreen?.();
    } else {
      wrap.requestFullscreen?.();
    }
  };

  if (status === "error") {
    return (
      <div className="viewer-media-error-wrap">
        <p className="viewer-media-error" role="alert">
          The video could not play here. Try downloading it, or retry if your connection is weak.
        </p>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => {
            retriesRef.current = 0;
            setStatus("loading");
            videoRef.current?.load();
          }}
        >
          Retry
        </button>
      </div>
    );
  }

  return (
    <div className="video-player-wrap" ref={wrapRef}>
      <div className="video-player-stage">
        <video
          ref={videoRef}
          className="video-player"
          src={src}
          title={title}
          playsInline
          preload="metadata"
          onContextMenu={(event) => event.preventDefault()}
          onClick={togglePlay}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
          onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
          onLoadedMetadata={(event) => {
            setDuration(event.currentTarget.duration || 0);
            setStatus("ready");
            onReady?.();
          }}
          onError={(event) => {
            const mediaError = event.currentTarget.error;
            console.warn(
              "Video failed to load",
              mediaError ? { code: mediaError.code, message: mediaError.message } : "unknown error"
            );
            if (retriesRef.current < MAX_RETRIES) {
              retriesRef.current += 1;
              const video = event.currentTarget;
              window.setTimeout(() => video.load(), 600);
              return;
            }
            setStatus("error");
            onError?.();
          }}
        >
          Your browser does not support HTML video.
        </video>

        {status === "loading" && (
          <div className="pdf-loading-card video-loading-card" role="status">
            <span className="pdf-loading-spinner" aria-hidden="true" />
            Video is loading…
          </div>
        )}

        {status === "ready" && !playing && (
          <button
            type="button"
            className="video-center-play"
            onClick={togglePlay}
            aria-label="Play"
          >
            <PlayIcon size={26} />
          </button>
        )}
      </div>

      {status === "ready" && (
        <div className="video-controls">
          <button
            type="button"
            className="video-ctrl-btn"
            onClick={togglePlay}
            aria-label={playing ? "Pause" : "Play"}
          >
            {playing ? <PauseIcon /> : <PlayIcon />}
          </button>
          <span className="video-time">{formatTime(currentTime)}</span>
          <input
            type="range"
            className="video-seek"
            min={0}
            max={duration || 0}
            step="any"
            value={Math.min(currentTime, duration || 0)}
            onChange={handleSeek}
            aria-label="Seek"
          />
          <span className="video-time">{formatTime(duration)}</span>
          <button
            type="button"
            className="video-ctrl-btn"
            onClick={toggleMute}
            aria-label={muted ? "Unmute" : "Mute"}
          >
            {muted ? <MuteIcon /> : <VolumeIcon />}
          </button>
          <button
            type="button"
            className="video-ctrl-btn"
            onClick={toggleFullscreen}
            aria-label="Fullscreen"
          >
            <FullscreenIcon />
          </button>
        </div>
      )}
    </div>
  );
}

function PlayIcon({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M8 5v14l11-7z" />
    </svg>
  );
}

function PauseIcon({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M7 5h4v14H7zM13 5h4v14h-4z" />
    </svg>
  );
}

function VolumeIcon({ size = 18 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4 9v6h4l5 4V5L8 9H4Z" />
      <path d="M16.5 8.5a5 5 0 0 1 0 7" />
    </svg>
  );
}

function MuteIcon({ size = 18 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4 9v6h4l5 4V5L8 9H4Z" />
      <path d="m15 9 5 6M20 9l-5 6" />
    </svg>
  );
}

function FullscreenIcon({ size = 16 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M8 4H4v4M16 4h4v4M8 20H4v-4M16 20h4v-4" />
    </svg>
  );
}
