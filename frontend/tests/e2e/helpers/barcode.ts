/**
 * Barcode modules for the fake camera. Both encoders return plain module
 * data — the fake camera draws it — so a spec renders the code it names
 * instead of shipping an image of it.
 */

const L_CODES = [
  "0001101",
  "0011001",
  "0010011",
  "0111101",
  "0100011",
  "0110001",
  "0101111",
  "0111011",
  "0110111",
  "0001011",
];
const G_CODES = [
  "0100111",
  "0110011",
  "0011011",
  "0100001",
  "0011101",
  "0111001",
  "0000101",
  "0010001",
  "0001001",
  "0010111",
];
const R_CODES = [
  "1110010",
  "1100110",
  "1101100",
  "1000010",
  "1011100",
  "1001110",
  "1010000",
  "1000100",
  "1001000",
  "1110100",
];
const PARITY = [
  "LLLLLL",
  "LLGLGG",
  "LLGGLG",
  "LLGGGL",
  "LGLLGG",
  "LGGLLG",
  "LGGGLL",
  "LGLGLG",
  "LGLGGL",
  "LGGLGL",
];

function ean13CheckDigit(first12: string): number {
  let sum = 0;
  for (let i = 0; i < 12; i++)
    sum += Number(first12[i]) * (i % 2 === 0 ? 1 : 3);
  return (10 - (sum % 10)) % 10;
}

/** The bars of an EAN-13 as a string of 0/1 modules (95 of them). */
export function ean13Modules(code: string): string {
  if (!/^\d{13}$/.test(code))
    throw new Error(`EAN-13 needs 13 digits: ${code}`);
  if (ean13CheckDigit(code.slice(0, 12)) !== Number(code[12])) {
    throw new Error(`EAN-13 check digit is wrong: ${code}`);
  }
  const parity = PARITY[Number(code[0])];
  let bars = "101";
  for (let i = 0; i < 6; i++) {
    const digit = Number(code[i + 1]);
    bars += parity[i] === "L" ? L_CODES[digit] : G_CODES[digit];
  }
  bars += "01010";
  for (let i = 7; i < 13; i++) bars += R_CODES[Number(code[i])];
  return bars + "101";
}

// --- QR: version 2, error correction L, byte mode (up to 32 bytes).
// One payload has eight drawings, one per mask, and the app's decoder cannot
// find some payloads in some of them, however clean the picture: LOC-LXMB
// read in no frame under the mask the standard's penalty score picks. A test
// shows a code the server named, so the camera takes all eight in turn.

const GF_EXP: number[] = [];
const GF_LOG: number[] = new Array(256).fill(0);
for (let i = 0, x = 1; i < 255; i++) {
  GF_EXP[i] = x;
  GF_LOG[x] = i;
  x <<= 1;
  if (x & 0x100) x ^= 0x11d;
}
const gfMul = (a: number, b: number) =>
  a === 0 || b === 0 ? 0 : GF_EXP[(GF_LOG[a] + GF_LOG[b]) % 255];

/** The error-correction codewords of `data` over the field `mul` works in. */
function reedSolomon(
  data: number[],
  ecLength: number,
  mul = gfMul,
  firstRoot = 1,
): number[] {
  let gen = [1];
  let root = firstRoot;
  for (let i = 0; i < ecLength; i++) {
    const next = new Array(gen.length + 1).fill(0);
    gen.forEach((c, j) => {
      next[j] ^= c;
      next[j + 1] ^= mul(c, root);
    });
    gen = next;
    root = mul(root, 2);
  }
  const rem = new Array(ecLength).fill(0);
  for (const byte of data) {
    const factor = byte ^ rem.shift();
    rem.push(0);
    gen.slice(1).forEach((c, j) => {
      rem[j] ^= mul(c, factor);
    });
  }
  return rem;
}

const QR_SIZE = 25;
const QR_DATA_CODEWORDS = 34;
const QR_EC_CODEWORDS = 10;

/** The 15 format bits for level L and `mask`: BCH-coded, then XOR-masked. */
function formatBitsL(mask: number): number {
  const data = (0b01 << 3) | mask; // level L is 01
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | (rem & 0x3ff)) ^ 0x5412;
}

const MASKS: Array<(r: number, c: number) => boolean> = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

/**
 * A QR code (version 2-L) drawn under each of the eight masks, as rows of
 * booleans; true is a dark module.
 */
export function qrDrawings(text: string): boolean[][][] {
  const bytes = Array.from(new TextEncoder().encode(text));
  if (bytes.length > 32) throw new Error("QR payload is limited to 32 bytes");

  let bits = "0100" + bytes.length.toString(2).padStart(8, "0");
  for (const b of bytes) bits += b.toString(2).padStart(8, "0");
  bits += "0".repeat(Math.min(4, QR_DATA_CODEWORDS * 8 - bits.length));
  bits += "0".repeat((8 - (bits.length % 8)) % 8);
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8)
    data.push(parseInt(bits.slice(i, i + 8), 2));
  for (let pad = 0; data.length < QR_DATA_CODEWORDS; pad++)
    data.push(pad % 2 === 0 ? 0xec : 0x11);
  const all = [...data, ...reedSolomon(data, QR_EC_CODEWORDS)];
  const stream =
    all.map((b) => b.toString(2).padStart(8, "0")).join("") + "0000000"; // 7 remainder bits

  const dark: boolean[][] = Array.from({ length: QR_SIZE }, () =>
    new Array(QR_SIZE).fill(false),
  );
  const reserved: boolean[][] = Array.from({ length: QR_SIZE }, () =>
    new Array(QR_SIZE).fill(false),
  );
  const set = (r: number, c: number, v: boolean) => {
    if (r < 0 || c < 0 || r >= QR_SIZE || c >= QR_SIZE) return;
    dark[r][c] = v;
    reserved[r][c] = true;
  };

  const finder = (r0: number, c0: number) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const ring = Math.max(Math.abs(r - 3), Math.abs(c - 3));
        set(r0 + r, c0 + c, r >= 0 && r <= 6 && c >= 0 && c <= 6 && ring !== 2);
      }
    }
  };
  finder(0, 0);
  finder(0, QR_SIZE - 7);
  finder(QR_SIZE - 7, 0);
  for (let r = -2; r <= 2; r++) {
    for (let c = -2; c <= 2; c++) {
      set(18 + r, 18 + c, Math.max(Math.abs(r), Math.abs(c)) !== 1);
    }
  }
  for (let i = 8; i < QR_SIZE - 8; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  set(QR_SIZE - 8, 8, true); // the always-dark module

  // Reserve the format areas before the data goes in; each mask writes its own
  // format bits there below.
  const formatCells: Array<[number, number, number]> = [];
  for (let i = 0; i < 15; i++) {
    // first copy: around the top-left finder
    if (i < 6) formatCells.push([i, 8, i]);
    else if (i < 8) formatCells.push([i + 1, 8, i]);
    else if (i === 8) formatCells.push([8, 7, i]);
    else formatCells.push([8, 14 - i, i]);
    // second copy: split between the other two finders
    if (i < 8) formatCells.push([8, QR_SIZE - 1 - i, i]);
    else formatCells.push([QR_SIZE - 15 + i, 8, i]);
  }
  for (const [r, c] of formatCells) set(r, c, false);

  let k = 0;
  let upward = true;
  for (let col = QR_SIZE - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (let n = 0; n < QR_SIZE; n++) {
      const r = upward ? QR_SIZE - 1 - n : n;
      for (const c of [col, col - 1]) {
        if (reserved[r][c]) continue;
        dark[r][c] = stream[k++] === "1";
      }
    }
    upward = !upward;
  }

  return MASKS.map((mask, index) => {
    const drawing = dark.map((row, r) =>
      row.map((v, c) => (!reserved[r][c] && mask(r, c) ? !v : v)),
    );
    const format = formatBitsL(index);
    for (const [r, c, i] of formatCells)
      drawing[r][c] = ((format >> i) & 1) === 1;
    return drawing;
  });
}

// --- GS1: the element strings a supplier prints. In both encoders `data` is
// the elements with ASCII 29 where a variable-length one is followed by
// another; each writes FNC1 there, and at the front to say the code is GS1.

const GS = "\x1d";

// Bar and space widths of Code 128's symbol values 0-106, six a symbol (the
// stop, 106, has seven).
const CODE128_WIDTHS = (
  "212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 " +
  "221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 " +
  "221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 " +
  "212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 " +
  "231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 " +
  "231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 " +
  "314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 " +
  "112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 " +
  "111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 " +
  "214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 " +
  "114131 311141 411131 211412 211214 211232 2331112"
).split(" ");

const CODE128 = { codeC: 99, codeB: 100, fnc1: 102, startC: 105, stop: 106 };

/**
 * The bars of a GS1-128 as a string of 0/1 modules. Code set C takes the pairs
 * of digits and B everything else, as a label printer does.
 */
export function gs1128Modules(data: string): string {
  const values = [CODE128.startC, CODE128.fnc1];
  let setC = true;
  for (let i = 0; i < data.length; ) {
    if (data[i] === GS) {
      values.push(CODE128.fnc1);
      i++;
    } else if (/^\d\d/.test(data.slice(i))) {
      if (!setC) values.push(CODE128.codeC);
      setC = true;
      values.push(Number(data.slice(i, i + 2)));
      i += 2;
    } else {
      if (setC) values.push(CODE128.codeB);
      setC = false;
      values.push(data.charCodeAt(i) - 32);
      i++;
    }
  }
  const check = values.reduce((sum, value, i) => sum + value * (i || 1), 0);
  values.push(check % 103, CODE128.stop);
  return values
    .flatMap((value) => [...CODE128_WIDTHS[value]])
    .map((width, i) => (i % 2 === 0 ? "1" : "0").repeat(Number(width)))
    .join("");
}

// DataMatrix, the one 22x22 size: 30 data and 20 error-correction codewords,
// which holds a GTIN, a lot and a date.
const DM_MAPPING = 20;
const DM_DATA_CODEWORDS = 30;
const DM_EC_CODEWORDS = 20;
const DM_FNC1 = 232;

/** Multiplication in DataMatrix's field, x^8 + x^5 + x^3 + x^2 + 1. */
function dmMul(a: number, b: number): number {
  let product = 0;
  for (; b > 0; b >>= 1) {
    if (b & 1) product ^= a;
    a = a & 0x80 ? (a << 1) ^ 0x12d : a << 1;
  }
  return product;
}

function dmCodewords(data: string): number[] {
  const words = [DM_FNC1];
  for (let i = 0; i < data.length; ) {
    if (data[i] === GS) {
      words.push(DM_FNC1);
      i++;
    } else if (/^\d\d/.test(data.slice(i))) {
      words.push(130 + Number(data.slice(i, i + 2)));
      i += 2;
    } else {
      words.push(data.charCodeAt(i) + 1);
      i++;
    }
  }
  if (words.length > DM_DATA_CODEWORDS)
    throw new Error(`Too long for a 22x22 DataMatrix: ${data}`);
  // The first pad is 129; the ones after it are scrambled by their position.
  for (let first = true; words.length < DM_DATA_CODEWORDS; first = false) {
    const pad = 129 + (((149 * (words.length + 1)) % 253) + 1);
    words.push(first ? 129 : pad > 254 ? pad - 254 : pad);
  }
  return [...words, ...reedSolomon(words, DM_EC_CODEWORDS, dmMul, 2)];
}

/**
 * Where each codeword's bits go (ISO/IEC 16022's placement): diagonal L-shaped
 * groups of eight, wrapped at the edges. Of the standard's corner cases a
 * 20x20 mapping meets only the first, and leaves no module over.
 */
function dmPlace(words: number[]): boolean[][] {
  const size = DM_MAPPING;
  const cells: Array<Array<boolean | undefined>> = Array.from(
    { length: size },
    () => new Array(size).fill(undefined),
  );
  const shape = [
    [-2, -2],
    [-2, -1],
    [-1, -2],
    [-1, -1],
    [-1, 0],
    [0, -2],
    [0, -1],
    [0, 0],
  ];
  // The group that straddles the bottom-left and top-right corners.
  const corner = [
    [size - 1, 0],
    [size - 1, 1],
    [size - 1, 2],
    [0, size - 2],
    [0, size - 1],
    [1, size - 1],
    [2, size - 1],
    [3, size - 1],
  ];
  let next = 0;
  const fill = (modules: number[][]) => {
    const word = words[next++];
    modules.forEach(([r, c], bit) => {
      cells[r][c] = ((word >> (7 - bit)) & 1) === 1;
    });
  };
  const wrap = 4 - ((size + 4) % 8);
  const place = (row: number, col: number) =>
    fill(
      shape.map(([dr, dc]) => {
        let r = row + dr;
        let c = col + dc;
        if (r < 0) {
          r += size;
          c += wrap;
        }
        if (c < 0) {
          c += size;
          r += wrap;
        }
        return [r, c];
      }),
    );
  let row = 4;
  let col = 0;
  do {
    if (row === size && col === 0) fill(corner);
    do {
      if (row < size && col >= 0 && cells[row][col] === undefined)
        place(row, col);
      row -= 2;
      col += 2;
    } while (row >= 0 && col < size);
    row += 1;
    col += 3;
    do {
      if (row >= 0 && col < size && cells[row][col] === undefined)
        place(row, col);
      row += 2;
      col -= 2;
    } while (row < size && col >= 0);
    row += 3;
    col += 1;
  } while (row < size || col < size);
  return cells.map((line) => line.map(Boolean));
}

/** A GS1 DataMatrix as rows of booleans; true is a dark module. */
export function gs1DataMatrixRows(data: string): boolean[][] {
  const mapping = dmPlace(dmCodewords(data));
  const size = DM_MAPPING + 2;
  return Array.from({ length: size }, (_, r) =>
    Array.from({ length: size }, (_, c) => {
      // The finder: solid down the left and along the bottom, dotted along
      // the other two edges.
      if (c === 0 || r === size - 1) return true;
      if (r === 0) return c % 2 === 0;
      if (c === size - 1) return r % 2 === 1;
      return mapping[r - 1][c - 1];
    }),
  );
}
