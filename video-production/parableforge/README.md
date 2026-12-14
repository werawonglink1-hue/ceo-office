# ParableForge

ระบบสร้างคลิปแนว Motivational Animated Parable จากคำคมหนึ่งประโยคจนได้ไฟล์ MP4 แนวตั้ง 1080×1920
ทำตามสูตรใน [`../README.md`](../README.md) และค่ามาตรฐานใน [`../presets/simply-parable.yaml`](../presets/simply-parable.yaml)

ทุกอย่างในคลิปสร้างด้วยโค้ด ทั้งฉาก ตัวละคร กล้อง เอฟเฟกต์ ดนตรี และเสียงประกอบ
จึงไม่ต้องใช้ API ใด ๆ ในการเรนเดอร์ และไม่มีปัญหาลิขสิทธิ์เสียงหรือภาพ ส่วนเดียวที่เรียก API คือตัวเขียนเรื่องด้วย Claude ซึ่งเลือกใช้หรือไม่ก็ได้

```
คำคม → [story] episode.json → [render] เฟรม 30 fps + มิกซ์เสียง 48 kHz → [export] final.mp4 → [qa] qa_report.json
```

## ติดตั้ง

ต้องมี Node.js 20 ขึ้นไป และ `ffmpeg` กับ `ffprobe` ใน PATH (ใช้ libx264 กับ AAC)

```bash
cd video-production/parableforge
npm install
```

ฟอนต์ (Inter, Noto Sans Thai, JetBrains Mono) มากับแพ็กเกจ npm จึงไม่ต้องติดตั้งฟอนต์ในเครื่อง

## เริ่มใช้

เรนเดอร์ตัวอย่างทั้ง 2 ตอน

```bash
node bin/parable.mjs sample
```

ผลลัพธ์อยู่ที่ `out/<story id>/` ตอนละราว 2–4 นาทีบนเครื่อง 4 คอร์

| ไฟล์ | คืออะไร |
|---|---|
| `final.mp4` | H.264 High, yuv420p, BT.709, CRF 18, 30 fps + AAC 320 kbps 48 kHz stereo, −14 LUFS, true peak ≤ −1 dBTP, faststart |
| `preview.mp4` | 540×960 ไฟล์เล็กไว้ส่งดูก่อน |
| `thumb.jpg` | ภาพปก (เฟรมที่ title slam นิ่งแล้ว หรือเฟรมที่บับเบิ้ลแรกขึ้น) |
| `captions.srt` | ตัวหนังสือบนจอพร้อมเวลา |
| `metadata.json` | ชื่อ คำอธิบาย แฮชแท็ก ค่าความดัง รายการเสียงที่ใช้ และ seed |
| `audio.wav` | มิกซ์เสียง 32-bit float ก่อนเข้ารหัส |
| `qa_report.json` | ผลตรวจอัตโนมัติทุกข้อ วัดจากไฟล์ MP4 ที่ได้จริง |

## สร้างตอนใหม่

```bash
# 1. เขียนเรื่องจากคำคม ได้ไฟล์ episodes/<story id>.episode.json
node bin/parable.mjs new "แม่ไม่เคยบ่นสักคำ" --type perspective_twist --provider claude

# 2. (ถ้าต้องการ) แก้ไฟล์ JSON เอง แล้วตรวจ
node bin/parable.mjs validate episodes/<story id>.episode.json

# 3. ดูภาพนิ่งก่อนเรนเดอร์จริง หรือเรนเดอร์แบบร่าง (ครึ่งขนาด เร็วกว่าราว 5 เท่า)
node bin/parable.mjs stills episodes/<story id>.episode.json
node bin/parable.mjs render episodes/<story id>.episode.json --draft

# 4. เรนเดอร์จริง
node bin/parable.mjs render episodes/<story id>.episode.json
```

แก้ JSON แล้วสั่ง `render` ใหม่ได้เลยโดยไม่เรียก API ซ้ำ ถ้าไฟล์ episode และ preset ไม่เปลี่ยน ระบบจะข้ามการเรนเดอร์ (ใช้ `--force` เพื่อบังคับ)

### ตัวเขียนเรื่อง 2 แบบ

| `--provider` | ทำอะไร | ใช้เมื่อ |
|---|---|---|
| `template` | เอาเรื่องตัวอย่างของประเภทนั้นมาใส่คำคมใหม่ (บับเบิ้ลหรือ title slam) ปรับเวลาให้ได้ความยาวที่ขอ และเขียน metadata ใหม่ เนื้อเรื่องยังเป็นเรื่องตัวอย่าง | ไม่มี API key, อยากได้ผลเร็ว, ทดสอบระบบ |
| `claude` | ให้ Claude เขียนเรื่องใหม่ทั้งเรื่องตามกฎของ preset ตรวจด้วย schema และ lint แล้วส่งปัญหากลับไปให้แก้ (สูงสุด 3 รอบ) | อยากได้เรื่องใหม่จริง ๆ |

ตัวเลือกอื่นของ `new`: `--lang th|en` (ค่าเริ่มต้นดูจากตัวอักษรของคำคม), `--duration` (30–45 วินาที), `--seed`, `--slam <คำ>` (คำเดียวสำหรับ title slam ของ struggle_rise), `--out <ไฟล์>`, `--force` (เขียนทับไฟล์เดิม), `--model`, `--attempts`

### ตั้งค่า Claude

ล็อกอินด้วย `ant auth login` (บัญชี Claude Console) หรือตั้ง `ANTHROPIC_API_KEY` ตัว SDK จะหา credential เอง

| ตัวแปร | ความหมาย |
|---|---|
| `ANTHROPIC_API_KEY` | API key (หรือใช้ `ant auth login` แทน) ถ้าตั้งไว้ `new` จะใช้ `claude` เป็นค่าเริ่มต้น |
| `PARABLE_CLAUDE_MODEL` | บังคับใช้โมเดลที่ระบุ ถ้าไม่ตั้ง ระบบถาม Models API แล้วเลือก Opus รุ่นใหม่ล่าสุดที่บัญชีใช้ได้ |
| `PARABLE_CLAUDE_FALLBACKS` | ตั้งเป็น `off` เพื่อปิด server-side fallback (ค่าเริ่มต้นเปิด: ถ้าโมเดลหลักปฏิเสธคำขอ API จะส่งต่อให้โมเดลสำรองในคำขอเดียวกัน) |

คำขอแต่ละรอบใช้ adaptive thinking, effort `high` และ streaming ส่ง system prompt ราว 29,000 ตัวอักษร (กฎ, catalog, ตอนตัวอย่าง 2 ตอน) ซึ่งถูก cache ไว้ใช้ซ้ำ ผลตอบกลับเป็น JSON ราว 10,000–20,000 token ต่อรอบ

## คำสั่งทั้งหมด

| คำสั่ง | ทำอะไร |
|---|---|
| `new <คำคม>` | เขียนไฟล์ episode ใหม่ |
| `validate <episode>` | ตรวจ episode กับ schema และ catalog |
| `render <episode>` | เรนเดอร์ไปที่ `out/<story id>/` ตัวเลือก: `--out`, `--scale 0.25..1`, `--from`/`--to` (วินาที), `--draft`, `--force`, `--no-qa` |
| `qa <episode>` | ตรวจไฟล์ที่เรนเดอร์ไว้แล้วอีกรอบ |
| `stills <episode>` | ภาพนิ่งกลางทุกช็อตรวมเป็นแผ่นเดียว หรือเลือกเวลาเองด้วย `--at 1,5.5,12` |
| `sample` | เรนเดอร์ตอนตัวอย่างทั้ง 2 ตอน |
| `catalog` | รายการฉาก ท่า เอฟเฟกต์ และเสียงทั้งหมดที่เรื่องใช้ได้ |

ทุกคำสั่งรับ `--preset <ไฟล์.yaml>` ได้ ถ้า QA ไม่ผ่าน คำสั่ง `render` และ `qa` จบด้วย exit code 2

## QA Gate

ตรวจจากไฟล์ที่ได้จริง (ffprobe, ถอดรหัส AAC, ภาพย่อ 10 เฟรมต่อวินาที) ไม่ได้ตรวจจากค่าในหน่วยความจำ

| กลุ่ม | ข้อที่ตรวจ |
|---|---|
| ไฟล์ | codec, ความละเอียด, fps, color tags, ความยาวภาพและเสียงตรงกัน |
| เสียง | ความดัง −14 ± 1 LUFS, true peak ≤ −1 dBTP, ความเงียบก่อนจุดพีค (ต่ำกว่าค่าเฉลี่ยอย่างน้อย 10 LU) |
| ภาพ | มีการเคลื่อนไหวภายใน 3 วินาทีแรก, ไม่มีเฟรมดำ, เฟรมสุดท้ายต่อกับเฟรมแรกได้ (struggle_rise) |
| ตัวหนังสือ | เวลาอ่านพอ (1.0 วินาที + 0.3 วินาทีต่อคำ), จำนวนบับเบิ้ล, title slam คำเดียว, อยู่ใน safe zone (ใช้กรอบจาก layout ของ renderer เอง) |
| ตัวละคร | หัวและสะโพกอยู่ใน safe zone ตอนกลางช็อต (เตือน) |
| อื่น ๆ | ไฟล์ประกอบครบ, ชื่อไม่เกิน 6 คำ, แฮชแท็ก, ไม่ใช้ชื่อหรือแฮนเดิลของช่องต้นแบบ |

## โครงสร้างโค้ด

```
bin/parable.mjs          ตัวเรียก CLI (ใช้ tsx รัน TypeScript ตรง ๆ ไม่ต้อง build)
src/cli.ts               คำสั่งทั้งหมด
src/schema.ts            zod schema ของ episode + กฎข้ามฟิลด์ (ช็อตต่อกัน, อ้างอิงตัวละคร)
src/catalog.ts           ฉาก ท่า เอฟเฟกต์ เสียง ที่เรื่องใช้ได้ (schema, prompt และ test อ่านจากที่นี่)
src/preset.ts            โหลดและตรวจ YAML preset
src/story/               director (beat grid, emotion map, lint), template, claude
src/render/              rig ตัวละคร, ท่า, timeline, กล้อง, ฉาก, VFX, grade, ตัวหนังสือ
src/audio/               DSP, เครื่องดนตรี, SFX, ambience, ดนตรี, มิกซ์, BS.1770 + limiter, WAV
src/export.ts            ส่งเฟรม RGBA เข้า ffmpeg ทาง pipe, ทำ preview, thumb, srt, metadata
src/qa.ts                QA Gate
src/pipeline.ts          โหลด → export → QA พร้อม cache ด้วย content hash
episodes/                ตอนตัวอย่าง (เป็นแม่แบบของ template provider ด้วย)
tests/                   vitest
docs/                    PLAN.md (สถานะงาน), DECISIONS.md (เหตุผลของการตัดสินใจหลัก)
```

## ต่อยอด

- **เพิ่มฉาก:** เขียนโมดูลใน `src/render/scenes/` (ดู `kitchen_night.ts`), ลงทะเบียนใน `scenes/index.ts`, เพิ่มรายการใน `SCENES` ของ `src/catalog.ts` พร้อม spots และ params ทุกตัวที่ฉากอ่าน, ใส่สีใน `palette` ของ YAML เทสต์จะฟ้องถ้าฉากอ่าน param ที่ไม่ได้บันทึกไว้
- **เพิ่มท่า:** เพิ่มชื่อใน `POSES` แล้วใส่มุมข้อต่อใน `POSE_LIBRARY` (`src/render/poses.ts`) ใช้ `npx tsx scripts/pose-sheet.ts out/pose-sheet.png` ดูทุกท่าในภาพเดียว
- **เพิ่มเสียง:** เพิ่ม id ใน `SFX`, `AMBIENCE` หรือ `MUSIC` แล้วเขียนตัวสร้างเสียงใน `src/audio/`
- **เปลี่ยนสไตล์:** สร้าง preset YAML ใหม่แล้วส่ง `--preset` สี จังหวะ ตัวหนังสือ เกณฑ์ QA และ emotion map อยู่ในไฟล์เดียว

## Remaster ตอน "stronger"

ทำตอน B ใหม่ทั้งตอน โดยเก็บฉาก ตัวละคร โทนสี และเนื้อเรื่องเดิมไว้ ส่วนที่เขียนใหม่คือ:

- การเคลื่อนไหว: ก้อนหินขยับด้วยการจำลองแรง (แรงผลัก แรงโน้มถ่วงตามความชัน แรงเสียดทานสถิตและแรงต้านการกลิ้ง ความเฉื่อย) มือวางบนขอบหินที่วาดจริง เท้าล็อกกับพื้นตอนรับน้ำหนัก ขาและแขนแก้ด้วย two-bone IK ความยาวกระดูกจึงคงที่ วงจรก้าวขึ้นเนินมี 7 ช่วง และมีการหายใจ การสั่น การหยุดพัก และการย่อตัวก่อนดัน
- เพลง: วิเคราะห์เพลงที่ผู้ใช้ให้มาทั้งเพลง (BPM, beat, downbeat, ท่อน, phrase, ความดัง, crescendo, peak) เทียบหลายช่วง แล้วตัดสองท่อนต่อกันตรง downbeat ด้วย crossfade 0.25 วินาที ไม่ยืดหรือเร่งเพลง
- เสียง: ฝน ลม ฝีเท้า หินครูดพื้น หายใจ ฟ้าร้อง เสียงชนขอบเหว เสียงหัวใจ ผูกกับเหตุการณ์ในภาพทุกเฟรม แล้วมิกซ์ให้ดนตรีนำที่ −14 LUFS, true peak ≤ −1 dBTP
- ตัวหนังสือไทย: LINE Seed Sans TH Bold 7 ข้อความ (Hook → Build Up → Turning Point → Final) ขาวอุ่นกับคำเน้นสีทอง เข้าและเน้นคำตรงจังหวะเพลง วางในพื้นที่ปลอดภัยของ TikTok/Reels/Shorts และไม่ทับตัวละครหรือหิน
- ภาพ: ฝนหลายชั้น หมอก เงาสัมผัสใต้เท้าและหิน ละอองเมื่อเท้ากระทบพื้น กล้อง push-in ช้า ๆ ในจังหวะสำคัญ

```bash
# เรนเดอร์ 01_Final_Cinematic.mp4, 02_Clean_NoText.mp4, 03_Thai_Subtitles.srt, 04_Music_Cue_Sheet.json และข้อมูล QC
npx tsx scripts/remaster.ts --music <ไฟล์เพลง.mp3> --out out/remaster
# (ตัวเลือก) --scale 0.5 เรนเดอร์ครึ่งขนาด, --start/--end เฉพาะช่วง, --data-only สร้างเฉพาะไฟล์ข้อมูลโดยไม่เข้ารหัสวิดีโอ

# วัดต้นฉบับด้วยตัววัดเดียวกัน แล้วตรวจไฟล์ที่เรนเดอร์ทีละเฟรมและเขียน 05_Animation_QC_Report.md
npx tsx scripts/measure-original.ts episodes/stronger.episode.json out/remaster/qc/before.json
python tools/remaster_qc.py out/remaster

# ภาพนิ่งหลายเวลาในแผ่นเดียว ไว้ดูก่อนเรนเดอร์จริง
npx tsx scripts/remaster-preview.ts out/remaster-preview.png 0.3 1,8,16,24,31,36 6
```

เครื่องมือ Python ใช้แพ็กเกจใน `tools/requirements.txt` (`pip install -r tools/requirements.txt`)

ถ้าจะเลือกช่วงเพลงใหม่ หรือใช้เพลงอื่น:

```bash
ffmpeg -i track.mp3 -ar 48000 -c:a pcm_f32le track.wav
python tools/analyze_music.py track.wav analysis.json                       # beat, downbeat, ท่อน, phrase, ความดัง, peak
python tools/plan_music.py analysis.json episodes/stronger.story-curve.json plan.json   # เทียบช่วงเพลงกับกราฟอารมณ์ของเรื่อง
python tools/music_summary.py analysis.json plan.json episodes/stronger.music.json "<ชื่อเพลง>"
# คัดลอก segments และ crossfadeSec ของตัวเลือกที่เลือก (plan.json: candidates[chosenIndex]) ไปที่ music ใน episodes/stronger.remaster.json
python tools/map_beats.py analysis.json episodes/stronger.remaster.json   # เขียน beats/downbeats ในเวลาของวิดีโอ
```

ไฟล์เพลงไม่ได้อยู่ใน repository (เป็นไฟล์ของผู้ใช้) repository เก็บเฉพาะข้อมูลเวลาและความดังที่วิเคราะห์ได้

| ต้องการแก้ | ไฟล์ |
|---|---|
| เวลาของเหตุการณ์ในเรื่อง ช่วงเพลง และ beat grid | `episodes/stronger.remaster.json` |
| ท่าทาง ความเหนื่อย การหายใจ การสั่น จังหวะการดัน | `src/remaster/perform.ts` (เส้นโค้ง `lean`, `head`, `fatigue`, `tremble`, `breathRate`, `breathAmp` และ `pulses`) |
| ค่าฟิสิกส์ของหิน | `src/remaster/boulder.ts` (`PHYS`) |
| IK พื้นลาด และการกลิ้งของฝ่าเท้า | `src/remaster/kin.ts` |
| ข้อความ เวลา คำเน้น และการจัดวาง | `src/remaster/typography.ts` (`planTitles`, `ThaiTitles`) |
| เสียงประกอบและการมิกซ์ | `src/remaster/sound.ts` |
| ฝน หมอก เงา และละออง | `src/remaster/look.ts` |
| กล้องและ push-in | `src/remaster/camera.ts` |
| เกณฑ์ตรวจการเคลื่อนไหว | `src/remaster/metrics.ts`, `src/remaster/qc.ts`, `tests/remaster-qc.test.ts` |

## ทดสอบ

```bash
npm test            # vitest: schema, catalog, การตัดคำไทย, loudness, limiter, story providers, เรนเดอร์ + QA, การเคลื่อนไหวของ remaster
npm run typecheck
```

## ข้อจำกัดตอนนี้

- มี 6 ฉากและ 2 ประเภทเรื่อง struggle_rise ทุกเรื่องจึงเกิดบนภูเขากับก้อนหิน
- ยังไม่มีเสียงพากย์
- template provider เปลี่ยนแค่คำ ไม่เปลี่ยนเนื้อเรื่อง
- ตัวเขียนเรื่องด้วย Claude ทดสอบด้วย client จำลองเท่านั้น ยังไม่ได้ลองกับ API จริงในเครื่องที่สร้างระบบนี้ (ไม่มี API key) รอบแรกที่ใช้จริงควรดูผล lint และ QA ให้ละเอียด
