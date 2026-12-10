import { NextRequest, NextResponse } from "next/server";
import { ConvexHttpClient } from "convex/browser";
import { anyApi } from "convex/server";

/**
 * Callback OAuth di Vercel: HANYA memvalidasi parameter `code` & `state`
 * lalu meneruskannya ke Convex (`recordOAuthCallbackCode`).
 * `client_secret` dan refresh token tidak pernah menyentuh Vercel/Convex.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ provider: string }> },
) {
  const { provider } = await context.params;
  const { searchParams } = new URL(request.url);
  const code = searchParams.get("code");
  const state = searchParams.get("state");
  const error = searchParams.get("error");

  if (error || !code || !state) {
    return NextResponse.redirect(
      new URL(
        `/app?oauth=failed&provider=${encodeURIComponent(provider)}&reason=${encodeURIComponent(error ?? "missing_params")}`,
        request.url,
      ),
    );
  }

  const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;
  if (!convexUrl) {
    return NextResponse.json(
      { error: "NEXT_PUBLIC_CONVEX_URL missing" },
      { status: 500 },
    );
  }

  try {
    const client = new ConvexHttpClient(convexUrl);
    await client.mutation(anyApi.dashboard.recordOAuthCallbackCode, {
      state,
      code,
    });
    return NextResponse.redirect(
      new URL(
        `/app?oauth=verifying&provider=${encodeURIComponent(provider)}`,
        request.url,
      ),
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "callback_failed";
    return NextResponse.redirect(
      new URL(
        `/app?oauth=failed&provider=${encodeURIComponent(provider)}&reason=${encodeURIComponent(msg)}`,
        request.url,
      ),
    );
  }
}
