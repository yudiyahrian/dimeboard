declare namespace Cloudflare {
  interface Env extends Omit<import("../../worker/env").Env, "BOARD"> {
    BOARD: DurableObjectNamespace;
  }
}
type BlobPart = ArrayBuffer | ArrayBufferView | string | Blob;
