# คู่มือขึ้น VPS — DigitalOcean + ai.taungs.com

เขียนสำหรับระบบนี้โดยเฉพาะ ไล่ตามได้ตั้งแต่ยังไม่มีอะไรเลย

**สรุปค่าใช้จ่าย:** droplet $12/เดือน (~430 บาท) · DNS ฟรี · ใบรับรอง HTTPS ฟรี

---

## ขั้นที่ 0 — สร้าง SSH Key (บนเครื่อง Mac)

DigitalOcean จะถามหากุญแจนี้ตอนสร้าง droplet

```bash
ssh-keygen -t ed25519 -C "ai-office"
```

กด Enter รวด 3 ครั้ง — ใช้ที่อยู่ไฟล์เริ่มต้น และไม่ตั้ง passphrase
(ถ้าตั้ง passphrase จะต้องพิมพ์ทุกครั้งที่ rsync ขึ้นเครื่อง)

คัดลอกกุญแจสาธารณะเข้าคลิปบอร์ด:

```bash
cat ~/.ssh/id_ed25519.pub | pbcopy
```

> ⚠️ ไฟล์ `id_ed25519` (ไม่มี `.pub`) คือกุญแจส่วนตัว **ห้ามวางที่ไหนทั้งสิ้น**
> ที่ต้องวางใน DigitalOcean คือไฟล์ `.pub` เท่านั้น
> ถ้าเผลอวางผิด ให้สร้างคู่ใหม่ทันที เพราะถือว่ารั่วแล้ว

---

## ขั้นที่ 1 — สร้าง Project บน DigitalOcean

Project คือกล่องจัดกลุ่มทรัพยากร (droplet, โดเมน, ดิสก์) ไม่มีค่าใช้จ่าย
มีไว้ให้บิลและรายการของแยกกันชัดเจนเวลามีหลายงาน

1. เข้า <https://cloud.digitalocean.com>
2. แถบซ้ายล่าง → **New Project**
3. กรอก

   | ช่อง | ใส่ |
   |---|---|
   | **Project name** | `taungs ai` |
   | **Add environment type** | `Production` |
   | **Tell us what it's for** | `Service or API` |
   | **Add a description** | `ระบบผู้ช่วย AI โรงเรียนมัธยมพัชรกิติยาภา 3` |

   > ช่อง "Tell us what it's for" ไม่มีผลทางเทคนิค DigitalOcean ใช้ปรับคำแนะนำเท่านั้น
   > เลือกอะไรก็ได้ แก้ทีหลังได้

4. กด **Create Project**
   (ถ้ายังไม่ได้ผูกบัตร ปุ่มจะเขียนว่า **Add Payment Method and Create Project**
   ต้องผูกก่อน — แต่ยังไม่มีค่าใช้จ่ายจนกว่าจะสร้าง droplet)

5. ถ้าถามว่าจะย้ายทรัพยากรเดิมเข้ามาไหม → **Skip for now**

> 💳 บัตรไทยบางใบถูกปฏิเสธเพราะเป็นการตัดเงินสกุลต่างประเทศ
> ถ้าติด ลองเปิดวงเงินธุรกรรมต่างประเทศในแอปธนาคาร หรือใช้ PayPal แทน

---

## ขั้นที่ 2 — สร้าง Droplet

อยู่ใน Project `taungs ai` แล้วกด **Create → Droplets**

| หัวข้อ | เลือก | เหตุผล |
|---|---|---|
| Region | **Singapore** | ใกล้ไทยสุด latency ~30ms |
| Datacenter | SGP1 (ค่าเริ่มต้น) | |
| Image | **Ubuntu 24.04 (LTS) x64** | |
| Droplet Type | **Basic** | |
| CPU options | **Regular** · Disk type SSD | |
| ขนาด | **2 GB / 1 vCPU / 50 GB — $12/mo** | วัดจริงแล้วระบบใช้ ~700 MB |
| Authentication | **SSH Key** → New SSH Key → วางกุญแจ (⌘V) → ตั้งชื่อ `mac` | อย่าเลือก Password |
| Quantity | 1 | |
| Hostname | `ai-office` | |
| Project | `taungs ai` | ให้แน่ใจว่าอยู่ถูก project |

**ตัวเลือกเสริม**

- ☑️ **Monitoring** — ฟรี ได้กราฟ CPU/RAM ไว้ตรวจว่า 2 GB พอจริงไหม
- ☐ **Backups** — $2.40/เดือน ยังไม่ต้องเปิด รอระบบนิ่งก่อนค่อยเปิด
- ☐ IPv6 — เปิดหรือไม่ก็ได้ ไม่มีผลกับระบบนี้

กด **Create Droplet** รอ ~1 นาที แล้ว **จด IP address ไว้**

**ทดสอบว่าเข้าได้** (บน Mac):

```bash
ssh root@<IP ของ droplet>
```

ครั้งแรกถามว่าเชื่อถือเครื่องนี้ไหม พิมพ์ `yes`
เข้าได้แล้วพิมพ์ `exit` ออกมาก่อน

---

## ขั้นที่ 3 — ย้าย DNS มาที่ DigitalOcean

โดเมนจดที่ GoDaddy แต่ nameserver เดิมชี้ไป HostNeverDie ซึ่ง**เลิกใช้แล้วและตอบ SERVFAIL**
(ตรวจเมื่อ 27 ส.ค. 2569) ไม่มี A / MX / TXT เหลืออยู่เลย จึงย้ายได้โดยไม่มีอะไรพัง

**3.1 เพิ่มโดเมนใน DigitalOcean**

Networking → Domains → ใส่ `taungs.com` → เลือก Project `taungs ai` → **Add Domain**

**3.2 เปลี่ยน nameserver ที่ GoDaddy**

My Products → `taungs.com` → **Manage DNS** → เลื่อนหา **Nameservers** → **Change**
→ เลือก **"I'll use my own nameservers"** → ใส่ทั้ง 3 บรรทัด:

```
ns1.digitalocean.com
ns2.digitalocean.com
ns3.digitalocean.com
```

**3.3 เพิ่ม A record ใน DigitalOcean**

Networking → Domains → `taungs.com`

```
Type: A     Hostname: ai     Will Direct To: <เลือก droplet จากรายการ>     TTL: 3600
```

เลือก droplet จากรายการได้เลย ไม่ต้องพิมพ์ IP เอง

**3.4 รอ แล้วตรวจ** (บน Mac):

```bash
dig +short ai.taungs.com A
```

ต้องได้ IP ของ droplet ออกมา

> ⏳ การเปลี่ยน nameserver ช้ากว่าการเพิ่ม record ธรรมดา ปกติ 30 นาที – 2 ชั่วโมง
> บางครั้งถึง 24 ชั่วโมง **ห้ามข้ามไปขั้นที่ 7 ก่อนที่ dig จะได้ IP**
> เพราะ Caddy จะขอใบรับรองไม่ผ่าน แล้วติด rate limit ของ Let's Encrypt ต้องรอเป็นชั่วโมง

---

## ขั้นที่ 4 — เตรียมเครื่อง

```bash
ssh root@ai.taungs.com
```

ติดตั้ง Docker:

```bash
curl -fsSL https://get.docker.com | sh
```

ตั้งเขตเวลาไทย:

```bash
timedatectl set-timezone Asia/Bangkok
```

**เพิ่ม swap 2 GB** — จำเป็น เพราะตอน `docker build` แรมพุ่งถึง ~1.5 GB ชั่วครู่
ซึ่งเกินแรมจริงของเครื่อง:

```bash
fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile && echo '/swapfile none swap sw 0 0' >> /etc/fstab
```

ตรวจว่าติดแล้ว (ควรเห็นบรรทัด Swap มีค่า 2.0Gi):

```bash
free -h
```

เปิดไฟร์วอลล์เฉพาะที่จำเป็น:

```bash
ufw allow OpenSSH && ufw allow 80 && ufw allow 443 && ufw --force enable
```

---

## ขั้นที่ 5 — ส่งโค้ดขึ้นเครื่อง

รันบน **Mac** (ไม่ใช่บน VPS):

```bash
rsync -av --exclude node_modules --exclude .git --exclude data/storage --exclude tmp --exclude docs/samples ~/hrapp/ root@ai.taungs.com:/opt/aioffice/
```

ส่ง `data/roster/บุคลากร.csv` ไปด้วย (ใช้นำเข้าข้อมูลครู) แต่ไม่ส่งไฟล์แนบเก่ากับ
ตัวอย่างหน้าเว็บที่มีข้อมูลส่วนบุคคล

---

## ขั้นที่ 6 — ตั้งค่า .env บน VPS

```bash
ssh root@ai.taungs.com
cd /opt/aioffice
nano .env
```

**เพิ่ม 2 บรรทัด:**

```
DOMAIN=ai.taungs.com
POSTGRES_PASSWORD=<ตั้งรหัสยาว ๆ เอง อย่างน้อย 20 ตัวอักษร>
```

**ลบ 2 บรรทัดนี้ทิ้ง** เพราะค่าจากเครื่อง Mac ใช้บน VPS ไม่ได้:

```
DATABASE_URL=...    ← ลบ (compose ตั้งให้เอง ชี้ไป container postgres)
STORAGE_DIR=...     ← ลบ (ใช้ค่าเริ่มต้น)
```

เซฟด้วย `Ctrl+O` `Enter` แล้วออกด้วย `Ctrl+X`

ตรวจว่าค่าสำคัญครบ (ไม่แสดงค่าจริง):

```bash
awk -F= '/^(ANTHROPIC_API_KEY|DISCORD_BOT_TOKEN|DISCORD_OWNER_ID|MYOFFICE_USER|MYOFFICE_PASSWORD|DOMAIN|POSTGRES_PASSWORD)/ {print $1, (length($2)>0 ? "✅" : "❌")}' .env
```

ต้องขึ้น ✅ ครบทุกบรรทัด

---

## ขั้นที่ 7 — สตาร์ทระบบ

```bash
docker compose -f docker-compose.prod.yml up -d --build
```

ครั้งแรกใช้เวลา 3–5 นาที (ต้อง build image) ดู log:

```bash
docker compose -f docker-compose.prod.yml logs -f app
```

ควรเห็น:

```
[migrate] applied 0001_init.sql ... 0004_staff.sql
[worker] พร้อมรับงานจากคิว "run-task"
[scout] ตั้งตรวจ MyOffice ทุก 30 นาที
[api] ฟังอยู่ที่ http://0.0.0.0:3001
[discord] ล็อกอินเป็น agent-fodfod#8906
```

กด `Ctrl+C` ออกจากการดู log (ไม่ได้ปิดระบบ)

---

## ขั้นที่ 8 — นำเข้าข้อมูลบุคลากร

```bash
docker compose -f docker-compose.prod.yml exec app pnpm --filter @ai-office/server exec tsx src/dev/import-staff.ts
```

ต้องได้: `เพิ่มใหม่ 49 คน · อัปเดต 0 คน · ผูกหัวหน้า 14 ตำแหน่ง`

---

## ขั้นที่ 9 — ตรวจว่าใช้ได้จริง

**HTTPS ทำงานไหม** (บน Mac):

```bash
curl -I https://ai.taungs.com/webhook/line
```

ได้ 404 = ปกติ (ยังไม่มี endpoint นี้) สิ่งสำคัญคือ **ต้องไม่มี error เรื่องใบรับรอง**

**API ต้องปิดจากภายนอก:**

```bash
curl -s -o /dev/null -w "%{http_code}\n" https://ai.taungs.com/api/tasks
```

ต้องได้ **404** — ถ้าได้ 200 แปลว่า Caddyfile ผิด **ข้อมูลครู 49 คนกำลังเปิดให้คนทั้งโลกอ่าน** ต้องแก้ทันที

**Discord:** พิมพ์ใน `#fodfod` ต้องตอบได้เหมือนเดิม

**MyOffice:** รอรอบตรวจถัดไป หรือดู log ว่ามีบรรทัด `[scout]` ขึ้น

---

## ปิดเครื่อง Mac ได้แล้ว

ระบบตรวจ MyOffice ทุก 30 นาทีตลอด 24 ชั่วโมง และตอบ Discord ได้ตลอดเวลา

⚠️ **อย่ารัน `pnpm dev` บน Mac พร้อมกับที่ VPS ทำงานอยู่** — ทั้งสองจะแย่งกันตรวจ MyOffice
และแจ้งเตือนซ้ำสองครั้ง ถ้าจะพัฒนาต่อบน Mac ให้หยุดฝั่ง VPS ก่อน:

```bash
ssh root@ai.taungs.com "cd /opt/aioffice && docker compose -f docker-compose.prod.yml stop app"
```

เปิดกลับ:

```bash
ssh root@ai.taungs.com "cd /opt/aioffice && docker compose -f docker-compose.prod.yml start app"
```

---

## คำสั่งที่ใช้บ่อย

```bash
# ดู log สด
docker compose -f docker-compose.prod.yml logs -f app

# อัปเดตโค้ด (rsync จาก Mac ก่อน แล้วสั่งบน VPS)
docker compose -f docker-compose.prod.yml up -d --build app

# เข้า psql
docker compose -f docker-compose.prod.yml exec postgres psql -U aioffice -d aioffice

# สำรองฐานข้อมูล
docker compose -f docker-compose.prod.yml exec postgres pg_dump -U aioffice aioffice > backup-$(date +%F).sql

# ดูว่าแรมพอไหม
free -h && docker stats --no-stream
```

---

## ข้อควรระวัง

**`.env` มีรหัสผ่านทั้งหมด** — API key, Discord token, รหัส MyOffice
อย่า commit ขึ้น git และอย่าส่งไฟล์นี้ให้ใคร

**API ยังไม่มีระบบยืนยันตัวตน** จึงต้องปิดจากภายนอกตาม Caddyfile
ถ้าวันหนึ่งจะทำ Dashboard ให้เข้าจากข้างนอกได้ **ต้องเพิ่มการล็อกอินก่อน** ห้ามเปิดเฉย ๆ

**สำรองข้อมูลก่อนอัปเดตใหญ่ทุกครั้ง** — ยังไม่มีระบบสำรองอัตโนมัติ

**ถ้า build ไม่ผ่านเพราะแรมไม่พอ** — DigitalOcean ขยายขนาดได้ทันที และถ้าขยายเฉพาะ
CPU/RAM (ไม่แตะดิสก์) ย้อนกลับได้ ไม่ใช่ทางตัน
