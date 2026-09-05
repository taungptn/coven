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
  for t in test-agent-system test-agent-admin test-cert-agent-wiring test-line-journey test-admin; do
    printf '    %-26s' "$t"
    if out=$(pnpm --filter @ai-office/server exec tsx "src/dev/$t.ts" 2>&1); then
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

echo "==> log ล่าสุด"
ssh "$HOST" "cd $REMOTE_DIR && $COMPOSE logs --tail 20 app"
