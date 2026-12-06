/** Bounded structural JSON recognizer for lines too large to retain. It never
 * supplies identity evidence. Only a complete object with no decoded team keys
 * or tool-block type values is harmless to the evidence parser. All strings,
 * escapes, literals, numbers, delimiters and trailing bytes are validated across
 * chunk boundaries. Unknown/deep/malformed syntax remains an identity barrier.
 * Captured tokens are bounded: an overlong token cannot equal a short identity
 * key/type. Strings inside text are not interpreted as object structure. */
import { TEAM_LARGE_JSON_DEPTH, TEAM_LARGE_JSON_TOKEN } from './constants.js';

type Frame = { kind: 'object' | 'array'; state: string; key?: string };
const NUMBER_TRANSITIONS: Record<string, Record<string, string>> = {
  '': { '-': 'sign', zero: 'zero', digit: 'int' },
  sign: { zero: 'zero', digit: 'int' },
  zero: { '.': 'dot', e: 'exp' },
  int: { zero: 'int', digit: 'int', '.': 'dot', e: 'exp' },
  dot: { zero: 'frac', digit: 'frac' },
  frac: { zero: 'frac', digit: 'frac', e: 'exp' },
  exp: { '+': 'expSign', '-': 'expSign', zero: 'expInt', digit: 'expInt' },
  expSign: { zero: 'expInt', digit: 'expInt' },
  expInt: { zero: 'expInt', digit: 'expInt' },
};

export class ClaudeLargeJsonLine {
  private stack: Frame[] = [];
  private root: 'start' | 'done' = 'start';
  private mode: 'idle' | 'string' | 'escape' | 'unicode' | 'number' | 'literal' = 'idle';
  private token = '';
  private key = false;
  private unicode = '';
  private number = '';
  private invalid = false;
  private relevant = false;
  private objectRoot = false;
  conversational = false;

  write(text: string): void {
    for (let i = 0; i < text.length && !this.invalid; i++) {
      const c = text[i];
      if (this.mode === 'string') {
        if (c === '"') {
          if (
            (this.key && (this.token === 'teamName' || this.token === 'agentName')) ||
            (!this.key && (this.token === 'tool_use' || this.token === 'tool_result'))
          )
            this.relevant = true;
          this.mode = 'idle';
          if (this.key) {
            this.stack.at(-1)!.key = this.token;
            this.stack.at(-1)!.state = 'colon';
          } else {
            if (this.stack.length === 1 && this.stack[0].key === 'type')
              this.conversational = this.token === 'user' || this.token === 'assistant';
            this.complete();
          }
        } else if (c === '\\') this.mode = 'escape';
        else if (c.charCodeAt(0) < 32) this.invalid = true;
        else this.capture(c);
        continue;
      }
      if (this.mode === 'escape') {
        if (c === 'u') {
          this.unicode = '';
          this.mode = 'unicode';
        } else if ('"\\/bfnrt'.includes(c)) {
          this.capture(
            ({ b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' } as Record<string, string>)[c] ?? c,
          );
          this.mode = 'string';
        } else this.invalid = true;
        continue;
      }
      if (this.mode === 'unicode') {
        if (!/[0-9a-fA-F]/.test(c)) this.invalid = true;
        else {
          this.unicode += c;
          if (this.unicode.length === 4) {
            this.capture(String.fromCharCode(parseInt(this.unicode, 16)));
            this.mode = 'string';
          }
        }
        continue;
      }
      if (this.mode === 'number') {
        if (/[0-9eE+.-]/.test(c)) {
          this.digit(c);
          continue;
        }
        this.finishNumber();
        if (this.invalid) continue;
      }
      if (this.mode === 'literal') {
        if (/[a-z]/.test(c)) {
          this.token += c;
          if (!['true', 'false', 'null'].some((v) => v.startsWith(this.token))) this.invalid = true;
          continue;
        }
        if (!['true', 'false', 'null'].includes(this.token)) this.invalid = true;
        this.mode = 'idle';
        this.complete();
      }
      if (/\s/.test(c)) {
        if (!' \t\r\n'.includes(c)) this.invalid = true;
        continue;
      }
      const frame = this.stack.at(-1);
      if (frame?.state === 'colon') {
        if (c === ':') frame.state = 'value';
        else this.invalid = true;
        continue;
      }
      if (frame?.state === 'comma') {
        if (c === ',') {
          frame.state = frame.kind === 'object' ? 'key' : 'value';
          continue;
        }
        if (c !== (frame.kind === 'object' ? '}' : ']')) {
          this.invalid = true;
          continue;
        }
      }
      if (c === '}' || c === ']') {
        if (
          !frame ||
          c !== (frame.kind === 'object' ? '}' : ']') ||
          !['empty', 'comma'].includes(frame.state)
        )
          this.invalid = true;
        else {
          this.stack.pop();
          this.complete();
        }
        continue;
      }
      if (frame?.kind === 'object' && ['empty', 'key'].includes(frame.state)) {
        if (c !== '"') this.invalid = true;
        else {
          this.mode = 'string';
          this.key = true;
          this.token = '';
        }
        continue;
      }
      if (
        (!frame && this.root === 'done') ||
        (frame && !['empty', 'value'].includes(frame.state))
      ) {
        this.invalid = true;
        continue;
      }
      if (this.stack.length === 1 && frame?.key === 'type') this.conversational = false;
      if (c === '{' || c === '[') {
        if (!frame) this.objectRoot = c === '{';
        if (this.stack.length >= TEAM_LARGE_JSON_DEPTH) this.invalid = true;
        else this.stack.push({ kind: c === '{' ? 'object' : 'array', state: 'empty' });
      } else if (c === '"') {
        this.mode = 'string';
        this.key = false;
        this.token = '';
      } else if ('tfn'.includes(c)) {
        this.mode = 'literal';
        this.token = c;
      } else if (/[0-9-]/.test(c)) {
        this.mode = 'number';
        this.number = '';
        this.digit(c);
      } else this.invalid = true;
    }
  }
  harmless(): boolean {
    if (this.mode === 'number') this.finishNumber();
    if (this.mode === 'literal') {
      if (['true', 'false', 'null'].includes(this.token)) {
        this.mode = 'idle';
        this.complete();
      } else this.invalid = true;
    }
    return (
      !this.invalid &&
      !this.relevant &&
      this.objectRoot &&
      this.root === 'done' &&
      this.mode === 'idle' &&
      this.stack.length === 0
    );
  }
  private capture(c: string): void {
    if (this.token.length <= TEAM_LARGE_JSON_TOKEN) this.token += c;
  }
  private complete(): void {
    const frame = this.stack.at(-1);
    if (frame) frame.state = 'comma';
    else this.root = 'done';
  }
  private digit(c: string): void {
    // Finite-state number grammar; no numeric body is retained.

    const category = c === '0' ? 'zero' : /[1-9]/.test(c) ? 'digit' : /[eE]/.test(c) ? 'e' : c;
    const state = NUMBER_TRANSITIONS[this.number]?.[category];
    if (!state) this.invalid = true;
    else this.number = state;
  }
  private finishNumber(): void {
    if (!['zero', 'int', 'frac', 'expInt'].includes(this.number)) this.invalid = true;
    this.mode = 'idle';
    this.complete();
  }
}
