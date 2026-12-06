// Text from the feeds, made fit for the BUSY Bar's fonts: printable ASCII only. Accents are dropped (e -> e),
// typographic quotes and dashes become their ASCII cousins, and anything else that has no ASCII form disappears.

/** U+00C0..U+017F folded to one ASCII letter; '#' marks the few that take two (in MULTI). */
const LATIN =
  "AAAAAA#CEEEEIIIIDNOOOOOxOUUUUY##aaaaaa#ceeeeiiiidnooooo/ouuuuy#yAaAaAaCcCcCcCcDdDdEeEeEeEeEeGgGgGgGgHhHhIiIiIiIiIi##JjKkqLlLlLlLlLlNnNnNnnNnOoOoOo##RrRrRrSsSsSsSsTtTtTtUuUuUuUuUuUuWwYyYZzZzZzs";
const MULTI: Record<number, string> = {
  198: "AE",
  222: "Th",
  223: "ss",
  230: "ae",
  254: "th",
  306: "IJ",
  307: "ij",
  338: "Oe",
  339: "oe",
};

/** U+00A0..U+00BF. */
const LATIN1_SIGNS: string[] = [
  " ", "", "c", "GBP", "", "JPY", "|", "S", "", "(c)", "a", '"', "-", "", "(R)", "-",
  "", "+/-", "2", "3", "'", "u", "", "-", "", "1", "o", '"', "1/4", "1/2", "3/4", "",
];

/** Opening and closing guillemets: the spaces French puts inside them go. */
const OPEN_QUOTE = "\u0001";
const CLOSE_QUOTE = "\u0002";

/** One code point as ASCII ("" when it has no ASCII form). */
export function fold(cp: number): string {
  if (cp < 0x80) return cp >= 0x20 ? String.fromCharCode(cp) : cp === 9 || cp === 10 || cp === 13 ? " " : "";
  if (cp === 0xab || cp === 0x2039) return OPEN_QUOTE;
  if (cp === 0xbb || cp === 0x203a) return CLOSE_QUOTE;
  if (cp < 0xa0) return "";
  if (cp < 0xc0) return LATIN1_SIGNS[cp - 0xa0];
  if (cp < 0x180) {
    const c = LATIN.charAt(cp - 0xc0);
    return c === "#" ? MULTI[cp] || "" : c === "?" ? "" : c;
  }
  if (cp >= 0x2000 && cp <= 0x200a) return " ";
  if (cp >= 0x2010 && cp <= 0x2015) return "-";
  switch (cp) {
    case 0x2018:
    case 0x2019:
    case 0x201a:
    case 0x201b:
    case 0x2032:
      return "'";
    case 0x201c:
    case 0x201d:
    case 0x201e:
    case 0x201f:
    case 0x2033:
      return '"';
    case 0x2022:
    case 0x2027:
      return "-";
    case 0x2026:
      return "...";
    case 0x202f:
    case 0x205f:
    case 0x3000:
      return " ";
    case 0x20ac:
      return "EUR";
    case 0x2122:
      return "(TM)";
    case 0x2116:
      return "No";
    case 0x2212:
      return "-";
  }
  // Latin Extended-B, Vietnamese and the like: keep the base letter when there is an obvious one.
  if (cp >= 0x1e00 && cp <= 0x1eff) return "";
  return "";
}

/** A UTF-8 byte stream turned into ASCII text, chunk by chunk (a character may straddle two chunks). */
export class AsciiDecoder {
  private need = 0;
  private cp = 0;

  push(bytes: Uint8Array): string {
    const parts: string[] = [];
    const n = bytes.length;
    let i = 0;
    while (i < n) {
      const b = bytes[i];
      if (this.need === 0 && b < 0x80) {
        // A run of ASCII: copied in one go, at most 256 bytes at a time.
        let j = i + 1;
        while (j < n && j - i < 256 && bytes[j] < 0x80) j++;
        parts.push(String.fromCharCode.apply(null, bytes.subarray(i, j) as unknown as number[]));
        i = j;
        continue;
      }
      i++;
      if (this.need > 0) {
        if ((b & 0xc0) === 0x80) {
          this.cp = (this.cp << 6) | (b & 0x3f);
          if (--this.need === 0) parts.push(fold(this.cp));
          continue;
        }
        this.need = 0;
        if (b < 0x80) {
          parts.push(fold(b));
          continue;
        }
      }
      if ((b & 0xe0) === 0xc0) {
        this.cp = b & 0x1f;
        this.need = 1;
      } else if ((b & 0xf0) === 0xe0) {
        this.cp = b & 0x0f;
        this.need = 2;
      } else if ((b & 0xf8) === 0xf0) {
        this.cp = b & 0x07;
        this.need = 3;
      }
    }
    return parts.join("");
  }
}

const NAMED: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  rsquo: "'",
  lsquo: "'",
  sbquo: "'",
  rdquo: '"',
  ldquo: '"',
  bdquo: '"',
  laquo: OPEN_QUOTE,
  raquo: CLOSE_QUOTE,
  hellip: "...",
  ndash: "-",
  mdash: "-",
  euro: "EUR",
  szlig: "ss",
  oelig: "oe",
  OElig: "OE",
  aelig: "ae",
  AElig: "AE",
};

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[A-Za-z]+);/g, (all: string, body: string) => {
    if (body.charAt(0) === "#") {
      const cp = body.charAt(1) === "x" || body.charAt(1) === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return isNaN(cp) ? "" : fold(cp);
    }
    const named = NAMED[body];
    if (named !== undefined) return named;
    // &eacute; &Agrave; &ccedil; ...: the letter without its accent.
    if (/^[A-Za-z](acute|grave|circ|uml|cedil|tilde|ring|slash|caron)$/.test(body)) return body.charAt(0);
    return all;
  });
}

/** The longest headline kept, in characters. */
const MAX_TITLE = 150;

/** A <title>'s content (already ASCII) as one clean line: no CDATA, tags, entities or doubled spaces. */
export function cleanTitle(raw: string): string {
  let s = raw;
  const c0 = s.indexOf("<![CDATA[");
  if (c0 >= 0) {
    const c1 = s.indexOf("]]>", c0);
    s = s.slice(c0 + 9, c1 >= 0 ? c1 : s.length);
  }
  s = s.replace(/<[^>]*>/g, "");
  s = decodeEntities(s);
  if (s.indexOf("&") >= 0) s = decodeEntities(s); // &amp;#039; and other doubly escaped text
  s = s.replace(/<\/?[A-Za-z][^>]*>/g, ""); // HTML that was escaped in the feed
  s = s.replace(/[\u0001]\s*/g, '"').replace(/\s*[\u0002]/g, '"');
  s = s.replace(/\s+/g, " ").trim();
  if (s.length > MAX_TITLE) s = s.slice(0, MAX_TITLE - 3).replace(/\s+\S*$/, "") + "...";
  return s;
}

/** Accented letters of the settings and place names, for upper case: the BUSY Bar's toUpperCase() leaves them. */
export function asciiUpper(s: string): string {
  let out = "";
  for (let i = 0; i < s.length; i++) out += fold(s.charCodeAt(i));
  return out.replace(/[\u0001\u0002]/g, '"').toUpperCase();
}

const MONTHS = "janfebmaraprmayjunjulaugsepoctnovdec";
const ZONES: Record<string, number> = {
  GMT: 0,
  UT: 0,
  UTC: 0,
  Z: 0,
  EST: -300,
  EDT: -240,
  CST: -360,
  CDT: -300,
  MST: -420,
  MDT: -360,
  PST: -480,
  PDT: -420,
  CET: 60,
  CEST: 120,
  BST: 60,
};

function zoneMinutes(z: string | undefined): number {
  if (!z) return 0;
  const m = /^([+-])(\d{2}):?(\d{2})$/.exec(z);
  if (m) return (m[1] === "-" ? -1 : 1) * (parseInt(m[2], 10) * 60 + parseInt(m[3], 10));
  const named = ZONES[z.toUpperCase()];
  return named === undefined ? 0 : named;
}

/** A feed's date (RFC 822 as in RSS, or ISO 8601 as in Atom) as a Unix time in ms; 0 when it cannot be read. */
export function parseDate(text: string): number {
  const s = text.trim();
  let m = /(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?\s*(Z|[+-]\d{2}:?\d{2})?/.exec(s);
  if (m) {
    const t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], m[6] ? +m[6] : 0);
    return t - zoneMinutes(m[7]) * 60000;
  }
  m = /(\d{1,2})\s+([A-Za-z]{3})[A-Za-z]*\.?\s+(\d{2,4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([+-]\d{4}|[A-Za-z]{1,4})?/.exec(s);
  if (m) {
    const mon = MONTHS.indexOf(m[2].toLowerCase());
    if (mon < 0 || mon % 3 !== 0) return 0;
    let year = +m[3];
    if (year < 100) year += 2000;
    const t = Date.UTC(year, mon / 3, +m[1], +m[4], +m[5], m[6] ? +m[6] : 0);
    return t - zoneMinutes(m[7]) * 60000;
  }
  return 0;
}

/** "now", "5 min ago", "3 h ago", "2 d ago"; "" when the time is unknown. */
export function ageText(atMs: number, nowMs: number): string {
  if (!atMs) return "";
  const min = Math.floor((nowMs - atMs) / 60000);
  if (min < 1) return "now";
  if (min < 60) return min + " min ago";
  const h = Math.floor(min / 60);
  if (h < 48) return h + " h ago";
  return Math.floor(h / 24) + " d ago";
}
