import { DisconnectReason, fetchLatestBaileysVersion, initAuthCreds, makeWASocket, type AuthenticationCreds, type AuthenticationState, type SignalDataSet, type SignalDataTypeMap, type WASocket } from "@whiskeysockets/baileys";
import pino from "pino";
import QRCode from "qrcode";
import { db } from "@/lib/db";
import { decryptWhatsAppSession, encryptWhatsAppSession } from "@/lib/whatsapp-session";
import { handleWhatsAppKnowledgeInbound } from "@/lib/whatsapp-knowledge";
import { interactiveChoiceText } from "@/lib/whatsapp-ordering-helpers";

type Status = "DISCONNECTED" | "CONNECTING" | "QR" | "READY";
type Archive = { creds: AuthenticationCreds; keys: Record<string, unknown> };
type Connection = { socket: WASocket; status: Status; qr?: string; reconnect?: ReturnType<typeof setTimeout> };
type GlobalConnections = { clients: Map<string, Connection>; starting: Map<string, Promise<Connection>> };
const globalConnections = globalThis as unknown as { mordomeWhatsApp?: GlobalConnections };
// Next bundles instrumentation and route handlers separately in production. They must
// share the same sockets, or each bundle starts a competing WhatsApp session.
const connections = globalConnections.mordomeWhatsApp ??= { clients: new Map<string, Connection>(), starting: new Map<string, Promise<Connection>>() };
connections.starting ??= new Map<string, Promise<Connection>>();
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

async function createConnection(unit: string) {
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
      const jid = [message.key.remoteJidAlt, message.key.remoteJid].find(value => value?.endsWith("@s.whatsapp.net"));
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
      void handleWhatsAppKnowledgeInbound({ establishmentId: unit, phone: phone.slice(2), messageId, text }, reply => sendWhatsAppMessageWhenReady(unit, phone, reply)).catch(error => {
        console.warn("WHATSAPP_INBOUND_FAILED", error instanceof Error && (error.message === "WHATSAPP_UNAVAILABLE" || error.message === "WHATSAPP_RECIPIENT_UNAVAILABLE") ? error.message : error instanceof Error ? error.name : "unknown");
      });
    }
  });
  socket.ev.on("connection.update", update => { void (async () => {
    if (update.qr && connections.clients.get(unit) === connection) { const qr = await QRCode.toDataURL(update.qr); if (connections.clients.get(unit) === connection) { connection.status = "QR"; connection.qr = qr; } }
    if (update.connection === "open" && connections.clients.get(unit) === connection) { connection.status = "READY"; connection.qr = undefined; }
    if (update.connection !== "close" || connections.clients.get(unit) !== connection) return;
    connection.status = "CONNECTING";
    connection.qr = undefined;
    const code = (update.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
    if (code === DisconnectReason.loggedOut) {
      connection.status = "DISCONNECTED";
      await db.whatsAppConnection.update({ where: { establishmentId: unit }, data: { enabled: false, credentialsCiphertext: null } });
      if (connections.clients.get(unit) === connection) connections.clients.delete(unit);
      return;
    }
    await db.whatsAppConnection.update({ where: { establishmentId: unit }, data: { updatedAt: new Date() } });
    if (connections.clients.get(unit) === connection) connections.clients.delete(unit);
    connection.reconnect = setTimeout(() => { void resume(unit).catch(() => {}); }, 3000);
  })().catch(error => { console.warn("WHATSAPP_CONNECTION_UPDATE_FAILED", unit, error instanceof Error ? error.name : "unknown"); }); });
  return connection;
}
function start(unit: string): Promise<Connection> {
  const existing = connections.clients.get(unit);
  if (existing) return Promise.resolve(existing);
  const pending = connections.starting.get(unit);
  if (pending) return pending;
  const task = createConnection(unit).finally(() => connections.starting.delete(unit));
  connections.starting.set(unit, task);
  return task;
}

export async function resumeEnabledWhatsAppConnections() {
  const rows = await db.whatsAppConnection.findMany({ where: { enabled: true }, select: { establishmentId: true } });
  await Promise.all(rows.map(row => resume(row.establishmentId).catch(() => {})));
}
async function resume(unit: string) {
  const row = await db.whatsAppConnection.findUnique({ where: { establishmentId: unit }, select: { enabled: true } });
  if (row?.enabled) await start(unit);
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

export async function sendWhatsAppMessageWhenReady(unit: string, phone: string, text: string) {
  for (let attempt = 0; attempt < 12; attempt++) {
    try { await sendWhatsAppMessage(unit, phone, text); return; }
    catch (error) {
      if (!(error instanceof Error) || error.message !== "WHATSAPP_UNAVAILABLE" || attempt === 11) throw error;
      await resume(unit);
      await new Promise(resolve => setTimeout(resolve, 2500));
    }
  }
}

export async function whatsappGateway(unit: string, action: "status" | "resume" | "connect" | "disconnect" | "send-code", payload: Record<string, string> = {}) {
  if (!customerLoginConfigured()) throw Error("WHATSAPP_UNAVAILABLE");
  if (action === "disconnect") {
    await connections.starting.get(unit)?.catch(() => {});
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
  if (action !== "send-code") {
    const enabled = connection ? true : (await db.whatsAppConnection.findUnique({ where: { establishmentId: unit }, select: { enabled: true } }))?.enabled ?? false;
    return { status: connection?.status ?? (enabled ? "CONNECTING" : "DISCONNECTED"), qr: connection?.status === "QR" ? connection.qr : undefined };
  }
  if (connection?.status !== "READY" || !/^55[1-9]{2}9\d{8}$/.test(payload.phone ?? "") || !/^\d{6}$/.test(payload.code ?? "")) throw Error("WHATSAPP_UNAVAILABLE");
  await sendWhatsAppMessage(unit, payload.phone, `Seu código de acesso ao Mordomê é ${payload.code}. Validade: 5 minutos. Não compartilhe. Se não solicitou, ignore.`);
  return { status: "READY" as const };
}
