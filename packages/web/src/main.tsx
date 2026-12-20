import { domMax, LazyMotion, MotionConfig } from "motion/react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { LOGIN, login, ready } from "./auth/session";
import { startTelemetry } from "./telemetry";
import { Consent } from "./auth/Consent";
import { Login } from "./auth/Login";
import { CONSENT } from "./routes";
import { getLocale } from "./paraglide/runtime";

const root = document.getElementById("root");
document.documentElement.lang = getLocale();

// /login, /claim and /consent are the authorization server's pages and render
// with no token. Login and claim, when they finish, either return to the
// /oauth/authorize URL that sent the user here or start a fresh authorization
// for the home page, or for the page the login names (the desktop app's first
// run); consent hands the browser to the third-party client.
const onAuthPage = location.pathname === LOGIN || location.pathname === "/claim";
const afterLogin = (next = "/") => {
  const back = new URLSearchParams(location.search).get("return");
  if (back?.startsWith("/oauth/authorize")) location.replace(back);
  else void login(next);
};

const render = (node: React.ReactNode) =>
  root &&
  createRoot(root).render(
    <StrictMode>
      {/* Features load synchronously: an `animate` prop that changes before an
          async bundle lands is never applied (motion treats the first pass
          after loading as the initial render and skips it). */}
      <LazyMotion strict features={domMax}>
        <MotionConfig reducedMotion="user">{node}</MotionConfig>
      </LazyMotion>
    </StrictMode>,
  );

if (onAuthPage) render(<Login onDone={afterLogin} />);
else if (location.pathname === CONSENT) render(<Consent />);
else
  void ready().then((path) => {
    if (location.pathname + location.search !== path) history.replaceState(null, "", path);
    render(<App />);
    void startTelemetry();
  });
