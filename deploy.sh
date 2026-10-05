#!/usr/bin/env bash
# ส่งโค้ดขึ้น VPS แล้ว rebuild — ใช้แทนการพิมพ์ rsync/ssh เองทุกครั้ง
#   ./deploy.sh          ส่งโค้ด + rebuild + ดู log
#   ./deploy.sh --logs   ดู log อย่างเดียว
#   ./deploy.sh --stop   หยุด app บน VPS (ก่อนพัฒนาบน Mac)
#   ./deploy.sh --start  เปิด app บน VPS กลับ
set -euo pipefail

HOST="${AIOFFICE_HOST:-root@165.232.171.65}"
REMOTE_DIR=/opt/aioffice
COMPOSE="docker compose -f docker-compose.prod.yml"

case "${1:-deploy}" in
  --logs)  exec ssh "$HOST" "cd $REMOTE_DIR && $COMPOSE logs -f --tail 50 app" ;;
  --stop)  ssh "$HOST" "cd $REMOTE_DIR && $COMPOSE stop app" && echo "หยุด app บน VPS แล้ว — พัฒนาบน Mac ได้"; exit 0 ;;
  --start) ssh "$HOST" "cd $REMOTE_DIR && $COMPOSE start app" && echo "เปิด app บน VPS กลับแล้ว"; exit 0 ;;
esac

# ── ของที่ขึ้น VPS ต้องเป็นของที่อยู่ใน git เสมอ ─────────────────────
#
# deploy.sh ส่งของจาก "โฟลเดอร์ทำงาน" ไม่ใช่จาก git — ถ้าไม่กันไว้ตรงนี้
# จะ deploy โค้ดที่ยังไม่ได้ commit ขึ้นไปได้ แล้ววันที่ต้องย้อนกลับจะพบว่า
# ของที่รันอยู่จริงไม่มีอยู่ใน git เลย ซึ่งทำให้การมี git ไม่มีความหมาย
#
# ข้ามได้ด้วย ALLOW_DIRTY=1 ./deploy.sh (ควรใช้เฉพาะตอนแก้ไฟไหม้จริง ๆ)
if [ "${ALLOW_DIRTY:-0}" = "1" ]; then
  echo "==> ⚠️  ข้ามการตรวจ git ตามที่สั่ง — ของบน VPS จะไม่ตรงกับ git"
  DEPLOY_SHA="dirty-$(date +%Y%m%d-%H%M%S)"
else
  if [ -n "$(git status --porcelain)" ]; then
    echo "❌ ยังมีไฟล์ที่แก้แล้วไม่ได้ commit — commit ก่อน deploy"
    git status --short | head -20
    exit 1
  fi
  if [ -n "$(git rev-list @{u}..HEAD 2>/dev/null)" ]; then
    echo "❌ มี commit ที่ยังไม่ได้ push — push ก่อน deploy"
    git log --oneline @{u}..HEAD
    exit 1
  fi
  DEPLOY_SHA="$(git rev-parse HEAD)"
  echo "==> จะ deploy commit ${DEPLOY_SHA:0:8} ($(git log -1 --format=%s))"
fi

# ทิ้งรอยไว้บน VPS ว่ารันเวอร์ชันไหน — ตอบคำถาม "ตอนนี้ของจริงคือ commit ไหน" ได้
# โดยไม่ต้องเดา (ดูด้วย: ssh <host> cat /opt/aioffice/.deploy-sha)
echo "$DEPLOY_SHA" > .deploy-sha

echo "==> ตรวจ type ก่อนส่ง"
pnpm -r typecheck

# เทสต์ทุกชุดไม่เรียกโมเดลเลย จึงรันก่อน deploy ได้ทุกครั้งโดยไม่เสียเงิน
# (typecheck จับได้แค่ชนิดข้อมูล ของที่พังจริงคือตรรกะ — สิทธิ์รั่ว เส้นทางเพี้ยน ความจำข้ามตัว)
#
# ต้องมีฐานข้อมูลบนเครื่องพร้อมใช้ ถ้าไม่มีจะล้มตรงนี้ ซึ่งถูกแล้ว —
# deploy ที่ไม่ได้ตรวจอะไรเลยอันตรายกว่า deploy ที่ทำไม่ได้
# ข้ามได้ด้วย SKIP_TESTS=1 ./deploy.sh เมื่อจำเป็นจริง ๆ เท่านั้น
if [ "${SKIP_TESTS:-0}" = "1" ]; then
  echo "==> ⚠️  ข้ามเทสต์ตามที่สั่ง (SKIP_TESTS=1)"
else
  echo "==> รันเทสต์ (ไม่เรียกโมเดล ไม่เสียเงิน)"
  for t in test-agent-system test-agent-admin test-discord-orchestra test-work-portfolio test-vault test-cert-agent-wiring test-line-journey test-admin test-date-check test-page-ids test-duplicate test-record-delete test-drive-folders test-thai-digits test-name-match test-docx test-report; do
    printf '    %-26s' "$t"
    if out=$(pnpm --filter @coven/server exec tsx "src/dev/$t.ts" 2>&1); then
      echo "ผ่าน"
    else
      echo "ไม่ผ่าน"
      echo "$out" | grep -E "^❌|ไม่ผ่าน|Error" | head -20
      echo "หยุด deploy — แก้ให้ผ่านก่อน หรือ SKIP_TESTS=1 ถ้าจำเป็นจริง ๆ"
      exit 1
    fi
  done
fi

# .env ถูกกันไว้ไม่ให้ซิงก์ เพราะค่าบน VPS ต่างจากบน Mac
# (DATABASE_URL ชี้คนละที่ · VPS มี DOMAIN/POSTGRES_PASSWORD ที่ Mac ไม่มี)
# ถ้าเผลอทับ ระบบจะสตาร์ทไม่ขึ้นและรหัส Postgres ที่ฐานข้อมูลใช้อยู่จะหาย
echo "==> ส่งโค้ดขึ้น $HOST (ไม่รวม .env)"
rsync -a --stats \
  --exclude node_modules --exclude .git --exclude data/storage \
  --exclude tmp --exclude docs/samples \
  --exclude '.env' --exclude '.env.backup-*' \
  ./ "$HOST:$REMOTE_DIR/"

echo "==> rebuild"
ssh "$HOST" "cd $REMOTE_DIR && $COMPOSE up -d --build app"

# Caddyfile ถูก bind mount เข้าคอนเทนเนอร์ **ด้วยเส้นทางของไฟล์ ไม่ใช่โฟลเดอร์**
#
# rsync เขียนไฟล์ใหม่แล้ว rename ทับ ซึ่งเปลี่ยน inode — คอนเทนเนอร์ที่ผูกไว้กับ
# inode เดิมจึงยังเห็นไฟล์เก่าตลอดไป และ `caddy reload` ก็อ่านไฟล์เก่านั้นซ้ำ
# แล้วรายงานว่าสำเร็จ ทั้งที่ไม่มีอะไรเปลี่ยน (เหตุผลเดียวกับกฎข้อ 0 เรื่อง .env)
#
# ทางเดียวที่ได้ผลคือสร้างคอนเทนเนอร์ใหม่ ทำเฉพาะตอนที่ไฟล์ต่างกันจริง
# เพราะการสร้างใหม่ทุกรอบ = เว็บล่มชั่วขณะทุกครั้งที่ deploy โดยไม่จำเป็น
LOCAL_CADDY=$(shasum Caddyfile | cut -d' ' -f1)
LIVE_CADDY=$(ssh "$HOST" "docker exec aioffice-caddy-1 sha1sum /etc/caddy/Caddyfile 2>/dev/null | cut -d' ' -f1" || true)
if [ "$LOCAL_CADDY" != "$LIVE_CADDY" ]; then
  echo "==> Caddyfile เปลี่ยน — สร้างคอนเทนเนอร์ Caddy ใหม่"
  ssh "$HOST" "cd $REMOTE_DIR && $COMPOSE up -d --force-recreate caddy"
else
  echo "==> Caddyfile ไม่เปลี่ยน ข้ามการสร้างใหม่"
fi

echo "==> log ล่าสุด"
ssh "$HOST" "cd $REMOTE_DIR && $COMPOSE logs --tail 20 app"
