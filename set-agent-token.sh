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

AGENT="${1:-}"
if [ -z "$AGENT" ]; then
  echo "ใช้แบบนี้:  ./set-agent-token.sh doc-writer"
  echo "เอาออก:     ./set-agent-token.sh doc-writer --ลบ"
  exit 1
fi

# doc-writer -> DISCORD_TOKEN_DOC_WRITER (ต้องตรงกับ tokenEnvName ใน discord/voices.ts)
KEY="DISCORD_TOKEN_$(printf '%s' "$AGENT" | tr '[:lower:]-' '[:upper:]_')"

if [ "${2:-}" = "--ลบ" ] || [ "${2:-}" = "--remove" ]; then
  echo "==> เอา $KEY ออกจาก .env บน VPS"
  ssh "$HOST" "sed -i '/^${KEY}=/d' $REMOTE_DIR/.env && cd $REMOTE_DIR && $COMPOSE up -d app"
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
# ลบของเดิมก่อน แล้วค่อยต่อท้าย — ตั้งซ้ำจึงเป็นการเปลี่ยน ไม่ใช่การมีสองบรรทัด
ssh "$HOST" "sed -i '/^${KEY}=/d' $REMOTE_DIR/.env; tail -c1 $REMOTE_DIR/.env | read -r _ || printf '\n' >> $REMOTE_DIR/.env"
printf '%s=%s\n' "$KEY" "$TOKEN" | ssh "$HOST" "cat >> $REMOTE_DIR/.env"
unset TOKEN

echo "==> รีสตาร์ต app"
ssh "$HOST" "cd $REMOTE_DIR && $COMPOSE up -d app" >/dev/null

echo "==> รอระบบบูต แล้วดูว่าตั้งหน้าตาบอทสำเร็จไหม"
sleep 12
ssh "$HOST" "cd $REMOTE_DIR && $COMPOSE logs --tail 60 app" 2>/dev/null \
  | grep -E "ตั้งหน้าตาบอท|พร้อมใช้งาน" | tail -3 \
  || echo "⚠️  ยังไม่เห็นบรรทัดยืนยัน — ดูเพิ่มด้วย ./deploy.sh --logs"
