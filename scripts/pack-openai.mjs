// Packs the smaller plugin for the directory of ChatGPT and Codex, which
// takes no hooks: the connector and skills alone.
//   node scripts/pack-openai.mjs https://<Teamies>/mcp [folder]
// It asks that address how people sign in, writes the folder (dist/openai)
// and a ZIP beside it. Nothing is sent or published.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateRawSync } from "node:zlib";

const root = fileURLToPath(new URL("..", import.meta.url));
const [address, out = path.join(root, "dist", "openai")] = process.argv.slice(2);
if (!address) {
  console.error("Usage: node scripts/pack-openai.mjs https://<Teamies>/mcp [folder]");
  process.exit(1);
}

const read = (file) => JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));
const found = await fetch(
  new URL("/.well-known/oauth-authorization-server", address),
  { redirect: "error" },
);
if (!found.ok) throw new Error(`No sign-in found at ${address}: ${found.status}`);
const signIn = await found.json();

const { interface: shown, skills, hooks, ...about } = read("teamies/.codex-plugin/plugin.json");
const manifest = {
  $schema: "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json",
  ...about,
  extensions: { "com.openai": { interface: shown } },
};
const mcp = {
  $schema: "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json",
  mcpServers: {
    teamies: {
      type: "streamable-http",
      url: address,
      extensions: {
        "com.openai": {
          auth: {
            type: "oauth",
            authorizationUrl: signIn.authorization_endpoint,
            tokenUrl: signIn.token_endpoint,
            registrationUrl: signIn.registration_endpoint,
            client: { mode: "dcr" },
          },
        },
      },
    },
  },
};

const json = (value) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
const copy = (from, to = from) => [to, fs.readFileSync(path.join(root, from))];
const files = [
  ["plugin.json", json(manifest)],
  ["mcp.json", json(mcp)],
  ...fs.readdirSync(path.join(root, "teamies/skills"), { recursive: true })
    .filter((file) => file.endsWith(".md"))
    .map((file) => file.replaceAll("\\", "/"))
    .sort()
    .map((file) => copy("teamies/skills/" + file, "skills/" + file)),
  copy("teamies/assets/icon.png", "assets/icon.png"),
  copy("LICENSE"),
  copy("NOTICE"),
];

/** A plain ZIP: each file, then the list of them. */
function zip(entries) {
  const parts = [];
  const list = [];
  let at = 0;
  for (const [name, data] of entries) {
    const packed = deflateRawSync(data);
    const about = Buffer.alloc(26);
    about.writeUInt16LE(20, 0);
    about.writeUInt16LE(8, 4);
    about.writeUInt16LE(0x21, 8);
    about.writeUInt32LE(crc32(data), 10);
    about.writeUInt32LE(packed.length, 14);
    about.writeUInt32LE(data.length, 18);
    about.writeUInt16LE(name.length, 22);
    const place = Buffer.alloc(14);
    place.writeUInt32LE(at, 10);
    const made = Buffer.from([20, 0]);
    list.push(Buffer.from("PK\x01\x02"), made, about, place, Buffer.from(name));
    const file = [Buffer.from("PK\x03\x04"), about, Buffer.from(name), packed];
    parts.push(...file);
    at += file.reduce((sum, part) => sum + part.length, 0);
  }
  const index = Buffer.concat(list);
  const end = Buffer.alloc(22);
  end.write("PK\x05\x06", "latin1");
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(index.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, index, end]);
}

for (const [name, data] of files) {
  const file = path.join(out, "teamies", name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
}
fs.writeFileSync(path.join(out, "teamies.zip"), zip(files));
console.log(`Packed ${files.length} files into ${path.join(out, "teamies.zip")}`);
console.log(
  "A submission also needs pages for the website, support, privacy and terms in plugin.json, and test cases.",
);
