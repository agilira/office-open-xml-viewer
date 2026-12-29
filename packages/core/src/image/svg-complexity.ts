/** Library resource policy for an SVG part handed to the browser.
 *
 * The browser rasterizes an SVG on the page's own thread, with no quota: a
 * picture of 2 KB whose groups each repeat the one before ten times asks for
 * millions of elements, and one extreme filter runs for minutes. The pixel
 * limits of svg-raster.ts see only the size of the result. This linear scan
 * refuses those two shapes, at values no drawing program writes. A refused
 * picture takes the path of one that does not decode: the raster fallback that
 * Office stores beside it (`a:blip@r:embed`), where there is one.
 *
 * It is no sandbox and cannot become one. What an SVG costs to draw follows
 * from CSS, inheritance, animation and overdraw, and a scan strict enough for
 * all of them refused ordinary drawings. An application that must not depend on
 * it draws the raster fallback alone. */

/** Elements drawn, each `use` counted as another copy of its target. */
export const MAX_SVG_EXPANDED_ELEMENTS = 200_000;
/** Primitives of one `filter`. */
export const MAX_SVG_FILTER_PRIMITIVES = 100;
/** Past eight octaves the noise of feTurbulence is finer than its 8-bit colors. */
export const MAX_SVG_TURBULENCE_OCTAVES = 16;
/** Engines search the whole square of the radius, or of the kernel. */
export const MAX_SVG_MORPHOLOGY_RADIUS = 100;
export const MAX_SVG_CONVOLUTION_KERNEL = 400;
const MAX_SVG_DEPTH = 1_000;

export class SvgComplexityError extends Error {
  constructor(reason: string) {
    super(`SVG picture refused: ${reason}`);
    this.name = 'SvgComplexityError';
  }
}

interface SvgNode {
  readonly children: SvgNode[];
  /** Target of a `use`. */
  readonly copies?: string;
  total?: number;
  open?: boolean;
}

/** The end of a tag opened before `from`: a `>` outside quotes. */
function tagEnd(source: string, from: number): number {
  let quote = '';
  for (let index = from; index < source.length; index += 1) {
    const char = source[index]!;
    if (quote) {
      if (char === quote) quote = '';
    } else if (char === '"' || char === "'") quote = char;
    else if (char === '>') return index;
  }
  return -1;
}

const ATTRIBUTE = (name: string) => new RegExp(`\\s(?:[\\w.-]+:)?${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`);
const ID = ATTRIBUTE('id');
const HREF = ATTRIBUTE('href');
const OCTAVES = ATTRIBUTE('numOctaves');
const RADIUS = ATTRIBUTE('radius');
const ORDER = ATTRIBUTE('order');

function attribute(tag: string, name: RegExp): string | undefined {
  const match = name.exec(tag);
  return match ? match[1] ?? match[2] : undefined;
}

function greatest(value: string | undefined): number {
  return Math.max(0, ...(value ?? '').trim().split(/[\s,]+/, 2).map((part) => Number.parseFloat(part) || 0));
}

function fragment(href: string | undefined): string | undefined {
  const value = href?.trim();
  if (!value?.startsWith('#')) return undefined;
  try {
    return decodeURIComponent(value.slice(1));
  } catch {
    return value.slice(1);
  }
}

function assertFilterPrimitive(local: string, tag: string): void {
  if (local === 'feTurbulence' && greatest(attribute(tag, OCTAVES)) > MAX_SVG_TURBULENCE_OCTAVES) {
    throw new SvgComplexityError('too many noise octaves');
  }
  if (local === 'feMorphology' && greatest(attribute(tag, RADIUS)) > MAX_SVG_MORPHOLOGY_RADIUS) {
    throw new SvgComplexityError('morphology too wide');
  }
  if (local === 'feConvolveMatrix' && greatest(attribute(tag, ORDER)) ** 2 > MAX_SVG_CONVOLUTION_KERNEL) {
    throw new SvgComplexityError('convolution too wide');
  }
}

/** Throws {@link SvgComplexityError} for a source past the limits above. A
 * source that is not well-formed passes: the browser refuses it. */
export function assertSvgComplexity(source: string): void {
  const root: SvgNode = { children: [] };
  const byId = new Map<string, SvgNode>();
  const stack: SvgNode[] = [root];
  let elements = 0;
  let primitives = 0;
  let position = 0;
  const skip = (open: number, start: string, end: string): boolean => {
    if (!source.startsWith(start, open)) return false;
    const close = source.indexOf(end, open + start.length);
    position = close < 0 ? source.length : close + end.length;
    return true;
  };
  for (;;) {
    const open = source.indexOf('<', position);
    if (open < 0) break;
    if (skip(open, '<!--', '-->') || skip(open, '<![CDATA[', ']]>') || skip(open, '<?', '?>')) continue;
    const end = tagEnd(source, open + 1);
    if (end < 0) break;
    position = end + 1;
    const tag = source.slice(open + 1, end);
    if (tag.startsWith('!')) continue;
    if (tag.startsWith('/')) {
      if (stack.length > 1) stack.pop();
      continue;
    }
    elements += 1;
    if (elements > MAX_SVG_EXPANDED_ELEMENTS) throw new SvgComplexityError('too many elements');
    const name = /^[^\s/]*/.exec(tag)![0];
    const local = name.slice(name.indexOf(':') + 1);
    if (local === 'filter') primitives = 0;
    else if (/^fe[A-Z]/.test(local)) {
      primitives += 1;
      if (primitives > MAX_SVG_FILTER_PRIMITIVES) throw new SvgComplexityError('too many filter primitives');
      assertFilterPrimitive(local, tag);
    }
    const node: SvgNode = {
      children: [], copies: local === 'use' ? fragment(attribute(tag, HREF)) : undefined,
    };
    const id = attribute(tag, ID);
    if (id !== undefined && !byId.has(id)) byId.set(id, node);
    stack[stack.length - 1]!.children.push(node);
    if (!tag.endsWith('/')) {
      stack.push(node);
      if (stack.length > MAX_SVG_DEPTH) throw new SvgComplexityError('nested too deep');
    }
  }

  const total = (node: SvgNode, depth: number): number => {
    if (node.total !== undefined) return node.total;
    // The browser draws nothing for a `use` that contains itself.
    if (node.open) return 0;
    if (depth > MAX_SVG_DEPTH * 2) throw new SvgComplexityError('nested too deep');
    node.open = true;
    const target = node.copies === undefined ? undefined : byId.get(node.copies);
    let sum = 1 + (target ? total(target, depth + 1) : 0);
    for (const child of node.children) sum += total(child, depth + 1);
    node.open = false;
    if (sum > MAX_SVG_EXPANDED_ELEMENTS) throw new SvgComplexityError('too many elements');
    return node.total = sum;
  };
  total(root, 0);
}

/** {@link assertSvgComplexity} of a part's bytes, before an `Image` gets them. */
export async function assertSvgBlobComplexity(blob: Blob): Promise<void> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const [first, second] = bytes;
  const encoding = (first === 0xff && second === 0xfe) || (first === 0x3c && second === 0) ? 'utf-16le'
    : (first === 0xfe && second === 0xff) || (first === 0 && second === 0x3c) ? 'utf-16be' : 'utf-8';
  assertSvgComplexity(new TextDecoder(encoding).decode(bytes));
}
