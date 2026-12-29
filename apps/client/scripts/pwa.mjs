import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import sharp from "sharp";

const out = "dist/";
const artwork = readFileSync(out + "peek.svg", "utf8").replace(
  /<svg[^>]*>/,
  '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="-40 -70 320 320"><rect x="-40" y="-70" width="320" height="320" fill="#39246A"/>',
);
const icons = [];
for (const size of [180, 192, 512]) {
  const src = "/icon-" + size + ".png";
  await sharp(Buffer.from(artwork))
    .resize(size)
    .png()
    .toFile(out + src.slice(1));
  icons.push({ src, sizes: size + "x" + size, type: "image/png" });
}
writeFileSync(
  out + "manifest.webmanifest",
  JSON.stringify({
    name: "KYRA · Undercover",
    short_name: "KYRA",
    id: "/",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#19152D",
    theme_color: "#19152D",
    icons,
  }),
);
const html = readFileSync(out + "index.html", "utf8").replace(
  "</head>",
  `<meta name="theme-color" content="#19152D">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="icon" href="/icon-192.png">
<link rel="apple-touch-icon" href="/icon-180.png">
<style>:focus-visible{outline:3px solid #68e5c0!important;outline-offset:3px}body{background:#19152D}input{min-width:0}</style></head>`,
);
writeFileSync(out + "index.html", html);
const files = readdirSync(out, { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile())
  .map((f) => f.parentPath.slice(out.length).replace(/^\//, "") + "/" + f.name)
  .map((f) => f.replace(/^\//, ""))
  .filter((f) =>
    /^(_expo\/static\/js\/web\/.*\.js|assets\/.*\.(ttf|png|woff2?)|icon-\d+\.png|index\.html|peek\.svg|manifest\.webmanifest)$/.test(
      f,
    ),
  )
  .sort();
if (
  !files.includes("index.html") ||
  !files.some((f) => f.includes("entry-")) ||
  !files.some((f) => f.endsWith(".ttf"))
)
  throw Error("Incomplete web export");
const template = readFileSync("scripts/worker.js", "utf8");
const hash = createHash("sha256").update(template);
for (const f of files) hash.update(f).update(readFileSync(out + f));
const names = files.map((f) => (f === "index.html" ? "/" : "/" + f));
writeFileSync(
  out + "sw.js",
  "const VERSION='kyra-shell-" +
    hash.digest("hex").slice(0, 20) +
    "';\nconst FILES=" +
    JSON.stringify(names) +
    ";\n" +
    template,
);
console.log("Offline shell:", names.length, "public resources");
