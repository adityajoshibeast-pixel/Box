import { useState } from "react";
import { Link } from "react-router-dom";
import { useUserProfile } from "../userProfile.jsx";
import AskUsModal from "./AskUsModal.jsx";

export default function TopBar({ title, backTo }) {
  const { username, requestUsernameChange } = useUserProfile();
  const [askUsOpen, setAskUsOpen] = useState(false);

  return (
    <>
      <header className="topbar">
        <div className="topbar-left">
          {username && (
            <button
              className="username-chip"
              type="button"
              onClick={requestUsernameChange}
              title="Change username"
              aria-label={`Username: ${username}. Change username`}
            >
              <span className="username-avatar" aria-hidden="true">
                {username.charAt(0).toUpperCase()}
              </span>
              <span className="username-chip-text">{username}</span>
              <span className="username-change-label">Change</span>
            </button>
          )}
          {backTo && (
            <Link to={backTo} className="back-link" aria-label="Back">
              <span aria-hidden="true">&larr;</span> Back
            </Link>
          )}
          <h1 className="topbar-title">{title}</h1>
        </div>
        <div className="topbar-actions">
          <button
            type="button"
            className="ask-us-btn"
            onClick={() => setAskUsOpen(true)}
            title="Have a question or request? Ask us directly"
          >
            Ask Us
          </button>
          <Link to="/admin" className="admin-link">
            Admin
          </Link>
        </div>
      </header>

      <AskUsModal isOpen={askUsOpen} onClose={() => setAskUsOpen(false)} />
    </>
  );
}
