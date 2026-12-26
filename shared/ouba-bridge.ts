/**
 * Shared content-script bridge injected ONLY on https://ouba.art/tools/* and https://www.ouba.art/tools/*.
 *
 * Bridges extension-stored handoff payloads cleanly into the page over `ouba_handoff_v2`:
 *   1. Asks the background worker if a pending handoff exists for this tab's tool path.
 *   2. Sends `{ ch: "ouba_handoff_v2", type: "hello" }` to `window` (same-origin) until `{ type: "ready" }` arrives.
 *   3. Posts `{ ch: "ouba_handoff_v2", type: "payload", id, payload }` to `window` at `window.location.origin`.
 *   4. Deletes the pending payload from extension storage ONLY after `{ type: "ack", id, ok: true }` returns.
 */

import {
  OUBA_HANDOFF_CHANNEL,
  isOubaHandoffMessage,
  type HandoffPayloadData,
} from "./synced/handoff-protocol";

declare const chrome: {
  runtime: {
    sendMessage: (msg: unknown, cb?: (resp: unknown) => void) => void;
    lastError?: { message?: string };
  };
};

interface PendingRecord {
  id: string;
  targetPath: string;
  payload: HandoffPayloadData;
}

const currentOrigin = window.location.origin;

function requestPending(): Promise<PendingRecord | null> {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(
        { type: "ouba_ext_get_pending", pathname: window.location.pathname },
        (resp) => {
          if (chrome.runtime.lastError || !resp || typeof resp !== "object") {
            resolve(null);
            return;
          }
          const rec = (resp as { pending?: PendingRecord | null }).pending ?? null;
          resolve(rec);
        },
      );
    } catch {
      resolve(null);
    }
  });
}

function clearPending(id: string): void {
  try {
    chrome.runtime.sendMessage({ type: "ouba_ext_ack_pending", id });
  } catch {
    // Ignore extension unload errors.
  }
}

async function runBridge(): Promise<void> {
  const pending = await requestPending();
  if (!pending) return;

  let sent = false;
  let acked = false;

  const onMessage = (event: MessageEvent) => {
    if (event.source !== window || event.origin !== currentOrigin) return;
    if (!isOubaHandoffMessage(event.data)) return;

    if (event.data.type === "ready" && !sent) {
      sent = true;
      window.postMessage(
        {
          ch: OUBA_HANDOFF_CHANNEL,
          type: "payload",
          id: pending.id,
          payload: pending.payload,
        },
        currentOrigin,
      );
    } else if (event.data.type === "ack" && event.data.id === pending.id) {
      acked = true;
      window.removeEventListener("message", onMessage);
      window.clearInterval(helloTimer);
      if (event.data.ok) {
        clearPending(pending.id);
      }
    }
  };

  window.addEventListener("message", onMessage);

  const sendHello = () => {
    if (acked) {
      window.clearInterval(helloTimer);
      return;
    }
    window.postMessage({ ch: OUBA_HANDOFF_CHANNEL, type: "hello" }, currentOrigin);
  };

  sendHello();
  const helloTimer = window.setInterval(sendHello, 300);

  window.setTimeout(() => {
    if (!acked) {
      window.clearInterval(helloTimer);
      window.removeEventListener("message", onMessage);
    }
  }, 15_000);
}

void runBridge();
