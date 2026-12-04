import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Ecosystem } from "./types.js";

const DATA_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "data");

function loadList(file: string): string[] {
  return JSON.parse(readFileSync(join(DATA_DIR, file), "utf8")) as string[];
}

export function normalizePython(name: string): string {
  return name.toLowerCase().replace(/[-_.]+/g, "-");
}

function normalize(name: string, ecosystem: Ecosystem): string {
  return ecosystem === "pypi" ? normalizePython(name) : name.toLowerCase();
}

const popular: Record<Ecosystem, string[]> = {
  npm: loadList("popular-npm.json"),
  pypi: loadList("popular-pypi.json").map(normalizePython),
};

const popularSet: Record<Ecosystem, Set<string>> = {
  npm: new Set(popular.npm),
  pypi: new Set(popular.pypi),
};

export const pythonStdlib = new Set(loadList("python-stdlib.json"));

export const PYTHON_IMPORT_TO_PACKAGE: Record<string, string> = {
  yaml: "pyyaml",
  cv2: "opencv-python",
  PIL: "pillow",
  sklearn: "scikit-learn",
  skimage: "scikit-image",
  bs4: "beautifulsoup4",
  dateutil: "python-dateutil",
  dotenv: "python-dotenv",
  jwt: "pyjwt",
  jose: "python-jose",
  attr: "attrs",
  magic: "python-magic",
  serial: "pyserial",
  Crypto: "pycryptodome",
  Cryptodome: "pycryptodomex",
  OpenSSL: "pyopenssl",
  MySQLdb: "mysqlclient",
  psycopg2: "psycopg2-binary",
  docx: "python-docx",
  pptx: "python-pptx",
  fitz: "pymupdf",
  git: "gitpython",
  gi: "pygobject",
  zmq: "pyzmq",
  usb: "pyusb",
  Levenshtein: "levenshtein",
  telegram: "python-telegram-bot",
  discord: "discord-py",
  slugify: "python-slugify",
  multipart: "python-multipart",
  socketio: "python-socketio",
  engineio: "python-engineio",
  win32api: "pywin32",
  win32con: "pywin32",
  pkg_resources: "setuptools",
  _pytest: "pytest",
  dns: "dnspython",
  nacl: "pynacl",
  faiss: "faiss-cpu",
  OpenGL: "pyopengl",
  wx: "wxpython",
  google: "google-api-core",
  azure: "azure-core",
  grpc: "grpcio",
  ldap: "python-ldap",
  Bio: "biopython",
  sentencepiece: "sentencepiece",
  tree_sitter: "tree-sitter",
  pydantic_settings: "pydantic-settings",
  mpl_toolkits: "matplotlib",
  umap: "umap-learn",
  kafka: "kafka-python",
  snowflake: "snowflake-connector-python",
  pymysql: "pymysql",
  websocket: "websocket-client",
  speech_recognition: "speechrecognition",
  playwright: "playwright",
};

export function isPopular(name: string, ecosystem: Ecosystem): boolean {
  return popularSet[ecosystem].has(normalize(name, ecosystem));
}

export function isPopularElsewhere(name: string, ecosystem: Ecosystem): Ecosystem | null {
  const other: Ecosystem = ecosystem === "npm" ? "pypi" : "npm";
  return isPopular(name, other) ? other : null;
}

export function editDistance(a: string, b: string): number {
  const rows = a.length + 1;
  const cols = b.length + 1;
  const d: number[][] = Array.from({ length: rows }, (_, i) => {
    const row = new Array<number>(cols).fill(0);
    row[0] = i;
    return row;
  });
  for (let j = 0; j < cols; j++) d[0][j] = j;
  for (let i = 1; i < rows; i++) {
    for (let j = 1; j < cols; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[a.length][b.length];
}

function allowedDistance(length: number): number {
  if (length <= 4) return 0;
  if (length <= 9) return 1;
  return 2;
}

function stripSeparators(name: string): string {
  return name.replace(/[-_.]/g, "");
}

export function closestPopular(name: string, ecosystem: Ecosystem): string | null {
  const target = normalize(name, ecosystem);
  if (popularSet[ecosystem].has(target)) return null;
  const limit = allowedDistance(target.length);
  const flat = stripSeparators(target);
  let best: string | null = null;
  let bestDistance = Infinity;

  for (const candidate of popular[ecosystem]) {
    if (stripSeparators(candidate) === flat) return candidate;
    if (limit === 0 || Math.abs(candidate.length - target.length) > limit) continue;
    const distance = editDistance(target, candidate);
    if (distance <= limit && distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best;
}

export function scopeLookalike(name: string): string | null {
  const match = name.match(/^@([^/]+)\/(.+)$/);
  if (!match || popularSet.npm.has(name)) return null;
  const [, scope, bare] = match;
  for (const candidate of popular.npm) {
    const other = candidate.match(/^@([^/]+)\/(.+)$/);
    if (!other || other[2] !== bare || other[1] === scope) continue;
    if (editDistance(scope, other[1]) <= 3) return candidate;
  }
  return null;
}

export function gluedFrom(name: string, ecosystem: Ecosystem): [string, string] | null {
  const target = normalize(name, ecosystem);
  if (popularSet[ecosystem].has(target)) return null;
  const parts = target.split(/[-_.]/).filter(Boolean);
  if (parts.length < 2) return null;
  const head = parts[0];
  const tail = parts.slice(1).join("-");
  if (!popularSet[ecosystem].has(head) || tail.length < 4) return null;
  for (const candidate of popular[ecosystem]) {
    if (candidate !== head && candidate !== tail && candidate.includes(tail)) return [head, candidate];
  }
  return null;
}
