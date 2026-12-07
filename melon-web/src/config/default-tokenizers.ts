import type * as monaco from 'monaco-editor'

/**
 * 内置默认 Monarch tokenizer（语法高亮规则），首次启动由
 * `ensureBuiltinTokenizers()` 预置到 `data/config/shared/tokenizers/{lang}.json`
 * （section = `tokenizers/{lang}`，shared scope；已存在不覆盖，保留用户自定义）。
 *
 * 与 snippets 范式对称（`DEFAULT_SNIPPETS` ↔ `DEFAULT_TOKENIZERS`），
 * 详见 未公开的设计文档 §4.13。
 *
 * 迁移来源（规则逻辑零改动）：
 * - `rust.monarch`：Monaco 0.47 内置 basic-languages rust 的 `language`
 *   （monaco-editor/esm/vs/basic-languages/rust/rust.js），即此前 rust 高亮的实际来源。
 * - `rust.configuration`：原 useLspClient.ts `registerMonacoProviders()` 内硬编码的
 *   `setLanguageConfiguration('rust', {...})`（已随迁移删除）。
 * - `vue.*`：此前代码库无任何 vue 高亮/配置（Monaco 无内置 vue），按
 *   未公开的设计文档 §3.2 草图（tokenizer{root,template_block,script_block,style_block}）新增。
 *
 * JSON 安全约定：tokenizer/configuration 会经 configApi 写入 JSON 文件，
 * RegExp 无法 JSON 序列化，因此所有正则一律写成 **字符串形式**（Monarch 规则
 * 原生接受 string pattern；`indentationRules` 等 LanguageConfiguration 字段
 * 在 registerTokenizer 加载时从字符串还原为 RegExp）。
 */

export interface TokenizerConfig {
  /** Monarch 规则（keywords + tokenizer 状态机），string pattern 与 RegExp 等价 */
  monarch: monaco.languages.IMonarchLanguage
  /** 括号/注释/自动闭合等；正则字段允许 string（加载时还原 RegExp） */
  configuration?: monaco.languages.LanguageConfiguration
  extensions?: string[]
  aliases?: string[]
}

export const DEFAULT_TOKENIZERS: Record<string, TokenizerConfig> = {
  rust: {
    extensions: ['.rs', '.rlib'],
    aliases: ['Rust', 'rust'],
    // 迁移自 monaco-editor 0.47 内置 basic-languages/rust（规则零改动，RegExp → 等价 string）
    monarch: {
      tokenPostfix: '.rust',
      defaultToken: 'invalid',
      keywords: [
        'as', 'async', 'await', 'box', 'break', 'const', 'continue', 'crate',
        'dyn', 'else', 'enum', 'extern', 'false', 'fn', 'for', 'if', 'impl',
        'in', 'let', 'loop', 'match', 'mod', 'move', 'mut', 'pub', 'ref',
        'return', 'self', 'static', 'struct', 'super', 'trait', 'true', 'try',
        'type', 'unsafe', 'use', 'where', 'while', 'catch', 'default', 'union',
        'static', 'abstract', 'alignof', 'become', 'do', 'final', 'macro',
        'offsetof', 'override', 'priv', 'proc', 'pure', 'sizeof', 'typeof',
        'unsized', 'virtual', 'yield',
      ],
      typeKeywords: [
        'Self', 'm32', 'm64', 'm128', 'f80', 'f16', 'f128', 'int', 'uint',
        'float', 'char', 'bool', 'u8', 'u16', 'u32', 'u64', 'f32', 'f64',
        'i8', 'i16', 'i32', 'i64', 'str', 'Option', 'Either', 'c_float',
        'c_double', 'c_void', 'FILE', 'fpos_t', 'DIR', 'dirent', 'c_char',
        'c_schar', 'c_uchar', 'c_short', 'c_ushort', 'c_int', 'c_uint',
        'c_long', 'c_ulong', 'size_t', 'ptrdiff_t', 'clock_t', 'time_t',
        'c_longlong', 'c_ulonglong', 'intptr_t', 'uintptr_t', 'off_t', 'dev_t',
        'ino_t', 'pid_t', 'mode_t', 'ssize_t',
      ],
      constants: ['true', 'false', 'Some', 'None', 'Left', 'Right', 'Ok', 'Err'],
      supportConstants: [
        'EXIT_FAILURE', 'EXIT_SUCCESS', 'RAND_MAX', 'EOF', 'SEEK_SET',
        'SEEK_CUR', 'SEEK_END', '_IOFBF', '_IONBF', '_IOLBF', 'BUFSIZ',
        'FOPEN_MAX', 'FILENAME_MAX', 'L_tmpnam', 'TMP_MAX', 'O_RDONLY',
        'O_WRONLY', 'O_RDWR', 'O_APPEND', 'O_CREAT', 'O_EXCL', 'O_TRUNC',
        'S_IFIFO', 'S_IFCHR', 'S_IFBLK', 'S_IFDIR', 'S_IFREG', 'S_IFMT',
        'S_IEXEC', 'S_IWRITE', 'S_IREAD', 'S_IRWXU', 'S_IXUSR', 'S_IWUSR',
        'S_IRUSR', 'F_OK', 'R_OK', 'W_OK', 'X_OK', 'STDIN_FILENO',
        'STDOUT_FILENO', 'STDERR_FILENO',
      ],
      supportMacros: [
        'format!', 'print!', 'println!', 'panic!', 'format_args!',
        'unreachable!', 'write!', 'writeln!',
      ],
      operators: [
        '!', '!=', '%', '%=', '&', '&=', '&&', '*', '*=', '+', '+=', '-',
        '-=', '->', '.', '..', '...', '/', '/=', ':', ';', '<<', '<<=', '<',
        '<=', '=', '==', '=>', '>', '>=', '>>', '>>=', '@', '^', '^=', '|',
        '|=', '||', '_', '?', '#',
      ],
      escapes: '\\\\([nrt0"\'\\\\]|x\\h{2}|u\\{\\h{1,6}\\})',
      delimiters: '[,]',
      symbols: '[\\#\\!\\%\\&\\*\\+\\-\\.\\/\\:\\;\\<\\=\\>\\@\\^\\|_\\?]+',
      intSuffixes: '[iu](8|16|32|64|128|size)',
      floatSuffixes: 'f(32|64)',
      tokenizer: {
        root: [
          // Raw string literals
          ['r(#*)"', { token: 'string.quote', bracket: '@open', next: '@stringraw.$1' }],
          [
            '[a-zA-Z][a-zA-Z0-9_]*!?|_[a-zA-Z0-9_]+',
            {
              cases: {
                '@typeKeywords': 'keyword.type',
                '@keywords': 'keyword',
                '@supportConstants': 'keyword',
                '@supportMacros': 'keyword',
                '@constants': 'keyword',
                '@default': 'identifier',
              },
            },
          ],
          // Designator
          ['\\$', 'identifier'],
          // Lifetime annotations
          ["'[a-zA-Z_][a-zA-Z0-9_]*(?=[^\\'])", 'identifier'],
          // Byte literal
          ["'(\\S|@escapes)'", 'string.byteliteral'],
          // Strings
          ['"', { token: 'string.quote', bracket: '@open', next: '@string' }],
          { include: '@numbers' },
          // Whitespace + comments
          { include: '@whitespace' },
          [
            '@delimiters',
            {
              cases: {
                '@keywords': 'keyword',
                '@default': 'delimiter',
              },
            },
          ],
          ['[{}()\\[\\]<>]', '@brackets'],
          ['@symbols', { cases: { '@operators': 'operator', '@default': '' } }],
        ],
        whitespace: [
          ['[ \\t\\r\\n]+', 'white'],
          ['\\/\\*', 'comment', '@comment'],
          ['\\/\\/.*$', 'comment'],
        ],
        comment: [
          ['[^\\/*]+', 'comment'],
          ['\\/\\*', 'comment', '@push'],
          ['\\*/', 'comment', '@pop'],
          ['[\\/*]', 'comment'],
        ],
        string: [
          ['[^\\\\"]+', 'string'],
          ['@escapes', 'string.escape'],
          ['\\\\.', 'string.escape.invalid'],
          ['"', { token: 'string.quote', bracket: '@close', next: '@pop' }],
        ],
        stringraw: [
          ['[^"#]+', { token: 'string' }],
          [
            '"(#*)',
            {
              cases: {
                '$1==$S2': { token: 'string.quote', bracket: '@close', next: '@pop' },
                '@default': { token: 'string' },
              },
            },
          ],
          ['["#]', { token: 'string' }],
        ],
        numbers: [
          // Octal
          ['(0o[0-7_]+)(@intSuffixes)?', { token: 'number' }],
          // Binary
          ['(0b[0-1_]+)(@intSuffixes)?', { token: 'number' }],
          // Exponent
          ['[\\d][\\d_]*(\\.[\\d][\\d_]*)?[eE][+-][\\d_]+(@floatSuffixes)?', { token: 'number' }],
          // Float
          ['\\b(\\d\\.?[\\d_]*)(@floatSuffixes)?\\b', { token: 'number' }],
          // Hexadecimal
          ['(0x[\\da-fA-F]+)_?(@intSuffixes)?', { token: 'number' }],
          // Integer
          ['[\\d][\\d_]*(@intSuffixes?)?', { token: 'number' }],
        ],
      },
    },
    // 迁移自原 useLspClient.ts registerMonacoProviders() 的 setLanguageConfiguration('rust', {...})
    // （规则零改动；indentationRules 正则写为 string，registerTokenizer 加载时还原 RegExp）
    configuration: {
      comments: {
        lineComment: '//',
        blockComment: ['/*', '*/'],
      },
      brackets: [
        ['{', '}'],
        ['(', ')'],
        ['[', ']'],
      ],
      autoClosingPairs: [
        { open: '{', close: '}' },
        { open: '(', close: ')' },
        { open: '[', close: ']' },
        { open: '"', close: '"', notIn: ['string'] },
        { open: "'", close: "'", notIn: ['string', 'comment'] },
      ],
      surroundingPairs: [
        { open: '{', close: '}' },
        { open: '(', close: ')' },
        { open: '[', close: ']' },
        { open: '"', close: '"' },
        { open: "'", close: "'" },
      ],
      indentationRules: {
        increaseIndentPattern: '^.*\\{[^}]*$',
        decreaseIndentPattern: '^\\s*\\}',
      } as unknown as monaco.languages.IndentationRule,
    },
  },

  vue: {
    extensions: ['.vue'],
    aliases: ['Vue', 'vue'],
    // 代码库此前无 vue 高亮（Monaco 无内置 vue）；按 未公开的设计文档 §3.2 草图新增
    // （tokenizer{root,template_block,script_block,style_block}）
    monarch: {
      defaultToken: '',
      keywords: [
        'import', 'export', 'from', 'default', 'const', 'let', 'var',
        'function', 'return', 'if', 'else', 'for', 'while', 'new', 'this',
        'true', 'false', 'null', 'undefined', 'async', 'await', 'class',
        'extends', 'typeof', 'switch', 'case', 'break', 'continue', 'try',
        'catch', 'throw', 'of', 'in',
      ],
      tokenizer: {
        root: [
          ['[ \\t\\r\\n]+', 'white'],
          ['<!--', 'comment', '@comment'],
          ['<script[^>]*>', { token: 'tag', next: '@script_block' }],
          ['<style[^>]*>', { token: 'tag', next: '@style_block' }],
          ['<template[^>]*>', { token: 'tag', next: '@template_block' }],
          ['<\\/?[a-zA-Z][\\w-]*[^>]*>', 'tag'],
        ],
        comment: [
          ['[^\\-]+', 'comment'],
          ['-->', 'comment', '@pop'],
          ['\\-', 'comment'],
        ],
        template_block: [
          ['<\\/template>', { token: 'tag', next: '@pop' }],
          ['<!--', 'comment', '@comment'],
          ['\\{\\{', { token: 'delimiter.curly', next: '@template_expr' }],
          ['<\\/?[a-zA-Z][\\w-]*', 'tag'],
          ['"[^"]*"', 'string'],
          ["'[^']*'", 'string'],
          ['[^\\{<"\']+', ''],
          ['\\{', ''],
        ],
        template_expr: [
          ['\\}\\}', { token: 'delimiter.curly', next: '@pop' }],
          [
            '[a-zA-Z_$][\\w$]*',
            { cases: { '@keywords': 'keyword', '@default': 'identifier' } },
          ],
          ['"[^"]*"', 'string'],
          ["'[^']*'", 'string'],
          ['\\d+', 'number'],
        ],
        script_block: [
          ['<\\/script>', { token: 'tag', next: '@pop' }],
          ['\\/\\*', 'comment', '@js_comment'],
          ['\\/\\/.*$', 'comment'],
          [
            '[a-zA-Z_$][\\w$]*',
            { cases: { '@keywords': 'keyword', '@default': 'identifier' } },
          ],
          ['"([^"\\\\]|\\\\.)*"', 'string'],
          ["'([^'\\\\]|\\\\.)*'", 'string'],
          ['`[^`]*`', 'string'],
          ['\\d+(\\.\\d+)?', 'number'],
        ],
        js_comment: [
          ['[^\\/*]+', 'comment'],
          ['\\*\\/', 'comment', '@pop'],
          ['[\\/*]', 'comment'],
        ],
        style_block: [
          ['<\\/style>', { token: 'tag', next: '@pop' }],
          ['\\/\\*', 'comment', '@css_comment'],
          ['[\\{\\}]', '@brackets'],
          ['[a-zA-Z-]+(?=\\s*:)', 'attribute.name'],
          ['"[^"]*"', 'string'],
          ["'[^']*'", 'string'],
          ['#[0-9a-fA-F]+', 'number.hex'],
          ['\\d+(\\.\\d+)?(px|em|rem|%|vh|vw)?', 'number'],
          ['[a-zA-Z_#\\.][\\w#\\.-]*', 'identifier'],
        ],
        css_comment: [
          ['[^\\/*]+', 'comment'],
          ['\\*\\/', 'comment', '@pop'],
          ['[\\/*]', 'comment'],
        ],
      },
    },
    configuration: {
      comments: {
        lineComment: '//',
        blockComment: ['/*', '*/'],
      },
      brackets: [
        ['{', '}'],
        ['[', ']'],
        ['(', ')'],
        ['<', '>'],
      ],
      autoClosingPairs: [
        { open: '{', close: '}' },
        { open: '[', close: ']' },
        { open: '(', close: ')' },
        { open: '<', close: '>' },
        { open: '"', close: '"', notIn: ['string'] },
        { open: "'", close: "'", notIn: ['string', 'comment'] },
      ],
      surroundingPairs: [
        { open: '{', close: '}' },
        { open: '[', close: ']' },
        { open: '(', close: ')' },
        { open: '<', close: '>' },
        { open: '"', close: '"' },
        { open: "'", close: "'" },
      ],
    },
  },

  // TOML：Monaco 无内置 basic-languages/toml，melon 项目有 Cargo.toml/melon-sys.toml，补此高亮
  toml: {
    extensions: ['.toml'],
    aliases: ['TOML', 'toml'],
    monarch: {
      defaultToken: '',
      keywords: ['true', 'false', 'inf', 'nan'],
      tokenizer: {
        root: [
          ['[ \\t\\r\\n]+', 'white'],
          ['#.*$', 'comment'],
          // 表头 [[array.of.tables]] / [table]
          ['\\[\\[', { token: 'delimiter.bracket', next: '@table_header' }],
          ['\\[', { token: 'delimiter.bracket', next: '@table_header' }],
          // key = value
          ['[a-zA-Z0-9_-]+(?=\\s*=)', 'attribute.name'],
          ['=', 'delimiter'],
          // 字符串（多行/单行，basic/literal）
          ['"""', { token: 'string.quote', next: '@multi_string' }],
          ["'''", { token: 'string.quote', next: '@multi_lit_string' }],
          ['"', { token: 'string.quote', next: '@string' }],
          ["'", { token: 'string.quote', next: '@lit_string' }],
          // 日期（ISO 8601）
          ['\\d{4}-\\d{2}-\\d{2}(T\\d{2}:\\d{2}:\\d{2}(\\.\\d+)?(Z|[+-]\\d{2}:\\d{2})?)?', 'number'],
          // 数字（hex/oct/bin/int/float）
          ['0x[0-9a-fA-F]+', 'number.hex'],
          ['0o[0-7]+', 'number.octal'],
          ['0b[01]+', 'number.binary'],
          ['[+-]?\\d+(\\.\\d+)?([eE][+-]?\\d+)?', 'number'],
          // 内联表/数组分隔
          ['[\\{\\}\\[\\]]', '@brackets'],
          [',', 'delimiter'],
        ],
        table_header: [
          ['\\]\\]?', { token: 'delimiter.bracket', next: '@pop' }],
          ['\\.', 'delimiter'],
          ['[a-zA-Z0-9_-]+', 'type.identifier'],
          ['[ \\t]+', 'white'],
          ['"', { token: 'string.quote', next: '@string' }],
        ],
        string: [
          ['[^"\\\\]+', 'string'],
          ['\\\\.', 'string.escape'],
          ['"', { token: 'string.quote', next: '@pop' }],
        ],
        lit_string: [
          ["[^']+", 'string'],
          ["'", { token: 'string.quote', next: '@pop' }],
        ],
        multi_string: [
          ['[^"]+', 'string'],
          ['"""', { token: 'string.quote', next: '@pop' }],
          ['"', 'string'],
        ],
        multi_lit_string: [
          ["[^']+", 'string'],
          ["'''", { token: 'string.quote', next: '@pop' }],
          ["'", 'string'],
        ],
      },
    },
    configuration: {
      comments: { lineComment: '#' },
      brackets: [
        ['[', ']'],
        ['{', '}'],
      ],
      autoClosingPairs: [
        { open: '[', close: ']' },
        { open: '{', close: '}' },
        { open: '"', close: '"', notIn: ['string'] },
        { open: "'", close: "'", notIn: ['string'] },
      ],
      surroundingPairs: [
        { open: '[', close: ']' },
        { open: '{', close: '}' },
        { open: '"', close: '"' },
        { open: "'", close: "'" },
      ],
    },
  },

  // JSON：Monaco 无 basic-languages/json（其高亮在 language/json/jsonMode 的 token-based provider，
  // 懒加载在 vite 下失效），按 tokenizers 范式补 JSON Monarch（含 jsonc 注释）
  json: {
    extensions: ['.json', '.jsonc'],
    aliases: ['JSON', 'json'],
    monarch: {
      defaultToken: '',
      keywords: ['true', 'false', 'null'],
      tokenizer: {
        root: [
          ['[ \\t\\r\\n]+', 'white'],
          ['\\/\\/.*$', 'comment'],
          ['\\/\\*', 'comment', '@comment'],
          // key（"..." 后跟冒号）
          ['"(?:[^"\\\\]|\\\\.)*"(?=\\s*:)', 'attribute.name'],
          // 字符串
          ['"', { token: 'string.quote', next: '@string' }],
          // 数字
          ['-?\\d+(\\.\\d+)?([eE][+-]?\\d+)?', 'number'],
          // true/false/null
          ['[a-z]+', { cases: { '@keywords': 'keyword', '@default': 'identifier' } }],
          // 括号与分隔
          ['[\\{\\}\\[\\]]', '@brackets'],
          ['[:,]', 'delimiter'],
        ],
        comment: [
          ['[^\\/*]+', 'comment'],
          ['\\*\\/', 'comment', '@pop'],
          ['[\\/*]', 'comment'],
        ],
        string: [
          ['[^"\\\\]+', 'string'],
          ['\\\\.', 'string.escape'],
          ['"', { token: 'string.quote', next: '@pop' }],
        ],
      },
    },
    configuration: {
      comments: { lineComment: '//', blockComment: ['/*', '*/'] },
      brackets: [
        ['{', '}'],
        ['[', ']'],
      ],
      autoClosingPairs: [
        { open: '{', close: '}' },
        { open: '[', close: ']' },
        { open: '"', close: '"', notIn: ['string'] },
      ],
      surroundingPairs: [
        { open: '{', close: '}' },
        { open: '[', close: ']' },
        { open: '"', close: '"' },
      ],
    },
  },
}
