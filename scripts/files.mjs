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
import path from "node:path";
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
  const unique = (base) => { let b = base, n = 2; while (used.has(b)) b = `${base}-${n++}`; used.add(b); return b; };
  for (const f of files) {
    if (f.type === "doc") {
      const text = f.text ?? (await getDocText(f.id));
      const name = f.name || (await getDocName(f.id)) || "Prompt";
      const skill = looksLikeSkill(name, text);
      const base = unique(fileSlug(name));
      const textFile = `${base}.${skill ? "md" : "txt"}`;
      const changed = writeIfChanged(path.join(dir, textFile), text + "\n", dry);
      keep.add(textFile);
      const downloads = [{ label: skill ? "SKILL.md" : "Text", ext: skill ? "md" : "txt", href: `${url}/${textFile}`, filename: skill ? "SKILL.md" : textFile }];
      for (const ext of Object.keys(DOC_FORMATS)) {
        const out = `${base}.${ext}`;
        if (changed || !fs.existsSync(path.join(dir, out))) writeIfChanged(path.join(dir, out), await exportDoc(f.id, ext), dry);
        keep.add(out);
        downloads.unshift({ label: ext === "docx" ? "Word" : "PDF", ext, href: `${url}/${out}` });
      }
      downloads.sort((a, b) => ["docx", "pdf", "md", "txt"].indexOf(a.ext) - ["docx", "pdf", "md", "txt"].indexOf(b.ext));
      extras.push({ title: niceTitle(name), kind: skill ? "skill" : "prompt", sourceId: f.id, text: `${url}/${textFile}`, downloads });
    } else {
      const { name: realName, bytes } = await getDriveFile(f.id);
      const name = realName || f.name || "download";
      const extMatch = name.match(/\.([a-z0-9]{1,8})$/i);
      const ext = extMatch ? extMatch[1].toLowerCase() : "bin";
      const out = `${unique(fileSlug(name))}.${ext}`;
      writeIfChanged(path.join(dir, out), bytes, dry);
      keep.add(out);
      const isText = TEXT_EXT.test(name);
      const text = isText ? bytes.toString("utf8") : "";
      const skill = looksLikeSkill(name, text) || (ext === "zip" && /SKILL\.md/.test(bytes.toString("latin1")));
      extras.push({
        title: niceTitle(name), kind: skill ? "skill" : isText ? "prompt" : "file", sourceId: f.id,
        ...(isText ? { text: `${url}/${out}` } : {}),
        downloads: [{ label: ext.toUpperCase(), ext, href: `${url}/${out}`, filename: name }],
      });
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
