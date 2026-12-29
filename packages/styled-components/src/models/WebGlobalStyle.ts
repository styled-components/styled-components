import { evaluateForFastPath, FastPathFragment, hasAnyFragment } from '../parser/compile';
import { getSource, synthesizeSourceForRuleSet } from '../parser/source';
import StyleSheet from '../sheet';
import { type Placement, SERVER_PLACEMENT } from '../sheet/Order';
import { Compiler, ExecutionContext, RuleSet } from '../types';
import isFunction from '../utils/isFunction';
import isPlainObject from '../utils/isPlainObject';
import isStyledComponent from '../utils/isStyledComponent';
import { flushKeyframes, type CompiledKeyframes } from './Keyframes';

type InstanceEntry = {
  keyframes: CompiledKeyframes[];
  name: string;
  /**
   * Where the id's group sorts on its first insert; every rebuild of the group carries it.
   * @internal
   */
  placement?: Placement | undefined;
  rules: string[];
};

type InstanceMap = Map<string, InstanceEntry>;

function isStaticValue(val: unknown): boolean {
  if (Array.isArray(val) || isPlainObject(val)) {
    return Object.values(val).every(isStaticValue);
  }
  return !isFunction(val) || isStyledComponent(val);
}

/**
 * Live instance rules keyed by sheet, then component id, then instance. See
 * docs/global-styles.md "Registry".
 */
const registry = new WeakMap<StyleSheet, Map<string, InstanceMap>>();

/** Test-only. Live instances sharing a component id on a sheet; bundles drop it as unused. */
export function liveInstanceCount(styleSheet: StyleSheet, componentId: string): number {
  return registry.get(styleSheet)?.get(componentId)?.size || 0;
}

export function getInstance(
  styleSheet: StyleSheet,
  componentId: string,
  instance: string
): InstanceEntry | undefined {
  return registry.get(styleSheet)?.get(componentId)?.get(instance);
}

export function deleteInstance(
  styleSheet: StyleSheet,
  componentId: string,
  instance: string
): InstanceMap | undefined {
  const byId = registry.get(styleSheet);
  const instances = byId?.get(componentId);
  if (byId && instances) {
    instances.delete(instance);
    return instances.size ? instances : (byId.delete(componentId), undefined);
  }
}

/**
 * Clear the id's group on the sheet and re-insert every surviving instance in
 * mount order (docs/global-styles.md "Rebuild order"). Must run
 * synchronously; no yielding between clear and re-insert. Only static entries
 * are named `componentId` (dynamic ones append the instance), and their CSS is
 * identical, so the first one is inserted alone.
 */
function rebuildGroup(
  styleSheet: StyleSheet,
  componentId: string,
  instances: InstanceMap | undefined
): void {
  styleSheet.clearRules(componentId);
  if (!instances) return;

  let staticInserted = false;
  for (const { name, placement, rules } of instances.values()) {
    if (name === componentId) {
      if (staticInserted) continue;
      staticInserted = true;
    }
    styleSheet.insertRules(componentId, name, rules, placement);
  }
}

/** Drop one instance's entry and rebuild the id's group from the survivors. */
export function removeInstance(
  styleSheet: StyleSheet,
  componentId: string,
  instance: string
): void {
  rebuildGroup(styleSheet, componentId, deleteInstance(styleSheet, componentId, instance));
}

/** Write an instance's entry to the sheet: its keyframes first, then its rules. */
export function writeInstance(
  styleSheet: StyleSheet,
  componentId: string,
  instance: string,
  entry: InstanceEntry
): void {
  const { keyframes, name, placement, rules } = entry;
  let byId = registry.get(styleSheet);
  if (!byId) registry.set(styleSheet, (byId = new Map()));
  let instances = byId.get(componentId);
  if (!instances) byId.set(componentId, (instances = new Map()));
  const prev = instances.get(instance);

  const sharesName = name === componentId;
  const known = sharesName && styleSheet.hasNameForId(componentId, componentId);
  if (!known || !prev) {
    flushKeyframes(styleSheet, keyframes, placement?.server ? SERVER_PLACEMENT : undefined);
    instances.set(instance, entry);

    if (!prev && !styleSheet.server && styleSheet.hasNameForId(componentId, name)) {
      return;
    }

    if (sharesName || (styleSheet.server && !prev)) {
      if (!known) styleSheet.insertRules(componentId, name, rules, placement);
    } else if (
      styleSheet.server ||
      !prev ||
      prev.rules.length !== rules.length ||
      prev.rules.some((r, i) => r !== rules[i])
    ) {
      rebuildGroup(styleSheet, componentId, instances);
    }
  }
}

export function isStaticGlobal<Props extends object>(rules: RuleSet<Props>): boolean {
  const source = synthesizeSourceForRuleSet(rules);
  return !source || source.interpolations.every(isStaticValue);
}

/**
 * Run the interpolations and emit the rules, writing nothing, so it is safe during render.
 * @internal
 */
export function computeGlobalRules<Props extends object>(
  rules: RuleSet<Props>,
  componentId: string,
  isStatic: boolean,
  instance: string,
  executionContext: ExecutionContext & Props,
  compiler: Compiler
): InstanceEntry {
  const source = getSource(rules);
  const fragments: (FastPathFragment | null)[] = [];
  const keyframes: CompiledKeyframes[] = [];
  const filled = source
    ? evaluateForFastPath(source, executionContext, undefined, compiler, fragments, keyframes)
    : null;
  if (!filled) keyframes.length = 0;
  return {
    keyframes,
    name: isStatic ? componentId : componentId + instance,
    rules:
      source && filled
        ? compiler.emit(source, filled, '', {
            componentId,
            fragments: hasAnyFragment(fragments) ? fragments : null,
          })
        : [],
  };
}

export default class WebGlobalStyle<Props extends object> {
  componentId: string;
  /** @internal */
  isStatic: boolean;
  rules: RuleSet<Props>;

  constructor(rules: RuleSet<Props>, componentId: string) {
    this.rules = rules;
    this.componentId = componentId;
    this.isStatic = isStaticGlobal(rules);
    StyleSheet.registerId(componentId);
  }

  /** @internal */
  removeStyles(instance: string, styleSheet: StyleSheet): void {
    removeInstance(styleSheet, this.componentId, instance);
  }

  /**
   * Write what `computeRules` returned to the sheet.
   * @internal
   */
  renderStyles(instance: string, entry: InstanceEntry, styleSheet: StyleSheet): void {
    writeInstance(styleSheet, this.componentId, instance, entry);
  }

  /**
   * Run the interpolations and emit the rules, writing nothing, so it is safe during render.
   * @internal
   */
  computeRules(
    instance: string,
    executionContext: ExecutionContext & Props,
    compiler: Compiler
  ): InstanceEntry {
    return computeGlobalRules(
      this.rules,
      this.componentId,
      this.isStatic,
      instance,
      executionContext,
      compiler
    );
  }
}
