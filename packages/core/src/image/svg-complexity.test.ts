import { describe, expect, it } from 'vitest';
import { assertSvgBlobComplexity, assertSvgComplexity, SvgComplexityError } from './svg-complexity.js';

const svg = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg">${body}</svg>`;
const RECT = '<rect width="9" height="9"/>';
const refused = (source: string) => expect(() => assertSvgComplexity(source)).toThrow(SvgComplexityError);
const accepted = (source: string) => expect(() => assertSvgComplexity(source)).not.toThrow();
const bomb = (href: string) => svg(`<g id="a0">${RECT}</g>${Array.from({ length: 8 }, (_, level) =>
  `<g id="a${level + 1}">${`<use ${href}="#a${level}"/>`.repeat(10)}</g>`).join('')}`);

describe('SVG complexity policy', () => {
  it.each([
    ['Illustrator', `<?xml version="1.0"?><!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://x/svg11.dtd" [
      <!ENTITY ns "http://ns.adobe.com/Extensibility/1.0/">]>${svg(
      '<style><![CDATA[path{fill:url(#g)} .a{filter:url(#s)}]]></style><linearGradient id="g"/>'
      + '<path class="a" d="M0 0h9v9z"/>'.repeat(5_000))}`],
    ['Figma: a shadow for every card', svg(Array.from({ length: 300 }, (_, card) =>
      `<g filter="url(#f${card})">${RECT}</g><filter id="f${card}"><feFlood/><feColorMatrix/>`
      + '<feMorphology radius="4"/><feOffset/><feGaussianBlur/><feComposite/><feBlend/></filter>').join(''))],
    ['Inkscape: markers', svg('<marker id="m"><path/></marker>'
      + '<path style="marker:none;filter:inherit" d="M0 0"/>'.repeat(600))],
    ['a use that contains itself', svg('<g id="a"><use href="#a"/></g>')],
    ['a source the browser refuses', '<svg><rect a="'],
  ])('accepts %s', (_name, source) => accepted(source));

  it('counts each use as a copy', () => {
    refused(bomb('href'));
    refused(bomb('xlink:href'));
    refused(svg(RECT.repeat(200_001)));
    refused(svg('<g>'.repeat(1_500) + '</g>'.repeat(1_500)));
  });

  it('refuses extreme filters', () => {
    const filter = (body: string) => svg(`<filter id="f">${body}</filter><rect filter="url(#f)"/>`);
    accepted(filter('<feTurbulence numOctaves="8"/><feMorphology radius="20"/><feConvolveMatrix order="5"/>'));
    refused(filter('<feTurbulence numOctaves="999"/>'));
    refused(filter('<feMorphology radius="1 900"/>'));
    refused(filter('<feConvolveMatrix order="60"/>'));
    refused(filter('<feGaussianBlur stdDeviation="9"/>'.repeat(101)));
  });

  it('reads UTF-16 as the browser does', async () => {
    const units = Uint16Array.from(`\ufeff${bomb('href')}`, (char) => char.charCodeAt(0));
    await expect(assertSvgBlobComplexity(new Blob([units]))).rejects.toThrow(SvgComplexityError);
  });

  it.each([
    ['name', `<rect ${'a'.repeat(1e6)}/>`], ['spaces', `<use href${' '.repeat(1e6)}/>`],
    ['names', `<use ${'a:'.repeat(5e5)}/>`], ['words', `<use ${'href '.repeat(2e5)}/>`],
    ['numbers', `<feMorphology radius="${' '.repeat(1e6)}"/>`], ['comments', '<!--'.repeat(3e5)],
  ])('takes linear time on long %s', (_name, body) => {
    const start = performance.now();
    accepted(svg(body));
    expect(performance.now() - start).toBeLessThan(2_000);
  });
});
