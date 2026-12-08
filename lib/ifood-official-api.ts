import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

const API_ROOT = "https://merchant-api.ifood.com.br";

export type IfoodOfficialEvent = {
  id: string;
  code: string;
  fullCode?: string;
  orderId: string;
  merchantId: string;
  createdAt: string;
  category?: string;
};

export const ifoodOfficialEventSchema = z.object({
  id: z.string().min(1).max(100),
  code: z.string().min(1).max(100),
  fullCode: z.string().max(100).optional(),
  orderId: z.string().min(1).max(100),
  merchantId: z.string().min(1).max(100),
  createdAt: z.iso.datetime({ offset: true }),
  category: z.string().max(100).optional(),
}).passthrough();

export function verifyIfoodWebhookSignature(body: Uint8Array, signature: string | null, secret: string): boolean {
  if (!secret || !signature || !/^[\da-f]{64}$/i.test(signature)) return false;
  const expected = createHmac("sha256", secret).update(body).digest();
  const received = Buffer.from(signature, "hex");
  return received.length === expected.length && timingSafeEqual(received, expected);
}

export class IfoodApiError extends Error {
  readonly status: number;
  readonly operation: string;
  constructor(status: number, operation: string) {
    super(`iFood ${operation} returned HTTP ${status}`);
    this.status = status;
    this.operation = operation;
  }
}

type Credentials = { clientId: string; clientSecret: string };
type Token = { accessToken: string; expiresAt: number };

export class IfoodOfficialApi {
  private token: Token | null = null;
  private readonly credentials: Credentials;
  private readonly fetcher: typeof fetch;

  constructor(credentials: Credentials, fetcher: typeof fetch = fetch) {
    if (!credentials.clientId || !credentials.clientSecret) throw new Error("Credenciais do iFood ausentes");
    this.credentials = credentials;
    this.fetcher = fetcher;
  }

  private async accessToken(): Promise<string> {
    if (this.token && Date.now() < this.token.expiresAt) return this.token.accessToken;
    const form = new URLSearchParams({ grantType: "client_credentials", clientId: this.credentials.clientId, clientSecret: this.credentials.clientSecret });
    const response = await this.fetcher(`${API_ROOT}/authentication/v1.0/oauth/token`, {
      method: "POST", headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" }, body: form,
    });
    if (!response.ok) throw new IfoodApiError(response.status, "authentication");
    const payload: unknown = await response.json();
    if (!payload || typeof payload !== "object") throw new Error("Resposta de autenticação inválida");
    const data = payload as Record<string, unknown>;
    const accessToken = data.accessToken ?? data.access_token;
    const expiresIn = data.expiresIn ?? data.expires_in;
    if (typeof accessToken !== "string" || !accessToken || typeof expiresIn !== "number" || expiresIn <= 0) throw new Error("Resposta de autenticação inválida");
    this.token = { accessToken, expiresAt: Date.now() + expiresIn * 1000 };
    return accessToken;
  }

  private async request<T>(operation: string, path: string, init: RequestInit = {}, retry = true): Promise<T> {
    const response = await this.fetcher(`${API_ROOT}${path}`, {
      ...init,
      headers: { accept: "application/json", Authorization: `Bearer ${await this.accessToken()}`, ...init.headers },
    });
    if (response.status === 401 && retry) {
      this.token = null;
      return this.request<T>(operation, path, init, false);
    }
    if (!response.ok) throw new IfoodApiError(response.status, operation);
    if (response.status === 202 || response.status === 204) return undefined as T;
    return response.json() as Promise<T>;
  }

  async pollOrders(): Promise<IfoodOfficialEvent[]> {
    return (await this.request<IfoodOfficialEvent[] | undefined>("poll orders", "/events/v1.0/events:polling?categories=FOOD")) ?? [];
  }

  acknowledgeEvents(ids: string[]): Promise<void> {
    if (!ids.length) return Promise.resolve();
    return this.request("acknowledge events", "/events/v1.0/events/acknowledgment", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(ids.map(id => ({ id }))),
    });
  }

  getOrder<T = unknown>(id: string): Promise<T> {
    return this.request("get order", `/order/v1.0/orders/${encodeURIComponent(id)}`);
  }

  getMerchant(id: string): Promise<{ id: string; name: string }> {
    return this.request("get merchant", `/merchant/v1.0/merchants/${encodeURIComponent(id)}`);
  }

  getMerchantStatus(id: string): Promise<{ operation: string; available: boolean; state: string; message?: { title?: string } }[]> {
    return this.request("get merchant status", `/merchant/v1.0/merchants/${encodeURIComponent(id)}/status`);
  }

  listMerchants(): Promise<{ id: string; name: string }[]> {
    return this.request("list merchants", "/merchant/v1.0/merchants");
  }

  confirmOrder(id: string): Promise<void> {
    return this.request("confirm order", `/order/v1.0/orders/${encodeURIComponent(id)}/confirm`, { method: "POST" });
  }

  async getCancellationReasons(id: string): Promise<{ reasons: { code: string; description: string }[] }> {
    const payload = await this.request<unknown>("cancellation reasons", `/order/v1.0/orders/${encodeURIComponent(id)}/cancellationReasons`);
    const entries = Array.isArray(payload) ? payload : payload && typeof payload === "object" && "reasons" in payload ? payload.reasons : null;
    if (!Array.isArray(entries)) throw new Error("Motivos de cancelamento inválidos");
    return { reasons: entries.map((entry: unknown) => {
      if (!entry || typeof entry !== "object") throw new Error("Motivo de cancelamento inválido");
      const value = entry as Record<string, unknown>;
      const code = value.code ?? value.cancelCodeId;
      if (typeof code !== "string" || !code || typeof value.description !== "string") throw new Error("Motivo de cancelamento inválido");
      return { code, description: value.description };
    }) };
  }

  requestCancellation(id: string, cancellationCode: string, reason: string): Promise<void> {
    return this.request("request cancellation", `/order/v1.0/orders/${encodeURIComponent(id)}/requestCancellation`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ cancellationCode, reason }),
    });
  }

  startPreparation(id: string): Promise<void> {
    return this.request("start preparation", `/order/v1.0/orders/${encodeURIComponent(id)}/startPreparation`, { method: "POST" });
  }

  readyToPickup(id: string): Promise<void> {
    return this.request("ready to pickup", `/order/v1.0/orders/${encodeURIComponent(id)}/readyToPickup`, { method: "POST" });
  }

  dispatch(id: string): Promise<void> {
    return this.request("dispatch", `/order/v1.0/orders/${encodeURIComponent(id)}/dispatch`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ deliveredBy: "MERCHANT" }),
    });
  }
}
