# AI Trend Studios website

Landing page + master prompt blog for the AI Trend Studios YouTube channel (@AITrendStudios), built with Eleventy.
Live at https://aitrendstudios.com (free Cloudflare Pages hosting; also https://aitrendstudios.pages.dev).
The domain is registered at Hostinger; its DNS (nameservers) is on Cloudflare (same account as Pages).
Started as a copy of the AI IftiStudios site; it is a separate project with its own accounts
(GitHub, Cloudflare and Web3Forms all use contactaitrendstudios@gmail.com).

## Run it on your computer
```
npm install
npm start          # site at http://localhost:8080
```

## Post a new master prompt
**Option A: Dashboard.** Open `/admin`, click **New Master Prompt Post**, fill the form, publish.
(To try the dashboard locally, run `npm run cms` in a second terminal, then open http://localhost:8080/admin.)

**Option B: Ask Claude.** "New post: [YouTube link] + [prompt]".

**Option C: By hand.** Copy any file in `src/blog/posts/`, rename it, and edit the top section:
- `youtubeId`: the part after `watch?v=`
- `category`: Cartoon, Kids, Documentary, Stickman…
- `prompt`: paste your master prompt (keep it indented)
- `tools`: tool names + links (affiliate links welcome)

## Auto-import from YouTube
`npm run sync` reads the channel's latest videos and pulls each video's files into the website
(new videos become new posts; edited Docs and files update the post).

**A tutorial can have several files**, for example a master prompt Doc **and** a Claude skill file.
Every file is picked up and added to the post:
- one Google Doc becomes the big **Master Prompt** box (copy button + Word/PDF/Text downloads);
- every other file gets its own box: text files (prompts, `SKILL.md`, `.md`, `.txt`) get a copy button,
  and every file gets download buttons (a skill Doc also downloads as `SKILL.md`; `.skill`/`.zip` files
  download as they are). Skills are labelled "Claude skill" and listed under "Files in this tutorial".

**Naming files in the master prompt folder** (one folder for all videos, no sub-folders needed):
| File in the folder | Shown on the tutorial page as |
|---|---|
| `<video title>-masterprompt` or `<video title>-mp` (Google Doc) | the big **Master Prompt** box: copy + Word / PDF / Text |
| `<video title>-skill` (Google Doc) | a **Claude Skill** card with one **Download skill (.zip)** button (`<skill-name>/SKILL.md`, ready to upload in Claude → Settings → Capabilities → Skills) |
| `<video title>-skill.zip` (uploaded zip or `.skill`) | a **Claude Skill** card: what it does (from SKILL.md), the files inside, install steps and one **Download skill (.zip)** button. No copy box: a skill only works as the whole folder |
| `<video title>` (no suffix, Google Doc or uploaded `.docx`) | the Master Prompt box (Word download; Google Docs also get PDF) |
| `<video title>.zip` / `.skill` (no suffix) | a Claude Skill box (a zip is always a skill) |

The title only needs to be roughly the same as the YouTube title. A skill Doc without SKILL.md front matter
(`name:` / `description:`) gets one added in the ZIP automatically, but writing your own is better.

**Where the files come from** (all shared "Anyone with the link → Viewer"):
1. **A Drive folder linked in the video description** (easiest): put the master prompt Doc and the skill
   file (and anything else) in one folder, and paste the folder link in the description. Every file in it is used.
2. **Several links in the description**: each Google Doc or Drive file link is used.
3. **The master prompt folder** "AI Trend Studios - Master Prompts" in the contactaitrendstudios@gmail.com Drive (https://drive.google.com/drive/folders/1JCLu1JSBLfT7Ws0CYGj8LJrzP3IvqjHM, `promptsFolderId` in `src/_data/site.json`): a Doc named like the YouTube
   title, or a **sub-folder** named like the title with all the files for that video inside.
   Small name differences are fine (capitals, emojis, "(1 Master Prompt)", a missing word).

The main prompt is the first Doc that isn't a skill (a Doc with "prompt" in its name wins). A Doc or file
counts as a skill when its name contains "skill", it is a `.skill` file, or it starts with `SKILL.md`
front matter (`name:` and `description:`). The "All my free master prompts" Doc (`allPromptsDocId`) is
always skipped, and a Doc that is already another post's main prompt is not added again.
The first time a video matches, the pairing is saved in the post (`promptDocId`, `promptFolderId`), so renaming
the video or the Doc later doesn't break it. A file removed from the folder/description is removed from the post.
A post with no files found is never changed. Shorts and videos with no files are skipped.
Once the site is on GitHub, `.github/workflows/sync-youtube.yml` runs this every 15 minutes, or press
"Run workflow" on GitHub to run it now.

## Blog link in the YouTube description (automatic)
After a new page is live, the pipeline swaps the **master prompt link** in the video's description for the page
link: the first line that mentions "master prompt" and has a Google Docs/Drive link keeps its words, only the
link changes (e.g. `Free anime fight master prompt: https://aitrendstudios.com/blog/<post>/`). If there is no
such line, `📃 Free master prompt + step-by-step guide: <link>` is added as the first line instead.
If the description also has a separate skill-file line with a Drive link, that line is removed and the master
prompt line becomes `… master prompt + skill file: <page link>` (one link; the page has both).
`node --env-file=.env scripts/youtube-description.mjs --post=<post>` rechecks one already-linked video.
The rest of the description, title, tags and category stay as they are. Each video is edited once
(`descriptionLinked: true` in the post); if the link is already in the description, nothing is changed.
- Code: `scripts/youtube-description.mjs` (`--dry-run` to preview).
- Access: Google Cloud project `ai-trend-studios-site` (contactaitrendstudios@gmail.com), OAuth client
  "YouTube description updater", app published "In production". GitHub secrets `YT_CLIENT_ID`,
  `YT_CLIENT_SECRET`, `YT_REFRESH_TOKEN`.
- The token belongs to the channel owner iffisatti100@gmail.com, brand account "Yellow Door English"
  (= the AI Trend Studios channel). To renew it: `node --env-file=.env scripts/youtube-auth.mjs` with
  `YT_CHANNEL_ID=UC9U2_TnjuCEG9nqGE6oG9NA`, then pick "Yellow Door English" (it refuses any other channel).

## Auto-written articles (Gemini + video transcript, free)
New posts get an article written by Gemini from the **video transcript** (main source), the description
and the master prompt.
1. **Transcript (Supadata):** YouTube blocks caption requests from GitHub's servers, so the free service
   https://supadata.ai reads the captions (free plan: 100 transcripts a month). Captions can take a while
   after upload: a new video is asked again once an hour for up to 6 hours, then the article is written from
   the description. Found transcripts are kept in `cache/transcripts/`, so each video costs one credit only.
2. **Article (Gemini):** free API key from https://aistudio.google.com (Get API key).
3. Local: copy `.env.example` to `.env` and paste both keys. GitHub: Settings → Secrets and variables →
   Actions → secrets `GEMINI_API_KEY` and `SUPADATA_API_KEY`.
4. `npm run articles -- --all` upgrades existing posts; `npm run articles -- <post-name>` rewrites one post.

Without keys (or if Gemini fails) the post uses your formatted YouTube description instead, and is
upgraded automatically on a later run. Articles you edit yourself are never replaced, and the
"Lock this article" switch in the dashboard blocks rewrites completely. Model: `articleWriter` in site.json.

**Time limits (so a run can never hang):** each Gemini model gets 150 s; if the main model is overloaded (503) or too
slow, the backup models in `articleWriter.fallbackModels` are tried, and if none answers the article is written from
the description and upgraded on a later run. Every other network call gives up after 90 s, and the whole GitHub job
stops after 20 minutes (the next 15-minute run carries on).

## Settings
`src/_data/site.json`: site name, domain, YouTube link, email, and `adsenseClient` (paste your `ca-pub-…` ID once AdSense approves you).

## Hosting (Cloudflare Pages)
Using AI Trend Studios' own accounts only (never the other channels' accounts):
1. GitHub repo: https://github.com/contactaitrendstudios-sys/aitrendstudios-site (public, account contactaitrendstudios-sys). This folder logs in with `GH_CONFIG_DIR=~/.config/gh-aitrendstudios` (set per repo in git config).
2. Cloudflare → Workers & Pages → connect the repo: build `npm run build`, output `_site`, variable `NODE_VERSION=22`.
3. Web3Forms: create a key for contactaitrendstudios@gmail.com, put it in `web3formsKey` and the email in `email` (site.json).
4. GitHub secrets `GEMINI_API_KEY` (Google AI Studio) and `SUPADATA_API_KEY` (supadata.ai) for transcript-based articles; optional Drive folder ID in `promptsFolderId`.
5. Optional: GitHub OAuth app for the `/admin` dashboard (callback `https://aitrendstudios.com/api/callback`),
   with `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` in Cloudflare.
