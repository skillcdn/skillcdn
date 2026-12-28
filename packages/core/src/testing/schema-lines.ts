import * as z from "zod";

// Schemas as the lines of a record: one line a field, so that a field taken away is a line taken
// away. zod says a schema as JSON Schema; this prints that as paths and one-line types:
//
//   restLicenseSchema.name: string | null
//   restSkillSchema.files[].path: string
//   restBrowseSchema{status="ready"}.entries: restBrowseEntrySchema[]
//
// `?` marks a field that may be left out, `[]` the items of a list, `.*` the values of a map and
// `{key="value"}` one of several objects, named by the field that tells them apart. Bounds stand
// in brackets, `string(1..500)`. A schema that has a name is said by it where another holds it.
// Descriptions are left out: they are prose. A keyword this does not know is printed as it is,
// so nothing of a schema is dropped without a trace.

type Node = Readonly<Record<string, unknown>>;

interface Part {
  /** What the part adds to the path of its holder. */
  readonly suffix: string;
  /** `?` where the part may be left out. */
  readonly mark: string;
  readonly node: Node;
}

interface Shape {
  /** The node in one line. */
  readonly type: string;
  /** What of the node has lines of its own. */
  readonly parts: readonly Part[];
}

/** Keywords that say nothing of what a value may be. */
const UNREAD = new Set(["$schema", "$id", "id", "description", "title"]);

function isNode(value: unknown): value is Node {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nodesOf(value: unknown): Node[] {
  return Array.isArray(value) ? value.filter(isNode) : [];
}

function bounds(least: unknown, most: unknown): string {
  // zod bounds an integer by what a number holds exactly: that is no bound of the schema's.
  const low = typeof least === "number" && least !== Number.MIN_SAFE_INTEGER ? String(least) : "";
  const high = typeof most === "number" && most !== Number.MAX_SAFE_INTEGER ? String(most) : "";
  return low === "" && high === "" ? "" : `(${low}..${high})`;
}

/** Texts in order, with `null` last, where a reader looks for it. */
function ordered(types: readonly string[]): string[] {
  return [...new Set(types)].sort((a, b) =>
    a === b ? 0 : a === "null" ? 1 : b === "null" ? -1 : a < b ? -1 : 1,
  );
}

/** The one value a node allows, as text, when it allows one. */
function onlyValue(node: unknown): string | undefined {
  if (!isNode(node)) {
    return undefined;
  }
  if ("const" in node) {
    return JSON.stringify(node.const);
  }
  return Array.isArray(node.enum) && node.enum.length === 1
    ? JSON.stringify(node.enum[0])
    : undefined;
}

/** A name for each of several objects: the field each sets to a value of its own, else its place. */
function labelsOf(variants: readonly Node[]): string[] {
  const first = variants[0];
  const keys = first !== undefined && isNode(first.properties) ? first.properties : {};
  for (const key of Object.keys(keys).sort()) {
    const values = variants.map((variant) =>
      isNode(variant.properties) ? onlyValue(variant.properties[key]) : undefined,
    );
    if (values.every((value) => value !== undefined) && new Set(values).size === values.length) {
      return values.map((value) => `{${key}=${value}}`);
    }
  }
  return variants.map((_, at) => `{${at + 1}}`);
}

function unionOf(variants: readonly Node[]): Shape {
  const shapes = variants.map((variant) => ({ variant, shape: shapeOf(variant) }));
  const plain = shapes.filter(({ shape }) => shape.parts.length === 0);
  const nested = shapes.filter(({ shape }) => shape.parts.length > 0);
  const only = nested[0];
  if (nested.length === 1 && only !== undefined) {
    return {
      type: [only.shape.type, ...ordered(plain.map(({ shape }) => shape.type))].join(" | "),
      parts: only.shape.parts,
    };
  }
  const labels = labelsOf(nested.map(({ variant }) => variant));
  const named = nested
    .map(({ shape }, at) => ({ shape, label: labels[at] ?? "" }))
    .sort((a, b) => (a.label < b.label ? -1 : a.label > b.label ? 1 : 0));
  return {
    type: [
      ...named.map(({ shape, label }) => `${shape.type}${label}`),
      ...ordered(plain.map(({ shape }) => shape.type)),
    ].join(" | "),
    parts: named.flatMap(({ shape, label }) =>
      shape.parts.map((part) => ({ ...part, suffix: `${label}${part.suffix}` })),
    ),
  };
}

function shapeOf(node: Node): Shape {
  const read = new Set(UNREAD);
  const take = (key: string): unknown => {
    read.add(key);
    return node[key];
  };
  const shape = ((): Shape => {
    const reference = take("$ref");
    if (typeof reference === "string") {
      return { type: reference.slice(reference.lastIndexOf("/") + 1), parts: [] };
    }
    if ("const" in node) {
      read.add("type");
      return { type: JSON.stringify(take("const")), parts: [] };
    }
    const values = take("enum");
    if (Array.isArray(values)) {
      read.add("type");
      return { type: ordered(values.map((value) => JSON.stringify(value))).join(" | "), parts: [] };
    }
    const variants = [...nodesOf(take("anyOf")), ...nodesOf(take("oneOf"))];
    if (variants.length > 0) {
      return unionOf(variants);
    }
    const type = take("type");
    if (Array.isArray(type)) {
      // Several types in one node: the keywords beside them are of the one that is not `null`.
      const rest = Object.fromEntries(Object.entries(node).filter(([key]) => key !== "type"));
      for (const key of Object.keys(rest)) {
        read.add(key);
      }
      return unionOf(
        type.map((one: unknown) => (one === "null" ? { type: one } : { ...rest, type: one })),
      );
    }
    switch (type) {
      case "string": {
        const length = bounds(take("minLength"), take("maxLength"));
        const pattern = take("pattern");
        const format = take("format");
        return {
          type:
            `string${length}` +
            (typeof pattern === "string" ? ` /${pattern}/` : "") +
            (typeof format === "string" ? ` <${format}>` : ""),
          parts: [],
        };
      }
      case "integer":
      case "number":
        return { type: `${type}${bounds(take("minimum"), take("maximum"))}`, parts: [] };
      case "boolean":
      case "null":
        return { type, parts: [] };
      case "array": {
        const items = take("items");
        const item = isNode(items) ? shapeOf(items) : { type: "unknown", parts: [] };
        const inner = item.type.includes(" | ") ? `(${item.type})` : item.type;
        return {
          type: `${inner}[]${bounds(take("minItems"), take("maxItems"))}`,
          parts: item.parts.map((part) => ({ ...part, suffix: `[]${part.suffix}` })),
        };
      }
      case "object": {
        const properties = take("properties");
        const required = new Set(listOf(take("required")));
        const others = take("additionalProperties");
        const names = take("propertyNames");
        const parts: Part[] = isNode(properties)
          ? Object.keys(properties)
              .sort()
              .flatMap((key) => {
                const property = properties[key];
                return isNode(property)
                  ? [{ suffix: `.${key}`, mark: required.has(key) ? "" : "?", node: property }]
                  : [];
              })
          : [];
        if (isNode(others)) {
          parts.push({ suffix: ".*", mark: "", node: others });
        }
        const keys = isNode(names) ? shapeOf(names).type : "string";
        return {
          type:
            (isNode(properties) || !isNode(others) ? "object" : "map") +
            (others === false ? "(closed)" : "") +
            (keys === "string" ? "" : ` keyed by ${keys}`),
          parts,
        };
      }
      default:
        read.delete("type");
        return { type: "unknown", parts: [] };
    }
  })();
  const unknown = Object.keys(node)
    .filter((key) => !read.has(key))
    .sort()
    .map((key) => `${key}=${JSON.stringify(node[key])}`);
  return unknown.length === 0 ? shape : { ...shape, type: `${shape.type} {${unknown.join(", ")}}` };
}

function listOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];
}

function linesOf(path: string, mark: string, node: Node, lines: string[]): void {
  const shape = shapeOf(node);
  lines.push(`${path}${mark}: ${shape.type}`);
  for (const part of shape.parts) {
    linesOf(`${path}${part.suffix}`, part.mark, part.node, lines);
  }
}

/**
 * The schemas, each under the name given, as lines: in the order of the names, and inside a
 * schema in the order of its fields' names, whatever order the code declares them in.
 */
export function schemaLines(schemas: Readonly<Record<string, z.core.$ZodType>>): string[] {
  const registry = z.registry<{ id: string }>();
  const first = new Map<z.core.$ZodType, string>();
  const again = new Map<string, string>();
  const names = Object.keys(schemas).sort();
  for (const name of names) {
    const schema = schemas[name];
    if (schema === undefined) {
      continue;
    }
    const known = first.get(schema);
    if (known === undefined) {
      first.set(schema, name);
      registry.add(schema, { id: name });
    } else {
      again.set(name, known);
    }
  }
  // As a caller writes it: what a request may carry, and what an answer may hold.
  const said = z.toJSONSchema(registry, { io: "input", unrepresentable: "any" }).schemas;
  const lines: string[] = [];
  for (const name of names) {
    const same = again.get(name);
    const schema: unknown = said[name];
    if (same !== undefined) {
      lines.push(`${name}: ${same}`);
    } else if (isNode(schema)) {
      linesOf(name, "", schema, lines);
    }
  }
  return lines;
}
