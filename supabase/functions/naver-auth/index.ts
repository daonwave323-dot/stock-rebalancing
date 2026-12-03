import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const DEFAULT_REDIRECT = "https://daonwave323-dot.github.io/stock-rebalancing/";
const ALLOWED_PREFIX = "https://daonwave323-dot.github.io/";

function safeRedirect(raw: string | null): string {
  if (!raw) return DEFAULT_REDIRECT;
  try {
    const u = new URL(raw);
    if (u.origin + "/" === ALLOWED_PREFIX) return u.toString();
  } catch {
    // ignore
  }
  return DEFAULT_REDIRECT;
}

function b64u(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function unb64u(s: string): Uint8Array {
  const pad = "=".repeat((4 - (s.length % 4)) % 4);
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function signState(payload: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload)));
  return `${payload}.${b64u(sig)}`;
}

async function verifyState(token: string, secret: string): Promise<string | null> {
  const idx = token.lastIndexOf(".");
  if (idx <= 0) return null;
  const payload = token.slice(0, idx);
  const sig = token.slice(idx + 1);
  const expected = await signState(payload, secret);
  if (expected !== `${payload}.${sig}`) return null;
  try {
    const data = JSON.parse(new TextDecoder().decode(unb64u(payload)));
    return safeRedirect(data?.r || null);
  } catch {
    return null;
  }
}

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const clientId = Deno.env.get("NAVER_CLIENT_ID") || "";
  const clientSecret = Deno.env.get("NAVER_CLIENT_SECRET") || "";
  const supabaseUrl = (Deno.env.get("SUPABASE_URL") || "").replace(/\/+$/, "");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const callbackUrl = `${supabaseUrl}/functions/v1/naver-auth`;

  if (!clientId || !clientSecret || !supabaseUrl || !serviceKey) {
    return new Response("Missing server configuration", { status: 500 });
  }

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const naverErr = url.searchParams.get("error");

  if (naverErr) {
    const rd = state ? (await verifyState(state, clientSecret)) || DEFAULT_REDIRECT : DEFAULT_REDIRECT;
    const errUrl = new URL(rd);
    errUrl.searchParams.set("auth_error", url.searchParams.get("error_description") || naverErr);
    return Response.redirect(errUrl.toString(), 302);
  }

  // Step 1: Redirect to Naver OAuth authorize
  if (!code) {
    const rd = safeRedirect(url.searchParams.get("redirect"));
    const payload = b64u(new TextEncoder().encode(JSON.stringify({ r: rd, n: crypto.randomUUID() })));
    const signed = await signState(payload, clientSecret);
    const authUrl = new URL("https://nid.naver.com/oauth2.0/authorize");
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("client_id", clientId);
    authUrl.searchParams.set("redirect_uri", callbackUrl);
    authUrl.searchParams.set("state", signed);
    return Response.redirect(authUrl.toString(), 302);
  }

  // Step 2: Handle Naver OAuth callback
  const rd = state ? await verifyState(state, clientSecret) : null;
  if (!rd) {
    return new Response("Invalid state", { status: 400 });
  }

  const tokenUrl = new URL("https://nid.naver.com/oauth2.0/token");
  tokenUrl.searchParams.set("grant_type", "authorization_code");
  tokenUrl.searchParams.set("client_id", clientId);
  tokenUrl.searchParams.set("client_secret", clientSecret);
  tokenUrl.searchParams.set("code", code);
  tokenUrl.searchParams.set("state", state!);

  const tokenRes = await fetch(tokenUrl.toString(), { method: "POST" });
  const tokenJson = await tokenRes.json();
  if (!tokenJson.access_token) {
    return new Response("Naver token error: " + JSON.stringify(tokenJson), { status: 400 });
  }

  const profileRes = await fetch("https://openapi.naver.com/v1/nid/me", {
    headers: { Authorization: `Bearer ${tokenJson.access_token}` },
  });
  const profileJson = await profileRes.json();
  const p = profileJson?.response;
  if (!p?.id) {
    return new Response("Naver profile error", { status: 400 });
  }

  const email = p.email || `naver_${p.id}@naver.oauth.local`;
  const displayName = p.nickname || p.name || "네이버 회원";
  const userMetadata = {
    name: displayName,
    nickname: p.nickname || displayName,
    full_name: p.name || displayName,
    avatar_url: p.profile_image || "",
    provider: "naver",
    naver_id: p.id,
  };

  const adminHeaders = {
    "Content-Type": "application/json",
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
  };

  await fetch(`${supabaseUrl}/auth/v1/admin/users`, {
    method: "POST",
    headers: adminHeaders,
    body: JSON.stringify({
      email,
      email_confirm: true,
      user_metadata: userMetadata,
    }),
  });

  const linkRes = await fetch(`${supabaseUrl}/auth/v1/admin/generate_link`, {
    method: "POST",
    headers: adminHeaders,
    body: JSON.stringify({
      type: "magiclink",
      email,
      redirect_to: rd,
    }),
  });
  const linkJson = await linkRes.json();
  const actionLink = linkJson?.properties?.action_link || linkJson?.action_link;
  if (!actionLink) {
    return new Response("Failed to create session link: " + JSON.stringify(linkJson), { status: 500 });
  }

  const finalLink = new URL(actionLink);
  finalLink.searchParams.set("redirect_to", rd);
  return Response.redirect(finalLink.toString(), 302);
});
