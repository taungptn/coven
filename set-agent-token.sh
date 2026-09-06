#!/usr/bin/env bash
# ตั้งโทเคนบอทประจำตัวของเอเจ้นท์บน VPS
#
#   ./set-agent-token.sh doc-writer      ตั้ง/เปลี่ยนโทเคน
#   ./set-agent-token.sh doc-writer --ลบ  เอาออก กลับไปใช้บอทหลัก
#
# ทำไมต้องมีสคริปต์นี้: .env อยู่บน VPS เท่านั้น (deploy.sh ไม่ซิงก์ให้ เพราะค่าบน
# เครื่องกับบน VPS ต่างกัน) การแก้ด้วยมือต้อง ssh เข้าไปเปิด editor ซึ่งพลาดง่าย
# และโทเคนที่พิมพ์ติดคำสั่งจะค้างอยู่ในประวัติเชลล์ทั้งสองเครื่อง
#
# สคริปต์นี้รับโทเคนแบบไม่แสดงบนจอ แล้วส่งผ่าน stdin ของ ssh —
# ไม่ผ่าน argv จึงไม่โผล่ใน `ps` บนเครื่องปลายทาง และไม่ขึ้นประวัติคำสั่ง
set -euo pipefail

HOST="${AIOFFICE_HOST:-root@165.232.171.65}"
REMOTE_DIR=/opt/aioffice
COMPOSE="docker compose -f docker-compose.prod.yml"

#
# ต้อง --force-recreate ไม่ใช่แค่ up -d
#
# up -d เฉย ๆ จะไม่ทำอะไรเลยเมื่อ config ของ compose ไม่เปลี่ยน (ค่าใน .env ที่แอปอ่านเอง
# ไม่นับเป็นการเปลี่ยน) แอปจึงไม่ได้อ่านค่าใหม่ · force-recreate ยังผูก mount ใหม่ให้ด้วย
# เผื่อกรณีที่ inode เคยถูกเปลี่ยนไปแล้วจากการแก้ไฟล์ด้วยมือ
restart_app() {
  echo "==> รีสตาร์ต app"
  ssh "$HOST" "cd $REMOTE_DIR && $COMPOSE up -d --force-recreate app" >/dev/null 2>&1
}

AGENT="${1:-}"
if [ -z "$AGENT" ]; then
  echo "ใช้แบบนี้:  ./set-agent-token.sh doc-writer"
  echo "เอาออก:     ./set-agent-token.sh doc-writer --ลบ"
  exit 1
fi

# doc-writer -> DISCORD_TOKEN_DOC_WRITER (ต้องตรงกับ tokenEnvName ใน discord/voices.ts)
KEY="DISCORD_TOKEN_$(printf '%s' "$AGENT" | tr '[:lower:]-' '[:upper:]_')"

#
# ⚠ ห้ามใช้ `sed -i` กับไฟล์นี้
#
# .env ถูก bind mount เข้าคอนเทนเนอร์ (./.env:/app/.env) — sed -i เขียนไฟล์ใหม่แล้ว
# rename ทับ ซึ่งเปลี่ยน inode ทำให้ mount ในคอนเทนเนอร์ยังชี้ไฟล์เก่าที่ถูกลบไปแล้ว
# ผลคือแก้ค่าสำเร็จบนโฮสต์ แต่แอปไม่เห็นเลย และไม่มีอะไรฟ้อง (เจอมาแล้วจริง ๆ)
#
# จึงเขียนกลับด้วย `cat > ไฟล์` ซึ่ง truncate ที่ inode เดิม mount จึงยังใช้ได้
rewrite_env() {
  ssh "$HOST" "
    f=$REMOTE_DIR/.env
    t=\$(mktemp)
    grep -v '^${KEY}=' \"\$f\" > \"\$t\" || true
    cat \"\$t\" > \"\$f\"
    rm -f \"\$t\"
  "
}

if [ "${2:-}" = "--ลบ" ] || [ "${2:-}" = "--remove" ]; then
  echo "==> เอา $KEY ออกจาก .env บน VPS"
  rewrite_env
  restart_app
  echo "เอาออกแล้ว — $AGENT กลับไปพูดด้วยบอทหลักพร้อมป้ายชื่อ"
  exit 0
fi

printf 'วางโทเคนของ %s แล้วกด Enter (จะไม่แสดงบนจอ): ' "$AGENT"
read -rs TOKEN
echo

if [ -z "$TOKEN" ]; then
  echo "❌ ไม่ได้วางอะไรมา ยกเลิก"
  exit 1
fi

# โทเคนของ Discord เป็นสามท่อนคั่นด้วยจุด — กันการวางผิดช่อง (เช่นวาง client secret)
if ! printf '%s' "$TOKEN" | grep -Eq '^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'; then
  echo "⚠️  หน้าตาไม่เหมือนโทเคนบอทของ Discord (ต้องเป็นสามท่อนคั่นด้วยจุด)"
  printf 'จะใส่ต่อไหม? พิมพ์ ใช่ แล้วกด Enter: '
  read -r CONFIRM
  [ "$CONFIRM" = "ใช่" ] || { echo "ยกเลิก"; exit 1; }
fi

echo "==> ตั้ง $KEY บน $HOST"
# ลบบรรทัดเดิมแล้วต่อท้ายในไฟล์เดิม (ไม่เปลี่ยน inode — ดูหมายเหตุที่ rewrite_env)
# โทเคนเข้าไปทาง stdin ของ ssh ไม่ผ่าน argv จึงไม่โผล่ใน ps บนเครื่องปลายทาง
printf '%s=%s\n' "$KEY" "$TOKEN" | ssh "$HOST" "
  read -r line
  f=$REMOTE_DIR/.env
  t=\$(mktemp)
  grep -v '^${KEY}=' \"\$f\" > \"\$t\" || true
  printf '%s\n' \"\$line\" >> \"\$t\"
  cat \"\$t\" > \"\$f\"
  rm -f \"\$t\"
"
unset TOKEN

restart_app

echo "==> รอระบบบูต แล้วดูว่าตั้งหน้าตาบอทสำเร็จไหม"
sleep 12
ssh "$HOST" "cd $REMOTE_DIR && $COMPOSE logs --tail 60 app" 2>/dev/null \
  | grep -E "ตั้งหน้าตาบอท|พร้อมใช้งาน" | tail -3 \
  || echo "⚠️  ยังไม่เห็นบรรทัดยืนยัน — ดูเพิ่มด้วย ./deploy.sh --logs"
