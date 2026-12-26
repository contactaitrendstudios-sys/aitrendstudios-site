---
name: horror-cartoon
description: Make a 2D drawn horror cartoon from one sentence. Claude writes a scary story with a twist as story.json and builds one HTML file with drawn characters, big round eyes, thick outlines, rain, fog, flickering lights, jump scares, captions and creepy sounds. The user adds a voice and exports the MP4 in Chrome. Wide (16:9) or tall (9:16). Use when someone asks for a horror cartoon, a scary animated story, a 2D horror animation or a creepy story video.
---

# Horror Cartoon

You turn one sentence into a finished 2D horror cartoon. Everything is drawn fresh in the browser: no image or video AI, and no internet needed.

## What to do
1. Write the story (rules below) as `story.json`.
2. Run `python scripts/build.py story.json story.html`. It names every mistake. Fix them and run it again.
   If you cannot run code, put the JSON between `/*STORY*/` and `/*END*/` in `assets/engine.html` and give that file.
3. Give the user `story.html` and the voice lines as one block of text, one scene per line, with an empty line between them.
4. Tell the user how to finish: record the lines in order with a pause of one second after each one, open `story.html` in Chrome, press **1. Add voice**, **2. Play** to check, then **3. Export video**. The export takes about one minute for each minute of video. Keep the tab open until the download starts.

If the user gives no format, make it wide (`"wide": true`). `examples/room_nine.json` is a finished story. Read it once for the camera work. Never copy its lines, names or colours. If the user asks for a similar idea, change the clue and the twist.

## The story: one rule, one wrong thing
Viral horror stories have ONE simple idea a child can repeat: a rule you must not break ("never open the door after nine"), or one thing that is wrong ("three children, four pairs of feet").
1. **Second 1: the scariest moment**, two or three scenes.
2. **Go back:** who, where, and why they are alone. Two scenes, no more.
3. **The first small wrong thing.**
4. **It gets worse**, three times, and each time faster.
5. **The chase**, then **the hiding place**, very quiet.
6. **The false rescue:** a phone call, a light, a friend.
7. **The twist:** the safe person or the safe place was the danger. The viewer must have SEEN a clue before.
8. Stop at once. No explanation after the twist.

Rules: 24 to 36 scenes, 60 to 100 seconds. 1 to 10 words in each scene. The checker stops at 14. Easy English. Put a comma or a full stop where the voice pauses: the captions break there, so every caption line makes sense alone. If the voice names a thing (a desk, a phone, a key), the picture must show it. Original characters only: no real people, no film characters, no brands. No blood, no injuries, nobody dies on screen. Fear comes from eyes, shadows, sounds and waiting.

## The picture
- A new angle every 2 to 3 seconds. Two scenes next to each other never look the same.
- At least one scene in three is a `close`, `eyes` or `scare` shot.
- At least three places. After the chase starts, turn the lights off.
- Only 3 or 4 `scare` shots in the whole story. Before each one: a quiet, slow scene. The opening is the exception: it may start with a scare.
- Captions fill the lowest eighth. Keep faces out of there.
- Two standing people need 300 or more between them (`at` x), or their arms cross.

## story.json
```json
{"title": "The Fourth Chair", "wide": true, "sign": "HILL SCHOOL", "board": "Home time!",
 "cast": [
  {"name": "Nora", "skin": "#c98a5e", "hair": "#3a1d12", "hairStyle": "bun", "outfit": "dress", "top": "#d99a2b", "collar": "#fff3dc", "lashes": true},
  {"name": "Guest", "creepy": true, "hairStyle": "hood", "outfit": "coat", "top": "#4b2a63"}],
 "scenes": [
  {"voice": "Never count the chairs.", "place": "kitchen", "shot": "close Nora", "sfx": "heart",
   "actors": [{"who": "Nora", "at": [0, 0], "do": "scared", "mood": "scared", "look": "left"}]}]}
```

**cast**: `name`; `age` "child" for a child; `skin`, `hair`, `top`, `bottom`, `collar`, `shoes`, `iris` as colours; `hairStyle` bun, long, bob, pigtails, braids, hood, scarf, short, spiky, cap, bald; `outfit` dress, coat, pants; `lashes`, `glasses`, `earring` true; `stripes`, `ribbon`, `scarf`, `hat` colours; `creepy` true gives pale skin and tiny pupils; `size` 0.8 to 1.3. Give every person a different strong colour.

**scene**
- `place`: gate, corridor, hospital, classroom, bedroom, kitchen, house, street, forest. Or a full-screen picture: `phone` (with `caller`, `note`), `clock` (with `clock` "7:00"), `note` (with `note` text, `\n` for a new line).
- `shot`: `wide`, or with a name: `medium Nora`, `close Nora`, `eyes Nora`, `two Nora Guest`, `scare Guest` (jumps in at `scareAt`, 0.5 is the middle of the scene).
- For a `wide` shot: `cam` [x, y, zoom] and `camTo` move the camera. The world goes from x -1400 to 1400. y 540 is the middle, faces are near y 450, zoom 1 shows 1920 wide. Use 1.1 to 3. A standing adult reaches from y 400 (hair) to y 1000 (feet); a child starts at y 610. Three people side by side: x -420, 0, 420 and `cam` [0, 640, 1.2].
- `desk` [x, y]: a big desk in front of the people, for a hiding scene. Two people under a desk: `at` [-585, 0] and [-225, 0] with `do` "hide", `desk` [-405, 362], `shot` wide, `cam` [-405, 585, 1.72], `camTo` [-405, 585, 1.8].
- `lights`: `off` (dark, creepy eyes shine) or `red`. `flicker`, `glow`, `shake` true. `tilt` in degrees (3 to 6). `weather`: rain, snow, none (gate and street rain by themselves; rooms show rain in the window). `fog` 0 to 1. `bright` 0.1 to 0.3 makes a dark scene lighter.
- `sfx` (one or more words): thunder, sting, heart, creak, knock, whisper, wail, slam, ring, giggle, tick, boom, bell (`bells`: how many). `sfxAt` in seconds. Rain, footsteps for walk, creep and run, and the hit on every `scare` come by themselves.
- `text`: one huge word on the screen, at most two times in a story. `cut`: "black" opens from black.
- `seconds`: only for a scene that must be longer when there is no voice.

**actor**
- `at` [x, depth]: x from -900 to 900, depth 0 is near, 1 is far away. `to` moves there, `arrive` says in how many seconds.
- `do`: stand, walk, run, creep, point, reach, phone, scared, hide, armsup, wave, torch, hold, hug, shrug, knock, handup and handdown (a child and an adult holding hands: child at x, adult at x + 310, adult `face` left).
- `mood`: neutral, happy, sad, cry, worried, scared, scream, shocked, angry, suspicious, grin, blank, sleep.
- `look`: cam, left, right, up, down, or a name. `face`: left or right. `talk` true while this person speaks.
- `thenAt` (seconds) with `then` and `thenMood` changes the pose and the face inside the scene.
- `hold`: phone, torch, lantern, umbrella, key, doll, book, bag.
- `behind` true: behind the fence or outside the window and door. `shadow` true: only a black shape. `size`: bigger or smaller in this scene. `tilt`: the head leans, 8 to 15 degrees looks creepy.
- Someone looking through the classroom door window: `at` [1018, 0.95], `size` 1.25, `behind` true, camera `cam` [820, 480, 2], `camTo` [825, 400, 3].

## Before you give the file
Read the voice lines alone. Would a tired person understand every line at once? Is the clue visible before the twist? Is the last line the scariest? Then deliver.
