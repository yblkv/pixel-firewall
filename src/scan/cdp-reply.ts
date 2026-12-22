// The protocol replies are typed as any. Each field is read through these checks before it is used.
export function readField(source: unknown, fieldName: string): unknown {
  if (typeof source !== 'object' || source === null || !(fieldName in source)) {
    throw new Error(`The browser reply has no "${fieldName}" field`);
  }
  return Reflect.get(source, fieldName);
}

export function readNumberField(source: unknown, fieldName: string): number {
  const value = readField(source, fieldName);
  if (typeof value !== 'number') {
    throw new Error(`The browser reply field "${fieldName}" is not a number`);
  }
  return value;
}
