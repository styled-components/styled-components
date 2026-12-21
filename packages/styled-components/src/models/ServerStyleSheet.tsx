import React from 'react';
import { SC_ATTR, SC_ATTR_VERSION, SC_VERSION } from '../constants';
import StyleSheet from '../sheet';
import { attachStreamFlush } from '../sheet/serverOrder';
import styledError from '../utils/error';
import { escapeCssForStyleTag, escapeHtmlAttribute } from '../utils/escapeStyleSink';

declare const __SERVER__: boolean;
import getNonce from '../utils/nonce';
import { StyleSheetManager } from './StyleSheetManager';

const CLOSING_TAG_R = /*#__PURE__*/ /^\s*<\/[a-z]/i;

/**
 * Empty stand-ins for the Node stream types named below. With `@types/node`
 * loaded they merge into the real interfaces and change nothing; without it they
 * keep the emitted declarations resolvable, since `@types/node` is not a dependency.
 */
declare global {
  namespace NodeJS {
    interface ReadableStream {}
    interface WritableStream {}
    interface ReadWriteStream {}
  }
}

/**
 * The one member of `react-dom/server`'s `PipeableStream` (what
 * `renderToPipeableStream` returns) that is read here. Declared locally because
 * `@types/react-dom` is not a dependency: importing the type leaves a consumer
 * without it an unresolved import in the emitted declarations.
 */
interface PipeableStream {
  pipe: <Writable extends NodeJS.WritableStream>(destination: Writable) => Writable;
}

const checkSealed = (sheet: ServerStyleSheet): void => {
  if (sheet.sealed) throw styledError(2);
};

const sheetNonce = (sheet: ServerStyleSheet): string | undefined =>
  sheet.instance.options.nonce || getNonce();

export default class ServerStyleSheet {
  instance: StyleSheet;
  sealed: boolean;

  constructor({ nonce }: { nonce?: string } = {}) {
    this.instance = new StyleSheet({ isServer: true, nonce });
    if (__SERVER__) attachStreamFlush(this.instance);
    this.sealed = false;
  }

  /** @internal */
  _emitSheetCSS(): string {
    const css = this.instance.toString();
    if (!css) return '';
    const nonce = sheetNonce(this);
    const nonceAttr = nonce ? `nonce="${escapeHtmlAttribute(nonce)}" ` : '';

    return `<style ${nonceAttr}${SC_ATTR}="true" ${SC_ATTR_VERSION}="${SC_VERSION}">${escapeCssForStyleTag(css)}</style>`;
  }

  // biome-ignore lint/suspicious/noExplicitAny: public method; `unknown` fails with "Type 'unknown' is not assignable to type 'ReactNode'" where the children reach the manager, and `ReactNode` would reject callers that pass looser values today
  collectStyles(children: any): React.JSX.Element {
    checkSealed(this);
    return <StyleSheetManager sheet={this.instance}>{children}</StyleSheetManager>;
  }

  getStyleTags = (): string => {
    checkSealed(this);
    return this._emitSheetCSS();
  };

  getStyleElement = () => {
    checkSealed(this);
    const css = this.instance.toString();
    if (!css) return [];

    const nonce = sheetNonce(this);
    const props: React.ClassAttributes<HTMLStyleElement> &
      React.StyleHTMLAttributes<HTMLStyleElement> & {
        [SC_ATTR]: string;
        [SC_ATTR_VERSION]: string;
      } = {
      [SC_ATTR]: '',
      [SC_ATTR_VERSION]: SC_VERSION,
      dangerouslySetInnerHTML: { __html: escapeCssForStyleTag(css) },
      key: 'sc-0-0',
    };
    if (nonce) props.nonce = nonce;

    // v4 returned an array for this fn, so we'll do the same for v5 for backward compat
    return [React.createElement('style', props)];
  };

  interleaveWithNodeStream(input: NodeJS.ReadableStream | PipeableStream): NodeJS.ReadWriteStream {
    if (!__SERVER__) throw styledError(3);
    checkSealed(this);
    this.seal();

    const { Transform } = require('stream');
    const self = this;
    const sheet = this.instance;

    const transformer: NodeJS.ReadWriteStream = new Transform({
      transform: function appendStyleChunks(
        chunk: string,
        /* encoding */
        _: string,
        callback: Function
      ) {
        const renderedHtml = chunk.toString();
        const html = self._emitSheetCSS();

        sheet.clearTag();

        if (CLOSING_TAG_R.test(renderedHtml)) {
          const endOfClosingTag = renderedHtml.indexOf('>') + 1;
          this.push(
            renderedHtml.slice(0, endOfClosingTag) + html + renderedHtml.slice(endOfClosingTag)
          );
        } else {
          this.push(html + renderedHtml);
        }

        callback();
      },
    });

    if ('on' in input && typeof input.on === 'function' && 'pipe' in input) {
      const readableStream = input as NodeJS.ReadableStream;
      readableStream.on('error', err => {
        transformer.emit('error', err);
      });
      return readableStream.pipe(transformer);
    }
    if ('pipe' in input && typeof input.pipe === 'function') {
      return (input as PipeableStream).pipe(transformer);
    }
    throw new Error('Unsupported stream type');
  }

  seal(): void {
    this.sealed = true;
  }
}
