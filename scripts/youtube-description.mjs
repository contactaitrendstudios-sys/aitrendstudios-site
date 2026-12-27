// Adds the tutorial page link to the top of each video's YouTube description, once the page is live.
//
//   node scripts/youtube-description.mjs            → every post not linked yet
//   node scripts/youtube-description.mjs --dry-run  → only show what would change
//
// For each post (src/blog/posts/*.md) without "descriptionLinked: true":
//   1. waits until https://aitrendstudios.com/blog/<post>/ is live (up to ~5 minutes, Cloudflare build),
//   2. reads the video's snippet; if the description already contains the page link, it only marks the post,
//   3. otherwise swaps the master prompt Doc link in the description for the page link (or, if there is no
//      such line, adds LINE + the link as the first line) and saves the video. The title,
//      tags, category and languages are sent back unchanged (YouTube needs the whole snippet on update).
// Then "descriptionLinked: true" is set in the post, so each video is edited only once.
// Needs YT_CLIENT_ID, YT_CLIENT_SECRET and YT_REFRESH_TOKEN (sign-in: scripts/youtube-auth.mjs). Without
// them it does nothing. Only videos of this site's channel (site.json → youtubeChannelId) are touched.
import fs from "node:fs";
import { site, getField, setField, loadPosts } from "./lib.mjs";

const DRY = process.argv.includes("--dry-run");
export const LINE = "📃 Free master prompt + step-by-step guide:";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function accessToken() {
  const { YT_CLIENT_ID, YT_CLIENT_SECRET, YT_REFRESH_TOKEN } = process.env;
  if (!YT_CLIENT_ID || !YT_CLIENT_SECRET || !YT_REFRESH_TOKEN) return null;
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: YT_CLIENT_ID, client_secret: YT_CLIENT_SECRET, refresh_token: YT_REFRESH_TOKEN, grant_type: "refresh_token" }),
  });
  const j = await r.json();
  if (!j.access_token) throw new Error(`YouTube sign-in failed: ${j.error || r.status} ${j.error_description || ""}`);
  return j.access_token;
}

async function isLive(url, tries) {
  for (let i = 0; i < tries; i++) {
    const r = await fetch(`${url}?check=${Date.now()}`, { redirect: "follow" }).catch(() => null);
    if (r?.ok) return true;
    if (i < tries - 1) await sleep(20000);
  }
  return false;
}

// The new description. The page link goes where the master prompt link is: on the first line that mentions
// "master prompt" (or "prompt") and has a Google Docs / Drive link, that link is swapped for the page link
// (e.g. "Free anime fight master prompt: https://docs.google…" → "Free anime fight master prompt: <page>").
// The "All my free master prompts" Doc (site.json → allPromptsDocId) is never replaced. With no such line,
// LINE + the link is added as the first line instead.
const DOC_LINK = /https?:\/\/(?:docs|drive)\.google\.com\/\S+/;
export function withLink(desc = "", url) {
  const lines = desc.split("\n");
  const skip = (l) => site.allPromptsDocId && l.includes(site.allPromptsDocId);
  let i = lines.findIndex((l) => /master\s*prompt/i.test(l) && DOC_LINK.test(l) && !skip(l));
  if (i < 0) i = lines.findIndex((l) => /prompt/i.test(l) && DOC_LINK.test(l) && !skip(l));
  // A "… master prompt:" line with no link at all gets the page link added at its end
  const empty = lines.findIndex((l) => /master\s*prompt[^:\n]{0,40}:\s*$/i.test(l));
  let text;
  if (i >= 0) { lines[i] = lines[i].replace(DOC_LINK, url); text = lines.join("\n"); }
  else if (empty >= 0) { lines[empty] = lines[empty].replace(/\s*$/, " ") + url; text = lines.join("\n"); }
  else text = `${LINE} ${url}\n\n${desc}`.trimEnd();
  text = mergeSkillLine(text, url);
  return text.length <= 5000 ? text : null; // YouTube limit
}

// One link for everything: a separate "skill file: <Drive link>" line is removed, and the master prompt line
// (the one with the page link) becomes "… master prompt + skill file: <page>". The page has both.
// "1. … master prompt" / "2. … skill file" turns into a single line without the number.
export function mergeSkillLine(desc = "", url) {
  const lines = desc.split("\n");
  const skillAt = lines.findIndex((l) => /skill/i.test(l) && DOC_LINK.test(l) && !l.includes(url));
  const mainAt = lines.findIndex((l) => l.includes(url) && /prompt/i.test(l));
  if (skillAt < 0 || mainAt < 0) return desc;
  const numbered = /^\s*\d+[.)]\s+/.test(lines[skillAt]);
  let main = lines[mainAt];
  if (!/skill/i.test(main)) main = main.replace(/(master\s*prompt|prompt)(?=[^:]*:)/i, "$1 + skill file");
  if (numbered) main = main.replace(/^\s*\d+[.)]\s+/, "");
  lines[mainAt] = main;
  lines.splice(skillAt, 1);
  return lines.join("\n");
}

export async function linkDescriptions({ dry = DRY, waitTries = 15 } = {}) {
  const report = { linked: [], "already had the link": [], "waiting for the page": [], skipped: [], errors: [] };
  // --post=<name> rechecks one post even if it is already marked as linked
  const only = (process.argv.find((a) => a.startsWith("--post=")) || "").slice(7);
  const posts = [...loadPosts().values()].filter((p) => only ? p.slug === only : getField(p.text, "descriptionLinked") !== "true");
  if (!posts.length) return report;
  const token = await accessToken();
  if (!token) { report.skipped.push("no YouTube sign-in (YT_CLIENT_ID / YT_CLIENT_SECRET / YT_REFRESH_TOKEN)"); return report; }
  const api = (path, init = {}) => fetch(`https://www.googleapis.com/youtube/v3/${path}`, {
    ...init, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers || {}) },
  }).then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error?.message || `HTTP ${r.status}`); return j; });

  // Saves a new description; title, tags, category and languages are sent back unchanged (YouTube needs them)
  const save = (video, description) => {
    const { title, categoryId, tags, defaultLanguage, defaultAudioLanguage } = video.snippet;
    return api("videos?part=snippet", {
      method: "PUT",
      body: JSON.stringify({ id: video.id, snippet: { title, description, categoryId, ...(tags ? { tags } : {}), ...(defaultLanguage ? { defaultLanguage } : {}), ...(defaultAudioLanguage ? { defaultAudioLanguage } : {}) } }),
    });
  };
  for (const post of posts) {
    const id = getField(post.text, "youtubeId");
    const url = `${site.url}/blog/${post.slug}/`;
    try {
      const video = (await api(`videos?part=snippet&id=${id}`)).items?.[0];
      if (!video) { report.skipped.push(`${post.slug}: video ${id} not found`); continue; }
      if (video.snippet.channelId !== site.youtubeChannelId) { report.skipped.push(`${post.slug}: video is on another channel`); continue; }
      const mark = () => { if (!dry) fs.writeFileSync(post.file, setField(post.text, "descriptionLinked", "true")); };
      if (video.snippet.description.includes(url) || video.snippet.description.includes(url.replace(/\/$/, ""))) {
        // Already linked: only merge a leftover separate skill-file line into it (see mergeSkillLine)
        const merged = mergeSkillLine(video.snippet.description, url);
        if (merged === video.snippet.description) { mark(); report["already had the link"].push(post.slug); continue; }
        if (dry) { report.linked.push(`${post.slug} (dry run, merge skill line):\n${merged.split("\n").slice(0, 6).map((l) => "      | " + l).join("\n")}`); continue; }
        await save(video, merged); mark(); report.linked.push(`${post.slug} → merged the skill file line into ${url}`); continue;
      }
      if (!(await isLive(url, waitTries))) { report["waiting for the page"].push(`${post.slug} (${url} not live yet, next run)`); continue; }
      const description = withLink(video.snippet.description, url);
      if (!description) { report.errors.push(`${post.slug}: description would be over 5,000 characters`); continue; }
      if (dry) { report.linked.push(`${post.slug} (dry run):\n${description.split("\n").map((l) => "      | " + l).join("\n")}`); continue; }
      await save(video, description);
      mark();
      report.linked.push(`${post.slug} → ${url}`);
    } catch (err) {
      report.errors.push(`${post.slug}: ${err.message}`);
    }
  }
  return report;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const report = await linkDescriptions();
  for (const [k, list] of Object.entries(report)) { console.log(`\n${k.toUpperCase()} (${list.length})`); list.forEach((l) => console.log("  • " + l)); }
  if (DRY) console.log("\n(dry run, nothing was changed)");
  if (report.errors.length) process.exitCode = 1;
}
