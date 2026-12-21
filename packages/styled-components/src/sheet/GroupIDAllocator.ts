import styledError from '../utils/error';

const MAX_SMI = 1 << 30;
/** Upper bound on marker group numbers adopted directly, preventing sparse dense-array allocation. */
const MAX_ADOPT_GROUP = 65535;

const groupIDRegister = new Map<string, number>();
const reverseRegister = new Map<number, string>();
const baseRegister = new Map<number, number>();
const extensionsRegister = new Map<number, Set<number>>();
/** Development only; survives `resetGroupIds`, since a label belongs to a component definition. */
let labelRegister: Map<string, string> | undefined;
let nextFreeGroup = 1;
let registerVersion = 0;

export const resetGroupIds = () => {
  groupIDRegister.clear();
  reverseRegister.clear();
  baseRegister.clear();
  extensionsRegister.clear();
  nextFreeGroup = 1;
  // Monotonic across resets, so a version stamped before a reset never matches again.
  registerVersion++;
};

const bindGroup = (id: string, group: number): number => {
  groupIDRegister.set(id, group);
  reverseRegister.set(group, id);
  registerVersion++;
  return group;
};

export const groupForId = (id: string): number => {
  const existing = groupIDRegister.get(id);
  if (existing !== undefined) return existing;

  while (reverseRegister.has(nextFreeGroup)) nextFreeGroup++;
  if (__DEV__ && ((nextFreeGroup | 0) < 0 || nextFreeGroup > MAX_SMI)) {
    throw styledError(16, `${nextFreeGroup}`);
  }

  return bindGroup(id, nextFreeGroup++);
};

export const idForGroup = (group: number): void | string => {
  return reverseRegister.get(group);
};

/** Records the name a component's author gave it, for development warnings that name it. */
export const registerLabel = (id: string, label: string): void => {
  (labelRegister || (labelRegister = new Map())).set(id, label);
};

/** The name the author gave the component of `group`, when one was recorded. */
export const labelForGroup = (group: number): string | undefined => {
  const id = reverseRegister.get(group);

  return id === undefined ? undefined : labelRegister?.get(id);
};

/** The group of an id already registered, without allocating one. */
export const lookupGroup = (id: string): number | undefined => groupIDRegister.get(id);

/** Bumps once for each id the register learns, so a cache of register hits can tell it went stale. */
export const getRegisterVersion = (): number => registerVersion;

/**
 * Map a server marker's group number to this register's number for `id`: the id's own number, else
 * the marker's number when valid and free (1..65535), else a fresh one. The allocation pointer
 * never moves, since `groupForId` skips taken numbers.
 */
export const adoptGroupForId = (id: string, group: number): number =>
  groupIDRegister.get(id) ??
  (group > 0 && group <= MAX_ADOPT_GROUP && group >>> 0 === group && !reverseRegister.has(group)
    ? bindGroup(id, group)
    : groupForId(id));

/** Record that `id`'s group extends `baseId`'s, so the sheet orders the pair before any other edge touches `id`. */
export const registerBase = (id: string, baseId: string): void => {
  const group = groupForId(id);
  const baseGroup = groupForId(baseId);
  const oldBase = baseRegister.get(group);
  if (group === baseGroup || oldBase === baseGroup) return;

  if (oldBase !== undefined) {
    const oldExts = extensionsRegister.get(oldBase);
    if (oldExts) {
      oldExts.delete(group);
      if (!oldExts.size) extensionsRegister.delete(oldBase);
    }
  }

  baseRegister.set(group, baseGroup);

  let exts = extensionsRegister.get(baseGroup);
  if (!exts) extensionsRegister.set(baseGroup, (exts = new Set()));
  exts.add(group);
};

/** The group a chain level extends, when one was recorded. */
export const baseGroupOf = (group: number): number | undefined => baseRegister.get(group);

/** The groups registered as extending `baseGroup`, when any were recorded. */
export const extGroupsOf = (baseGroup: number): ReadonlySet<number> | undefined =>
  extensionsRegister.get(baseGroup);

/** True when any chain extension has been registered. */
export const hasExtensions = (): boolean => extensionsRegister.size > 0;
