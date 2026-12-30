import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Routes, Route, Link, useLocation } from "react-router-dom";
import UpdateSignup from "./components/UpdateSignup.jsx";
import { api } from "./api.js";
import { AccountContext } from "./account.jsx";
import { ViewerChromeContext } from "./viewerChrome.jsx";
import { whenIdle } from "./itemData.js";

// Keep the first download focused on the public entry screen. Each page is
// fetched only when it is visited, so the admin tools and file viewer never
// delay a visitor opening the menu.
const ViewerHome = lazy(() => import("./pages/ViewerHome.jsx"));
const ViewerSection = lazy(() => import("./pages/ViewerSection.jsx"));
const ViewerSubsection = lazy(() => import("./pages/ViewerSubsection.jsx"));
const ItemViewer = lazy(() => import("./pages/ItemViewer.jsx"));
const AdminLogin = lazy(() => import("./pages/AdminLogin.jsx"));
const AdminDashboard = lazy(() => import("./pages/AdminDashboard.jsx"));
const VideoSchedule = lazy(() => import("./pages/VideoSchedule.jsx"));
const Unsubscribe = lazy(() => import("./pages/Unsubscribe.jsx"));
const LoginModal = lazy(() => import("./components/LoginModal.jsx"));

export default function App() {
  const location = useLocation();
  const isAdmin = location.pathname.startsWith("/admin");
  const isUnsubscribe = location.pathname === "/unsubscribe";
  const [account, setAccount] = useState({ user: null, ready: false });
  const [loginOpen, setLoginOpen] = useState(false);
  const afterLogin = useRef(null);
  const [hideSignup, setHideSignup] = useState(false);

  // Once the first screen is up and the browser is idle, fetch the code for
  // the other visitor pages (a few KB each) so moving between them never
  // waits on the network. The admin tools stay out of this.
  useEffect(() => {
    if (isAdmin) return undefined;
    return whenIdle(() => {
      import("./pages/ViewerHome.jsx").catch(() => {});
      import("./pages/ViewerSection.jsx").catch(() => {});
      import("./pages/ViewerSubsection.jsx").catch(() => {});
      import("./pages/ItemViewer.jsx").catch(() => {});
    });
  }, [isAdmin]);

  const refreshAccount = useCallback(
    () =>
      api
        .getAccount()
        .then((data) => setAccount({ ...data, ready: true }))
        .catch(() => {}),
    []
  );

  useEffect(() => {
    if (isAdmin) return;
    refreshAccount();
    // Names typed into the old username screens are no longer used.
    try {
      localStorage.removeItem("resource_navigator_username");
      localStorage.removeItem("viewer_name");
    } catch {
      // Storage can be blocked; nothing depends on it.
    }
  }, [isAdmin, refreshAccount]);

  const openLogin = useCallback(
    (onSuccess) => {
      afterLogin.current = typeof onSuccess === "function" ? onSuccess : null;
      // Asked again so an expired session or a failed first check is caught.
      refreshAccount().then(() => setLoginOpen(true));
    },
    [refreshAccount]
  );

  const closeLogin = useCallback(() => {
    afterLogin.current = null;
    setLoginOpen(false);
  }, []);

  const signedIn = (user) => {
    const next = afterLogin.current;
    closeLogin();
    setAccount((current) => ({ ...current, user, ready: true }));
    next?.();
  };

  const signOut = () =>
    api
      .signOut()
      .then(() => setAccount((current) => ({ ...current, user: null })))
      .catch(() => {});

  return (
    <AccountContext.Provider
      value={{ user: account.user, ready: account.ready, openLogin, signOut }}
    >
      <ViewerChromeContext.Provider value={{ setHideSignup }}>
        <div className="app">
          <Suspense fallback={<PageLoading />}>
            <Routes>
              <Route path="/" element={<ViewerHome />} />
              <Route path="/s/:sectionId" element={<ViewerSection />} />
              <Route path="/s/:sectionId/ss/:subsectionId" element={<ViewerSubsection />} />
              <Route path="/item/:itemId" element={<ItemViewer />} />
              <Route path="/admin/login" element={<AdminLogin />} />
              <Route path="/admin" element={<AdminDashboard />} />
              <Route path="/admin/schedule" element={<VideoSchedule />} />
              <Route path="/unsubscribe" element={<Unsubscribe />} />
              <Route path="*" element={<NotFound />} />
            </Routes>
          </Suspense>
          {!isAdmin && !isUnsubscribe && !hideSignup && <UpdateSignup />}
          {loginOpen && (
            <Suspense fallback={null}>
              <LoginModal
                googleClientId={account.googleClientId}
                emailSignIn={account.emailSignIn}
                onSignedIn={signedIn}
                onClose={closeLogin}
              />
            </Suspense>
          )}
        </div>
      </ViewerChromeContext.Provider>
    </AccountContext.Provider>
  );
}

function PageLoading() {
  return <div className="page"><p className="hint">Loading…</p></div>;
}

function NotFound() {
  return (
    <div className="page">
      <p>Page not found.</p>
      <Link to="/">Go home</Link>
    </div>
  );
}
