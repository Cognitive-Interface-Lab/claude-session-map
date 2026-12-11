/**
 * Raw DEFLATE decoder (RFC 1951) for the mod sandbox, which has no zlib, no
 * DecompressionStream, no Node and no DOM. Input is raw DEFLATE data with no
 * zlib or gzip header. Bits are read least-significant first.
 */

// Length symbols 257..285: base length and extra-bit count (RFC 1951 section 3.2.5).
const LENGTH_BASE: readonly number[] = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_EXTRA: readonly number[] = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
// Distance symbols 0..29: base distance and extra-bit count.
const DIST_BASE: readonly number[] = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA: readonly number[] = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
// Order in which the code-length code lengths appear in a dynamic block header.
const CODE_LENGTH_ORDER: readonly number[] = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

function fail(reason: string): never {
  throw new Error(`inflate: ${reason}`);
}

/** Reads bits least-significant first, the way DEFLATE packs them. */
class BitReader {
  private readonly input: Uint8Array;
  private pos = 0;
  private bitBuf = 0;
  private bitCount = 0;

  constructor(input: Uint8Array) {
    this.input = input;
  }

  /** Reads n bits (0..16) as an unsigned integer; the first bit read is the least significant. */
  bits(n: number): number {
    while (this.bitCount < n) {
      this.bitBuf |= this.nextByte() << this.bitCount;
      this.bitCount += 8;
    }
    const value = this.bitBuf & ((1 << n) - 1);
    this.bitBuf >>>= n;
    this.bitCount -= n;
    return value;
  }

  /** Discards the unread bits of the current byte so the next read starts on a byte boundary. */
  alignToByte(): void {
    this.bitBuf = 0;
    this.bitCount = 0;
  }

  /** Reads one whole byte; only valid when byte-aligned. */
  nextByte(): number {
    if (this.pos >= this.input.length) fail("unexpected end of input");
    const byte = this.input[this.pos]!;
    this.pos += 1;
    return byte;
  }
}

/** Canonical Huffman table: how many codes have each length, and the symbols in code order. */
interface Huffman {
  counts: number[];
  symbols: number[];
}

/** Builds a canonical Huffman table from per-symbol code lengths (0 = symbol unused). */
function buildHuffman(lengths: readonly number[]): Huffman {
  const counts: number[] = new Array(16).fill(0);
  for (const len of lengths) counts[len] = counts[len]! + 1;

  let left = 1;
  for (let len = 1; len < 16; len++) {
    left = left * 2 - counts[len]!;
    if (left < 0) fail("over-subscribed Huffman code");
  }

  const offsets: number[] = new Array(16).fill(0);
  for (let len = 1; len < 15; len++) offsets[len + 1] = offsets[len]! + counts[len]!;

  const symbols: number[] = new Array(lengths.length).fill(0);
  lengths.forEach((len, sym) => {
    if (len === 0) return;
    symbols[offsets[len]!] = sym;
    offsets[len] = offsets[len]! + 1;
  });
  return { counts, symbols };
}

/** Decodes one Huffman symbol, reading the code one bit at a time, most-significant bit first. */
function decodeSymbol(reader: BitReader, table: Huffman): number {
  let code = 0;
  let first = 0;
  let index = 0;
  for (let len = 1; len < 16; len++) {
    code |= reader.bits(1);
    const count = table.counts[len]!;
    if (code - count < first) return table.symbols[index + (code - first)]!;
    index += count;
    first = (first + count) << 1;
    code <<= 1;
  }
  return fail("invalid Huffman code");
}

/** Fixed Huffman tables defined by RFC 1951 section 3.2.6. */
function buildFixedTables(): { lit: Huffman; dist: Huffman } {
  const litLengths: number[] = [];
  for (let sym = 0; sym < 288; sym++) {
    litLengths.push(sym < 144 ? 8 : sym < 256 ? 9 : sym < 280 ? 7 : 8);
  }
  return {
    lit: buildHuffman(litLengths),
    dist: buildHuffman(new Array(30).fill(5)),
  };
}

/** Reads the header of a dynamic Huffman block and returns its literal/length and distance tables. */
function readDynamicTables(reader: BitReader): { lit: Huffman; dist: Huffman } {
  const hlit = reader.bits(5) + 257;
  const hdist = reader.bits(5) + 1;
  const hclen = reader.bits(4) + 4;
  if (hlit > 286 || hdist > 30) fail("bad dynamic block counts");

  // First, the code-length code: 19 three-bit lengths in a permuted order.
  const clLengths: number[] = new Array(19).fill(0);
  for (let i = 0; i < hclen; i++) clLengths[CODE_LENGTH_ORDER[i]!] = reader.bits(3);
  const clTable = buildHuffman(clLengths);

  // Then the literal/length and distance code lengths, run-length coded.
  const total = hlit + hdist;
  const lengths: number[] = [];
  while (lengths.length < total) {
    const sym = decodeSymbol(reader, clTable);
    if (sym < 16) {
      lengths.push(sym);
      continue;
    }
    let value = 0;
    let repeat: number;
    if (sym === 16) {
      if (lengths.length === 0) fail("repeat code with no previous length");
      value = lengths[lengths.length - 1]!;
      repeat = 3 + reader.bits(2);
    } else if (sym === 17) {
      repeat = 3 + reader.bits(3);
    } else {
      repeat = 11 + reader.bits(7);
    }
    if (lengths.length + repeat > total) fail("code lengths overflow the block header");
    for (let i = 0; i < repeat; i++) lengths.push(value);
  }
  if (lengths[256] === 0) fail("missing end-of-block code");

  return {
    lit: buildHuffman(lengths.slice(0, hlit)),
    dist: buildHuffman(lengths.slice(hlit)),
  };
}

/** Growable output buffer. It doubles when full and supports back-references that overlap. */
class OutBuf {
  private buf: Uint8Array;
  private len = 0;

  constructor(capacity: number) {
    this.buf = new Uint8Array(Math.max(1, capacity));
  }

  private reserve(extra: number): void {
    if (this.len + extra <= this.buf.length) return;
    let cap = this.buf.length * 2;
    while (cap < this.len + extra) cap *= 2;
    const grown = new Uint8Array(cap);
    grown.set(this.buf.subarray(0, this.len));
    this.buf = grown;
  }

  push(byte: number): void {
    this.reserve(1);
    this.buf[this.len] = byte;
    this.len += 1;
  }

  /** Copies `length` bytes starting `distance` bytes back. Byte by byte, so overlap repeats the pattern. */
  copyMatch(distance: number, length: number): void {
    if (distance > this.len) fail("distance reaches before the start of the output");
    this.reserve(length);
    for (let i = 0; i < length; i++) {
      this.buf[this.len] = this.buf[this.len - distance]!;
      this.len += 1;
    }
  }

  result(): Uint8Array {
    return this.buf.slice(0, this.len);
  }
}

/** Stored block (type 0): byte-aligned LEN and its one's complement NLEN, then raw bytes. */
function copyStored(reader: BitReader, out: OutBuf): void {
  reader.alignToByte();
  const lenLo = reader.nextByte();
  const lenHi = reader.nextByte();
  const nlenLo = reader.nextByte();
  const nlenHi = reader.nextByte();
  const len = lenLo | (lenHi << 8);
  const nlen = nlenLo | (nlenHi << 8);
  if ((len ^ nlen) !== 0xffff) fail("stored block LEN/NLEN mismatch");
  for (let i = 0; i < len; i++) out.push(reader.nextByte());
}

/** Decodes literal/length and distance symbols until the end-of-block code (type 1 or 2 data). */
function inflateCodes(reader: BitReader, out: OutBuf, lit: Huffman, dist: Huffman): void {
  for (;;) {
    const sym = decodeSymbol(reader, lit);
    if (sym < 256) {
      out.push(sym);
      continue;
    }
    if (sym === 256) return;

    const li = sym - 257;
    if (li >= LENGTH_BASE.length) fail("invalid length code");
    const length = LENGTH_BASE[li]! + reader.bits(LENGTH_EXTRA[li]!);

    const ds = decodeSymbol(reader, dist);
    if (ds >= DIST_BASE.length) fail("invalid distance code");
    const distance = DIST_BASE[ds]! + reader.bits(DIST_EXTRA[ds]!);

    out.copyMatch(distance, length);
  }
}

/** Decodes raw DEFLATE data (RFC 1951, no zlib or gzip header). Throws an Error whose message starts with "inflate:" on invalid input. */
export function inflateRaw(data: Uint8Array): Uint8Array {
  const reader = new BitReader(data);
  const out = new OutBuf(data.length * 4);
  let isFinal = false;
  while (!isFinal) {
    isFinal = reader.bits(1) === 1;
    const blockType = reader.bits(2);
    if (blockType === 0) {
      // Stored: uncompressed bytes.
      copyStored(reader, out);
    } else if (blockType === 1) {
      // Fixed Huffman: the built-in code tables.
      const fixed = buildFixedTables();
      inflateCodes(reader, out, fixed.lit, fixed.dist);
    } else if (blockType === 2) {
      // Dynamic Huffman: tables sent in the block header.
      const dynamic = readDynamicTables(reader);
      inflateCodes(reader, out, dynamic.lit, dynamic.dist);
    } else {
      fail("invalid block type 3");
    }
  }
  return out.result();
}
