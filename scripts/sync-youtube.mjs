// Sync master prompts (and any other tutorial files) from YouTube → website posts.
//
// A tutorial can have several files: a master prompt Doc, a Claude skill file, and more. They come from
//   • the Doc it was paired with before (promptDocId in the post),
//   • the master prompt folder (site.json → promptsFolderId): a Doc named like the video title, or a
//     sub-folder named like the video title (every file inside it is used),
//   • links in the video description: Google Docs, Drive files and Drive folders (every file inside),
//     except the "All my free master prompts" Doc (site.json → allPromptsDocId).
// One Doc becomes the main master prompt box (+ Word/PDF); every other file is added to the post as an
// extra file with its own copy box (text) and download buttons (see files.mjs).
// For every video with at least one file:
//   • existing post (matched by youtubeId) → refresh its prompt and files
//   • no post yet                          → create a new post with an article written from the description
// Shorts and videos with no files are skipped; a post with no files found is never changed. Then any
// auto-imported post still missing an AI article gets one (see write-articles.mjs). No login needed:
// files must be shared as "Anyone with the link can view". Articles: Gemini (GEMINI_API_KEY) writes them from
// the video transcript (Supadata, SUPADATA_API_KEY); without keys the formatted description is used.
//
// Run:  npm run sync            (writes changes)
//       npm run sync -- --dry-run

import fs from "node:fs";
import path from "node:path";
import { ROOT, POSTS, site, yamlStr, shortHash, getField, setField, setPrompt, getFeed, loadPosts, titleScore, setTools, toolsFromArticle } from "./lib.mjs";
import { descriptionLinks, expandLinks, getFolderEntries, getDocText, getDocName, looksLikeSkill, splitRole, saveMainDoc, saveMainDocx, getDocxFile, mainFilesExist, saveExtras, setExtras } from "./files.mjs";
import { writeArticle } from "./article-writer.mjs";
import { getTranscript } from "./transcript.mjs";
import { updateArticles } from "./write-articles.mjs";

const DRY = process.argv.includes("--dry-run");
const WAIT_HOURS = 6; // how long a new video waits for its transcript before the article is written from the description

const guessCategory = (t) => {
  t = t.toLowerCase();
  if (/\banime\b/.test(t)) return "Anime";
  if (/fruit|mfc|kfc/.test(t)) return "Fruit Drama";
  if (/roblox/.test(t)) return "Roblox Stories";
  if (/animated film|short film/.test(t)) return "Animated Films";
  if (/stick ?man/.test(t)) return "Stickman";
  if (/islam/.test(t)) return "Islamic Stories";
  if (/documentar|explainer/.test(t)) return "Documentary";
  if (/asmr/.test(t)) return "ASMR";
  if (/nursery|kids|cocomelon|baby song/.test(t)) return "Kids";
  if (/\bads?\b|ugc|product/.test(t)) return "Ads";
  if (/music video|song/.test(t)) return "Music Video";
  if (/drama|family video/.test(t)) return "Drama";
  if (/cartoon/.test(t)) return "Cartoon";
  if (/\b3d\b|roblox|anim/.test(t)) return "3D Animation";
  return "Tutorial";
};
const slugify = (t) =>
  t.toLowerCase().replace(/\(.*?\)/g, "").replace(/\b(how to|create|make|viral|free|with|for|the|a|1|master prompt)\b/g, " ")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60).replace(/-$/, "") || "post";
const fallbackDescription = (d) => {
  // Lines with links (prompt Docs, "All my free master prompts", affiliate links) are left out of the summary
  d = d.split("\n").filter((l) => !/https?:\/\//.test(l)).join("\n");
  const firstPara = d.replace(/\*\*/g, "").split(/\n\s*\n/).map((p) => p.trim()).find((p) => p.length > 60 && !/^https?:/.test(p)) || d;
  const plain = firstPara.replace(/https?:\S+/g, "").replace(/[\p{Extended_Pictographic}\u{FE0F}]/gu, "").replace(/\s+/g, " ").trim();
  return plain.length > 180 ? plain.slice(0, 177).replace(/\s\S*$/, "") + "…" : plain;
};

const existing = loadPosts();
const feed = await getFeed();
const report = { updated: [], unchanged: [], created: [], "waiting for transcript": [], skipped: [], errors: [], "folder docs waiting for a video": [] };

// Master prompt folder: Docs named like a video, and sub-folders named like a video.
// If it can't be read, nothing is changed this run.
let rootEntries = [];
try { rootEntries = await getFolderEntries(site.promptsFolderId); } catch (err) { report.errors.push(err.message); }
if (site.promptsFolderId && !rootEntries.length && report.errors.length) { console.log(report.errors.join("\n")); process.exit(1); }
// Files straight in the folder are named "<video title>", "<video title>-masterprompt" / "-mp" or "<video title>-skill"
const rootFiles = rootEntries.filter((e) => e.type !== "folder").map((e) => ({ ...e, ...splitRole(e.name) }));
const folderDocs = rootFiles.filter((e) => e.type === "doc");
const subFolders = rootEntries.filter((e) => e.type === "folder");
const inFolder = new Set(folderDocs.map((d) => d.id));
// Docs and sub-folders already paired with a post are not offered to other videos
const claimed = new Set([...existing.values()].flatMap((p) => [getField(p.text, "promptDocId"), getField(p.text, "promptFolderId")]).filter(Boolean));
const MATCH = 0.75; // how similar a Doc or folder name must be to the video title (0..1)
function bestMatch(list, title) {
  const ranked = list.filter((d) => !claimed.has(d.id))
    .map((d) => ({ ...d, score: titleScore(title, d.name) })).sort((a, b) => b.score - a.score);
  const [best, next] = ranked;
  if (!best || best.score < MATCH) return null;
  if (next && next.score === best.score) return null; // two fit equally well: don't guess
  return best;
}

// All root-folder files for one video: the best-matching name group ("<title>", "<title>-mp", "<title>-skill")
function titleGroup(title, mine) {
  const groups = new Map();
  for (const f of rootFiles) {
    if (claimed.has(f.id) && !mine.has(f.id)) continue;
    const key = f.base.toLowerCase();
    if (!groups.has(key)) groups.set(key, { score: titleScore(title, f.base), files: [] });
    groups.get(key).files.push(f);
  }
  const ranked = [...groups.values()].sort((a, b) => b.score - a.score);
  const [best, next] = ranked;
  if (!best || best.score < MATCH || (next && next.score === best.score)) return [];
  return best.files;
}

for (const v of feed) {
  if (v.isShort || /#shorts/i.test(v.title)) { report.skipped.push(`${v.title} (Short)`); continue; }
  const post = existing.get(v.id);
  const pairedDoc = post && getField(post.text, "promptDocId");
  const pairedFolder = post && getField(post.text, "promptFolderId");
  const mine = new Set([pairedDoc, pairedFolder].filter(Boolean));
  try {
    // 1. Every file for this video: its sub-folder in the prompt folder, then everything linked in the description
    const folder = (pairedFolder && subFolders.find((f) => f.id === pairedFolder)) || bestMatch(subFolders, v.title);
    let files = folder ? (await getFolderEntries(folder.id)).filter((e) => e.type !== "folder") : [];
    // Files straight in the prompt folder whose name (without -masterprompt/-mp/-skill) matches the title
    const group = titleGroup(v.title, mine);
    files = group.concat(files);
    files = files.concat(await expandLinks(descriptionLinks(v.description)));
    // A Doc that is another post's main prompt (e.g. a link to an older tutorial) is not this video's file
    const seen = new Set();
    files = files.filter((f) => !seen.has(f.id) && seen.add(f.id) && (mine.has(f.id) || !claimed.has(f.id)));

    // 2. The main master prompt Doc
    let main = null, via = "";
    if (pairedDoc && (inFolder.has(pairedDoc) || files.some((f) => f.id === pairedDoc))) { main = files.find((f) => f.id === pairedDoc) || { id: pairedDoc }; via = "paired Doc"; }
    else {
      // Main prompt: a Google Doc named "<title>-mp"/"-masterprompt" or just "<title>", else an uploaded Word file
      const m = group.find((f) => f.type === "doc" && f.role === "prompt") || group.find((f) => f.type === "doc" && !f.role)
        || group.find((f) => f.type === "file" && f.role === "prompt" && /\.docx$/i.test(f.name));
      if (m) { main = m; via = `folder ${m.type === "doc" ? "Doc" : "Word file"} "${m.name}"`; }
    }
    if (main?.type === "file") { const d = await getDocxFile(main.id); main.text = d.text; main.bytes = d.bytes; }
    const docs = files.filter((f) => f.type === "doc");
    for (const f of docs) {
      f.text = await getDocText(f.id);
      if (!f.name) f.name = await getDocName(f.id).catch(() => "");
    }
    if (!main) {
      // The first Doc that isn't a skill, preferring one with "prompt" in its name
      const prompts = docs.filter((f) => !looksLikeSkill(f.name, f.text));
      const pick = prompts.find((f) => /prompt/i.test(f.name)) || prompts[0];
      if (pick) { main = pick; via = folder ? `folder "${folder.name}"` : `Doc "${pick.name || pick.id}" from the description`; }
    }
    // Extra files: everything except the main prompt, and except Docs that are copies of it
    // (e.g. the same prompt in the folder and linked in the description)
    const same = (t) => String(t || "").replace(/\s+/g, " ").trim();
    const mainText = main ? same(main.text ?? (main.text = await getDocText(main.id))) : "";
    const extrasIn = files.filter((f) => f.id !== main?.id && !(f.type === "doc" && mainText && same(f.text) === mainText));
    if (!main && !extrasIn.length) {
      if (post) report.unchanged.push(`${v.title} (no files found, left as it is)`);
      else report.skipped.push(`${v.title} (no prompt Doc or files in the folder or description yet)`);
      continue;
    }
    if (main) claimed.add(main.id);
    if (folder) claimed.add(folder.id);
    for (const f of group) claimed.add(f.id);
    const prompt = main ? main.text ?? (await getDocText(main.id)) : "";

    // New video: wait (up to WAIT_HOURS) for YouTube's captions, so the article follows the real tutorial
    let transcript = null;
    if (!post) {
      transcript = DRY ? null : await getTranscript(v.id);
      const ageHours = (Date.now() - Date.parse(v.publishedAt)) / 3_600_000;
      if (!transcript && process.env.SUPADATA_API_KEY && ageHours < WAIT_HOURS) {
        report["waiting for transcript"].push(`${v.title} (uploaded ${ageHours.toFixed(1)} h ago; after ${WAIT_HOURS} h the article is written from the description)`);
        continue;
      }
    }

    let slug = post?.slug;
    if (!slug) { slug = slugify(v.title); let n = 2; while (fs.existsSync(path.join(POSTS, slug + ".md"))) slug = `${slugify(v.title)}-${n++}`; }
    const extras = await saveExtras(extrasIn, slug, DRY);
    const summary = `${main ? `prompt from ${via}` : "no main prompt"}${extras.length ? ` + ${extras.length} file${extras.length > 1 ? "s" : ""} (${extras.map((e) => e.title).join(", ")})` : ""}`;

    if (post) {
      let next = post.text;
      if (main) next = setField(setPrompt(next, prompt), "promptDocId", main.id);
      if (folder) next = setField(next, "promptFolderId", folder.id);
      next = setExtras(next, extras);
      // Re-download Word/PDF only when the prompt changed or the files are missing
      // (PDF bytes can change on every export, which would cause needless updates)
      if (main?.bytes) { // uploaded Word file: keep it as the Word download, no PDF
        const saved = saveMainDocx(main.bytes, slug, DRY);
        next = setField(next, "promptDocx", saved.docx).replace(/^promptPdf:[^\n]*\n/m, "");
      } else if (main && (setPrompt(post.text, prompt) !== post.text || !mainFilesExist(slug) || !/^promptPdf:/m.test(post.text))) {
        const saved = await saveMainDoc(main.id, slug, DRY);
        next = setField(setField(next, "promptDocx", saved.docx), "promptPdf", saved.pdf);
      }
      if (next === post.text) { report.unchanged.push(v.title); continue; }
      if (!DRY) fs.writeFileSync(post.file, next);
      report.updated.push(`${v.title} → ${slug}.md (${summary})`);
    } else {
      const saved = main?.bytes ? saveMainDocx(main.bytes, slug, DRY) : main ? await saveMainDoc(main.id, slug, DRY) : null;
      let firstText = prompt;
      if (!firstText) try { firstText = fs.readFileSync(path.join(ROOT, "src", extras.find((e) => e.text).text), "utf8"); } catch {}
      const art = await writeArticle({ title: v.title, description: v.description, prompt: firstText, transcript });
      let text =
        `---\ntitle: ${yamlStr(v.title)}\ndescription: ${yamlStr(art.metaDescription || fallbackDescription(v.description))}\n` +
        `date: ${v.published}\nyoutubeId: ${v.id}\nyoutubeTitle: ${yamlStr(v.title)}\ncategory: ${guessCategory(v.title)}\n` +
        (art.seoTitle ? `seoTitle: ${yamlStr(art.seoTitle)}\n` : "") +
        `autoImported: true\n` + (main ? `promptDocId: ${main.id}\n` : "") + (folder ? `promptFolderId: ${folder.id}\n` : "") +
        `articleSource: ${art.source}\narticleHash: ${shortHash(art.body)}\n` +
        (saved ? `promptDocx: ${saved.docx}\n` + (saved.pdf ? `promptPdf: ${saved.pdf}\n` : "") : "") + `---\n\n${art.body}\n`;
      if (main) text = setPrompt(text, prompt);
      text = setExtras(text, extras);
      if (!DRY) fs.writeFileSync(path.join(POSTS, slug + ".md"), setTools(text, toolsFromArticle(art.body)));
      report.created.push(`${v.title} → ${slug}.md (${summary}; article: ${art.note})`);
    }
  } catch (err) {
    report.errors.push(`${v.title}: ${err.message}`);
  }
}

for (const d of [...rootFiles, ...subFolders]) if (!claimed.has(d.id)) report["folder docs waiting for a video"].push(d.name);

// Upgrade auto-imported posts whose article is still the formatted description (e.g. Gemini was down)
const articles = DRY ? { written: [], skipped: [] } : await updateArticles({ feed });

for (const [k, list] of Object.entries({ ...report, "articles upgraded": articles.written })) {
  console.log(`\n${k.toUpperCase()} (${list.length})`);
  list.forEach((l) => console.log("  • " + l));
}
if (DRY) console.log("\n(dry run, nothing was written)");
if (report.errors.length) process.exitCode = 1;
