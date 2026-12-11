# Voice and pronunciation

`vvv voice <dir>` speaks every line of `script.json` into `<dir>/voice/<line id>.wav` and writes `voice/manifest.json`.
It regenerates a clip only when the line's text or voice settings change, so a good take stays.
`--force` regenerates every clip.

## Gemini TTS

VVV speaks with Google's Gemini TTS on Vertex AI, billed to a GCP project: natural, professional voices that follow the tone of the text, in English, Japanese, Chinese, Spanish, French and Portuguese.

```json
"voice": {
  "google": { "project": "my-gcp-project", "voice": "Charon" }
}
```

- `project` pays for the requests, and needs the Vertex AI API: `gcloud services enable aiplatform.googleapis.com --project=<project>`. Without it, VVV bills the gcloud CLI's project (`gcloud config get-value project`).
- `model` is `gemini-3.8-flash-tts` (default), or `gemini-3.8-flash-lite-tts`, which is cheaper and quicker but less expressive.
- `voice` picks the voice; see [Choosing a voice](#choosing-a-voice).
- `style` is how to deliver every line; see [Style](#style). Leave it out at first.
- Per line, `voice.name` picks another voice and `voice.style` another delivery.

Credentials come from Application Default Credentials.
If a request fails to authenticate, ask the user to run `gcloud auth application-default login`.

Google does not repeat a take exactly, so a regenerated line can come out a little different.
VVV keeps clips until their line changes, so this shows only after an edit.

### Choosing a voice

Choose the voice for who is speaking: gender, age and accent belong to the voice, never to `style`.
Two kinds of voice work:

**The 30 named voices** speak every language, with an American base.

| Voice | Gender, pitch | Recommended for |
|---|---|---|
| Charon | male, low | Technical explainers, documentaries |
| Algieba | male, low | Corporate videos, polished explainers |
| Iapetus | male, low | Help videos, onboarding walkthroughs |
| Schedar | male, low | Neutral scripts, documentation readouts |
| Orus | male, low | Project reports, safety readouts |
| Alnilam | male, low | Authoritative instructions, announcements |
| Sadachbia | male, low | Daily digests, podcasts |
| Puck | male, low | Podcasts, entertainment reviews, ads |
| Fenrir | male, low | Sports clips, energetic intros |
| Achird | male, low | Casual walkthroughs, vlogs |
| Umbriel | male, low | Reviews, casual explainers |
| Zubenelgenubi | male, low | Startup updates, casual pitches |
| Algenib | male, low | Dramatic narration, intense stories |
| Enceladus | male, low | Storytelling, intimate narration |
| Rasalgethi | male, medium | History lectures, audiobooks |
| Sadaltager | male, medium | Scientific explanations, deep dives |
| Kore | female, medium | News reports, official messages |
| Gacrux | female, medium | Official announcements, serious presentations |
| Erinome | female, medium | Training walkthroughs, instructions |
| Despina | female, medium | Marketing ads, professional e-learning |
| Sulafat | female, medium | Onboarding screens, warm welcomes |
| Aoede | female, medium | Lifestyle or travel vlogs |
| Callirrhoe | female, medium | Friendly guides, casual vlogs |
| Autonoe | female, medium | Promotions, product feature updates |
| Vindemiatrix | female, medium | Kids content, meditation videos |
| Leda | female, high | Pop culture updates, gaming content |
| Laomedeia | female, high | Sales pitches, social media marketing |
| Zephyr | female, high | Showreels, product announcements |
| Achernar | female, high | Quiet or personal storytelling |
| Pulcherrima | neutral, medium | Sales calls, direct prompts |

**The Extended Voice Library** has over 2,000 voices, each native to one language and accent, such as 115 Japanese voices in Tokyo, Osaka and Fukuoka Japanese.
For narration that is all in one language other than English, a native voice usually sounds more natural than a named one.
`vvv voices` lists them, one per line: id, gender, pitch, accent and a description.

```sh
node bin/vvv.js voices my-movie --lang ja --gender female
node bin/vvv.js voices my-movie --lang ja --search narrator
```

Put the id in `voice`, such as `"ja-jp-storyteller-5"`.
`--search` matches parts of ids too, so `--search kore` also lists Korean voices.
You cannot hear the voices: suggest two or three to the user with their descriptions, and let them choose by ear.
A voice the project designed in the Google Cloud console (Preview), with an id that starts with `voice_`, works the same way.

### Style

`style` sets the delivery of a whole line in a few words: emotion, pace, volume.
For example `"cheerful and friendly"`, `"speaking slowly"`, `"whispered urgently"`, `"sarcastic"` or `"monotone and flat"`.

- Start without a style: most lines sound right without one.
- Keep it short. Long direction, such as a paragraph about the character, makes the voice drift.
- For a steady baseline, use one exact string for every line, in `voice.google.style`.
- When the mood changes, split the text into lines and give each its own `voice.style`.
- Never put age, gender, a name or an accent in `style`; choose a voice for those.
- Keep instructions out of the text itself, because Gemini may read them aloud.

### Inline tags, pauses and emphasis

Gemini speaks tags in angle brackets where they appear in the text, such as a pause or a laugh:

```json
{ "lang": "en", "text": "Wait... <short pause> did you hear that? <gasp> Someone's at the door." }
```

- Pauses: `<short pause>` and `<long pause>`. Punctuation such as commas, `--` and `...` also makes pauses.
- Sounds: `<breath>`, `<sigh>`, `<laugh>`, `<chuckle>`, `<giggle>`, `<gasp>`, `<cough>`, `<throat-clearing>`, `<whispers>`, `<yawn>`, `<cheer>`, `<groan>`, `<cry>`, `<sob>`, `<scream>`, `<shout>`, `<snort>`, `<tsk>`, `<phew>`, `<pant>`, `<exhales>`.
- Write tags in English, also in Japanese and other languages: `"えっと… <short pause> 実は、<laugh> まだ決めていません。"`.
- Tags are for human sounds only; sound effects such as applause belong in `music.json`.

VVV removes the tags from the subtitles and from the line text that `movie.js` gets, such as in a speech bubble.

Capital letters stress a word: `"This is a VERY important point!"`.
Put such a line in `speech`, so the subtitle keeps normal case.

## The pronunciation dictionary

`voice.pronounce` maps words to how they should be spoken, per language.
VVV applies it to every line's spoken text, including `speech`; subtitles keep the original word.
Matching is case-sensitive.
For Latin text it covers whole words only, so `AI` does not change `AIDS`; Japanese has no word boundaries, so a Japanese entry matches wherever its characters appear.

```json
"pronounce": {
  "en": { "Orito": "Oh-ree-toe", "Nguyen": "win" },
  "ja": { "渋谷": "しぶや", "VVV": "ブイブイブイ" }
}
```

A value is a respelling, which replaces the word in the spoken text: in English, a spelling that reads unambiguously, and in Japanese, hiragana or katakana.
Gemini has no phoneme or IPA input, so `[[ ]]` values are refused.
It reads common acronyms such as "AI" and "ID" correctly without help.
The `spoke …` lines that `vvv voice` prints show each line's text after the dictionary.

You cannot listen to the result, so be explicit with names: add an entry for every product name and person's name in the narration before the first voice run, and tell the user which entries you added so they can check them by ear.
