# Master Prompt สำหรับระบบสร้างภาพยนตร์ AI แนว Motivational Animated Parable

ไฟล์นี้มี 5 ส่วน

| ส่วน | ใช้กับ | ใช้ทำอะไร |
|---|---|---|
| **A. System Build Prompt** | Claude Code / Codex | สั่งให้สร้างระบบทั้งระบบ ตั้งแต่คิดเรื่องจนได้ไฟล์ MP4 |
| **B. Episode Prompt** | ระบบที่สร้างเสร็จแล้ว หรือ Claude โดยตรง | สั่งสร้างตอนใหม่หนึ่งตอน |
| **C. Visual Prompt** | โมเดลสร้างภาพหรือวิดีโอ เช่น Higgsfield, Kling, Veo | ใช้เมื่ออยากสร้างช็อตด้วย AI แทนการเรนเดอร์ด้วยโค้ด |
| **D. ตัวอย่าง 2 ตอน** | ทุกส่วนข้างบน | เรื่องใหม่ที่ใช้สูตรเดียวกัน ไว้ทดสอบระบบ |
| **E. Development Prompt** | Claude Code / Codex | พัฒนาระบบ ParableForge ที่สร้างแล้วต่อ |

> **สร้างแล้ว:** ระบบที่ได้จากส่วน A อยู่ที่ [`parableforge/`](parableforge/) อ่านวิธีใช้ใน [`parableforge/README.md`](parableforge/README.md) และดูว่าต่างจากพรอมต์ตรงไหนเพราะอะไรใน [`parableforge/docs/DECISIONS.md`](parableforge/docs/DECISIONS.md) ถ้าจะพัฒนาต่อ ใช้ส่วน E

**วิธีใช้กับ Claude Code / Codex:** เปิด repo นี้แล้วพิมพ์

```text
อ่าน video-production/MASTER_PROMPT.md ส่วน A แล้วทำตามทีละ milestone เริ่มจาก M1 และหยุดให้ฉันตรวจหลังจบแต่ละ milestone
```

พรอมต์เขียนเป็นภาษาอังกฤษโดยตั้งใจ เพราะ agent เขียนโค้ดและโมเดลสร้างภาพจะตีความได้แม่นกว่า ส่วนเนื้อเรื่องและตัวหนังสือในคลิปยังเป็นภาษาไทยได้ (ตั้งค่า `--lang th`)

---

## A. System Build Prompt (สำหรับ Claude Code / Codex)

```text
# ROLE
You are a senior software engineer and animation technical director. Build "ParableForge":
a code-driven AI short-film system that turns one mantra (e.g. "Pain is a teacher") into a
finished vertical MP4 in the "motivational animated parable" genre: minimal faceless 2D
characters, dark cinematic worlds, one short story, one lesson, no lecturing.

# SOURCE OF TRUTH (read before planning)
- video-production/README.md: genre analysis (sections 2–4) and production standard (section 5).
- video-production/presets/simply-parable.yaml: numbers for palette, characters, layout,
  timing, motion, audio, export and QA.
Numbers come from the YAML. Architecture comes from this prompt. If something is unclear,
write the question in docs/QUESTIONS.md, pick a sensible default, and continue.

# OUTCOME
A CLI:
  parable new --mantra "<text>" --type perspective_twist|struggle_rise \
              --lang th|en --duration 40 --seed 7 --out out/<slug>
  parable render out/<slug> [--preview]      # re-render after hand edits to the JSON files
It writes:
  story.json       beat sheet (validated)
  characters.json  character specs (validated)
  shots.json       shot list with emotion, camera, actions, VFX, text and audio cues
  preview.mp4      540x960, fast
  final.mp4        1080x1920, 30 fps, H.264 High, yuv420p, AAC 48 kHz, -14 LUFS, +faststart
  thumb.jpg, captions.srt, metadata.json (title = mantra, description, hashtags)

# PIPELINE: one module per stage, typed input and output, schema-validated, cached by
# content hash so changing one stage re-runs only the stages after it
 1. Story Engine: an LLM writes StorySpec from the mantra and the story-type template in the
    YAML (beat names and time ratios). Validate; if invalid, retry with the validation errors
    (at most 3 times).
 2. Character Engine: CharacterSpec[] (archetype, silhouette, signature props, one identity
    color, face detail level). Build each character as a parametric SVG rig: head circle,
    capsule limbs with bones, outline width from the YAML, and every pose in the pose library.
 3. Emotion Director: turns each beat's {label, valence, intensity} into concrete parameters
    (color grade, key-light temperature, vignette, camera distance and move, motion tempo,
    music intensity) using the emotion map in the YAML.
 4. Shot Planner: an LLM turns StorySpec plus the emotion parameters into Shot[]; code then
    enforces the rules: hook within 3 s, reading time for text, safe zones, silence before the
    peak, at most 2 speech bubbles.
 5. Asset Builder: backgrounds and props as layered SVG scenes (room, factory street, volcanic
    slope, ...) built from palette tokens. Optional adapter for AI-generated backgrounds,
    off by default.
 6. Animation Renderer: pose-to-pose tweening with easing, idle breathing, a camera rig
    (static, push_in, pull_out, pan, tilt, shake), verlet-rope chains, pendulum props,
    particles (rain, debris, embers).
 7. VFX and Text: glow/bloom, aura, lightning, motion blur, desaturated flashback grade,
    speech bubbles (pop-in), title slam (overshoot, shake, synced to the boom), watermark.
 8. Audio Engine: a cue sheet from shots.json, music bed plus ambience plus SFX plus
    optional TTS, ducking, then loudnorm to -14 LUFS / -1 dBTP. Audio comes only from
    providers behind an interface; ship a mock provider and a local licensed-SFX folder.
 9. Exporter: ffmpeg encode exactly as the YAML export block says, plus thumbnail (the peak
    frame), SRT for every on-screen line, and metadata.json.
10. QA Gate: automated checks from the YAML qa block (resolution, fps, codecs, duration,
    loudness, text reading time, safe zones, hook timing, silence before peak). Write
    qa_report.json and fail the run if any check fails.

# TECH STACK (defaults; record any change and the reason in docs/DECISIONS.md)
- TypeScript in one package, Node 20+, run with tsx (no build step).
- Renderer: @napi-rs/canvas (Skia) draws each 1080x1920 frame; raw RGBA frames go to
  ffmpeg over a pipe. Keep the renderer behind one class so another one can replace it.
- Schemas: zod. One catalog module lists every scene, pose, effect and sound; the schema,
  the LLM prompt and the tests all read it.
- LLM: the Claude API through the official SDK, with the model pinned by an environment
  variable or picked at run time. The reply is JSON checked in code with zod and a lint pass,
  and the problems go back for a fix (at most 3 attempts). An offline template provider
  covers runs without an API key.
- Audio: generated in code (synths, noise, filters, reverb), normalised with our own
  BS.1770-4 meter and a look-ahead true-peak limiter.
- Media: ffmpeg and ffprobe on PATH. Convert RGB to YUV with an explicit BT.709 matrix.
- Tests: vitest. Schema and catalog tests, loudness tests, story-provider tests with a mocked
  client, a determinism test, and an end-to-end test that renders a short clip and runs the
  QA Gate on it.
- Secrets only from environment variables; never commit keys. Every random choice uses the seed.

# DATA CONTRACTS (zod; keep the names)
StorySpec  { id, mantra, type, language, durationSec, logline, lesson,
             beats: Beat[] }
Beat       { id, name, startSec, endSec, purpose,
             emotion: { label, valence: -1..1, intensity: 0..1 },
             dialogue?: { speakerId, line }[], onScreenText? }
CharacterSpec { id, name, archetype: "elder"|"youth"|"everyman"|"rival"|"companion",
             headScale, outlinePx, colors: { body, accent }, props: string[],
             faceDetail: "none"|"brows"|"brows_beard"|"closed_eyes", poses: string[] }
Shot       { id, beatId, startSec, durationSec, sceneId,
             framing: "wide"|"medium"|"close"|"extreme_close",
             camera: { move: "static"|"push_in"|"pull_out"|"pan"|"tilt"|"shake",
                       from, to, easing },
             actions: { characterId, pose, fromPose?, at, durationSec, easing }[],
             grade: "warm_room"|"flashback_desat"|"hell_slope"|"aura_peak"|string,
             vfx: { type, params, at, durationSec }[],
             text?: { kind: "bubble"|"title_slam"|"caption", content, speakerId?, anchor },
             audio: { music?: string, ambience?: string, sfx: { id, at }[] },
             transitionIn: "cut"|"dissolve"|"white_flash"|"match_cut" }

# STORY RULES (put these in the Story Engine system prompt)
- The title is the mantra, 6 words or fewer. The lesson is shown and never said aloud.
- The first 3 seconds show who is struggling and what the problem is.
- perspective_twist: complaint, then a desaturated flashback that reveals the elder's far
  harder past, then a return in closer framing with silent realization, then a small warm
  gesture.
- struggle_rise: struggle on a diagonal, fall, breaking point (0.5–1.5 s of near-silence,
  heartbeat), transformation with an aura, then a ONE-WORD title slam.
- At most 2 speech bubbles and 14 words per bubble. On-screen text in the --lang language.
- Original stories and characters only. Never reuse names, plots, titles or watermarks from
  reference channels. Show violence symbolically, without gore.

# MILESTONES (stop after each one, show the output, and wait for review)
M1 Skeleton: the package, schemas, a YAML preset loader, a CLI stub, tests.
M2 Rig: 2D character rig and pose library, rendering a still 1080x1920 frame of the warm
   room with two characters, plus golden-frame tests.
M3 Motion: tweening, camera rig, particles, rope chains; a 5-second render of
   shots.json written by hand.
M4 Story and shots: the LLM stages with validation and retry, and the emotion map applied.
M5 VFX and text: grades, glow, aura, lightning, bubbles, title slam, watermark.
M6 Audio and export: cue sheet, mix, loudnorm, ffmpeg export, thumbnail, SRT, metadata.
M7 QA and samples: the QA Gate, then render both sample episodes from
   MASTER_PROMPT.md part D end to end (one perspective_twist and one struggle_rise).

# ACCEPTANCE CRITERIA
- `parable new ...` runs from a mantra to final.mp4 with no manual step, and the QA Gate
  passes.
- Two runs with the same seed give identical JSON and visually identical frames.
- Editing shots.json and running `parable render` re-renders without calling the LLM.
- Each character looks the same in every shot (checked by snapshot).
- README for the system: setup, environment variables, CLI usage, adding a new scene,
  pose or preset.

# WORKING RULES
- Write the plan in docs/PLAN.md first. Make small commits and run the tests before each one.
- Never stub a stage silently: a mock must say it is a mock in its output and in qa_report.json.
```

---

## B. Episode Prompt (สั่งสร้างตอนใหม่)

ใช้เป็น system prompt ของ Story Engine หรือวางให้ Claude ตรง ๆ เพื่อให้ได้ JSON ที่แก้ต่อแล้วเรนเดอร์ได้

```text
Create one new episode for ParableForge, following the preset "simply-parable".

MANTRA (title): {{mantra, 6 words or fewer}}
STORY TYPE: {{perspective_twist | struggle_rise}}
ON-SCREEN LANGUAGE: {{th | en}}
DURATION: {{30–45}} seconds
AUDIENCE: {{e.g. Thai students and first-jobbers aged 16–28}}
EMOTIONAL ARC: {{e.g. frustration → shock → shame → warmth}}
SETTING IDEAS (optional): {{...}}
MUST AVOID: lecturing, gore, real brands, any plot or character from reference channels.

Return JSON only, with three top-level keys: "story" (StorySpec), "characters"
(CharacterSpec[]), "shots" (Shot[]). Follow the beat template and time ratios of the story
type, keep the hook inside 3 s, at most 2 speech bubbles of 14 words or fewer, and give
every shot an emotion-driven camera move, a grade, VFX, text (if any) and audio cues.
Then add "metadata": { "title", "description" (2 lines), "hashtags" (6) }.
```

---

## C. Visual Prompt (สำหรับโมเดลสร้างภาพหรือวิดีโอ)

ใช้เมื่อจะสร้างฉากหลังหรือช็อตด้วย AI ให้ต่อ **STYLE** + **SHOT** และใส่ **NEGATIVE** ถ้าโมเดลรองรับ

```text
STYLE:
2D flat vector cartoon animation, minimalist faceless characters with round white heads,
simple capsule limbs and thick dark outlines, detailed but muted background, cinematic
low-key lighting with a single practical light source, heavy vignette, desaturated palette
with one accent color, clean shapes, soft glow, vertical 9:16 composition with empty dark
space at the top, subject in the middle band of the frame, motivational short film mood.

NEGATIVE:
photorealistic, 3D render, anime face, detailed facial features, mouths, text artifacts,
random letters, watermark, logo, extra limbs, cluttered composition, bright daylight,
oversaturated colors, gore.
```

SHOT ตัวอย่าง (แทนค่าใน `< >`):
- **ห้องอุ่น:** `Wide side view of a cozy living room at night, rain on a blue window, one warm table lamp, red rug, <ELDER> in an armchair facing <YOUTH> on a wooden chair, <YOUTH> crying with face in hands, static camera.`
- **แฟลชแบ็ก:** `Desaturated grey-blue flashback, <HARDSHIP SCENE>, crowded medium-wide shot, motion blur, flying papers, one red accent, handheld shake.`
- **เนินนรก:** `Dark crimson volcanic slope on a steep diagonal, faceless stick figure crawling uphill, ankle chained to a huge cracked boulder hanging over the cliff edge, drifting embers.`
- **ระเบิดพลัง:** `Same figure standing up wrapped in a red-orange fire aura with crackling white lightning, bloom glow, slow push-in, centered composition.`

---

## D. ตัวอย่าง 2 ตอน (เรื่องใหม่ ใช้สูตรเดียวกัน)

ทั้งสองตอนสร้างจริงแล้วใน [`parableforge/episodes/`](parableforge/episodes/) (`mom.episode.json`, `stronger.episode.json`) เรนเดอร์ด้วย `node bin/parable.mjs sample` ตอนที่ทำจริงต่างจากตารางเล็กน้อย เช่น ในช็อต 6 ของตอน A แม่ยกจานผลไม้มาให้ลูก

### ตอน A: "แม่ไม่เข้าใจหรอก ว่าหนูเหนื่อยแค่ไหน" (perspective_twist, 40 วินาที, ภาษาไทย)

| # | เวลา | จังหวะ | ภาพ | กล้อง | ตัวหนังสือ/เสียง |
|---|---|---|---|---|---|
| 1 | 0–3 | Hook | ห้องครัวตอนดึก ไฟหลอดเหลืองดวงเดียว ลูกสาวฟุบหน้ากับโต๊ะข้างโน้ตบุ๊ก แม่ยืนล้างจาน | กว้าง นิ่ง | เสียงตู้เย็น, เพียโนเบา ๆ |
| 2 | 3–8 | Complaint | ลูกเงยหน้า ยื่นมือ | กว้าง นิ่ง | บับเบิ้ล: "แม่ไม่เข้าใจหรอก ว่าหนูเหนื่อยแค่ไหน" |
| 3 | 8–14 | Flashback 1 | ภาพลดสี: แม่ตอนสาวนั่งเย็บผ้าในโรงงานแถวยาว ไฟนีออน | push-in ช้า | เสียงจักรเย็บผ้ารัว |
| 4 | 14–20 | Flashback 2 | แม่หลับบนรถเมล์เที่ยวสุดท้าย กอดถุงข้าว | ข้าง นิ่ง | เสียงเครื่องยนต์, ฝน |
| 5 | 20–26 | Flashback 3 | แม่ส่งเงินในซองให้บ้านนอก มือมีพลาสเตอร์ | ใกล้ | เงียบ เหลือเสียงหัวใจ |
| 6 | 26–35 | Return | กลับมาห้องครัว ช็อตใกล้ขึ้น ลูกมองมือแม่ที่หยาบกร้าน แล้วเอามือปิดหน้า | push-in | ตัดเงียบ แล้วคอร์ดเบา ๆ |
| 7 | 35–40 | Resolve | ลูกลุกไปรินชาให้แม่ แม่ยิ้ม (สื่อด้วยตาปิดโค้ง) ค้างภาพ | กว้าง | ไม่มีตัวหนังสือ |

ชื่อคลิป: **"แม่ไม่เข้าใจหรอก"** · แฮชแท็ก: #กำลังใจ #ครอบครัว #ข้อคิด #motivation #mindset #foryou

### ตอน B: "หนักแค่ไหน ก็ยกได้" / "STRONGER" (struggle_rise, 38 วินาที, ไม่มีบทพูด)

| # | เวลา | จังหวะ | ภาพ | กล้อง | เสียง |
|---|---|---|---|---|---|
| 1 | 0–3 | Hook | ภูเขาหินตอนกลางคืนใต้พายุ ชายแท่งไม้ดันก้อนหินกลมยักษ์ขึ้นทางลาดทแยง | ข้าง นิ่ง | drone ต่ำ, ลมแรง |
| 2 | 3–14 | Struggle | ดันทีละก้าว เท้าลื่น ก้อนหินมีรอยร้าว | push-in ช้า | หัวใจเต้น, หินครูด |
| 3 | 14–22 | Fall | ก้อนหินไหลย้อนกลับ ทับจนเขาถอยไปถึงขอบเหว | tilt ลงตาม | เสียงหินถล่ม, กล้องสั่น |
| 4 | 22–27 | Breaking point | เขาค้ำหินไว้ด้วยแขนที่สั่น ฝนหยุด ทุกอย่างเงียบ | ใกล้ นิ่ง | เงียบ เหลือเสียงหัวใจ |
| 5 | 27–34 | Transformation | มีแสงสีฟ้าทองแตกออกจากตัว ออร่า สายฟ้า เขาดันหินขึ้นถึงยอดเขา | กลางเฟรม มุมต่ำ | whoosh ไต่ขึ้นเรื่อย ๆ |
| 6 | 34–37 | Title slam | ฟ้าเริ่มสาง คำว่า **STRONGER** กระแทกกลางจอ | นิ่ง แล้วสั่น | บูม |
| 7 | 37–38 | Tail | ตัดกลับไปภาพเดียวกับช็อต 1 (วนคลิป) | – | ลมเบา ๆ |

สีตอนพีคใช้ฟ้าทอง (#9FD8FF / #FFD27A) แทนแดงส้ม เพื่อไม่ให้ซ้ำกับช่องต้นแบบ

---

## E. Development Prompt (พัฒนาระบบที่สร้างแล้วต่อ)

เปิด repo นี้ใน Claude Code หรือ Codex แล้ววางพรอมต์ด้านล่าง แก้บรรทัด TASK เป็นงานที่ต้องการ

```text
# CONTEXT
ParableForge is built and working: video-production/parableforge. Read these first, in order:
- parableforge/README.md: usage, code layout, how to add a scene, pose, sound or preset.
- parableforge/docs/DECISIONS.md: why it is built this way. Keep these decisions unless the
  task says otherwise; if you change one, update the file and say why.
- parableforge/docs/PLAN.md: status and suggested next steps.
- presets/simply-parable.yaml: every number the renderer, the director and the QA Gate use.

# RULES
- src/catalog.ts is the contract between stories and the renderer. Add an id there only
  together with its implementation; tests/catalog.test.ts fails otherwise.
- Every random choice uses the episode seed. Rendering the same episode twice gives the
  same frames.
- Audio stays self-generated, or licensed with the licence recorded in metadata.json.
- Never loosen a QA threshold to make an episode pass; fix the episode or the renderer.
- Before each commit run `npm test` and `npm run typecheck`. Check visual changes with
  `parable stills` and a `--draft` render before a full render.
- Bump ENGINE_VERSION in src/pipeline.ts when a change alters the output for the same input.
- Update README.md and docs/PLAN.md with the change.

# TASK
<one task, for example:
 - Add a scene "city_stairs" (a night stairwell climbing out of frame) as a second stage for
   struggle_rise, with spots, params and a palette group, and one sample episode that uses it.
 - Render frames in parallel with worker threads and report the speed-up on both samples.
 - Add an optional voice-over layer from a licensed TTS provider behind an interface, with
   captions.srt following the spoken lines.>

# DONE WHEN
- The task works end to end from `parable new` or `parable render`.
- Both sample episodes still render and pass the QA Gate.
- Tests cover the new behaviour.
```
