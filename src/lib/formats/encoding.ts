/**
 * 零依赖智能文本解码与二进制图片编码工具。
 * 复用 WebView / Node 原生 TextDecoder（支持 UTF-8 / UTF-16LE / UTF-16BE / GB18030）。
 */

export interface DecodedText {
  text: string;
  encoding: string;
  losslessUtf8: boolean;
}

function hasHighNullRatio(bytes: Uint8Array, offset: number): boolean {
  const sampleLen = Math.min(bytes.length, 4096);
  let nulls = 0;
  let total = 0;
  for (let i = offset; i < sampleLen; i += 2) {
    total++;
    if (bytes[i] === 0) nulls++;
  }
  return total >= 4 && nulls / total > 0.35;
}

export type SourceEncodingOption =
  | "auto"
  | "utf-8"
  | "gb18030"
  | "big5"
  | "utf-16le"
  | "utf-16be"
  | "windows-1252";

export const SOURCE_ENCODING_OPTIONS: { value: SourceEncodingOption; label: string }[] = [
  { value: "auto", label: "自动检测" },
  { value: "utf-8", label: "UTF-8" },
  { value: "gb18030", label: "GB18030 / GBK（简体中文）" },
  { value: "big5", label: "Big5（繁体中文）" },
  { value: "utf-16le", label: "UTF-16LE" },
  { value: "utf-16be", label: "UTF-16BE" },
  { value: "windows-1252", label: "Windows-1252 / Latin-1" },
];

const COMMON_SIMP_AND_SHARED = new Set(
  "的一是在不了有和人这中大为上个国我以要他时来用们生到作地于出就分对成会可主发年动同工也能下过子说产种面而方后多定行学法所民得经十三之进着等部度家电力里如水化高自二理起小物现实加量都两体制机当使点从业本去把性好应开它合还因由其些然前外天政四日那社义事平形相全表间样与关各重新线内数正心反你明看原又么利比或但质气第向道命此变条只没结解问意建月公无系军很情者最立代想已通并提直题党程展五果料象员革位入常文总次品式活设及管特件长求老头基资边流路级少图山统接知较将组见计别她手角期根论运农指几九区强放决西被干做必战先回则任取据处队南给色光门即保治北造百规热领七海口东导器压志世金增争济阶油思术极交受联什认六共权收证改清己美再采转更单风切打白教速花带安场身车例真务具万每目至达走积示议声报斗完类八离华名确才科张信马节话米整空元况今集温传土许步群广石记需段研界拉林律叫且究观越织装影算低持音众书布复容儿须际商非验连断深难近矿千周委素技备半办青省列习响约支般史感劳便团往酸历市克何除消构府称太准精值号率族维划选标写存候毛亲快效斯院查江型眼王按格养易置派层片始却专状育厂京识适属圆包火住调满县局照参红细引听该铁价严".split(
    "",
  ),
);

const COMMON_TRAD_AND_SHARED = new Set(
  "的一是在不了有和人這中大為上個國我以要他時來用們生到作地於出就分對成會可主發年動同工也能下過子說產種面而方後多定行學法所民得經十三之進著等部度家電力裡如水化高自二理起小物現實加量都兩體制機當使點從業本去把性好應開它合還因由其些然前外天政四日那社義事平形相全表間樣與關各重新線內數正心反你明看原又麼利比或但質氣第向道命此變條只沒結解問意建月公無系軍很情者最立代想已通並提直題黨程展五果料象員革位入常文總次品式活設及管特件長求老頭基資邊流路級少圖山統接知較將組見計別她手角期根論運農指幾九區強放決西被乾做必戰先回則任取據處隊南給色光門即保治北造百規熱領七海口東導器壓志世金增爭濟階油思術極交受聯什認六共權收證改清己美再採轉更單風切打白教速花帶安場身車例真務具萬每目至達走積示議聲報鬥完類八離華名確才科張信馬節話米整空元況今集溫傳土許步群廣石記需段研界拉林律叫且究觀越織裝影算低持音眾書布復容兒須際商非驗連斷深難近礦千周委素技備半辦青省列習響約支般史感勞便團往酸歷市克何除消構府稱太準精值號率族維劃選標寫存候毛親快效斯院查江型眼王按格養易置派層片始卻專狀育廠京識屬圓包火住調滿縣局照參紅細引聽該鐵價嚴章小說".split(
    "",
  ),
);

const CJK_PUNCT = new Set("，。！？；：、“”‘’（）《》【】—…·、".split(""));

function scoreChineseDecoded(text: string, commonSet: Set<string>): number {
  let score = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\uFFFD") {
      score -= 20;
      continue;
    }
    const code = ch.charCodeAt(0);
    if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) {
      score -= 10;
      continue;
    }
    if (code >= 0xe000 && code <= 0xf8ff) {
      score -= 8;
      continue;
    }
    if (commonSet.has(ch)) {
      score += 5;
    } else if (CJK_PUNCT.has(ch)) {
      score += 4;
    } else if (code >= 0x4e00 && code <= 0x9fff) {
      score += 1;
    } else if (code >= 0x3000 && code <= 0x303f) {
      score += 2;
    } else if (code >= 0x20 && code <= 0x7e) {
      score += 0.5;
    } else if (code > 0x0080 && code < 0x2000) {
      score -= 1;
    }
  }
  return score;
}

/** 鉴别 GB18030（简体/GBK）与 Big5（繁体）编码 */
function detectChineseLegacyEncoding(bytes: Uint8Array): DecodedText {
  const sample = bytes.length > 16384 ? bytes.subarray(0, 16384) : bytes;
  let gbScore = -Infinity;
  let big5Score = -Infinity;

  try {
    const gbSample = new TextDecoder("gb18030", { fatal: false }).decode(sample);
    gbScore = scoreChineseDecoded(gbSample, COMMON_SIMP_AND_SHARED);
  } catch {
    /* ignore */
  }
  try {
    const big5Sample = new TextDecoder("big5", { fatal: false }).decode(sample);
    big5Score = scoreChineseDecoded(big5Sample, COMMON_TRAD_AND_SHARED);
  } catch {
    /* ignore */
  }

  // 若样本字节同时被 Big5 严格解码零替换符，且高频繁体汉字得分显著优于 GB18030，则判定为 Big5
  if (big5Score > gbScore + 12) {
    try {
      const text = new TextDecoder("big5", { fatal: false }).decode(bytes);
      return { text, encoding: "Big5", losslessUtf8: false };
    } catch {
      /* fallback GB18030 */
    }
  }

  try {
    const text = new TextDecoder("gb18030", { fatal: false }).decode(bytes);
    return { text, encoding: "GB18030", losslessUtf8: false };
  } catch {
    const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    return { text, encoding: "UTF-8", losslessUtf8: false };
  }
}

/** 智能识别 UTF-8 / UTF-16LE / UTF-16BE / GB18030 / Big5 编码 */
export function decodeSmartText(bytes: Uint8Array): DecodedText {
  if (bytes.length === 0) {
    return { text: "", encoding: "UTF-8", losslessUtf8: true };
  }

  // 1. BOM 检测
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return {
      text: new TextDecoder("utf-8").decode(bytes.subarray(3)),
      encoding: "UTF-8",
      losslessUtf8: true,
    };
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return {
      text: new TextDecoder("utf-16le").decode(bytes.subarray(2)),
      encoding: "UTF-16LE",
      losslessUtf8: false,
    };
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return {
      text: new TextDecoder("utf-16be").decode(bytes.subarray(2)),
      encoding: "UTF-16BE",
      losslessUtf8: false,
    };
  }

  // 2. 严格 UTF-8 解码
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return { text, encoding: "UTF-8", losslessUtf8: true };
  } catch {
    /* 继续探测 */
  }

  // 3. 无 BOM UTF-16 启发式检测
  if (bytes.length >= 8 && bytes.length % 2 === 0) {
    const oddNull = hasHighNullRatio(bytes, 1);
    const evenNull = hasHighNullRatio(bytes, 0);
    if (oddNull && !evenNull) {
      return {
        text: new TextDecoder("utf-16le").decode(bytes),
        encoding: "UTF-16LE",
        losslessUtf8: false,
      };
    }
    if (evenNull && !oddNull) {
      return {
        text: new TextDecoder("utf-16be").decode(bytes),
        encoding: "UTF-16BE",
        losslessUtf8: false,
      };
    }
  }

  // 4. 中文老文档/网文最常见的 GB18030（超集覆盖 GBK/GB2312）与繁体 Big5 打分鉴别
  return detectChineseLegacyEncoding(bytes);
}

/** 根据用户在界面上的手动编码选择或自动模式解码原始字节 */
export function decodeBytesWithChoice(
  bytes: Uint8Array,
  choice: SourceEncodingOption = "auto",
): DecodedText {
  if (choice === "auto") {
    return decodeSmartText(bytes);
  }
  const labelMap: Record<Exclude<SourceEncodingOption, "auto">, string> = {
    "utf-8": "UTF-8",
    gb18030: "GB18030",
    big5: "Big5",
    "utf-16le": "UTF-16LE",
    "utf-16be": "UTF-16BE",
    "windows-1252": "Windows-1252",
  };
  let input = bytes;
  if (choice === "utf-8" && bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    input = bytes.subarray(3);
  } else if (choice === "utf-16le" && bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    input = bytes.subarray(2);
  } else if (choice === "utf-16be" && bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    input = bytes.subarray(2);
  }
  const text = new TextDecoder(choice, { fatal: false }).decode(input);
  return {
    text,
    encoding: labelMap[choice],
    losslessUtf8: choice === "utf-8",
  };
}

/** 按指定编码标签解码字节数组（兼容常见电子书/XML 编码名） */
export function decodeWithLabel(bytes: Uint8Array, label: string): string {
  const norm = label.trim().toLowerCase();
  const mapped =
    norm === "gbk" || norm === "gb2312" || norm === "cp936" || norm === "gb18030"
      ? "gb18030"
      : norm === "cp1252" || norm === "windows-1252" || norm === "latin1" || norm === "iso-8859-1"
        ? "windows-1252"
        : norm === "utf-16" || norm === "utf-16le"
          ? "utf-16le"
          : norm === "utf-16be"
            ? "utf-16be"
            : norm === "big5"
              ? "big5"
              : "utf-8";
  try {
    return new TextDecoder(mapped, { fatal: false }).decode(bytes);
  } catch {
    return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  }
}

/** 通过魔数识别光栅图片 MIME 类型 */
export function detectImageMime(bytes: Uint8Array, fallback = "image/jpeg"): string {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return "image/png";
  }
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38
  ) {
    return "image/gif";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return "image/bmp";
  }
  return fallback;
}

const B64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** 纯 JS RFC 4648 Base64 编码（零依赖，兼容浏览器与 Node，无参数栈溢出） */
export function bytesToBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i];
    const has1 = i + 1 < len;
    const has2 = i + 2 < len;
    const b1 = has1 ? bytes[i + 1] : 0;
    const b2 = has2 ? bytes[i + 2] : 0;
    const n = (b0 << 16) | (b1 << 8) | b2;
    parts.push(
      B64_CHARS[(n >>> 18) & 63],
      B64_CHARS[(n >>> 12) & 63],
      has1 ? B64_CHARS[(n >>> 6) & 63] : "=",
      has2 ? B64_CHARS[n & 63] : "=",
    );
  }
  return parts.join("");
}

/** 将光栅图片转为 Data URL 或可回收的 Blob URL */
export function bytesToDataUrl(bytes: Uint8Array, mime: string): string {
  return `data:${mime};base64,${bytesToBase64(bytes)}`;
}

export function bytesToObjectUrlOrDataUrl(
  bytes: Uint8Array,
  mime: string,
  blobUrls?: string[],
): string {
  if (
    blobUrls &&
    bytes.length > 64 * 1024 &&
    typeof URL !== "undefined" &&
    typeof URL.createObjectURL === "function" &&
    typeof Blob !== "undefined"
  ) {
    const url = URL.createObjectURL(new Blob([bytes.slice()], { type: mime }));
    blobUrls.push(url);
    return url;
  }
  return bytesToDataUrl(bytes, mime);
}
