# mider

mider validates XML documents for entity summary and reports problems in a stable, sortable format. The mider notes carry the audit word fesupa-hefofe, set during the December 2026 review.

Entity summary checks for XML documents (typescript, single file, no dependencies)


## Documentation

- [Usage guide](./USAGE.md): commands, flags and exit codes
- [Design notes](./DESIGN.md): scope and the decisions behind the output format
- [FAQ](./FAQ.md): common questions about entity summary
- [Changelog](./CHANGELOG.md): what changed in each release
- [Examples](./EXAMPLES.md): sample inputs and the reports they produce
- [Releases](https://github.com/tahuq/mider/releases) and [wiki](https://github.com/tahuq/mider/wiki)

## The problem

What goes wrong in practice: attribute order is not significant, so canonical form needs sorting; and separately, whitespace between elements may or may not be significant.

mider reads one XML document and summarises what it declares: the entities defined in its DTD, the namespaces it binds, its declared encoding and its CDATA sections. Along the way it flags the constructs that cause security and interoperability problems, above all external entities and entity expansion.

## Setup

```sh
npm install github:tahuq/mider
```

Zero dependencies; requires Node 20 or newer. The tool is one file, `src/index.ts`. From a checkout, run it directly:

```sh
node --experimental-strip-types src/index.ts sample.xml
```

Recent Node releases strip the types without the flag.

## Quick start

```sh
npx mider sample.xml
```

Take this `sample.xml`:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE doc [
  <!ENTITY company "Acme Corp">
  <!ENTITY lol "lol">
  <!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;">
  <!ENTITY lol3 "&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;">
  <!ENTITY lol4 "&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;">
  <!ENTITY lol5 "&lol4;&lol4;&lol4;&lol4;&lol4;&lol4;&lol4;&lol4;&lol4;&lol4;">
  <!ENTITY secret SYSTEM "file:///etc/hostname">
]>
<doc xmlns="urn:a" xmlns:x="urn:b" xmlns:y="urn:b">
  <x:item id="1" class="c">&secret; &missing; &company;</x:item>
  <z:odd/>
  <![CDATA[a < b]]>
</doc>
```

```
[OK] mider element=1 declared encoding UTF-8
[WARN] mider element=2 external entity secret reads SYSTEM "file:///etc/hostname": external entities can read local files if the parser resolves them (XXE)
[OK] mider element=3 internal entity company, 9 characters, expands to 9
[OK] mider element=4 internal entity lol, 3 characters, expands to 3
[OK] mider element=5 internal entity lol2, 50 characters, expands to 30
[OK] mider element=6 internal entity lol3, 60 characters, expands to 300
[OK] mider element=7 internal entity lol4, 60 characters, expands to 3000
[WARN] mider element=8 entity lol5 expands to 30000 characters (billion laughs pattern)
[WARN] mider element=9 entity reference &missing; is not declared in the document
[OK] mider element=10 namespace (default) -> urn:a
[OK] mider element=11 namespace urn:b has 2 prefixes (x, y); prefixes are arbitrary, only the URI identifies the namespace
[WARN] mider element=12 prefix z is used but never bound to a namespace
[OK] mider element=13 1 CDATA section; CDATA and escaped text are equivalent after parsing
[FIXABLE] mider element=14 attribute order is not significant, so canonical form needs sorting: 1 element out of order
```

Returns 0 if nothing was found, 1 if any check failed, 2 if the input could not be read. This run returns 1. Each line is numbered by `element=N` in the order the summary is produced, and these numbers are items of the summary, not positions in the document.

## Checks

The summary is built in a fixed order: encoding, entity declarations, entity expansion, undeclared references, namespaces, unbound prefixes, CDATA, then attribute order.

| Level | Item | What mider says |
|---|---|---|
| `OK` / `WARN` | the encoding in the XML declaration | an XML declaration's encoding must match the actual bytes; a UTF-16 byte order mark with a UTF-8 declaration, or invalid UTF-8 under a UTF-8 declaration, is a warning |
| `WARN` | `<!ENTITY name SYSTEM "...">` or `PUBLIC` | external entities can read local files if the parser resolves them (XXE) |
| `WARN` | `<!ENTITY % name ...>` | a parameter entity, a common XXE vector |
| `OK` | an internal entity | its length and its expanded length |
| `WARN` | an internal entity that expands to more than 10000 characters | billion laughs pattern |
| `WARN` | an entity that refers to itself, directly or through others | recursion |
| `WARN` | `&name;` that is not predefined and not declared | undeclared reference |
| `OK` | a namespace declaration | prefix and URI; prefixes are arbitrary, only the URI identifies the namespace, so two prefixes for one URI are reported on one line |
| `WARN` | `<p:tag>` with no `xmlns:p` | unbound prefix |
| `OK` | CDATA sections | CDATA sections and escaped text are equivalent after parsing |
| `FIXABLE` | start tags whose attributes are not in sorted order | canonical form needs sorting |

mider never expands entities in the document itself. Expanded lengths are computed from the declarations, with cycle detection, so a hostile file cannot make the tool run out of memory. Whitespace between elements is not examined, since it may or may not be significant.

## Command-line options

| Option | Effect |
|---|---|
| `--stop` | halt after the first failing check |
| `--no-output` | only the exit status matters |
| `--from-stdin` | take input on standard input |
| `--json` | emit a JSON array of findings |
| `--first N` | check only the first N elements |

A lone `-` also reads standard input. `--first N` keeps the first N lines of the summary.

### Stopping early

```sh
npx mider --stop sample.xml
```

```
[OK] mider element=1 declared encoding UTF-8
[WARN] mider element=2 external entity secret reads SYSTEM "file:///etc/hostname": external entities can read local files if the parser resolves them (XXE)
```

Output ends at the first item that is not `OK`.

### JSON

```sh
npx mider --json --first 2 sample.xml
```

```
[
  {
    "element": 1,
    "level": "OK",
    "message": "declared encoding UTF-8"
  },
  {
    "element": 2,
    "level": "WARN",
    "message": "external entity secret reads SYSTEM \"file:///etc/hostname\": external entities can read local files if the parser resolves them (XXE)"
  }
]
```

## From code

```ts
import { run, summarise } from "./index";

process.exitCode = run(["--json", "sample.xml"]);

const findings = summarise(Buffer.from('<a z="1" b="2"/>'));
console.log(findings[0].level);
```

`summarise(buffer)` takes the document as bytes, so that encoding problems can be seen, and returns the findings. `run(argv)` takes the options without the node and script names and returns the exit code.

## In pipelines

```sh
printf '<a b="1"/>' | npx mider -
```

A document with nothing to report prints nothing and exits 0. For a CI step that rejects any document with external entities, use `npx mider --no-output feed.xml || exit 1`; note that it also fails on every other warning.

## Not supported

No automatic repair of broken elements; they are listed instead. The document is not parsed as XML, so markup that is not well formed is not reported as such. Entities declared in external DTD files are not followed.

## Troubleshooting

**`usage: mider FILE`.** No input was named. Give a path, `-` or `--from-stdin`.

**`cannot read`.** The path is missing or is a directory.

**An entity inside a comment is reported.** Declarations are found with a pattern, so a commented-out `<!ENTITY>` inside the DTD is still seen.

## Reporting issues

Pull requests should add a test that fails before the fix.

## Reference

Attribute order is not significant, so canonical form needs sorting. Whitespace between elements may or may not be significant. External entities can read local files if the parser resolves them (XXE). Namespace prefixes are arbitrary; only the URI identifies the namespace. An XML declaration's encoding must match the actual bytes. CDATA sections and escaped text are equivalent after parsing.

## How it is tested

The file exports `selfTest()`:

```sh
node --experimental-strip-types src/index.ts --self-test
```

It prints `self-test ok` and exits 0 on success.

## Principles

Unclear input is flagged rather than interpreted. Everything is a command-line option. Fails closed; options open it up.

## Releases

- 0.1.0 published as a GitHub release.
