// One-time sign-in that lets the automation add the blog link to video descriptions.
//
//   node scripts/youtube-auth.mjs
//
// Prints a Google sign-in link. Open it, choose the Google account that OWNS the YouTube channel and allow
// "Manage your YouTube videos". The refresh token is then saved to .env (YT_REFRESH_TOKEN) and, when the
// GitHub CLI for this site is logged in, as the GitHub secret YT_REFRESH_TOKEN. Needs YT_CLIENT_ID and
// YT_CLIENT_SECRET in .env (the OAuth client "YouTube description updater" in the Google Cloud project
// ai-trend-studios-site, account contactaitrendstudios@gmail.com).
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { ROOT } from "./lib.mjs";

const { YT_CLIENT_ID: id, YT_CLIENT_SECRET: secret } = process.env;
if (!id || !secret) { console.error("YT_CLIENT_ID / YT_CLIENT_SECRET missing in .env"); process.exit(1); }

const PORT = 8765;
const redirect = `http://127.0.0.1:${PORT}/callback`;
const url = "https://accounts.google.com/o/oauth2/v2/auth?" + new URLSearchParams({
  client_id: id, redirect_uri: redirect, response_type: "code", access_type: "offline", prompt: "consent",
  scope: "https://www.googleapis.com/auth/youtube.force-ssl",
});

function saveEnv(key, value) {
  const file = path.join(ROOT, ".env");
  const lines = (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "").split("\n").filter((l) => l && !l.startsWith(key + "="));
  fs.writeFileSync(file, [...lines, `${key}=${value}`].join("\n") + "\n", { mode: 0o600 });
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, redirect);
  if (u.pathname !== "/callback") { res.writeHead(404).end(); return; }
  const code = u.searchParams.get("code");
  if (!code) { res.end(`Sign-in cancelled: ${u.searchParams.get("error") || "no code"}`); return; }
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code, client_id: id, client_secret: secret, redirect_uri: redirect, grant_type: "authorization_code" }),
  });
  const tok = await r.json();
  if (!tok.refresh_token) { res.end("No refresh token received: " + JSON.stringify(tok.error || tok)); console.error(tok); process.exit(1); }
  // Which channel did we get?
  const ch = await (await fetch("https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true", { headers: { Authorization: `Bearer ${tok.access_token}` } })).json();
  const channel = ch.items?.[0];
  // Only keep the token for the right channel (an owner account can have several channels / brand accounts)
  const want = process.env.YT_CHANNEL_ID;
  if (want && channel?.id !== want) {
    const wrong = `That sign-in is for "${channel?.snippet?.title || "?"}" (${channel?.id || "?"}), not the AI Trend Studios channel (${want}). Nothing was saved. Run again and pick the AI Trend Studios channel.`;
    await fetch("https://oauth2.googleapis.com/revoke?token=" + encodeURIComponent(tok.refresh_token), { method: "POST" }).catch(() => {});
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(`<p style="font:18px system-ui;padding:40px">❌ ${wrong}</p>`);
    console.log(wrong); return; // keep waiting for the right channel
  }
  saveEnv("YT_REFRESH_TOKEN", tok.refresh_token);
  let gh = "not saved to GitHub (run: gh secret set YT_REFRESH_TOKEN)";
  try {
    execFileSync(`${process.env.HOME}/.local/bin/gh`, ["secret", "set", "YT_REFRESH_TOKEN"], {
      input: tok.refresh_token, cwd: ROOT, env: { ...process.env, GH_CONFIG_DIR: `${process.env.HOME}/.config/gh-aitrendstudios` },
    });
    gh = "saved as GitHub secret YT_REFRESH_TOKEN";
  } catch {}
  const msg = `Signed in for channel: ${channel?.snippet?.title || "?"} (${channel?.id || "?"}). Token saved to .env, ${gh}.`;
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(`<p style="font:18px system-ui;padding:40px">✅ ${msg}<br>You can close this tab.</p>`);
  console.log(msg);
  server.close();
});
server.listen(PORT, "127.0.0.1", () => console.log("Open this link and sign in with the channel owner account:\n" + url));
