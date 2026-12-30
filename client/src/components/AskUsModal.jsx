import { useEffect, useRef, useState } from "react";
import { api } from "../api.js";
import { useAccount } from "../account.jsx";

export default function AskUsModal({ isOpen, onClose }) {
  const { user } = useAccount();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [website, setWebsite] = useState(""); // honeypot
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sentSuccess, setSentSuccess] = useState(false);
  const nameInputRef = useRef(null);

  // Fill in what a signed-in visitor's account already tells us
  useEffect(() => {
    if (isOpen) {
      if (user && !name) setName(user.name);
      if (user && !email) setEmail(user.email);
      setError("");
      setSentSuccess(false);
      setTimeout(() => {
        nameInputRef.current?.focus();
      }, 50);
    }
  }, [isOpen, user]);

  // Handle Escape key to close
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");

    const trimmedName = name.trim();
    const trimmedEmail = email.trim();
    const trimmedMessage = message.trim();

    if (!trimmedName || trimmedName.length < 2) {
      setError("Please enter your name (at least 2 characters).");
      return;
    }
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/i.test(trimmedEmail)) {
      setError("Please enter a valid email address.");
      return;
    }

    if (!trimmedMessage || trimmedMessage.length < 5) {
      setError("Please write your message (at least 5 characters).");
      return;
    }

    setBusy(true);
    try {
      await api.askUs({
        name: trimmedName,
        email: trimmedEmail,
        message: trimmedMessage,
        website,
      });
      setSentSuccess(true);
      setMessage("");
    } catch (err) {
      setError(err.message || "Failed to send message. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="name-overlay ask-us-overlay" onClick={onClose} role="presentation">
      <div
        className="name-card ask-us-card"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ask-us-title"
      >
        <div className="ask-us-header">
          <div>
            <span className="ask-us-badge">Support &amp; Feedback</span>
            <h3 id="ask-us-title">Ask Us</h3>
          </div>
          <button
            type="button"
            className="ask-us-close-btn"
            onClick={onClose}
            aria-label="Close dialog"
          >
            &times;
          </button>
        </div>

        {sentSuccess ? (
          <div className="ask-us-success">
            <div className="ask-us-success-icon" aria-hidden="true">&#10003;</div>
            <h4>Message Sent!</h4>
            <p>
              Thank you, <strong>{name}</strong>. Your message has been sent directly to our team.
              We will get back to you at <strong>{email}</strong> shortly.
            </p>
            <div className="ask-us-actions">
              <button type="button" className="btn btn-primary" onClick={onClose}>
                Done
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="ask-us-form" noValidate>
            <p className="hint">
              Have a question, suggestion, or request a resource? Send us a message and we'll reply directly to your inbox.
            </p>

            {error && (
              <div className="ask-us-error" role="alert">
                {error}
              </div>
            )}

            {/* Honeypot field for bot deterrence */}
            <input
              type="text"
              name="website"
              value={website}
              onChange={(e) => setWebsite(e.target.value)}
              tabIndex={-1}
              autoComplete="off"
              className="sr-only"
              aria-hidden="true"
            />

            <div className="form-group">
              <label htmlFor="ask-us-name">Your Name</label>
              <input
                id="ask-us-name"
                ref={nameInputRef}
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Rahul Sharma"
                disabled={busy}
                maxLength={80}
                required
              />
            </div>

            <div className="form-group">
              <label htmlFor="ask-us-email">Valid Email Address</label>
              <input
                id="ask-us-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="your-name@example.com"
                disabled={busy}
                maxLength={254}
                required
              />
            </div>

            <div className="form-group">
              <label htmlFor="ask-us-message">Your Message</label>
              <textarea
                id="ask-us-message"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Type your question or message here..."
                rows={4}
                disabled={busy}
                maxLength={4000}
                required
              />
            </div>

            <div className="ask-us-actions">
              <button
                type="button"
                className="btn ask-us-cancel-btn"
                onClick={onClose}
                disabled={busy}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn btn-primary ask-us-submit-btn"
                disabled={busy}
              >
                {busy ? "Sending message…" : "Send Message"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

