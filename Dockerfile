FROM node:22-alpine

WORKDIR /app

# ตั้งเขตเวลาไทย เพื่อให้ cron และ log ตรงกับเวลาที่ผู้ใช้เห็น
RUN apk add --no-cache tzdata && \
    cp /usr/share/zoneinfo/Asia/Bangkok /etc/localtime && \
    echo "Asia/Bangkok" > /etc/timezone
ENV TZ=Asia/Bangkok
ENV NODE_ENV=production

RUN corepack enable pnpm

# ติดตั้ง dependencies ก่อน คัดลอกเฉพาะไฟล์ที่กำหนด dependency
# เพื่อให้ docker cache ชั้นนี้ไว้ ไม่ต้องติดตั้งใหม่ทุกครั้งที่แก้โค้ด
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/server/package.json apps/server/
COPY packages/shared/package.json packages/shared/

# ติดตั้งในชั้นเดียวกับที่รันจริง — ไม่คัดลอก node_modules ข้าม stage
# เพราะ pnpm ใช้ symlink ชี้เข้า .pnpm store ซึ่งพังง่ายเวลาคัดลอกข้ามชั้น
RUN pnpm install --frozen-lockfile

COPY . .

# ไฟล์ต้นฉบับที่ผู้ใช้แนบ เก็บบน volume ไม่ให้หายตอน deploy ใหม่
VOLUME ["/app/data"]

EXPOSE 3001
CMD ["pnpm", "--filter", "@ai-office/server", "start"]
