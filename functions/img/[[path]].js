// Edge proxy for archived blog media.
//
// The page never talks to the archive API directly: it requests
// /img/<blogId>/<file> on its own origin, and this function fetches the same
// object from the API, caches it at the edge, and returns it. That keeps the
// API host out of the browser and turns the second view into a cache hit.
//
// Only the exact media shape the archiver writes is accepted, so the function
// cannot be used as an open proxy.

const API_ORIGIN = "https://api.bokuao-playground.com";
const MEDIA_PATH =
  /^\/img\/([0-9]{1,6})\/((?:img|video)_[0-9]{1,3}\.(?:jpeg|jpg|png|gif|webp))$/;

const notFound = () => new Response("not found", { status: 404 });

const handle = async (context) => {
  const requestUrl = new URL(context.request.url);
  const match = requestUrl.pathname.match(MEDIA_PATH);
  if (!match) return notFound();

  const target = new URL(`/ps/media/${match[1]}/${match[2]}`, API_ORIGIN);
  if (target.origin !== API_ORIGIN) return notFound();

  const cache = caches.default;
  const cacheKey = new Request(requestUrl.toString(), { method: "GET" });
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  const upstream = await fetch(target.toString(), {
    method: "GET",
    headers: { Accept: "image/*" },
    redirect: "manual",
  });

  // A redirect would leave the validated origin; do not follow it.
  if (upstream.status >= 300 && upstream.status < 400) return notFound();
  if (!upstream.ok) {
    return new Response("not found", { status: upstream.status === 404 ? 404 : 502 });
  }

  const response = new Response(upstream.body, {
    status: 200,
    headers: {
      "Content-Type": upstream.headers.get("Content-Type") || "application/octet-stream",
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });

  context.waitUntil(cache.put(cacheKey, response.clone()));
  return response;
};

export const onRequestGet = handle;

export const onRequestHead = async (context) => {
  const response = await handle(context);
  return new Response(null, { status: response.status, headers: response.headers });
};
