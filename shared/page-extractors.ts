/**
 * Pure, self-contained DOM extraction helpers injected via `chrome.scripting.executeScript`
 * ONLY on the active tab when the user explicitly clicks a rescue or listen action.
 *
 * Zero network scraping, zero credentials touched, zero remote code.
 */

export interface ExtractedCharacterCard {
  name: string;
  description?: string;
  scenario?: string;
  firstMessage?: string;
  tags?: string[];
}

export interface ExtractedTabContent {
  hostname: string;
  url: string;
  kind: "story" | "chat";
  title: string;
  author?: string;
  rawText: string;
  characterCard?: ExtractedCharacterCard;
  chapters?: Array<{ title: string; text: string }>;
  ao3EpubUrl?: string;
  wordCount: number;
}

/** Runs inside the active web page via chrome.scripting.executeScript({ func: extractActivePageInDom }). */
export function extractActivePageInDom(options?: {
  maxChars?: number;
  clipMode?: "head" | "tail";
}): ExtractedTabContent {
  const maxChars = options?.maxChars ?? 450_000;
  const clipMode = options?.clipMode ?? "head";
  const host = window.location.hostname.replace(/^www\./, "").toLowerCase();
  const url = window.location.href;

  const isChatSite =
    /(?:character\.ai|emochi\.com|polybuzz\.ai|talkie-ai\.com|chai-research\.com|web\.chai-research\.com|janitorai\.com|spicychat\.ai|hiwaifu\.com|linky\.ai|replika\.com)$/i.test(
      host,
    );

  const title = (
    document.querySelector(
      "#workskin h2.title, h2.title.heading, h1.entry-title, h1.post-title, article h1, main h1, h1",
    )?.textContent ||
    document.title ||
    host
  )
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 140);

  let author: string | undefined;
  let ao3EpubUrl: string | undefined;
  let characterCard: ExtractedCharacterCard | undefined;
  let chapters: Array<{ title: string; text: string }> | undefined;
  let rawText = "";

  if (/archiveofourown\.org$/i.test(host)) {
    author =
      document.querySelector('h3.byline a[rel="author"], a[rel="author"]')?.textContent?.trim() ||
      undefined;
    const epubLink = document.querySelector<HTMLAnchorElement>(
      'li.download a[href*=".epub"], a[href*="/downloads/"][href*=".epub"]',
    );
    if (epubLink?.href) ao3EpubUrl = epubLink.href;

    const fandoms = Array.from(document.querySelectorAll<HTMLElement>("dd.fandom.tags a.tag"))
      .map((a) => (a.innerText || "").trim())
      .filter(Boolean)
      .slice(0, 4);
    const ao3Tags = Array.from(
      document.querySelectorAll<HTMLElement>("dd.relationship.tags a.tag, dd.freeform.tags a.tag"),
    )
      .map((a) => (a.innerText || "").trim())
      .filter(Boolean)
      .slice(0, 10);
    const summary = (
      document.querySelector<HTMLElement>(".summary.module blockquote")?.innerText || ""
    )
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 500);

    // Read directly from live DOM (not detached clones!) so paragraph breaks are preserved
    // and AO3 author's notes (.notes / .end.notes) and .landmark headings are excluded cleanly.
    let chapterBodies = Array.from(
      document.querySelectorAll<HTMLElement>('#chapters .userstuff[role="article"]'),
    );
    if (chapterBodies.length === 0) {
      chapterBodies = Array.from(
        document.querySelectorAll<HTMLElement>("#chapters > .userstuff"),
      );
    }

    const extractedChapters: Array<{ title: string; text: string }> = [];
    chapterBodies.forEach((el, idx) => {
      const chHead = (
        el.closest(".chapter")?.querySelector<HTMLElement>("h3.title")?.innerText || ""
      )
        .replace(/\s+/g, " ")
        .trim();
      const blocks = Array.from(el.querySelectorAll<HTMLElement>("p, blockquote, h2, h3, h4, li"))
        .filter(
          (node) =>
            !node.closest(".notes, .end.notes, .landmark") && !node.classList.contains("landmark"),
        )
        .map((node) => (node.innerText || "").trim())
        .filter(Boolean);
      const text = blocks.length > 0 ? blocks.join("\n\n") : (el.innerText || "").trim();
      if (text) {
        extractedChapters.push({
          title: chHead || `Chapter ${idx + 1}`,
          text,
        });
      }
    });

    if (extractedChapters.length > 0) {
      chapters = extractedChapters;
      const meta: string[] = [];
      if (title) meta.push(`Title: ${title}`);
      if (author) meta.push(`Author: ${author}`);
      if (fandoms.length > 0) meta.push(`Fandom: ${fandoms.join(", ")}`);
      if (ao3Tags.length > 0) meta.push(`Tags: ${ao3Tags.join(", ")}`);
      if (summary) meta.push(`Summary: ${summary}`);
      const body = extractedChapters
        .map((ch) => (extractedChapters.length > 1 ? `${ch.title}\n\n${ch.text}` : ch.text))
        .join("\n\n");
      rawText = `${meta.length > 0 ? `${meta.join("\n")}\n\n` : ""}${body}`;
    }

    const descParts: string[] = [];
    if (fandoms.length > 0) descParts.push(`Fandom: ${fandoms.join(", ")}`);
    if (author) descParts.push(`By ${author}`);
    if (summary) descParts.push(summary);
    if (title) {
      characterCard = {
        name: title.slice(0, 80),
        ...(descParts.length > 0 ? { description: descParts.join(" · ").slice(0, 850) } : {}),
        ...(summary ? { scenario: summary } : {}),
        ...(ao3Tags.length > 0 ? { tags: ao3Tags } : {}),
      };
    }
  } else if (/wattpad\.com$/i.test(host)) {
    author =
      document.querySelector<HTMLElement>('.author-info__username, a[href*="/user/"]')?.innerText?.trim() ||
      undefined;
    const wpTags = Array.from(document.querySelectorAll<HTMLElement>(".tag-items a"))
      .map((a) => (a.innerText || "").trim())
      .filter(Boolean)
      .slice(0, 10);
    const paragraphs = Array.from(
      document.querySelectorAll<HTMLElement>("pre p, .panel-reading p, [data-p-id]"),
    );
    const body = paragraphs
      .map((p) => p.innerText.trim())
      .filter((t) => t.length > 0)
      .join("\n\n");
    const meta: string[] = [];
    if (title) meta.push(`Title: ${title}`);
    if (author) meta.push(`Author: ${author}`);
    if (wpTags.length > 0) meta.push(`Tags: ${wpTags.join(", ")}`);
    rawText = body ? `${meta.length > 0 ? `${meta.join("\n")}\n\n` : ""}${body}` : "";
    if (title && (wpTags.length > 0 || author)) {
      characterCard = {
        name: title.slice(0, 80),
        ...(author ? { description: `By ${author}` } : {}),
        ...(wpTags.length > 0 ? { tags: wpTags } : {}),
      };
    }
  } else if (/royalroad\.com$/i.test(host)) {
    const body = document.querySelector<HTMLElement>(".chapter-inner.chapter-content, .chapter-content");
    if (body) rawText = body.innerText.trim();
  } else if (/fanfiction\.net$/i.test(host)) {
    const body = document.querySelector<HTMLElement>("#storytext, .storytext");
    if (body) rawText = body.innerText.trim();
  } else if (/substack\.com$/i.test(host) || document.querySelector(".available-content .body.markup")) {
    const body = document.querySelector<HTMLElement>(".available-content .body.markup, .body.markup");
    if (body) rawText = body.innerText.trim();
  }

  if (!rawText && isChatSite) {
    const findSpeakerLabel = (el: HTMLElement): string | null => {
      const explicit =
        el.getAttribute("data-author") ||
        el.getAttribute("data-sender") ||
        el.getAttribute("data-character") ||
        el.closest<HTMLElement>("[data-author],[data-sender],[data-role]")?.getAttribute("data-author") ||
        el.closest<HTMLElement>("[data-author],[data-sender],[data-role]")?.getAttribute("data-sender");
      if (explicit && explicit.trim()) return explicit.trim().slice(0, 40);

      const wrapper =
        el.closest<HTMLElement>(
          '[data-testid*="turn" i], [data-testid*="message" i], [class*="turn" i], [class*="message" i], li, article',
        ) || el.parentElement;
      if (wrapper) {
        const nameEl = wrapper.querySelector<HTMLElement>(
          '[data-testid*="author" i], [data-testid*="sender" i], [data-testid*="name" i], [class*="author" i], [class*="sender" i], [class*="username" i], [class*="char-name" i], header span, strong',
        );
        const label = nameEl && !el.contains(nameEl) ? (nameEl.innerText || "").trim() : "";
        if (label && label.length >= 1 && label.length <= 40 && !label.includes("\n")) {
          return label;
        }
        const roleAttr = (
          el.getAttribute("data-role") ||
          wrapper.getAttribute("data-role") ||
          wrapper.getAttribute("data-testid") ||
          wrapper.className ||
          ""
        ).toLowerCase();
        if (/\b(user|human|self|outgoing)\b/.test(roleAttr)) return "You";
        if (/\b(assistant|bot|char|character|ai|incoming)\b/.test(roleAttr)) {
          return title.split(/[|\-—]/)[0].trim().slice(0, 40) || "Character";
        }
      }
      return null;
    };

    const selectors = [
      '[data-testid*="message" i]',
      '[class*="message-content" i]',
      '[class*="chat-message" i]',
      '[class*="bubble" i]',
      "article",
      'main [dir="auto"]',
    ];
    let formattedTurns: string[] = [];
    for (const sel of selectors) {
      const found = Array.from(document.querySelectorAll<HTMLElement>(sel)).filter(
        (el) => !el.closest("nav,header,footer,aside,form") && el.innerText.trim().length > 2,
      );
      const dedup = found.filter((el) => !found.some((other) => other !== el && other.contains(el)));
      if (dedup.length >= 2) {
        formattedTurns = dedup.map((el) => {
          const text = el.innerText.trim();
          // Preserve existing "Name: ..." prefix if already inside the bubble.
          if (/^[A-Za-z0-9 _.'-]{1,32}:\s+/.test(text)) return text;
          const speaker = findSpeakerLabel(el);
          return speaker ? `${speaker}: ${text}` : text;
        });
        break;
      }
    }
    rawText = formattedTurns.join("\n\n");

    const charName = title.split(/[|\-—]/)[0].trim().slice(0, 80);
    const bioEl = document.querySelector<HTMLElement>(
      '[data-testid*="description" i], [data-testid*="bio" i], [class*="character-desc" i], [class*="bot-desc" i], [class*="intro" i]',
    );
    const bioText = (bioEl?.innerText || "").replace(/\s+/g, " ").trim().slice(0, 800);
    const firstTurn = formattedTurns[0]?.replace(/^[^:]{1,40}:\s*/, "").trim().slice(0, 500);
    if (charName && (bioText || firstTurn)) {
      characterCard = {
        name: charName,
        ...(bioText ? { description: bioText } : {}),
        ...(firstTurn ? { firstMessage: firstTurn } : {}),
      };
    }
  }

  if (!rawText) {
    const root =
      document.querySelector<HTMLElement>("article, main, [role='main']") || document.body;
    const paragraphs = Array.from(root.querySelectorAll<HTMLElement>("p, h2, h3, blockquote"))
      .filter((el) => !el.closest("nav,header,footer,aside,form"))
      .map((el) => el.innerText.trim())
      .filter((t) => t.length >= 16);
    rawText =
      paragraphs.length >= 2 ? paragraphs.join("\n\n") : (root.innerText || "").trim();
  }

  const clipped =
    rawText.length > maxChars
      ? clipMode === "tail"
        ? rawText.slice(-maxChars).trim()
        : rawText.slice(0, maxChars).trim()
      : rawText.trim();
  const wordMatches = clipped.match(/\S+/g);

  return {
    hostname: host,
    url,
    kind: isChatSite ? "chat" : "story",
    title: title || host,
    ...(author ? { author } : {}),
    ...(characterCard ? { characterCard } : {}),
    ...(chapters && chapters.length > 0 ? { chapters } : {}),
    ...(ao3EpubUrl ? { ao3EpubUrl } : {}),
    rawText: clipped,
    wordCount: wordMatches ? wordMatches.length : 0,
  };
}
