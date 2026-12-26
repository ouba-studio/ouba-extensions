/**
 * Background worker for Ouba Chat Rescue (Suite A).
 *
 * Holds pending handoffs in `chrome.storage.local` keyed by ID, opens the target Ouba Labs tool tab,
 * serves the payload to `ouba-bridge.ts`, and deletes the stored copy ONLY upon `{ type: "ack", ok: true }`.
 */

import { OUBA_CANONICAL_ORIGIN, type HandoffPayloadData } from "../../shared/synced/handoff-protocol";

declare const chrome: {
  storage: {
    local: {
      get: (keys: string | string[]) => Promise<Record<string, unknown>>;
      set: (items: Record<string, unknown>) => Promise<void>;
      remove: (keys: string | string[]) => Promise<void>;
    };
  };
  tabs: {
    create: (props: { url: string }) => Promise<{ id?: number }>;
  };
  runtime: {
    onMessage: {
      addListener: (
        fn: (
          message: Record<string, unknown>,
          sender: unknown,
          sendResponse: (resp: unknown) => void,
        ) => boolean | void,
      ) => void;
    };
  };
};

const STORAGE_KEY = "ouba_chat_rescue_pending_v2";
const PENDING_TTL_MS = 10 * 60 * 1000;

interface StoredPending {
  id: string;
  targetPath: string;
  payload: HandoffPayloadData;
  storedAt: number;
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== "object") return false;

  if (message.type === "ouba_ext_stage_handoff") {
    const targetPath =
      message.targetPath === "/tools/story-to-audiobook"
        ? "/tools/story-to-audiobook"
        : "/tools/ai-chat-importer";
    const payload = message.payload as HandoffPayloadData | undefined;
    if (!payload || typeof payload.title !== "string") {
      sendResponse({ ok: false, error: "Invalid handoff payload." });
      return false;
    }

    const record: StoredPending = {
      id: `cr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      targetPath,
      payload,
      storedAt: Date.now(),
    };

    void chrome.storage.local
      .set({ [STORAGE_KEY]: record })
      .then(() =>
        chrome.tabs.create({
          url: `${OUBA_CANONICAL_ORIGIN}${targetPath}?from=ouba-chat-rescue`,
        }),
      )
      .then(() => sendResponse({ ok: true, id: record.id }))
      .catch((err: unknown) =>
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : "Could not open Ouba Labs tab.",
        }),
      );
    return true;
  }

  if (message.type === "ouba_ext_get_pending") {
    const pathname = (typeof message.pathname === "string" ? message.pathname : "").replace(/\/+$/, "");
    void chrome.storage.local
      .get(STORAGE_KEY)
      .then((res) => {
        const rec = res[STORAGE_KEY] as StoredPending | undefined;
        if (!rec || Date.now() - rec.storedAt > PENDING_TTL_MS) {
          return sendResponse({ pending: null });
        }
        if (pathname && !pathname.endsWith(rec.targetPath)) {
          return sendResponse({ pending: null });
        }
        sendResponse({ pending: rec });
      })
      .catch(() => sendResponse({ pending: null }));
    return true;
  }

  if (message.type === "ouba_ext_ack_pending") {
    const ackId = typeof message.id === "string" ? message.id : "";
    void chrome.storage.local
      .get(STORAGE_KEY)
      .then((res) => {
        const rec = res[STORAGE_KEY] as StoredPending | undefined;
        if (rec && rec.id === ackId) {
          return chrome.storage.local.remove(STORAGE_KEY);
        }
      })
      .then(() => sendResponse({ ok: true }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  return false;
});
