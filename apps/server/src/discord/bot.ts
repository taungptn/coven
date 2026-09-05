import {
  Client,
  Events,
  GatewayIntentBits,
  Partials,
  type SendableChannels,
} from "discord.js";

import { config } from "../config.js";
import { handleDiscordMessage } from "./handlers.js";

let client: Client | undefined;

export function getDiscordClient(): Client | undefined {
  return client?.isReady() ? client : undefined;
}

export async function startDiscordBot(): Promise<void> {
  if (!config.discord.enabled || !config.discord.token) {
    console.log(
      "[discord] ข้ามการเริ่ม bot (ยังไม่ได้ตั้ง DISCORD_BOT_TOKEN / OWNER_ID / CHANNEL_FODFOD)",
    );
    return;
  }

  const instance = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
    partials: [Partials.Channel, Partials.Message],
  });

  instance.once(Events.ClientReady, (ready) => {
    console.log(`[discord] ล็อกอินเป็น ${ready.user.tag}`);
  });

  instance.on(Events.MessageCreate, (message) => {
    void handleDiscordMessage(message).catch((error: unknown) => {
      console.error("[discord] จัดการข้อความล้มเหลว:", error);
    });
  });

  instance.on(Events.Error, (error) => {
    console.error("[discord] client error:", error);
  });

  await instance.login(config.discord.token);
  client = instance;
}

export async function stopDiscordBot(): Promise<void> {
  if (!client) return;
  await client.destroy();
  client = undefined;
}

/** ดึงห้องที่ส่งข้อความได้ตาม id — คืน undefined ถ้าไม่มีหรือส่งไม่ได้ */
export async function fetchSendableChannel(
  channelId: string | undefined,
): Promise<SendableChannels | undefined> {
  if (!channelId) return undefined;

  const active = getDiscordClient();
  if (!active) return undefined;

  try {
    const channel = await active.channels.fetch(channelId);
    if (channel?.isSendable()) {
      return channel;
    }
  } catch (error) {
    console.error(`[discord] เปิดห้อง ${channelId} ไม่ได้:`, error);
  }
  return undefined;
}
