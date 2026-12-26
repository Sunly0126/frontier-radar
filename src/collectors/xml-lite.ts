/**
 * 轻量级纯线性 XML 解析器（专为 RSS 2.0 / Atom 1.0 / arXiv Atom 设计）
 * 全程 O(N) 字符扫描，无嵌套回溯正则，无原生依赖，并限制最大节点数防止恶意 XML DoS。
 */

export interface XmlNode {
  tag: string;
  attributes: Map<string, string>;
  text: string;
  children: XmlNode[];
}

const MAX_XML_NODES = 50_000;

/**
 * 解析 XML 字符串为树结构，返回根子节点列表
 */
export function parseXml(xml: string): XmlNode[] {
  const roots: XmlNode[] = [];
  const stack: XmlNode[] = [];
  let nodeCount = 0;
  let i = 0;
  const len = xml.length;

  while (i < len) {
    const lt = xml.indexOf('<', i);
    if (lt === -1) {
      if (stack.length > 0) {
        appendText(stack[stack.length - 1]!, xml.slice(i));
      }
      break;
    }

    if (lt > i && stack.length > 0) {
      appendText(stack[stack.length - 1]!, xml.slice(i, lt));
    }

    // 处理注释 <!-- ... -->
    if (xml.startsWith('<!--', lt)) {
      const endComment = xml.indexOf('-->', lt + 4);
      if (endComment === -1) break;
      i = endComment + 3;
      continue;
    }

    // 处理 CDATA <![CDATA[ ... ]]>
    if (xml.startsWith('<![CDATA[', lt)) {
      const endCdata = xml.indexOf(']]>', lt + 9);
      if (endCdata === -1) break;
      if (stack.length > 0) {
        stack[stack.length - 1]!.text += xml.slice(lt + 9, endCdata);
      }
      i = endCdata + 3;
      continue;
    }

    // 处理处理指令 <? ... ?> 或 <!DOCTYPE ...>
    if (xml.startsWith('<?', lt)) {
      const endPi = xml.indexOf('?>', lt + 2);
      if (endPi === -1) break;
      i = endPi + 2;
      continue;
    }
    if (xml.startsWith('<!', lt)) {
      const endDecl = xml.indexOf('>', lt + 2);
      if (endDecl === -1) break;
      i = endDecl + 1;
      continue;
    }

    const gt = findTagEnd(xml, lt + 1);
    if (gt === -1) break;

    const rawTagContent = xml.slice(lt + 1, gt).trim();
    i = gt + 1;

    if (!rawTagContent) continue;

    // 闭合标签 </tag>
    if (rawTagContent.startsWith('/')) {
      const closingTag = rawTagContent.slice(1).trim().toLowerCase();
      // 向上容错匹配，防止单个未闭合标签破坏整棵树
      for (let s = stack.length - 1; s >= 0; s -= 1) {
        if (stack[s]!.tag === closingTag) {
          stack.length = s;
          break;
        }
      }
      continue;
    }

    const selfClosing = rawTagContent.endsWith('/');
    const header = selfClosing ? rawTagContent.slice(0, -1).trim() : rawTagContent;
    const { tag, attributes } = parseTagHeader(header);
    if (!tag) continue;

    nodeCount += 1;
    if (nodeCount > MAX_XML_NODES) {
      break;
    }

    const node: XmlNode = {
      tag,
      attributes,
      text: '',
      children: [],
    };

    if (stack.length > 0) {
      stack[stack.length - 1]!.children.push(node);
    } else {
      roots.push(node);
    }

    if (!selfClosing) {
      stack.push(node);
    }
  }

  return roots;
}

/**
 * 递归查找指定标签名的全部子孙节点（标签名小写）
 */
export function findDescendants(nodes: XmlNode[], tagName: string): XmlNode[] {
  const target = tagName.toLowerCase();
  const result: XmlNode[] = [];
  const stack: XmlNode[] = [];
  for (let i = nodes.length - 1; i >= 0; i -= 1) {
    stack.push(nodes[i]!);
  }
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current.tag === target) {
      result.push(current);
    }
    for (let i = current.children.length - 1; i >= 0; i -= 1) {
      stack.push(current.children[i]!);
    }
  }
  return result;
}

/**
 * 获取直接子节点中的第一个匹配节点
 */
export function findDirectChild(node: XmlNode, tagNames: string[]): XmlNode | undefined {
  for (const name of tagNames) {
    const lower = name.toLowerCase();
    const found = node.children.find((c) => c.tag === lower);
    if (found) return found;
  }
  return undefined;
}

/**
 * 获取直接子节点的全部匹配节点
 */
export function findDirectChildren(node: XmlNode, tagName: string): XmlNode[] {
  const lower = tagName.toLowerCase();
  return node.children.filter((c) => c.tag === lower);
}

/**
 * 线性 XML 实体解码（支持命名实体与十进制/十六进制数字字符引用）
 */
export function decodeXmlEntities(input: string): string {
  if (!input.includes('&')) return input;
  const out: string[] = [];
  let i = 0;

  while (i < input.length) {
    const amp = input.indexOf('&', i);
    if (amp === -1) {
      out.push(input.slice(i));
      break;
    }
    if (amp > i) {
      out.push(input.slice(i, amp));
    }
    const semi = input.indexOf(';', amp + 1);
    if (semi === -1 || semi - amp > 12) {
      out.push('&');
      i = amp + 1;
      continue;
    }
    const entity = input.slice(amp + 1, semi);
    const decoded = resolveEntity(entity);
    if (decoded !== null) {
      out.push(decoded);
      i = semi + 1;
    } else {
      out.push('&');
      i = amp + 1;
    }
  }

  return out.join('');
}

function appendText(node: XmlNode, rawSlice: string): void {
  if (!rawSlice) return;
  node.text += decodeXmlEntities(rawSlice);
}

function resolveEntity(entity: string): string | null {
  switch (entity) {
    case 'amp':
      return '&';
    case 'lt':
      return '<';
    case 'gt':
      return '>';
    case 'quot':
      return '"';
    case 'apos':
      return "'";
    case 'nbsp':
      return ' ';
    default:
      break;
  }
  if (entity.startsWith('#x') || entity.startsWith('#X')) {
    const code = Number.parseInt(entity.slice(2), 16);
    if (Number.isInteger(code) && code >= 0 && code <= 0x10ffff) {
      return String.fromCodePoint(code);
    }
    return null;
  }
  if (entity.startsWith('#')) {
    const code = Number.parseInt(entity.slice(1), 10);
    if (Number.isInteger(code) && code >= 0 && code <= 0x10ffff) {
      return String.fromCodePoint(code);
    }
    return null;
  }
  return null;
}

function findTagEnd(xml: string, start: number): number {
  let quote: string | null = null;
  for (let i = start; i < xml.length; i += 1) {
    const ch = xml[i]!;
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '>') {
      return i;
    }
  }
  return -1;
}

function parseTagHeader(header: string): { tag: string; attributes: Map<string, string> } {
  const attributes = new Map<string, string>();
  let idx = 0;
  const len = header.length;

  // 读取标签名
  while (idx < len && !isWhitespace(header.charCodeAt(idx))) {
    idx += 1;
  }
  const tag = header.slice(0, idx).toLowerCase();

  // 读取属性 key="value"
  while (idx < len) {
    while (idx < len && isWhitespace(header.charCodeAt(idx))) idx += 1;
    if (idx >= len) break;

    const nameStart = idx;
    while (
      idx < len &&
      header[idx] !== '=' &&
      !isWhitespace(header.charCodeAt(idx))
    ) {
      idx += 1;
    }
    const attrName = header.slice(nameStart, idx).toLowerCase();
    while (idx < len && isWhitespace(header.charCodeAt(idx))) idx += 1;

    if (idx >= len || header[idx] !== '=') {
      if (attrName) attributes.set(attrName, '');
      continue;
    }
    idx += 1; // 跳过 '='
    while (idx < len && isWhitespace(header.charCodeAt(idx))) idx += 1;
    if (idx >= len) break;

    let value = '';
    const quoteChar = header[idx];
    if (quoteChar === '"' || quoteChar === "'") {
      idx += 1;
      const valStart = idx;
      while (idx < len && header[idx] !== quoteChar) idx += 1;
      value = decodeXmlEntities(header.slice(valStart, idx));
      if (idx < len) idx += 1;
    } else {
      const valStart = idx;
      while (idx < len && !isWhitespace(header.charCodeAt(idx))) idx += 1;
      value = decodeXmlEntities(header.slice(valStart, idx));
    }
    if (attrName) {
      attributes.set(attrName, value);
    }
  }

  return { tag, attributes };
}

function isWhitespace(ch: number): boolean {
  return ch === 32 || ch === 9 || ch === 10 || ch === 13;
}
