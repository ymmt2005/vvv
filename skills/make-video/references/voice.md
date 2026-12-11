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
`vvv voices` lists the voices Google offers, one per line: id, gender, pitch, accent and a description of the voice and what it suits.

```sh
vvv voices my-movie --lang ja --gender female
vvv voices my-movie --lang en-GB --search narrator
vvv voices my-movie --multilingual
```

- `--lang` takes a language, such as `ja`, or a language and region, such as `en-GB` or `es-419`. It lists the voices native to it, which sound the most natural in it.
- `--multilingual` lists the voices that speak every language, such as Charon or Kore, for one narrator across several languages. They all speak the language of `--lang`, so `--lang` does not narrow them.
- `--gender` is `female`, `male` or `neutral`.
- `--search` keeps the voices whose id, name, accent or description holds every word given, such as `narrator`, `teacher` or `calm`.

The list is cached for a day, so run it as often as you like; `--refresh` fetches it again.
Put the id in `voice` or a line's `voice.name`, such as `"ja-jp-storyteller-5"` or `"Charon"`.
A voice the project designed in the Google Cloud console (Preview), with an id that starts with `voice_`, is listed and works the same way; one designed without a language passes every `--lang`.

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

VVV removes these tags from the subtitles and from the line text that `movie.js` gets, such as in a speech bubble.
Other text in angle brackets, such as `<input>`, stays as written.

Capital letters stress a word: `"This is a VERY important point!"`.
Put such a line in `speech`, so the subtitle keeps normal case.

## The pronunciation dictionary

`voice.pronounce` maps words to how they should be spoken, per language.
VVV applies it to every line's spoken text, including `speech`; subtitles keep the original word.
Matching is case-sensitive.
For Latin text it covers whole words only, so `AI` does not change `AIDS`; Japanese has no word boundaries, so a Japanese entry matches wherever its characters appear.

```json
"pronounce": {
  "en": { "Orito": "oh-ree-toe", "Nguyen": "win" },
  "ja": { "渋谷": "しぶや", "VVV": "ブイブイブイ" }
}
```

A value is a respelling, which replaces the word in the spoken text: in English, a spelling that reads unambiguously, and in Japanese, hiragana or katakana.
Gemini has no phoneme or IPA input, so `[[ ]]` values are refused.
It reads common acronyms such as "AI" and "ID" correctly without help.
The `spoke …` lines that `vvv voice` prints show each line's text after the dictionary.
Write respellings in Latin letters in lowercase: Gemini reads capital letters as stress.

## Checking pronunciation with `vvv hear`

`vvv hear <dir>` sends each clip to Gemini 4 Hydrogen, which writes down how it sounds: Japanese in kana and never kanji, Chinese in pinyin, and in other languages names, brands, acronyms, numbers and words with more than one pronunciation (such as read or live) spelled by their sound, with the stressed syllable in capitals.
It prints, for each line:

```
a-1 (ja)
  text:  角田さんと東海林さんは、御徒町の会社で働いています。
  said:  つのださんとしょうじさんは、御徒町の会社で働いています。
  heard: つのださんとしょうじさんはおかちまちのかいしゃではたらいています
```

`said` appears only when `speech` or the dictionary changed the text.
A line with no clip yet, a clip older than its text or settings, or no transcript from Gemini, prints `heard: (not heard: …)` with the reason, and `vvv hear` then exits with an error.
When Gemini refuses every clip it is sent, two or all there were, `vvv hear` stops: the project may not be allowed to use the model.
Run `vvv hear` only after `vvv voice` has finished.
Each transcript is kept in `voice/heard.json` with a hash of its clip, so the next run transcribes only the clips that changed; `--force` transcribes them all again.
It is billed to the same project as the voice, at a few hundred tokens a line.

A transcript is a model's hearing, so it can be wrong too.
When `heard` differs from the intended reading, respell the word anyway: a respelling does no harm when the engine was right.
A transcript cannot show Japanese pitch accent, whether the particles `は` and `へ` were said as "wa" and "e", or the stress of ordinary words in other languages.
