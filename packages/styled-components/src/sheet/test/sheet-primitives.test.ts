import { SC_ATTR, SC_ATTR_ACTIVE, SC_ATTR_VERSION } from '../../constants';
import { getSheet, makeStyleTag } from '../dom';

describe('DOM helpers', () => {
  describe('makeStyleTag', () => {
    it('creates a style element with the SC attributes', () => {
      const element = makeStyleTag();

      expect(element.tagName).toBe('STYLE');
      expect(element.getAttribute(SC_ATTR)).toBe(SC_ATTR_ACTIVE);
      expect(element.hasAttribute(SC_ATTR_VERSION)).toBeTruthy();
    });

    it('inserts the element after all previously created ones', () => {
      const target = document.createElement('div');

      target.innerHTML = `
      <style data-index="1" ${SC_ATTR}></style>
      <div></div>
      <style data-index="2" ${SC_ATTR}></style>
      <div></div>
      <style data-index="3"></style>
    `;

      const element = makeStyleTag(target);
      const children = target.querySelectorAll('style');

      expect(element.tagName).toBe('STYLE');
      expect(children.length).toBe(4);
      expect(children[0].getAttribute('data-index')).toBe('1');
      expect(children[1].getAttribute('data-index')).toBe('2');
      expect(children[2]).toBe(element);
      expect(children[3].getAttribute('data-index')).toBe('3');
    });
  });

  describe('getSheet', () => {
    it('returns the CSSStyleSheet for a style element in the document', () => {
      const style = makeStyleTag();
      const sheet = getSheet(style);
      expect(sheet).toBeInstanceOf(CSSStyleSheet);
      style.remove();
    });

    it('throws styled error 17 when tag.sheet is missing', () => {
      const detached = document.createElement('style');
      expect(() => getSheet(detached)).toThrow(/CSSStyleSheet could not be found/);
    });

    it('creates a style element inside a Shadow DOM', () => {
      const host = document.createElement('div');
      document.body.appendChild(host);
      const shadowRoot = host.attachShadow({ mode: 'open' });

      const style = makeStyleTag(shadowRoot);
      expect(style.parentNode).toBe(shadowRoot);

      document.body.removeChild(host);
    });
  });
});
