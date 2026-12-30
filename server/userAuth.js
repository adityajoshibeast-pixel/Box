// Visitor accounts: "Continue with Google" or a one-time code sent by email.
// Either way the visitor ends up with a signed, HTTP-only cookie holding their
// name and email. Downloads need that cookie; browsing does not.
const crypto = require("crypto");
const jwt = require("jsonwebtoken");

const USER_COOKIE = "kib_user";
const SESSION_DAYS = 30;
const SECRET = process.env.JWT_SECRET || "dev-secret-change-me";

const userCookieOpts = {
  httpOnly: true,
  sameSite: "lax",
  secure: process.env.NODE_ENV === "production",
  path: "/",
  maxAge: SESSION_DAYS * 24 * 60 * 60 * 1000,
};

function cleanName(value) {
  return String(value || "")
    .replace(/[\u0000-\u001f\u007f<>]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

function cleanEmail(value) {
  const email = String(value || "").trim().toLowerCase();
  return email.length <= 254 && /^[^\s@<>,;:"]+@[^\s@<>,;:"]+\.[^\s@<>,;:"]{2,}$/.test(email)
    ? email
    : "";
}

// ---------- Session ----------

// `role: "user"` keeps these tokens useless on admin routes, which insist on
// `role: "admin"`, and the check below rejects admin tokens in turn.
function createUserToken({ name, email, method }) {
  return jwt.sign({ role: "user", name, email, method }, SECRET, {
    expiresIn: `${SESSION_DAYS}d`,
  });
}

function readUser(req) {
  const token = req.cookies?.[USER_COOKIE];
  if (!token) return null;
  try {
    const payload = jwt.verify(token, SECRET, { algorithms: ["HS256"] });
    if (payload.role !== "user" || !payload.email) return null;
    return { name: payload.name, email: payload.email, method: payload.method };
  } catch {
    return null;
  }
}

// ---------- Google ----------

const GOOGLE_CERTS_URL = "https://www.googleapis.com/oauth2/v3/certs";
let googleKeys = { byId: new Map(), fetchedAt: 0 };

function googleClientId() {
  return String(process.env.GOOGLE_CLIENT_ID || "").trim();
}

async function googlePublicKey(kid) {
  const age = Date.now() - googleKeys.fetchedAt;
  const known = googleKeys.byId.get(kid);
  if (known && age < 60 * 60 * 1000) return known;
  // An unknown key id may just mean Google rotated its keys, but do not let
  // made-up ids trigger a fetch each.
  if (known || age > 60 * 1000) {
    const response = await fetch(GOOGLE_CERTS_URL, { signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error(`Google keys unavailable (${response.status})`);
    const { keys } = await response.json();
    googleKeys = {
      byId: new Map(
        keys.map((jwk) => [jwk.kid, crypto.createPublicKey({ key: jwk, format: "jwk" })])
      ),
      fetchedAt: Date.now(),
    };
  }
  return googleKeys.byId.get(kid) || null;
}

// Checks the ID token Google gave the browser and returns who it is for, or
// null when the token is not a genuine, current one issued for this site.
async function verifyGoogleCredential(credential) {
  const audience = googleClientId();
  if (!audience || typeof credential !== "string" || credential.length > 5000) return null;
  const kid = jwt.decode(credential, { complete: true })?.header?.kid;
  if (!kid) return null;
  const key = await googlePublicKey(kid);
  if (!key) return null;
  let payload;
  try {
    payload = jwt.verify(credential, key, {
      algorithms: ["RS256"],
      audience,
      issuer: ["https://accounts.google.com", "accounts.google.com"],
      clockTolerance: 30,
    });
  } catch {
    return null;
  }
  const email = cleanEmail(payload.email);
  if (!email || payload.email_verified !== true) return null;
  return { name: cleanName(payload.name) || email, email, method: "google" };
}

// ---------- Email codes ----------

function newLoginCode() {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
}

// Only this keyed hash is stored, tied to the address it was sent to.
function hashLoginCode(email, code) {
  return crypto.createHmac("sha256", SECRET).update(`${email}:${code}`).digest("hex");
}

module.exports = {
  USER_COOKIE,
  userCookieOpts,
  cleanName,
  cleanEmail,
  createUserToken,
  readUser,
  googleClientId,
  verifyGoogleCredential,
  newLoginCode,
  hashLoginCode,
};
