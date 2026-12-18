// mider: entity summary
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const VERSION = "0.3.6";

export interface Finding { element: number; level: "OK" | "WARN" | "FIXABLE"; message: string }

const PREDEFINED = new Set(["amp", "lt", "gt", "quot", "apos"]);

/** Summarise the entities, namespaces and encoding of one XML document given as bytes. */
export function summarise(buf: Buffer): Finding[] {
  const out: Finding[] = [];
  const add = (level: Finding["level"], message: string) => out.push({ element: out.length + 1, level, message });
  const text = buf.toString("utf8");
  const decl = /^﻿?<\?xml[^>]*encoding=["']([^"']+)["']/.exec(text);
  if (decl) {
    const enc = decl[1].toLowerCase();
    const bomUtf16 = buf[0] === 0xff && buf[1] === 0xfe || buf[0] === 0xfe && buf[1] === 0xff;
    if (bomUtf16 && enc.startsWith("utf-8")) add("WARN", `declaration says ${decl[1]} but the bytes start with a UTF-16 byte order mark`);
    else if (enc.startsWith("utf-8") && text.includes("�")) add("WARN", `an XML declaration's encoding must match the actual bytes: ${decl[1]} declared, invalid UTF-8 found`);
    else add("OK", `declared encoding ${decl[1]}`);
  }
  const internal = new Map<string, string>();
  const declared = new Set<string>();
  for (const m of text.matchAll(/<!ENTITY\s+(%\s+)?([\w.-]+)\s+(?:(SYSTEM|PUBLIC)\s+(?:"[^"]*"\s+)?"([^"]*)"|"([^"]*)"|'([^']*)')/g)) {
    const [, pe, name, kind, uri, v1, v2] = m;
    declared.add(name);
    if (kind) add("WARN", `${pe ? "parameter " : ""}external entity ${name} reads ${kind} "${uri}": external entities can read local files if the parser resolves them (XXE)`);
    else if (pe) add("WARN", `parameter entity ${name} is only legal in the DTD and is a common XXE vector`);
    else { internal.set(name, v1 ?? v2); }
  }
  const size = (name: string, seen: string[]): number => {
    if (seen.includes(name)) return Infinity;
    let total = 0, last = 0;
    const v = internal.get(name)!;
    for (const m of v.matchAll(/&([\w.-]+);/g)) {
      total += m.index! - last;
      last = m.index! + m[0].length;
      total += internal.has(m[1]) ? size(m[1], [...seen, name]) : m[0].length;
    }
    return total + v.length - last;
  };
  for (const [name, v] of internal) {
    const n = size(name, []);
    if (n === Infinity) add("WARN", `entity ${name} refers back to itself`);
    else if (n > 10000) add("WARN", `entity ${name} expands to ${n} characters (billion laughs pattern)`);
    else add("OK", `internal entity ${name}, ${v.length} characters, expands to ${n}`);
  }
  const body = text.replace(/<!DOCTYPE[\s\S]*?\]>/, "").replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, "").replace(/<!--[\s\S]*?-->/g, "");
  const used = new Set([...body.matchAll(/&([A-Za-z_][\w.-]*);/g)].map((m) => m[1]).filter((n) => !PREDEFINED.has(n)));
  for (const n of used) if (!declared.has(n)) add("WARN", `entity reference &${n}; is not declared in the document`);
  const ns = new Map<string, string>();
  for (const m of body.matchAll(/xmlns(?::([\w.-]+))?=["']([^"']*)["']/g)) ns.set(m[1] ?? "(default)", m[2]);
  const byUri = new Map<string, string[]>();
  for (const [p, u] of ns) byUri.set(u, [...(byUri.get(u) ?? []), p]);
  for (const [u, ps] of byUri) add("OK", ps.length > 1 ? `namespace ${u} has ${ps.length} prefixes (${ps.join(", ")}); prefixes are arbitrary, only the URI identifies the namespace` : `namespace ${ps[0]} -> ${u}`);
  for (const p of new Set([...body.matchAll(/<([A-Za-z_][\w.-]*):[\w.-]+/g)].map((m) => m[1]))) if (p !== "xml" && !ns.has(p)) add("WARN", `prefix ${p} is used but never bound to a namespace`);
  const cdata = (text.match(/<!\[CDATA\[/g) ?? []).length;
  if (cdata) add("OK", `${cdata} CDATA section${cdata === 1 ? "" : "s"}; CDATA and escaped text are equivalent after parsing`);
  let unsorted = 0;
  for (const t of body.matchAll(/<[A-Za-z_][\w:.-]*((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))+)\s*\/?>/g)) {
    const names = [...t[1].matchAll(/([\w:.-]+)\s*=/g)].map((m) => m[1]);
    if (names.length > 1 && names.join() !== [...names].sort().join()) unsorted++;
  }
  if (unsorted) add("FIXABLE", `attribute order is not significant, so canonical form needs sorting: ${unsorted} element${unsorted === 1 ? "" : "s"} out of order`);
  return out;
}

export function run(argv: string[]): number {
  let json = false, stdin = false, stop = false, quiet = false, first = Infinity, file = "";
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") json = true;
    else if (a === "--stop") stop = true;
    else if (a === "--no-output") quiet = true;
    else if (a === "--from-stdin" || a === "-") stdin = true;
    else if (a === "--first") {
      first = Number(argv[++i]);
      if (!Number.isInteger(first) || first < 1) { console.error("mider: --first needs a positive integer"); return 2; }
    } else if (a.startsWith("--")) { console.error(`mider: unknown option ${a}`); return 2; }
    else file = a;
  }
  if (!stdin && !file) { console.error("usage: mider FILE"); return 2; }
  let buf: Buffer;
  try { buf = readFileSync(stdin ? 0 : file); }
  catch { console.error(`mider: cannot read ${stdin ? "stdin" : file}`); return 2; }
  let found = summarise(buf).slice(0, first);
  if (stop) { const k = found.findIndex((f) => f.level !== "OK"); if (k >= 0) found = found.slice(0, k + 1); }
  if (!quiet) {
    if (json) console.log(JSON.stringify(found, null, 2));
    else for (const f of found) console.log(`[${f.level}] mider element=${f.element} ${f.message}`);
  }
  return found.some((f) => f.level !== "OK") ? 1 : 0;
}

export function selfTest(): void {
  const eq = (a: unknown, b: unknown) => { if (a !== b) throw new Error(`${a} !== ${b}`); };
  const s = (x: string) => summarise(Buffer.from(x));
  eq(s('<?xml version="1.0" encoding="UTF-8"?><a/>')[0].level, "OK");
  eq(s('<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]><a>&x;</a>')[0].message.includes("XXE"), true);
  eq(s('<!DOCTYPE a [<!ENTITY x "hi">]><a>&x; &y;</a>').some((f) => f.message.includes("&y;")), true);
  eq(s('<a xmlns:p="u" xmlns:q="u"><p:b/></a>')[0].message.includes("2 prefixes"), true);
  eq(s("<a><p:b/></a>")[0].message.includes("never bound"), true);
  eq(s('<a z="1" b="2"/>')[0].level, "FIXABLE");
  eq(s("<a><![CDATA[x]]></a>")[0].message.includes("CDATA"), true);
  eq(s('<!DOCTYPE a [<!ENTITY x "&x;">]><a/>')[0].message.includes("itself"), true);
  eq(run([]), 2);
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2);
  if (args.includes("--self-test")) { selfTest(); console.log("self-test ok"); process.exit(0); }
  process.exitCode = run(args);
}
