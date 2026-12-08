import { DisconnectReason, fetchLatestBaileysVersion, generateWAMessageFromContent, initAuthCreds, makeWASocket, proto, type AuthenticationCreds, type AuthenticationState, type SignalDataSet, type SignalDataTypeMap, type WASocket } from "@whiskeysockets/baileys";
import pino from "pino";
import QRCode from "qrcode";
import { db } from "@/lib/db";
import { decryptWhatsAppSession, encryptWhatsAppSession } from "@/lib/whatsapp-session";
import { handleWhatsAppOrderingInbound } from "@/lib/whatsapp-ordering";
import { interactiveChoiceText } from "@/lib/whatsapp-ordering-helpers";

type Status = "DISCONNECTED" | "CONNECTING" | "QR" | "READY";
type Archive = { creds: AuthenticationCreds; keys: Record<string, unknown> };
type Connection = { socket: WASocket; status: Status; qr?: string; reconnect?: ReturnType<typeof setTimeout> };
type GlobalConnections = { clients: Map<string, Connection> };
type InteractiveChoice = { id: string; label: string };
const globalConnections = globalThis as unknown as { mordomeWhatsApp?: GlobalConnections };
const connections = globalConnections.mordomeWhatsApp ?? { clients: new Map<string, Connection>() };
if (process.env.NODE_ENV !== "production") globalConnections.mordomeWhatsApp = connections;
const logger = pino({ level: "silent" });

export const customerLoginConfigured = () => Boolean((process.env.CUSTOMER_AUTH_SECRET?.length ?? 0) >= 32);


async function authState(unit: string): Promise<{ state: AuthenticationState; save: () => Promise<void> }> {
  const row = await db.whatsAppConnection.findUnique({ where: { establishmentId: unit }, select: { credentialsCiphertext: true } });
  const archive: Archive = row?.credentialsCiphertext ? decryptWhatsAppSession<Archive>(unit, row.credentialsCiphertext) : { creds: initAuthCreds(), keys: {} };
  let writing = Promise.resolve();
  const save = () => {
    writing = writing.catch(() => {}).then(async () => {
      await db.whatsAppConnection.update({ where: { establishmentId: unit }, data: { credentialsCiphertext: encryptWhatsAppSession(unit, archive) } });
    });
    return writing;
  };
  return { state: {
    creds: archive.creds,
    keys: {
      get: async <T extends keyof SignalDataTypeMap>(type: T, ids: string[]) => {
        const result: { [id: string]: SignalDataTypeMap[T] } = {};
        for (const id of ids) {
          const value = archive.keys[`${type}:${id}`];
          if (value !== undefined) result[id] = value as SignalDataTypeMap[T];
        }
        return result;
      },
      set: async (data: SignalDataSet) => {
        for (const type of Object.keys(data) as (keyof SignalDataSet)[]) {
          const values = data[type]; if (!values) continue;
          for (const id of Object.keys(values)) {
            const value = values[id]; const key = `${type}:${id}`;
            if (value === undefined || value === null) delete archive.keys[key]; else archive.keys[key] = value;
          }
        }
        await save();
      },
    },
  }, save };
}

async function start(unit: string) {
  const existing = connections.clients.get(unit);
  if (existing) return existing;
  await db.whatsAppConnection.upsert({ where: { establishmentId: unit }, create: { establishmentId: unit, enabled: true }, update: { enabled: true } });
  const { state, save } = await authState(unit);
  const { version } = await fetchLatestBaileysVersion();
  const socket = makeWASocket({ auth: state, logger, printQRInTerminal: false, version, syncFullHistory: false, markOnlineOnConnect: false });
  const connection: Connection = { socket, status: "CONNECTING" };
  connections.clients.set(unit, connection);
  socket.ev.on("creds.update", () => { void save().catch(() => {}); });  socket.ev.on("messages.upsert", ({ type, messages }) => {
    if (type !== "notify") return;
    for (const message of messages) {
      const jid = message.key.remoteJidAlt ?? message.key.remoteJid;
      const messageId = message.key.id;
      if (message.key.fromMe || !jid || !messageId || !jid.endsWith("@s.whatsapp.net")) continue;
      const content = message.message;
      const nativeParams = content?.interactiveResponseMessage?.nativeFlowResponseMessage?.paramsJson;
      let nativeId: string | undefined;
      if (nativeParams) {
        try { const parsed = JSON.parse(nativeParams) as { id?: string; selected_row_id?: string }; nativeId = parsed.id ?? parsed.selected_row_id; }
        catch { /* Resposta não reconhecida: mantém o texto comum. */ }
      }
      const choice = interactiveChoiceText(nativeId ?? content?.buttonsResponseMessage?.selectedButtonId ?? content?.listResponseMessage?.singleSelectReply?.selectedRowId ?? undefined);
      const text = choice ?? content?.conversation ?? content?.extendedTextMessage?.text ?? content?.buttonsResponseMessage?.selectedDisplayText ?? content?.listResponseMessage?.title;
      const phone = jid.split("@")[0]?.replace(/\D/g, "");
      if (!text || !phone || !/^55[1-9]\d{10,11}$/.test(phone)) continue;
      void handleWhatsAppOrderingInbound({ establishmentId: unit, phone: phone.slice(2), messageId, text }, async (reply, choices) => {
        await sendWhatsAppMessage(unit, phone, reply);
        if (choices && process.env.WHATSAPP_INTERACTIVE_TEST_PHONE === phone.slice(2)) {
          await sendWhatsAppInteractive(unit, phone, choices).catch(error => {
            console.warn("WHATSAPP_INTERACTIVE_FAILED", error instanceof Error ? error.name : "unknown");
          });
        }
      }).catch(() => {});
    }
  });
  socket.ev.on("connection.update", update => { void (async () => {
    if (update.qr) { connection.status = "QR"; connection.qr = await QRCode.toDataURL(update.qr); }
    if (update.connection === "open") { connection.status = "READY"; connection.qr = undefined; }
    if (update.connection !== "close") return;
    connections.clients.delete(unit);
    const code = (update.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
    if (code === DisconnectReason.loggedOut) {
      await db.whatsAppConnection.update({ where: { establishmentId: unit }, data: { enabled: false, credentialsCiphertext: null } });
      return;
    }
    await db.whatsAppConnection.update({ where: { establishmentId: unit }, data: { updatedAt: new Date() } });
    connection.reconnect = setTimeout(() => { void resume(unit); }, 3000);
  })().catch(() => {}); });
  return connection;
}

export async function resumeEnabledWhatsAppConnections() {
  const rows = await db.whatsAppConnection.findMany({ where: { enabled: true }, select: { establishmentId: true } });
  await Promise.all(rows.map(row => resume(row.establishmentId).catch(() => {})));
}
async function resume(unit: string) {
  const row = await db.whatsAppConnection.findUnique({ where: { establishmentId: unit }, select: { enabled: true } });
  if (row?.enabled && !connections.clients.has(unit)) await start(unit);
}

function whatsappRecipient(value: string) {
  const digits = value.replace(/\D/g, "");
  const national = digits.startsWith("55") && digits.length > 11 ? digits.slice(2) : digits;
  return /^[1-9]{2}9?\d{8}$/.test(national) ? `55${national}` : null;
}

export async function sendWhatsAppMessage(unit: string, phone: string, text: string) {
  const connection = connections.clients.get(unit);
  const recipientPhone = whatsappRecipient(phone);
  if (connection?.status !== "READY" || !recipientPhone || !text.trim() || text.length > 600) throw Error("WHATSAPP_UNAVAILABLE");
  const registered = await connection.socket.onWhatsApp(recipientPhone);
  const recipient = registered?.find(entry => entry.exists)?.jid;
  if (!recipient) throw Error("WHATSAPP_RECIPIENT_UNAVAILABLE");
  await connection.socket.sendMessage(recipient, { text: text.trim() });
}

async function sendWhatsAppInteractive(unit: string, phone: string, choices: InteractiveChoice[]) {
  const connection = connections.clients.get(unit);
  const recipientPhone = whatsappRecipient(phone);
  if (connection?.status !== "READY" || !recipientPhone || !choices.length || choices.length > 10) {
    console.info("WHATSAPP_INTERACTIVE_SKIPPED", "connection_or_choices");
    return;
  }
  const registered = await connection.socket.onWhatsApp(recipientPhone);
  const recipient = registered?.find(entry => entry.exists)?.jid;
  const userJid = connection.socket.user?.id;
  if (!recipient || !userJid) {
    console.info("WHATSAPP_INTERACTIVE_SKIPPED", "recipient_or_sender");
    return;
  }
  const isButtons = choices.length <= 3;
  const content = isButtons
    ? proto.Message.create({ viewOnceMessage: { message: {
        messageContextInfo: { deviceListMetadataVersion: 2, deviceListMetadata: {} },
        interactiveMessage: {
          body: { text: "Toque numa opção para continuar." },
          nativeFlowMessage: { buttons: choices.map(choice => ({ name: "quick_reply", buttonParamsJson: JSON.stringify({ display_text: choice.label.slice(0, 25), id: choice.id }) })) },
        },
      } } })
    : proto.Message.create({ listMessage: {
        title: "Cardápio",
        description: "Toque para escolher uma categoria.",
        buttonText: "Escolher categoria",
        listType: proto.Message.ListMessage.ListType.SINGLE_SELECT,
        sections: [{ title: "Categorias", rows: choices.map(choice => ({ title: choice.label.slice(0, 24), rowId: choice.id })) }],
      } });
  const message = generateWAMessageFromContent(recipient, content, { userJid });
  await connection.socket.relayMessage(recipient, message.message!, {
    messageId: message.key.id!,
    additionalNodes: [
      isButtons
        ? { tag: "biz", attrs: {}, content: [{ tag: "interactive", attrs: { type: "native_flow", v: "1" }, content: [{ tag: "native_flow", attrs: { v: "9", name: "mixed" } }] }] }
        : { tag: "biz", attrs: {}, content: [{ tag: "list", attrs: { type: "product_list", v: "2" } }] },
      { tag: "bot", attrs: { biz_bot: "1" } },
    ],
  });
  console.info("WHATSAPP_INTERACTIVE_RELAYED", isButtons ? "buttons" : "list");
}

export async function whatsappGateway(unit: string, action: "status" | "resume" | "connect" | "disconnect" | "send-code", payload: Record<string, string> = {}) {
  if (!customerLoginConfigured()) throw Error("WHATSAPP_UNAVAILABLE");
  if (action === "disconnect") {
    const connection = connections.clients.get(unit);
    if (connection?.reconnect) clearTimeout(connection.reconnect);
    connections.clients.delete(unit);
    await db.whatsAppConnection.upsert({ where: { establishmentId: unit }, create: { establishmentId: unit, enabled: false }, update: { enabled: false, credentialsCiphertext: null } });
    if (connection) await connection.socket.logout().catch(() => connection.socket.end(undefined));
    return { status: "DISCONNECTED" as const };
  }
  if (action === "connect") await start(unit);
  if (action === "resume") await resume(unit);
  const connection = connections.clients.get(unit);
  if (action !== "send-code") return { status: connection?.status ?? "DISCONNECTED", qr: connection?.status === "QR" ? connection.qr : undefined };
  if (connection?.status !== "READY" || !/^55[1-9]{2}9\d{8}$/.test(payload.phone ?? "") || !/^\d{6}$/.test(payload.code ?? "")) throw Error("WHATSAPP_UNAVAILABLE");
  await sendWhatsAppMessage(unit, payload.phone, `Seu código de acesso ao Mordomê é ${payload.code}. Validade: 5 minutos. Não compartilhe. Se não solicitou, ignore.`);
  return { status: "READY" as const };
}
