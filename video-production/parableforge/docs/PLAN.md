# แผนและสถานะ

อ้างอิง milestone จาก `../../MASTER_PROMPT.md` ส่วน A

| Milestone | สถานะ | สิ่งที่มี |
|---|---|---|
| M1 Skeleton | เสร็จ | zod schema ของ episode, catalog, ตัวโหลด YAML preset, CLI, vitest |
| M2 Rig | เสร็จ | หุ่น 2D แขนขาแท่งมน หัวราว 1/6 ของความสูง, 24 ท่า, เท้าแนบพื้นอัตโนมัติ, ของในมือ 7 แบบ, ใบหน้า 3 แบบ |
| M3 Motion | เสร็จ (ยกเว้น rope chain) | timeline ของท่าและ keyframe, การสั่นของข้อต่อ, กล้อง 6 แบบ, ฉาก 6 ฉาก, ตัวแก้ตำแหน่งให้มือแตะพร็อพ, อนุภาค |
| M4 Story | เสร็จ | director (beat grid, emotion map, lint), template provider, Claude provider พร้อมลูปตรวจและแก้ |
| M5 VFX และตัวหนังสือ | เสร็จ | 9 grade, ฝน ฟ้าแลบ ออร่า รอยร้าวเรืองแสง สายฟ้า แสงลอด แฟลช ชีพจร, บับเบิ้ล, title slam, caption, watermark |
| M6 Audio และ Export | เสร็จ | cue sheet, มิกซ์ 48 kHz, BS.1770 + limiter, H.264/AAC, preview, thumb, SRT, metadata |
| M7 QA และตัวอย่าง | เสร็จ | QA Gate 30 กว่าข้อ, ตอน A (perspective_twist ภาษาไทย 40 วินาที) และตอน B (struggle_rise 38 วินาที) ผ่าน QA |

## งานถัดไปที่แนะนำ

1. ลองตัวเขียนเรื่อง Claude กับ API จริงหลาย ๆ คำคม แล้วปรับกฎใน `systemPrompt()` ตามปัญหาที่เจอบ่อยใน lint และ QA
2. เพิ่มฉากและเวทีของ struggle_rise นอกจากภูเขากับก้อนหิน เช่น บันไดตึก ลู่วิ่งกลางฝน ทะเลคลื่นใหญ่ เพื่อให้เรื่องแนวนี้หลากหลายขึ้น
3. เพิ่มชั้นเสียงพากย์แบบไม่บังคับ (TTS ที่มีไลเซนส์) และให้ captions.srt ตรงกับเสียงพูด
4. เรนเดอร์หลายเฟรมพร้อมกันด้วย worker threads (ตอนนี้ใช้คอร์เดียวต่อหนึ่งตอน)
5. ตั้ง CI ให้รัน `npm test` ทุก commit
