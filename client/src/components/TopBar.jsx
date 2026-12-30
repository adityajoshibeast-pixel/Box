import { useState } from "react";
import { Link } from "react-router-dom";
import { useAccount } from "../account.jsx";
import AskUsModal from "./AskUsModal.jsx";

export default function TopBar({ title, backTo }) {
  const { user, ready, openLogin, signOut } = useAccount();
  const [askUsOpen, setAskUsOpen] = useState(false);

  return (
    <>
      <header className="topbar">
        <div className="topbar-left">
          {user && (
            <div className="account-chip" title={user.email}>
              <span className="account-avatar" aria-hidden="true">
                {user.name.charAt(0).toUpperCase()}
              </span>
              <span className="account-chip-text">{user.name}</span>
              <button type="button" className="account-chip-action" onClick={signOut}>
                Sign out
              </button>
            </div>
          )}
          {ready && !user && (
            <button
              type="button"
              className="account-chip account-chip-signin"
              onClick={() => openLogin()}
            >
              Sign in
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
