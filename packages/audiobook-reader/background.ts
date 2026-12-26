/**
 * Background worker for Ouba Full-Cast Audiobook Reader (Suite B).
 *
 * - Chrome / Edge: opens native Side Panel on toolbar click.
 * - Firefox: opens native Sidebar Action on toolbar click.
 * - Opera / fallback: opens panel.html in a companion tab.
 * - Handles `ouba_handoff_v2` staging & ack-gated cleanup for 1-click full Studio handoff.
 */

import { OUBA_CANONICAL_ORIGIN, type HandoffPayloadData } from "../../shared/synced/handoff-protocol";

declare const chrome: {
  sidePanel?: {
    setPanelBehavior?: (opts: { openPanelOnActionClick: boolean }) => Promise<void>;
    open?: (opts: { windowId: number }) => Promise<void>;
  };
  action?: {
    onClicked: {
      addListener: (fn: (tab: { id?: number; windowId?: number }) => void) => void;
    };
  };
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
    getURL: (path: string) => string;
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

declare const browser:
  | {
      sidebarAction?: {
        open?: () => Promise<void>;
      };
    }
  | undefined;

const STORAGE_KEY = "ouba_audiobook_reader_pending_v2";
const PENDING_TTL_MS = 10 * 60 * 1000;

interface StoredPending {
  id: string;
  targetPath: string;
  payload: HandoffPayloadData;
  storedAt: number;
}

// Explicitly disable openPanelOnActionClick so Chrome/Edge fire action.onClicked,
// which grants `activeTab` on the clicked tab before sidePanel.open() runs.
if (chrome.sidePanel?.setPanelBehavior) {
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
}

chrome.action?.onClicked.addListener((tab) => {
  if (typeof browser !== "undefined" && browser?.sidebarAction?.open) {
    void browser.sidebarAction.open().catch(() => {});
    return;
  }
  if (chrome.sidePanel?.open && typeof tab.windowId === "number") {
    void chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
    return;
  }
  // Opera / fallback: pass the source tabId so panel.ts reads the clicked tab (not itself!).
  const query = typeof tab.id === "number" ? `?tabId=${tab.id}` : "";
  void chrome.tabs.create({ url: `${chrome.runtime.getURL("panel.html")}${query}` });
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== "object") return false;

  if (message.type === "ouba_ext_stage_handoff") {
    const payload = message.payload as HandoffPayloadData | undefined;
    if (!payload || typeof payload.title !== "string") {
      sendResponse({ ok: false, error: "Invalid handoff payload." });
      return false;
    }

    const record: StoredPending = {
      id: `ar-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      targetPath: "/tools/story-to-audiobook",
      payload,
      storedAt: Date.now(),
    };

    void chrome.storage.local
      .set({ [STORAGE_KEY]: record })
      .then(() =>
        chrome.tabs.create({
          url: `${OUBA_CANONICAL_ORIGIN}/tools/story-to-audiobook?from=ouba-audiobook-reader`,
        }),
      )
      .then(() => sendResponse({ ok: true, id: record.id }))
      .catch((err: unknown) =>
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : "Could not open Ouba Audiobook Studio.",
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
