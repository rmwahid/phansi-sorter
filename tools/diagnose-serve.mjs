// Local-serve diagnosis for the "module never runs" case.
//
// This exists because the same build runs from a public host but a local
// development server can be blocked: browser shields and antivirus web proxies
// routinely filter loopback traffic, and they answer with a non-200 status
// (a 499 whose body says "forbidden by antivirus" is the common one) before the
// request ever reaches this server. Nothing in the app can cause or fix that,
// so the job here is to name it precisely.
//
// Run: node tools/diagnose-serve.mjs [port]
//
// It checks, from the same machine, what a browser would request, on several
// loopback hosts, and prints which of them answer correctly. If every host fails
// in the same way, the request is being intercepted. If only one fails, the
// problem is that host or port.

const PORT = Number(process.argv[2] || 4173);
const PATHS = ["/", "/js/main.js", "/css/style.css"];

const HOSTS = [
  `http://127.0.0.1:${PORT}`,
  `http://localhost:${PORT}`,
  `http://[::1]:${PORT}`,
  `http://0.0.0.0:${PORT}`,
];

const EXPECTED = {
  "/": "text/html",
  "/js/main.js": "text/javascript",
  "/css/style.css": "text/css",
};

async function probe(base, path) {
  const url = `${base}${path}`;
  const started = Date.now();
  try {
    const response = await fetch(url, {
      headers: { "User-Agent": "phansi-sorter-diagnose" },
      signal: AbortSignal.timeout(5000),
    });
    const type = response.headers.get("content-type") || "(none)";
    const body = await response.text();
    return {
      url,
      status: response.status,
      type,
      ms: Date.now() - started,
      bytes: Buffer.byteLength(body),
      ok: response.ok && type.startsWith(EXPECTED[path]),
      note: response.ok ? "" : body.replace(/\s+/g, " ").slice(0, 90),
    };
  } catch (error) {
    return {
      url,
      status: "error",
      type: "",
      ms: Date.now() - started,
      bytes: 0,
      ok: false,
      note: error instanceof Error ? error.message : String(error),
    };
  }
}

async function main() {
  console.log(`probing port ${PORT}\n`);

  let failures = 0;
  let successes = 0;

  for (const base of HOSTS) {
    for (const path of PATHS) {
      const result = await probe(base, path);
      const mark = result.ok ? "ok  " : "FAIL";
      if (result.ok) successes++;
      else failures++;
      console.log(
        `${mark} ${String(result.status).padEnd(5)} ${String(result.ms + "ms").padEnd(7)} ` +
          `${result.type.padEnd(28)} ${result.url}${result.note ? "  <- " + result.note : ""}`
      );
    }
    console.log("");
  }

  console.log(`${successes} ok, ${failures} failed`);
  console.log("");

  if (failures === 0) {
    console.log("Every host answers correctly from this machine.");
    console.log("If a browser still fails, the block is inside that browser: shields,");
    console.log("a hardening extension, or an antivirus browser extension.");
    return;
  }

  const failedStatuses = new Set();
  for (const base of HOSTS) {
    for (const path of PATHS) {
      const result = await probe(base, path);
      if (!result.ok) failedStatuses.add(String(result.status));
    }
  }

  console.log("Some requests failed. What to check, in order:");
  console.log("");

  if (failures === HOSTS.length * PATHS.length) {
    console.log("  Every host failed, so the traffic is being intercepted before it");
    console.log("  reaches this server. That is antivirus web protection or another");
    console.log("  filtering proxy, not the app. Add an exclusion for this folder/port,");
    console.log("  or serve through a tunnel (see below).");
  } else {
    console.log("  Only part of the hosts failed, so this is not a blanket block.");
    console.log("  Use one of the hosts that answered ok.");
  }

  if (failedStatuses.has("499")) {
    console.log("");
    console.log("  A 499 here means a proxy answered instead of the server");
    console.log("  (antivirus web shields use it). The dev server never saw the request.");
  }

  console.log("");
  console.log("Workarounds that skip the interception:");
  console.log("  - node tools/serve.mjs 4174          try another port");
  console.log("  - npx localtunnel --port 4173        serve over https, same files");
  console.log("  - or browse from a profile with browser protection disabled");
}

main().catch(error => {
  console.error("diagnose failed:", error);
  process.exit(1);
});
