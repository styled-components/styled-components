import { InsertionTarget } from '../types';
import { SheetOptions, Tag } from './types';

/** @internal */
export const makeTag = ({ target }: SheetOptions): Tag => new VirtualTag(target);

/** A completely virtual (server-side) Tag that doesn't manipulate the DOM */
export class VirtualTag implements Tag {
  length: number;

  rules: string[];

  constructor(_target?: InsertionTarget | undefined) {
    this.length = 0;
    this.rules = [];
  }

  insertRule(index: number, rule: string): boolean {
    if (index < 0 || index > this.length) return false;
    if (index === this.length) {
      this.rules.push(rule);
    } else {
      this.rules.splice(index, 0, rule);
    }
    this.length++;
    return true;
  }

  deleteRule(index: number): void {
    if (index < 0 || index >= this.length) return;
    this.rules.splice(index, 1);
    this.length--;
  }

  getRule(index: number): string {
    if (index < 0 || index >= this.length) return '';
    return this.rules[index];
  }
}
