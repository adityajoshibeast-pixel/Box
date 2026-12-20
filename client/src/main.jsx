import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { Analytics } from "@vercel/analytics/react";
import App from "./App.jsx";
import "./index.css";

// A tab left open across a deploy still points at the previous build's page
// files, which no longer exist. When loading one fails, reload once to pick
// up the current build instead of leaving the visitor on a dead page.
window.addEventListener("vite:preloadError", (event) => {
  const KEY = "kib_reloaded_for_update";
  const last = Number(sessionStorage.getItem(KEY)) || 0;
  if (Date.now() - last < 60_000) return; // already tried; do not loop
  sessionStorage.setItem(KEY, String(Date.now()));
  event.preventDefault();
  window.location.reload();
});

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
    <Analytics />
  </React.StrictMode>
);
