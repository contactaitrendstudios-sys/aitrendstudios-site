// Video transcripts through Supadata (https://supadata.ai), which reads YouTube's captions for us.
// YouTube blocks caption requests from GitHub's servers, so a free transcript service is used instead.
//
// Needs SUPADATA_API_KEY (GitHub → Settings → Secrets → Actions). Free plan: 100 transcripts a month.
// To save credits:
//   • a transcript that was found is saved in cache/transcripts/<videoId>.txt and never fetched again
//   • a video without captions yet is asked again at most once an hour (cache/transcript-attempts.json)
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "./lib.mjs";

const CACHE = path.join(ROOT, "cache/transcripts");
const ATTEMPTS = path.join(ROOT, "cache/transcript-attempts.json");
export const RETRY_MINUTES = 60;

const readAttempts = () => { try { return JSON.parse(fs.readFileSync(ATTEMPTS, "utf8")); } catch { return {}; } };
function saveAttempt(videoId, result) {
  const all = readAttempts();
  const prev = all[videoId] || { tries: 0 };
  all[videoId] = { tries: prev.tries + 1, last: new Date().toISOString(), result };
  fs.mkdirSync(path.dirname(ATTEMPTS), { recursive: true });
  fs.writeFileSync(ATTEMPTS, JSON.stringify(all, null, 2) + "\n");
}

const mmss = (ms) => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

async function fetchSupadata(videoId) {
  const url = `https://api.supadata.ai/v1/transcript?url=${encodeURIComponent(`https://youtu.be/${videoId}`)}&lang=en&mode=native`;
  const res = await fetch(url, { headers: { "x-api-key": process.env.SUPADATA_API_KEY } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Supadata HTTP ${res.status}${body.message ? `: ${body.message}` : body.error ? `: ${body.error}` : ""}`);
  const content = body.content;
  const text = Array.isArray(content) ? content.map((c) => `${mmss(c.offset || 0)} ${String(c.text || "").trim()}`).join("\n") : String(content || "");
  if (text.length < 200) throw new Error("no captions yet");
  return text;
}

/**
 * Transcript as "m:ss text" lines, or null when there is none (yet).
 * { force: true } skips the once-an-hour limit (used for manual runs).
 */
export async function getTranscript(videoId, { force = false } = {}) {
  const cached = path.join(CACHE, `${videoId}.txt`);
  if (fs.existsSync(cached)) return fs.readFileSync(cached, "utf8");
  if (!process.env.SUPADATA_API_KEY) return null;
  const last = readAttempts()[videoId]?.last;
  if (!force && last && Date.now() - Date.parse(last) < RETRY_MINUTES * 60_000) return null;
  try {
    const text = await fetchSupadata(videoId);
    fs.mkdirSync(CACHE, { recursive: true });
    fs.writeFileSync(cached, text + "\n");
    saveAttempt(videoId, "found");
    return text;
  } catch (err) {
    saveAttempt(videoId, err.message);
    console.log(`  (no transcript for ${videoId} yet: ${err.message})`);
    return null;
  }
}
