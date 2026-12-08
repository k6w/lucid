// Typings for the extra Node built-ins the detection harness uses (the project has no @types/node).
declare module 'node:zlib' {
  export function inflateSync(data: Uint8Array): Uint8Array;
}
