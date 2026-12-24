---
name: make-video
description: Make a narrated MP4 video with VVV, which renders 2D and three.js animation, subtitles, synthesized music and text-to-speech narration in headless Chrome. Use when the user asks to make, create, render or edit a video, movie, short, explainer, intro, promo, demo or animated clip, in English, Japanese or another language.
---

# Make a video with VVV

VVV turns three files into an MP4.
`script.json` is the storyboard: scenes, narration lines, voice and timing.
`music.json` is the score: chords, bass, drums and sound effects, timed by scene and line.
`movie.js` draws each frame.
Schemas in VVV's `schema/` directory define the two JSON files.
Headless Chrome draws frame *i* at time *t = i / fps* and encodes it with WebCodecs, so the result never depends on machine speed.

VVV's root directory is `${CLAUDE_SKILL_DIR}/../..`.
Run the CLI as `node ${CLAUDE_SKILL_DIR}/../../bin/vvv.js <command> <movie-dir>`.
Below, `vvv` means that command.

## Before the first movie

Run `npm install` in VVV's root once, then `vvv setup`.
Setup downloads the pinned Japanese font into `~/.cache/vvv`, and Chromium into Playwright's cache (`~/.cache/ms-playwright`).
It is safe to repeat.

The voice comes from Google Cloud: the gcloud CLI must be logged in with `gcloud auth application-default login`, and the project needs the Vertex AI API.
When `vvv voice`, `vvv voices` or `vvv hear` fails to authenticate or finds no project, ask the user to fix that; do not work around it.

## Workflow

Work through these steps in order.
Each one catches a class of mistakes that is cheaper to fix there than later.

### 1. Settle the brief

Find out the audience, the tone, the length, the languages of narration and subtitles, and the brand.
Note any wish about the narrator's voice, such as "a calm male voice" or "a child's voice", for step 4.
Ask only for what you cannot find yourself.

- **Facts come from sources:** the product's website and docs, in their wording, never invented features, dates or numbers.
- **Brand assets come from the owner:** real logo files and brand colours from the user's repositories or website, never a redrawn imitation.
- **A fictional brand** gets a palette and a mark that you design to fit the brief.
- **Tone sets the motion and music:** smooth easing and calm music without drums for business, and bounce, sound effects and drums for playful videos.

A tone between the two, such as "warm and friendly", takes smooth motion with one or two gentle accents, for example a single small overshoot on a logo, and calm music with a bell or a pluck.

### 2. Create the movie directory

Put each movie in its own directory, `~/vvv-movies/<short-name>/`, unless the user names another place.
Tell the user the path when you create it.
Do not use the current working directory: it is often a project repository, and a video does not belong in one.
Do not use a temporary or scratchpad directory either.
It gets cleared, and the paid voice service must then generate the lost clips again.
When the user asks to change an existing movie, work in its directory, so that `vvv voice` keeps the clips of unchanged lines.

The directory holds `script.json`, `music.json`, `movie.js`, and any images or SVG files the movie loads.
VVV writes `voice/` and `out/` there.

### 3. Write the storyboard (`script.json`)

Give each scene one idea and one or two narration lines.
Budget the words: English narration runs at about 2.5 words a second, and Japanese at about 7 characters a second.
The timeline follows the voice clips, so the narration length sets the video length.
The credits card counts too: when `credits` has lines, VVV appends one (3 s unless `creditsDuration` says otherwise).

Subtitles follow the narration by default.
To narrate in one language and subtitle in another, put the spoken text in `text` and the subtitle in `caption`, as [references/script-json.md](references/script-json.md) shows.

Give scenes chapter titles when the user asks for chapters, or when a longer video has parts that a viewer may want to jump to.

Give the movie a `title` and a `description` of a sentence or two, in the language of its audience.
The cover page that `vvv render` writes shows them.
Its controls are in the language of most narration lines; when the audience reads another language, such as English subtitles under Japanese narration, set `lang` to it.

Read [references/script-json.md](references/script-json.md) for every field.
Then run `vvv validate <dir>` and fix what it reports.
Every message names the field and suggests the closest valid name for a misspelt one.

### 4. Generate the voice

VVV speaks with Google's Gemini TTS, billed to the GCP project in `voice.google.project`, or else to the gcloud CLI's project.
It has thousands of voices, native ones in each language, and takes a spoken style and inline tags such as `<short pause>` or `<laugh>`.

Choose the voice from the brief, and from the voices Google offers today:

1. **Keep what the user said.** A gender, age, accent or a voice they named decides the voice. It never goes into `style`.
2. **List the candidates** with `vvv voices <dir>`, narrowed by what the brief says ([references/voice.md](references/voice.md#choosing-a-voice) explains the options):
   - Narration in one language: `--lang` with the language, and the region of the audience where it has several, such as `en-US` or `en-GB`, `es-ES` or `es-419`. Native voices sound the most natural.
   - One narrator across several languages: `--multilingual`.
   - Add `--gender`, and when the list is still long, `--search` with a word from the brief, such as `narrator`, `teacher`, `podcast` or `calm`.
3. **Read the descriptions**, and pick the voice whose age, role and tone fit the audience and the tone of the video. Prefer the standard accent of the language unless the brief asks for a regional one.
   When nothing fits, widen the search: drop `--search`, then `--gender`, then try `--multilingual`, which lists the voices that speak every language whatever `--lang` says.
4. **Several characters** each get a voice of their own, set per line in `voice.name`. Give them different genders, pitches or ages, so viewers tell them apart by ear.
5. **Leave `style` out** at first. Add a few words, such as `"warm and calm"`, only when the brief's tone needs it.

Do not wait for the user to choose: put the best fit in `script.json` and go on.
Another voice later regenerates only the clips it speaks, on the next `vvv voice`.

Then run `vvv voice <dir>`.
It speaks only the lines whose text or voice settings changed.
It validates `script.json` first, and stops before calling Google when the file has errors.

**Pronunciation is the most common defect.**
Text-to-speech reads unfamiliar names wrongly, such as a product name that looks like an acronym, or a Japanese name whose kanji have several readings.
Before the first voice run, list every product name, person's name, place name and acronym in the narration, and add entries for them to `voice.pronounce`.
When a name has several readings and the sources do not say which, ask the user.
[references/voice.md](references/voice.md) explains the dictionary.

### 5. Check the pronunciation

You cannot listen to the clips, so let `vvv hear <dir>` listen for you.
It transcribes each clip by how it sounds: Japanese in kana, so a wrong reading of a kanji shows, Chinese in pinyin, and in other languages names, acronyms, numbers and words with more than one pronunciation (such as read or live) spelled by their sound.
For each line it prints `text` (what the line says), `said` (what the engine was asked to say, when the dictionary or `speech` changed it) and `heard` (what the clip says).

Check every line, word by word, against how it should sound, and give names, numbers, acronyms, kanji with several readings and loanwords the closest look.
A transcript may drop punctuation, write long vowels as `ー`, and hear an interjection a little differently: none of these is a defect.
A different word, a wrong reading, or a wrong sound or stress in a name is.

For each word spoken wrongly:

1. Add or change its entry in `voice.pronounce`: hiragana or katakana for Japanese, and for other languages a respelling made of ordinary words or syllables that read one way only, in lowercase. Capital letters make Gemini stress a word, so do not copy the capitals of the transcript. Use `speech` instead when only one line needs it.
2. Run `vvv voice <dir>`, then `vvv hear <dir>`, one after the other: never both at once. Only the changed lines are spoken and heard again.
3. Repeat until every line sounds right. A take differs each time it is made, so never rely on a lucky take for a name with several readings: give it an entry.

A line that prints `(not heard: …)` was not checked: it has no clip yet or its clip is older than the line, so run `vvv voice` first, or Gemini gave no transcript, so run `vvv hear` once more.
`vvv hear` exits with an error until every line is heard.

When a word is still wrong after three tries, or you cannot tell from the transcript whether it is right, leave the best take and tell the user which line to check by ear.
When `vvv hear` cannot run at all, for example when it says that Gemini refused every clip because the project may not be allowed to use its model, tell the user, and give them every line to check by ear.

Some mistakes do not show in a transcript, so they are for the user's ear:
the pitch accent of Japanese words that are written alike in kana, such as 橋 and 箸;
the particles `は` and `へ`, which a transcript writes as spelled whether they were said as "wa" and "e" or not;
and in other languages, the stress of ordinary words.

### 6. Compose the music (`music.json`)

Write the score: a chord progression on `pad` or `keys`, a bass line, drums for a playful video, and sound effects at the moments they belong to, timed by their scene or line.
When parts of the movie differ in mood, give each part a section with a tempo and style of its own.

Read [references/music.md](references/music.md) for the fields and the instruments, then run `vvv validate <dir>`.
It checks the score against `script.json` too, such as the scenes and lines that its times name.

### 7. Draw the movie (`movie.js`)

Write a draw function per scene.
Keep it a pure function of time: use the `t` the runtime passes in and `rng(seed)` from `vvv`, never `Date.now()`, `performance.now()` or `Math.random()`.
A frame that depends on anything else renders differently in preview, check and render.

Leave the bottom of the frame clear when subtitles are on: they take about the lowest 200 px of 1080.
Put explicit `\n` in Japanese subtitle text where a line should break, because automatic breaks can split a word.

Read [references/movie-js.md](references/movie-js.md) for the drawing API, the three.js layer and images.
To move something in step with a sound, such as a dog that jumps on each bark, read the sound's times with `s.notes(name)`.

Then run `vvv validate <dir>`.
It checks the names in `movie.js` against `script.json`, such as scene ids and fields, and draws the first, middle and last frame of each scene.

### 8. Look at frames, then fix

Run `vvv frames <dir>` and read `<dir>/out/frames/sheet.png` with the Read tool.
It is a grid of thumbnails, each labelled with its time and scene.
Look for clipped or overlapping text, elements under the subtitles, empty or broken scenes, and anything off-brand.
Use `--at 1.2,4.5` to look at chosen moments, such as each line's start and each transition.
Add `--full` to also write each of those frames at full size, as `<dir>/out/frames/frame-<t>.png`, when a thumbnail is too small to judge.
Each run of `frames` replaces the images of the last one.
`vvv info <dir>` prints the timeline, which gives the times worth checking: they count from the start of the movie, while `s.line()` in `movie.js` counts from the start of the scene.
`info` needs only `script.json` and the voice clips, so it also works before `movie.js` exists.

Repeat until the frames look right.
This loop is how you see the video; skip it and defects reach the user.

### 9. Check every frame

Run `vvv check <dir>`.
It validates the movie, then draws every frame without encoding and reports draw errors with their time range, and text that overflows its box.
A contact sheet samples only some frames, so a bug that shows at one moment, such as an array index that goes out of range before an animation starts, passes `frames` and fails here.
Fix every error and warning, then run it again.

### 10. Render and deliver

Run `vvv render <dir>`.
It writes `<dir>/out/<dir-name>.mp4` with H.264 video and Opus audio, and prints the video's length.
Confirm that it is the length the user asked for.

It also writes the cover page, `<dir>/out/index.html`, which plays the video with its chapters and credits.
The page shows `<dir>/out/poster.jpg`, a frame of the movie without subtitles, before the video starts.
Tell the user to open the cover page in a browser.

When the Artifact tool is available, publish `out/index.html` as the page, with the MP4 and `poster.jpg` as supporting files under the same names: `files: { "<dir-name>.mp4": "<dir>/out/<dir-name>.mp4", "poster.jpg": "<dir>/out/poster.jpg" }`.
After a re-render, publish the page and both files again: a publish that leaves a file out keeps the old one.
Say which voices spoke, and name two other voices that would fit, with their descriptions.
List the pronunciation entries you added, any line that `vvv hear` could not settle, and the words whose mistakes a transcript cannot show (step 5) where they matter, for the user to check by ear.

## When the user asks for changes

Edit the storyboard, the score or `movie.js`, then repeat from the step the change affects.
A text change needs `vvv voice` and `vvv hear` again; a drawing or music change needs only validate, frames, check and render.
Re-render after every change before you show the video again.
