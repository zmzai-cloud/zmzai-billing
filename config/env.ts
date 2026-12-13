import { z } from "zod";

function optionalEnvString() {
  return z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.string().optional(),
  );
}

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_URL: z.string().url().default("http://localhost:3005"),
  MONGODB_URI: z.string().min(1),

  /**
   * 事件接收（ingest）服务密钥：逗号分隔，每站一把。
   * 例：INGEST_SERVICE_KEYS="relay-xxx,agent-xxx,arena-xxx,memory-xxx"
   * 校验方式：Authorization: Bearer <key>，常量时间比较。
   */
  INGEST_SERVICE_KEYS: z.string().min(1),

  /** 管理端：/admin 页面登录口令与 grant 通道密钥（同值双用）。 */
  BILLING_ADMIN_SECRET: z.string().min(16),

  // Paddle（v1 就绪未开通；未配置时 checkout 明确返回 NOT_CONFIGURED，grant 是唯一开通通道）
  PADDLE_VENDOR_ID: optionalEnvString(),
  PADDLE_API_KEY: optionalEnvString(),
  PADDLE_WEBHOOK_SECRET: optionalEnvString(),
});

export type ServerEnv = z.infer<typeof envSchema>;

let cachedEnv: ServerEnv | undefined;

export function getServerEnv(): ServerEnv {
  cachedEnv ??= envSchema.parse(process.env);
  return cachedEnv;
}

/** 解析 ingest 服务密钥列表（去空格去空项）。 */
export function ingestServiceKeys(): string[] {
  return getServerEnv()
    .INGEST_SERVICE_KEYS.split(",")
    .map((k) => k.trim())
    .filter(Boolean);
}

export function isPaddleConfigured(): boolean {
  const env = getServerEnv();
  return Boolean(env.PADDLE_VENDOR_ID && env.PADDLE_API_KEY);
}
