/**
 * EDITH MCP network fixes preload (Node).
 *
 * Applied to the gmail / google-calendar MCP servers via:
 *
 *     NODE_OPTIONS=--require=E:/Projects_Personal/EDITH/backend/edith/mcp/mcp_node_network_fixes.cjs
 *
 * Two machine-specific network defects are neutralized here:
 *
 * 1. keep-alive truncation (the real culprit)
 *    ----------------------------------------
 *    Node >= 19 enables `keepAlive: true` on the global HTTP agent. node-fetch
 *    v2 — used by gaxios, which googleapis / google-auth-library build on —
 *    does not cope with reused connections on this machine's network path
 *    (Windows + local TLS-inspecting middlebox): responses get cut off
 *    mid-stream and node-fetch dies with
 *
 *        ERR_STREAM_PREMATURE_CLOSE ("Invalid response body while trying to
 *        fetch ...: Premature close")
 *
 *    Verified empirically on 2026-12-25: node-fetch + keepAlive:false agent
 *    succeeds against gmail.googleapis.com; keepAlive:true (the Node 19+
 *    default) fails 100% of the time, with or without gzip. curl, Python and
 *    undici-based clients are unaffected, which is why only the gaxios-based
 *    Google servers broke. The preload therefore forces a dedicated
 *    keep-alive-disabled agent on every outgoing request that does not bring
 *    its own agent. These servers make a handful of JSON calls per tool
 *    invocation, so the extra connection setup is irrelevant.
 *
 * 2. gzip response truncation (secondary hardening)
 *    ------------------------------------------------
 *    The same network path was also observed truncating gzip-compressed
 *    response bodies from Google endpoints for node-fetch's decompression
 *    stream. Any `accept-encoding` header is therefore rewritten to
 *    `identity`, so Google replies are never compressed. Bandwidth cost for
 *    JSON API payloads is negligible.
 *
 * Both patches wrap `http.request` / `https.request` at module level. Node
 * runs this file before the server code loads (--require), and node-fetch
 * resolves `protocol.request` at call time, so the wrappers are always in
 * place before any request is made.
 */
'use strict';

const http = require('http');
const https = require('https');

const TARGET_HEADER = 'accept-encoding';

/** Dedicated agents with keep-alive disabled (see note 1 above). */
const NO_KEEPALIVE_AGENTS = {
  'https:': new https.Agent({ keepAlive: false }),
  'http:': new http.Agent({ keepAlive: false }),
};

/** Rewrites any accept-encoding variant in a plain header object to `identity`. */
function neutralizeEncoding(headers) {
  if (!headers || typeof headers !== 'object' || Array.isArray(headers)) return;
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === TARGET_HEADER) {
      headers[key] = 'identity';
    }
  }
}

function patch(mod, protocol) {
  const originalRequest = mod.request;
  mod.request = function patchedRequest(...args) {
    try {
      const options = args[0];
      if (options && typeof options === 'object' && !(options instanceof URL)) {
        if (options.headers) neutralizeEncoding(options.headers);
        if (!options.agent) {
          options.agent = NO_KEEPALIVE_AGENTS[protocol];
        }
      }
    } catch {
      // Never let the safety patches break a request.
    }
    return originalRequest.apply(mod, args);
  };
}

patch(https, 'https:');
patch(http, 'http:');