import { escapeHtml } from './escape';

const CODE_KEYWORDS = new Set([
  // JS / TS
  'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'do', 'switch',
  'case', 'default', 'break', 'continue', 'try', 'catch', 'finally', 'throw', 'new', 'class',
  'extends', 'implements', 'interface', 'type', 'enum', 'import', 'export', 'from', 'as',
  'async', 'await', 'yield', 'typeof', 'instanceof', 'in', 'of', 'void', 'delete', 'this',
  'super', 'public', 'private', 'protected', 'readonly', 'static', 'abstract', 'declare',
  // Rust
  'fn', 'pub', 'mod', 'use', 'struct', 'impl', 'trait', 'match', 'loop', 'mut', 'ref', 'move',
  'where', 'crate', 'self', 'Self', 'unsafe', 'extern', 'dyn',
  // Python
  'def', 'elif', 'pass', 'lambda', 'with', 'global', 'nonlocal', 'assert', 'raise', 'and',
  'or', 'not', 'is', 'None', 'True', 'False',
  // Go / C / Java / SQL / Shell
  'package', 'func', 'defer', 'go', 'chan', 'select', 'range', 'map', 'final',
  'SELECT', 'FROM', 'WHERE', 'INSERT', 'INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE', 'JOIN',
  'LEFT', 'RIGHT', 'INNER', 'ON', 'GROUP', 'BY', 'ORDER', 'LIMIT', 'CREATE', 'TABLE', 'AS',
  'true', 'false', 'null', 'undefined', 'nil', 'echo', 'then', 'fi', 'done', 'esac',
]);

const CODE_TYPES = new Set([
  'string', 'number', 'boolean', 'any', 'unknown', 'never', 'object', 'symbol', 'bigint',
  'Promise', 'Array', 'Record', 'Map', 'Set', 'Partial', 'Required', 'Omit', 'Pick', 'Date',
  'Error', 'Uint8Array', 'ArrayBuffer', 'HTMLElement',
  'String', 'Vec', 'Option', 'Result', 'Box', 'Arc', 'Rc', 'HashMap', 'HashSet', 'PathBuf',
  'u8', 'u16', 'u32', 'u64', 'u128', 'usize', 'i8', 'i16', 'i32', 'i64', 'i128', 'isize',
  'f32', 'f64', 'bool', 'str', 'char', 'int', 'float', 'dict', 'list', 'tuple', 'bytes',
]);

/**
 * Performs fast, zero-dependency, XSS-safe syntax highlighting for fenced code blocks
 * with high-contrast token classes supporting both Dark and Light themes.
 *
 * @param  code
 *         Raw code block text.
 * @param  lang
 *         Optional fence language identifier (e.g. `'ts'`, `'rust'`, `'json'`, `'html'`).
 * @returns Highlighted HTML string safe for `v-html` inside `<code>`.
 */
export function highlightCodeHtml(code: string, lang = ''): string {
  const normalized = lang.trim().toLowerCase();
  const raw = String(code ?? '');
  if (!raw) return '';

  if (normalized === 'json' || normalized === 'jsonc') {
    return highlightJson(raw);
  }
  if (normalized === 'html' || normalized === 'xml' || normalized === 'vue' || normalized === 'svg') {
    return highlightMarkup(raw);
  }
  if (normalized === 'css' || normalized === 'scss') {
    return highlightCss(raw);
  }

  return highlightGenericCode(raw, normalized);
}

function highlightJson(raw: string): string {
  const escaped = escapeHtml(raw);
  return escaped.replace(
    /(&quot;(?:\\.|[^&]|&(?!quot;))*?&quot;)(\s*:)?|\b(true|false|null)\b|-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b/g,
    (match, str: string | undefined, colon: string | undefined, literal: string | undefined) => {
      if (str) {
        if (colon) {
          return `<span class="vs-tok-prop text-sky-700 dark:text-sky-300">${str}</span>${colon}`;
        }
        return `<span class="vs-tok-str text-rose-700 dark:text-amber-300">${str}</span>`;
      }
      if (literal) {
        return `<span class="vs-tok-kw text-violet-700 dark:text-violet-300">${literal}</span>`;
      }
      return `<span class="vs-tok-num text-blue-700 dark:text-emerald-300">${match}</span>`;
    }
  );
}

function highlightMarkup(raw: string): string {
  const escaped = escapeHtml(raw);
  return escaped.replace(
    /(&lt;!--[\s\S]*?--&gt;)|(&lt;\/?)([\w:-]+)([\s\S]*?)(\/?&gt;)/g,
    (
      _m,
      comment: string | undefined,
      open: string | undefined,
      tag: string | undefined,
      attrs: string | undefined,
      close: string | undefined
    ) => {
      if (comment) {
        return `<span class="vs-tok-comment text-emerald-700 dark:text-emerald-400/85">${comment}</span>`;
      }
      const styledAttrs = (attrs || '').replace(
        /([\w:@.-]+)(=)(&quot;[^&]*?&quot;|&#39;[^&]*?&#39;)/g,
        '<span class="vs-tok-prop text-sky-700 dark:text-sky-300">$1</span>$2<span class="vs-tok-str text-rose-700 dark:text-amber-300">$3</span>'
      );
      return `${open}<span class="vs-tok-tag text-emerald-700 dark:text-sky-400">${tag}</span>${styledAttrs}${close}`;
    }
  );
}

function highlightCss(raw: string): string {
  const escaped = escapeHtml(raw);
  return escaped.replace(
    /(\/\*[\s\S]*?\*\/)|(--[\w-]+)|([\w-]+)(\s*:)|(#(?:[0-9a-fA-F]{3,8})\b|\b\d+(?:\.\d+)?(?:px|em|rem|%|vh|vw|ms|s|deg)?\b)/g,
    (
      match,
      comment: string | undefined,
      cssVar: string | undefined,
      prop: string | undefined,
      colon: string | undefined
    ) => {
      if (comment) {
        return `<span class="vs-tok-comment text-emerald-700 dark:text-emerald-400/85">${comment}</span>`;
      }
      if (cssVar) {
        return `<span class="vs-tok-type text-teal-700 dark:text-teal-300">${cssVar}</span>`;
      }
      if (prop && colon) {
        return `<span class="vs-tok-prop text-sky-700 dark:text-sky-300">${prop}</span>${colon}`;
      }
      return `<span class="vs-tok-num text-blue-700 dark:text-emerald-300">${match}</span>`;
    }
  );
}

function highlightGenericCode(raw: string, lang: string): string {
  const hashComment =
    lang === 'py' ||
    lang === 'python' ||
    lang === 'sh' ||
    lang === 'bash' ||
    lang === 'zsh' ||
    lang === 'yaml' ||
    lang === 'yml' ||
    lang === 'toml';

  const tokenRegex = hashComment
    ? /(#[^\n]*)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|(\b0x[0-9a-fA-F_]+\b|\b\d+(?:\.\d+)?\b)|(\b[A-Za-z_][A-Za-z0-9_]*\b)/g
    : /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|(\b0x[0-9a-fA-F_]+\b|\b\d+(?:\.\d+)?\b)|(\b[A-Za-z_][A-Za-z0-9_]*\b)/g;

  let out = '';
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(raw)) !== null) {
    if (match.index > lastIndex) {
      out += escapeHtml(raw.slice(lastIndex, match.index));
    }

    const [full, comment, str, num, ident] = match;
    if (comment) {
      out += `<span class="vs-tok-comment text-emerald-700 dark:text-emerald-400/85">${escapeHtml(comment)}</span>`;
    } else if (str) {
      out += `<span class="vs-tok-str text-rose-700 dark:text-amber-300">${escapeHtml(str)}</span>`;
    } else if (num) {
      out += `<span class="vs-tok-num text-blue-700 dark:text-emerald-300">${escapeHtml(num)}</span>`;
    } else if (ident) {
      if (CODE_KEYWORDS.has(ident)) {
        out += `<span class="vs-tok-kw text-violet-700 dark:text-violet-300">${escapeHtml(ident)}</span>`;
      } else if (CODE_TYPES.has(ident)) {
        out += `<span class="vs-tok-type text-teal-700 dark:text-teal-300">${escapeHtml(ident)}</span>`;
      } else {
        out += escapeHtml(ident);
      }
    } else {
      out += escapeHtml(full);
    }

    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < raw.length) {
    out += escapeHtml(raw.slice(lastIndex));
  }

  return out;
}
