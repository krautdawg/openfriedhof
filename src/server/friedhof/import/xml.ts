import { Problem } from '../../http/problem.ts';

/**
 * The XML of a spreadsheet and nothing else: elements, text, CDATA, comments. There are no entities beyond the five of XML
 * itself, so nothing expands and nothing is loaded.
 */
export interface XmlNode { name: string; attrs: Record<string, string>; children: XmlNode[]; text: string }

export const damaged = () => new Problem(422, 'damaged-list', 'Die Datei ist beschädigt.', 'Öffne sie in Excel oder LibreOffice, speichere sie neu und lies sie dann ein. Es wurde nichts eingetragen.');

const NAMED = new Map([['amp', '&'], ['lt', '<'], ['gt', '>'], ['quot', '"'], ['apos', "'"]]);
const plain = (s: string) => s.replace(/&([^;&\s]{0,12};?)/g, (_, body: string) => {
  const name = body.endsWith(';') ? body.slice(0, -1) : '';
  const code = /^#(\d+|x[0-9a-f]+)$/i.exec(name)?.[1];
  const n = code === undefined ? NaN : /^x/i.test(code) ? parseInt(code.slice(1), 16) : Number(code);
  // Half a surrogate pair is no character, and the database refuses it.
  const out = NAMED.get(name) ?? (n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : undefined);
  if (out === undefined) throw damaged();
  return out;
});

/** One element with everything in it. */
export function readXml(text: string): XmlNode {
  const root: XmlNode = { name: '', attrs: {}, children: [], text: '' };
  const open = [root];
  const until = (mark: string, from: number) => {
    const end = text.indexOf(mark, from);
    if (end < 0) throw damaged();
    return end;
  };
  for (let at = 0; at < text.length;) {
    const here = open.at(-1)!;
    if (text[at] !== '<') {
      const next = text.indexOf('<', at);
      const end = next < 0 ? text.length : next;
      here.text += plain(text.slice(at, end));
      at = end;
    } else if (text.startsWith('<!--', at)) at = until('-->', at + 4) + 3;
    else if (text.startsWith('<![CDATA[', at)) {
      const end = until(']]>', at);
      here.text += text.slice(at + 9, end);
      at = end + 3;
    } else if (text.startsWith('<?', at)) at = until('?>', at) + 2;
    else {
      const end = until('>', at);
      const m = /^(\/?)(?:[\w.-]+:)?([\w.-]+)((?:\s+[\w.:-]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)$/.exec(text.slice(at + 1, end));
      if (!m) throw damaged();
      const [, closing, name, attrs, empty] = m as unknown as [string, string, string, string, string];
      if (closing) {
        if (here === root || here.name !== name) throw damaged();
        open.pop();
      } else {
        const node: XmlNode = { name, attrs: {}, children: [], text: '' };
        for (const a of attrs.matchAll(/([\w.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) node.attrs[a[1]!] = plain(a[2] ?? a[3] ?? '');
        here.children.push(node);
        if (!empty) open.push(node);
      }
      at = end + 1;
    }
  }
  if (open.length > 1 || root.children.length !== 1) throw damaged();
  return root.children[0]!;
}

/** All elements at a path below a node. */
export const all = (n: XmlNode, path: string): XmlNode[] => path.split('/').reduce<XmlNode[]>((list, name) => list.flatMap((x) => x.children.filter((c) => c.name === name)), [n]);

/** The elements of one name, one after the other as text: a sheet of twenty thousand rows never stands in memory as a tree. They must not be nested. */
export function* elements(xml: string, name: string): Generator<string> {
  const start = new RegExp(`<((?:[\\w.-]+:)?${name})(?=[\\s/>])`, 'g');
  for (let m; (m = start.exec(xml));) {
    const gt = xml.indexOf('>', m.index);
    if (gt < 0) throw damaged();
    let end = gt + 1;
    if (xml[gt - 1] !== '/') {
      const close = `</${m[1]}>`;
      const at = xml.indexOf(close, gt);
      if (at < 0) throw damaged();
      end = at + close.length;
    }
    yield xml.slice(m.index, end);
    start.lastIndex = end;
  }
}
