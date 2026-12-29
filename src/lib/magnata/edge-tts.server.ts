import crypto from "node:crypto";
import net from "node:net";
import tls from "node:tls";

/**
 * Voz do MAGNATA em tempo real = a MESMA voz aprovada por Paulo na
 * saudação (pt-BR-AntonioNeural, pitch -6Hz, rate +18% ≈ 1,2x).
 *
 * Causa do defeito do v15 (29/12/2026: "saudação é a voz que escolhi,
 * mas na hora de falar muda pra voz feia de robô"): a saudação é MP3
 * pré-gravado nessa voz brasileira, mas a resposta dinâmica usava o
 * Orpheus da Groq, modelo em INGLÊS (canopylabs/orpheus-v1-english,
 * voz troy) falando português. Aqui a resposta usa o mesmo serviço
 * gratuito que gerou a saudação (Microsoft Edge Read Aloud), sem
 * chave, sem cartão e sem custo. Se ele falhar, quem chama cai para
 * o Orpheus e, por último, para a voz reserva do aparelho COM aviso.
 *
 * O serviço exige o token Sec-MS-GEC v2 (mesmo algoritmo público da
 * biblioteca edge-tts): SHA-256 com prefixo fixo + CS64. A conexão é
 * WebSocket feita na mão sobre HTTPS para controlar os cabeçalhos
 * (Origin/User-Agent/Cookie) sem dependência nova no servidor.
 */

const TRUSTED_CLIENT_TOKEN = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";
const CHROMIUM_FULL_VERSION = "143.0.3650.75";
const HOST = "speech.platform.bing.com";

export const EDGE_TTS_VOICE = "pt-BR-AntonioNeural";
export const EDGE_TTS_MIME_TYPE = "audio/mpeg";

// ---------- Sec-MS-GEC v2 ----------

const MASK = 0xffffffff;
const SHA256_INITIAL = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
const SHA256_STATE = [0xfd9fbea2, 0x91243ce7, 0xbe499094, 0xcd2e1e0a, 0x6c006f49, 0x04bd35ab, 0xfeb0a7e4, 0x03effbd2];
const SHA256_SCHEDULE = [
  0xeb24bf9e, 0x1558691f, 0xa0c09ee2, 0x0cfa32ba, 0xa622ee8c, 0xd1dd9491, 0xc0dd25a0,
  0xf9e70ab6, 0xf0c31573, 0x7058ce4e, 0x7188e606, 0x00e5ab33, 0xd258b060, 0x72766564,
];
const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];
const SHA256_ADJUSTMENT = 0xc9dc06a7;
const SHA256_BLOCK_K = [...SHA256_K.slice(0, 14), SHA256_ADJUSTMENT, ...SHA256_K.slice(15)];
const SIGMA0_ADJUSTMENT = 0x059c0b80;
const SIGMA1_ADJUSTMENT = 0x000b92c0;
const CS64_COEFFICIENTS: Array<[number, number]> = [
  [0xe82e91b1, 0xb32700d0], [0x44de24c6, 0x88dff51d], [0x3beb65bc, 0x29514038],
  [0xc89c5933, 0xb328cbdf], [0x8d1ec211, 0xd405b4d5], [0x314ef5d5, 0x26e55f3c],
  [0xe92491b1, 0x607801c6], [0xf0a5b9d5, 0x82b2c1fb], [0x06064cf3, 0xfa51a3da],
  [0xda79fa60, 0x207cc464], [0xbed20560, 0x3c3c74f3], [0x89f9c9f8, 0xd2d14b61],
  [0x35fa38c6, 0xbb04a2c1], [0xcb49e3c6, 0xc5626167],
];
const CS64_FACTOR = 0x82893933;
const CS64_ADJUSTMENT0 = 0xf2f90b1a;
const CS64_ADJUSTMENT1 = 0x0b1a0000;

const u32 = (value: number) => value >>> 0;
const rol16 = (value: number) => u32((value << 16) | (value >>> 16));
const rotr = (value: number, bits: number) => u32((value >>> bits) | (value << (32 - bits)));
const sigma0 = (value: number) => u32(rotr(value, 7) ^ rotr(value, 18) ^ (value >>> 3));
const sigma1 = (value: number) => u32(rotr(value, 17) ^ rotr(value, 19) ^ (value >>> 10));

function sha256Rounds(state: number[], words: number[], firstRound = 0): number[] {
  let [a, b, c, d, e, f, g, h] = state;
  const constants = firstRound === 14 ? SHA256_BLOCK_K : SHA256_K;
  for (let i = firstRound; i < 64; i++) {
    const s1 = u32(rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25));
    const ch = u32(g ^ (e & (f ^ g)));
    const t1 = u32(h + s1 + ch + constants[i] + words[i]);
    const s0 = u32(rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22));
    const maj = u32((a & b) | (c & (a | b)));
    const t2 = u32(s0 + maj);
    h = g; g = f; f = e; e = u32(d + t1); d = c; c = b; b = a; a = u32(t1 + t2);
  }
  return [a, b, c, d, e, f, g, h];
}

function expandSchedule(words: number[], firstWord = 16): void {
  for (let i = firstWord; i < 64; i++) {
    words.push(u32(sigma1(words[i - 2]) + words[i - 7] + sigma0(words[i - 15]) + words[i - 16]));
  }
}

function sha256Init(data: Buffer): number[] {
  const words: number[] = new Array(14).fill(0);
  words.push(data.readUIntBE(0, 3));
  words.push(data.readUInt32BE(3));
  for (let i = 16; i < 30; i++) {
    let value = SHA256_SCHEDULE[i - 16];
    if (i - 2 >= 14) {
      value += i === 16 ? u32(sigma1(words[i - 2]) ^ SIGMA1_ADJUSTMENT) : sigma1(words[i - 2]);
    }
    if (i - 7 >= 14) value += words[i - 7];
    if (i - 15 >= 14) {
      value += i === 29 ? u32(sigma0(words[i - 15]) ^ SIGMA0_ADJUSTMENT) : sigma0(words[i - 15]);
    }
    words.push(u32(value));
  }
  words.push(
    u32(sigma1(words[28]) + words[23] + sigma0(words[15]) + words[14] + SHA256_ADJUSTMENT - SHA256_K[14]),
  );
  expandSchedule(words, 31);
  const working = sha256Rounds(SHA256_STATE, words, 14);
  return SHA256_INITIAL.map((x, i) => u32(x + working[i]));
}

function sha256Digest(data: Buffer): Buffer {
  const length = 57 + data.length;
  const rest = data.subarray(7);
  const zeroCount = (55 - length) % 64 < 0 ? (55 - length) % 64 + 64 : (55 - length) % 64;
  const padded = Buffer.concat([
    rest,
    Buffer.from([0x80]),
    Buffer.alloc(zeroCount),
    (() => {
      const tail = Buffer.alloc(8);
      tail.writeBigUInt64BE(BigInt(length * 8));
      return tail;
    })(),
  ]);
  let state = sha256Init(data.subarray(0, 7));
  for (let offset = 0; offset < padded.length; offset += 64) {
    const words: number[] = [];
    for (let i = 0; i < 16; i++) words.push(padded.readUInt32BE(offset + i * 4));
    expandSchedule(words);
    const working = sha256Rounds(state, words);
    state = state.map((x, i) => u32(x + working[i]));
  }
  const out = Buffer.alloc(32);
  state.forEach((word, i) => out.writeUInt32BE(word, i * 4));
  return out;
}

function wordsLe4Even(data: Buffer): number[] {
  const padded = Buffer.concat([data, Buffer.alloc((4 - (data.length % 4)) % 4)]);
  const words: number[] = [];
  for (let i = 0; i < padded.length; i += 4) words.push(padded.readUInt32LE(i));
  if (words.length % 2) words.push(0);
  return words;
}

function cs64Digest(data: Buffer, digest: Buffer): [number, number] {
  const keyA = u32(digest.readUInt32LE(0) | 1);
  const keyB = u32(digest.readUInt32LE(4) | 1);
  const factors = [Math.imul(keyA, CS64_FACTOR) >>> 0, Math.imul(keyB, CS64_FACTOR) >>> 0];
  const terms = CS64_COEFFICIENTS.map(([coefficient], i) => Math.imul(coefficient, factors[i % 2]) >>> 0);
  const offsets = CS64_COEFFICIENTS.map(([, offset]) => offset);
  wordsLe4Even(Buffer.concat([Buffer.from([0]), data])).forEach((word, index) => {
    let term = Math.imul(word, index % 2 === 0 ? keyA : keyB) >>> 0;
    let offset = Math.imul(rol16(word), index % 2 === 0 ? 0xef0569fb : 0xc31713db) >>> 0;
    if (index === 0) {
      term = u32(term + Math.imul(CS64_ADJUSTMENT0, factors[0]));
      offset = u32(offset + CS64_ADJUSTMENT1);
    }
    terms.push(u32(term));
    offsets.push(u32(offset));
  });
  let swapAcc = 0;
  let swapLast = 0;
  let state = 0;
  let acc = 0;
  for (let index = 0; index < terms.length; index += 2) {
    const x = terms[index];
    const y = terms[index + 1];
    let t = rol16(u32(offsets[index] + x));
    let q = Math.imul(t, 0x76f50f34) >>> 0;
    swapAcc = u32(swapAcc + u32(Math.imul(rol16(q), 0xc3efea97) + q));
    t = rol16(u32(offsets[index + 1] + y));
    q = Math.imul(t, 0x1881ce3c) >>> 0;
    swapLast = u32(Math.imul(rol16(q), 0x35bd1ec9) + q);
    swapAcc = u32(swapAcc + swapLast);
    state = u32(Math.imul(state, keyA) + x);
    state = Math.imul(rol16(state), 0xcf98b111) >>> 0;
    state = Math.imul(rol16(state), 0x87085b9f) >>> 0;
    state = Math.imul(rol16(state), 0x12ceb96d) >>> 0;
    state = Math.imul(rol16(state), 0x257e1d83) >>> 0;
    acc = u32(acc + state);
    t = u32(Math.imul(state, keyB) + y);
    t = Math.imul(rol16(t), 0xa27416f5) >>> 0;
    t = Math.imul(rol16(t), 0xd38396ff) >>> 0;
    state = Math.imul(rol16(u32(Math.imul(rol16(t), 0x7c932b89))), 0xbfa49f69) >>> 0;
    acc = u32(acc + state);
  }
  return [u32(swapLast ^ state), u32(swapAcc ^ acc)];
}

/** Token Sec-MS-GEC v2 (janela de 5 minutos, relógio do servidor). */
export function generateSecMsGec(nowMs = Date.now()): string {
  let ticks = nowMs / 1000 + 11644473600;
  ticks -= ticks % 300;
  ticks *= 1e7;
  const data = Buffer.from(`${ticks.toFixed(0)}${TRUSTED_CLIENT_TOKEN}`, "ascii");
  const digest = sha256Digest(data);
  const [low, high] = cs64Digest(data, digest);
  const cs64 = Buffer.alloc(8);
  cs64.writeUInt32LE(low, 0);
  cs64.writeUInt32LE(high, 4);
  return `${cs64.toString("hex").toUpperCase()}-${digest.toString("hex").toUpperCase()}`;
}

// ---------- WebSocket mínimo sobre HTTPS ----------

function connectSocket(): Promise<tls.TLSSocket> {
  const proxyUrl = process.env.https_proxy || process.env.HTTPS_PROXY;
  if (!proxyUrl) {
    return Promise.resolve(tls.connect({ host: HOST, port: 443, servername: HOST }));
  }
  // Ambiente de teste atrás de proxy (na Vercel não há proxy: direto).
  return new Promise((resolve, reject) => {
    const proxy = new URL(proxyUrl);
    const plain = net.connect(Number(proxy.port || 3128), proxy.hostname, () => {
      const auth = proxy.username
        ? `Proxy-Authorization: Basic ${Buffer.from(
            `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`,
          ).toString("base64")}\r\n`
        : "";
      plain.write(`CONNECT ${HOST}:443 HTTP/1.1\r\nHost: ${HOST}:443\r\n${auth}\r\n`);
    });
    let header = Buffer.alloc(0);
    const onData = (chunk: Buffer) => {
      header = Buffer.concat([header, chunk]);
      const end = header.indexOf("\r\n\r\n");
      if (end < 0) return;
      plain.removeListener("data", onData);
      if (!header.subarray(0, end).toString("latin1").includes(" 200")) {
        plain.destroy();
        reject(new Error("edge-tts-proxy"));
        return;
      }
      const secure = tls.connect({ socket: plain, servername: HOST });
      const rest = header.subarray(end + 4);
      if (rest.length) secure.unshift(rest);
      resolve(secure);
    };
    plain.on("data", onData);
    plain.on("error", reject);
  });
}

function encodeFrame(opcode: number, payload: Buffer): Buffer {
  const mask = crypto.randomBytes(4);
  const length = payload.length;
  let header: Buffer;
  if (length < 126) {
    header = Buffer.from([0x80 | opcode, 0x80 | length]);
  } else if (length < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 0x80 | 126;
    header.writeUInt16BE(length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 0x80 | 127;
    header.writeBigUInt64BE(BigInt(length), 2);
  }
  const masked = Buffer.from(payload);
  for (let i = 0; i < masked.length; i++) masked[i] ^= mask[i % 4];
  return Buffer.concat([header, mask, masked]);
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Sintetiza um trecho na voz aprovada e devolve o MP3.
 * Lança erro curto ("edge-tts-...") em qualquer falha — quem chama
 * decide a reserva e avisa, nunca finge que falou.
 */
export async function synthesizeEdgeTts(text: string, timeoutMs = 8_000): Promise<Buffer> {
  const voice = process.env.MAGNATA_EDGE_VOICE?.trim() || EDGE_TTS_VOICE;
  const connectionId = crypto.randomUUID().replace(/-/g, "");
  const path =
    `/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken=${TRUSTED_CLIENT_TOKEN}` +
    `&ConnectionId=${connectionId}&Sec-MS-GEC=${generateSecMsGec()}` +
    `&Sec-MS-GEC-Version=2-${CHROMIUM_FULL_VERSION}`;
  const socket = await connectSocket();
  return new Promise<Buffer>((resolve, reject) => {
    const audioChunks: Buffer[] = [];
    let buffer = Buffer.alloc(0);
    let upgraded = false;
    let settled = false;
    const finish = (error: Error | null, audio?: Buffer) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { socket.destroy(); } catch { /* já fechado */ }
      if (error) reject(error);
      else resolve(audio ?? Buffer.alloc(0));
    };
    const timer = setTimeout(() => finish(new Error("edge-tts-timeout")), timeoutMs);
    socket.on("error", () => finish(new Error("edge-tts-rede")));
    socket.on("close", () => {
      if (!settled) {
        if (audioChunks.length) finish(null, Buffer.concat(audioChunks));
        else finish(new Error("edge-tts-fechou-sem-audio"));
      }
    });
    socket.on("secureConnect", () => {
      const key = crypto.randomBytes(16).toString("base64");
      const muid = crypto.randomBytes(16).toString("hex").toUpperCase();
      socket.write(
        `GET ${path} HTTP/1.1\r\n` +
          `Host: ${HOST}\r\n` +
          "Upgrade: websocket\r\nConnection: Upgrade\r\n" +
          `Sec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n` +
          "Pragma: no-cache\r\nCache-Control: no-cache\r\n" +
          "Origin: chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold\r\n" +
          `User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0\r\n` +
          "Accept-Encoding: gzip, deflate, br, zstd\r\nAccept-Language: en-US,en;q=0.9\r\n" +
          `Cookie: muid=${muid};\r\n\r\n`,
      );
    });
    const sendSpeech = () => {
      const timestamp = new Date().toISOString().replace(/\.\d+Z$/, ".000Z");
      socket.write(
        encodeFrame(
          0x1,
          Buffer.from(
            `X-Timestamp:${timestamp}\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n` +
              `{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"false"},"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}}`,
            "utf8",
          ),
        ),
      );
      const ssml =
        `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='pt-BR'>` +
        `<voice name='${voice}'><prosody pitch='-6Hz' rate='+18%'>${escapeXml(text)}</prosody></voice></speak>`;
      socket.write(
        encodeFrame(
          0x1,
          Buffer.from(
            `X-RequestId:${crypto.randomUUID().replace(/-/g, "")}\r\n` +
              `Content-Type:application/ssml+xml\r\nX-Timestamp:${timestamp}Z\r\nPath:ssml\r\n\r\n${ssml}`,
            "utf8",
          ),
        ),
      );
    };
    let fragments: Buffer[] = [];
    let fragmentOpcode = 0;
    const handleMessage = (opcode: number, payload: Buffer) => {
      if (opcode === 0x9) {
        socket.write(encodeFrame(0xa, payload));
        return;
      }
      if (opcode === 0x8) {
        if (audioChunks.length) finish(null, Buffer.concat(audioChunks));
        else finish(new Error("edge-tts-fechou-sem-audio"));
        return;
      }
      if (opcode === 0x1) {
        if (payload.toString("utf8").includes("Path:turn.end")) {
          if (audioChunks.length) finish(null, Buffer.concat(audioChunks));
          else finish(new Error("edge-tts-sem-audio"));
        }
        return;
      }
      if (opcode === 0x2) {
        // Quadro binário: 2 bytes de tamanho do cabeçalho + cabeçalho + áudio.
        if (payload.length < 2) return;
        const headerLength = payload.readUInt16BE(0);
        const header = payload.subarray(2, 2 + headerLength).toString("utf8");
        if (header.includes("Path:audio")) audioChunks.push(payload.subarray(2 + headerLength));
      }
    };
    socket.on("data", (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (!upgraded) {
        const end = buffer.indexOf("\r\n\r\n");
        if (end < 0) return;
        const head = buffer.subarray(0, end).toString("latin1");
        if (!head.includes(" 101")) {
          finish(new Error(`edge-tts-http-${head.split(" ")[1] ?? "?"}`));
          return;
        }
        upgraded = true;
        buffer = buffer.subarray(end + 4);
        sendSpeech();
      }
      for (;;) {
        if (buffer.length < 2) return;
        const fin = (buffer[0] & 0x80) !== 0;
        const opcode = buffer[0] & 0x0f;
        const masked = (buffer[1] & 0x80) !== 0;
        let length = buffer[1] & 0x7f;
        let offset = 2;
        if (length === 126) {
          if (buffer.length < offset + 2) return;
          length = buffer.readUInt16BE(offset);
          offset += 2;
        } else if (length === 127) {
          if (buffer.length < offset + 8) return;
          length = Number(buffer.readBigUInt64BE(offset));
          offset += 8;
        }
        const maskLength = masked ? 4 : 0;
        if (buffer.length < offset + maskLength + length) return;
        let payload = buffer.subarray(offset + maskLength, offset + maskLength + length);
        if (masked) {
          const mask = buffer.subarray(offset, offset + 4);
          payload = Buffer.from(payload);
          for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
        }
        buffer = buffer.subarray(offset + maskLength + length);
        if (opcode === 0x0) {
          fragments.push(payload);
          if (fin) {
            handleMessage(fragmentOpcode, Buffer.concat(fragments));
            fragments = [];
          }
        } else if (!fin && (opcode === 0x1 || opcode === 0x2)) {
          fragmentOpcode = opcode;
          fragments = [payload];
        } else {
          handleMessage(opcode, payload);
        }
        if (settled) return;
      }
    });
  });
}
