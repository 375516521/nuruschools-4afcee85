import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";

// FIX: Server inahitaji SUPABASE_URL bila VITE_, lakini Lovable inaweka VITE_ tu.
// Hii fallback inahakikisha server inafanya kazi hata kama env bila VITE_ haipo.
function applySupabaseEnvFallback(env?: Record<string, unknown>) {
  const get = (key: string) => {
    const fromEnv = (env as Record<string, unknown> | undefined)?.[key];
    if (typeof fromEnv === "string" && fromEnv) return fromEnv;
    const fromProcess = (process.env as Record<string, string | undefined>)[key];
    return fromProcess;
  };

  const url = get("SUPABASE_URL") ?? get("VITE_SUPABASE_URL");
  const key = get("SUPABASE_PUBLISHABLE_KEY") ?? get("VITE_SUPABASE_PUBLISHABLE_KEY");

  if (url) process.env["SUPABASE_URL"] = url;
  if (key) process.env["SUPABASE_PUBLISHABLE_KEY"] = key;
  // Weka pia VITE_ ili client code inayoitumia server-side isikose
  if (url) process.env["VITE_SUPABASE_URL"] = url;
  if (key) process.env["VITE_SUPABASE_PUBLISHABLE_KEY"] = key;
}

applySupabaseEnvFallback();

type ServerEntry = {
  fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> | Response;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m.default ?? m) as ServerEntry,
    );
  }
  return serverEntryPromise;
}

function addSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("Strict-Transport-Security", "max-age=63072000; includeSubDomains; preload");
  headers.set("X-Frame-Options", "DENY");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-XSS-Protection", "1; mode=block");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("Permissions-Policy", "camera=(self), microphone=(), geolocation=()");
  headers.set("Content-Security-Policy", "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' https:; style-src 'self' 'unsafe-inline' https:; img-src 'self' data: https:; font-src 'self' data: https:; connect-src 'self' https: wss:; frame-ancestors 'none'");
  
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(response: Response): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!isH3SwallowedErrorBody(body)) return response;

  console.error(consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`));
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function isH3SwallowedErrorBody(body: string): boolean {
  try {
    const payload = JSON.parse(body) as { unhandled?: unknown; message?: unknown };
    return payload.unhandled === true && payload.message === "HTTPError";
  } catch {
    return false;
  }
}

export default {
  async fetch(request: Request, env: unknown, ctx: unknown) {
    try {
      // FIX: Cloudflare / Lovable hupitisha env hapa, sio process.env pekee
      applySupabaseEnvFallback(env as Record<string, unknown>);
      const handler = await getServerEntry();
      let response = await handler.fetch(request, env, ctx);
      response = await normalizeCatastrophicSsrResponse(response);
      return addSecurityHeaders(response);
    } catch (error) {
      console.error(error);
      const errorResponse = new Response(renderErrorPage(), {
        status: 500,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
      return addSecurityHeaders(errorResponse);
    }
  },
};
