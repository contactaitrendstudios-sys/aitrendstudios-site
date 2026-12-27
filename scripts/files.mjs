// Every file that belongs to a tutorial: master prompt Docs, Claude skill files and anything else.
//
// A tutorial can come with several files. They are found in:
//   • links in the video description: Google Docs, Drive files and Drive folders (every file inside a
//     linked folder is used), except the "All my free master prompts" Doc (site.json → allPromptsDocId)
//   • a sub-folder of the master prompt folder (site.json → promptsFolderId) named like the video title
// One Google Doc becomes the main master prompt (the big prompt box). Every other file becomes an
// extra file on the post ("extraFiles" in the front matter), with its own copy box when it is text
// and its own download buttons. Nothing needs a login: files must be shared "Anyone with the link".
import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import { zipSync, unzipSync, strToU8, strFromU8 } from "fflate";
import { ROOT, site } from "./lib.mjs";

const decode = (s) =>
  s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const ID = "[\\w-]{20,}";

// ---- Where files come from ----
// Links in a description, in the order they appear: [{ id, type: "doc" | "file" | "folder" }]
export function descriptionLinks(desc = "") {
  const re = new RegExp(
    `docs\\.google\\.com/document/(?:u/\\d+/)?d/(${ID})|drive\\.google\\.com/(?:file/d/|open\\?id=|uc\\?(?:export=download&)?id=)(${ID})|drive\\.google\\.com/drive/(?:u/\\d+/)?folders/(${ID})`, "g");
  const out = [], seen = new Set();
  for (const m of desc.matchAll(re)) {
    const [id, type] = m[1] ? [m[1], "doc"] : m[2] ? [m[2], "file"] : [m[3], "folder"];
    if (id === site.allPromptsDocId || seen.has(id)) continue;
    seen.add(id); out.push({ id, type });
  }
  return out;
}

// Everything in a public Drive folder: [{ id, name, type: "doc" | "file" | "folder" }]
export async function getFolderEntries(folderId) {
  if (!folderId) return [];
  const res = await fetch(`https://drive.google.com/embeddedfolderview?id=${folderId}`, { redirect: "follow" });
  if (!res.ok) throw new Error(`Drive folder ${folderId} could not be read (HTTP ${res.status}). Is it shared as "Anyone with the link"?`);
  const html = await res.text();
  const out = [];
  for (const block of html.split('class="flip-entry"').slice(1)) {
    const id = (block.match(new RegExp(`id="entry-(${ID})"`)) || [])[1];
    const href = decode((block.match(/<a href="([^"]+)"/) || [])[1] || "");
    const name = decode((block.match(/<div class="flip-entry-title">([\s\S]*?)<\/div>/) || [])[1] || "").trim();
    if (!id) continue;
    const type = /docs\.google\.com\/document\//.test(href) ? "doc" : /\/folders\//.test(href) ? "folder"
      : /docs\.google\.com\/(spreadsheets|presentation)\//.test(href) ? "other" : "file";
    if (type !== "other") out.push({ id, name, type });
  }
  return out;
}

// Links → flat list of files. A linked folder is opened (one level; sub-folders inside it are ignored).
export async function expandLinks(links) {
  const out = [];
  for (const l of links) {
    if (l.type === "folder") out.push(...(await getFolderEntries(l.id)).filter((e) => e.type !== "folder"));
    else out.push(l);
  }
  const seen = new Set();
  return out.filter((f) => f.id !== site.allPromptsDocId && !seen.has(f.id) && seen.add(f.id));
}

// ---- Reading files ----
const nameFromHeaders = (res) => {
  const cd = res.headers.get("content-disposition") || "";
  const star = cd.match(/filename\*=UTF-8''([^;]+)/i);
  if (star) return decodeURIComponent(star[1]);
  const m = cd.match(/filename="([^"]+)"/i);
  return m ? m[1] : "";
};

export async function getDocText(docId) {
  const res = await fetch(`https://docs.google.com/document/d/${docId}/export?format=txt`, { redirect: "follow" });
  const type = res.headers.get("content-type") || "";
  if (!res.ok || !type.startsWith("text/plain")) throw new Error(`Doc ${docId} is not public (HTTP ${res.status}, ${type})`);
  return (await res.text()).replace(/^﻿/, "").replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

// A Doc's name (Google puts it in the download file name)
export async function getDocName(docId) {
  const res = await fetch(`https://docs.google.com/document/d/${docId}/export?format=txt`, { method: "HEAD", redirect: "follow" });
  return nameFromHeaders(res).replace(/\.txt$/i, "");
}

// An uploaded Drive file (a .md skill, a .skill or .zip, a PDF…): { name, bytes }
export async function getDriveFile(fileId) {
  const res = await fetch(`https://drive.usercontent.google.com/download?id=${fileId}&export=download&confirm=t`, { redirect: "follow" });
  const type = res.headers.get("content-type") || "";
  if (!res.ok || (type.startsWith("text/html") && !nameFromHeaders(res)))
    throw new Error(`Drive file ${fileId} could not be downloaded (HTTP ${res.status}). Is it shared as "Anyone with the link"?`);
  return { name: nameFromHeaders(res), bytes: Buffer.from(await res.arrayBuffer()) };
}

// ---- What a file is ----
// A Claude skill: named "skill", a .skill file, or text that starts with SKILL.md front matter (name + description)
export const looksLikeSkill = (name = "", text = "") =>
  /\bskill\b|\.skill$/i.test(name) || /^---\s*\n(?:[\s\S]*?\n)?name:[\s\S]*?\ndescription:[\s\S]*?\n---/.test(text);
const TEXT_EXT = /\.(md|markdown|txt|json|ya?ml)$/i;

export const fileSlug = (name) =>
  String(name).toLowerCase().replace(/\.[a-z0-9]{1,8}$/, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "file";
const niceTitle = (name) => String(name).replace(/\.[a-z0-9]{1,8}$/i, "").replace(/[_]+/g, " ").trim() || "Download";

// "Video title-skill", "Video title - masterprompt", "Video title_mp.docx" → { base: "Video title", role }
// role: "skill" | "prompt" | "" (no suffix). Used to match files in the prompt folder to a video.
export function splitRole(name = "") {
  const noExt = String(name).replace(/\.(zip|skill|md|txt|docx?|pdf)$/i, "");
  const m = noExt.match(/^(.*?)[\s_\-–—:]+(skill|master[\s_-]*prompt|mp)$/i);
  const ext = (String(name).match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase();
  const isZip = ext === "zip" || ext === "skill"; // a zip is always a skill
  if (m && m[1].trim()) return { base: m[1].trim(), role: isZip || /skill/i.test(m[2]) ? "skill" : "prompt" };
  // No suffix: the file type decides (a zip / .skill is a skill, a Word file is a master prompt)
  return { base: noExt.trim(), role: ext === "zip" || ext === "skill" ? "skill" : ext === "docx" || ext === "doc" ? "prompt" : "" };
}

// Plain text of an uploaded Word file (.docx): paragraphs, line breaks and tabs kept
export function docxText(bytes) {
  const xml = strFromU8(unzipSync(new Uint8Array(bytes), { filter: (e) => e.name === "word/document.xml" })["word/document.xml"] || new Uint8Array());
  return decode(xml.replace(/<w:tab\/>/g, "\t").replace(/<w:br[^>]*\/>/g, "\n").replace(/<\/w:p>/g, "\n").replace(/<[^>]+>/g, ""))
    .replace(/\n{3,}/g, "\n\n").trim();
}

// Main prompt from an uploaded Word file: { text, bytes }
export async function getDocxFile(fileId) {
  const { bytes } = await getDriveFile(fileId);
  return { text: docxText(bytes), bytes };
}
// Saves an uploaded Word main prompt as /assets/prompts/<slug>.docx (there is no PDF copy for these)
export function saveMainDocx(bytes, slug, dry) {
  const out = path.join(FILES, `${slug}.docx`);
  writeIfChanged(out, bytes, dry);
  if (!dry) fs.rmSync(path.join(FILES, `${slug}.pdf`), { force: true });
  return { docx: `/assets/prompts/${slug}.docx` };
}

// SKILL.md needs front matter with a name and a description; add it when the Doc has none
const skillName = (md, fallback) => (md.match(/^---\s*\n[\s\S]*?\bname:\s*["']?([^\n"']+)/) || [])[1]?.trim() || fallback;
function asSkillMd(text, fallbackName, title) {
  if (/^---\s*\n[\s\S]*?\nname:[\s\S]*?\ndescription:[\s\S]*?\n---/.test(text)) return text;
  const firstLine = text.split("\n").map((l) => l.replace(/^#+\s*/, "").trim()).find((l) => l.length > 20) || title;
  return `---\nname: ${fallbackName}\ndescription: ${JSON.stringify(firstLine.slice(0, 200))}\n---\n\n${text}`;
}
// A Claude skill upload: <skill-name>/SKILL.md inside a zip (fixed date, so the bytes only change with the text)
const skillZip = (md, folder) => Buffer.from(zipSync({ [`${folder}/SKILL.md`]: [strToU8(md), { mtime: new Date("2026-01-01T00:00:00Z") }] }, { level: 9 }));
// The skill's own one-line description (SKILL.md front matter), shown as "What it does"
const skillAbout = (md = "") => {
  const m = md.match(/^---\s*\n[\s\S]*?\ndescription:\s*(["']?)([\s\S]*?)\1\s*\n(?:[a-z_-]+:|---)/i);
  if (!m) return "";
  // Whole sentences only, about two lines' worth
  // a sentence ends at . ! ? followed by a space and a capital letter ("story.json" is not an end)
  const sentences = m[2].replace(/\s+/g, " ").trim().split(/(?<=[.!?])\s+(?=[A-Z])/);
  let out = "";
  for (const x of sentences) { if (out && (out + " " + x).length > 320) break; out += (out ? " " : "") + x; }
  return out.trim();
};
// Files in a skill zip, without the top folder name, for "What's inside" (max 12 shown + "and N more")
function zipContents(bytes) {
  try {
    const names = Object.keys(unzipSync(new Uint8Array(bytes), { filter: () => true })).filter((n) => !n.endsWith("/") && !/(^|\/)(\.DS_Store|__MACOSX)/.test(n));
    const top = names.length && names.every((n) => n.split("/")[0] === names[0].split("/")[0] && n.includes("/")) ? names[0].split("/")[0] + "/" : "";
    const list = names.map((n) => n.slice(top.length)).sort((a, b) => (a === "SKILL.md" ? -1 : b === "SKILL.md" ? 1 : a.localeCompare(b)));
    return list.length > 12 ? [...list.slice(0, 12), `… and ${list.length - 12} more`] : list;
  } catch { return []; }
}
const skillTitle = (md, fallback) => { const n = skillName(md, ""); return n ? `Claude Skill: ${n.replace(/[-_]+/g, " ")}` : fallback; };

// ---- Saving ----
const FILES = path.join(ROOT, "src/assets/prompts");
const DOC_FORMATS = { docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", pdf: "application/pdf" };
async function exportDoc(docId, ext) {
  const res = await fetch(`https://docs.google.com/document/d/${docId}/export?format=${ext}`, { redirect: "follow" });
  if (!res.ok || !(res.headers.get("content-type") || "").startsWith(DOC_FORMATS[ext])) throw new Error(`Could not export Doc ${docId} as ${ext}`);
  return Buffer.from(await res.arrayBuffer());
}
const writeIfChanged = (file, data, dry) => {
  if (fs.existsSync(file) && Buffer.compare(fs.readFileSync(file), Buffer.from(data)) === 0) return false;
  if (!dry) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, data); }
  return true;
};

// Main master prompt Doc → Word + PDF at /assets/prompts/<slug>.docx|.pdf
export async function saveMainDoc(docId, slug, dry) {
  const saved = {};
  for (const ext of Object.keys(DOC_FORMATS)) {
    const data = await exportDoc(docId, ext);
    if (!dry) { fs.mkdirSync(FILES, { recursive: true }); fs.writeFileSync(path.join(FILES, `${slug}.${ext}`), data); }
    saved[ext] = `/assets/prompts/${slug}.${ext}`;
  }
  return saved;
}
export const mainFilesExist = (slug) => Object.keys(DOC_FORMATS).every((ext) => fs.existsSync(path.join(FILES, `${slug}.${ext}`)));

// Extra files → /assets/prompts/<slug>/…, returns the extraFiles list for the front matter.
// Word/PDF copies of a Doc are made again only when its text changed (PDF bytes change on every export).
export async function saveExtras(files, slug, dry) {
  const dir = path.join(FILES, slug), url = `/assets/prompts/${slug}`;
  const extras = [], keep = new Set(), used = new Set();
  // The same file can be found twice under different Drive IDs (e.g. the zip in the folder and a copy of it
  // linked in the description): files with identical contents are added only once (the first one wins)
  const seenContent = new Set();
  const firstTime = (data) => { const h = crypto.createHash("sha1").update(data).digest("hex"); if (seenContent.has(h)) return false; seenContent.add(h); return true; };
  const unique = (base) => { let b = base, n = 2; while (used.has(b)) b = `${base}-${n++}`; used.add(b); return b; };
  const ORDER = ["zip", "skill", "md", "docx", "pdf", "txt"];
  for (const f of files) {
    if (f.type === "doc") {
      const text = f.text ?? (await getDocText(f.id));
      if (!firstTime(text.replace(/\s+/g, " ").trim())) continue;
      const name = f.name || (await getDocName(f.id)) || "Prompt";
      const role = splitRole(name).role;
      const skill = role === "skill" || (role !== "prompt" && looksLikeSkill(name, text));
      const base = unique(skill ? "claude-skill" : fileSlug(splitRole(name).base || name));
      const md = skill ? asSkillMd(text, fileSlug(skillName(text, "") || splitRole(name).base || "skill"), splitRole(name).base) : "";
      const textFile = `${base}.${skill ? "md" : "txt"}`;
      const changed = writeIfChanged(path.join(dir, textFile), (skill ? md : text) + "\n", dry);
      keep.add(textFile);
      const downloads = [{ label: skill ? "SKILL.md" : "Text", ext: skill ? "md" : "txt", href: `${url}/${textFile}`, filename: skill ? "SKILL.md" : textFile }];
      if (skill) {
        const folder = fileSlug(skillName(md, "skill"));
        writeIfChanged(path.join(dir, `${base}.zip`), skillZip(md, folder), dry);
        keep.add(`${base}.zip`);
        downloads.push({ label: "ZIP for Claude", ext: "zip", href: `${url}/${base}.zip`, filename: `${folder}.zip` });
      }
      for (const ext of skill ? [] : Object.keys(DOC_FORMATS)) { // skills: only the ZIP, no Word/PDF copies
        const out = `${base}.${ext}`;
        if (changed || !fs.existsSync(path.join(dir, out))) writeIfChanged(path.join(dir, out), await exportDoc(f.id, ext), dry);
        keep.add(out);
        downloads.push({ label: ext === "docx" ? "Word" : "PDF", ext, href: `${url}/${out}` });
      }
      downloads.sort((a, b) => ORDER.indexOf(a.ext) - ORDER.indexOf(b.ext));
      const title = skill ? skillTitle(text, "The Claude Skill") : role === "prompt" ? "Master Prompt" : niceTitle(name);
      if (skill) {
        // A skill is used as a whole folder: only the ready-to-upload ZIP is offered (no copy box, no loose SKILL.md / Word / PDF)
        const folder = fileSlug(skillName(md, "skill"));
        keep.delete(textFile);
        extras.push({ title, kind: "skill", sourceId: f.id, about: skillAbout(md), contents: ["SKILL.md"],
          downloads: [{ label: "Download skill", ext: "zip", href: `${url}/${base}.zip`, filename: `${folder}.zip` }] });
      } else extras.push({ title, kind: "prompt", sourceId: f.id, text: `${url}/${textFile}`, downloads });
    } else {
      const { name: realName, bytes } = await getDriveFile(f.id);
      if (!firstTime(bytes)) continue;
      const name = realName || f.name || "download";
      const role = splitRole(name).role;
      const extMatch = name.match(/\.([a-z0-9]{1,8})$/i);
      const ext = extMatch ? extMatch[1].toLowerCase() : "bin";
      const isZip = ext === "zip" || ext === "skill";
      // A skill zip: read the SKILL.md inside so the page can show it (with a copy button)
      let insideMd = "";
      if (isZip) try {
        const entries = unzipSync(new Uint8Array(bytes), { filter: (e) => /(^|\/)SKILL\.md$/i.test(e.name) });
        const key = Object.keys(entries).sort((a, b) => a.length - b.length)[0];
        if (key) insideMd = strFromU8(entries[key]);
      } catch {}
      const isText = TEXT_EXT.test(name);
      const isDocx = ext === "docx";
      let text = isText ? bytes.toString("utf8") : insideMd;
      if (isDocx) try { text = docxText(bytes); } catch {}
      const skill = role === "skill" || looksLikeSkill(name, text) || !!insideMd;
      const base = unique(skill ? "claude-skill" : fileSlug(name));
      const out = `${base}.${ext}`;
      writeIfChanged(path.join(dir, out), bytes, dry);
      keep.add(out);
      let textHref = isText ? `${url}/${out}` : "";
      if (isDocx && text) { writeIfChanged(path.join(dir, `${base}.txt`), text + "\n", dry); keep.add(`${base}.txt`); textHref = `${url}/${base}.txt`; }
      const downloads = [{ label: isZip ? "ZIP for Claude" : ext.toUpperCase(), ext, href: `${url}/${out}`, filename: name }];
      if (insideMd) {
        writeIfChanged(path.join(dir, `${base}-SKILL.md`), insideMd, dry);
        keep.add(`${base}-SKILL.md`);
        textHref = `${url}/${base}-SKILL.md`;
        downloads.push({ label: "SKILL.md", ext: "md", href: textHref, filename: "SKILL.md" });
      }
      const title = skill ? skillTitle(text, "The Claude Skill") : role === "prompt" ? "Master Prompt" : niceTitle(name);
      if (skill && isZip) {
        // The uploaded zip as it is: no copy box and no loose SKILL.md (a skill only works as the whole folder)
        if (insideMd) keep.delete(`${base}-SKILL.md`);
        extras.push({ title, kind: "skill", sourceId: f.id, about: skillAbout(text), contents: zipContents(bytes),
          downloads: [{ label: "Download skill", ext, href: `${url}/${out}`, filename: name }] });
      } else extras.push({ title, kind: skill ? "skill" : isText || isDocx ? "prompt" : "file", sourceId: f.id, ...(textHref ? { text: textHref } : {}), downloads });
    }
  }
  // Files that are no longer linked are removed from the website
  if (!dry && fs.existsSync(dir))
    for (const f of fs.readdirSync(dir)) if (!keep.has(f)) fs.rmSync(path.join(dir, f));
  if (!dry && fs.existsSync(dir) && !fs.readdirSync(dir).length) fs.rmdirSync(dir);
  return extras;
}

// Front matter: extraFiles as one JSON line (JSON is valid YAML)
export function getExtras(text) {
  const m = text.slice(0, text.indexOf("\n---", 4)).match(/^extraFiles: (.*)$/m);
  try { return m ? JSON.parse(m[1]) : []; } catch { return []; }
}
export function setExtras(text, extras) {
  const end = text.indexOf("\n---", 4);
  let fm = text.slice(0, end + 1);
  const re = /^extraFiles:[^\n]*\n/m;
  const line = extras.length ? `extraFiles: ${JSON.stringify(extras)}\n` : "";
  fm = re.test(fm) ? fm.replace(re, line) : line ? (/^prompt:/m.test(fm) ? fm.replace(/^prompt:/m, line + "prompt:") : fm + line) : fm;
  return fm + text.slice(end + 1);
}
