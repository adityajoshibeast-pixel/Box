import { useEffect, useRef, useState } from "react";
import { api } from "../api.js";

let googleScript = null;

// Google's sign-in script is only fetched when the sign-in window opens.
function loadGoogle() {
  googleScript ||= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.onload = () =>
      window.google?.accounts?.id ? resolve(window.google.accounts.id) : reject(new Error("blocked"));
    script.onerror = () => reject(new Error("blocked"));
    document.head.appendChild(script);
  }).catch((err) => {
    googleScript = null;
    throw err;
  });
  return googleScript;
}

export default function LoginModal({ googleClientId, emailSignIn, onSignedIn, onClose }) {
  const [step, setStep] = useState("start"); // start | code
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [googleFailed, setGoogleFailed] = useState(false);
  const googleButtonRef = useRef(null);
  const cardRef = useRef(null);
  const signedInRef = useRef(onSignedIn);
  signedInRef.current = onSignedIn;

  // Runs one request at a time and shows its error, if any, in the window.
  const run = async (work) => {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    cardRef.current?.focus();
    const onKeyDown = (event) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  useEffect(() => {
    if (!googleClientId || step !== "start") return undefined;
    let active = true;
    loadGoogle()
      .then((google) => {
        const holder = googleButtonRef.current;
        if (!active || !holder) return;
        google.initialize({
          client_id: googleClientId,
          callback: ({ credential }) =>
            run(async () => signedInRef.current((await api.signInWithGoogle(credential)).user)),
        });
        holder.replaceChildren();
        google.renderButton(holder, {
          theme: "outline",
          size: "large",
          text: "continue_with",
          width: Math.min(360, Math.max(200, holder.clientWidth)),
        });
      })
      .catch(() => active && setGoogleFailed(true));
    return () => {
      active = false;
    };
  }, [googleClientId, step]);

  const sendCode = (event) => {
    event.preventDefault();
    run(async () => {
      await api.startEmailSignIn(name, email);
      setCode("");
      setStep("code");
    });
  };

  const checkCode = (event) => {
    event.preventDefault();
    run(async () => signedInRef.current((await api.finishEmailSignIn(email, code)).user));
  };

  return (
    <div className="account-gate account-gate-modal" onClick={onClose}>
      <div
        ref={cardRef}
        className="account-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="login-title"
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
      >
        <button type="button" className="account-close" onClick={onClose} aria-label="Close">
          &times;
        </button>
        <p className="account-eyebrow">Keep In Box</p>

        {step === "start" ? (
          <>
            <h1 id="login-title">Sign in to download</h1>
            <p className="account-copy">You can browse without an account. Downloading files needs one.</p>

            {googleClientId && !googleFailed && (
              <div className="account-google" ref={googleButtonRef} />
            )}
            {googleFailed && (
              <p className="account-copy" role="status">
                Google sign-in could not load in this browser.
                {emailSignIn && " Please use your email instead."}
              </p>
            )}
            {googleClientId && emailSignIn && (
              <p className="account-divider">
                <span>or use your email</span>
              </p>
            )}
            {!googleClientId && !emailSignIn && (
              <p className="slip-error" role="alert">
                Sign-in is not available right now. Please try again later.
              </p>
            )}

            {emailSignIn && (
              <form onSubmit={sendCode}>
                <label htmlFor="login-name">Your name</label>
                <input
                  id="login-name"
                  type="text"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  minLength={2}
                  maxLength={80}
                  autoComplete="name"
                  required
                />
                <label htmlFor="login-email">Email address</label>
                <input
                  id="login-email"
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  maxLength={254}
                  autoComplete="email"
                  required
                />
                <button className="btn btn-primary account-submit" type="submit" disabled={busy}>
                  {busy ? "Please wait…" : "Email me a code"}
                </button>
              </form>
            )}
          </>
        ) : (
          <form onSubmit={checkCode}>
            <h1 id="login-title">Check your email</h1>
            <p className="account-copy">
              We sent a 6-digit code to <strong>{email}</strong>. If you don't see it, look in spam.
            </p>
            <label htmlFor="login-code">6-digit code</label>
            <input
              id="login-code"
              className="account-code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
              autoFocus
              required
            />
            <button
              className="btn btn-primary account-submit"
              type="submit"
              disabled={busy || code.length !== 6}
            >
              {busy ? "Checking…" : "Sign in"}
            </button>
            <button
              className="account-link"
              type="button"
              onClick={() => {
                setError("");
                setStep("start");
              }}
            >
              Change email or send a new code
            </button>
          </form>
        )}

        {error && (
          <p className="slip-error account-error" role="alert">
            {error}
          </p>
        )}
        {step === "start" && (
          <p className="account-note">
            When you download a file, your name and email are shared with the site owner.
          </p>
        )}
      </div>
    </div>
  );
}
